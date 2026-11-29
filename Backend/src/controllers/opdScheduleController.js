import { pool } from '../config/db.js';
import { emitDoctorQueueUpdate, sendExpoPushNotifications } from '../utils/queueEvents.js';

const timeToMinutes = (value) => {
  const [h, m] = String(value || '09:00').slice(0, 5).split(':').map(Number);
  return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
};

const minutesToTime = (total) => {
  const clamped = Math.max(0, Math.min(1439, Math.round(total)));
  const h = Math.floor(clamped / 60).toString().padStart(2, '0');
  const m = (clamped % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
};

const toDateStr = (d) => d.toISOString().split('T')[0];

/**
 * Materialize standing weekly split-shifts for the next `rollingDaysAhead` days
 * using a single batch UNNEST insert (skips DoctorLeave dates and existing slots).
 */
export async function ensureRollingSlotsForDoctor(doctorId) {
  if (!doctorId) return 0;

  const { rows: docRows } = await pool.query(
    `SELECT id, "hospital", COALESCE("rollingDaysAhead", 14) AS "rollingDaysAhead"
     FROM "Doctor" WHERE id = $1`,
    [doctorId]
  );
  if (docRows.length === 0) return 0;

  const defaultHospital = docRows[0].hospital || 'MediRaksha Clinic';
  const daysAhead = Math.min(Math.max(Number(docRows[0].rollingDaysAhead || 14), 1), 30);

  const { rows: shifts } = await pool.query(
    `SELECT "dayOfWeek", TO_CHAR("startTime", 'HH24:MI') AS "startTime", TO_CHAR("endTime", 'HH24:MI') AS "endTime",
            COALESCE("slotDurationMinutes", 15) AS "slotDurationMinutes",
            COALESCE("mode", 'slot') AS "mode", "maxTokens", "sessionLabel", "locationName"
     FROM "DoctorShift"
     WHERE "doctorId" = $1 AND "isActive" = true
     ORDER BY "dayOfWeek" ASC, "startTime" ASC`,
    [doctorId]
  );

  if (shifts.length === 0) return 0;

  const { rows: leaves } = await pool.query(
    `SELECT TO_CHAR("leaveDate", 'YYYY-MM-DD') AS "leaveDate"
     FROM "DoctorLeave"
     WHERE "doctorId" = $1 AND "leaveDate" >= CURRENT_DATE`,
    [doctorId]
  );
  const leaveSet = new Set(leaves.map(l => l.leaveDate));

  const { rows: existingRows } = await pool.query(
    `SELECT TO_CHAR("bookingDate", 'YYYY-MM-DD') AS "bookingDate", TO_CHAR("slotTime", 'HH24:MI') AS "slotTime"
     FROM "Slot"
     WHERE "doctorId" = $1 AND "bookingDate" >= CURRENT_DATE`,
    [doctorId]
  );
  const existingSet = new Set(existingRows.map(r => `${r.bookingDate}|${r.slotTime}`));

  const now = new Date();
  const todayStr = toDateStr(now);
  const currentMin = now.getHours() * 60 + now.getMinutes();

  const dates = [];
  const times = [];
  const modes = [];
  const tokens = [];
  const labels = [];
  const locations = [];

  for (let offset = 0; offset < daysAhead; offset++) {
    const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset));
    const dateStr = toDateStr(cursor);
    if (leaveSet.has(dateStr)) continue;

    const dow = cursor.getUTCDay();
    const dayShifts = shifts.filter(s => Number(s.dayOfWeek) === dow);

    for (const shift of dayShifts) {
      const startMin = timeToMinutes(shift.startTime);
      const endMin = timeToMinutes(shift.endTime);
      if (endMin <= startMin) continue;

      const location = shift.locationName || defaultHospital;
      const label = shift.sessionLabel || (startMin < 12 * 60 ? 'Morning OPD' : startMin < 17 * 60 ? 'Afternoon OPD' : 'Evening OPD');

      if (shift.mode === 'token') {
        const count = Math.min(Math.max(Number(shift.maxTokens || 20), 1), 60);
        const step = (endMin - startMin) / count;
        for (let idx = 0; idx < count; idx++) {
          const slotMin = Math.floor(startMin + idx * step);
          if (dateStr === todayStr && slotMin <= currentMin) continue;
          const slotTime = minutesToTime(slotMin);
          const key = `${dateStr}|${slotTime}`;
          if (existingSet.has(key)) continue;
          existingSet.add(key);

          dates.push(dateStr);
          times.push(slotTime);
          modes.push('token');
          tokens.push(idx + 1);
          labels.push(label);
          locations.push(location);
        }
      } else {
        const duration = Math.min(Math.max(Number(shift.slotDurationMinutes || 15), 10), 180);
        for (let min = startMin; min + duration <= endMin; min += duration) {
          if (dateStr === todayStr && min <= currentMin) continue;
          const slotTime = minutesToTime(min);
          const key = `${dateStr}|${slotTime}`;
          if (existingSet.has(key)) continue;
          existingSet.add(key);

          dates.push(dateStr);
          times.push(slotTime);
          modes.push('slot');
          tokens.push(null);
          labels.push(label);
          locations.push(location);
        }
      }
    }
  }

  if (dates.length === 0) return 0;

  const { rowCount } = await pool.query(
    `INSERT INTO "Slot" ("doctorId", "bookingDate", "slotTime", "status", "mode", "tokenNumber", "sessionLabel", "locationName")
     SELECT $1, d::date, t::time, 'available', m, tk, lb, loc
     FROM UNNEST($2::text[], $3::text[], $4::text[], $5::int[], $6::text[], $7::text[])
       AS u(d, t, m, tk, lb, loc)`,
    [doctorId, dates, times, modes, tokens, labels, locations]
  );

  return rowCount || 0;
}

/**
 * Compute live OPD queue snapshot for a doctor today.
 */
export async function buildDoctorQueueSnapshot(doctorId) {
  const { rows: docRows } = await pool.query(
    `SELECT id, name,
            CASE WHEN "opdStatusDate" = CURRENT_DATE THEN COALESCE("opdStatus", 'normal') ELSE 'normal' END AS "opdStatus",
            CASE WHEN "opdStatusDate" = CURRENT_DATE THEN COALESCE("opdDelayMinutes", 0) ELSE 0 END AS "opdDelayMinutes",
            CASE WHEN "opdStatusDate" = CURRENT_DATE THEN "opdNote" ELSE NULL END AS "opdNote",
            "opdPausedAt"
     FROM "Doctor"
     WHERE id = $1`,
    [doctorId]
  );

  const doctor = docRows[0] || {
    id: doctorId,
    opdStatus: 'normal',
    opdDelayMinutes: 0,
    opdNote: null,
  };

  const { rows: todayAppts } = await pool.query(
    `SELECT a.id, a."userId", TO_CHAR(a."slotTime", 'HH24:MI') AS "slotTime",
            a.status, a."tokenNumber", a."sessionLabel", a."locationName",
            u.name AS "patientName"
     FROM "Appointment" a
     JOIN "User" u ON a."userId" = u.id
     WHERE a."doctorId" = $1
       AND a."appointmentDate" = CURRENT_DATE
       AND a.status != 'cancelled'
     ORDER BY COALESCE(a."tokenNumber", 9999) ASC, a."slotTime" ASC, a.id ASC`,
    [doctorId]
  );

  const completedCount = todayAppts.filter(a => a.status === 'completed').length;
  const activeAppt = todayAppts.find(a => a.status === 'in_progress')
    || todayAppts.find(a => a.status === 'confirmed' || a.status === 'pending')
    || null;

  const currentToken = activeAppt
    ? (activeAppt.tokenNumber || completedCount + 1)
    : completedCount;

  return {
    doctorId: String(doctorId),
    opdStatus: doctor.opdStatus,
    opdDelayMinutes: Number(doctor.opdDelayMinutes || 0),
    opdNote: doctor.opdNote || null,
    currentToken,
    currentAppointmentId: activeAppt ? activeAppt.id : null,
    completedCount,
    waitingCount: todayAppts.filter(a => ['pending', 'confirmed', 'in_progress', 'on_hold'].includes(a.status)).length,
    queue: todayAppts,
  };
}

// GET /api/doctor/shifts
export async function getDoctorShifts(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT id, "dayOfWeek", TO_CHAR("startTime", 'HH24:MI') AS "startTime", TO_CHAR("endTime", 'HH24:MI') AS "endTime",
              "slotDurationMinutes", "mode", "maxTokens", "sessionLabel", "locationName", "isActive"
       FROM "DoctorShift"
       WHERE "doctorId" = $1 AND "isActive" = true
       ORDER BY "dayOfWeek" ASC, "startTime" ASC`,
      [req.user.id]
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    console.error('getDoctorShifts error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// PUT /api/doctor/shifts
export async function saveDoctorShifts(req, res) {
  const doctorId = req.user.id;
  const { shifts, rollingDaysAhead } = req.body;

  if (!Array.isArray(shifts)) {
    return res.status(400).json({ success: false, message: 'shifts array is required.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (rollingDaysAhead !== undefined) {
      const days = Math.min(Math.max(Number(rollingDaysAhead) || 14, 1), 30);
      await client.query(`UPDATE "Doctor" SET "rollingDaysAhead" = $1, "updated_at" = NOW() WHERE id = $2`, [days, doctorId]);
    }

    await client.query(`DELETE FROM "DoctorShift" WHERE "doctorId" = $1`, [doctorId]);

    for (const shift of shifts) {
      const dow = Number(shift.dayOfWeek);
      if (dow < 0 || dow > 6 || !shift.startTime || !shift.endTime) continue;
      if (timeToMinutes(shift.endTime) <= timeToMinutes(shift.startTime)) continue;

      await client.query(
        `INSERT INTO "DoctorShift" ("doctorId", "dayOfWeek", "startTime", "endTime", "slotDurationMinutes", "mode", "maxTokens", "sessionLabel", "locationName", "isActive")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)`,
        [
          doctorId,
          dow,
          shift.startTime,
          shift.endTime,
          Number(shift.slotDurationMinutes || 15),
          shift.mode === 'token' ? 'token' : 'slot',
          shift.mode === 'token' ? Number(shift.maxTokens || 20) : null,
          shift.sessionLabel || null,
          shift.locationName || null,
        ]
      );
    }

    await client.query('COMMIT');
    const createdCount = await ensureRollingSlotsForDoctor(doctorId);

    const { rows: saved } = await pool.query(
      `SELECT id, "dayOfWeek", TO_CHAR("startTime", 'HH24:MI') AS "startTime", TO_CHAR("endTime", 'HH24:MI') AS "endTime",
              "slotDurationMinutes", "mode", "maxTokens", "sessionLabel", "locationName", "isActive"
       FROM "DoctorShift" WHERE "doctorId" = $1 ORDER BY "dayOfWeek" ASC, "startTime" ASC`,
      [doctorId]
    );

    return res.status(200).json({
      success: true,
      message: `Standing schedule saved. ${createdCount} upcoming slots generated.`,
      generatedCount: createdCount,
      data: saved,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('saveDoctorShifts error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  } finally {
    client.release();
  }
}

// GET /api/doctor/leaves
export async function getDoctorLeaves(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT id, TO_CHAR("leaveDate", 'YYYY-MM-DD') AS "leaveDate", reason
       FROM "DoctorLeave"
       WHERE "doctorId" = $1 AND "leaveDate" >= CURRENT_DATE
       ORDER BY "leaveDate" ASC`,
      [req.user.id]
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    console.error('getDoctorLeaves error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// POST /api/doctor/leaves
export async function addDoctorLeave(req, res) {
  const doctorId = req.user.id;
  const { leaveDate, reason } = req.body;
  if (!leaveDate) {
    return res.status(400).json({ success: false, message: 'leaveDate is required (YYYY-MM-DD).' });
  }

  try {
    await pool.query(
      `INSERT INTO "DoctorLeave" ("doctorId", "leaveDate", "reason")
       VALUES ($1, $2::date, $3)
       ON CONFLICT ("doctorId", "leaveDate") DO UPDATE SET "reason" = EXCLUDED."reason"`,
      [doctorId, leaveDate, reason || 'Doctor unavailable']
    );

    // Clear unbooked slots on that leave date
    const { rowCount: clearedSlots } = await pool.query(
      `DELETE FROM "Slot" WHERE "doctorId" = $1 AND "bookingDate" = $2::date AND status = 'available'`,
      [doctorId, leaveDate]
    );

    return res.status(201).json({
      success: true,
      message: `Marked ${leaveDate} as off. ${clearedSlots} unbooked slots cleared.`,
      clearedSlots,
    });
  } catch (error) {
    console.error('addDoctorLeave error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// DELETE /api/doctor/leaves/:leaveDate
export async function removeDoctorLeave(req, res) {
  try {
    await pool.query(
      `DELETE FROM "DoctorLeave" WHERE "doctorId" = $1 AND "leaveDate" = $2::date`,
      [req.user.id, req.params.leaveDate]
    );
    const restored = await ensureRollingSlotsForDoctor(req.user.id);
    return res.status(200).json({ success: true, message: 'Leave removed.', restoredSlots: restored });
  } catch (error) {
    console.error('removeDoctorLeave error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// PATCH /api/doctor/opd/status
export async function updateOpdStatus(req, res) {
  const doctorId = req.user.id;
  const { status, delayMinutes, note } = req.body;

  if (!['normal', 'paused', 'delayed'].includes(status)) {
    return res.status(400).json({ success: false, message: 'status must be normal, paused, or delayed.' });
  }

  try {
    const { rows: prevRows } = await pool.query(
      `SELECT name, "opdStatus", "opdPausedAt", "opdDelayMinutes" FROM "Doctor" WHERE id = $1`,
      [doctorId]
    );
    const prev = prevRows[0] || {};
    let nextStatus = status;
    let nextDelay = Number(delayMinutes ?? prev.opdDelayMinutes ?? 0);
    let nextPausedAt = null;

    if (status === 'paused') {
      nextPausedAt = new Date();
      nextDelay = Number(delayMinutes ?? 30);
    } else if (status === 'normal' && prev.opdStatus === 'paused' && prev.opdPausedAt && delayMinutes === undefined) {
      const elapsed = Math.max(0, Math.round((Date.now() - new Date(prev.opdPausedAt).getTime()) / 60000));
      nextDelay = elapsed;
      nextStatus = elapsed > 5 ? 'delayed' : 'normal';
    } else if (status === 'normal' && delayMinutes === 0) {
      nextDelay = 0;
    }

    await pool.query(
      `UPDATE "Doctor"
       SET "opdStatus" = $1, "opdDelayMinutes" = $2, "opdPausedAt" = $3,
           "opdStatusDate" = CURRENT_DATE, "opdNote" = $4, "updated_at" = NOW()
       WHERE id = $5`,
      [nextStatus, nextDelay, nextPausedAt, note || null, doctorId]
    );

    const snapshot = await buildDoctorQueueSnapshot(doctorId);
    emitDoctorQueueUpdate(doctorId, snapshot);

    // Notify today's waiting patients via Expo Push
    const { rows: tokens } = await pool.query(
      `SELECT DISTINCT u."expoPushToken"
       FROM "Appointment" a
       JOIN "User" u ON a."userId" = u.id
       WHERE a."doctorId" = $1 AND a."appointmentDate" = CURRENT_DATE
         AND a.status IN ('pending', 'confirmed', 'in_progress', 'on_hold')
         AND u."expoPushToken" IS NOT NULL`,
      [doctorId]
    );

    const docLabel = prev.name ? `Dr. ${prev.name}` : 'Your doctor';
    if (nextStatus === 'paused') {
      await sendExpoPushNotifications(
        tokens.map(t => t.expoPushToken),
        'OPD Temporarily Paused',
        `${docLabel} stepped out (${note || 'ward round'}). Est. delay ~${nextDelay} min. Your turn is safe.`,
        { doctorId: String(doctorId), opdStatus: nextStatus }
      );
    } else {
      await sendExpoPushNotifications(
        tokens.map(t => t.expoPushToken),
        'OPD Resumed',
        nextDelay > 0
          ? `${docLabel} has resumed consultations (running ~${nextDelay} min behind schedule).`
          : `${docLabel} is now consulting on schedule.`,
        { doctorId: String(doctorId), opdStatus: nextStatus }
      );
    }

    return res.status(200).json({ success: true, data: snapshot });
  } catch (error) {
    console.error('updateOpdStatus error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// POST /api/doctor/opd/next
export async function callNextPatient(req, res) {
  const doctorId = req.user.id;
  const { currentAppointmentId, action = 'complete' } = req.body || {};

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (currentAppointmentId) {
      const targetStatus = action === 'skip' ? 'on_hold' : 'completed';
      const { rows: curRows } = await client.query(
        `UPDATE "Appointment"
         SET status = $1, "updated_at" = NOW()
         WHERE id = $2 AND "doctorId" = $3
         RETURNING id, "slotId"`,
        [targetStatus, currentAppointmentId, doctorId]
      );
      if (curRows[0]?.slotId && targetStatus === 'completed') {
        await client.query(`UPDATE "Slot" SET status = 'completed', "updated_at" = NOW() WHERE id = $1`, [curRows[0].slotId]);
      }
    }

    // Promote next waiting appointment today to in_progress
    const { rows: nextRows } = await client.query(
      `SELECT id, "userId", "tokenNumber"
       FROM "Appointment"
       WHERE "doctorId" = $1 AND "appointmentDate" = CURRENT_DATE
         AND status IN ('confirmed', 'pending')
       ORDER BY COALESCE("tokenNumber", 9999) ASC, "slotTime" ASC, id ASC
       LIMIT 3
       FOR UPDATE`,
      [doctorId]
    );

    if (nextRows.length > 0) {
      await client.query(
        `UPDATE "Appointment" SET status = 'in_progress', "updated_at" = NOW() WHERE id = $1`,
        [nextRows[0].id]
      );
    }

    await client.query('COMMIT');

    const snapshot = await buildDoctorQueueSnapshot(doctorId);
    emitDoctorQueueUpdate(doctorId, snapshot);

    // Send turn notifications (Now Serving + 2-ahead alert)
    if (nextRows.length > 0) {
      const targetUserIds = [nextRows[0].userId, nextRows[2]?.userId].filter(Boolean);
      if (targetUserIds.length > 0) {
        const { rows: tokenRows } = await pool.query(
          `SELECT id, "expoPushToken" FROM "User" WHERE id = ANY($1::int[]) AND "expoPushToken" IS NOT NULL`,
          [targetUserIds]
        );
        const byUser = new Map(tokenRows.map(r => [String(r.id), r.expoPushToken]));

        const nowToken = byUser.get(String(nextRows[0].userId));
        if (nowToken) {
          await sendExpoPushNotifications(
            [nowToken],
            'It Is Your Turn!',
            `Please proceed to the consultation room${nextRows[0].tokenNumber ? ` (Token #${nextRows[0].tokenNumber})` : ''}.`,
            { appointmentId: String(nextRows[0].id) }
          );
        }

        const upcomingToken = nextRows[2] ? byUser.get(String(nextRows[2].userId)) : null;
        if (upcomingToken) {
          await sendExpoPushNotifications(
            [upcomingToken],
            'Almost Your Turn',
            `Only 2 patients ahead of you${nextRows[2].tokenNumber ? ` (Token #${nextRows[2].tokenNumber})` : ''}.`,
            { appointmentId: String(nextRows[2].id) }
          );
        }
      }
    }

    return res.status(200).json({ success: true, data: snapshot });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('callNextPatient error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  } finally {
    client.release();
  }
}

// GET /api/doctor/opd/queue
export async function getDoctorLiveQueue(req, res) {
  try {
    const snapshot = await buildDoctorQueueSnapshot(req.user.id);
    return res.status(200).json({ success: true, data: snapshot });
  } catch (error) {
    console.error('getDoctorLiveQueue error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// GET /api/user/meetings/:id/live-status
export async function getAppointmentLiveStatus(req, res) {
  const userId = req.user.id;
  const { id } = req.params;

  try {
    const { rows } = await pool.query(
      `SELECT a.id, a."doctorId", a.status, a."tokenNumber", a."sessionLabel", a."locationName",
              TO_CHAR(a."appointmentDate", 'YYYY-MM-DD') AS "appointmentDate",
              TO_CHAR(a."slotTime", 'HH24:MI') AS "slotTime"
       FROM "Appointment" a
       WHERE a.id = $1 AND a."userId" = $2`,
      [id, userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Appointment not found.' });
    }

    const appt = rows[0];
    const snapshot = await buildDoctorQueueSnapshot(appt.doctorId);

    const idx = snapshot.queue.findIndex(q => Number(q.id) === Number(appt.id));
    const aheadCount = idx >= 0
      ? snapshot.queue.slice(0, idx).filter(q => ['pending', 'confirmed', 'in_progress'].includes(q.status)).length
      : 0;

    return res.status(200).json({
      success: true,
      data: {
        appointmentId: appt.id,
        appointmentStatus: appt.status,
        yourToken: appt.tokenNumber,
        sessionLabel: appt.sessionLabel,
        locationName: appt.locationName,
        currentToken: snapshot.currentToken,
        patientsAhead: aheadCount,
        opdStatus: snapshot.opdStatus,
        opdDelayMinutes: snapshot.opdDelayMinutes,
        opdNote: snapshot.opdNote,
        estimatedWaitMinutes: aheadCount * 12 + snapshot.opdDelayMinutes,
      },
    });
  } catch (error) {
    console.error('getAppointmentLiveStatus error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// GET /api/user/doctor/:doctorId/live-queue (SSE stream)
export async function streamDoctorQueue(req, res) {
  const { doctorId } = req.params;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (payload) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const initial = await buildDoctorQueueSnapshot(doctorId);
    sendEvent(initial);
  } catch { /* ignore */ }

  const listener = (payload) => sendEvent(payload);
  const channel = `doctor:${String(doctorId)}`;
  const { queueEvents } = await import('../utils/queueEvents.js');
  queueEvents.on(channel, listener);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    queueEvents.off(channel, listener);
  });
}

import crypto from 'crypto';
import { pool } from '../config/db.js';

const ensureEmergencyTable = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "Emergency" (
      "id" SERIAL PRIMARY KEY,
      "emergencyId" VARCHAR UNIQUE NOT NULL,
      "userId" INTEGER NOT NULL,
      "userRole" VARCHAR DEFAULT 'user',
      "latitude" NUMERIC(10, 7) NOT NULL,
      "longitude" NUMERIC(10, 7) NOT NULL,
      "locationAccuracy" NUMERIC(8, 2),
      "emergencyToken" VARCHAR UNIQUE NOT NULL,
      "tokenExpiresAt" TIMESTAMP NOT NULL,
      "qrPayload" TEXT NOT NULL,
      "status" VARCHAR DEFAULT 'active',
      "familyNotificationsQueued" INTEGER DEFAULT 0,
      "resolvedAt" TIMESTAMP,
      "created_at" TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
};

/**
 * POST /api/emergency/create
 * Creates an active SOS emergency alert with GPS coordinates, responder QR payload, and short-lived token.
 */
export const createEmergency = async (req, res) => {
  const userId = req.user?.id;
  const userRole = req.user?.role || 'user';
  const { latitude, longitude, location_accuracy } = req.body || {};

  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return res.status(400).json({
      success: false,
      message: 'Valid latitude and longitude coordinates are required.',
    });
  }

  const accuracy = location_accuracy !== undefined && location_accuracy !== null && Number.isFinite(Number(location_accuracy))
    ? Number(location_accuracy)
    : null;

  try {
    await ensureEmergencyTable();

    // Fetch patient/user profile & emergency contact summary if available
    let personName = 'MediRaksha User';
    let personPhone = null;
    let emergencyContact = null;
    let bloodGroup = null;
    let allergies = null;
    let knownConditions = null;

    try {
      if (userRole === 'doctor') {
        const { rows } = await pool.query(`SELECT name, number FROM "Doctor" WHERE id = $1`, [userId]);
        if (rows[0]) {
          personName = rows[0].name || personName;
          personPhone = rows[0].number || null;
        }
      } else {
        const { rows } = await pool.query(`SELECT name, number FROM "User" WHERE id = $1`, [userId]);
        if (rows[0]) {
          personName = rows[0].name || personName;
          personPhone = rows[0].number || null;
        }
        const { rows: summaryRows } = await pool.query(
          `SELECT blood_group, known_conditions, allergies, emergency_contact
           FROM patient_summaries WHERE user_id = $1 LIMIT 1`,
          [String(userId)]
        ).catch(() => ({ rows: [] }));
        if (summaryRows[0]) {
          bloodGroup = summaryRows[0].blood_group || null;
          knownConditions = summaryRows[0].known_conditions || null;
          allergies = summaryRows[0].allergies || null;
          emergencyContact = summaryRows[0].emergency_contact || null;
        }
      }
    } catch (lookupErr) {
      console.warn('Emergency profile lookup warning:', lookupErr.message);
    }

    const emergencyId = `EMG-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const emergencyToken = crypto.randomBytes(12).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes
    const familyNotificationsQueued = emergencyContact ? 1 : 0;

    const qrPayloadObj = {
      emergency_id: emergencyId,
      token: emergencyToken,
      name: personName,
      phone: personPhone,
      lat,
      lng,
      maps_url: `https://maps.google.com/?q=${lat},${lng}`,
      blood_group: bloodGroup,
      allergies,
      conditions: knownConditions,
      emergency_contact: emergencyContact,
      expires_at: expiresAt.toISOString(),
    };
    const qrPayload = JSON.stringify(qrPayloadObj);

    const { rows } = await pool.query(
      `INSERT INTO "Emergency"
       ("emergencyId", "userId", "userRole", "latitude", "longitude", "locationAccuracy", "emergencyToken", "tokenExpiresAt", "qrPayload", "status", "familyNotificationsQueued")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', $10)
       RETURNING "emergencyId", "status", "emergencyToken", "tokenExpiresAt", "qrPayload", "familyNotificationsQueued", "created_at"`,
      [emergencyId, userId, userRole, lat, lng, accuracy, emergencyToken, expiresAt, qrPayload, familyNotificationsQueued]
    );

    const created = rows[0];
    return res.status(201).json({
      success: true,
      message: 'Emergency SOS alert created successfully.',
      data: {
        emergency_id: created.emergencyId,
        status: created.status,
        emergency_token: created.emergencyToken,
        token_expires_at: new Date(created.tokenExpiresAt).toISOString(),
        qr_payload: created.qrPayload,
        family_notifications_queued: created.familyNotificationsQueued,
        created_at: new Date(created.created_at).toISOString(),
      },
    });
  } catch (error) {
    console.error('createEmergency error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error while creating emergency alert.',
    });
  }
};

/**
 * GET /api/emergency/my
 * Lists emergency alerts created by the authenticated user.
 */
export const getMyEmergencies = async (req, res) => {
  try {
    await ensureEmergencyTable();
    const { rows } = await pool.query(
      `SELECT "emergencyId" AS emergency_id, status, "latitude", "longitude", "emergencyToken" AS emergency_token,
              "tokenExpiresAt" AS token_expires_at, "qrPayload" AS qr_payload,
              "familyNotificationsQueued" AS family_notifications_queued, created_at
       FROM "Emergency"
       WHERE "userId" = $1
       ORDER BY created_at DESC
       LIMIT 20`,
      [req.user.id]
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    console.error('getMyEmergencies error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * GET /api/emergency/verify/:token
 * Allows responders to verify an emergency token and retrieve location + medical summary.
 */
export const verifyEmergencyToken = async (req, res) => {
  const token = String(req.params.token || '').trim().toUpperCase();
  if (!token) {
    return res.status(400).json({ success: false, message: 'Emergency token is required.' });
  }

  try {
    await ensureEmergencyTable();
    const { rows } = await pool.query(
      `SELECT "emergencyId" AS emergency_id, status, latitude, longitude, "locationAccuracy" AS location_accuracy,
              "tokenExpiresAt" AS token_expires_at, "qrPayload" AS qr_payload, created_at
       FROM "Emergency"
       WHERE "emergencyToken" = $1
       LIMIT 1`,
      [token]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Emergency token not found.' });
    }

    const record = rows[0];
    const isExpired = new Date(record.token_expires_at).getTime() < Date.now();
    return res.status(200).json({
      success: true,
      data: {
        ...record,
        expired: isExpired,
      },
    });
  } catch (error) {
    console.error('verifyEmergencyToken error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * PATCH /api/emergency/:emergencyId/resolve
 * Marks an active emergency alert as resolved.
 */
export const resolveEmergency = async (req, res) => {
  const { emergencyId } = req.params;
  try {
    await ensureEmergencyTable();
    const { rows } = await pool.query(
      `UPDATE "Emergency"
       SET status = 'resolved', "resolvedAt" = NOW(), updated_at = NOW()
       WHERE "emergencyId" = $1 AND "userId" = $2
       RETURNING "emergencyId" AS emergency_id, status, "resolvedAt" AS resolved_at`,
      [emergencyId, req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Emergency record not found.' });
    }

    return res.status(200).json({ success: true, data: rows[0] });
  } catch (error) {
    console.error('resolveEmergency error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

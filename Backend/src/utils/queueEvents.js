import { EventEmitter } from 'events';

/**
 * In-memory pub/sub for live OPD queue & ward-round status broadcasts (SSE).
 * Keeps Express 4 zero-dependency and automatically resets cleanly on Render restarts.
 */
export const queueEvents = new EventEmitter();
queueEvents.setMaxListeners(200);

export const emitDoctorQueueUpdate = (doctorId, payload) => {
  if (!doctorId) return;
  queueEvents.emit(`doctor:${String(doctorId)}`, {
    ...payload,
    doctorId: String(doctorId),
    emittedAt: new Date().toISOString(),
  });
};

/**
 * Send push notifications via Expo Push API (non-blocking, best-effort).
 */
export const sendExpoPushNotifications = async (tokens, title, body, data = {}) => {
  const validTokens = [...new Set((tokens || []).filter(t => typeof t === 'string' && t.startsWith('ExponentPushToken')))];
  if (validTokens.length === 0) return;

  const messages = validTokens.map(to => ({
    to,
    sound: 'default',
    title,
    body,
    data,
  }));

  try {
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });
  } catch (err) {
    console.warn('Expo push notification delivery skipped:', err?.message || err);
  }
};

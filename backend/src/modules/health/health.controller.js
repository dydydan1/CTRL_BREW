const DB_CHECK_TIMEOUT_MS = 2000;

export function createHealthController(db) {
  return async function getHealth(req, res) {
    let database = 'up';

    try {
      await db.raw('SELECT 1').timeout(DB_CHECK_TIMEOUT_MS, { cancel: true });
    } catch (error) {
      req.log.warn({ err: error }, 'Health check: database unreachable');
      database = 'down';
    }

    const healthy = database === 'up';
    res.status(healthy ? 200 : 503).json({
      data: {
        status: healthy ? 'ok' : 'unavailable',
        database,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
    });
  };
}

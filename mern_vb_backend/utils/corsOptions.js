/**
 * CORS allowlist for the API.
 * Allowed: FRONTEND_URL, any comma-separated CORS_ORIGINS, and the Vite dev
 * origins outside production. Requests with no Origin header (webhooks,
 * server-to-server, curl, health checks) always pass. A disallowed origin gets
 * no CORS headers (callback(null, false)), never an Error, so it is not a 500.
 */
function getAllowedOrigins(env = process.env) {
  const origins = [];
  if (env.FRONTEND_URL) origins.push(env.FRONTEND_URL.trim());
  if (env.CORS_ORIGINS) {
    origins.push(...env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean));
  }
  if (env.NODE_ENV !== 'production') {
    origins.push('http://localhost:5173', 'http://127.0.0.1:5173');
  }
  // Browsers send origins without a trailing slash.
  return new Set(origins.map((o) => o.replace(/\/+$/, '')));
}

function buildCorsOptions(env = process.env) {
  const allowed = getAllowedOrigins(env);
  return {
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      return callback(null, allowed.has(origin));
    },
    allowedHeaders: ['Content-Type', 'Authorization'],
  };
}

module.exports = { getAllowedOrigins, buildCorsOptions };

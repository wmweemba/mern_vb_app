const helmet = require('helmet');
const cors = require('cors');
const { buildCorsOptions } = require('./corsOptions');

/** Security headers + CORS, shared by server.js and tests. Mount first. */
function applySecurity(app, env = process.env) {
  app.disable('x-powered-by');
  app.use(helmet({
    // JSON API, serves no HTML.
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    // Default helmet keeps HSTS on; the frontend is on a different origin and
    // reads these responses, so allow cross-origin resource loads.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }));
  app.use(cors(buildCorsOptions(env)));
}

module.exports = { applySecurity };

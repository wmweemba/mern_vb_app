/**
 * Respond 500 with a fixed public message. The full error goes to the server
 * log only; err.message, details and stack never reach the client.
 */
function sendServerError(res, err, publicMessage = 'Internal server error') {
  console.error(`[500] ${publicMessage}:`, err);
  return res.status(500).json({ error: publicMessage });
}

module.exports = { sendServerError };

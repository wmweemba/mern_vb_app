const express = require('express');
const router = express.Router();
const ctl = require('../controllers/penaltyReviewController');
const { verifyToken, requireRole } = require('../middleware/auth');
const { resolveGroup } = require('../middleware/resolveGroup');
const { checkTrial } = require('../middleware/checkTrial');

const base = [
  verifyToken, resolveGroup, checkTrial,
  requireRole(['admin', 'treasurer', 'loan_officer']),
  ctl.requirePenaltyRules,
];

// Static routes before /:id (Express 5 order).
router.get('/meetings', ...base, ctl.meetings);
router.post('/run', ...base, ctl.run);
router.get('/', ...base, ctl.list);
router.get('/:id', ...base, ctl.getOne);
router.patch('/:id/lines/:lineId', ...base, ctl.decide);
router.post('/:id/apply', ...base, ctl.apply);

module.exports = router;

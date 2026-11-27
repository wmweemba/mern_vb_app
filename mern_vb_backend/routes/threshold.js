const express = require('express');
const router = express.Router();
const ctl = require('../controllers/thresholdController');
const { verifyToken, requireRole } = require('../middleware/auth');
const { resolveGroup } = require('../middleware/resolveGroup');
const { checkTrial } = require('../middleware/checkTrial');

const base = [
  verifyToken, resolveGroup, checkTrial,
  requireRole(['admin', 'treasurer', 'loan_officer']),
  ctl.requireForcedBorrowing,
];

router.get('/inputs', ...base, ctl.getInputs);
router.post('/preview', ...base, ctl.preview);
router.post('/issue', ...base, ctl.issue);
router.put('/', ...base, ctl.saveDraft);

module.exports = router;

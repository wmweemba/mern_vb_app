const express = require('express');
const router = express.Router();
const ctl = require('../controllers/memberCreditController');
const { verifyToken } = require('../middleware/auth');
const { resolveGroup } = require('../middleware/resolveGroup');
const { checkTrial } = require('../middleware/checkTrial');
const { CREDIT_ROLES } = require('../utils/memberCredit');

const allowRoles = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }
  next();
};
const base = [verifyToken, resolveGroup, checkTrial];

// Static routes before /:userId (Express 5).
router.get('/', ...base, ctl.getBalances);
router.get('/me', ...base, ctl.getOwnCredit);
router.get('/available', ...base, allowRoles(...CREDIT_ROLES), ctl.getAvailable);
router.post('/deposit', ...base, allowRoles(...CREDIT_ROLES), ctl.deposit);
router.post('/refund', ...base, allowRoles(...CREDIT_ROLES), ctl.refund);
router.post('/:id/reverse', ...base, allowRoles(...CREDIT_ROLES), ctl.reverseCredit);
router.get('/:userId', ...base, ctl.getMemberCredit);

module.exports = router;

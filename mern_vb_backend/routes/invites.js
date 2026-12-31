const express = require('express');
const router = express.Router();
const { verifyToken, requireRole } = require('../middleware/auth');
const { resolveGroup } = require('../middleware/resolveGroup');
const inviteController = require('../controllers/inviteController');

const officers = requireRole(['admin', 'treasurer', 'loan_officer']);

// Treasurer/admin generates invite link (requires group context)
router.post('/', verifyToken, resolveGroup, officers, inviteController.createInvite);
router.get('/', verifyToken, resolveGroup, officers, inviteController.getInvites);

// Member accepts invite (Clerk-authenticated but NO resolveGroup — they don't have a group yet)
router.post('/accept', verifyToken, inviteController.acceptInvite);

// Clerk email-based invites
router.post('/email', verifyToken, resolveGroup, inviteController.inviteByEmail);
router.get('/pending', verifyToken, resolveGroup, inviteController.getPendingInvites);
router.post('/:id/resend', verifyToken, resolveGroup, inviteController.resendInvite);
router.delete('/:id', verifyToken, resolveGroup, inviteController.cancelInvite);

module.exports = router;

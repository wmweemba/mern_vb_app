const mongoose = require('mongoose');
const GroupMember = require('../models/GroupMember');
const PendingInvite = require('../models/PendingInvite');
const InviteToken = require('../models/InviteToken');
const { checkRemoval } = require('../utils/memberRemoval');
const { lockMember } = require('../utils/memberGuard');
const { sendServerError } = require('../utils/sendServerError');

exports.getUsers = async (req, res) => {
  try {
    const members = await GroupMember.find({ ...req.groupScope, active: true, deletedAt: null })
      .select('-clerkUserId');
    res.json(members);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch users' });
  }
};

// createUser is removed — members are added via the invite flow
exports.createUser = async (req, res) => {
  res.status(410).json({ error: 'Direct user creation is disabled. Use the invite flow instead.' });
};

const findActiveMember = (req, session = null) =>
  GroupMember.findOne({ _id: req.params.id, ...req.groupScope, active: true, deletedAt: null }).session(session);

exports.getRemovalCheck = async (req, res) => {
  try {
    const member = await findActiveMember(req);
    if (!member) return res.status(404).json({ error: 'Member not found' });
    res.json(await checkRemoval({ groupScope: req.groupScope, member, actingMemberId: req.memberId }));
  } catch (err) {
    sendServerError(res, err, 'Failed to check member');
  }
};

// Deactivates, never deletes: the member's records keep pointing at them, and a new
// invite can bring them back.
exports.deleteUser = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    let status = 200;
    let body;
    await session.withTransaction(async () => {
      status = 200;
      await lockMember(req.params.id, session);
      const member = await findActiveMember(req, session);
      if (!member) { status = 404; body = { error: 'Member not found' }; return; }
      const { blockers } = await checkRemoval({ groupScope: req.groupScope, member, actingMemberId: req.memberId, session });
      if (blockers.length) { status = 409; body = { error: blockers.join(' '), blockers }; return; }
      member.active = false;
      await member.save({ session });
      // An unused invite would let them straight back in.
      if (member.email) {
        const invite = { ...req.groupScope, email: member.email.toLowerCase().trim() };
        await PendingInvite.deleteMany(invite, { session });
        await InviteToken.deleteMany({ ...invite, usedAt: null }, { session });
      }
      body = { message: 'Member removed' };
    });
    res.status(status).json(body);
  } catch (err) {
    sendServerError(res, err, 'Failed to remove member');
  } finally {
    await session.endSession();
  }
};

exports.changePassword = async (req, res) => {
  // Password management is now handled by Clerk
  res.status(410).json({ error: 'Password management is handled by Clerk.' });
};

exports.updateUser = async (req, res) => {
  const { id } = req.params;
  const { name, email, phone, role } = req.body;
  try {
    const member = await GroupMember.findOne({ _id: id, ...req.groupScope });
    if (!member) return res.status(404).json({ error: 'Member not found' });
    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) return res.status(400).json({ error: 'Name is required' });
      // Payments are recorded against a member by name, so names must stay distinct.
      if (trimmed !== member.name) {
        const taken = await GroupMember.findOne({ ...req.groupScope, _id: { $ne: member._id }, name: trimmed, active: true, deletedAt: null });
        if (taken) return res.status(409).json({ error: 'Another member already has that name' });
      }
      member.name = trimmed;
    }
    if (email !== undefined) {
      const changed = String(email).trim().toLowerCase() !== String(member.email || '').toLowerCase();
      // Changing it here would not change the address they sign in with.
      if (changed && member.isVerified) {
        return res.status(409).json({ error: 'This member has joined, so only they can change their email' });
      }
      member.email = email;
    }
    if (phone !== undefined) member.phone = phone;
    if (role !== undefined) member.role = role;
    await member.save();
    res.json({ message: 'Member updated successfully' });
  } catch (err) {
    sendServerError(res, err, 'Failed to update member');
  }
};

// Self-service: any authenticated group member can add/update their own
// email. Members can end up with a blank email (e.g. added by an admin, or
// signed up via a flow that didn't collect one) which silently blocks
// email-dependent features like support tickets — this lets them fix it
// themselves instead of needing an admin edit.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

exports.updateMyEmail = async (req, res) => {
  try {
    if (!req.member) {
      return res.status(400).json({ error: 'No group membership found.' });
    }
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || !EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    req.member.email = email;
    await req.member.save();
    res.json({ message: 'Email updated successfully', email });
  } catch (err) {
    sendServerError(res, err, 'Failed to update email');
  }
};

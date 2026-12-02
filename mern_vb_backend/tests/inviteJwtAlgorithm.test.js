process.env.INVITE_JWT_SECRET = 'test-invite-secret';

jest.mock('../models/InviteToken', () => ({ findOne: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) }));
jest.mock('../models/GroupMember', () => ({}));
jest.mock('../models/Group', () => ({}));
jest.mock('../models/PendingInvite', () => ({}));
jest.mock('../utils/planLimits', () => ({ getMemberLimitStatus: jest.fn() }));
jest.mock('@clerk/express', () => ({ getAuth: jest.fn(() => ({})), clerkClient: {} }));

const jwt = require('jsonwebtoken');
const { acceptInvite, createInvite } = require('../controllers/inviteController');

const SECRET = process.env.INVITE_JWT_SECRET;
const payload = { groupId: 'g1', role: 'member', invitedBy: 'm1', name: 'Test' };

const mockRes = () => {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};
const accept = async (token) => {
  const res = mockRes();
  await acceptInvite({ body: { token } }, res);
  return res;
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

describe('invite JWT algorithm pinning', () => {
  it('createInvite signs with HS256', async () => {
    const res = mockRes();
    await createInvite({ body: { name: 'A' }, groupId: 'g1', memberId: 'm1' }, res);
    const { token } = res.json.mock.calls[0][0];
    expect(jwt.decode(token, { complete: true }).header.alg).toBe('HS256');
  });

  it('accepts a valid HS256 token (gets past verification)', async () => {
    const token = jwt.sign(payload, SECRET, { algorithm: 'HS256', expiresIn: '1h' });
    const res = await accept(token);
    // Verification passed; the mocked InviteToken lookup then returns nothing.
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invite not found' });
  });

  it('rejects an alg:none token', async () => {
    const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ ...payload, exp: Math.floor(Date.now() / 1000) + 3600 })}.`;
    const res = await accept(token);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired invite token' });
  });

  it('rejects an HS512 token signed with the same secret', async () => {
    const token = jwt.sign(payload, SECRET, { algorithm: 'HS512', expiresIn: '1h' });
    const res = await accept(token);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired invite token' });
  });
});

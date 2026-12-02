const { sendServerError } = require('../utils/sendServerError');

const mockRes = () => {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

describe('sendServerError', () => {
  let spy;
  beforeEach(() => { spy = jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => spy.mockRestore());

  it('responds 500 with only the public message', () => {
    const res = mockRes();
    const err = new Error('E11000 duplicate key at mongodb://user:pw@host');
    sendServerError(res, err, 'Failed to save thing');
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'Failed to save thing' });
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toMatch(/E11000|mongodb|stack/);
  });

  it('logs the full error server-side', () => {
    const err = new Error('boom');
    sendServerError(mockRes(), err, 'Failed');
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('Failed'), err);
  });

  it('falls back to a generic message', () => {
    const res = mockRes();
    sendServerError(res, new Error('x'));
    expect(res.json).toHaveBeenCalledWith({ error: 'Internal server error' });
  });
});

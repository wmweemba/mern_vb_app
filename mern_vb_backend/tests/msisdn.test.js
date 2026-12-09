const { normalizeZambianMsisdn, maskMsisdn, networkForMsisdn } = require('../utils/msisdn');

describe('normalizeZambianMsisdn', () => {
  it('normalises a leading-zero MTN number', () => {
    expect(normalizeZambianMsisdn('0971234567')).toBe('260971234567');
  });

  it('normalises a number with spaces and a +260 prefix', () => {
    expect(normalizeZambianMsisdn('+260 97 123 4567')).toBe('260971234567');
  });

  it('normalises a 9-digit number with no leading zero or country code', () => {
    expect(normalizeZambianMsisdn('971234567')).toBe('260971234567');
  });

  it('normalises an already-international Airtel number', () => {
    expect(normalizeZambianMsisdn('260761234567')).toBe('260761234567');
  });

  it('rejects a landline-prefixed number', () => {
    expect(normalizeZambianMsisdn('0211234567')).toBeNull();
  });

  it('rejects a too-short number', () => {
    expect(normalizeZambianMsisdn('097123')).toBeNull();
  });

  it('accepts 05x Airtel in every common format', () => {
    for (const v of ['0571234567', '+260571234567', '260 57 123 4567', '00260571234567', '571234567']) {
      expect(normalizeZambianMsisdn(v)).toBe('260571234567');
    }
  });

  it('keeps existing 09x and 07x prefixes working', () => {
    for (const p of ['097', '096', '095', '077', '076', '075']) {
      expect(normalizeZambianMsisdn(`${p}1234567`)).toBe(`260${p.slice(1)}1234567`);
    }
  });

  it('accepts reserved 055/056 ranges (future-proof)', () => {
    expect(normalizeZambianMsisdn('0551234567')).toBe('260551234567');
    expect(normalizeZambianMsisdn('0561234567')).toBe('260561234567');
  });

  it('accepts Beeline 098 (D-P2)', () => {
    expect(normalizeZambianMsisdn('0981234567')).toBe('260981234567');
  });

  it('rejects premium-rate 090', () => {
    expect(normalizeZambianMsisdn('0901234567')).toBeNull();
  });

  it('rejects an 11-digit number and non-numeric input', () => {
    expect(normalizeZambianMsisdn('09712345678')).toBeNull();
    expect(normalizeZambianMsisdn('abc')).toBeNull();
  });
});

describe('networkForMsisdn', () => {
  it('labels Airtel 057', () => {
    expect(networkForMsisdn('260571234567')).toBe('Airtel');
  });

  it('returns null for an unallocated range', () => {
    expect(networkForMsisdn('260511234567')).toBeNull();
  });
});

describe('maskMsisdn', () => {
  it('shows only the last 3 digits', () => {
    expect(maskMsisdn('260971234567')).toBe('•••567');
  });

  it('returns an empty string for falsy input', () => {
    expect(maskMsisdn(null)).toBe('');
    expect(maskMsisdn('')).toBe('');
  });
});

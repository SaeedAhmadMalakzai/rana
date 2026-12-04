import { clientOf, deviceLabel } from './auth.service';
import { maskEmail, safeEqualHex } from './tokens';

describe('session labels', () => {
  it('names the device from the User-Agent', () => {
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1')).toBe('Safari on iPhone');
    expect(deviceLabel('okhttp/4.12.0')).toBe('Android app');
    expect(deviceLabel(null)).toBe('Unknown device');
  });

  it('works out the client kind, preferring what the client says', () => {
    expect(clientOf('okhttp/4.12.0', null)).toBe('android');
    expect(clientOf('ReliefLedger/1 CFNetwork/1568 Darwin/24.0.0', undefined)).toBe('ios');
    expect(clientOf('Mozilla/5.0 (Macintosh)', null)).toBe('web');
    expect(clientOf('okhttp/4.12.0', 'web')).toBe('web');
  });
});

describe('token helpers', () => {
  it('masks an email without hiding which inbox to check', () => {
    expect(maskEmail('farida.noori@hkrc.example')).toBe('f******i@h***.example');
    expect(maskEmail('a@b.org')).toBe('a*@b.org');
  });

  it('compares hashes in constant time and refuses different lengths', () => {
    expect(safeEqualHex('abcd', 'abcd')).toBe(true);
    expect(safeEqualHex('abcd', 'abce')).toBe(false);
    expect(safeEqualHex('abcd', 'abcdef')).toBe(false);
  });
});

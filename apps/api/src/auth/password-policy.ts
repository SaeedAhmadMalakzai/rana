/**
 * Password rules beyond length (SEC-16). The schema already asks for 12 to 200
 * characters; this refuses passwords that are easy to guess anyway:
 * - fewer than 5 different characters (aaaaaaaaaaaa, abababababab)
 * - straight runs on the keyboard or the alphabet (123456789012, abcdefghijkl, qwertyuiopas)
 * - a common password or word with digits and symbols around it (Password2025!, Kabul123456)
 * - the person's email name, their name, or the organisation name inside it
 */

/** Common passwords and words, compared after removing digits and symbols at both ends. */
const COMMON = new Set([
  'password', 'passw0rd', 'pass', 'qwerty', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'zxcvbnm', 'letmein', 'welcome', 'welcome1',
  'admin', 'administrator', 'iloveyou', 'monkey', 'dragon', 'football', 'baseball', 'soccer', 'cricket', 'sunshine', 'princess',
  'master', 'shadow', 'superman', 'batman', 'trustno', 'starwars', 'whatever', 'freedom', 'secret', 'changeme', 'default',
  'login', 'access', 'hello', 'charlie', 'michael', 'jordan', 'mustang', 'computer', 'internet', 'samsung', 'iphone', 'android',
  'google', 'microsoft', 'apple', 'facebook', 'linkedin', 'abc', 'abcdef', 'abcdefg', 'qazwsx', 'qweasd', 'zaq', 'test',
  'testing', 'guest', 'user', 'love', 'lovely', 'family', 'summer', 'winter', 'spring', 'autumn', 'january', 'december',
  'afghanistan', 'afghan', 'kabul', 'kandahar', 'herat', 'jalalabad', 'mazar', 'kunduz', 'kunar', 'nangarhar', 'pashto', 'dari',
  'allah', 'bismillah', 'mohammad', 'muhammad', 'ahmad', 'ali', 'islam', 'salam', 'reliefledger', 'relief', 'ledger', 'ngo',
  'humanitarian', 'unicef', 'unhcr', 'wfp', 'ocha', 'cluster', 'shelter', 'aid', 'donor', 'emergency', 'earthquake', 'flood',
]);

const KEYBOARD_ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'abcdefghijklmnopqrstuvwxyz'];

export interface PasswordContext {
  email?: string | null;
  name?: string | null;
  orgName?: string | null;
}

const fold = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** True when most of the password walks along one keyboard row or the alphabet, either way. */
function isRun(pw: string): boolean {
  const s = pw.toLowerCase();
  let steps = 0;
  for (let i = 1; i < s.length; i++) {
    const pair = s[i - 1]! + s[i]!;
    const reversed = s[i]! + s[i - 1]!;
    if (KEYBOARD_ROWS.some((row) => row.includes(pair) || row.includes(reversed)) || pair === '90' || pair === '09') steps++;
  }
  return steps >= s.length - 2;
}

/** The problem with a password, or null when it is acceptable. Length is checked by the schema. */
export function passwordProblem(pw: string, ctx: PasswordContext = {}): string | null {
  if (new Set(pw).size < 5) return 'Use more different characters.';
  if (isRun(pw)) return 'Avoid straight runs of keys or letters.';
  const core = pw.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
  if (COMMON.has(core) || COMMON.has(core.replace(/[^a-z]/g, ''))) return 'This password is too common. Choose another.';
  const folded = fold(pw);
  const parts: string[] = [];
  const local = ctx.email?.split('@')[0] ?? '';
  parts.push(fold(local), ...local.split(/[^a-z0-9]+/i).map(fold));
  if (ctx.name) parts.push(...ctx.name.split(/\s+/).map(fold));
  if (ctx.orgName) parts.push(fold(ctx.orgName));
  for (const p of parts) {
    if (p.length >= 4 && folded.includes(p)) return 'Do not use your email, your name or your organisation name in the password.';
  }
  return null;
}

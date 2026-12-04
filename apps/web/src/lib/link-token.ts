// The one-time token of a reset or invitation link (SEC-15). Links carry it in the fragment
// (#token=…), which browsers never send to a server; older links carry it in the query string.

const MAX_TOKEN_LENGTH = 512;

export function tokenFromLink(hash: string, queryToken: string | null): string | null {
  const fromHash = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  const token = (fromHash || queryToken || '').trim();
  return token && token.length <= MAX_TOKEN_LENGTH ? token : null;
}

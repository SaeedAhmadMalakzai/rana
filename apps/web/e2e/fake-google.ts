import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';

// A stand-in for Google's OAuth endpoints, for the opt-in Google sign-in e2e (e2e/google.spec.ts).
// It plays the account chooser (the test says which identity "chooses" next), the token endpoint
// (checks the client, the redirect address and the PKCE verifier, then signs an ID token with the
// nonce of the request) and the key set the API checks the signature with. Development only: the
// web reads GOOGLE_AUTH_URL / GOOGLE_TOKEN_URL and the API GOOGLE_JWKS_URL outside production.

export interface FakeIdentity {
  sub: string;
  email: string;
  name?: string;
  emailVerified?: boolean;
}

export interface FakeGoogle {
  /** What the next visit to the account chooser does: sign in as this identity, or cancel. */
  next(choice: FakeIdentity | 'cancel'): void;
  close(): Promise<void>;
}

interface Pending {
  identity: FakeIdentity;
  nonce: string;
  challenge: string;
  redirectUri: string;
}

const b64url = (v: string | Buffer): string => Buffer.from(v).toString('base64url');

async function form(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function startFakeGoogle(port: number, clientId: string): Promise<FakeGoogle> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  // A new key id per run: the API fetches the key set again when a token names a key it does not have.
  const kid = randomUUID();
  const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] };
  const codes = new Map<string, Pending>();
  let choice: FakeIdentity | 'cancel' | null = null;

  const idToken = (p: Pending): string => {
    const now = Math.floor(Date.now() / 1000);
    const header = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
    const payload = b64url(
      JSON.stringify({
        iss: 'https://accounts.google.com',
        aud: clientId,
        azp: clientId,
        sub: p.identity.sub,
        email: p.identity.email,
        email_verified: p.identity.emailVerified ?? true,
        name: p.identity.name,
        nonce: p.nonce,
        iat: now,
        exp: now + 3600,
      }),
    );
    const signature = sign('sha256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
    return `${header}.${payload}.${signature}`;
  };

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && url.pathname === '/oauth2/v3/certs') return json(200, jwks);
    if (req.method === 'GET' && url.pathname === '/o/oauth2/v2/auth') {
      const q = url.searchParams;
      const redirectUri = q.get('redirect_uri') ?? '';
      const ok =
        q.get('client_id') === clientId &&
        q.get('response_type') === 'code' &&
        q.get('scope') === 'openid email profile' &&
        q.get('code_challenge_method') === 'S256' &&
        /^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge') ?? '') &&
        !!q.get('state') &&
        !!q.get('nonce') &&
        redirectUri.endsWith('/bff/auth/google/callback');
      if (!ok) return json(400, { error: 'invalid_request' });
      const back = new URL(redirectUri);
      back.searchParams.set('state', q.get('state')!);
      const current = choice;
      choice = null;
      if (current === null || current === 'cancel') {
        back.searchParams.set('error', 'access_denied');
      } else {
        const code = `4/${b64url(randomBytes(24))}`;
        codes.set(code, { identity: current, nonce: q.get('nonce')!, challenge: q.get('code_challenge')!, redirectUri });
        back.searchParams.set('code', code);
      }
      res.writeHead(302, { location: back.toString(), 'cache-control': 'no-store' });
      return res.end();
    }
    if (req.method === 'POST' && url.pathname === '/token') {
      void form(req).then((f) => {
        const code = f.get('code') ?? '';
        const pending = codes.get(code);
        codes.delete(code);
        const verifier = f.get('code_verifier') ?? '';
        const ok =
          pending &&
          f.get('grant_type') === 'authorization_code' &&
          f.get('client_id') === clientId &&
          !!f.get('client_secret') &&
          f.get('redirect_uri') === pending.redirectUri &&
          createHash('sha256').update(verifier).digest('base64url') === pending.challenge;
        if (!ok) return json(400, { error: 'invalid_grant' });
        json(200, { access_token: b64url(randomBytes(16)), token_type: 'Bearer', expires_in: 3599, id_token: idToken(pending) });
      });
      return;
    }
    json(404, { error: 'not_found' });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    next(c) {
      choice = c;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

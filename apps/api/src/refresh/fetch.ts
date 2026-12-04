/**
 * Outbound requests for the source refresh. Only the publishers' own hosts are
 * called, over https, with a time limit, a size limit and a bounded retry.
 * What comes back is untrusted data: callers validate every field they keep.
 */

/** Hosts the refresh may call. A resource link taken from a publisher's listing must be on one of them. */
export const SOURCE_HOSTS: ReadonlySet<string> = new Set(['earthquake.usgs.gov', 'www.gdacs.org', 'api.hpc.tools', 'data.humdata.org']);
/**
 * HDX hands a download on to its file store on Amazon S3 (seen 29 Nov 2026:
 * https://s3.us-east-1.amazonaws.com/hdx-production-filestore/resources/...). Both ways S3 writes
 * a bucket address are accepted, in any region; no other bucket is.
 */
const HDX_FILE_STORE = 'hdx-production-filestore';
const S3_HOST = /^s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/;
const HDX_BUCKET_HOST = new RegExp(`^${HDX_FILE_STORE}\\.s3(?:[.-][a-z0-9-]+)?\\.amazonaws\\.com$`);
const MAX_REDIRECTS = 4;

const USER_AGENT = 'relief-ledger-data-collector/0.1';
const DEFAULT_TIMEOUT_MS = 25_000;
const RETRIES = 2;
const RETRY_BASE_MS = 600;
/** No request is started with less than this left before the caller's deadline. */
const MIN_ATTEMPT_MS = 2_000;

export interface FetchOptions {
  /** Largest body accepted, in bytes. */
  maxBytes: number;
  timeoutMs?: number;
  accept?: string;
  /**
   * Clock time (ms since 1970) by which the caller must be finished. No attempt runs past it and
   * none starts after it, so a slow publisher ends a check as a recorded failure instead of the
   * host stopping the whole run mid-way.
   */
  deadline?: number;
}

export type Fetcher = (url: string, opts: FetchOptions) => Promise<Buffer>;

export class SourceFetchError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'SourceFetchError';
  }
}

/** Throws unless `url` is https on a publisher host. */
export function assertSourceUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new SourceFetchError('Source address is not a valid URL', false);
  }
  if (u.protocol !== 'https:' || !SOURCE_HOSTS.has(u.hostname) || u.username || u.password) {
    throw new SourceFetchError(`Source address is not on an allowed host: ${u.hostname}`, false);
  }
  return u;
}

/** Where a publisher may send a request on to: one of its own hosts, or HDX's file store. Throws for anything else. */
export function assertRedirectUrl(location: string, from: URL): URL {
  let u: URL;
  try {
    u = new URL(location, from);
  } catch {
    throw new SourceFetchError(`${from.hostname}: redirected to an address that cannot be read`, false);
  }
  const fileStore = (S3_HOST.test(u.hostname) && u.pathname.startsWith(`/${HDX_FILE_STORE}/`)) || HDX_BUCKET_HOST.test(u.hostname);
  if (u.protocol !== 'https:' || u.username || u.password || !(SOURCE_HOSTS.has(u.hostname) || fileStore)) {
    throw new SourceFetchError(`${from.hostname}: redirected to a host that is not allowed`, false);
  }
  return u;
}

/** Time this attempt may take: the usual limit, or what is left before the caller's deadline. */
function attemptMs(url: URL, opts: FetchOptions): number {
  const limit = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (opts.deadline === undefined) return limit;
  const left = opts.deadline - Date.now();
  if (left < MIN_ATTEMPT_MS) throw new SourceFetchError(`${url.hostname}: no time left in this run`, false);
  return Math.min(limit, left);
}

async function once(url: URL, opts: FetchOptions): Promise<Buffer> {
  // One time limit for the whole request: every redirect hop and the reading of the body.
  const signal = AbortSignal.timeout(attemptMs(url, opts));
  let res: Response;
  let at = url;
  try {
    // Redirects are followed by hand so that every hop is checked, not only the last one.
    for (let hop = 0; ; hop++) {
      res = await fetch(at, { redirect: 'manual', signal, headers: { 'User-Agent': USER_AGENT, Accept: opts.accept ?? 'application/json' } });
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!location) break;
      await res.body?.cancel();
      if (hop >= MAX_REDIRECTS) throw new SourceFetchError(`${url.hostname}: too many redirects`, false);
      at = assertRedirectUrl(location, at);
    }
  } catch (err) {
    if (err instanceof SourceFetchError) throw err;
    throw new SourceFetchError(`${url.hostname}: ${(err as Error).name === 'TimeoutError' ? 'timed out' : 'network error'}`, true);
  }
  // Only 200 carries data. HDX's firewall answers a client it wants to test with 202 and an empty body
  // (seen 29 Nov 2026); that is a failed check, and asking again at once does not help.
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined);
    const challenged = res.headers.get('x-amzn-waf-action') === 'challenge';
    throw new SourceFetchError(`${url.hostname}: HTTP ${res.status}${challenged ? ' (the publisher asked for a browser check)' : ''}`, res.status === 429 || res.status >= 500);
  }
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > opts.maxBytes) throw new SourceFetchError(`${url.hostname}: response larger than ${opts.maxBytes} bytes`, false);
  if (!res.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > opts.maxBytes) throw new SourceFetchError(`${url.hostname}: response larger than ${opts.maxBytes} bytes`, false);
      chunks.push(chunk);
    }
  } catch (err) {
    if (err instanceof SourceFetchError) throw err;
    throw new SourceFetchError(`${url.hostname}: ${(err as Error).name === 'TimeoutError' ? 'timed out' : 'network error'} while reading the reply`, true);
  }
  return Buffer.concat(chunks);
}

/**
 * GET with a time limit, a size limit and up to two retries (with jitter) on network errors, 429
 * and 5xx. With `opts.deadline` nothing runs past that time: the last error is thrown instead.
 */
export const fetchSource: Fetcher = async (url, opts) => {
  const u = assertSourceUrl(url);
  for (let attempt = 0; ; attempt++) {
    try {
      return await once(u, opts);
    } catch (err) {
      if (!(err instanceof SourceFetchError) || !err.retryable || attempt >= RETRIES) throw err;
      const wait = RETRY_BASE_MS * 2 ** attempt + Math.floor(Math.random() * 300);
      if (opts.deadline !== undefined && Date.now() + wait + MIN_ATTEMPT_MS > opts.deadline) throw err;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
};

/** Parses a JSON body; a body that is not JSON is a failed check, not a crash. */
export function parseJson(body: Buffer, what: string): unknown {
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    throw new SourceFetchError(`${what}: the reply was not JSON`, true);
  }
}

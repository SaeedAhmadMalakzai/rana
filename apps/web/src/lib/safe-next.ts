// Where to send someone after sign-in (SEC-10). Only paths on this site: the value is refused when it
// holds a control character or a backslash anywhere (browsers drop tabs and newlines, which turns
// "/\t/evil.example" into "//evil.example"), and it must parse to this site's own origin with a path
// that does not start with "//". Pure; unit tested.
import { SITE_URL } from './config';

const UNSAFE = /[\u0000-\u001f\u007f\\]/;

export function safeNext(next: string | null | undefined, fallback = '/workspace', base: string = SITE_URL): string {
  if (typeof next !== 'string' || next.length === 0 || next.length > 2000) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || UNSAFE.test(next)) return fallback;
  // A second decoding must not reveal one of those either ("/%2F/host", "/%5Chost", "/%09/host").
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return fallback;
  }
  if (decoded.startsWith('//') || UNSAFE.test(decoded)) return fallback;
  let url: URL;
  let origin: string;
  try {
    origin = new URL(base).origin;
    url = new URL(next, origin);
  } catch {
    return fallback;
  }
  // "/..//evil.example" parses to the path "//evil.example", which a browser reads as another host.
  if (url.origin !== origin || url.pathname.startsWith('//')) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}

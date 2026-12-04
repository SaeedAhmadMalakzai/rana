// The query string of a page address, as Next.js hands it to a page.

/**
 * One value per name. An address can repeat a parameter (`?q=a&q=b`); Next.js then gives the page a
 * list where it expects a text, and the first string method called on it fails the whole page. Pages
 * read one value per name, so the first is kept, as a browser form would send it.
 */
export function firstValues<T extends object>(searchParams: T): T {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(searchParams)) {
    const first: unknown = Array.isArray(value) ? value[0] : value;
    out[name] = typeof first === 'string' ? first : undefined;
  }
  return out as T;
}

// Main menu of the public site (header and phone menu) and which entry marks the current page.
// 3 Dec 2026 (direction B, owner's pick): four sections instead of eight. Gap map, Risk, Displacement and
// By date are the same district map or the same records, so they sit under Explore; organisations and
// funding belong to an emergency; district pages are places.

export const PUBLIC_LINKS = [
  { id: 'emergencies', label: 'Emergencies', href: '/emergencies' },
  { id: 'places', label: 'Places', href: '/places' },
  { id: 'explore', label: 'Explore', href: '/explore' },
  { id: 'data', label: 'Data', href: '/data' },
] as const;

export type PublicSection = (typeof PUBLIC_LINKS)[number]['id'] | '';

/** True when `pathname` is `base` or a page under it ("/risk" and "/risk/AF0101", not "/risky"). */
function under(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

const SECTIONS: [PublicSection, string[]][] = [
  ['emergencies', ['/emergencies', '/organisations', '/funding']],
  ['places', ['/places', '/districts']],
  ['explore', ['/explore', '/map', '/incidents', '/risk', '/displacement']],
  ['data', ['/data']],
];

export function activeSection(pathname: string): PublicSection {
  for (const [id, bases] of SECTIONS) if (bases.some((b) => under(pathname, b))) return id;
  return '';
}

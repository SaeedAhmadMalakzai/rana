import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/config';

// Public ledger pages are meant to be found, including by answer engines; signed-in areas are not.
export default function robots(): MetadataRoute.Robots {
  const indexable = process.env.RL_INDEXABLE !== 'false';
  return {
    rules: indexable
      ? [{ userAgent: '*', allow: '/', disallow: ['/workspace', '/coordination', '/account', '/notifications', '/bff/', '/sign-in'] }]
      : [{ userAgent: '*', disallow: '/' }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}

import type { Metadata, Viewport } from 'next';
import { Libre_Franklin } from 'next/font/google';
import { GeistMono } from 'geist/font/mono';
import { SITE_URL } from '@/lib/config';
import './globals.css';

// Rana (رڼا, Pashto for "light"), named on 3 Dec 2026; was ReliefLedger Afghanistan. The descriptor
// keeps the name readable for organisations that do not know the word.
const NAME = 'Rana';
const DESCRIPTOR = 'Afghanistan disaster and aid data';

// Libre Franklin for the whole site (direction B, 3 Dec 2026); self-hosted at build time, so the
// font-src 'self' policy holds.
const franklin = Libre_Franklin({ subsets: ['latin'], variable: '--font-franklin', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: `${NAME}: ${DESCRIPTOR}`, template: `%s – ${NAME}` },
  description:
    'Disasters, needs and aid in Afghanistan, counted from public records: floods, earthquakes and cold, the people they hit, and the help recorded for them, district by district.',
  applicationName: NAME,
  openGraph: {
    type: 'website',
    siteName: NAME,
    title: `${NAME}: ${DESCRIPTOR}`,
    description: 'Disasters, needs and aid in Afghanistan, counted from public records, district by district.',
  },
  icons: { icon: '/icon.svg', apple: '/apple-touch-icon.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#FFFFFF',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr" className={`${franklin.variable} ${GeistMono.variable}`}>
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}

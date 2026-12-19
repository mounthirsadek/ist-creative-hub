import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import './globals.css';
import { Providers } from '@/components/providers';
import { PRE_HYDRATION_SCRIPT } from '@/lib/theme';

export const metadata: Metadata = {
  title: { default: 'IST Creative Hub', template: '%s · IST Creative Hub' },
  description: 'Corporate creative subscriptions, licensed assets and AI generation for IST companies.',
  robots: { index: false, follow: false },
  referrer: 'strict-origin-when-cross-origin',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#12394A' },
    { media: '(prefers-color-scheme: dark)', color: '#0A161D' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the per-request nonce opts every page into dynamic rendering, which a nonce-based CSP requires.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <head>
        {/* Static, constant script (no user or API data): applies the saved theme / direction before first paint. */}
        {/* eslint-disable-next-line react/no-danger */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: PRE_HYDRATION_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

import { NextResponse, type NextRequest } from 'next/server';

/**
 * Issues a strict, per-request Content-Security-Policy with a nonce.
 * Evaluated at runtime, so the allowed asset origins can be configured per deployment (CSP_ASSET_ORIGINS).
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const isDev = process.env.NODE_ENV === 'development';
  const assetOrigins = (process.env.CSP_ASSET_ORIGINS ?? 'http://localhost:4000')
    .split(/[\s,]+/)
    .map((o) => o.trim())
    .filter((o) => /^https?:\/\/[\w.\-:]+$/.test(o))
    .join(' ');

  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    // Inline style attributes are required by the charting and positioning primitives; no inline <script> is allowed.
    `style-src 'self' 'unsafe-inline'`,
    // Stock previews come from the provider's CDNs, whose host names are not documented and can change, so any https image is allowed.
    `img-src 'self' data: blob: https: ${assetOrigins}`.trim(),
    `media-src 'self' blob: ${assetOrigins}`.trim(),
    `font-src 'self' data:`,
    `connect-src 'self'${isDev ? ' ws: wss:' : ''}`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    `frame-src 'none'`,
    `worker-src 'self' blob:`,
    `manifest-src 'self'`,
  ].join('; ');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: '/((?!api/|_next/static|_next/image|healthz|favicon.ico|icon.svg).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};

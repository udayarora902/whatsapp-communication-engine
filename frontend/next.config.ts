import type { NextConfig } from 'next';

const apiOrigin = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

// The browser talks to the API directly with a bearer token; the refresh token never reaches
// JavaScript because it lives in an httpOnly cookie set by the session route handlers.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      // connect.facebook.net serves the SDK for WhatsApp Embedded Signup on the channel page.
      "script-src 'self' 'unsafe-inline' https://connect.facebook.net",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self'",
      `connect-src 'self' ${apiOrigin} ${apiOrigin.replace(/^http/, 'ws')} https://www.facebook.com https://graph.facebook.com https://connect.facebook.net`,
      // Embedded Signup opens its consent dialog in a Facebook frame.
      "frame-src https://www.facebook.com https://web.facebook.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  },
];

const nextConfig: NextConfig = {
  // Parallel test runs build into separate folders so they never overwrite each other.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  // Test builds point at a throwaway tsconfig so Next does not rewrite the committed one.
  typescript: { tsconfigPath: process.env.NEXT_TSCONFIG ?? 'tsconfig.json' },
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;

import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  serverExternalPackages: ['@electric-sql/pglite', 'sql.js'],
  experimental: { serverActions: { bodySizeLimit: '10mb' } },
  // files read at run time that Vercel would otherwise leave out
  outputFileTracingIncludes: { '/**': ['./node_modules/sql.js/dist/sql-wasm.wasm'] },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;

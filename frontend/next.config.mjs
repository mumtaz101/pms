// Browser calls /api/* on the same origin; Next forwards them to the ASP.NET Core backend.
const api = process.env.API_URL || 'http://localhost:4000';

/** @type {import('next').NextConfig} */
export default {
  output: 'standalone',
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
};

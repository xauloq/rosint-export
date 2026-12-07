import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Nincs szükség külső képekre vagy egyéb beállításra: minden külső hívás
  // a szerveroldali /api/fetch route-on keresztül megy (CORS elkerülése).
  poweredByHeader: false,
};

export default nextConfig;

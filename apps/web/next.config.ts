import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@smart-sedekah/shared'],
  reactStrictMode: true,
};

export default nextConfig;

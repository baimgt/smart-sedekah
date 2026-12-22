import type { NextConfig } from 'next';

const isUnifiedDeploy = process.env.UNIFIED_DEPLOY === 'true';

const nextConfig: NextConfig = {
  transpilePackages: ['@smart-sedekah/shared'],
  reactStrictMode: true,
  ...(isUnifiedDeploy
    ? {
        basePath: '/admin',
        output: 'export',
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;

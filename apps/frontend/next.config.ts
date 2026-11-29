import type { NextConfig } from 'next';
import process from 'node:process';

const nextConfig: NextConfig = {
  transpilePackages: ['@nina/ui'],
  output: process.env.NINA_STATIC_EXPORT === '1' ? 'export' : undefined,
};

export default nextConfig;

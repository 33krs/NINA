import type { NextConfig } from 'next';
import process from 'node:process';

const nextConfig: NextConfig = {
  transpilePackages: ['@nina/ui'],
  output: process.env.NINA_STATIC_EXPORT === '1' ? 'export' : undefined,
  // next dev would otherwise write AGENTS.md with agent instructions on every
  // run; the repository keeps its own agent configuration.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Don't let `next dev` generate/maintain an AGENTS.md file; CLAUDE.md is the
  // project's agent guide.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;

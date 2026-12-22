import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false, // do not generate AGENTS.md
  serverExternalPackages: ["@electric-sql/pglite"], // only for the demo database
};

export default config;

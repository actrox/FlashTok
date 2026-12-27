import type { NextConfig } from "next";

// Deploying under a sub-path (e.g. GitHub Pages /flashtok)? Set NEXT_PUBLIC_BASE_PATH at build time.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH?.trim() || "";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  basePath: basePath || undefined,
  assetPrefix: basePath || undefined,
  images: { unoptimized: true },
  turbopack: { root: process.cwd() },
  poweredByHeader: false,
};

export default nextConfig;

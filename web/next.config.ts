import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // `STATIC_EXPORT=1 npm run build` writes a fully static site to ./out (GitHub Pages, Netlify, S3…)
  ...(process.env.STATIC_EXPORT ? { output: "export" as const, images: { unoptimized: true }, assetPrefix: process.env.RELATIVE_ASSETS ? "." : undefined } : {}),
};

export default nextConfig;

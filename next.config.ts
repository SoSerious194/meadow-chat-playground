import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  // When this app lives inside a monorepo, pin Turbopack to this package (see Next.js turbopack.root).
  turbopack: {
    root: path.resolve(process.cwd()),
  },
};

export default nextConfig;

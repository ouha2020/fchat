import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The development floating badge overlaps the mobile chat input. Runtime
  // and compilation error overlays remain enabled by Next.js.
  devIndicators: false,
  outputFileTracingRoot: fileURLToPath(new URL(".", import.meta.url)),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
    ];
  },
  experimental: {
    optimizePackageImports: ["@heroicons/react/24/outline", "@heroicons/react/24/solid"],
  },
  images: {
    formats: ["image/avif", "image/webp"],
    localPatterns: [
      { pathname: "/**", search: "" },
      { pathname: "/welcome-home-main.webp", search: "?v=p14" },
      // Clients still running an older shell may request the original PNG.
      { pathname: "/welcome-home-main.png", search: "?v=no-status-20260530" },
    ],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.supabase.co",
      },
    ],
  },
};

export default nextConfig;

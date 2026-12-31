import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
const isVinextBuild = process.env.npm_lifecycle_event?.includes('vinext')
  || process.env.CLOUDFLARE_VITE_FORCE_BUILD_OUTPUT === 'true';
const nextConfig: NextConfig = {
  reactStrictMode: false,
  turbopack: {
    root: path.dirname(fileURLToPath(import.meta.url)),
  },
  serverExternalPackages: ['exiftool-vendored', 'better-sqlite3', 'heic-convert', 'wasm-vips'],
  // vinext Worker 不用 standalone；Docker 自建部署才需要。
  output: isVinextBuild ? undefined : 'standalone',
  // standalone 部署需要一并打包 ExifTool 的 Perl 版资源。
  outputFileTracingIncludes: {
    "/**": ["./node_modules/exiftool-vendored.pl/**/*"],
  },
  experimental: {
    turbopackFileSystemCacheForDev: false,
    turbopackFileSystemCacheForBuild: false,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
        ],
      },
      {
        source: '/assets/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=604800',
          },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);

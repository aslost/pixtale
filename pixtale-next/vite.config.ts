import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";

const nodeStub = fileURLToPath(new URL("./src/server/infra/node-stub.ts", import.meta.url));

const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export default defineConfig({
  worker: { format: "es" },
  server: {
    headers: isolationHeaders,
  },
  preview: {
    headers: isolationHeaders,
  },
  define: {
    "process.env.NEXT_PUBLIC_RUNTIME": JSON.stringify("edge"),
  },
  resolve: {
    alias: {
      "@/server/infra/db": fileURLToPath(new URL("./src/server/infra/d1.ts", import.meta.url)),
      "better-sqlite3": nodeStub,
      sharp: nodeStub,
      "exiftool-vendored": nodeStub,
      "node-cron": nodeStub,
      "heic-convert": nodeStub,
    },
  },
  plugins: [
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});

import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: process.env.WORKER_NAME || "pixtale",
    entrypoint: "./worker/index.ts",
    compatibilityDate: "2026-11-23",
    compatibilityFlags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
    observability: { enabled: true },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: [
        "/*",
        "!/_next/static/*",
        "!/*/_next/static/*",
        "!/wasm/*",
        "!/assets/*",
      ],
    },
    triggers: [
      triggers.scheduled({ schedule: "*/10 * * * *" }),
    ],
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ id: process.env.D1_DATABASE_ID || undefined }),
      KV: bindings.kv({ id: process.env.KV_NAMESPACE_ID || undefined }),
      NEXT_PUBLIC_RUNTIME: bindings.text("edge"),
      JWT_SECRET: bindings.secret(),
      ADMIN: bindings.secret(),
      PASSWORD: bindings.secret(),
      WORKER_NAME: bindings.secret(),
      CLOUDFLARE_ACCOUNT_ID: bindings.secret(),
      CLOUDFLARE_API_TOKEN: bindings.secret(),
    },
  }),
});

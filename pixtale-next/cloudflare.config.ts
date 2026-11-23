import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "pixtale",
    entrypoint: "./worker/index.ts",
    compatibilityDate: "2026-11-23",
    compatibilityFlags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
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
      DB: bindings.d1({
        name: "pixtale",
        id: "a84abcac-59ed-4a00-b417-2d5304551ef5",
      }),
      KV: bindings.kv({
        id: "252ff8d5c6ff4eab8ee96263ba1e4e3c",
      }),
      NEXT_PUBLIC_RUNTIME: bindings.text("edge"),
      CLOUDFLARE_D1_DATABASE_ID: bindings.text("a84abcac-59ed-4a00-b417-2d5304551ef5"),
      CLOUDFLARE_WORKER_NAME: bindings.text("pixtale"),
      CLOUDFLARE_ACCOUNT_ID: bindings.secret(),
      CLOUDFLARE_API_TOKEN: bindings.secret(),
      JWT_SECRET: bindings.secret(),
      ADMIN: bindings.secret(),
      PASSWORD: bindings.secret(),
    },
  }),
});

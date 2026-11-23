import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "pixtale",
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
      // 部署时继承 Worker 上已有的 DB 和 KV 绑定。
      DB: bindings.d1({}),
      KV: bindings.kv({}),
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

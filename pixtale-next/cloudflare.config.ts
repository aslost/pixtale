import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

// 一键部署（Workers Builds）首次部署时还没有密钥，声明后会直接报错，因此不声明，由用户部署后在控制台添加。
// 其他部署方式仍声明密钥，缺少时阻止部署。
const secrets = process.env.WORKERS_CI ? {} : {
  JWT_SECRET: bindings.secret(),
  ADMIN: bindings.secret(),
  PASSWORD: bindings.secret(),
  WORKER_NAME: bindings.secret(),
  CLOUDFLARE_ACCOUNT_ID: bindings.secret(),
  CLOUDFLARE_API_TOKEN: bindings.secret(),
};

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
      // 部署来源决定密钥未配齐时显示哪种配置步骤。
      DEPLOY_SOURCE: bindings.text(process.env.GITHUB_ACTIONS ? "github" : "cloudflare"),
      ...secrets,
    },
  }),
});

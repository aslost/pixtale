import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";

const nodeStub = fileURLToPath(new URL("./src/server/infra/node-stub.ts", import.meta.url));

const workerResolve = { mainFields: ["browser", "module", "jsnext:main", "jsnext"] };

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
  environments: {
    rsc: { resolve: workerResolve },
    ssr: { resolve: workerResolve },
  },
  plugins: [
    {
      name: "workers-aws-xml-parser",
      enforce: "pre",
      // Workers 有 Fetch，但没有 DOMParser。保留 AWS SDK 自带的纯 JS XML 解析器。
      resolveId(source, importer) {
        if (
          (this.environment.name === "rsc" || this.environment.name === "ssr") &&
          (source === "./xml-parser" || source === "./xml-parser.js") &&
          importer?.endsWith("/@aws-sdk/xml-builder/dist-es/index.js")
        ) {
          return importer.replace(/index\.js$/, "xml-parser.js");
        }
      },
    },
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});

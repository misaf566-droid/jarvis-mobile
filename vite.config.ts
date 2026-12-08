import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import crypto from "node:crypto";

/** Emits sw.js with the list of built files to precache (app shell + hashed assets). */
function serviceWorker(): Plugin {
  return {
    name: "jarvis-sw",
    apply: "build",
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith(".map") && f !== "sw.js");
      const extra = fs.readdirSync("public", { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile() && !d.name.startsWith("."))
        .map((d) => `${d.parentPath.replace(/^public\/?/, "")}${d.parentPath === "public" ? "" : "/"}${d.name}`)
        .filter((f) => !f.startsWith("splash/"));
      const precache = ["/", ...[...files, ...extra].map((f) => `/${f}`)];
      const version = crypto.createHash("sha1").update(precache.join("|")).digest("hex").slice(0, 10);
      const src = fs.readFileSync("src/sw/sw.js", "utf8");
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: `const VERSION = ${JSON.stringify(version)};\nconst PRECACHE = ${JSON.stringify(precache)};\n${src}`,
      });
    },
  };
}

export default defineConfig({
  root: "src/client",
  publicDir: "../../public",
  plugins: [react(), tailwindcss(), serviceWorker()],
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
    target: ["es2022", "safari16"],
    sourcemap: false,
    chunkSizeWarningLimit: 600,
  },
  server: {
    port: 5173,
    host: true,
    proxy: { "/api": { target: "http://localhost:8787", changeOrigin: false } },
  },
});

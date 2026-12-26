import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "krikbuzz-shell",
      apply: "build",
      closeBundle() {
        const dist = join(root, "dist");
        const files = [
          "index.html",
          "theme.js",
          "manifest.webmanifest",
          "mark.svg",
          "stadium.svg",
          "icon-192.png",
          "icon-512.png",
          "icon-maskable.png",
          ...readdirSync(join(dist, "assets"))
            .filter((f) => /\.(js|css|svg|woff2)$/.test(f))
            .map((f) => "assets/" + f),
        ];
        const worker = readFileSync(join(root, "worker.js"), "utf8");
        const version = createHash("sha256").update(worker);
        for (const f of files)
          version.update(f).update(readFileSync(join(dist, f)));
        writeFileSync(
          join(dist, "sw.js"),
          worker
            .replace("__VERSION__", version.digest("hex").slice(0, 16))
            .replace(
              '["__FILES__"]',
              JSON.stringify(files.map((f) => "/" + f)),
            ),
        );
      },
    },
  ],
  server: {
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:4000",
      "/ws": { target: "ws://127.0.0.1:4000", ws: true },
    },
  },
});

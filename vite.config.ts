import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
        configure(proxy) {
          // Wrangler reconstructs URLs using its own port. Translate only
          // same-origin requests from the local Vite server.
          proxy.on("proxyReq", (outbound, request) => {
            const { origin, host } = request.headers;
            if (host && origin === "http://" + host && /^(127\.0\.0\.1|localhost):\d+$/.test(host)) {
              outbound.setHeader("origin", "http://127.0.0.1:8787");
            }
          });
        },
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});

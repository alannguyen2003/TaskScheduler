import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";

// Dev-only: where the Vite dev server forwards API calls. The browser always talks to its
// own origin, so no CORS configuration exists anywhere (research R13).
const apiTarget = process.env.API_PROXY_TARGET ?? "http://localhost:3000";
const proxied = ["/api", "/health", "/ready", "/docs"];

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    conditions: ["@sta/source", ...defaultClientConditions],
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: Object.fromEntries(proxied.map((path) => [path, { target: apiTarget, changeOrigin: false }])),
  },
});

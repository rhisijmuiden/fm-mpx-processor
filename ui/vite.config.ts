import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// During development the engine runs elsewhere; set PILOT_ENGINE=http://host:8080.
const engine = process.env.PILOT_ENGINE ?? "http://127.0.0.1:8080";

export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 900 },
  server: {
    proxy: {
      "/api/ws": { target: engine.replace(/^http/, "ws"), ws: true },
      "/api": { target: engine, changeOrigin: true },
    },
  },
});

/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The frontend always calls the API at the relative path /api, proxied to the backend.
// PATHWISE_API_URL lets the end-to-end suite point at an isolated backend.
const apiTarget = process.env.PATHWISE_API_URL ?? "http://127.0.0.1:8000";
const port = Number(process.env.PATHWISE_WEB_PORT ?? 3000);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": "/src" } },
  server: {
    port,
    strictPort: true,
    proxy: { "/api": { target: apiTarget, changeOrigin: true } },
  },
  preview: {
    port,
    strictPort: true,
    proxy: { "/api": { target: apiTarget, changeOrigin: true } },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test/setup.ts"],
    // Failures (only) are kept in <repo>/test-failures with output and context.
    reporters: ["default", "./src/test/failure-ledger-vitest.ts"],
  },
});

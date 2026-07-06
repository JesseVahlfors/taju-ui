import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

// The web SPA lives in ./web and is built into ./dist, which the lumen
// server serves as static assets. `base: "./"` keeps asset URLs relative
// so the bundle works no matter what port/host the server binds to.
export default defineConfig({
  root: "web",
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@lib": resolve(__dirname, "src/lib"),
    },
  },
  build: {
    outDir: resolve(__dirname, "dist"),
    emptyOutDir: true,
  },
  server: {
    port: 4123,
  },
});

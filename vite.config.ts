import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith('/src/lib/avatar.ts')) return 'avatar';
          if (id.endsWith('/src/lib/coverTiles.ts')) return 'cover-tiles';
          if (id.endsWith('/src/data/coverArt.json')) return 'cover-art';
          if (id.endsWith('/src/lib/peise.ts') || id.endsWith('/src/data/peise.json')) return 'peise';
          if (id.endsWith('/src/data/wanderingReaders.json') || id.endsWith('/src/data/creativePersonas.json')) return 'personas';
          if (id.includes('/src/locales/')) return 'locales';
        },
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});

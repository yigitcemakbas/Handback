import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./", // static hosting friendly (GitHub Pages, IPFS)
  server: { port: 5173 },
});

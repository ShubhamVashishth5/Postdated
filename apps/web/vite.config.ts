import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Relative paths so the same build works on Vercel and inside the Capacitor app.
  base: "./",
  plugins: [react()],
  build: { target: "es2022" },
  server: { port: 5173 },
});

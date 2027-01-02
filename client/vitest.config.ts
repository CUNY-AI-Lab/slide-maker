import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const here = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({
  root: here,
  plugins: [{ name: "fonts-stub", resolveId: (id) => (id === "virtual:slide-fonts" ? "\0fonts" : null), load: (id) => (id === "\0fonts" ? 'export default "/fonts.css"' : null) }],
  test: { environment: "jsdom", include: ["src/**/*.test.ts"], restoreMocks: true },
});

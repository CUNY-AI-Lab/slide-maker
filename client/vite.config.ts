import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { FONTS } from "../shared/fonts";

const here = path.dirname(fileURLToPath(import.meta.url));
const modules = path.resolve(here, "../node_modules");
// Everything built, fonts included, sits under the public path, so a published deck loads without a
// sign-in. The app's code is open source; nothing here is private.
const STATIC = "p/static";
const FONT_DIR = `${STATIC}/fonts-v1`;

/** The deck fonts: one stylesheet and its files, made from the Fontsource packages (all SIL OFL). */
function slideFonts(): Plugin {
  const id = "virtual:slide-fonts";
  return {
    name: "cail-slides-fonts",
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load: (source) => (source === `\0${id}` ? `export default ${JSON.stringify(`/slides/${FONT_DIR}/fonts.css`)};` : null),
    generateBundle() {
      const sheet: string[] = [];
      for (const family of FONTS) {
        const name = family.toLowerCase().replace(/ /gu, "-");
        const variable = path.join(modules, "@fontsource-variable", name);
        const fixed = path.join(modules, "@fontsource", name);
        const dir = existsSync(variable) ? variable : fixed;
        const files = dir === variable ? ["index.css", "wght-italic.css"] : ["400.css", "600.css", "700.css", "400-italic.css"];
        for (const file of files) {
          if (!existsSync(path.join(dir, file))) continue;
          const css = readFileSync(path.join(dir, file), "utf8").replace(/,\s*url\([^)]*\.woff\)\s*format\([^)]*\)/gu, "").replace(/ Variable(?=['"])/gu, "");
          sheet.push(
            css.replace(/url\(\.\/files\/([^)]+\.woff2)\)/gu, (_, font: string) => {
              this.emitFile({ type: "asset", fileName: `${FONT_DIR}/${font}`, source: readFileSync(path.join(dir, "files", font)) });
              return `url(./${font})`;
            }),
          );
        }
        this.emitFile({ type: "asset", fileName: `${FONT_DIR}/LICENSE-${name}.txt`, source: readFileSync(path.join(dir, "LICENSE")) });
      }
      this.emitFile({ type: "asset", fileName: `${FONT_DIR}/fonts.css`, source: sheet.join("\n") });
    },
  };
}

/** Files pdf.js loads at run time, served from this origin. */
function pdfjsAssets(): Plugin {
  return {
    name: "cail-slides-pdfjs",
    apply: "build",
    generateBundle() {
      for (const folder of ["wasm", "standard_fonts", "cmaps"]) {
        const dir = path.join(modules, "pdfjs-dist", folder);
        for (const name of readdirSync(dir)) if (!/quickjs/iu.test(name)) this.emitFile({ type: "asset", fileName: `pdfjs/${folder}/${name}`, source: readFileSync(path.join(dir, name)) });
      }
    },
  };
}

export default defineConfig({
  root: here,
  base: "/slides/",
  plugins: [react(), slideFonts(), pdfjsAssets()],
  build: {
    outDir: path.resolve(here, "dist"),
    emptyOutDir: true,
    assetsDir: STATIC,
    target: "es2022",
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
    rollupOptions: { input: { index: path.join(here, "index.html"), public: path.join(here, "public.html") } },
  },
  worker: { format: "es" },
});

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");
const distDir = path.join(pkgRoot, "dist");
fs.mkdirSync(distDir, { recursive: true });

// 1. Emit minified html6.min.css directly from built utilities package
const { compileUtilitiesCss } = await import("../../utilities/dist/index.js");
const fullCss = compileUtilitiesCss({ minify: false });
const minCss = compileUtilitiesCss({ minify: true });
fs.writeFileSync(path.join(distDir, "html6.css"), fullCss);
fs.writeFileSync(path.join(distDir, "html6.min.css"), minCss);

// 2. Build core-only browser bundle (excludes Three.js renderer for ≤ 150KB gzip budget check)
await esbuild.build({
  entryPoints: [path.join(pkgRoot, "dist", "index.js")],
  outfile: path.join(distDir, "html6-core.min.js"),
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  external: ["three", "three/*"]
});

// 3. Build complete standalone browser runtime bundle (includes Three.js WebGL2 adapter)
await esbuild.build({
  entryPoints: [path.join(pkgRoot, "dist", "index.js")],
  outfile: path.join(distDir, "html6.min.js"),
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"]
});

console.log("Built html6.css, html6.min.css, html6-core.min.js, and html6.min.js");

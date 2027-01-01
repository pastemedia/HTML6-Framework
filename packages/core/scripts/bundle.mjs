import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");
const distDir = path.join(pkgRoot, "dist");
fs.mkdirSync(distDir, { recursive: true });

// 1. Emit minified html6.min.css and Bootstrap-safe html6-prefixed.min.css
const { compileUtilitiesCss } = await import("../../utilities/dist/index.js");
const fullCss = compileUtilitiesCss({ minify: false });
const minCss = compileUtilitiesCss({ minify: true });
const prefixedCss = compileUtilitiesCss({ prefix: "h6-", minify: true });
fs.writeFileSync(path.join(distDir, "html6.css"), fullCss);
fs.writeFileSync(path.join(distDir, "html6.min.css"), minCss);
fs.writeFileSync(path.join(distDir, "html6-prefixed.min.css"), prefixedCss);

// Redirect parse5-based Node parser to native browser DOMParser in browser bundles (~80 KB gzip savings)
const browserParserPlugin = {
  name: "html6-browser-parser",
  setup(build) {
    build.onResolve({ filter: /^\.\/parser\.js$/ }, (args) => {
      if (args.importer.includes("packages/compiler/dist") || args.importer.includes("packages\\compiler\\dist")) {
        return { path: path.resolve(path.dirname(args.importer), "parser.browser.js") };
      }
      return null;
    });
  }
};

// 2. Build core-only browser bundle (excludes Three.js renderer for ≤ 150KB gzip budget check)
await esbuild.build({
  entryPoints: [path.join(pkgRoot, "dist", "index.js")],
  outfile: path.join(distDir, "html6-core.min.js"),
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  external: ["three", "three/*"],
  plugins: [browserParserPlugin]
});

// 3. Build complete standalone browser runtime bundle (includes Three.js WebGL2 adapter)
await esbuild.build({
  entryPoints: [path.join(pkgRoot, "dist", "index.js")],
  outfile: path.join(distDir, "html6.min.js"),
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  plugins: [browserParserPlugin]
});

console.log("Built html6.css, html6.min.css, html6-core.min.js, and html6.min.js");

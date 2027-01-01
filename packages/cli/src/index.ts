#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fpsToFloat, migrateIR, sha256Bytes, type AssetLockfile } from "@omega/html6-ir";
import { compileHtml6, transpileKineIrToHtml6, transpileKineToHtml6, transpileVslToHtml6 } from "@omega/html6-compiler";
import {
  auditAssetLockfile,
  exportSRT,
  exportWebVTT,
  extractSubtitleCues,
  validateShotContinuity
} from "@omega/html6";
import { contentAddressedAssetPath } from "@omega/html6-assets";
import { compileUtilitiesCss } from "@omega/html6-utilities";
import { screenplayToHtml6 } from "@omega/html6-ai-sdk";
import { packAivArchive, unpackAivArchive } from "@omega/html6-aiv";
import {
  checkFfmpegAvailable,
  createPreviewWebp,
  exportFilmHeadless,
  resolveBlenderExecutable,
  resolveChromeExecutable,
  translateSceneIRToBlenderPython
} from "@omega/html6-exporter";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const PREVIEW_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self';";

export interface CliResult {
  exitCode: number;
  json?: unknown;
  stdout?: string;
  stderr?: string;
}

function parseFlags(args: string[]): {
  positional: string[];
  flags: Record<string, string | boolean>;
  variables: Record<string, string>;
} {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const variables: Record<string, string> = {};
  const recordVar = (raw: string) => {
    const eq = raw.indexOf("=");
    if (eq > 0) {
      const k = raw.slice(0, eq).trim();
      const v = raw.slice(eq + 1);
      if (k) variables[k] = v;
    }
  };
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token === "--var") {
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        recordVar(next);
        i++;
      }
      continue;
    }
    if (token.startsWith("--var=")) {
      recordVar(token.slice("--var=".length));
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = args[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags, variables };
}

function createLocalStylesheetResolver(baseDir: string): (href: string) => string | undefined {
  const absBase = path.resolve(baseDir);
  return (href: string) => {
    if (href.includes("..") || path.isAbsolute(href)) return undefined;
    const resolved = path.resolve(absBase, href);
    if (!resolved.startsWith(absBase + path.sep)) return undefined;
    return fs.existsSync(resolved) ? fs.readFileSync(resolved, "utf8") : undefined;
  };
}

function createLocalIncludeResolver(baseDir: string): (src: string) => string | undefined {
  const absBase = path.resolve(baseDir);
  return (src: string) => {
    if (src.includes("..") || path.isAbsolute(src)) return undefined;
    const resolved = path.resolve(absBase, src);
    if (!resolved.startsWith(absBase + path.sep)) return undefined;
    return fs.existsSync(resolved) ? fs.readFileSync(resolved, "utf8") : undefined;
  };
}

function findLockfileForFilm(filmPath: string): { lockPath?: string; lockfile: AssetLockfile; baseDir: string } {
  const absTarget = path.resolve(filmPath);
  if (absTarget.endsWith(".json") && fs.existsSync(absTarget)) {
    return {
      lockPath: absTarget,
      lockfile: JSON.parse(fs.readFileSync(absTarget, "utf8")) as AssetLockfile,
      baseDir: path.dirname(absTarget)
    };
  }
  const filmDir = path.dirname(absTarget);
  const candidates = [
    path.join(filmDir, "assets.lock.json"),
    path.resolve(filmDir, "../../fixtures/assets.lock.json"),
    path.resolve(process.cwd(), "fixtures/assets.lock.json")
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return {
        lockPath: c,
        lockfile: JSON.parse(fs.readFileSync(c, "utf8")) as AssetLockfile,
        baseDir: path.dirname(c)
      };
    }
  }
  return { lockfile: { schemaVersion: "0.1.0", assets: {} }, baseDir: filmDir };
}

function findRuntimeBundlePath(): string | undefined {
  const candidates = [
    path.resolve(__dirname, "../../core/dist/html6.min.js"),
    path.resolve(process.cwd(), "packages/core/dist/html6.min.js")
  ];
  return candidates.find((c) => fs.existsSync(c));
}

function mimeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".glb":
      return "model/gltf-binary";
    case ".gltf":
      return "model/gltf+json";
    case ".wav":
      return "audio/wav";
    case ".mp3":
      return "audio/mpeg";
    case ".ogg":
      return "audio/ogg";
    case ".json":
      return "application/json; charset=utf-8";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".webm":
      return "video/webm";
    case ".mp4":
      return "video/mp4";
    case ".mov":
      return "video/quicktime";
    case ".woff2":
      return "font/woff2";
    case ".ttf":
      return "font/ttf";
    case ".otf":
      return "font/otf";
    case ".css":
      return "text/css; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

export function createPreviewServer(
  filePath: string,
  options: { shorthand?: boolean; transparent?: boolean; variables?: Record<string, string> } = {}
): { server: http.Server; irHash: string; filmId: string } {
  const absFilm = path.resolve(filePath);
  const filmDir = path.dirname(absFilm);
  const html = fs.readFileSync(absFilm, "utf8");
  const compiled = compileHtml6(html, {
    file: absFilm,
    strict: true,
    offline: true,
    shorthand: Boolean(options.shorthand),
    ...(options.transparent !== undefined ? { transparent: options.transparent } : {}),
    ...(options.variables && Object.keys(options.variables).length > 0 ? { variables: options.variables } : {}),
    resolveStylesheet: createLocalStylesheetResolver(filmDir),
    resolveInclude: createLocalIncludeResolver(filmDir)
  });
  if (!compiled.ok || !compiled.ir) {
    throw new Error(
      `Cannot preview invalid film: ${compiled.diagnostics.map((d) => `[${d.code}] ${d.message}`).join("; ")}`
    );
  }
  const ir = compiled.ir;
  const { lockfile, baseDir: assetBaseDir } = findLockfileForFilm(absFilm);
  const runtimePath = findRuntimeBundlePath();
  const runtimeBytes = runtimePath ? fs.readFileSync(runtimePath) : new TextEncoder().encode("/* build core first */");
  const cssText = compileUtilitiesCss({ minify: true }) + "\n" + compiled.compiledCss;

  const previewShell = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>HTML6 Preview — ${ir.film.id}</title>
  <link rel="stylesheet" href="/__h6/html6.min.css">
  <style>
    body{margin:0;background:#0d1017;color:#edf2f7;font-family:system-ui,sans-serif;display:flex;flex-direction:column;height:100vh}
    header{display:flex;align-items:center;gap:12px;padding:10px 16px;background:#161b26;border-bottom:1px solid #2a3346}
    main{flex:1;display:flex;align-items:center;justify-content:center;padding:16px}
    canvas{max-width:100%;max-height:100%;border-radius:8px;box-shadow:0 12px 32px rgba(0,0,0,.5);background:#000}
    footer{display:flex;align-items:center;gap:10px;padding:10px 16px;background:#161b26;border-top:1px solid #2a3346}
    button{background:#2c364c;color:#fff;border:1px solid #3f4e6d;border-radius:6px;padding:6px 12px;cursor:pointer}
    input[type=range]{flex:1}
    .note{font-size:12px;color:#94a3b8;margin-left:auto}
  </style>
</head>
<body>
  <header>
    <strong>Omega HTML6 Preview</strong>
    <span>${ir.film.id} (${ir.film.width}x${ir.film.height} @ ${fpsToFloat(ir.film.fps)} fps)</span>
    <span class="note">Offline local sandbox (CSP enforced)</span>
  </header>
  <main>
    <canvas id="stage" width="${ir.film.width}" height="${ir.film.height}"></canvas>
  </main>
  <footer>
    <button id="play-btn">Play</button>
    <button id="pause-btn">Pause</button>
    <button id="mute-btn">Mute</button>
    <input id="scrub" type="range" min="0" max="${Math.max(0, ir.film.totalFrames - 1)}" value="0">
    <span id="frame-label">0 / ${ir.film.totalFrames}</span>
  </footer>
  <script type="module">
    import { FilmInstance, AssetResolver, BrowserRelativeAssetBackend } from "/__h6/html6.min.js";
    const ir = await (await fetch("/__h6/scene.ir.json")).json();
    const lockfile = await (await fetch("/__h6/assets.lock.json")).json();
    const resolver = new AssetResolver(new BrowserRelativeAssetBackend("/__h6/assets/"), lockfile);
    const film = new FilmInstance({ ok: true, ir, diagnostics: [], compiledCss: "" }, {
      canvas: document.getElementById("stage"),
      assetResolver: resolver,
      offline: true,
      enableAudio: true
    });
    await film.prepare();
    await film.seekFrame(0);
    const scrub = document.getElementById("scrub");
    const label = document.getElementById("frame-label");
    let muted = false;
    film.on("frame", ({ frame }) => {
      scrub.value = String(frame);
      label.textContent = frame + " / " + film.totalFrames;
    });
    document.getElementById("play-btn").onclick = () => film.play();
    document.getElementById("pause-btn").onclick = () => film.pause();
    document.getElementById("mute-btn").onclick = (ev) => {
      muted = !muted;
      film.setMuted(muted);
      ev.target.textContent = muted ? "Unmute" : "Mute";
    };
    scrub.oninput = () => film.seekFrame(Number(scrub.value));
  </script>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    const reqUrl = (req.url ?? "/").split("?")[0]!;
    res.setHeader("Content-Security-Policy", PREVIEW_CSP);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (reqUrl === "/" || reqUrl === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(previewShell);
      return;
    }
    if (reqUrl === "/__h6/html6.min.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(runtimeBytes);
      return;
    }
    if (reqUrl === "/__h6/html6.min.css") {
      res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
      res.end(cssText);
      return;
    }
    if (reqUrl === "/__h6/scene.ir.json") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(ir));
      return;
    }
    if (reqUrl === "/__h6/film.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    if (reqUrl === "/__h6/assets.lock.json") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(lockfile));
      return;
    }
    if (reqUrl.startsWith("/__h6/assets/")) {
      const rel = decodeURIComponent(reqUrl.slice("/__h6/assets/".length));
      const resolved = path.resolve(assetBaseDir, rel);
      if (resolved.startsWith(path.resolve(assetBaseDir) + path.sep) && fs.existsSync(resolved)) {
        res.writeHead(200, { "Content-Type": mimeForPath(resolved) });
        fs.createReadStream(resolved).pipe(res);
        return;
      }
    }
    res.writeHead(404);
    res.end("Not found");
  });

  return { server, irHash: ir.metadata.irHash ?? "", filmId: ir.film.id };
}

function generateCycloneDxSbom(workspaceRoot: string): Record<string, unknown> {
  const components: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();

  const collectPkg = (pkgPath: string) => {
    if (!fs.existsSync(pkgPath)) return;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      name?: string;
      version?: string;
      license?: string;
      description?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    if (pkg.name && !seen.has(`ws:${pkg.name}`)) {
      seen.add(`ws:${pkg.name}`);
      const version = pkg.version ?? "0.1.0";
      components.push({
        type: "library",
        name: pkg.name,
        version,
        purl: `pkg:npm/${encodeURIComponent(pkg.name).replace("%40", "@")}@${version}`,
        ...(pkg.description ? { description: pkg.description } : {}),
        ...(pkg.license ? { licenses: [{ license: { id: pkg.license } }] } : {})
      });
    }
    for (const depMap of [pkg.dependencies, pkg.devDependencies]) {
      if (!depMap) continue;
      for (const [depName, depVer] of Object.entries(depMap)) {
        if (depVer.startsWith("workspace:")) continue;
        const cleanVer = depVer.replace(/^[\^~>=<\s]+/, "");
        const key = `${depName}@${cleanVer}`;
        if (seen.has(key)) continue;
        seen.add(key);
        components.push({
          type: "library",
          name: depName,
          version: cleanVer,
          purl: `pkg:npm/${encodeURIComponent(depName).replace("%40", "@")}@${cleanVer}`
        });
      }
    }
  };

  collectPkg(path.join(workspaceRoot, "package.json"));
  for (const dir of ["packages", "apps"]) {
    const absDir = path.join(workspaceRoot, dir);
    if (!fs.existsSync(absDir)) continue;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        collectPkg(path.join(absDir, entry.name, "package.json"));
      }
    }
  }

  components.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:html6-sbom-${sha256Bytes(new TextEncoder().encode(JSON.stringify(components))).slice(0, 32)}`,
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      component: {
        type: "framework",
        name: "@omega/html6-monorepo",
        version: "0.1.0",
        licenses: [{ license: { id: "MIT" } }]
      }
    },
    components
  };
}

const STARTER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>My HTML6 Film</title>
</head>
<body>
<h6-film id="my-film" fps="24" width="1280" height="720" class="theme-anime quality-auto">
  <h6-scene id="opening" duration="5s">
    <h6-layer kind="world">
      <h6-world src="asset:village@1"></h6-world>
      <h6-actor id="hero" src="asset:hero@1" position="0 0 0"></h6-actor>
    </h6-layer>
    <h6-light class="light-golden-hour"></h6-light>
    <h6-camera id="cam" target="hero" class="lens-50 shot-medium"></h6-camera>
    <h6-timeline>
      <h6-action target="hero" clip="walk" start="0s" end="5s"></h6-action>
      <h6-shot camera="cam" start="0s" end="5s" class="move-dolly-in"></h6-shot>
    </h6-timeline>
    <h6-layer kind="overlay"><h6-subtitle class="subtitle-bottom"></h6-subtitle></h6-layer>
  </h6-scene>
</h6-film>
</body>
</html>
`;

const ALL_COMMANDS = [
  "init",
  "validate",
  "compile",
  "preview",
  "render",
  "pack",
  "unpack",
  "inspect",
  "screenplay",
  "import-vsl",
  "import-kine",
  "subtitles",
  "migrate",
  "audit",
  "cache",
  "sbom",
  "doctor"
];

export async function runCli(argv: string[]): Promise<CliResult> {
  const [command, ...rest] = argv;
  const { positional, flags, variables } = parseFlags(rest);
  const asJson = Boolean(flags.json);
  const shorthand = Boolean(flags.shorthand);
  const transparentFlag = flags.transparent ? true : undefined;
  const hasVars = Object.keys(variables).length > 0;
  const compileOptsFor = (absFilm: string) => ({
    file: absFilm,
    strict: true,
    offline: true,
    shorthand,
    ...(transparentFlag ? { transparent: true } : {}),
    ...(hasVars ? { variables } : {}),
    resolveStylesheet: createLocalStylesheetResolver(path.dirname(absFilm)),
    resolveInclude: createLocalIncludeResolver(path.dirname(absFilm)),
    resolveKine: createLocalIncludeResolver(path.dirname(absFilm))
  });

  const emit = (exitCode: number, data: unknown, text: string): CliResult => ({
    exitCode,
    json: data,
    stdout: asJson ? JSON.stringify(data, null, 2) : text
  });

  if (!command || command === "--help" || command === "-h" || command === "help") {
    const help = [
      "Omega HTML6 Framework CLI (v0.2.0) — independent framework, not a browser standard",
      "",
      "Usage: html6 <command> [args] [--json] [--shorthand] [--var key=val] [--transparent]",
      "",
      "Commands:",
      "  init [dir]                       Scaffold a local offline HTML6 film project",
      "  validate <film.html|.vsl|.kine>  Validate markup, schemas, CSS cascade, and shot continuity",
      "  compile <film.html|.vsl|.kine>   Compile HTML6/VSL/Kine film to scene.ir.json and tree-shaken CSS",
      "  preview <film.html>              Start CSP-enforced local preview server with interactive player",
      "  render <film.html>               Render PNG frames or encode MP4/WebM/MOV offline (--transparent, --tiled, --var)",
      "  pack <film.html>                 Pack film and locked assets into a secure .aiv archive",
      "  unpack <film.aiv>                Verify SHA-256 integrity and safely unpack an .aiv archive",
      "  inspect <film.html|.aiv>         Inspect scenes, shots, assets, duration, and hashes",
      "  screenplay <script.md>           Compile screenplay markdown into a validated HTML6 film",
      "  import-vsl <file.vsl>            Transpile a VSL (Video Styling Language) film to HTML6",
      "  import-kine <file.kine|.json>    Transpile a Kine source or KineIR v1 JSON to HTML6",
      "  subtitles <film.html>            Export WebVTT or SRT subtitle tracks from film dialogue",
      "  migrate <scene.ir.json>          Migrate legacy Scene IR JSON to current schema version",
      "  audit <film.html>                Run release-gate audit (validation, continuity, licenses, budgets)",
      "  cache <status|populate|verify|prune> [lock|film]  Manage content-addressed offline asset cache",
      "  sbom [--out sbom.json]           Generate CycloneDX 1.5 JSON SBOM for workspace & dependencies",
      "  doctor                           Verify local Node, Chrome WebGL2, and FFmpeg environment"
    ].join("\n");
    return emit(0, { version: "0.2.0", commands: ALL_COMMANDS }, help);
  }

  try {
    if (command === "init") {
      const targetDir = path.resolve(positional[0] ?? "./html6-project");
      fs.mkdirSync(targetDir, { recursive: true });
      const filmPath = path.join(targetDir, "film.html");
      const cssPath = path.join(targetDir, "html6.min.css");
      fs.writeFileSync(filmPath, STARTER_HTML);
      fs.writeFileSync(cssPath, compileUtilitiesCss({ minify: true }));
      return emit(
        0,
        { ok: true, dir: targetDir, files: [filmPath, cssPath] },
        `Initialized HTML6 project in ${targetDir}`
      );
    }

    if (command === "doctor") {
      const ff = await checkFfmpegAvailable();
      let chromePath: string | undefined;
      try {
        chromePath = resolveChromeExecutable();
      } catch {
        chromePath = undefined;
      }
      const report = {
        ok: ff.ffmpeg && ff.ffprobe && Boolean(chromePath),
        node: process.version,
        chrome: chromePath ?? null,
        ffmpeg: ff.ffmpeg,
        ffprobe: ff.ffprobe,
        ffmpegVersion: ff.version ?? null
      };
      const text = [
        `Node:    ${report.node}`,
        `Chrome:  ${report.chrome ?? "NOT FOUND"}`,
        `FFmpeg:  ${report.ffmpeg ? report.ffmpegVersion ?? "OK" : "NOT FOUND"}`,
        `FFprobe: ${report.ffprobe ? "OK" : "NOT FOUND"}`
      ].join("\n");
      return emit(report.ok ? 0 : 1, report, text);
    }

    if (command === "sbom") {
      const rootDir = path.resolve(String(flags.root ?? process.cwd()));
      const sbom = generateCycloneDxSbom(rootDir);
      const outPath = flags.out || flags.output ? path.resolve(String(flags.out ?? flags.output)) : undefined;
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify(sbom, null, 2) + "\n");
      }
      const count = Array.isArray(sbom.components) ? sbom.components.length : 0;
      return emit(
        0,
        outPath ? { ok: true, output: outPath, components: count, specVersion: "1.5" } : sbom,
        outPath ? `Generated CycloneDX 1.5 SBOM (${count} components) -> ${outPath}` : JSON.stringify(sbom, null, 2)
      );
    }

    if (command === "cache") {
      const subcmd = (positional[0] ?? "status").toLowerCase();
      const targetPath = positional[1] ?? path.resolve(process.cwd(), "fixtures/assets.lock.json");
      const cacheRoot = path.resolve(String(flags.dir ?? ".html6-cache"));
      const { lockfile, baseDir } = findLockfileForFilm(targetPath);

      const expectedMap = new Map<string, { key: string; sha256: string; sourcePath: string }>();
      for (const [key, entry] of Object.entries(lockfile.assets)) {
        const ext = path.extname(entry.path) || ".bin";
        const relCache = contentAddressedAssetPath(entry.sha256, ext);
        expectedMap.set(relCache, {
          key,
          sha256: entry.sha256,
          sourcePath: path.resolve(baseDir, entry.path)
        });
      }

      if (subcmd === "populate") {
        let copied = 0;
        let alreadyPresent = 0;
        const missingSources: string[] = [];
        for (const [relCache, info] of expectedMap.entries()) {
          const dest = path.join(cacheRoot, relCache);
          if (fs.existsSync(dest) && sha256Bytes(new Uint8Array(fs.readFileSync(dest))) === info.sha256) {
            alreadyPresent++;
            continue;
          }
          if (!fs.existsSync(info.sourcePath)) {
            missingSources.push(info.key);
            continue;
          }
          const bytes = new Uint8Array(fs.readFileSync(info.sourcePath));
          if (sha256Bytes(bytes) !== info.sha256) {
            return emit(
              1,
              { ok: false, error: `Hash mismatch for ${info.key}` },
              `Hash mismatch while populating cache for ${info.key}`
            );
          }
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, bytes);
          copied++;
        }
        const ok = missingSources.length === 0;
        return emit(
          ok ? 0 : 1,
          { ok, action: "populate", cacheRoot, copied, alreadyPresent, missingSources },
          `Cache populated at ${cacheRoot}: ${copied} copied, ${alreadyPresent} up-to-date, ${missingSources.length} missing`
        );
      }

      if (subcmd === "verify") {
        let valid = 0;
        const missing: string[] = [];
        const corrupted: string[] = [];
        for (const [relCache, info] of expectedMap.entries()) {
          const dest = path.join(cacheRoot, relCache);
          if (!fs.existsSync(dest)) {
            missing.push(info.key);
            continue;
          }
          const actual = sha256Bytes(new Uint8Array(fs.readFileSync(dest)));
          if (actual !== info.sha256) {
            corrupted.push(info.key);
          } else {
            valid++;
          }
        }
        const ok = missing.length === 0 && corrupted.length === 0;
        return emit(
          ok ? 0 : 1,
          { ok, action: "verify", cacheRoot, valid, missing, corrupted },
          `Cache verify (${cacheRoot}): ${valid} valid, ${missing.length} missing, ${corrupted.length} corrupted`
        );
      }

      if (subcmd === "prune") {
        const assetsDir = path.join(cacheRoot, "assets");
        let removed = 0;
        if (fs.existsSync(assetsDir)) {
          for (const fname of fs.readdirSync(assetsDir)) {
            const rel = `assets/${fname}`;
            if (!expectedMap.has(rel)) {
              fs.unlinkSync(path.join(assetsDir, fname));
              removed++;
            }
          }
        }
        return emit(
          0,
          { ok: true, action: "prune", cacheRoot, removed },
          `Pruned ${removed} unreferenced file(s) from ${cacheRoot}`
        );
      }

      // default: status
      let cached = 0;
      let totalBytes = 0;
      for (const relCache of expectedMap.keys()) {
        const dest = path.join(cacheRoot, relCache);
        if (fs.existsSync(dest)) {
          cached++;
          totalBytes += fs.statSync(dest).size;
        }
      }
      return emit(
        0,
        { ok: true, action: "status", cacheRoot, expected: expectedMap.size, cached, totalBytes },
        `Cache status (${cacheRoot}): ${cached}/${expectedMap.size} assets cached (${totalBytes} bytes)`
      );
    }

    if (command === "validate") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const absFilm = path.resolve(filePath);
      const html = fs.readFileSync(absFilm, "utf8");
      const res = compileHtml6(html, compileOptsFor(absFilm));
      const continuity = res.ir ? validateShotContinuity(res.ir) : [];
      const diagnostics = [...res.diagnostics, ...continuity];
      const payload = {
        ok: res.ok,
        file: absFilm,
        irHash: res.ir?.metadata.irHash ?? null,
        totalFrames: res.ir?.film.totalFrames ?? 0,
        transparent: Boolean(res.ir?.film.transparent),
        diagnostics
      };
      const text = res.ok
        ? `VALID: ${filePath} (${res.ir!.film.totalFrames} frames, hash ${res.ir!.metadata.irHash?.slice(0, 12)}, ${diagnostics.length} warning(s))`
        : `INVALID: ${filePath}\n` +
          diagnostics.map((d) => `  [${d.severity.toUpperCase()} ${d.code}] ${d.message}`).join("\n");
      return emit(res.ok ? 0 : 1, payload, text);
    }

    if (command === "compile") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const absFilm = path.resolve(filePath);
      const outDir = path.resolve(String(flags.out ?? flags.output ?? "./dist-film"));
      const html = fs.readFileSync(absFilm, "utf8");
      const res = compileHtml6(html, compileOptsFor(absFilm));
      if (!res.ok || !res.ir) {
        return emit(1, { ok: false, diagnostics: res.diagnostics }, "Compilation failed.");
      }
      fs.mkdirSync(outDir, { recursive: true });
      const irPath = path.join(outDir, "scene.ir.json");
      const cssPath = path.join(outDir, "film.compiled.css");
      fs.writeFileSync(irPath, JSON.stringify(res.ir, null, 2));
      fs.writeFileSync(cssPath, res.compiledCss);
      return emit(
        0,
        { ok: true, irPath, cssPath, irHash: res.ir.metadata.irHash, totalFrames: res.ir.film.totalFrames },
        `Compiled ${filePath} -> ${irPath} & ${cssPath}`
      );
    }

    if (command === "screenplay") {
      const scriptPath = positional[0];
      if (!scriptPath || !fs.existsSync(scriptPath)) {
        return emit(2, { ok: false, error: "Screenplay file not found." }, "Error: screenplay file not found.");
      }
      const text = fs.readFileSync(scriptPath, "utf8");
      const compiled = screenplayToHtml6(text, {
        ...(flags.theme ? { theme: String(flags.theme) } : {}),
        ...(flags.fps ? { fps: Number(flags.fps) } : {})
      });
      const outPath = flags.out || flags.output ? path.resolve(String(flags.out ?? flags.output)) : undefined;
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, compiled.html);
      }
      return emit(
        compiled.ok ? 0 : 1,
        {
          ok: compiled.ok,
          scenes: compiled.scenes.length,
          ...(outPath ? { output: outPath } : { html: compiled.html }),
          diagnostics: compiled.diagnostics,
          continuityWarnings: compiled.continuityWarnings
        },
        outPath
          ? `Compiled screenplay (${compiled.scenes.length} scene(s)) -> ${outPath}`
          : compiled.html
      );
    }

    if (command === "import-vsl") {
      const vslPath = positional[0];
      if (!vslPath || !fs.existsSync(vslPath)) {
        return emit(2, { ok: false, error: "VSL file not found." }, "Error: VSL file not found.");
      }
      const absVsl = path.resolve(vslPath);
      const source = fs.readFileSync(absVsl, "utf8");
      const transpiled = transpileVslToHtml6(source, {
        file: absVsl,
        resolveKine: createLocalIncludeResolver(path.dirname(absVsl))
      });
      const outPath = flags.out || flags.output ? path.resolve(String(flags.out ?? flags.output)) : undefined;
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, transpiled.html);
      }
      return emit(
        transpiled.ok ? 0 : 1,
        {
          ok: transpiled.ok,
          videoId: transpiled.videoId,
          scenes: transpiled.scenes.length,
          audio: transpiled.audio.length,
          ...(outPath ? { output: outPath } : { html: transpiled.html }),
          diagnostics: transpiled.diagnostics
        },
        outPath
          ? `Imported VSL (${transpiled.scenes.length} scene(s)) -> ${outPath}`
          : transpiled.html
      );
    }

    if (command === "import-kine") {
      const kinePath = positional[0];
      if (!kinePath || !fs.existsSync(kinePath)) {
        return emit(2, { ok: false, error: "Kine file not found." }, "Error: Kine file not found.");
      }
      const absKine = path.resolve(kinePath);
      const source = fs.readFileSync(absKine, "utf8");
      const transpiled = source.trim().startsWith("{")
        ? transpileKineIrToHtml6(source, { file: absKine })
        : transpileKineToHtml6(source, { file: absKine });
      const outPath = flags.out || flags.output ? path.resolve(String(flags.out ?? flags.output)) : undefined;
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, transpiled.html);
      }
      return emit(
        transpiled.ok ? 0 : 1,
        {
          ok: transpiled.ok,
          project: transpiled.project.name,
          scenes: transpiled.scenes.length,
          effects: transpiled.effects.length,
          ...(outPath ? { output: outPath } : { html: transpiled.html }),
          diagnostics: transpiled.diagnostics
        },
        outPath
          ? `Imported Kine (${transpiled.scenes.length} scene(s), ${transpiled.effects.length} effect(s)) -> ${outPath}`
          : transpiled.html
      );
    }

    if (command === "subtitles") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const absFilm = path.resolve(filePath);
      const html = fs.readFileSync(absFilm, "utf8");
      const res = compileHtml6(html, compileOptsFor(absFilm));
      if (!res.ok || !res.ir) {
        return emit(1, { ok: false, diagnostics: res.diagnostics }, "Cannot extract subtitles from invalid film.");
      }
      const langFilter = flags.lang ? String(flags.lang) : undefined;
      const fmt = String(flags.format ?? "vtt").toLowerCase();
      const cues = extractSubtitleCues(res.ir, langFilter);
      const outputText = fmt === "srt" ? exportSRT(cues) : exportWebVTT(cues);
      const outPath = flags.out || flags.output ? path.resolve(String(flags.out ?? flags.output)) : undefined;
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, outputText);
      }
      return emit(
        0,
        { ok: true, format: fmt, cueCount: cues.length, ...(outPath ? { output: outPath } : { content: outputText }) },
        outPath ? `Exported ${cues.length} subtitle cue(s) (${fmt}) -> ${outPath}` : outputText
      );
    }

    if (command === "migrate") {
      const irFile = positional[0];
      if (!irFile || !fs.existsSync(irFile)) {
        return emit(2, { ok: false, error: "IR JSON file not found." }, "Error: IR JSON file not found.");
      }
      const raw = JSON.parse(fs.readFileSync(irFile, "utf8")) as unknown;
      const migrated = migrateIR(raw);
      const outPath = flags.out || flags.output ? path.resolve(String(flags.out ?? flags.output)) : undefined;
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify(migrated.ir, null, 2));
      }
      return emit(
        0,
        {
          ok: true,
          migratedFrom: migrated.migratedFrom,
          migratedTo: migrated.migratedTo,
          notes: migrated.notes,
          ...(outPath ? { output: outPath } : {})
        },
        `Migrated IR ${migrated.migratedFrom} -> ${migrated.migratedTo}${outPath ? ` (${outPath})` : ""}`
      );
    }

    if (command === "audit") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const absFilm = path.resolve(filePath);
      const html = fs.readFileSync(absFilm, "utf8");
      const res = compileHtml6(html, compileOptsFor(absFilm));
      const { lockfile, baseDir } = findLockfileForFilm(absFilm);
      const assetAudit = auditAssetLockfile(lockfile);
      const missingAssets: string[] = [];
      if (res.ir) {
        for (const ref of res.ir.assets) {
          const key = ref.uri.replace(/^asset:/, "");
          const entry = lockfile.assets[key];
          if (!entry || !fs.existsSync(path.resolve(baseDir, entry.path))) {
            missingAssets.push(ref.uri);
          }
        }
      }
      const continuity = res.ir ? validateShotContinuity(res.ir) : [];
      const ok = res.ok && assetAudit.ok && missingAssets.length === 0;
      const payload = {
        ok,
        filmValid: res.ok,
        totalFrames: res.ir?.film.totalFrames ?? 0,
        missingAssets,
        continuityWarnings: continuity.length,
        assetAudit
      };
      return emit(
        ok ? 0 : 1,
        payload,
        `${ok ? "AUDIT PASS" : "AUDIT FAIL"}: ${filePath} | frames=${payload.totalFrames} | missingAssets=${missingAssets.length} | continuityWarnings=${continuity.length} | assets=${assetAudit.totalAssets}`
      );
    }

    if (command === "pack") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const absFilm = path.resolve(filePath);
      const html = fs.readFileSync(absFilm, "utf8");
      const res = compileHtml6(html, compileOptsFor(absFilm));
      if (!res.ok || !res.ir) {
        return emit(1, { ok: false, diagnostics: res.diagnostics }, "Cannot pack invalid film.");
      }
      const { lockPath, lockfile, baseDir } = findLockfileForFilm(absFilm);
      const assetFiles: Record<string, Uint8Array> = {};
      const filteredLock: AssetLockfile = { schemaVersion: "0.1.0", assets: {} };
      for (const ref of res.ir.assets) {
        const key = ref.uri.startsWith("asset:") ? ref.uri.slice("asset:".length) : ref.uri;
        const entry = lockfile.assets[key];
        if (!entry) {
          return emit(1, { ok: false, error: `Missing lockfile entry for "${ref.uri}"` }, `Missing lockfile entry for "${ref.uri}"`);
        }
        const abs = path.resolve(baseDir, entry.path);
        if (!fs.existsSync(abs)) {
          return emit(1, { ok: false, error: `Missing asset file "${entry.path}"` }, `Missing asset file "${entry.path}"`);
        }
        filteredLock.assets[key] = entry;
        assetFiles[entry.path] = new Uint8Array(fs.readFileSync(abs));
      }

      let previewWebp: Uint8Array | undefined;
      if (flags["with-preview"]) {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-preview-"));
        try {
          await exportFilmHeadless({
            filmHtmlPath: absFilm,
            ...(lockPath ? { lockfilePath: lockPath } : {}),
            format: "png",
            outputPath: tmpDir,
            startFrame: 0,
            endFrame: 1,
            widthOverride: 640,
            heightOverride: 360,
            ...(transparentFlag ? { transparent: true } : {}),
            ...(hasVars ? { variables } : {}),
            shorthand
          });
          previewWebp = await createPreviewWebp(
            path.join(tmpDir, "frame_000000.png"),
            path.join(tmpDir, "preview.webp")
          );
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }

      const packed = packAivArchive({
        filmHtml: html,
        filmCss: res.compiledCss,
        ir: res.ir,
        lockfile: filteredLock,
        assetFiles,
        ...(previewWebp ? { previewWebp } : {})
      });
      const outPath = path.resolve(String(flags.output ?? flags.out ?? `${res.ir.film.id}.aiv`));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, packed.bytes);
      return emit(
        0,
        {
          ok: true,
          output: outPath,
          bytes: packed.bytes.byteLength,
          files: Object.keys(packed.manifest.files).length,
          hasPreviewWebp: Boolean(previewWebp)
        },
        `Packed AIV archive -> ${outPath} (${packed.bytes.byteLength} bytes${previewWebp ? ", includes preview.webp" : ""})`
      );
    }

    if (command === "unpack") {
      const aivPath = positional[0];
      if (!aivPath || !fs.existsSync(aivPath)) {
        return emit(2, { ok: false, error: "AIV archive not found." }, "Error: AIV archive not found.");
      }
      const outDir = path.resolve(String(flags.out ?? flags.output ?? "./unpacked-aiv"));
      const unpacked = unpackAivArchive(new Uint8Array(fs.readFileSync(aivPath)));
      fs.mkdirSync(outDir, { recursive: true });
      for (const [relPath, bytes] of Object.entries(unpacked.files)) {
        if (relPath === "film.js" && unpacked.scriptBlocked) continue;
        const dest = path.resolve(outDir, relPath);
        if (!dest.startsWith(outDir + path.sep)) {
          throw new Error(`Unsafe extraction destination "${relPath}".`);
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, bytes);
      }
      return emit(
        0,
        {
          ok: true,
          outDir,
          filmId: unpacked.manifest.filmId,
          scriptBlocked: unpacked.scriptBlocked,
          fileCount: Object.keys(unpacked.files).length
        },
        `Verified and unpacked "${unpacked.manifest.filmId}" -> ${outDir}`
      );
    }

    if (command === "inspect") {
      const target = positional[0];
      if (!target || !fs.existsSync(target)) {
        return emit(2, { ok: false, error: "Input file not found." }, "Error: input file not found.");
      }
      if (target.endsWith(".aiv")) {
        const unpacked = unpackAivArchive(new Uint8Array(fs.readFileSync(target)));
        const summary = {
          type: "aiv",
          filmId: unpacked.manifest.filmId,
          aivVersion: unpacked.manifest.aivVersion,
          totalFrames: unpacked.ir.film.totalFrames,
          fps: unpacked.ir.film.fps,
          scenes: unpacked.ir.scenes.length,
          assets: unpacked.ir.assets.length,
          hasPreview: Boolean(unpacked.manifest.previewPath),
          scriptBlocked: unpacked.scriptBlocked,
          irHash: unpacked.ir.metadata.irHash
        };
        return emit(
          0,
          summary,
          `AIV "${summary.filmId}" | ${summary.scenes} scene(s) | ${summary.totalFrames} frames | ${summary.assets} asset(s)`
        );
      }
      const absTarget = path.resolve(target);
      const html = fs.readFileSync(absTarget, "utf8");
      const res = compileHtml6(html, compileOptsFor(absTarget));
      if (!res.ok || !res.ir) {
        return emit(1, { ok: false, diagnostics: res.diagnostics }, "Inspect failed: invalid film.");
      }
      const ir = res.ir;
      const summary = {
        type: "html6",
        filmId: ir.film.id,
        resolution: `${ir.film.width}x${ir.film.height}`,
        fps: ir.film.fps,
        durationSeconds: Number((ir.film.totalFrames / fpsToFloat(ir.film.fps)).toFixed(3)),
        totalFrames: ir.film.totalFrames,
        theme: ir.film.theme,
        transparent: Boolean(ir.film.transparent),
        variables: ir.film.variables ?? {},
        scenes: ir.scenes.map((s) => ({
          id: s.id,
          frames: s.durationFrames,
          shots: s.timeline.shots.length,
          actions: s.timeline.actions.length,
          keyframes: s.timeline.keyframes?.length ?? 0,
          graphics: s.graphics?.length ?? 0,
          effects: s.effects.length,
          dialogues: s.timeline.dialogues.length
        })),
        assets: ir.assets.map((a) => a.uri),
        irHash: ir.metadata.irHash
      };
      return emit(
        0,
        summary,
        `Film "${summary.filmId}" | ${summary.resolution} @ ${fpsToFloat(ir.film.fps)}fps | ${summary.totalFrames} frames (${summary.durationSeconds}s) | theme=${summary.theme}${summary.transparent ? " | alpha=true" : ""}`
      );
    }

    if (command === "render") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }

      if (flags["blender-script"]) {
        const absFilm = path.resolve(filePath);
        const html = fs.readFileSync(absFilm, "utf8");
        const compiled = compileHtml6(html, compileOptsFor(absFilm));
        if (!compiled.ok || !compiled.ir) {
          return emit(1, { ok: false, diagnostics: compiled.diagnostics }, "Cannot translate invalid film for Blender.");
        }
        const { lockfile, baseDir } = findLockfileForFilm(absFilm);
        const scriptOut = path.resolve(String(flags["blender-script"]));
        const framesOut = path.resolve(String(flags.output ?? flags.out ?? "./output/blender-frames"));
        const translated = translateSceneIRToBlenderPython(compiled.ir, {
          outputFramesDir: framesOut,
          assetBaseDir: baseDir,
          lockfile,
          ...(flags.start !== undefined ? { startFrame: Number(flags.start) } : {}),
          ...(flags.end !== undefined ? { endFrame: Number(flags.end) } : {})
        });
        fs.mkdirSync(path.dirname(scriptOut), { recursive: true });
        fs.writeFileSync(scriptOut, translated.script);
        return emit(
          0,
          {
            ok: true,
            scriptPath: scriptOut,
            blenderAvailable: Boolean(resolveBlenderExecutable()),
            fidelity: translated.fidelity
          },
          `Translated Blender script -> ${scriptOut} (${translated.fidelity.translatedObjects} objects, ${translated.fidelity.translatedLights} lights)`
        );
      }

      const format = String(flags.format ?? "mp4") as "mp4" | "webm" | "mov" | "png";
      const outputPath = path.resolve(
        String(flags.output ?? flags.out ?? (format === "png" ? "./output/frames" : `./output/film.${format}`))
      );
      const { lockPath } = findLockfileForFilm(filePath);
      const exportRes = await exportFilmHeadless({
        filmHtmlPath: filePath,
        ...(lockPath ? { lockfilePath: lockPath } : {}),
        format,
        outputPath,
        ...(flags["frames-dir"] ? { framesDir: String(flags["frames-dir"]) } : {}),
        ...(flags.start !== undefined ? { startFrame: Number(flags.start) } : {}),
        ...(flags.end !== undefined ? { endFrame: Number(flags.end) } : {}),
        ...(flags.width !== undefined ? { widthOverride: Number(flags.width) } : {}),
        ...(flags.height !== undefined ? { heightOverride: Number(flags.height) } : {}),
        ...(transparentFlag ? { transparent: true } : {}),
        ...(hasVars ? { variables } : {}),
        ...(flags.tiled ? { tiled: true } : {}),
        ...(flags["tile-size"] !== undefined ? { tileSize: Number(flags["tile-size"]) } : {}),
        ...(flags["tile-overlap"] !== undefined ? { tileOverlap: Number(flags["tile-overlap"]) } : {}),
        ...(flags.workers !== undefined ? { workers: Number(flags.workers) } : {}),
        includeAudio: flags["no-audio"] ? false : true,
        resume: Boolean(flags.resume),
        shorthand
      });
      return emit(
        0,
        {
          ok: true,
          outputPath: exportRes.outputPath,
          framesRendered: exportRes.framesRendered,
          resumedFromCheckpoint: exportRes.resumedFromCheckpoint,
          audioMixed: exportRes.audioMixed,
          transparent: exportRes.transparent,
          tiled: exportRes.tiled,
          workers: exportRes.workers,
          probe: exportRes.probe,
          elapsedMs: exportRes.elapsedMs
        },
        `Rendered ${exportRes.framesRendered} frame(s) with ${exportRes.workers} worker(s)${exportRes.transparent ? " [alpha]" : ""} -> ${exportRes.outputPath} in ${(exportRes.elapsedMs / 1000).toFixed(2)}s`
      );
    }

    if (command === "preview") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const port = Number(flags.port ?? 4173);
      const { server, irHash, filmId } = createPreviewServer(filePath, {
        shorthand,
        ...(transparentFlag ? { transparent: true } : {}),
        ...(hasVars ? { variables } : {})
      });
      await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      const url = `http://127.0.0.1:${boundPort}`;
      if (flags.once) {
        server.close();
        return emit(
          0,
          { ok: true, url, filmId, irHash, csp: PREVIEW_CSP },
          `Preview server check OK for "${filmId}" at ${url} (CSP enforced)`
        );
      }
      return emit(
        0,
        { ok: true, url, filmId, irHash, csp: PREVIEW_CSP },
        `Preview server running for "${filmId}" at ${url} (CSP enforced)`
      );
    }

    return emit(2, { ok: false, error: `Unknown command "${command}"` }, `Unknown command "${command}". Run "html6 --help".`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      exitCode: 2,
      json: { ok: false, error: message },
      stderr: asJson ? JSON.stringify({ ok: false, error: message }, null, 2) : `Error: ${message}`
    };
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runCli(process.argv.slice(2)).then((res) => {
    if (res.stdout) process.stdout.write(res.stdout + "\n");
    if (res.stderr) process.stderr.write(res.stderr + "\n");
    process.exitCode = res.exitCode;
  });
}

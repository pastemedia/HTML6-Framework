#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fpsToFloat, migrateIR, type AssetLockfile } from "@omega/html6-ir";
import { compileHtml6 } from "@omega/html6-compiler";
import {
  auditAssetLockfile,
  exportSRT,
  exportWebVTT,
  extractSubtitleCues,
  validateShotContinuity
} from "@omega/html6";
import { compileUtilitiesCss } from "@omega/html6-utilities";
import { screenplayToHtml6 } from "@omega/html6-ai-sdk";
import { packAivArchive, unpackAivArchive } from "@omega/html6-aiv";
import {
  checkFfmpegAvailable,
  createPreviewWebp,
  exportFilmHeadless,
  resolveChromeExecutable
} from "@omega/html6-exporter";

export interface CliResult {
  exitCode: number;
  json?: unknown;
  stdout?: string;
  stderr?: string;
}

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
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
  return { positional, flags };
}

function findLockfileForFilm(filmPath: string): { lockPath?: string; lockfile: AssetLockfile; baseDir: string } {
  const filmDir = path.dirname(path.resolve(filmPath));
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
  "subtitles",
  "migrate",
  "audit",
  "doctor"
];

export async function runCli(argv: string[]): Promise<CliResult> {
  const [command, ...rest] = argv;
  const { positional, flags } = parseFlags(rest);
  const asJson = Boolean(flags.json);
  const shorthand = Boolean(flags.shorthand);

  const emit = (exitCode: number, data: unknown, text: string): CliResult => ({
    exitCode,
    json: data,
    stdout: asJson ? JSON.stringify(data, null, 2) : text
  });

  if (!command || command === "--help" || command === "-h" || command === "help") {
    const help = [
      "Omega HTML6 Framework CLI (v0.1.0) — independent framework, not a browser standard",
      "",
      "Usage: html6 <command> [args] [--json] [--shorthand]",
      "",
      "Commands:",
      "  init [dir]                 Scaffold a local offline HTML6 film project",
      "  validate <film.html>       Validate markup, schemas, CSS cascade, and shot continuity",
      "  compile <film.html>        Compile HTML6 film to scene.ir.json and tree-shaken CSS",
      "  preview <film.html>        Start local preview server for interactive playback",
      "  render <film.html>         Render PNG frames or encode MP4/WebM offline",
      "  pack <film.html>           Pack film and locked assets into a secure .aiv archive",
      "  unpack <film.aiv>          Verify SHA-256 integrity and safely unpack an .aiv archive",
      "  inspect <film.html|.aiv>   Inspect scenes, shots, assets, duration, and hashes",
      "  screenplay <script.md>     Compile screenplay markdown into a validated HTML6 film",
      "  subtitles <film.html>      Export WebVTT or SRT subtitle tracks from film dialogue",
      "  migrate <scene.ir.json>    Migrate legacy Scene IR JSON to current schema version",
      "  audit <film.html>          Run release-gate audit (validation, continuity, licenses, budgets)",
      "  doctor                     Verify local Node, Chrome WebGL2, and FFmpeg environment"
    ].join("\n");
    return emit(0, { version: "0.1.0", commands: ALL_COMMANDS }, help);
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

    if (command === "validate") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const html = fs.readFileSync(filePath, "utf8");
      const res = compileHtml6(html, { file: path.resolve(filePath), strict: true, offline: true, shorthand });
      const continuity = res.ir ? validateShotContinuity(res.ir) : [];
      const diagnostics = [...res.diagnostics, ...continuity];
      const payload = {
        ok: res.ok,
        file: path.resolve(filePath),
        irHash: res.ir?.metadata.irHash ?? null,
        totalFrames: res.ir?.film.totalFrames ?? 0,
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
      const outDir = path.resolve(String(flags.out ?? flags.output ?? "./dist-film"));
      const html = fs.readFileSync(filePath, "utf8");
      const res = compileHtml6(html, { file: path.resolve(filePath), strict: true, offline: true, shorthand });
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

    if (command === "subtitles") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const html = fs.readFileSync(filePath, "utf8");
      const res = compileHtml6(html, { file: path.resolve(filePath), strict: true, offline: true, shorthand });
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
        { ok: true, migratedFrom: migrated.migratedFrom, migratedTo: migrated.migratedTo, notes: migrated.notes, ...(outPath ? { output: outPath } : {}) },
        `Migrated IR ${migrated.migratedFrom} -> ${migrated.migratedTo}${outPath ? ` (${outPath})` : ""}`
      );
    }

    if (command === "audit") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const html = fs.readFileSync(filePath, "utf8");
      const res = compileHtml6(html, { file: path.resolve(filePath), strict: true, offline: true, shorthand });
      const { lockfile, baseDir } = findLockfileForFilm(filePath);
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
      const html = fs.readFileSync(filePath, "utf8");
      const res = compileHtml6(html, { file: path.resolve(filePath), strict: true, offline: true, shorthand });
      if (!res.ok || !res.ir) {
        return emit(1, { ok: false, diagnostics: res.diagnostics }, "Cannot pack invalid film.");
      }
      const { lockPath, lockfile, baseDir } = findLockfileForFilm(filePath);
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
            filmHtmlPath: filePath,
            ...(lockPath ? { lockfilePath: lockPath } : {}),
            format: "png",
            outputPath: tmpDir,
            startFrame: 0,
            endFrame: 1,
            widthOverride: 640,
            heightOverride: 360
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
        { ok: true, outDir, filmId: unpacked.manifest.filmId, scriptBlocked: unpacked.scriptBlocked, fileCount: Object.keys(unpacked.files).length },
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
      const html = fs.readFileSync(target, "utf8");
      const res = compileHtml6(html, { file: path.resolve(target), strict: true, offline: true, shorthand });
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
        scenes: ir.scenes.map((s) => ({
          id: s.id,
          frames: s.durationFrames,
          shots: s.timeline.shots.length,
          actions: s.timeline.actions.length,
          keyframes: s.timeline.keyframes?.length ?? 0,
          dialogues: s.timeline.dialogues.length
        })),
        assets: ir.assets.map((a) => a.uri),
        irHash: ir.metadata.irHash
      };
      return emit(
        0,
        summary,
        `Film "${summary.filmId}" | ${summary.resolution} @ ${fpsToFloat(ir.film.fps)}fps | ${summary.totalFrames} frames (${summary.durationSeconds}s) | theme=${summary.theme}`
      );
    }

    if (command === "render") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const format = String(flags.format ?? "mp4") as "mp4" | "webm" | "png";
      const outputPath = path.resolve(String(flags.output ?? flags.out ?? (format === "png" ? "./output/frames" : `./output/film.${format}`)));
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
        includeAudio: flags["no-audio"] ? false : true,
        resume: Boolean(flags.resume)
      });
      return emit(
        0,
        {
          ok: true,
          outputPath: exportRes.outputPath,
          framesRendered: exportRes.framesRendered,
          resumedFromCheckpoint: exportRes.resumedFromCheckpoint,
          audioMixed: exportRes.audioMixed,
          probe: exportRes.probe,
          elapsedMs: exportRes.elapsedMs
        },
        `Rendered ${exportRes.framesRendered} frame(s) -> ${exportRes.outputPath} in ${(exportRes.elapsedMs / 1000).toFixed(2)}s`
      );
    }

    if (command === "preview") {
      const filePath = positional[0];
      if (!filePath || !fs.existsSync(filePath)) {
        return emit(2, { ok: false, error: "Film HTML file not found." }, "Error: film HTML file not found.");
      }
      const port = Number(flags.port ?? 4173);
      const html = fs.readFileSync(filePath, "utf8");
      const server = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      });
      await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
      if (flags.once) {
        server.close();
        return emit(0, { ok: true, url: `http://127.0.0.1:${port}` }, `Preview server check OK at http://127.0.0.1:${port}`);
      }
      return emit(0, { ok: true, url: `http://127.0.0.1:${port}` }, `Preview server running at http://127.0.0.1:${port}`);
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

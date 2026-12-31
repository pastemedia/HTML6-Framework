import { zipSync, unzipSync, type Zippable } from "fflate";
import {
  sha256Bytes,
  validateAivManifest,
  type AivManifest,
  type AssetLockfile,
  type SceneIR
} from "@omega/html6-ir";

export interface AivSecurityLimits {
  maxEntries: number;
  maxTotalUncompressedBytes: number;
  maxSingleFileBytes: number;
  maxCompressionRatio: number;
  allowUntrustedScript: boolean;
}

export const DEFAULT_AIV_SECURITY_LIMITS: AivSecurityLimits = {
  maxEntries: 2000,
  maxTotalUncompressedBytes: 256 * 1024 * 1024, // 256 MiB
  maxSingleFileBytes: 128 * 1024 * 1024, // 128 MiB
  maxCompressionRatio: 100,
  allowUntrustedScript: false
};

const PRECOMPRESSED_EXTENSIONS = new Set([
  ".glb",
  ".png",
  ".webp",
  ".jpg",
  ".jpeg",
  ".ktx2",
  ".mp4",
  ".webm",
  ".opus",
  ".flac",
  ".aac",
  ".ogg"
]);

export function assertSafeArchivePath(entryPath: string): string {
  if (!entryPath || entryPath.length > 512) {
    throw new Error(`Invalid archive path length: "${entryPath}"`);
  }
  if (entryPath.includes("\0") || entryPath.includes("\\")) {
    throw new Error(`Unsafe archive path containing backslash or NUL: "${entryPath}"`);
  }
  if (entryPath.startsWith("/") || /^[a-zA-Z]:/.test(entryPath)) {
    throw new Error(`Absolute archive path rejected (Zip Slip defense): "${entryPath}"`);
  }
  const segments = entryPath.split("/");
  for (const seg of segments) {
    if (seg === ".." || seg === ".") {
      throw new Error(`Path traversal segment rejected (Zip Slip defense): "${entryPath}"`);
    }
  }
  return entryPath;
}

export interface PackAivInput {
  filmHtml: string;
  filmCss: string;
  filmJs?: string;
  trustedScript?: boolean;
  ir: SceneIR;
  lockfile: AssetLockfile;
  assetFiles: Record<string, Uint8Array>; // relative paths matching lockfile entries (e.g. assets/<sha>.glb or audio/...)
  previewWebp?: Uint8Array;
  title?: string;
  minBackend?: "canvas2d" | "webgl2" | "webgpu";
}

export interface PackAivResult {
  bytes: Uint8Array;
  manifest: AivManifest;
}

/**
 * Packs a film, its canonical Scene IR, lockfile, and content-addressed assets into
 * a ZIP-compatible provisional `.aiv` archive with selective compression and SHA-256 integrity.
 */
export function packAivArchive(input: PackAivInput): PackAivResult {
  const enc = new TextEncoder();
  const filesMap: Record<string, Uint8Array> = {
    "film.html": enc.encode(input.filmHtml),
    "film.css": enc.encode(input.filmCss),
    "scene.ir.json": enc.encode(JSON.stringify(input.ir, null, 2)),
    "assets.lock.json": enc.encode(JSON.stringify(input.lockfile, null, 2))
  };

  if (input.filmJs !== undefined) {
    filesMap["film.js"] = enc.encode(input.filmJs);
  }
  if (input.previewWebp) {
    filesMap["preview.webp"] = input.previewWebp;
  }

  for (const [relPath, bytes] of Object.entries(input.assetFiles)) {
    const safePath = assertSafeArchivePath(relPath);
    filesMap[safePath] = bytes;
  }

  const fileHashes: Record<string, { sha256: string; size: number }> = {};
  for (const [p, bytes] of Object.entries(filesMap)) {
    assertSafeArchivePath(p);
    fileHashes[p] = {
      sha256: sha256Bytes(bytes),
      size: bytes.byteLength
    };
  }

  const manifest: AivManifest = {
    aivVersion: "0.1.0-provisional",
    runtimeVersion: "0.1.0",
    filmId: input.ir.film.id,
    ...(input.title ? { title: input.title } : {}),
    entryHtml: "film.html",
    entryCss: "film.css",
    ...(input.filmJs !== undefined ? { entryJs: "film.js" } : {}),
    irPath: "scene.ir.json",
    lockfilePath: "assets.lock.json",
    ...(input.previewWebp ? { previewPath: "preview.webp" } : {}),
    trustedScript: Boolean(input.trustedScript),
    rendererRequirements: {
      minBackend: input.minBackend ?? "webgl2",
      themes: [input.ir.film.theme]
    },
    files: fileHashes
  };

  filesMap["manifest.json"] = enc.encode(JSON.stringify(manifest, null, 2));

  const zippable: Zippable = {};
  for (const [p, bytes] of Object.entries(filesMap)) {
    const ext = p.slice(p.lastIndexOf(".")).toLowerCase();
    const level = PRECOMPRESSED_EXTENSIONS.has(ext) ? 0 : 6;
    zippable[p] = [bytes, { level }];
  }

  const archiveBytes = zipSync(zippable);
  return { bytes: archiveBytes, manifest };
}

export interface UnpackedAivArchive {
  manifest: AivManifest;
  filmHtml: string;
  filmCss: string;
  filmJs?: string;
  scriptBlocked: boolean;
  ir: SceneIR;
  lockfile: AssetLockfile;
  files: Record<string, Uint8Array>;
}

/**
 * Hardened `.aiv` archive unpacker verifying path safety, archive-bomb limits,
 * manifest schema, per-file SHA-256 integrity, and untrusted script policy.
 */
export function unpackAivArchive(
  archiveBytes: Uint8Array,
  limitsOverride: Partial<AivSecurityLimits> = {}
): UnpackedAivArchive {
  const limits: AivSecurityLimits = { ...DEFAULT_AIV_SECURITY_LIMITS, ...limitsOverride };
  const compressedSize = Math.max(1, archiveBytes.byteLength);

  let entryCount = 0;
  let totalUncompressed = 0;

  const extracted = unzipSync(archiveBytes, {
    filter(file) {
      entryCount++;
      if (entryCount > limits.maxEntries) {
        throw new Error(`Archive bomb defense: entry count exceeds limit (${limits.maxEntries}).`);
      }
      assertSafeArchivePath(file.name);
      if (file.originalSize > limits.maxSingleFileBytes) {
        throw new Error(
          `Archive bomb defense: entry "${file.name}" uncompressed size (${file.originalSize}) exceeds limit (${limits.maxSingleFileBytes}).`
        );
      }
      totalUncompressed += file.originalSize;
      if (totalUncompressed > limits.maxTotalUncompressedBytes) {
        throw new Error(
          `Archive bomb defense: total uncompressed size (${totalUncompressed}) exceeds limit (${limits.maxTotalUncompressedBytes}).`
        );
      }
      if (totalUncompressed / compressedSize > limits.maxCompressionRatio && totalUncompressed > 1024 * 1024) {
        throw new Error(
          `Archive bomb defense: compression ratio (${(totalUncompressed / compressedSize).toFixed(1)}x) exceeds limit (${limits.maxCompressionRatio}x).`
        );
      }
      return true;
    }
  });

  // Re-verify post-decompression sizes against sneaky forged ZIP headers
  let actualTotal = 0;
  for (const [name, bytes] of Object.entries(extracted)) {
    assertSafeArchivePath(name);
    actualTotal += bytes.byteLength;
    if (bytes.byteLength > limits.maxSingleFileBytes || actualTotal > limits.maxTotalUncompressedBytes) {
      throw new Error(`Archive bomb defense: decompressed payload exceeds memory budget.`);
    }
  }
  if (actualTotal / compressedSize > limits.maxCompressionRatio && actualTotal > 1024 * 1024) {
    throw new Error(`Archive bomb defense: actual expansion ratio exceeds ${limits.maxCompressionRatio}x.`);
  }

  const dec = new TextDecoder();
  const manifestBytes = extracted["manifest.json"];
  if (!manifestBytes) {
    throw new Error("Invalid AIV archive: missing manifest.json.");
  }

  const manifestRaw = JSON.parse(dec.decode(manifestBytes)) as unknown;
  const check = validateAivManifest(manifestRaw);
  if (!check.valid || !check.value) {
    throw new Error(`Invalid AIV manifest: ${check.diagnostics.map((d) => d.message).join("; ")}`);
  }
  const manifest = check.value;

  // Verify every listed file's SHA-256 hash & size
  for (const [pathKey, expected] of Object.entries(manifest.files)) {
    assertSafeArchivePath(pathKey);
    const bytes = extracted[pathKey];
    if (!bytes) {
      throw new Error(`AIV integrity failure: missing file "${pathKey}" declared in manifest.`);
    }
    if (bytes.byteLength !== expected.size) {
      throw new Error(`AIV integrity failure: size mismatch for "${pathKey}".`);
    }
    const actualHash = sha256Bytes(bytes);
    if (actualHash !== expected.sha256) {
      throw new Error(`AIV integrity failure: SHA-256 mismatch for "${pathKey}".`);
    }
  }

  const filmHtmlBytes = extracted[manifest.entryHtml];
  const irBytes = extracted[manifest.irPath];
  const lockBytes = extracted[manifest.lockfilePath];
  if (!filmHtmlBytes || !irBytes || !lockBytes) {
    throw new Error("AIV archive missing required entry files (film.html, scene.ir.json, or assets.lock.json).");
  }

  const filmHtml = dec.decode(filmHtmlBytes);
  // Reject external remote URLs inside portable offline AIV archives
  if (/\bsrc\s*=\s*["']https?:\/\//i.test(filmHtml)) {
    throw new Error("AIV security violation: external HTTP(S) URLs are forbidden inside portable AIV archives.");
  }

  const filmCss = manifest.entryCss && extracted[manifest.entryCss] ? dec.decode(extracted[manifest.entryCss]!) : "";
  const hasJs = Boolean(manifest.entryJs && extracted[manifest.entryJs]);
  const scriptBlocked = hasJs && !(limits.allowUntrustedScript && manifest.trustedScript);
  const filmJs = hasJs && !scriptBlocked ? dec.decode(extracted[manifest.entryJs!]!) : undefined;

  return {
    manifest,
    filmHtml,
    filmCss,
    ...(filmJs !== undefined ? { filmJs } : {}),
    scriptBlocked,
    ir: JSON.parse(dec.decode(irBytes)) as SceneIR,
    lockfile: JSON.parse(dec.decode(lockBytes)) as AssetLockfile,
    files: extracted
  };
}

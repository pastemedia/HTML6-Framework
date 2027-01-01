import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface SignedReleaseManifest {
  version: "0.1.0";
  algorithm: "Ed25519";
  createdAt: string;
  publicKeyPem: string;
  files: Record<string, { sha256: string; bytes: number }>;
  signatureBase64: string;
}

export function generateEd25519Keypair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

export function signReleaseArtifacts(
  filePaths: readonly string[],
  privateKeyPem: string,
  publicKeyPem: string,
  baseDir = process.cwd()
): SignedReleaseManifest {
  const files: Record<string, { sha256: string; bytes: number }> = {};
  for (const fp of [...filePaths].sort()) {
    const abs = path.resolve(baseDir, fp);
    const bytes = fs.readFileSync(abs);
    const rel = path.relative(baseDir, abs).replace(/\\/g, "/");
    files[rel] = {
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.byteLength
    };
  }
  const canonicalPayload = JSON.stringify(files);
  const sig = crypto.sign(null, Buffer.from(canonicalPayload, "utf8"), privateKeyPem);
  return {
    version: "0.1.0",
    algorithm: "Ed25519",
    createdAt: new Date().toISOString(),
    publicKeyPem,
    files,
    signatureBase64: sig.toString("base64")
  };
}

export function verifyReleaseManifest(
  manifest: SignedReleaseManifest,
  baseDir = process.cwd()
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const canonicalPayload = JSON.stringify(manifest.files);
  const validSig = crypto.verify(
    null,
    Buffer.from(canonicalPayload, "utf8"),
    manifest.publicKeyPem,
    Buffer.from(manifest.signatureBase64, "base64")
  );
  if (!validSig) {
    errors.push("Ed25519 signature verification failed.");
  }
  for (const [rel, meta] of Object.entries(manifest.files)) {
    const abs = path.resolve(baseDir, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`Missing release artifact: ${rel}`);
      continue;
    }
    const actualHash = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
    if (actualHash !== meta.sha256) {
      errors.push(`SHA-256 mismatch for ${rel}: expected ${meta.sha256}, got ${actualHash}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]).endsWith("sign-release.ts");
if (isCli) {
  const outDir = path.resolve("artifacts/release");
  fs.mkdirSync(outDir, { recursive: true });
  const targets = [
    "packages/core/dist/html6.min.js",
    "packages/core/dist/html6-core.min.js",
    "packages/core/dist/html6.min.css",
    "packages/core/dist/html6-prefixed.min.css",
    "fixtures/assets.lock.json"
  ].filter((p) => fs.existsSync(path.resolve(p)));

  const { publicKeyPem, privateKeyPem } = generateEd25519Keypair();
  const manifest = signReleaseArtifacts(targets, privateKeyPem, publicKeyPem);
  const verified = verifyReleaseManifest(manifest);
  if (!verified.ok) {
    console.error("Release signing verification failed:", verified.errors);
    process.exit(1);
  }
  fs.writeFileSync(path.join(outDir, "release-manifest.sig.json"), JSON.stringify(manifest, null, 2) + "\n");
  const sums = Object.entries(manifest.files)
    .map(([file, m]) => `${m.sha256}  ${file}`)
    .join("\n");
  fs.writeFileSync(path.join(outDir, "SHA256SUMS"), sums + "\n");
  console.log(`Signed & verified ${Object.keys(manifest.files).length} release artifacts in ${outDir}`);
}

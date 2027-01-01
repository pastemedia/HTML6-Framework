import fs from "node:fs";
import path from "node:path";
import type { AssetLockfile } from "../packages/ir/dist/index.js";
import { auditAssetLockfile } from "../packages/assets/dist/index.js";

const ALLOWED_LICENSES = new Set(["MIT", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "CC0-1.0"]);

function main() {
  const root = process.cwd();
  const errors: string[] = [];

  for (const requiredDoc of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
    if (!fs.existsSync(path.join(root, requiredDoc))) {
      errors.push(`Missing required legal file: ${requiredDoc}`);
    }
  }

  const pkgFiles = [path.join(root, "package.json")];
  for (const dir of ["packages", "apps"]) {
    const absDir = path.join(root, dir);
    if (!fs.existsSync(absDir)) continue;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const p = path.join(absDir, entry.name, "package.json");
        if (fs.existsSync(p)) pkgFiles.push(p);
      }
    }
  }

  for (const pkgPath of pkgFiles) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: string; license?: string };
    if (!pkg.license || !ALLOWED_LICENSES.has(pkg.license)) {
      errors.push(`Disallowed or missing license in ${path.relative(root, pkgPath)}: "${pkg.license ?? "NONE"}"`);
    }
  }

  const lockPath = path.join(root, "fixtures/assets.lock.json");
  if (!fs.existsSync(lockPath)) {
    errors.push("Missing fixtures/assets.lock.json");
  } else {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8")) as AssetLockfile;
    const audit = auditAssetLockfile(lock);
    if (!audit.ok) {
      errors.push(`Asset lockfile audit failed: ${audit.findings.map((f) => f.message).join("; ")}`);
    }
  }

  if (errors.length > 0) {
    console.error("License & Asset Audit FAILED:\n" + errors.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  console.log(`License & Asset Audit PASSED: ${pkgFiles.length} workspace manifests + fixtures/assets.lock.json verified.`);
}

main();

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

interface BudgetCheck {
  label: string;
  file: string;
  maxGzipKB: number;
}

// Spec §13 Distribution gzip budgets (excluding assets):
// CSS <= 50 KB, core <= 150 KB, basic runtime <= 500 KB, standard <= 1.5-3 MB
const CHECKS: BudgetCheck[] = [
  { label: "CSS utilities (html6.min.css)", file: "packages/core/dist/html6.min.css", maxGzipKB: 50 },
  { label: "Bootstrap-safe prefixed CSS (html6-prefixed.min.css)", file: "packages/core/dist/html6-prefixed.min.css", maxGzipKB: 50 },
  { label: "Core SDK without Three.js (html6-core.min.js)", file: "packages/core/dist/html6-core.min.js", maxGzipKB: 150 },
  { label: "Standard full browser runtime (html6.min.js)", file: "packages/core/dist/html6.min.js", maxGzipKB: 1500 }
];

let failed = false;
console.log("HTML6 Bundle Gzip Budget Check (Spec §13):");
console.log("------------------------------------------");

for (const c of CHECKS) {
  const fullPath = path.resolve(process.cwd(), c.file);
  if (!fs.existsSync(fullPath)) {
    console.error(`MISSING: ${c.file} — run pnpm build first.`);
    failed = true;
    continue;
  }
  const raw = fs.readFileSync(fullPath);
  const gz = zlib.gzipSync(raw, { level: 9 });
  const rawKB = (raw.byteLength / 1024).toFixed(2);
  const gzKB = gz.byteLength / 1024;
  const ok = gzKB <= c.maxGzipKB;
  if (!ok) failed = true;
  console.log(
    `${ok ? "PASS" : "FAIL"} | ${c.label}: ${gzKB.toFixed(2)} KB gzip (${rawKB} KB raw) [budget <= ${c.maxGzipKB} KB]`
  );
}

if (failed) {
  process.exit(1);
}

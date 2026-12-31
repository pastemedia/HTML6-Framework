import type { AssetLockEntry, AssetLockfile, Diagnostic } from "@omega/html6-ir";
import { normalizeRelPath } from "./resolver.js";

export interface AssetAuditPolicy {
  allowedLicenses: readonly string[];
  maxSingleAssetBytes: number;
  maxTotalBytes: number;
  requireProvenance: boolean;
}

export const DEFAULT_ASSET_AUDIT_POLICY: AssetAuditPolicy = {
  allowedLicenses: ["MIT", "Apache-2.0", "CC0-1.0", "CC-BY-4.0", "BSD-2-Clause", "BSD-3-Clause"],
  maxSingleAssetBytes: 64 * 1024 * 1024, // 64 MiB
  maxTotalBytes: 256 * 1024 * 1024, // 256 MiB
  requireProvenance: true
};

export interface AssetAuditReport {
  ok: boolean;
  totalAssets: number;
  totalBytes: number;
  licenses: Record<string, number>;
  diagnostics: Diagnostic[];
}

/**
 * Computes canonical content-addressed path `assets/<sha256>.<ext>` for offline caches & AIV packages (Spec §12).
 */
export function contentAddressedAssetPath(sha256: string, originalPath: string): string {
  const dot = originalPath.lastIndexOf(".");
  const ext = dot !== -1 ? originalPath.slice(dot + 1).toLowerCase() : "bin";
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error(`Invalid SHA-256 hash "${sha256}".`);
  }
  return `assets/${sha256}.${ext}`;
}

/**
 * Audits an AssetLockfile against community/production governance gates (Spec §12 & §17):
 * license allowlist, byte budgets, path safety, SHA-256 format, and provenance.
 */
export function auditAssetLockfile(
  lockfile: AssetLockfile,
  policyOverride: Partial<AssetAuditPolicy> = {}
): AssetAuditReport {
  const policy: AssetAuditPolicy = { ...DEFAULT_ASSET_AUDIT_POLICY, ...policyOverride };
  const diagnostics: Diagnostic[] = [];
  const licenses: Record<string, number> = {};
  let totalBytes = 0;

  const entries: AssetLockEntry[] = Object.values(lockfile.assets);
  for (const entry of entries) {
    totalBytes += entry.size;
    licenses[entry.license] = (licenses[entry.license] ?? 0) + 1;

    try {
      normalizeRelPath(entry.path);
    } catch (e) {
      diagnostics.push({
        code: "H6_ASSET_UNSAFE_PATH",
        severity: "error",
        path: `/${entry.id}@${entry.version}`,
        message: e instanceof Error ? e.message : String(e)
      });
    }

    if (!/^[a-f0-9]{64}$/.test(entry.sha256)) {
      diagnostics.push({
        code: "H6_ASSET_INVALID_HASH",
        severity: "error",
        path: `/${entry.id}@${entry.version}`,
        message: `Asset "${entry.id}@${entry.version}" has invalid SHA-256 digest.`
      });
    }

    if (!policy.allowedLicenses.includes(entry.license)) {
      diagnostics.push({
        code: "H6_ASSET_LICENSE_BLOCKED",
        severity: "error",
        path: `/${entry.id}@${entry.version}`,
        message: `Asset "${entry.id}@${entry.version}" license "${entry.license}" is not in allowed list [${policy.allowedLicenses.join(", ")}].`
      });
    }

    if (entry.size > policy.maxSingleAssetBytes) {
      diagnostics.push({
        code: "H6_ASSET_BUDGET_EXCEEDED",
        severity: "error",
        path: `/${entry.id}@${entry.version}`,
        message: `Asset "${entry.id}@${entry.version}" size (${entry.size} B) exceeds limit (${policy.maxSingleAssetBytes} B).`
      });
    }

    if (policy.requireProvenance && !entry.provenance) {
      diagnostics.push({
        code: "H6_ASSET_NO_PROVENANCE",
        severity: "warning",
        path: `/${entry.id}@${entry.version}`,
        message: `Asset "${entry.id}@${entry.version}" is missing provenance metadata.`
      });
    }
  }

  if (totalBytes > policy.maxTotalBytes) {
    diagnostics.push({
      code: "H6_ASSET_TOTAL_BUDGET_EXCEEDED",
      severity: "error",
      message: `Total asset payload (${totalBytes} B) exceeds budget (${policy.maxTotalBytes} B).`
    });
  }

  return {
    ok: !diagnostics.some((d) => d.severity === "error"),
    totalAssets: entries.length,
    totalBytes,
    licenses,
    diagnostics
  };
}

import { sha256Bytes, validateAssetLockfile, type AssetLockEntry, type AssetLockfile, type Diagnostic } from "@omega/html6-ir";

export interface ParsedAssetUri {
  raw: string;
  isAssetScheme: boolean;
  id?: string;
  version?: string;
  key: string;
}

export function parseAssetUri(uri: string): ParsedAssetUri {
  const trimmed = uri.trim();
  if (trimmed.startsWith("asset:")) {
    const rest = trimmed.slice("asset:".length);
    const at = rest.lastIndexOf("@");
    if (at <= 0 || at === rest.length - 1) {
      throw new Error(`Malformed asset URI "${uri}". Expected "asset:<id>@<version>".`);
    }
    const id = rest.slice(0, at);
    const version = rest.slice(at + 1);
    return { raw: trimmed, isAssetScheme: true, id, version, key: `${id}@${version}` };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    throw new Error(`Remote asset URI "${uri}" is forbidden in offline mode.`);
  }
  if (trimmed.includes("..") || trimmed.startsWith("/") || trimmed.includes("\\")) {
    throw new Error(`Unsafe asset path "${uri}". Path traversal and absolute paths are forbidden.`);
  }
  return { raw: trimmed, isAssetScheme: false, key: trimmed };
}

export interface LoadedAsset {
  uri: string;
  bytes: Uint8Array;
  sha256: string;
  entry?: AssetLockEntry;
}

export interface AssetStorageBackend {
  readRelative(relativePath: string): Promise<Uint8Array | undefined>;
}

/**
 * In-memory asset backend for browsers, tests, and unpacked .aiv archives.
 */
export class MemoryAssetBackend implements AssetStorageBackend {
  private readonly files = new Map<string, Uint8Array>();

  constructor(initial?: Record<string, Uint8Array>) {
    if (initial) {
      for (const [k, v] of Object.entries(initial)) {
        this.set(k, v);
      }
    }
  }

  set(relativePath: string, bytes: Uint8Array): void {
    this.files.set(normalizeRelPath(relativePath), bytes);
  }

  async readRelative(relativePath: string): Promise<Uint8Array | undefined> {
    return this.files.get(normalizeRelPath(relativePath));
  }

  listPaths(): string[] {
    return Array.from(this.files.keys()).sort();
  }
}

/**
 * Browser fetch backend restricted strictly to same-origin relative URLs.
 */
export class BrowserRelativeAssetBackend implements AssetStorageBackend {
  constructor(private readonly baseUrl: string) {}

  async readRelative(relativePath: string): Promise<Uint8Array | undefined> {
    const clean = normalizeRelPath(relativePath);
    const url = this.baseUrl.endsWith("/") ? `${this.baseUrl}${clean}` : `${this.baseUrl}/${clean}`;
    const res = await fetch(url);
    if (!res.ok) return undefined;
    return new Uint8Array(await res.arrayBuffer());
  }
}

export function normalizeRelPath(p: string): string {
  const clean = p.replace(/^\.\//, "");
  if (clean.includes("..") || clean.startsWith("/") || clean.includes("\\")) {
    throw new Error(`Unsafe relative path "${p}"`);
  }
  return clean;
}

/**
 * Content-addressed offline asset resolver enforcing SHA-256 integrity,
 * lockfile provenance, and zero implicit network access.
 */
export class AssetResolver {
  private readonly cache = new Map<string, LoadedAsset>();
  private readonly lockfile: AssetLockfile;

  constructor(
    private readonly backend: AssetStorageBackend,
    lockfile?: AssetLockfile
  ) {
    this.lockfile = lockfile ?? { schemaVersion: "0.1.0", assets: {} };
  }

  static fromLockfileJson(backend: AssetStorageBackend, lockfileRaw: unknown): { resolver?: AssetResolver; diagnostics: Diagnostic[] } {
    const res = validateAssetLockfile(lockfileRaw);
    if (!res.valid || !res.value) {
      return { diagnostics: res.diagnostics };
    }
    return { resolver: new AssetResolver(backend, res.value), diagnostics: [] };
  }

  getLockEntry(uri: string): AssetLockEntry | undefined {
    const parsed = parseAssetUri(uri);
    return this.lockfile.assets[parsed.key] ?? this.lockfile.assets[uri];
  }

  listEntries(): AssetLockEntry[] {
    return Object.values(this.lockfile.assets);
  }

  search(query: string, kind?: AssetLockEntry["kind"]): AssetLockEntry[] {
    const q = query.trim().toLowerCase();
    return this.listEntries().filter((entry) => {
      if (kind && entry.kind !== kind) return false;
      if (!q) return true;
      return (
        entry.id.toLowerCase().includes(q) ||
        entry.kind.toLowerCase().includes(q) ||
        (entry.compatibleThemes?.some((t) => t.toLowerCase().includes(q)) ?? false) ||
        (entry.provenance?.toLowerCase().includes(q) ?? false)
      );
    });
  }

  async resolve(uri: string, verifyHash = true): Promise<LoadedAsset> {
    const cached = this.cache.get(uri);
    if (cached) return cached;

    const parsed = parseAssetUri(uri);
    const entry = this.getLockEntry(uri);

    if (parsed.isAssetScheme && !entry) {
      throw new Error(`Asset "${uri}" not found in assets.lock.json.`);
    }

    const targetPath = entry ? normalizeRelPath(entry.path) : normalizeRelPath(parsed.key);
    const bytes = await this.backend.readRelative(targetPath);
    if (!bytes) {
      throw new Error(`Asset "${uri}" could not be loaded from "${targetPath}".`);
    }

    const actualHash = sha256Bytes(bytes);
    if (verifyHash && entry && entry.sha256 !== actualHash) {
      throw new Error(
        `SHA-256 mismatch for asset "${uri}" at "${targetPath}": expected ${entry.sha256}, got ${actualHash}.`
      );
    }

    const loaded: LoadedAsset = {
      uri,
      bytes,
      sha256: actualHash,
      ...(entry ? { entry } : {})
    };
    this.cache.set(uri, loaded);
    return loaded;
  }

  clearCache(): void {
    this.cache.clear();
  }
}

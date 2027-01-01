# Changelog

All notable changes to the Omega HTML6 Framework are documented in this file.

## [0.2.0] — 2027-01-01

### Added
- **VSL (`pastemedia/vsl-lang`) Support** (`packages/compiler/src/vsl.ts`): Zero-dependency `.vsl` → HTML6 transpiler supporting `@version`, `rule .class { ... }`, `video`, `scene`, `rect`/`text`/`image` layers, `track <target>.<prop>` keyframes, `audio` (mapped to `<h6-music>` with linear-to-dB conversion), and `motion { src: asset("*.kine" | "*.json"); target: ... }` bridges.
- **Kine (`pastemedia/kine-lang`) Support** (`packages/compiler/src/kine.ts`): Zero-dependency transpiler for both `.kine` source (`project`, parameterized `motion` definitions, `scene`, `parallel`/`animate ... using ... at ...`, `stagger`, and standalone bridge `animate` blocks) and canonical `KineIR v1` JSON (`kine.ir.json`) with rational `{ n, d }` timestamps.
- **Auto-Detection & CLI Commands**:
  - `compileHtml6` auto-detects `.vsl`, `.kine`, and `kine.ir.json` via `options.file` (or explicit `options.language`).
  - Added `html6 import-vsl <file.vsl> [--out film.html] [--json]` and `html6 import-kine <file.kine|kine.ir.json> [--out film.html] [--json]`.
  - Updated `html6 validate` and `html6 compile` to accept `.vsl`, `.kine`, and `kine.ir.json` directly with local `resolveKine` resolution.
- **Unit Tests**: Added `tests/unit/vsl-kine-support.test.ts` (4 tests covering VSL, VSL↔Kine bridge, `.kine`, and `KineIR v1` JSON).

### Changed
- Bumped all workspace package and app manifests and the CLI banner to `0.2.0` (Scene IR `schemaVersion` remains `0.1.0` for full fixture compatibility).
- Updated `README.md` with v0.2.0 VSL & Kine documentation, examples, and CLI reference.

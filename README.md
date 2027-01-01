# Omega HTML6 Framework (`@omega/html6` · `v0.2.0`)

> **Write films like websites.**

> **Independent Framework Disclaimer:** HTML6 is an independent, MIT-licensed, declarative cinematic authoring framework inspired by Bootstrap. It is **not** a W3C/WHATWG browser standard or an official successor to HTML5.

HTML6 turns reusable 3D/2.5D assets, camera presets, skeletal animation clips, synchronized 48 kHz audio, procedural GLSL shaders, and layered motion graphics into editable, frame-accurate films authored with hyphenated HTML custom elements (`h6-*`) and Bootstrap-style `--h6-*` CSS utility classes.

---

## Features

- **VSL & Kine Language Support (New in `v0.2.0`)** — Zero-dependency transpilers and compiler auto-detection for **[VSL (`pastemedia/vsl-lang`)](https://github.com/pastemedia/vsl-lang)** (`.vsl`) and **[Kine (`pastemedia/kine-lang`)](https://github.com/pastemedia/kine-lang)** (`.kine` and `KineIR v1` `kine.ir.json`), including VSL `motion { src: asset("*.kine"); target: ... }` bridges.
- **Declarative Film Markup & CSS Utilities** — Author entire videos with `<h6-film>`, `<h6-scene>`, `<h6-timeline>`, `<h6-camera>`, `<h6-actor>`, `<h6-graphic>`, `<h6-cutout>`, `<h6-backdrop>`, `<h6-effect>`, `<h6-transition>`, and `<h6-audio>` plus tree-shakeable `--h6-*` utility classes, `<h6-include>` / `<h6-var>` templates, and shorthand aliases.
- **Deterministic Frame-Accurate Timeline** — Integer-frame evaluation, rational FPS math, seeded PRNG, easing curves including damped harmonic **spring physics** (`easing="spring"`), **posterized stop-motion timing** (`posterize-fps`), and **BPM beat timing** (`bpm`, `b`/`beat` duration units, `--h6-beat` / `--h6-beat-pulse` CSS vars, `{{beat}}` token).
- **20 `<h6-graphic>` Presets** — Sandboxed, zero-JS SVG/XHTML `<foreignObject>` motion graphics with deterministic CSS `@keyframes` frame-locking, staggered `animation-delay` / `--h6-delay` preservation, auto-inlined local/`asset:` images, and declarative SVG Trim-Paths (`data-h6-draw`):
  - **UI & Broadcast:** `custom`, `glass-card`, `lower-third`, `badge`, `stat-counter`, `countdown-hud`, `split-text`
  - **Kinetic Typography:** `kinetic-slam`, `kinetic-roll`, `kinetic-whip` (plus `fullbleed="true"`)
  - **2D Flat-Vector Explainers:** `browser-mockup`, `comparison-cards`, `step-flow`, `mascot` (`pose="idle|wave|point|talk"`)
  - **Apple-Style UI & Maps:** `map-route`, `glass-sheet`
  - **Chat Stories:** `chat-thread` (avatar header, animated typing indicator `•••`, spring bubble pop-in, auto-scroll, `Seen ✓✓`)
  - **Structure Explainers:** `layer-stack`, `hierarchy-tree`, `blueprint-callout`
- **2.5D Collage & Stop-Motion** — `<h6-cutout>` (shorthand `<cutout>`) centered 2.5D planes with drop shadow, parallax, opacity fades, `posterize-fps`, and deterministic `boil` micro-jitter, paired with procedural `paper-texture` and `paper-boil` effects.
- **Procedural GLSL Backdrops & Studio Materials** — Zero-asset `<h6-backdrop>` shader presets (`portal`, `constellation`, `warp-field`, `aurora`, `liquid`, `crt`, `sunset-waves`) and studio material utility classes (`.mat-glass`, `.mat-holographic`, `.mat-chrome`, `.mat-halftone`, `.mat-wireframe-glow`).
- **GPU Post-Processing & Transitions** — Effects including directional `motion-blur` (with `angle`) and BPM-synced `beat-flash` dispatched in a `post-graphic` pass, plus 7 dual-scene GPU shader transitions and 6 theme packs (`semiflat`, `anime`, `painterly`, `monoline`, `clay`, `pbr`).
- **3D Stage, Actors, Camera & Audio** — 36 mm filmback solver with 13 camera presets and 180° continuity validation, normalized humanoid skeletons with Rhubarb viseme lip-sync, multilingual subtitles (`en`, Meitei Mayek `mni`, Bengali `bn`, Hindi `hi`), and an offline 48 kHz stereo PCM multi-bus audio mixer.
- **Offline Export & Secure `.aiv` Packaging** — Resumable, checkpointed Playwright Chrome WebGL2 + FFmpeg renderer (MP4, transparent VP9 alpha WebM, ProRes 4444 MOV, PNG sequences) and hardened `.aiv` archive packaging with SHA-256 verification and Zip Slip / archive bomb defenses.
- **AI SDK & Local MCP Server** — Compact programmatic tool suite (`@omega/html6-ai-sdk`) and a zero-dependency JSON-RPC 2.0 stdio MCP server (`h6-mcp`) exposing catalogs, `validate_film`, `compile_film`, `inspect_frame`, `patch_scene`, and `render_frame`.

---

## Quick Start

```bash
pnpm install
pnpm generate:fixtures
pnpm build
pnpm test:unit
```

Check your environment, validate, compile, render, and pack the quick-start film:

```bash
pnpm html6 doctor
pnpm html6 validate examples/quick-start/film.html
pnpm html6 compile examples/quick-start/film.html --out output/quick-start
pnpm html6 render examples/quick-start/film.html --format mp4 --output output/quick-start.mp4
pnpm html6 pack examples/quick-start/film.html --output output/quick-start.aiv
```

---

## Examples

### 1. Kinetic Typography Short (9:16, BPM-Synced)

Use `bpm` with `b` (beat) duration units, `fullbleed="true"`, kinetic presets, and `post-graphic` `motion-blur` / `beat-flash` effects:

```html
<h6-film id="kinetic-short" fps="60" width="1080" height="1920" bpm="128">
  <h6-scene id="s1" duration="8b">
    <h6-timeline>
      <h6-graphic id="g1" preset="kinetic-slam" fullbleed="true" start="0b" end="2b"
        title="WRITE FILMS" subtitle="LIKE WEBSITES" accent="#facc15"></h6-graphic>
      <h6-graphic id="g2" preset="kinetic-roll" fullbleed="true" start="2b" end="4b"
        title="FRAME ACCURATE" subtitle="60 FPS" accent="#38bdf8"></h6-graphic>
      <h6-graphic id="g3" preset="kinetic-whip" fullbleed="true" start="4b" end="8b"
        title="SHIP IT" subtitle="HTML6" accent="#f43f5e"></h6-graphic>
      <h6-effect type="motion-blur" angle="12" start="0b" end="8b"></h6-effect>
      <h6-effect type="beat-flash" start="0b" end="8b"></h6-effect>
    </h6-timeline>
  </h6-scene>
</h6-film>
```

### 2. Collage & Stop-Motion Explainer

Layer `<h6-cutout>` planes with `posterize-fps`, deterministic `boil` jitter, and procedural `paper-texture` / `paper-boil` overlays. Local and `asset:` images inside `<h6-graphic>` are automatically inlined as base64 data URIs:

```html
<h6-film id="collage-demo" fps="24" width="1920" height="1080">
  <h6-scene id="s1" duration="5s" posterize-fps="12">
    <h6-timeline>
      <h6-cutout id="hero-cut" src="assets/hero.png" boil="true" posterize-fps="8"
        start="0s" end="5s"></h6-cutout>
      <h6-effect type="paper-texture" start="0s" end="5s"></h6-effect>
      <h6-effect type="paper-boil" start="0s" end="5s"></h6-effect>
    </h6-timeline>
  </h6-scene>
</h6-film>
```

### 3. 2D Flat-Vector Explainer & SVG Trim-Paths

Combine `browser-mockup`, `comparison-cards`, `step-flow`, and `mascot` presets—or animate custom SVG strokes declaratively with `data-h6-draw`:

```html
<h6-film id="explainer-2d" fps="24" width="1280" height="720">
  <h6-scene id="s1" duration="8s">
    <h6-timeline>
      <h6-graphic id="g-steps" preset="step-flow" start="0s" end="3s"
        title="AUTHOR | COMPILE | RENDER" subtitle="HOW IT WORKS" accent="#38bdf8"></h6-graphic>
      <h6-graphic id="g-compare" preset="comparison-cards" start="3s" end="6s"
        title="HTML6 | MANUAL KEYFRAMES" subtitle="WORKFLOW" accent="#22c55e"></h6-graphic>
      <h6-graphic id="g-mascot" preset="mascot" pose="wave" highlight="1" start="6s" end="8s"
        title="TRY IT NOW" subtitle="OPEN SOURCE" accent="#f59e0b"></h6-graphic>
    </h6-timeline>
  </h6-scene>
</h6-film>
```

Custom inline SVG Trim-Paths inside `<h6-graphic preset="custom">`:

```html
<h6-graphic id="g-draw" preset="custom" start="0s" end="2s">
  <svg viewBox="0 0 400 120" width="400" height="120">
    <path d="M20 90 Q150 10 380 60" fill="none" stroke="#38bdf8" stroke-width="6"
      data-h6-draw data-h6-draw-delay="0.1" data-h6-draw-duration="0.8" />
  </svg>
</h6-graphic>
```

### 4. Apple-Style Motion (`map-route`, `glass-sheet`, `spring`)

```html
<h6-film id="apple-motion" fps="60" width="1280" height="720">
  <h6-scene id="s1" duration="6s">
    <h6-timeline>
      <h6-graphic id="g-map" preset="map-route" start="0s" end="3s"
        title="HOME | AIRPORT | TOKYO" subtitle="FLIGHT PATH" accent="#0ea5e9"></h6-graphic>
      <h6-graphic id="g-sheet" preset="glass-sheet" start="3s" end="6s"
        title="Arriving in 2h 15m" subtitle="LIVE UPDATE" accent="#38bdf8"></h6-graphic>
    </h6-timeline>
  </h6-scene>
</h6-film>
```

Any keyframe track can use damped harmonic spring interpolation with `easing="spring"`.

### 5. Chat Story Short (`chat-thread`)

Use `me:` / `you:` / `out:` and `them:` / `in:` prefixes (or alternating lines) for automatic bubble alignment, typing indicator (`•••`), spring pop-in, auto-scroll, and `Seen ✓✓` receipt:

```html
<h6-film id="chat-short" fps="30" width="1080" height="1920">
  <h6-scene id="s1" duration="6s">
    <h6-timeline>
      <h6-graphic id="g-chat" preset="chat-thread" start="0s" end="6s"
        title="them: Did you see HTML6? | me: Yeah, it renders video from HTML! | them: No way, ship me the repo."
        subtitle="Alex" accent="#2563eb"></h6-graphic>
    </h6-timeline>
  </h6-scene>
</h6-film>
```

### 6. Structure Explainer (`layer-stack`, `hierarchy-tree`, `blueprint-callout`)

Explain software stacks, org/architecture trees, and labeled system diagrams with animated connector paths:

```html
<h6-film id="structure-explainer" fps="24" width="1280" height="720">
  <h6-scene id="s1" duration="6s">
    <h6-timeline>
      <h6-graphic id="g-stack" preset="layer-stack" start="0s" end="2s"
        title="UI | API | ENGINE | DATABASE" subtitle="SYSTEM STACK"
        accent="#38bdf8" highlight="2" stagger="0.15"></h6-graphic>
      <h6-graphic id="g-tree" preset="hierarchy-tree" start="2s" end="4s"
        title="DESIGN | CODE | AUDIO | EXPORT" subtitle="HTML6 CORE"
        accent="#22c55e" highlight="1" stagger="0.12"></h6-graphic>
      <h6-graphic id="g-bp" preset="blueprint-callout" start="4s" end="6s"
        title="IR | TIMELINE | AUDIO | RENDER" subtitle="FILM ENGINE"
        accent="#38bdf8" stagger="0.15"></h6-graphic>
    </h6-timeline>
  </h6-scene>
</h6-film>
```

### 7. Procedural GLSL Backdrops & Studio Materials

Render the included zero-asset procedural shader showcase featuring `<h6-backdrop>` presets (`portal`, `constellation`, `warp-field`, `aurora`, `liquid`, `crt`, `sunset-waves`) and `.mat-*` studio materials (`.mat-glass`, `.mat-holographic`, `.mat-chrome`, `.mat-halftone`, `.mat-wireframe-glow`):

```bash
pnpm html6 render examples/shader-studio/film.html --format mp4 --output output/shader-studio.mp4
```

### 8. VSL & Kine Interop (`v0.2.0`)

Directly validate, compile, or import **[VSL (`pastemedia/vsl-lang`)](https://github.com/pastemedia/vsl-lang)** `.vsl` films and **[Kine (`pastemedia/kine-lang`)](https://github.com/pastemedia/kine-lang)** `.kine` / `kine.ir.json` files:

```bash
pnpm html6 import-vsl film.vsl --out film.html
pnpm html6 import-kine motion.kine --out film.html
pnpm html6 import-kine dist/kine.ir.json --out film.html
pnpm html6 validate film.vsl
pnpm html6 compile motion.kine --out output/kine-film
```

Programmatic usage via `@omega/html6-compiler`:

```ts
import { compileHtml6, transpileVslToHtml6, transpileKineToHtml6, transpileKineIrToHtml6 } from "@omega/html6-compiler";

const compiledVsl = compileHtml6(vslSource, { file: "film.vsl", resolveKine });
const compiledKine = compileHtml6(kineSource, { file: "motion.kine" });
const compiledKineIr = compileHtml6(kineIrJson, { file: "kine.ir.json" });
```

### Bundled Examples

- `examples/quick-start/film.html` — 10-second reference film
- `examples/shader-studio/film.html` — Zero-asset GLSL backdrop & studio material showcase
- `examples/scroll-3d-landing/` — Interactive `scroll="true"` 3D web mode
- `examples/new-year-2027/` — Full showcase film
- `examples/reference-short-60s/` — 60-second reference verification film
- `examples/starters/` — `animated-short`, `dialogue`, `educational-explainer`, `product-ad`, `rainy-noir-keyframes`, and `sample-screenplay.md`

---

## How to Use

### CLI Commands

Run via `pnpm html6 <command>` (or `html6` when installed):

| Command | Description |
| :--- | :--- |
| `html6 init [dir]` | Scaffold a local offline HTML6 film project |
| `html6 validate <film.html\|.vsl\|.kine>` | Validate markup, schemas, CSS cascade, and shot continuity |
| `html6 compile <film.html\|.vsl\|.kine>` | Compile HTML6/VSL/Kine film to `scene.ir.json` and tree-shaken CSS |
| `html6 preview <film.html>` | Start CSP-enforced local preview server with interactive player |
| `html6 render <film.html>` | Render PNG frames or encode MP4 / WebM / MOV offline (`--transparent`, `--tiled`, `--var`) |
| `html6 pack <film.html>` | Pack film and locked assets into a secure `.aiv` archive |
| `html6 unpack <film.aiv>` | Verify SHA-256 integrity and safely unpack an `.aiv` archive |
| `html6 inspect <film.html\|.aiv>` | Inspect scenes, shots, assets, duration, and hashes |
| `html6 screenplay <script.md>` | Compile screenplay markdown into a validated HTML6 film |
| `html6 import-vsl <file.vsl>` | Transpile a VSL (Video Styling Language) film to HTML6 |
| `html6 import-kine <file.kine\|.json>` | Transpile a Kine source or `KineIR v1` JSON to HTML6 |
| `html6 subtitles <film.html>` | Export WebVTT or SRT subtitle tracks from film dialogue |
| `html6 migrate <scene.ir.json>` | Migrate legacy Scene IR JSON to current schema version |
| `html6 audit <film.html>` | Run release-gate audit (validation, continuity, licenses, budgets) |
| `html6 cache <status\|populate\|verify\|prune>` | Manage content-addressed offline asset cache |
| `html6 sbom [--out sbom.json]` | Generate CycloneDX 1.5 JSON SBOM for workspace & dependencies |
| `html6 doctor` | Verify local Node, Chrome WebGL2, and FFmpeg environment |

Common flags: `--json`, `--shorthand`, `--var key=val`, `--transparent`.

### Interactive Apps

```bash
pnpm --filter @omega/html6-playground dev   # Interactive browser playground
pnpm --filter @omega/html6-player dev       # Standalone .aiv / HTML6 player
pnpm --filter @omega/html6-docs dev         # Bootstrap-style documentation
pnpm --filter @omega/html6-studio dev       # Tauri-ready studio shell
```

### Local AI MCP Server

Start the zero-dependency JSON-RPC 2.0 stdio MCP server for AI-assisted authoring:

```bash
pnpm h6-mcp
```

---

## Workspace Structure

- `packages/ir` (`@omega/html6-ir`) — Versioned canonical Scene IR (`0.1.0`), rational FPS math, BPM `b`/`beat` duration parsing, Ajv schema validation, deterministic hashing, migrations.
- `packages/components` (`@omega/html6-components`) — Single-source-of-truth `h6-*` component registry (including `<h6-backdrop>`, `<h6-cutout>`, `<h6-graphic>`, `<h6-video>`, `<h6-transition>`), `.d.ts` & AI catalogue generators.
- `packages/utilities` (`@omega/html6-utilities`) — Bootstrap-style `--h6-*` CSS utility families (including studio material presets `.mat-glass`, `.mat-holographic`, `.mat-chrome`, `.mat-halftone`, `.mat-wireframe-glow`), strict cascade engine, tree-shaking CSS compiler.
- `packages/themes` (`@omega/html6-themes`) — 6 theme packs: `semiflat`, `anime`, `painterly`, `monoline`, `clay`, `pbr`.
- `packages/compiler` (`@omega/html6-compiler`) — Standards-compliant HTML + CSS parser with source locations, composable `<h6-include>` / `<h6-var>` templates, shorthand expansion, image URI extraction, and strict validation.
- `packages/timeline` (`@omega/html6-timeline`) — Integer-frame deterministic timeline evaluator, seeded PRNG, spring physics, posterization, boil micro-jitter, interpolation, blending, priorities.
- `packages/camera` (`@omega/html6-camera`) — 36 mm filmback solver, 13 camera presets, 180° continuity & eyeline validator.
- `packages/actors` (`@omega/html6-actors`) — Actor manifests, normalized humanoid skeleton map, Rhubarb viseme timing, multilingual subtitles (`en`, `mni`, `bn`, `hi`).
- `packages/audio` (`@omega/html6-audio`) — Offline 48 kHz stereo PCM multi-bus audio mixer & WAV encoder/decoder.
- `packages/assets` (`@omega/html6-assets`) — `asset:<id>@<version>` resolver, SHA-256 lockfile verification, offline content-addressed cache.
- `packages/compositor` (`@omega/html6-compositor`) — Render pass graph, pass cache hashing, AOV descriptors, tiled export math, sandboxed `<h6-graphic>` presets, SVG Trim-Paths, stagger preservation, and procedural overlay effects.
- `packages/renderer-three` (`@omega/html6-renderer-three`) — Capability-negotiated Three.js WebGL2 adapter (plus Canvas2D software fallback), procedural GLSL backdrops, studio materials, `<h6-cutout>` rendering, GPU post-processing, and 7 dual-scene GPU shader transitions (zero `THREE.*` leaks in public API).
- `packages/core` (`@omega/html6`) — Public JS SDK (`createFilm`, `validate`, `compile`, `scroll="true"` 3D web mode, plugins, cancellation, slim browser bundles).
- `packages/ai-sdk` (`@omega/html6-ai-sdk`) — Compact AI tool suite (`listComponents`, `searchAssets`, `validateScene`, `inspectFrame`, `patchScene`, `renderPreview`, `exportFilm`).
- `packages/mcp` (`@omega/html6-mcp`) — Local zero-dependency JSON-RPC 2.0 stdio MCP server (`h6-mcp`).
- `packages/aiv` (`@omega/html6-aiv`) — Secure `.aiv` ZIP-compatible film packager & hardened unpacker (Zip Slip & archive bomb defenses).
- `packages/exporter` (`@omega/html6-exporter`) — Resumable, checkpointed Playwright Chrome WebGL2 + FFmpeg frame-streaming exporter (MP4, VP9 alpha WebM, ProRes 4444 MOV, PNG).
- `packages/cli` (`@omega/html6-cli`) — `html6` CLI covering authoring, validation, rendering, packaging, auditing, and environment checks.
- `apps/{playground,player,docs,studio}` — Interactive playground, standalone `.aiv`/HTML6 player, docs, and Tauri-ready studio shell.
- `schemas/`, `fixtures/`, `examples/`, `benchmarks/`, `tests/` — JSON Schemas, MIT procedural fixtures, reference films & templates, token/bundle/render benchmarks, and automated test suites.

---

## Verification & Budgets

```bash
pnpm build          # Build all workspace packages
pnpm typecheck      # Type-check all packages
pnpm test:unit      # Run unit test suite
pnpm check:bundles  # Verify gzipped bundle budgets
pnpm bench          # Run token & render baseline benchmarks
```

Bundle size budgets (gzip):
- `html6.min.css` ≤ 50 KB
- `html6-prefixed.min.css` ≤ 50 KB
- `html6-core.min.js` ≤ 150 KB
- `html6.min.js` ≤ 1,500 KB

## License

MIT — see repository license headers.

# Omega HTML6 Framework (`@omega/html6`)

> **Write films like websites.**

> **Independent Framework Disclaimer:** HTML6 is an independent, MIT-licensed, declarative cinematic authoring framework inspired by Bootstrap. It is **not** a W3C/WHATWG browser standard or an official successor to HTML5.

## Overview

HTML6 turns reusable 3D/2.5D assets, camera presets, skeletal animation clips, synchronized 48 kHz audio, and layered compositions into editable, frame-accurate films authored with standard hyphenated HTML custom elements (`h6-*`) and Bootstrap-style `--h6-*` CSS utility classes.

## Quick Start

```bash
pnpm install
pnpm generate:fixtures
pnpm build
pnpm test:unit
```

Validate and render the 10-second reference film offline:

```bash
pnpm html6 doctor
pnpm html6 validate examples/quick-start/film.html
pnpm html6 compile examples/quick-start/film.html --out output/quick-start
pnpm html6 render examples/quick-start/film.html --format mp4 --output output/quick-start.mp4
pnpm html6 pack examples/quick-start/film.html --output output/quick-start.aiv
```

Launch the interactive playground:

```bash
pnpm --filter @omega/html6-playground dev
```

## Workspace Structure

- `packages/ir` (`@omega/html6-ir`) — Versioned canonical Scene IR (`0.1.0`), rational FPS math, Ajv schema validation, deterministic hashing, migrations.
- `packages/components` (`@omega/html6-components`) — Single-source-of-truth `h6-*` component registry, `.d.ts` & AI catalogue generators.
- `packages/utilities` (`@omega/html6-utilities`) — Bootstrap-style `--h6-*` CSS utility families, strict cascade engine, tree-shaking CSS compiler.
- `packages/themes` (`@omega/html6-themes`) — 6 theme packs: `semiflat`, `anime`, `painterly`, `monoline`, `clay`, `pbr`.
- `packages/compiler` (`@omega/html6-compiler`) — Standards-compliant HTML + CSS parser with source locations and strict validation.
- `packages/timeline` (`@omega/html6-timeline`) — Integer-frame deterministic timeline evaluator, seeded PRNG, interpolation, blending, priorities.
- `packages/camera` (`@omega/html6-camera`) — 36 mm filmback solver, 13 camera presets, 180° continuity & eyeline validator.
- `packages/actors` (`@omega/html6-actors`) — Actor manifests, normalized humanoid skeleton map, Rhubarb viseme timing, multilingual subtitles (English, Meitei Mayek, Bengali, Hindi).
- `packages/audio` (`@omega/html6-audio`) — Offline 48 kHz stereo PCM multi-bus audio mixer & WAV encoder/decoder.
- `packages/assets` (`@omega/html6-assets`) — `asset:<id>@<version>` resolver, SHA-256 lockfile verification, offline content-addressed cache.
- `packages/compositor` (`@omega/html6-compositor`) — Render pass graph, pass cache hashing, AOV descriptors, tiled export math, sanitized overlays.
- `packages/renderer-three` (`@omega/html6-renderer-three`) — Capability-negotiated Three.js WebGL2 adapter (zero `THREE.*` leaks in public API).
- `packages/core` (`@omega/html6`) — Public JS SDK (`createFilm`, `validate`, `compile`, plugins, cancellation, browser bundles).
- `packages/ai-sdk` (`@omega/html6-ai-sdk`) — Compact AI tool suite (`listComponents`, `searchAssets`, `validateScene`, `inspectFrame`, `patchScene`, `renderPreview`, `exportFilm`).
- `packages/aiv` (`@omega/html6-aiv`) — Secure `.aiv` ZIP-compatible film packager & hardened unpacker (Zip Slip & archive bomb defenses).
- `packages/exporter` (`@omega/html6-exporter`) — Resumable, checkpointed Playwright Chrome WebGL2 + FFmpeg frame-streaming exporter.
- `packages/cli` (`@omega/html6-cli`) — `html6 init | validate | compile | preview | render | pack | inspect | doctor`.
- `apps/{playground,player,docs,studio}` — Interactive playground, standalone `.aiv`/HTML6 player, Bootstrap-style docs, Tauri-ready studio shell.
- `schemas/`, `fixtures/`, `examples/`, `benchmarks/`, `tests/` — JSON Schemas, MIT procedural fixtures, 10s & 60s reference films, token/bundle/render benchmarks, automated test suites.

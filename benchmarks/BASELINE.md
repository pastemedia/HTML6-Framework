# HTML6 Measured Baseline Report

> Measured live on this host (Spec §17 & §19 — actual measured numbers, not estimates).

## Hardware & Environment
- **CPU:** Intel(R) Xeon(R) CPU @ 2.30GHz (4 cores)
- **RAM:** 15.6 GiB
- **OS:** Linux 6.18.65 (x64)
- **Node:** v22.23.5
- **WebGL2 Driver:** Headless Chrome + ANGLE SwiftShader (software WebGL2)

## Distribution Bundle Gzip Sizes (Spec §13)
| Artifact | Gzip Size | Budget | Status |
|---|---:|---:|---|
| `html6.min.css` | 1.96 KB | ≤ 50 KB | PASS |
| `html6-core.min.js` | 138.77 KB | ≤ 150 KB | PASS |
| `html6.min.js` (full Three.js runtime) | 315.13 KB | ≤ 1,500 KB | PASS |

## Headless Render Baseline (`examples/quick-start/film.html`)
- **Resolution:** 1280×720 @ 24 fps
- **Sample Frames Rendered:** 24
- **Total Wall Time (launch + GLB load + render + 48 kHz audio mix + H.264/AAC encode):** 12.17 s
- **Throughput:** 1.97 fps (including startup)
- **Node Process Peak RSS:** 187.8 MiB
- **Probed Video Frame Count:** 24 (h264)
- **Audio Mixed:** Yes (aac)

## Full 60-Second 1080p Acceptance Gate (`examples/reference-short-60s/film.html`)
- **Resolution & FPS:** 1920×1080 @ 24 fps
- **Parallel Workers:** 4 headless Chrome WebGL2 (SwiftShader) processes (resumable checkpoint verified: 720 resumed + 720 rendered)
- **Exact Probed Video Frame Count:** 1440 (h264)
- **Audio Stream:** aac (60.000s, drift=0.0 ms <= 41.7 ms)
- **Encoded MP4 Size:** 14.55 MiB
- **Total Wall Time:** 961.03 s (1.50 fps aggregate)
- **Coordinator Peak RSS:** 197.3 MiB
- **Status:** PASS

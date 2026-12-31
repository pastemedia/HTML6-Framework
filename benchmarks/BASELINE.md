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
| `html6.min.css` | 1.36 KB | ≤ 50 KB | PASS |
| `html6-core.min.js` | 119.69 KB | ≤ 150 KB | PASS |
| `html6.min.js` (full Three.js runtime) | 267.34 KB | ≤ 1,500 KB | PASS |

## Headless Render Baseline (`examples/quick-start/film.html`)
- **Resolution:** 1280×720 @ 24 fps
- **Sample Frames Rendered:** 24
- **Total Wall Time (launch + GLB load + render + 48 kHz audio mix + H.264/AAC encode):** 10.95 s
- **Throughput:** 2.19 fps (including startup)
- **Node Process Peak RSS:** 231.6 MiB
- **Probed Video Frame Count:** 24 (h264)
- **Audio Mixed:** Yes (aac)

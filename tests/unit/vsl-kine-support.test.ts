import { describe, expect, it } from "vitest";
import {
  compileHtml6,
  transpileKineIrToHtml6,
  transpileKineToHtml6,
  transpileVslToHtml6
} from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import { buildGraphicSvgDataUrl } from "@omega/html6-compositor";

describe("VSL and Kine language support", () => {
  it("transpiles and compiles a VSL film with rules, layers, tracks, and audio", () => {
    const vsl = `
      @version 0.1;

      rule .headline {
        font-family: "Inter";
        font-size: 64px;
        fill: #ffffff;
      }

      video promo {
        size: 1080px 1920px;
        fps: 30;
        duration: 4s;
        seed: 2027;
        background: #11151A;

        scene opening {
          start: 0s;
          duration: 4s;

          rect accent {
            at: 80px 1340px;
            size: 200px 10px;
            fill: #FFC860;
            radius: 5px;
          }

          text title {
            class: "headline";
            content: "OMEGA OFFSET";
            at: 80px 1400px;
            size: 920px 180px;
          }

          track title.opacity {
            key 0s: 0;
            key 1s: 1 ease(out-cubic);
          }
        }

        audio chime {
          src: asset("assets/chime.wav");
          start: 0s;
          duration: 4s;
          gain: 0.5;
          fade-in: 0.2s;
          fade-out: 0.5s;
        }
      }
    `;

    const transpiled = transpileVslToHtml6(vsl, { file: "promo.vsl" });
    expect(transpiled.ok).toBe(true);
    expect(transpiled.width).toBe(1080);
    expect(transpiled.height).toBe(1920);
    expect(transpiled.fps).toBe(30);
    expect(transpiled.audio).toHaveLength(1);
    expect(transpiled.html).toContain("OMEGA OFFSET");
    expect(transpiled.html).toContain("@keyframes vsl_title_opacity_0");
    expect(transpiled.html).toContain("<h6-music");

    const compiled = compileHtml6(vsl, { file: "promo.vsl" });
    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(compiled.ir?.film.width).toBe(1080);
    expect(compiled.ir?.film.height).toBe(1920);
    expect(compiled.ir?.scenes).toHaveLength(1);
    expect(compiled.ir?.scenes[0]?.timeline.audio).toHaveLength(1);

    const frame = evaluateFrame(compiled.ir!, 15);
    const svg = decodeURIComponent(
      buildGraphicSvgDataUrl(frame.activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(svg).toContain("OMEGA OFFSET");
    expect(svg).toContain("vsl_title_opacity_0");
  });

  it("bridges VSL motion blocks referencing standalone .kine files", () => {
    const vsl = `
      @version 0.2;
      video bridge_demo {
        size: 1280px 720px;
        fps: 30;
        duration: 4s;
        background: #0f172a;
        scene intro {
          start: 0s;
          duration: 4s;
          text title {
            content: "VSL + Kine Bridge";
            at: 80px 300px;
            size: 1120px 120px;
          }
          motion title_anim {
            src: asset("intro.kine");
            target: title;
          }
        }
      }
    `;
    const kineBridge = `
      animate opacity {
        0s: 0;
        1.2s: 1 ease(out-cubic);
      }
    `;

    const compiled = compileHtml6(vsl, {
      file: "film.vsl",
      resolveKine: (src) => (src === "intro.kine" ? kineBridge : undefined)
    });
    expect(compiled.ok).toBe(true);
    const svg = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 18).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    expect(svg).toContain("VSL + Kine Bridge");
    expect(svg).toContain("@keyframes vsl_title_opacity_0");
  });

  it("transpiles and compiles a Kine .kine choreography file", () => {
    const kine = `
      project "OmegaPromo" {
        version: 1;
        canvas: 1080x1920;
        fps: 30;
        seed: 2027;
      }

      motion rise(y = 24px, dur = 400ms) {
        from { opacity: 0; translate: 0 $y; }
        to   { opacity: 1; translate: 0 0; }
        duration: $dur;
        ease: ease-out;
      }

      scene intro(duration: 4s) bind ".intro" {
        parallel {
          animate ".intro .logo" using rise(12px, 500ms) at 0s;
          animate ".intro h1" using rise(30px, 600ms) at 250ms;
        }
        stagger ".intro .card" by 100ms from start at 1.4s {
          from { opacity: 0; translate: 0 15px; }
          to { opacity: 1; translate: 0 0; }
          duration: 350ms;
          ease: ease-out;
        }
      }
    `;

    const transpiled = transpileKineToHtml6(kine, { file: "motion.kine" });
    expect(transpiled.ok).toBe(true);
    expect(transpiled.project.name).toBe("OmegaPromo");
    expect(transpiled.project.width).toBe(1080);
    expect(transpiled.project.height).toBe(1920);
    expect(transpiled.effects).toHaveLength(3);
    expect(transpiled.html).toContain("translate: 0 12px");
    expect(transpiled.html).toContain("translate: 0 30px");

    const compiled = compileHtml6(kine, { file: "motion.kine" });
    expect(compiled.ok).toBe(true);
    expect(compiled.ir?.film.width).toBe(1080);
    expect(compiled.ir?.scenes[0]?.graphics).toHaveLength(3);
  });

  it("transpiles and compiles KineIR v1 JSON (kine.ir.json) with rational time", () => {
    const kineIr = JSON.stringify({
      irVersion: 1,
      project: {
        name: "OmegaPromo",
        version: 1,
        canvas: [1080, 1920],
        fps: [30, 1],
        seed: 2027
      },
      scenes: [
        {
          id: "intro",
          start: { n: "0", d: "1" },
          duration: { n: "4", d: "1" },
          effects: [
            {
              id: "intro.logo.0",
              selector: ".intro .logo",
              start: { n: "1", d: "4" },
              duration: { n: "1", d: "2" },
              iterations: 1,
              easing: { kind: "bezier", css: "ease-out", points: [0, 0, 0.58, 1] },
              keyframes: [
                { offset: 0, style: { opacity: "0", translate: "0 12px" } },
                { offset: 1, style: { opacity: "1", translate: "0 0" } }
              ],
              fill: "both",
              direction: "normal"
            }
          ]
        }
      ]
    });

    const transpiled = transpileKineIrToHtml6(kineIr, { file: "kine.ir.json" });
    expect(transpiled.ok).toBe(true);
    expect(transpiled.effects[0]?.startSeconds).toBeCloseTo(0.25, 4);
    expect(transpiled.effects[0]?.durationSeconds).toBeCloseTo(0.5, 4);

    const compiled = compileHtml6(kineIr, { file: "kine.ir.json" });
    expect(compiled.ok).toBe(true);
    expect(compiled.ir?.film.totalFrames).toBe(120);
  });
});

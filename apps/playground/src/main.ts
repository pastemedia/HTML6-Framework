import {
  AssetResolver,
  BrowserRelativeAssetBackend,
  compile,
  createFilm,
  isShorthandHtml6,
  type AssetLockfile,
  type FilmInstance
} from "@omega/html6";

const PRESETS: Record<string, string> = {
  arrival: `<h6-film id="playground-film" fps="24" width="960" height="540" seed="42" class="theme-anime quality-auto">
  <h6-scene id="arrival" duration="10s">
    <h6-layer kind="world">
      <h6-world id="village" src="asset:village@1"></h6-world>
      <h6-prop id="crate" src="asset:crate@1" position="1.4 0 0.4" rotation="0 22 0"></h6-prop>
      <h6-actor id="hero" src="asset:hero@1" position="0 0 2.0" rotation="0 180 0" look-at="companion" class="emotion-happy"></h6-actor>
      <h6-actor id="companion" src="asset:companion@1" position="1.1 0 -1.2" rotation="0 -35 0" look-at="hero" class="emotion-happy"></h6-actor>
    </h6-layer>
    <h6-light id="sun" class="light-golden-hour shadow-soft"></h6-light>
    <h6-camera id="cam" target="hero" class="lens-50 shot-medium"></h6-camera>
    <h6-timeline>
      <h6-action id="walk" target="hero" clip="walk" start="0s" end="4s" move-to="0 0 0" rotate-to="0 0 0"></h6-action>
      <h6-action id="wave" target="hero" clip="wave" start="4s" end="10s" blend-in="0.3s"></h6-action>
      <h6-action id="comp-wave" target="companion" clip="wave" start="2s" end="10s"></h6-action>
      <h6-shot id="shot1" camera="cam" start="0s" end="10s" class="move-dolly-in"></h6-shot>
      <h6-dialogue id="d1" actor="hero" start="4.5s" end="8.5s" lang="en" src="asset:line01@1" visemes="asset:viseme-line01@1">Write films like websites with HTML6.</h6-dialogue>
    </h6-timeline>
    <h6-layer kind="overlay">
      <h6-subtitle id="subs" class="subtitle-bottom"></h6-subtitle>
    </h6-layer>
  </h6-scene>
</h6-film>`,

  "rain-keyframes": `<h6-film id="rain-noir" fps="24" width="960" height="540" seed="77" class="theme-pbr">
  <h6-scene id="alley" duration="8s" weather="rain" grade="cool">
    <h6-layer kind="world">
      <h6-world id="village" src="asset:village@1"></h6-world>
      <h6-actor id="hero" src="asset:hero@1" position="-0.8 0 0.8" rotation="0 45 0" look-at="companion"></h6-actor>
      <h6-actor id="companion" src="asset:companion@1" position="1.0 0 -0.6" rotation="0 -50 0" look-at="hero"></h6-actor>
    </h6-layer>
    <h6-light id="neon-key" class="light-neon shadow-soft"></h6-light>
    <h6-camera id="cam" target="hero" secondary-target="companion" class="lens-35 shot-two-shot"></h6-camera>
    <h6-timeline>
      <h6-keyframe target="cam" property="focalLength" at="0s" value="35" easing="cubic" bezier="0.4 0 0.2 1"></h6-keyframe>
      <h6-keyframe target="cam" property="focalLength" at="8s" value="75"></h6-keyframe>
      <h6-keyframe target="neon-key" property="lightIntensity" at="0s" value="0.9"></h6-keyframe>
      <h6-keyframe target="neon-key" property="lightIntensity" at="4s" value="1.8"></h6-keyframe>
      <h6-action target="hero" clip="idle" start="0s" end="8s"></h6-action>
      <h6-shot camera="cam" start="0s" end="8s" class="move-orbit"></h6-shot>
      <h6-effect type="bloom" start="0s" end="8s" intensity="0.45"></h6-effect>
      <h6-dialogue actor="hero" start="1.5s" end="6s" src="asset:line03@1">Rain, keyframed lens zoom, and neon lighting.</h6-dialogue>
    </h6-timeline>
    <h6-layer kind="overlay"><h6-subtitle class="subtitle-cinema"></h6-subtitle></h6-layer>
  </h6-scene>
</h6-film>`,

  shorthand: `<!-- Optional Shorthand HTML6 Syntax (desugared automatically to <h6-*>) -->
<film id="shorthand-demo" fps="24" width="960" height="540" class="theme-painterly">
  <scene id="s1" duration="6s" weather="dust" grade="warm">
    <layer kind="world">
      <world src="asset:village@1" />
      <actor id="hero" src="asset:hero@1" position="0 0 0" />
    </layer>
    <light class="light-golden-hour" />
    <camera id="cam" target="hero" class="lens-50 shot-medium" />
    <timeline>
      <action target="hero" clip="wave" start="0s" end="6s" />
      <shot camera="cam" start="0s" end="6s" class="move-crane-up" />
      <dialogue actor="hero" start="1s" end="5s" src="asset:line01@1">Compiled from concise shorthand syntax!</dialogue>
    </timeline>
    <layer kind="overlay"><subtitle class="subtitle-bottom" /></layer>
  </scene>
</film>`
};

const editor = document.getElementById("editor") as HTMLTextAreaElement;
const canvas = document.getElementById("viewport") as HTMLCanvasElement;
const slider = document.getElementById("frame-slider") as HTMLInputElement;
const frameLabel = document.getElementById("frame-label") as HTMLSpanElement;
const presetSelect = document.getElementById("preset-select") as HTMLSelectElement;
const themeSelect = document.getElementById("theme-select") as HTMLSelectElement;
const backendSelect = document.getElementById("backend-select") as HTMLSelectElement;
const aovSelect = document.getElementById("aov-select") as HTMLSelectElement;
const guidesSelect = document.getElementById("guides-select") as HTMLSelectElement;
const outputPanel = document.getElementById("output-panel") as HTMLPreElement;

editor.value = PRESETS.arrival!;

let activeFilm: FilmInstance | undefined;
let activeTab: "diag" | "ir" = "diag";
let resolver: AssetResolver | undefined;

async function initResolver(): Promise<AssetResolver> {
  if (resolver) return resolver;
  let lockfile: AssetLockfile = { schemaVersion: "0.1.0", assets: {} };
  try {
    const res = await fetch("/assets.lock.json");
    if (res.ok) lockfile = (await res.json()) as AssetLockfile;
  } catch {
    // offline fallback
  }
  resolver = new AssetResolver(new BrowserRelativeAssetBackend("/"), lockfile);
  return resolver;
}

function renderPanel() {
  if (!activeFilm) return;
  if (activeTab === "ir") {
    outputPanel.textContent = JSON.stringify(activeFilm.ir, null, 2);
  } else {
    const caps = activeFilm.capabilities();
    outputPanel.textContent =
      activeFilm.diagnostics.length === 0
        ? `OK — ${activeFilm.totalFrames} frames | theme=${activeFilm.ir.film.theme} | backend=${caps?.name ?? backendSelect.value} | hash=${activeFilm.ir.metadata.irHash?.slice(0, 12)}`
        : JSON.stringify(activeFilm.diagnostics, null, 2);
  }
}

async function compileAndLoad() {
  const source = editor.value;
  const shorthand = isShorthandHtml6(source);
  const check = compile(source, { strict: true, offline: true, shorthand });
  if (!check.ok) {
    outputPanel.textContent = JSON.stringify(check.diagnostics, null, 2);
    return;
  }

  activeFilm?.dispose();
  const assetResolver = await initResolver();
  const film = await createFilm(source, {
    canvas,
    assetResolver,
    backend: backendSelect.value,
    offline: true,
    enableAudio: true,
    shorthand
  });
  await film.prepare();
  film.setMuted(muted);
  film.setTheme(themeSelect.value);
  film.setAovMode(aovSelect.value as "beauty" | "depth" | "normals" | "objectId" | "alpha" | "motion");
  film.setGuides(guidesSelect.value as "none" | "thirds" | "safe");

  film.on("frame", ({ frame }) => {
    slider.value = String(frame);
    frameLabel.textContent = `Frame ${frame} / ${film.totalFrames}`;
  });

  activeFilm = film;
  slider.max = String(Math.max(0, film.totalFrames - 1));
  await film.seekFrame(Math.min(Number(slider.value) || 0, Math.max(0, film.totalFrames - 1)));
  renderPanel();
}

let muted = false;
const muteBtn = document.getElementById("btn-mute") as HTMLButtonElement | null;
muteBtn?.addEventListener("click", () => {
  muted = !muted;
  activeFilm?.setMuted(muted);
  muteBtn.textContent = muted ? "Unmute" : "Mute";
});

presetSelect.addEventListener("change", () => {
  const next = PRESETS[presetSelect.value];
  if (next) {
    editor.value = next;
    slider.value = "0";
    void compileAndLoad();
  }
});

document.getElementById("btn-compile")?.addEventListener("click", () => void compileAndLoad());
document.getElementById("btn-play")?.addEventListener("click", () => activeFilm?.play());
document.getElementById("btn-pause")?.addEventListener("click", () => activeFilm?.pause());
backendSelect.addEventListener("change", () => void compileAndLoad());

themeSelect.addEventListener("change", () => {
  if (!activeFilm) return;
  activeFilm.setTheme(themeSelect.value);
  void activeFilm.seekFrame(activeFilm.frame);
  renderPanel();
});
aovSelect.addEventListener("change", () => {
  if (!activeFilm) return;
  activeFilm.setAovMode(aovSelect.value as "beauty" | "depth" | "normals" | "objectId" | "alpha" | "motion");
  void activeFilm.seekFrame(activeFilm.frame);
});
guidesSelect.addEventListener("change", () => {
  if (!activeFilm) return;
  activeFilm.setGuides(guidesSelect.value as "none" | "thirds" | "safe");
  void activeFilm.seekFrame(activeFilm.frame);
});
slider.addEventListener("input", () => {
  activeFilm?.pause();
  void activeFilm?.seekFrame(Number(slider.value));
});
document.getElementById("tab-diag")?.addEventListener("click", () => {
  activeTab = "diag";
  renderPanel();
});
document.getElementById("tab-ir")?.addEventListener("click", () => {
  activeTab = "ir";
  renderPanel();
});

void compileAndLoad();

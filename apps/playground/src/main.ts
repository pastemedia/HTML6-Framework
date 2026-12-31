import {
  AssetResolver,
  BrowserRelativeAssetBackend,
  compile,
  createFilm,
  type AssetLockfile,
  type FilmInstance
} from "@omega/html6";

const DEFAULT_FILM = `<h6-film id="playground-film" fps="24" width="960" height="540" seed="42" class="theme-anime quality-auto">
  <h6-scene id="arrival" duration="10s">
    <h6-layer kind="world">
      <h6-world id="village" src="asset:village@1"></h6-world>
      <h6-prop id="crate" src="asset:crate@1" position="1.4 0 0.4" rotation="0 22 0"></h6-prop>
      <h6-actor id="hero" src="asset:hero@1" position="0 0 2.0" rotation="0 180 0" class="emotion-happy"></h6-actor>
      <h6-actor id="companion" src="asset:companion@1" position="1.1 0 -1.2" rotation="0 -35 0" class="emotion-happy"></h6-actor>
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
</h6-film>`;

const editor = document.getElementById("editor") as HTMLTextAreaElement;
const canvas = document.getElementById("viewport") as HTMLCanvasElement;
const slider = document.getElementById("frame-slider") as HTMLInputElement;
const frameLabel = document.getElementById("frame-label") as HTMLSpanElement;
const themeSelect = document.getElementById("theme-select") as HTMLSelectElement;
const outputPanel = document.getElementById("output-panel") as HTMLPreElement;

editor.value = DEFAULT_FILM;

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
    // Fallback works without lockfile
  }
  resolver = new AssetResolver(new BrowserRelativeAssetBackend("/"), lockfile);
  return resolver;
}

function renderPanel() {
  if (!activeFilm) return;
  if (activeTab === "ir") {
    outputPanel.textContent = JSON.stringify(activeFilm.ir, null, 2);
  } else {
    outputPanel.textContent =
      activeFilm.diagnostics.length === 0
        ? `OK — ${activeFilm.totalFrames} frames | theme=${activeFilm.ir.film.theme} | hash=${activeFilm.ir.metadata.irHash?.slice(0, 12)}`
        : JSON.stringify(activeFilm.diagnostics, null, 2);
  }
}

async function compileAndLoad() {
  const source = editor.value;
  const check = compile(source, { strict: true, offline: true });
  if (!check.ok) {
    outputPanel.textContent = JSON.stringify(check.diagnostics, null, 2);
    return;
  }

  activeFilm?.dispose();
  const assetResolver = await initResolver();
  const film = await createFilm(source, {
    canvas,
    assetResolver,
    offline: true
  });
  await film.prepare();
  film.setTheme(themeSelect.value);
  film.on("frame", ({ frame }) => {
    slider.value = String(frame);
    frameLabel.textContent = `Frame ${frame} / ${film.totalFrames}`;
  });

  activeFilm = film;
  slider.max = String(Math.max(0, film.totalFrames - 1));
  await film.seekFrame(Number(slider.value) || 0);
  renderPanel();
}

document.getElementById("btn-compile")?.addEventListener("click", () => void compileAndLoad());
document.getElementById("btn-play")?.addEventListener("click", () => activeFilm?.play());
document.getElementById("btn-pause")?.addEventListener("click", () => activeFilm?.pause());
themeSelect.addEventListener("change", () => {
  if (!activeFilm) return;
  activeFilm.setTheme(themeSelect.value);
  void activeFilm.seekFrame(activeFilm.frame);
  renderPanel();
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

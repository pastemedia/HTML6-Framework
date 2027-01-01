import {
  AssetResolver,
  BrowserRelativeAssetBackend,
  createFilm,
  MemoryAssetBackend,
  type AssetLockfile,
  type FilmInstance
} from "@omega/html6";
import { unpackAivArchive } from "@omega/html6-aiv";

const DEFAULT_SAMPLE_FILM = `<h6-film id="player-sample" fps="24" width="960" height="540" seed="42" class="theme-anime">
  <h6-scene id="opening" duration="8s">
    <h6-layer kind="world">
      <h6-matte id="sky" src="asset:sky-matte@1" depth="-16" width="28" height="16" parallax="0.2"></h6-matte>
      <h6-world id="village" src="asset:village@1"></h6-world>
      <h6-actor id="hero" src="asset:hero@1" position="-0.3 0 1.4" rotation="0 180 0" look-at="companion" class="emotion-happy"></h6-actor>
      <h6-actor id="companion" src="asset:companion@1" position="1.1 0 -1.0" rotation="0 -35 0" look-at="hero" class="emotion-happy"></h6-actor>
    </h6-layer>
    <h6-light id="sun" class="light-golden-hour shadow-soft"></h6-light>
    <h6-camera id="cam" target="hero" class="lens-50 shot-medium"></h6-camera>
    <h6-timeline>
      <h6-action target="hero" clip="walk" start="0s" end="3s" move-to="0 0 0" rotate-to="0 0 0"></h6-action>
      <h6-action target="hero" clip="wave" start="3s" end="8s" blend-in="0.3s"></h6-action>
      <h6-shot camera="cam" start="0s" end="8s" class="move-dolly-in"></h6-shot>
      <h6-dialogue actor="hero" start="3.5s" end="7s" src="asset:line01@1" visemes="asset:viseme-line01@1">Welcome to the Omega HTML6 Portable Player.</h6-dialogue>
    </h6-timeline>
    <h6-layer kind="overlay"><h6-subtitle class="subtitle-bottom"></h6-subtitle></h6-layer>
  </h6-scene>
</h6-film>`;

const canvas = document.getElementById("player-canvas") as HTMLCanvasElement;
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const scrub = document.getElementById("scrub") as HTMLInputElement;
const statusEl = document.getElementById("status") as HTMLSpanElement;
const muteBtn = document.getElementById("mute-btn") as HTMLButtonElement;

let film: FilmInstance | undefined;
let muted = false;
let localResolver: AssetResolver | undefined;

async function ensureLocalResolver(): Promise<AssetResolver> {
  if (localResolver) return localResolver;
  let lockfile: AssetLockfile = { schemaVersion: "0.1.0", assets: {} };
  try {
    const res = await fetch("/assets.lock.json");
    if (res.ok) lockfile = (await res.json()) as AssetLockfile;
  } catch {
    // offline fallback
  }
  localResolver = new AssetResolver(new BrowserRelativeAssetBackend("/"), lockfile);
  return localResolver;
}

async function mountFilm(html: string, resolver?: AssetResolver, labelSuffix = "") {
  film?.dispose();
  film = await createFilm(html, {
    canvas,
    ...(resolver ? { assetResolver: resolver } : {}),
    offline: true,
    enableAudio: true
  });
  await film.prepare();
  film.setMuted(muted);
  scrub.max = String(Math.max(0, film.totalFrames - 1));
  film.on("frame", ({ frame }) => {
    scrub.value = String(frame);
    statusEl.textContent = `${film!.ir.film.id} — Frame ${frame}/${film!.totalFrames}${labelSuffix}`;
  });
  await film.seekFrame(0);
}

async function loadAivBytes(bytes: Uint8Array) {
  const unpacked = unpackAivArchive(bytes, { allowUntrustedScript: false });
  const backend = new MemoryAssetBackend(unpacked.files);
  const resolver = new AssetResolver(backend, unpacked.lockfile);
  const suffix = unpacked.scriptBlocked ? " (untrusted script blocked)" : "";
  await mountFilm(unpacked.filmHtml, resolver, suffix);
}

async function loadDefaultSample() {
  try {
    const resolver = await ensureLocalResolver();
    await mountFilm(DEFAULT_SAMPLE_FILM, resolver, " (built-in sample)");
  } catch (err) {
    statusEl.textContent = `Ready — select an .aiv or .html film (${err instanceof Error ? err.message : String(err)})`;
  }
}

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    if (file.name.endsWith(".aiv")) {
      await loadAivBytes(new Uint8Array(await file.arrayBuffer()));
    } else {
      const html = await file.text();
      const resolver = await ensureLocalResolver();
      await mountFilm(html, resolver);
    }
  } catch (err) {
    statusEl.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
});

document.getElementById("demo-btn")?.addEventListener("click", () => void loadDefaultSample());
document.getElementById("play-btn")?.addEventListener("click", () => film?.play());
document.getElementById("pause-btn")?.addEventListener("click", () => film?.pause());
muteBtn.addEventListener("click", () => {
  muted = !muted;
  film?.setMuted(muted);
  muteBtn.textContent = muted ? "Unmute" : "Mute";
});
scrub.addEventListener("input", () => {
  film?.pause();
  void film?.seekFrame(Number(scrub.value));
});

void loadDefaultSample();

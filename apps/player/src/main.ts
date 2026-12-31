import { AssetResolver, createFilm, MemoryAssetBackend, type FilmInstance } from "@omega/html6";
import { unpackAivArchive } from "@omega/html6-aiv";

const canvas = document.getElementById("player-canvas") as HTMLCanvasElement;
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const scrub = document.getElementById("scrub") as HTMLInputElement;
const statusEl = document.getElementById("status") as HTMLSpanElement;

let film: FilmInstance | undefined;

async function loadAivBytes(bytes: Uint8Array) {
  const unpacked = unpackAivArchive(bytes, { allowUntrustedScript: false });
  const backend = new MemoryAssetBackend(unpacked.files);
  const resolver = new AssetResolver(backend, unpacked.lockfile);
  film?.dispose();
  film = await createFilm(unpacked.filmHtml, { canvas, assetResolver: resolver, offline: true });
  await film.prepare();
  scrub.max = String(Math.max(0, film.totalFrames - 1));
  film.on("frame", ({ frame }) => {
    scrub.value = String(frame);
    statusEl.textContent = `${unpacked.manifest.filmId} — Frame ${frame}/${film!.totalFrames}${unpacked.scriptBlocked ? " (untrusted script blocked)" : ""}`;
  });
  await film.seekFrame(0);
}

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    if (file.name.endsWith(".aiv")) {
      await loadAivBytes(new Uint8Array(await file.arrayBuffer()));
    } else {
      const html = await file.text();
      film?.dispose();
      film = await createFilm(html, { canvas, offline: true });
      await film.prepare();
      scrub.max = String(Math.max(0, film.totalFrames - 1));
      await film.seekFrame(0);
      statusEl.textContent = `${film.ir.film.id} — Frame 0/${film.totalFrames}`;
    }
  } catch (err) {
    statusEl.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
});

document.getElementById("play-btn")?.addEventListener("click", () => film?.play());
document.getElementById("pause-btn")?.addEventListener("click", () => film?.pause());
scrub.addEventListener("input", () => {
  film?.pause();
  void film?.seekFrame(Number(scrub.value));
});

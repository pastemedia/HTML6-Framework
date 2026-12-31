import {
  AssetResolver,
  BrowserRelativeAssetBackend,
  createFilm,
  type AssetLockfile,
  type FilmInstance
} from "@omega/html6";
import { Html6AIToolbox, repairSceneHtml, screenplayToHtml6 } from "@omega/html6-ai-sdk";

const JOURNAL_KEY = "html6_studio_recovery_journal_v1";

const INITIAL_HTML = `<h6-film id="studio-film" fps="24" width="960" height="540" seed="42" class="theme-anime">
  <h6-scene id="stage" duration="10s">
    <h6-layer kind="world">
      <h6-world id="village" src="asset:village@1"></h6-world>
      <h6-actor id="hero" src="asset:hero@1" position="0 0 1.5" rotation="0 0 0" data-custom-note="preserved"></h6-actor>
      <h6-actor id="companion" src="asset:companion@1" position="1.2 0 -1.0" rotation="0 -30 0"></h6-actor>
    </h6-layer>
    <h6-light id="sun" class="light-golden-hour shadow-soft"></h6-light>
    <h6-camera id="cam-main" target="hero" class="lens-50 shot-medium"></h6-camera>
    <h6-timeline>
      <h6-action id="act-walk" target="hero" clip="walk" start="0s" end="4s" move-to="0 0 0"></h6-action>
      <h6-action id="act-wave" target="hero" clip="wave" start="4s" end="10s"></h6-action>
      <h6-shot id="shot-main" camera="cam-main" start="0s" end="10s" class="move-dolly-in"></h6-shot>
      <h6-dialogue id="dlg-main" actor="hero" start="4.5s" end="8.5s" src="asset:line01@1">Edited live in HTML6 Studio.</h6-dialogue>
    </h6-timeline>
    <h6-layer kind="overlay"><h6-subtitle id="subs" class="subtitle-bottom"></h6-subtitle></h6-layer>
  </h6-scene>
</h6-film>`;

/** Transactional undo/redo command history with localStorage autosave journal (Spec §16). */
class TransactionHistory {
  private readonly stack: string[] = [];
  private cursor = -1;

  constructor(initial: string) {
    this.commit(initial);
  }

  commit(snapshot: string): void {
    this.stack.splice(this.cursor + 1);
    this.stack.push(snapshot);
    this.cursor = this.stack.length - 1;
    try {
      localStorage.setItem(JOURNAL_KEY, snapshot);
    } catch {
      // ignore storage quota errors
    }
  }

  current(): string {
    return this.stack[this.cursor] ?? INITIAL_HTML;
  }

  undo(): string | undefined {
    if (this.cursor <= 0) return undefined;
    this.cursor--;
    return this.current();
  }

  redo(): string | undefined {
    if (this.cursor >= this.stack.length - 1) return undefined;
    this.cursor++;
    return this.current();
  }
}

const saved = (() => {
  try {
    return localStorage.getItem(JOURNAL_KEY) || INITIAL_HTML;
  } catch {
    return INITIAL_HTML;
  }
})();

const history = new TransactionHistory(saved);
const canvas = document.getElementById("studio-canvas") as HTMLCanvasElement;
const sourceEl = document.getElementById("studio-source") as HTMLTextAreaElement;
const treeEl = document.getElementById("scene-tree") as HTMLDivElement;
const assetsEl = document.getElementById("asset-browser") as HTMLDivElement;
const tracksEl = document.getElementById("tl-tracks") as HTMLDivElement;
const inspIdEl = document.getElementById("insp-id") as HTMLInputElement;
const inspPosEl = document.getElementById("insp-pos") as HTMLInputElement;
const aiLogEl = document.getElementById("ai-log") as HTMLPreElement;
const scrubEl = document.getElementById("tl-scrub") as HTMLInputElement;
const frameEl = document.getElementById("tl-frame") as HTMLSpanElement;
const themeEl = document.getElementById("studio-theme") as HTMLSelectElement;
const queueEl = document.getElementById("render-queue-status") as HTMLDivElement;

let film: FilmInstance | undefined;
let resolver: AssetResolver | undefined;
let toolbox = new Html6AIToolbox();
let queuedJobs = 0;

sourceEl.value = history.current();

async function ensureResolver(): Promise<AssetResolver> {
  if (resolver) return resolver;
  let lockfile: AssetLockfile = { schemaVersion: "0.1.0", assets: {} };
  try {
    const res = await fetch("/assets.lock.json");
    if (res.ok) lockfile = (await res.json()) as AssetLockfile;
  } catch {
    // offline fallback
  }
  resolver = new AssetResolver(new BrowserRelativeAssetBackend("/"), lockfile);
  toolbox = new Html6AIToolbox({ assetResolver: resolver });
  const list = toolbox.searchAssets("");
  assetsEl.innerHTML = list.map((a) => `<div style="padding:3px 0;"><code>${a.uri}</code> (${a.kind})</div>`).join("") || "No assets loaded.";
  return resolver;
}

async function loadFromSource(html: string) {
  sourceEl.value = html;
  const assetResolver = await ensureResolver();
  const check = toolbox.validateScene(html);
  if (!check.ok) {
    aiLogEl.textContent = JSON.stringify(check.diagnostics, null, 2);
    return;
  }

  film?.dispose();
  film = await createFilm(html, { canvas, assetResolver, offline: true });
  await film.prepare();
  film.setTheme(themeEl.value);
  scrubEl.max = String(Math.max(0, film.totalFrames - 1));
  film.on("frame", ({ frame }) => {
    scrubEl.value = String(frame);
    frameEl.textContent = `Frame ${frame} / ${film!.totalFrames}`;
  });
  await film.seekFrame(Number(scrubEl.value) || 0);

  // Populate Scene Tree & Timeline chips
  const scene = film.ir.scenes[0];
  if (scene) {
    const items = scene.layers.flatMap((l) => l.items);
    treeEl.innerHTML = items
      .map((i) => `<div class="tree-item" data-id="${i.id}">[${i.kind}] ${i.id}</div>`)
      .join("");
    treeEl.querySelectorAll(".tree-item").forEach((node) => {
      node.addEventListener("click", () => {
        const id = (node as HTMLElement).dataset.id ?? "";
        inspIdEl.value = id;
        const found = items.find((x) => x.id === id);
        if (found && found.kind !== "matte") {
          inspPosEl.value = found.transform.position.join(" ");
        }
      });
    });

    tracksEl.innerHTML = [
      ...scene.timeline.shots.map((s) => `<span class="chip">Shot: ${s.id} [${s.startFrame}..${s.endFrame})</span>`),
      ...scene.timeline.actions.map((a) => `<span class="chip">Action: ${a.target}.${a.clip} [${a.startFrame}..${a.endFrame})</span>`),
      ...scene.timeline.dialogues.map((d) => `<span class="chip">Dialogue: ${d.actor} [${d.startFrame}..${d.endFrame})</span>`)
    ].join("");
  }
  aiLogEl.textContent = `Loaded OK (${film.totalFrames} frames, ${check.continuityWarnings.length} continuity warning(s)).`;
}

document.getElementById("btn-apply-patch")?.addEventListener("click", () => {
  const id = inspIdEl.value.trim();
  const pos = inspPosEl.value.trim();
  if (!id || !pos) return;
  const patched = toolbox.patchScene(history.current(), [
    { op: "setAttribute", elementId: id, name: "position", value: pos }
  ]);
  if (patched.errors.length > 0) {
    aiLogEl.textContent = patched.errors.join("\n");
    return;
  }
  history.commit(patched.html);
  void loadFromSource(patched.html);
});

document.getElementById("btn-reload")?.addEventListener("click", () => {
  history.commit(sourceEl.value);
  void loadFromSource(sourceEl.value);
});

document.getElementById("btn-undo")?.addEventListener("click", () => {
  const prev = history.undo();
  if (prev) void loadFromSource(prev);
});

document.getElementById("btn-redo")?.addEventListener("click", () => {
  const next = history.redo();
  if (next) void loadFromSource(next);
});

document.getElementById("btn-validate")?.addEventListener("click", () => {
  const res = toolbox.validateScene(sourceEl.value);
  aiLogEl.textContent = JSON.stringify(
    { ok: res.ok, diagnostics: res.diagnostics, continuityWarnings: res.continuityWarnings },
    null,
    2
  );
});

document.getElementById("btn-queue")?.addEventListener("click", () => {
  queuedJobs++;
  queueEl.textContent = `Render Queue: ${queuedJobs} job(s) queued (use CLI \`html6 render\` or Tauri native bridge to encode) • Recovery journal active`;
});

themeEl.addEventListener("change", () => {
  if (!film) return;
  film.setTheme(themeEl.value);
  void film.seekFrame(film.frame);
});

const aovEl = document.getElementById("studio-aov") as HTMLSelectElement | null;
aovEl?.addEventListener("change", () => {
  if (!film) return;
  film.setAovMode(aovEl.value as "beauty" | "depth" | "normals" | "objectId");
  void film.seekFrame(film.frame);
});

document.getElementById("btn-repair")?.addEventListener("click", () => {
  const repaired = repairSceneHtml(sourceEl.value);
  history.commit(repaired.repairedHtml);
  aiLogEl.textContent = `Auto-repair (${repaired.ok ? "OK" : "needs review"}): ${repaired.fixesApplied.join("; ") || "No changes needed."}`;
  void loadFromSource(repaired.repairedHtml);
});

document.getElementById("btn-screenplay")?.addEventListener("click", () => {
  const sample = `TITLE: Studio Quick Scene\nTHEME: ${themeEl.value}\n\nEXT. VILLAGE - GOLDEN HOUR\n[ACTION: hero walk 4s]\nHERO (happy): Generated directly from screenplay in HTML6 Studio!\nCOMPANION (happy): Deterministic shots and look-at ready.`;
  const res = screenplayToHtml6(sample);
  history.commit(res.html);
  aiLogEl.textContent = `Compiled screenplay -> ${res.scenes.length} scene(s), ok=${res.ok}`;
  void loadFromSource(res.html);
});

document.getElementById("tl-play")?.addEventListener("click", () => film?.play());
document.getElementById("tl-pause")?.addEventListener("click", () => film?.pause());
scrubEl.addEventListener("input", () => {
  film?.pause();
  void film?.seekFrame(Number(scrubEl.value));
});

void loadFromSource(history.current());

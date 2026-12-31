import { generateAICatalogue, listComponents } from "@omega/html6-components";
import { BUILTIN_UTILITIES } from "@omega/html6-utilities";
import { listThemes } from "@omega/html6-themes";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Render Component Table directly from registry
const compContainer = document.getElementById("components-table");
if (compContainer) {
  const rows = listComponents()
    .map((c) => {
      const req = Object.entries(c.attributes)
        .filter(([, def]) => def.required)
        .map(([k]) => `<code>${esc(k)}</code>`)
        .join(", ");
      return `<tr><td><code>&lt;${esc(c.tag)}&gt;</code></td><td>${esc(c.category)}</td><td>${req || "—"}</td><td>${esc(c.description)}</td></tr>`;
    })
    .join("");
  compContainer.innerHTML = `<table><thead><tr><th>Element</th><th>Category</th><th>Required</th><th>Behaviour</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// Render Utilities Table with live search filter
const utilContainer = document.getElementById("utilities-table");
const utilCount = document.getElementById("util-count");
const utilSearch = document.getElementById("util-search") as HTMLInputElement | null;
if (utilCount) utilCount.textContent = String(BUILTIN_UTILITIES.length);

const renderUtilities = (query = "") => {
  if (!utilContainer) return;
  const q = query.trim().toLowerCase();
  const filtered = BUILTIN_UTILITIES.filter((u) => {
    if (!q) return true;
    const decls = Object.entries(u.declarations).map(([k, v]) => `${k}: ${v}`).join("; ");
    return (
      u.className.toLowerCase().includes(q) ||
      u.family.toLowerCase().includes(q) ||
      u.description.toLowerCase().includes(q) ||
      decls.toLowerCase().includes(q)
    );
  });
  const rows = filtered.map((u) => {
    const decls = Object.entries(u.declarations)
      .map(([k, v]) => `${k}: ${v}`)
      .join("; ");
    return `<tr><td><code>.${esc(u.className)}</code></td><td>${esc(u.family)}</td><td><code>${esc(decls)}</code></td><td>${esc(u.description)}</td></tr>`;
  }).join("");
  utilContainer.innerHTML = `<table><thead><tr><th>Class</th><th>Family</th><th>Declarations</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table>`;
};
renderUtilities();
utilSearch?.addEventListener("input", () => renderUtilities(utilSearch.value));

// Render Themes Grid
const themesGrid = document.getElementById("themes-grid");
if (themesGrid) {
  themesGrid.innerHTML = listThemes()
    .map((t) => {
      const swatches = [t.palette.skyTop, t.palette.skyBottom, t.palette.keyLight, t.palette.accent]
        .map((c) => `<span class="swatch" style="background:${esc(c)}" title="${esc(c)}"></span>`)
        .join("");
      return `<div class="theme-card"><strong>${esc(t.name)}</strong> (<code>.theme-${esc(t.id)}</code>)<p style="font-size:13px;color:#475569;margin:6px 0;">${esc(t.description)}</p><div class="swatch-row">${swatches}</div></div>`;
    })
    .join("");
}

// Machine-readable catalogue
const catalogue = generateAICatalogue();
const catalogueJson = JSON.stringify(catalogue, null, 2);
const preview = document.getElementById("catalogue-preview");
if (preview) preview.textContent = catalogueJson;

document.getElementById("download-catalogue")?.addEventListener("click", () => {
  const blob = new Blob([catalogueJson], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "html6-catalogue.json";
  a.click();
  URL.revokeObjectURL(url);
});

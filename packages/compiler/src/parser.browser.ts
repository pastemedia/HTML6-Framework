import type { SourceLocation } from "@omega/html6-ir";

export interface ParsedElementNode {
  tag: string;
  attrs: Record<string, string>;
  text: string;
  innerHtml?: string;
  children: ParsedElementNode[];
  location: SourceLocation;
}

export interface ParsedDocument {
  film?: ParsedElementNode;
  styleBlocks: Array<{ content: string; location: SourceLocation }>;
  styleLinks: Array<{ href: string; location: SourceLocation }>;
  scripts: Array<{ src?: string; inline: boolean; location: SourceLocation }>;
}

function convertDomElement(el: Element, file?: string): ParsedElementNode {
  const attrs: Record<string, string> = {};
  for (const attr of Array.from(el.attributes)) {
    attrs[attr.name.toLowerCase()] = attr.value;
  }
  const children: ParsedElementNode[] = [];
  let text = "";
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3) {
      text += child.textContent ?? "";
    } else if (child.nodeType === 1) {
      children.push(convertDomElement(child as Element, file));
    }
  }
  const tag = el.tagName.toLowerCase();
  return {
    tag,
    attrs,
    text: text.trim(),
    ...(tag === "h6-graphic" ? { innerHtml: el.innerHTML } : {}),
    children,
    location: { ...(file ? { file } : {}), line: 1, column: 1 }
  };
}

/**
 * Zero-dependency browser HTML6 parser using native DOMParser (saves ~80 KB gzip
 * in html6-core.min.js by eliminating parse5 & entities from browser bundles).
 */
export function parseHtml6Document(html: string, file?: string): ParsedDocument {
  if (typeof DOMParser === "undefined") {
    throw new Error("Browser DOMParser is unavailable in this environment.");
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  const styleBlocks: ParsedDocument["styleBlocks"] = [];
  const styleLinks: ParsedDocument["styleLinks"] = [];
  const scripts: ParsedDocument["scripts"] = [];
  const loc: SourceLocation = { ...(file ? { file } : {}), line: 1, column: 1 };

  for (const styleEl of Array.from(doc.querySelectorAll("style"))) {
    if (styleEl.closest("h6-graphic")) continue;
    styleBlocks.push({ content: styleEl.textContent ?? "", location: loc });
  }
  for (const linkEl of Array.from(doc.querySelectorAll('link[rel="stylesheet"]'))) {
    const href = linkEl.getAttribute("href");
    if (href) styleLinks.push({ href, location: loc });
  }
  for (const scriptEl of Array.from(doc.querySelectorAll("script"))) {
    const src = scriptEl.getAttribute("src") ?? undefined;
    scripts.push({
      ...(src ? { src } : {}),
      inline: !src && (scriptEl.textContent ?? "").trim().length > 0,
      location: loc
    });
  }

  const filmEl = doc.querySelector("h6-film");
  return {
    ...(filmEl ? { film: convertDomElement(filmEl, file) } : {}),
    styleBlocks,
    styleLinks,
    scripts
  };
}

export function parseDomElement(rootEl: Element): ParsedDocument {
  const styleBlocks: ParsedDocument["styleBlocks"] = [];
  const styleLinks: ParsedDocument["styleLinks"] = [];
  if (rootEl.ownerDocument) {
    for (const styleEl of Array.from(rootEl.ownerDocument.querySelectorAll("style"))) {
      if (styleEl.closest("h6-graphic")) continue;
      styleBlocks.push({ content: styleEl.textContent ?? "", location: { line: 1, column: 1 } });
    }
    for (const linkEl of Array.from(rootEl.ownerDocument.querySelectorAll('link[rel="stylesheet"]'))) {
      const href = linkEl.getAttribute("href");
      if (href) styleLinks.push({ href, location: { line: 1, column: 1 } });
    }
  }
  return {
    film: convertDomElement(rootEl),
    styleBlocks,
    styleLinks,
    scripts: []
  };
}

import * as parse5 from "parse5";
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

interface P5Node {
  nodeName: string;
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  value?: string;
  childNodes?: P5Node[];
  sourceCodeLocation?: {
    startLine: number;
    startCol: number;
    endLine: number;
    endCol: number;
  };
}

function toLocation(node: P5Node, file?: string): SourceLocation {
  const loc = node.sourceCodeLocation;
  return {
    ...(file ? { file } : {}),
    line: loc?.startLine ?? 1,
    column: loc?.startCol ?? 1,
    ...(loc?.endLine ? { endLine: loc.endLine } : {}),
    ...(loc?.endCol ? { endColumn: loc.endCol } : {})
  };
}

function extractText(node: P5Node): string {
  if (node.nodeName === "#text") {
    return node.value ?? "";
  }
  if (!node.childNodes) return "";
  return node.childNodes.map(extractText).join("");
}

function convertElement(node: P5Node, file?: string): ParsedElementNode {
  const attrs: Record<string, string> = {};
  for (const a of node.attrs ?? []) {
    attrs[a.name.toLowerCase()] = a.value;
  }
  const children: ParsedElementNode[] = [];
  let text = "";
  for (const child of node.childNodes ?? []) {
    if (child.nodeName === "#text") {
      text += child.value ?? "";
    } else if (child.tagName) {
      children.push(convertElement(child, file));
    }
  }
  const tag = (node.tagName ?? node.nodeName).toLowerCase();
  const innerHtml =
    tag === "h6-graphic"
      ? parse5.serialize(node as unknown as parse5.DefaultTreeAdapterMap["element"])
      : undefined;
  return {
    tag,
    attrs,
    text: text.trim(),
    ...(innerHtml !== undefined ? { innerHtml } : {}),
    children,
    location: toLocation(node, file)
  };
}

/**
 * Parses an HTML6 document string using standards-compliant parse5 with full
 * line/column source locations.
 */
export function parseHtml6Document(html: string, file?: string): ParsedDocument {
  const doc = parse5.parse(html, { sourceCodeLocationInfo: true }) as unknown as P5Node;
  const styleBlocks: ParsedDocument["styleBlocks"] = [];
  const styleLinks: ParsedDocument["styleLinks"] = [];
  const scripts: ParsedDocument["scripts"] = [];
  let film: ParsedElementNode | undefined;

  const walk = (node: P5Node) => {
    const tag = node.tagName?.toLowerCase();
    if (tag === "style") {
      styleBlocks.push({
        content: extractText(node),
        location: toLocation(node, file)
      });
    } else if (tag === "link") {
      const rel = node.attrs?.find((a) => a.name.toLowerCase() === "rel")?.value?.toLowerCase();
      const href = node.attrs?.find((a) => a.name.toLowerCase() === "href")?.value;
      if (rel === "stylesheet" && href) {
        styleLinks.push({ href, location: toLocation(node, file) });
      }
    } else if (tag === "script") {
      const src = node.attrs?.find((a) => a.name.toLowerCase() === "src")?.value;
      scripts.push({
        ...(src ? { src } : {}),
        inline: !src && extractText(node).trim().length > 0,
        location: toLocation(node, file)
      });
    } else if (tag === "h6-graphic") {
      return; // Keep scoped <style> blocks inside <h6-graphic> local to the SVG foreignObject
    } else if (tag === "h6-film" && !film) {
      film = convertElement(node, file);
    }
    for (const child of node.childNodes ?? []) {
      walk(child);
    }
  };

  walk(doc);

  return {
    ...(film ? { film } : {}),
    styleBlocks,
    styleLinks,
    scripts
  };
}

/**
 * Adapts a live browser DOM <h6-film> Element into the same ParsedDocument shape
 * without needing parse5 at runtime if the caller passes a DOM Element.
 */
export function parseDomElement(rootEl: Element): ParsedDocument {
  const convertDom = (el: Element): ParsedElementNode => {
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
        children.push(convertDom(child as Element));
      }
    }
    const tag = el.tagName.toLowerCase();
    return {
      tag,
      attrs,
      text: text.trim(),
      ...(tag === "h6-graphic" ? { innerHtml: el.innerHTML } : {}),
      children,
      location: { line: 1, column: 1 }
    };
  };

  const styleBlocks: ParsedDocument["styleBlocks"] = [];
  const styleLinks: ParsedDocument["styleLinks"] = [];
  if (rootEl.ownerDocument) {
    for (const styleEl of Array.from(rootEl.ownerDocument.querySelectorAll("style"))) {
      styleBlocks.push({
        content: styleEl.textContent ?? "",
        location: { line: 1, column: 1 }
      });
    }
    for (const linkEl of Array.from(rootEl.ownerDocument.querySelectorAll('link[rel="stylesheet"]'))) {
      const href = linkEl.getAttribute("href");
      if (href) styleLinks.push({ href, location: { line: 1, column: 1 } });
    }
  }

  return {
    film: convertDom(rootEl),
    styleBlocks,
    styleLinks,
    scripts: []
  };
}

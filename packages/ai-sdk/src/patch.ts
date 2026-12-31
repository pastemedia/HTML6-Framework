export type ScenePatchOp =
  | {
      op: "setAttribute";
      elementId: string;
      name: string;
      value: string;
    }
  | {
      op: "removeAttribute";
      elementId: string;
      name: string;
    }
  | {
      op: "addClass";
      elementId: string;
      className: string;
    }
  | {
      op: "removeClass";
      elementId: string;
      className: string;
    }
  | {
      op: "setText";
      elementId: string;
      text: string;
    }
  | {
      op: "appendChildHtml";
      parentId: string;
      html: string;
    };

export interface PatchSceneResult {
  html: string;
  applied: number;
  errors: string[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeAttrValue(v: string): string {
  return v.replace(/"/g, "&quot;");
}

function containsUnsafeMarkup(snippet: string): boolean {
  return /<\s*script\b|javascript:|on[a-z]+\s*=/i.test(snippet);
}

/**
 * Applies structured, surgical edits to an HTML6 film document while preserving
 * surrounding comments, formatting, and unknown custom attributes (Spec §11 & §16).
 */
export function patchSceneHtml(html: string, ops: readonly ScenePatchOp[]): PatchSceneResult {
  let current = html;
  let applied = 0;
  const errors: string[] = [];

  for (const op of ops) {
    if (op.op === "appendChildHtml") {
      if (containsUnsafeMarkup(op.html)) {
        errors.push(`Rejected unsafe markup in appendChildHtml for parent "${op.parentId}".`);
        continue;
      }
      const openRe = new RegExp(`(<(h6-[a-z0-9-]+)\\b[^>]*\\bid="${escapeRegExp(op.parentId)}"[^>]*>)`, "i");
      const openMatch = openRe.exec(current);
      if (!openMatch) {
        errors.push(`Element with id="${op.parentId}" not found.`);
        continue;
      }
      const tag = openMatch[2]!;
      const closeTag = `</${tag}>`;
      const closeIdx = current.indexOf(closeTag, openMatch.index + openMatch[0].length);
      if (closeIdx === -1) {
        errors.push(`Closing tag </${tag}> for id="${op.parentId}" not found.`);
        continue;
      }
      current = current.slice(0, closeIdx) + `\n  ${op.html.trim()}\n` + current.slice(closeIdx);
      applied++;
      continue;
    }

    const openTagRe = new RegExp(`(<(h6-[a-z0-9-]+)\\b[^>]*\\bid="${escapeRegExp(op.elementId)}"[^>]*>)`, "i");
    const match = openTagRe.exec(current);
    if (!match) {
      errors.push(`Element with id="${op.elementId}" not found.`);
      continue;
    }

    const fullOpen = match[1]!;
    const tag = match[2]!;
    const startIdx = match.index;
    const endIdx = startIdx + fullOpen.length;

    if (op.op === "setAttribute") {
      if (/^on[a-z]+$/i.test(op.name)) {
        errors.push(`Disallowed event-handler attribute "${op.name}".`);
        continue;
      }
      const attrRe = new RegExp(`(\\s${escapeRegExp(op.name)})="[^"]*"`, "i");
      let updatedOpen: string;
      if (attrRe.test(fullOpen)) {
        updatedOpen = fullOpen.replace(attrRe, `$1="${escapeAttrValue(op.value)}"`);
      } else {
        updatedOpen = fullOpen.slice(0, -1) + ` ${op.name}="${escapeAttrValue(op.value)}">`;
      }
      current = current.slice(0, startIdx) + updatedOpen + current.slice(endIdx);
      applied++;
    } else if (op.op === "removeAttribute") {
      const attrRe = new RegExp(`\\s${escapeRegExp(op.name)}="[^"]*"`, "i");
      const updatedOpen = fullOpen.replace(attrRe, "");
      current = current.slice(0, startIdx) + updatedOpen + current.slice(endIdx);
      applied++;
    } else if (op.op === "addClass" || op.op === "removeClass") {
      const classRe = /\sclass="([^"]*)"/i;
      const clsMatch = classRe.exec(fullOpen);
      const classes = new Set((clsMatch?.[1] ?? "").split(/\s+/).filter(Boolean));
      if (op.op === "addClass") classes.add(op.className);
      else classes.delete(op.className);
      const joined = Array.from(classes).join(" ");
      let updatedOpen: string;
      if (clsMatch) {
        updatedOpen = fullOpen.replace(classRe, ` class="${escapeAttrValue(joined)}"`);
      } else {
        updatedOpen = fullOpen.slice(0, -1) + ` class="${escapeAttrValue(joined)}">`;
      }
      current = current.slice(0, startIdx) + updatedOpen + current.slice(endIdx);
      applied++;
    } else if (op.op === "setText") {
      const closeTag = `</${tag}>`;
      const closeIdx = current.indexOf(closeTag, endIdx);
      if (closeIdx === -1) {
        errors.push(`Closing tag </${tag}> for id="${op.elementId}" not found.`);
        continue;
      }
      const safeText = op.text.replace(/<[^>]*>/g, "").trim();
      current = current.slice(0, endIdx) + safeText + current.slice(closeIdx);
      applied++;
    }
  }

  return { html: current, applied, errors };
}

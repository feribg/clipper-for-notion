/**
 * Readability HTML → markdown-lite text for the popup's editable textarea.
 * The dialect is exactly what lib/blocks.ts parses back into Notion blocks:
 * #/##/### headings, paragraphs, -/1. lists, > quotes, ``` code fences,
 * --- dividers, and inline [text](url) / **bold** / *italic* / `code`.
 * Images are intentionally dropped (text-only body — plan decision).
 */

export function htmlToMarkdown(html: string, baseUrl: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: string[] = [];
  for (const child of Array.from(doc.body.children)) {
    renderBlock(child, out, baseUrl);
  }
  // Collapse 3+ consecutive blank lines to one blank line
  return out.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

function renderBlock(el: Element, out: string[], baseUrl: string): void {
  const tag = el.tagName.toLowerCase();
  switch (tag) {
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      const level = Math.min(Number(tag[1]), 3);
      const text = inlineText(el, baseUrl);
      if (text) out.push(`${"#".repeat(level)} ${text}`);
      break;
    }
    case "p": {
      const text = inlineText(el, baseUrl);
      if (text) out.push(text);
      break;
    }
    case "ul":
    case "ol":
      renderList(el, out, baseUrl, tag === "ol");
      break;
    case "blockquote": {
      const inner: string[] = [];
      for (const child of Array.from(el.children)) renderBlock(child, inner, baseUrl);
      if (inner.length === 0) {
        const text = inlineText(el, baseUrl);
        if (text) inner.push(text);
      }
      const quoted = inner
        .join("\n\n")
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
      if (quoted) out.push(quoted);
      break;
    }
    case "pre": {
      const code = el.textContent ?? "";
      if (code.trim()) out.push("```\n" + code.replace(/\n$/, "") + "\n```");
      break;
    }
    case "hr":
      out.push("---");
      break;
    case "table": {
      // No Notion table support in v1 — flatten rows to readable lines.
      for (const row of Array.from(el.querySelectorAll("tr"))) {
        const cells = Array.from(row.querySelectorAll("th,td"))
          .map((c) => collapseWs(c.textContent ?? ""))
          .filter(Boolean);
        if (cells.length) out.push(cells.join(" | "));
      }
      break;
    }
    case "figure": {
      const caption = el.querySelector("figcaption");
      if (caption) {
        const text = inlineText(caption, baseUrl);
        if (text) out.push(`*${text}*`);
      }
      break;
    }
    case "img":
    case "picture":
    case "video":
    case "audio":
    case "iframe":
    case "script":
    case "style":
      break; // dropped: text-only body
    default: {
      // div/section/article/etc: recurse if it has block children, else treat
      // as a paragraph of inline content.
      const hasBlockChildren = Array.from(el.children).some((c) =>
        /^(h[1-6]|p|ul|ol|blockquote|pre|div|section|article|figure|table|hr|aside|main|header|footer)$/i.test(
          c.tagName,
        ),
      );
      if (hasBlockChildren) {
        for (const child of Array.from(el.children)) renderBlock(child, out, baseUrl);
      } else {
        const text = inlineText(el, baseUrl);
        if (text) out.push(text);
      }
    }
  }
}

function renderList(list: Element, out: string[], baseUrl: string, ordered: boolean): void {
  const items: string[] = [];
  let n = 1;
  for (const li of Array.from(list.children)) {
    if (li.tagName.toLowerCase() !== "li") continue;
    // Nested lists inside the li are flattened as further top-level items.
    const nested = Array.from(li.querySelectorAll(":scope > ul, :scope > ol"));
    const clone = li.cloneNode(true) as Element;
    for (const nl of Array.from(clone.querySelectorAll("ul,ol"))) nl.remove();
    const text = inlineText(clone, baseUrl);
    if (text) items.push(ordered ? `${n++}. ${text}` : `- ${text}`);
    for (const nl of nested) {
      const sub: string[] = [];
      renderList(nl, sub, baseUrl, nl.tagName.toLowerCase() === "ol");
      if (sub.length) items.push(...(sub[0] ?? "").split("\n"));
    }
  }
  if (items.length) out.push(items.join("\n"));
}

/** Render an element's inline content: links, bold, italic, code. */
function inlineText(node: Node, baseUrl: string): string {
  let result = "";
  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      result += collapseWs(child.textContent ?? "", /* keepEdges */ true);
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const el = child as Element;
    const tag = el.tagName.toLowerCase();
    switch (tag) {
      case "a": {
        const text = inlineText(el, baseUrl).trim();
        const href = resolveHref(el.getAttribute("href"), baseUrl);
        if (text && href) result += `[${text}](${href})`;
        else result += text;
        break;
      }
      case "strong":
      case "b": {
        const text = inlineText(el, baseUrl).trim();
        if (text) result += `**${text}**`;
        break;
      }
      case "em":
      case "i": {
        const text = inlineText(el, baseUrl).trim();
        if (text) result += `*${text}*`;
        break;
      }
      case "code": {
        const text = collapseWs(el.textContent ?? "").trim();
        if (text) result += `\`${text}\``;
        break;
      }
      case "br":
        result += " ";
        break;
      case "img":
      case "picture":
      case "svg":
      case "script":
      case "style":
        break;
      default:
        result += inlineText(el, baseUrl);
    }
  });
  return collapseWs(result, true).trim();
}

function collapseWs(s: string, keepEdges = false): string {
  const collapsed = s.replace(/\s+/g, " ");
  return keepEdges ? collapsed : collapsed.trim();
}

function resolveHref(href: string | null, baseUrl: string): string | null {
  if (!href) return null;
  try {
    const abs = new URL(href, baseUrl);
    if (abs.protocol === "http:" || abs.protocol === "https:") return abs.toString();
    return null;
  } catch {
    return null;
  }
}

/**
 * markdown-lite → Notion block objects.
 * Parses exactly the dialect produced by lib/markdown.ts (and whatever the
 * user hand-edits/pastes in the popup textarea).
 *
 * Notion limits handled here:
 *  - each rich_text string ≤ 2000 chars (split)
 *  - callers must send ≤ 100 blocks per request (see chunkBlocks)
 */

// ---------- rich text ----------

interface Annotations {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

export interface RichText {
  type: "text";
  text: { content: string; link?: { url: string } };
  annotations?: Annotations;
}

const MAX_TEXT = 2000;

function rt(content: string, link?: string, ann?: Annotations): RichText[] {
  const parts: RichText[] = [];
  for (let i = 0; i < content.length; i += MAX_TEXT) {
    const item: RichText = { type: "text", text: { content: content.slice(i, i + MAX_TEXT) } };
    if (link) item.text.link = { url: link };
    if (ann && Object.keys(ann).length) item.annotations = ann;
    parts.push(item);
  }
  return parts;
}

/**
 * Inline parser: [text](url), **bold**, *italic*, `code`. Flat (no nesting) —
 * first match wins, scanning left to right.
 */
export function parseInline(text: string): RichText[] {
  const out: RichText[] = [];
  // Token regex alternatives ordered: link, code, bold, italic
  const re =
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(...rt(text.slice(last, m.index)));
    if (m[1] !== undefined && m[2] !== undefined) out.push(...rt(m[1], m[2]));
    else if (m[3] !== undefined) out.push(...rt(m[3], undefined, { code: true }));
    else if (m[4] !== undefined) out.push(...rt(m[4], undefined, { bold: true }));
    else if (m[5] !== undefined) out.push(...rt(m[5], undefined, { italic: true }));
    last = re.lastIndex;
  }
  if (last < text.length) out.push(...rt(text.slice(last)));
  return out;
}

// ---------- blocks ----------

export type NotionBlock = Record<string, unknown>;

function textBlock(type: string, richText: RichText[]): NotionBlock {
  return { object: "block", type, [type]: { rich_text: richText } };
}

export function markdownToBlocks(markdown: string): NotionBlock[] {
  const blocks: NotionBlock[] = [];
  const lines = markdown.split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // ``` code fence
    const fence = trimmed.match(/^```(\w*)\s*$/);
    if (fence) {
      const lang = fence[1] || "plain text";
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        body.push(lines[i] ?? "");
        i++;
      }
      i++; // closing fence (or EOF)
      blocks.push({
        object: "block",
        type: "code",
        code: { rich_text: rt(body.join("\n")), language: lang },
      });
      continue;
    }

    // headings
    const heading = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (heading && heading[1] && heading[2] !== undefined) {
      const type = `heading_${heading[1].length}`;
      blocks.push(textBlock(type, parseInline(heading[2])));
      i++;
      continue;
    }

    // divider
    if (/^(---+|\*\*\*+)$/.test(trimmed)) {
      blocks.push({ object: "block", type: "divider", divider: {} });
      i++;
      continue;
    }

    // quote: merge consecutive "> " lines into one block
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[i] ?? "").trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(textBlock("quote", parseInline(quoteLines.join("\n"))));
      continue;
    }

    // list items
    const bullet = trimmed.match(/^[-*+]\s+(.*)$/);
    if (bullet && bullet[1] !== undefined) {
      blocks.push(textBlock("bulleted_list_item", parseInline(bullet[1])));
      i++;
      continue;
    }
    const numbered = trimmed.match(/^\d+[.)]\s+(.*)$/);
    if (numbered && numbered[1] !== undefined) {
      blocks.push(textBlock("numbered_list_item", parseInline(numbered[1])));
      i++;
      continue;
    }

    // paragraph: consume consecutive non-blank, non-special lines
    const para: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = (lines[i] ?? "").trim();
      if (
        !next ||
        /^(#{1,3})\s/.test(next) ||
        next.startsWith(">") ||
        next.startsWith("```") ||
        /^[-*+]\s/.test(next) ||
        /^\d+[.)]\s/.test(next) ||
        /^(---+|\*\*\*+)$/.test(next)
      )
        break;
      para.push(next);
      i++;
    }
    blocks.push(textBlock("paragraph", parseInline(para.join(" "))));
  }

  return blocks;
}

/** Notion allows ≤100 children per create/append request. */
export function chunkBlocks(blocks: NotionBlock[], size = 100): NotionBlock[][] {
  const chunks: NotionBlock[][] = [];
  for (let i = 0; i < blocks.length; i += size) chunks.push(blocks.slice(i, i + size));
  return chunks;
}

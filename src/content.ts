/**
 * Injected on demand (scripting.executeScript) when the popup opens.
 * Registers a message listener and answers "extract-article" requests by
 * running Readability against a clone of the live DOM and returning
 * markdown-lite text. Injection is idempotent via a window flag.
 */
import { Readability } from "@mozilla/readability";
import { api } from "./lib/api";
import { htmlToMarkdown } from "./lib/markdown";
import type { ExtractResponse } from "./lib/types";

declare global {
  interface Window {
    __notionClipperLoaded?: boolean;
  }
}

function extract(): ExtractResponse {
  try {
    // Readability mutates its input — always work on a clone.
    const clone = document.cloneNode(true) as Document;
    const article = new Readability(clone).parse();
    if (!article || !article.content || !(article.textContent ?? "").trim()) {
      return { ok: false, error: "Readability found no article content on this page" };
    }
    const markdown = htmlToMarkdown(article.content, document.baseURI);
    if (!markdown) {
      return { ok: false, error: "Article content was empty after conversion" };
    }
    return {
      ok: true,
      article: {
        title: article.title || document.title,
        byline: article.byline ?? null,
        excerpt: article.excerpt ?? null,
        markdown,
      },
    };
  } catch (e) {
    return { ok: false, error: `Extraction failed: ${String(e)}` };
  }
}

if (!window.__notionClipperLoaded) {
  window.__notionClipperLoaded = true;
  api.runtime.onMessage.addListener(
    (msg: unknown, _sender, sendResponse: (r: ExtractResponse) => void) => {
      if ((msg as { type?: string })?.type === "extract-article") {
        sendResponse(extract());
      }
      return false; // synchronous response
    },
  );
}

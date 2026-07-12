/**
 * Thin typed REST client for the Notion API.
 * Internal integration token, Notion-Version pinned to 2022-06-28
 * (database_id parents — see handoff brief §2).
 */

const NOTION_BASE = "https://api.notion.com/v1";
const NOTION_VERSION = "2022-06-28";

export class NotionError extends Error {
  status: number;
  code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "NotionError";
    this.status = status;
    this.code = code;
  }
}

// ---------- API object shapes (only the fields we read) ----------

export interface RichTextItem {
  plain_text: string;
  [key: string]: unknown;
}

export interface DbPropertySchema {
  id: string;
  name: string;
  type: string;
  multi_select?: { options: { name: string }[] };
  select?: { options: { name: string }[] };
  status?: { options: { name: string }[] };
  relation?: { database_id: string };
}

export interface DatabaseObject {
  id: string;
  title: RichTextItem[];
  properties: Record<string, DbPropertySchema>;
}

export interface PagePropertyValue {
  id: string;
  type: string;
  title?: RichTextItem[];
  url?: string | null;
  multi_select?: { name: string }[];
  relation?: { id: string }[];
  select?: { name: string } | null;
  status?: { name: string } | null;
  checkbox?: boolean;
  files?: unknown[];
}

export interface PageObject {
  id: string;
  url: string;
  parent?: { type: string; database_id?: string };
  properties: Record<string, PagePropertyValue>;
}

export interface QueryResult {
  results: PageObject[];
  has_more: boolean;
  next_cursor: string | null;
}

export interface BlockChildrenResult {
  results: { id: string }[];
  has_more: boolean;
  next_cursor: string | null;
}

export interface FileUploadObject {
  id: string;
  status: string;
}

export class NotionClient {
  constructor(private token: string) {}

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    isForm = false,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      "Notion-Version": NOTION_VERSION,
    };
    let payload: BodyInit | undefined;
    if (body !== undefined) {
      if (isForm) {
        payload = body as FormData; // browser sets multipart boundary itself
      } else {
        headers["Content-Type"] = "application/json";
        payload = JSON.stringify(body);
      }
    }
    let res: Response;
    try {
      res = await fetch(`${NOTION_BASE}${path}`, { method, headers, body: payload });
    } catch (e) {
      throw new NotionError(0, `Network error talking to Notion: ${String(e)}`);
    }
    if (!res.ok) {
      let message = `Notion API error (HTTP ${res.status})`;
      let code: string | undefined;
      try {
        const err = (await res.json()) as { message?: string; code?: string };
        if (err.message) message = err.message;
        code = err.code;
      } catch {
        /* non-JSON error body */
      }
      throw new NotionError(res.status, message, code);
    }
    return (await res.json()) as T;
  }

  getDatabase(id: string): Promise<DatabaseObject> {
    return this.request("GET", `/databases/${id}`);
  }

  queryDatabase(id: string, body: Record<string, unknown>): Promise<QueryResult> {
    return this.request("POST", `/databases/${id}/query`, body);
  }

  /** Query with automatic pagination, up to `maxPages` API pages. */
  async queryAll(
    id: string,
    body: Record<string, unknown>,
    maxPages = 20,
  ): Promise<PageObject[]> {
    const all: PageObject[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < maxPages; i++) {
      const page: QueryResult = await this.queryDatabase(id, {
        ...body,
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      all.push(...page.results);
      if (!page.has_more || !page.next_cursor) break;
      cursor = page.next_cursor;
    }
    return all;
  }

  createPage(payload: Record<string, unknown>): Promise<PageObject> {
    return this.request("POST", "/pages", payload);
  }

  updatePage(id: string, payload: Record<string, unknown>): Promise<PageObject> {
    return this.request("PATCH", `/pages/${id}`, payload);
  }

  appendChildren(blockId: string, children: unknown[]): Promise<unknown> {
    return this.request("PATCH", `/blocks/${blockId}/children`, { children });
  }

  listChildren(blockId: string, cursor?: string): Promise<BlockChildrenResult> {
    const qs = cursor ? `?page_size=100&start_cursor=${encodeURIComponent(cursor)}` : "?page_size=100";
    return this.request("GET", `/blocks/${blockId}/children${qs}`);
  }

  deleteBlock(id: string): Promise<unknown> {
    return this.request("DELETE", `/blocks/${id}`);
  }

  search(body: Record<string, unknown>): Promise<QueryResult> {
    return this.request("POST", "/search", body);
  }

  // ---------- File uploads ----------

  createFileUpload(body: Record<string, unknown>): Promise<FileUploadObject> {
    return this.request("POST", "/file_uploads", body);
  }

  sendFileUploadPart(
    uploadId: string,
    blob: Blob,
    filename: string,
    partNumber?: number,
  ): Promise<FileUploadObject> {
    const form = new FormData();
    form.append("file", blob, filename);
    if (partNumber !== undefined) form.append("part_number", String(partNumber));
    return this.request("POST", `/file_uploads/${uploadId}/send`, form, true);
  }

  completeFileUpload(uploadId: string): Promise<FileUploadObject> {
    return this.request("POST", `/file_uploads/${uploadId}/complete`);
  }
}

/** Plain-text of a page's title property, regardless of its name. */
export function pageTitle(page: PageObject): string {
  for (const prop of Object.values(page.properties)) {
    if (prop.type === "title" && prop.title) {
      return prop.title.map((t) => t.plain_text).join("");
    }
  }
  return "(untitled)";
}

/** First url-typed property value on the page, if any. */
export function pageUrlProp(page: PageObject): string | null {
  for (const prop of Object.values(page.properties)) {
    if (prop.type === "url") return prop.url ?? null;
  }
  return null;
}

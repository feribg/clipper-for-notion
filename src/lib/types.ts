// ---------- Stored settings & cache ----------

export interface Settings {
  token: string;
  readingListDbId: string;
  /** Empty string when the user has no Projects database (base setup). */
  projectsDbId: string;
}

export interface ReadStateMapping {
  name: string;
  kind: "checkbox" | "status";
  /** Option names, only for kind === "status" */
  options?: string[];
}

export interface SelectMapping {
  name: string;
  options: string[];
}

/**
 * Property names detected from the live Reading List schema by *type*,
 * so template-seeded name drift can't break payloads (see plan/brief).
 */
export interface PropertyMapping {
  title: string;
  url?: string;
  meaning?: string;
  project?: string;
  files?: string;
  readState?: ReadStateMapping;
  /** Select property whose name contains "score" (e.g. template's "Score /5") */
  score?: SelectMapping;
  /** Select property named "Type" (Article / Book / Podcast / …) */
  docType?: SelectMapping;
}

export interface ProjectEntry {
  id: string;
  name: string;
}

export interface CacheData {
  mapping: PropertyMapping;
  meaningOptions: string[];
  projects: ProjectEntry[];
  /** Page ID of the "Unsorted" project (resolved by title), if found. */
  unsortedId?: string;
  refreshedAt: number;
}

export interface SaveState {
  status: "idle" | "saving" | "success" | "error";
  /** Title of the clip the state refers to. */
  title?: string;
  pageUrl?: string;
  error?: string;
  updatedAt: number;
}

// ---------- Extraction ----------

export interface ExtractedArticle {
  title: string;
  byline: string | null;
  excerpt: string | null;
  /** markdown-lite text, ready for the popup textarea */
  markdown: string;
}

export type ExtractResponse =
  | { ok: true; article: ExtractedArticle }
  | { ok: false; error: string };

// ---------- Duplicate check results ----------

export interface DuplicateHit {
  id: string;
  title: string;
  url: string | null;
  notionUrl: string;
}

/** Full current property values of an already-clipped page, for edit mode. */
export interface ExistingClip {
  id: string;
  notionUrl: string;
  title: string;
  url: string | null;
  meanings: string[];
  projectIds: string[];
  score?: string;
  docType?: string;
  readState?: string | boolean;
  hasFiles: boolean;
}

// ---------- Popup/options <-> background messages ----------

export interface SaveRequest {
  title: string;
  url: string;
  meanings: string[];
  projectIds: string[];
  /** Status option name or checkbox boolean; omitted = Notion default */
  readState?: string | boolean;
  /** Option name of the score select; omitted = left empty */
  score?: string;
  /** Option name of the type select; omitted = left empty */
  docType?: string;
  markdown: string;
  /** Set when a file was transferred via file-chunk messages first. */
  fileTransferId?: string;
  fileName?: string;
  fileType?: string;
}

export type BgRequest =
  | { type: "get-state" }
  | { type: "connect"; settings: Settings }
  | { type: "refresh-cache" }
  | { type: "check-exact"; url: string }
  | { type: "check-similar"; title: string; url: string }
  | { type: "file-chunk"; transferId: string; index: number; total: number; dataBase64: string }
  | { type: "save"; request: SaveRequest }
  | { type: "update"; pageId: string; request: SaveRequest; replaceBody: boolean }
  | { type: "archive-page"; pageId: string };

export interface GetStateResponse {
  configured: boolean;
  cache: CacheData | null;
  saveState: SaveState;
}

export type ConnectResponse =
  | { ok: true; cache: CacheData }
  | { ok: false; error: string };

export type ExactCheckResponse =
  | { ok: true; hit: ExistingClip | null }
  | { ok: false; error: string };

export type SimilarCheckResponse =
  | { ok: true; hits: DuplicateHit[] }
  | { ok: false; error: string };

export type SaveResponse =
  | { ok: true; pageUrl: string }
  | { ok: false; error: string };

export type ArchiveResponse = { ok: true } | { ok: false; error: string };

/**
 * Background service worker. Sole owner of the Notion token and all Notion
 * API calls: cache refresh (schema mapping, Meaning options, Projects list),
 * duplicate checks, file uploads, and the save flow. Saves run here so they
 * survive the Safari popover closing mid-save.
 */
import { api } from "./lib/api";
import { chunkBlocks, markdownToBlocks } from "./lib/blocks";
import { NotionClient, pageTitle, pageUrlProp, type PageObject } from "./lib/notion";
import { detectMapping, meaningOptions } from "./lib/schema";
import type {
  ArchiveResponse,
  BgRequest,
  CacheData,
  ConnectResponse,
  DuplicateHit,
  ExactCheckResponse,
  ExistingClip,
  GetStateResponse,
  SaveRequest,
  SaveResponse,
  SaveState,
  Settings,
  SimilarCheckResponse,
} from "./lib/types";
import { normalizeUrl, sameNotionId } from "./lib/util";

const REFRESH_ALARM = "notion-clipper-cache-refresh";
const SINGLE_PART_LIMIT = 20 * 1024 * 1024; // Notion single-request upload cap
const MULTI_PART_SIZE = 10 * 1024 * 1024;

// ---------- storage ----------

async function getSettings(): Promise<Settings | null> {
  const { settings } = await api.storage.local.get("settings");
  return (settings as Settings | undefined) ?? null;
}

async function getCache(): Promise<CacheData | null> {
  const { cache } = await api.storage.local.get("cache");
  return (cache as CacheData | undefined) ?? null;
}

async function getSaveState(): Promise<SaveState> {
  const { saveState } = await api.storage.local.get("saveState");
  return (saveState as SaveState | undefined) ?? { status: "idle", updatedAt: 0 };
}

async function setSaveState(state: SaveState): Promise<void> {
  await api.storage.local.set({ saveState: state });
}

async function requireClient(): Promise<{ client: NotionClient; settings: Settings; cache: CacheData }> {
  const settings = await getSettings();
  if (!settings) throw new Error("Extension not configured — open the options page");
  const cache = await getCache();
  if (!cache) throw new Error("No cached schema — open options and hit Refresh");
  return { client: new NotionClient(settings.token), settings, cache };
}

// ---------- cache refresh ----------

async function refreshCache(settings: Settings): Promise<CacheData> {
  const client = new NotionClient(settings.token);
  const db = await client.getDatabase(settings.readingListDbId);
  const mapping = detectMapping(db, settings.projectsDbId || null);
  const meanings = meaningOptions(db, mapping);

  // Projects database is optional — base Reading List setups don't have one.
  const projectPages = settings.projectsDbId
    ? await client.queryAll(settings.projectsDbId, {})
    : [];
  const projects = projectPages
    .map((p) => ({ id: p.id, name: pageTitle(p) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const unsorted = projects.find((p) => p.name.trim().toLowerCase() === "unsorted");

  const cache: CacheData = {
    mapping,
    meaningOptions: meanings,
    projects,
    refreshedAt: Date.now(),
  };
  if (unsorted) cache.unsortedId = unsorted.id;
  await api.storage.local.set({ cache });
  return cache;
}

// ---------- duplicate checks ----------

function toHit(page: PageObject): DuplicateHit {
  return { id: page.id, title: pageTitle(page), url: pageUrlProp(page), notionUrl: page.url };
}

/** Full current property values, so the popup can pre-fill edit mode. */
function parseExisting(page: PageObject, cache: CacheData): ExistingClip {
  const m = cache.mapping;
  const prop = (name?: string) => (name ? page.properties[name] : undefined);
  const clip: ExistingClip = {
    id: page.id,
    notionUrl: page.url,
    title: pageTitle(page),
    url: pageUrlProp(page),
    meanings: (prop(m.meaning)?.multi_select ?? []).map((o) => o.name),
    projectIds: (prop(m.project)?.relation ?? []).map((r) => r.id),
    hasFiles: (prop(m.files)?.files ?? []).length > 0,
  };
  const score = prop(m.score?.name)?.select?.name;
  if (score) clip.score = score;
  const docType = prop(m.docType?.name)?.select?.name;
  if (docType) clip.docType = docType;
  if (m.readState) {
    const p = prop(m.readState.name);
    const rs = m.readState.kind === "status" ? p?.status?.name : p?.checkbox;
    if (rs !== undefined && rs !== null) clip.readState = rs;
  }
  return clip;
}

async function checkExact(url: string): Promise<ExactCheckResponse> {
  const { client, settings, cache } = await requireClient();
  const urlProp = cache.mapping.url;
  if (!urlProp) return { ok: true, hit: null };
  const normalized = normalizeUrl(url);
  const filters = [{ property: urlProp, url: { equals: url } }];
  if (normalized !== url) filters.push({ property: urlProp, url: { equals: normalized } });
  const res = await client.queryDatabase(settings.readingListDbId, {
    filter: filters.length > 1 ? { or: filters } : filters[0],
    page_size: 1,
  });
  const first = res.results[0];
  return { ok: true, hit: first ? parseExisting(first, cache) : null };
}

async function checkSimilar(title: string, url: string): Promise<SimilarCheckResponse> {
  const { client, settings, cache } = await requireClient();

  // 1) Notion's native relevance search over titles, filtered to Reading List
  const searchPromise = client
    .search({ query: title, filter: { property: "object", value: "page" }, page_size: 25 })
    .then((r) =>
      r.results.filter((p) => sameNotionId(p.parent?.database_id, settings.readingListDbId)),
    )
    .catch(() => [] as PageObject[]);

  // 2) same-domain clips whose titles differ
  let domain = "";
  try {
    domain = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    /* leave empty */
  }
  const urlProp = cache.mapping.url;
  const domainPromise =
    domain && urlProp
      ? client
          .queryDatabase(settings.readingListDbId, {
            filter: { property: urlProp, url: { contains: domain } },
            page_size: 10,
          })
          .then((r) => r.results)
          .catch(() => [] as PageObject[])
      : Promise.resolve([] as PageObject[]);

  const [byTitle, byDomain] = await Promise.all([searchPromise, domainPromise]);

  const normalized = normalizeUrl(url);
  const seen = new Set<string>();
  const hits: DuplicateHit[] = [];
  for (const page of [...byTitle, ...byDomain]) {
    if (seen.has(page.id)) continue;
    seen.add(page.id);
    const hit = toHit(page);
    // exact matches are reported by the banner, not the similar list
    if (hit.url && (hit.url === url || normalizeUrl(hit.url) === normalized)) continue;
    hits.push(hit);
    if (hits.length >= 5) break;
  }
  return { ok: true, hits };
}

// ---------- file transfer (popup -> worker, base64 chunks) ----------

interface FileTransfer {
  total: number;
  chunks: (string | undefined)[];
}
const transfers = new Map<string, FileTransfer>();

function acceptFileChunk(transferId: string, index: number, total: number, dataBase64: string): void {
  let t = transfers.get(transferId);
  if (!t) {
    t = { total, chunks: new Array<string | undefined>(total) };
    transfers.set(transferId, t);
  }
  t.chunks[index] = dataBase64;
}

function assembleFile(transferId: string, type: string | undefined): Blob {
  const t = transfers.get(transferId);
  if (!t) throw new Error("File transfer not found — the background worker may have restarted; retry the save");
  const parts: Uint8Array[] = [];
  for (let i = 0; i < t.total; i++) {
    const b64 = t.chunks[i];
    if (b64 === undefined) throw new Error(`File transfer incomplete (missing chunk ${i + 1}/${t.total})`);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
    parts.push(bytes);
  }
  transfers.delete(transferId);
  return new Blob(parts as BlobPart[], type ? { type } : undefined);
}

// ---------- file upload (single + multi-part) ----------

async function uploadToNotion(client: NotionClient, blob: Blob, filename: string): Promise<string> {
  if (blob.size <= SINGLE_PART_LIMIT) {
    const upload = await client.createFileUpload({ filename });
    await client.sendFileUploadPart(upload.id, blob, filename);
    return upload.id;
  }
  const numberOfParts = Math.ceil(blob.size / MULTI_PART_SIZE);
  const upload = await client.createFileUpload({
    mode: "multi_part",
    number_of_parts: numberOfParts,
    filename,
  });
  for (let part = 1; part <= numberOfParts; part++) {
    const chunk = blob.slice((part - 1) * MULTI_PART_SIZE, part * MULTI_PART_SIZE);
    await client.sendFileUploadPart(upload.id, chunk, filename, part);
  }
  await client.completeFileUpload(upload.id);
  return upload.id;
}

// ---------- save flow ----------

function buildProperties(
  cache: CacheData,
  req: SaveRequest,
  fileUploadId: string | null,
): Record<string, unknown> {
  const m = cache.mapping;
  const props: Record<string, unknown> = {
    [m.title]: { title: [{ type: "text", text: { content: req.title.slice(0, 2000) } }] },
  };
  if (m.url) props[m.url] = { url: req.url };
  if (m.meaning && req.meanings.length) {
    props[m.meaning] = { multi_select: req.meanings.map((name) => ({ name })) };
  }
  if (m.project) {
    const ids = req.projectIds.length
      ? req.projectIds
      : cache.unsortedId
        ? [cache.unsortedId]
        : [];
    if (ids.length) props[m.project] = { relation: ids.map((id) => ({ id })) };
  }
  if (m.score && req.score) props[m.score.name] = { select: { name: req.score } };
  if (m.docType && req.docType) props[m.docType.name] = { select: { name: req.docType } };
  if (m.readState && req.readState !== undefined) {
    if (m.readState.kind === "status" && typeof req.readState === "string") {
      props[m.readState.name] = { status: { name: req.readState } };
    } else if (m.readState.kind === "checkbox") {
      props[m.readState.name] = { checkbox: Boolean(req.readState) };
    }
  }
  if (m.files && fileUploadId) {
    props[m.files] = {
      files: [
        {
          type: "file_upload",
          file_upload: { id: fileUploadId },
          name: req.fileName ?? "attachment",
        },
      ],
    };
  }
  return props;
}

async function doSave(req: SaveRequest): Promise<SaveResponse> {
  await setSaveState({ status: "saving", title: req.title, updatedAt: Date.now() });
  try {
    const { client, settings, cache } = await requireClient();

    let fileUploadId: string | null = null;
    if (req.fileTransferId) {
      const blob = assembleFile(req.fileTransferId, req.fileType);
      fileUploadId = await uploadToNotion(client, blob, req.fileName ?? "attachment");
    }

    const blocks = markdownToBlocks(req.markdown.trim());
    const chunks = chunkBlocks(blocks);
    const page = await client.createPage({
      parent: { database_id: settings.readingListDbId },
      properties: buildProperties(cache, req, fileUploadId),
      ...(chunks.length ? { children: chunks[0] } : {}),
    });
    for (const chunk of chunks.slice(1)) {
      await client.appendChildren(page.id, chunk);
    }

    await setSaveState({
      status: "success",
      title: req.title,
      pageUrl: page.url,
      updatedAt: Date.now(),
    });
    void setBadge("✓", "#2e7d32");
    return { ok: true, pageUrl: page.url };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await setSaveState({ status: "error", title: req.title, error, updatedAt: Date.now() });
    void setBadge("!", "#c62828");
    return { ok: false, error };
  }
}

/**
 * Update an existing clip's properties in place. With replaceBody, the page's
 * current blocks are deleted one by one (Notion has no replace-children call)
 * and the new content appended.
 */
async function doUpdate(pageId: string, req: SaveRequest, replaceBody: boolean): Promise<SaveResponse> {
  await setSaveState({ status: "saving", title: req.title, updatedAt: Date.now() });
  try {
    const { client, cache } = await requireClient();

    let fileUploadId: string | null = null;
    if (req.fileTransferId) {
      const blob = assembleFile(req.fileTransferId, req.fileType);
      fileUploadId = await uploadToNotion(client, blob, req.fileName ?? "attachment");
    }

    // buildProperties only touches the files property when a new upload
    // exists, so existing attachments survive property-only updates.
    const page = await client.updatePage(pageId, {
      properties: buildProperties(cache, req, fileUploadId),
    });

    if (replaceBody) {
      const blockIds: string[] = [];
      let cursor: string | undefined;
      do {
        const children = await client.listChildren(pageId, cursor);
        blockIds.push(...children.results.map((b) => b.id));
        cursor = children.has_more && children.next_cursor ? children.next_cursor : undefined;
      } while (cursor);
      for (const id of blockIds) await client.deleteBlock(id);
      const blocks = markdownToBlocks(req.markdown.trim());
      for (const chunk of chunkBlocks(blocks)) await client.appendChildren(pageId, chunk);
    }

    await setSaveState({
      status: "success",
      title: req.title,
      pageUrl: page.url,
      updatedAt: Date.now(),
    });
    void setBadge("✓", "#2e7d32");
    return { ok: true, pageUrl: page.url };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await setSaveState({ status: "error", title: req.title, error, updatedAt: Date.now() });
    void setBadge("!", "#c62828");
    return { ok: false, error };
  }
}

async function setBadge(text: string, color: string): Promise<void> {
  try {
    await api.action.setBadgeBackgroundColor({ color });
    await api.action.setBadgeText({ text });
  } catch {
    /* badge is best-effort */
  }
}

// ---------- message router ----------

async function handle(msg: BgRequest): Promise<unknown> {
  switch (msg.type) {
    case "get-state": {
      const settings = await getSettings();
      const cache = await getCache();
      const saveState = await getSaveState();
      void setBadge("", "#2e7d32"); // popup opened — clear any result badge
      const res: GetStateResponse = { configured: Boolean(settings), cache, saveState };
      return res;
    }
    case "connect": {
      try {
        const cache = await refreshCache(msg.settings);
        await api.storage.local.set({ settings: msg.settings });
        const res: ConnectResponse = { ok: true, cache };
        return res;
      } catch (e) {
        const res: ConnectResponse = {
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        };
        return res;
      }
    }
    case "refresh-cache": {
      const settings = await getSettings();
      if (!settings) return { ok: false, error: "Not configured" } satisfies ConnectResponse;
      try {
        const cache = await refreshCache(settings);
        return { ok: true, cache } satisfies ConnectResponse;
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        } satisfies ConnectResponse;
      }
    }
    case "check-exact":
      try {
        return await checkExact(msg.url);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    case "check-similar":
      try {
        return await checkSimilar(msg.title, msg.url);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    case "file-chunk":
      acceptFileChunk(msg.transferId, msg.index, msg.total, msg.dataBase64);
      return { ok: true };
    case "save":
      return await doSave(msg.request);
    case "update":
      return await doUpdate(msg.pageId, msg.request, msg.replaceBody);
    case "archive-page":
      try {
        const { client } = await requireClient();
        await client.updatePage(msg.pageId, { archived: true });
        return { ok: true } satisfies ArchiveResponse;
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        } satisfies ArchiveResponse;
      }
  }
}

api.runtime.onMessage.addListener(
  (msg: BgRequest, _sender, sendResponse: (response: unknown) => void) => {
    // Content-script extraction replies use tabs.sendMessage and never land here.
    if (!msg || typeof msg !== "object" || !("type" in msg)) return false;
    handle(msg)
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    return true; // async sendResponse
  },
);

// ---------- scheduled cache refresh ----------

function ensureAlarm(): void {
  void api.alarms.create(REFRESH_ALARM, { periodInMinutes: 24 * 60, delayInMinutes: 24 * 60 });
}
api.runtime.onInstalled.addListener(ensureAlarm);
api.runtime.onStartup.addListener(ensureAlarm);

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== REFRESH_ALARM) return;
  void getSettings().then((settings) => {
    if (settings) return refreshCache(settings).catch(() => undefined);
  });
});

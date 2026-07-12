import { api } from "../lib/api";
import type {
  ArchiveResponse,
  BgRequest,
  CacheData,
  ExactCheckResponse,
  ExistingClip,
  ExtractResponse,
  GetStateResponse,
  SaveRequest,
  SaveResponse,
  SimilarCheckResponse,
} from "../lib/types";

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const els = {
  loading: $("loading"),
  setup: $("setup"),
  form: $("form"),
  dupeExact: $("dupe-exact"),
  title: $<HTMLInputElement>("title"),
  meaningField: $("meaning-field"),
  meaningChips: $("meaning-chips"),
  projectField: $("project-field"),
  urlField: $("url-field"),
  projectFilter: $<HTMLInputElement>("project-filter"),
  projectChips: $("project-chips"),
  contentStatus: $("content-status"),
  content: $<HTMLTextAreaElement>("content"),
  dropzone: $("dropzone"),
  dropzoneLabel: $("dropzone-label"),
  fileInfo: $("file-info"),
  fileName: $("file-name"),
  fileRemove: $<HTMLButtonElement>("file-remove"),
  fileInput: $<HTMLInputElement>("file-input"),
  url: $<HTMLInputElement>("url"),
  doctypeRow: $("doctype-row"),
  doctypeSelect: $<HTMLSelectElement>("doctype-select"),
  scoreRow: $("score-row"),
  scoreSelect: $<HTMLSelectElement>("score-select"),
  readstateStatusRow: $("readstate-status-row"),
  readstateSelect: $<HTMLSelectElement>("readstate-select"),
  readstateCheckboxRow: $("readstate-checkbox-row"),
  readstateCheckbox: $<HTMLInputElement>("readstate-checkbox"),
  readstateCheckboxLabel: $("readstate-checkbox-label"),
  dupeSimilar: $("dupe-similar"),
  similarList: $("similar-list"),
  editActions: $("edit-actions"),
  replaceBody: $<HTMLInputElement>("replace-body"),
  saveAsNew: $<HTMLButtonElement>("save-as-new"),
  trashExisting: $<HTMLButtonElement>("trash-existing"),
  save: $<HTMLButtonElement>("save"),
  status: $("status"),
};

const selectedMeanings = new Set<string>();
const selectedProjects = new Set<string>();
let attachedFile: File | null = null;
let cache: CacheData | null = null;
let tabId: number | null = null;
/** When set, the popup is editing this already-clipped page instead of creating. */
let existing: ExistingClip | null = null;

function sendBg<T>(msg: BgRequest): Promise<T> {
  return api.runtime.sendMessage(msg) as Promise<T>;
}

function show(panel: HTMLElement): void {
  for (const p of [els.loading, els.setup, els.form]) p.hidden = p !== panel;
}

function setStatus(text: string, kind: "" | "error" | "success" = ""): void {
  els.status.hidden = !text;
  els.status.textContent = text;
  els.status.className = `status ${kind}`;
}

/** Drop trailing " | Site Name" style suffixes for the similarity search. */
function cleanTitle(title: string): string {
  const first = title.split(/\s+[|·]\s+|\s+[–—]\s+/)[0] ?? title;
  return first.length >= 12 ? first : title;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ---------- chips ----------

function renderChips(
  container: HTMLElement,
  items: { key: string; label: string }[],
  selected: Set<string>,
): void {
  container.textContent = "";
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip" + (selected.has(item.key) ? " selected" : "");
    btn.textContent = item.label;
    btn.addEventListener("click", () => {
      if (selected.has(item.key)) selected.delete(item.key);
      else selected.add(item.key);
      btn.classList.toggle("selected");
    });
    container.appendChild(btn);
  }
}

function renderMeaningChips(): void {
  if (!cache) return;
  renderChips(
    els.meaningChips,
    cache.meaningOptions.map((m) => ({ key: m, label: m })),
    selectedMeanings,
  );
}

function renderProjectChips(filter = ""): void {
  if (!cache) return;
  const q = filter.trim().toLowerCase();
  const items = cache.projects
    .filter((p) => p.name.trim().toLowerCase() !== "unsorted")
    .filter((p) => !q || p.name.toLowerCase().includes(q))
    .map((p) => ({ key: p.id, label: p.name }));
  renderChips(els.projectChips, items, selectedProjects);
}

// ---------- extraction ----------

/**
 * Ask the tab's content script to extract. When no content script is
 * listening, Chrome rejects — but Safari resolves with `undefined` — so both
 * are normalized to undefined ("not injected yet").
 */
async function askExtract(id: number): Promise<ExtractResponse | undefined> {
  try {
    return (await api.tabs.sendMessage(id, { type: "extract-article" })) as
      | ExtractResponse
      | undefined;
  } catch {
    return undefined;
  }
}

async function extractFromTab(id: number): Promise<ExtractResponse> {
  let res = await askExtract(id);
  if (!res) {
    try {
      await api.scripting.executeScript({ target: { tabId: id }, files: ["content.js"] });
    } catch (e) {
      return { ok: false, error: `Cannot run on this page: ${e instanceof Error ? e.message : e}` };
    }
    res = await askExtract(id);
  }
  return res ?? { ok: false, error: "Page did not answer the extraction request" };
}

async function runExtraction(): Promise<void> {
  if (tabId === null) return;
  els.contentStatus.textContent = "extracting…";
  let res: ExtractResponse;
  try {
    res = await Promise.race([
      extractFromTab(tabId),
      new Promise<ExtractResponse>((resolve) =>
        setTimeout(() => resolve({ ok: false, error: "Extraction timed out" }), 10000),
      ),
    ]);
  } catch (e) {
    res = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (res.ok) {
    els.content.value = res.article.markdown;
    // In edit mode the title belongs to the existing Notion entry.
    if (!existing && res.article.title && res.article.title.trim())
      els.title.value = res.article.title.trim();
    const words = res.article.markdown.split(/\s+/).length;
    els.contentStatus.textContent = `extracted ✓ ~${words.toLocaleString()} words`;
  } else {
    els.contentStatus.textContent = `extraction failed — ${res.error}`;
    els.contentStatus.title = res.error;
    els.content.placeholder =
      "Extraction failed — paste content here, or leave empty to save a link-only clip.";
  }
}

// ---------- duplicate checks ----------

// ---------- edit mode (page already clipped) ----------

function enterEditMode(hit: ExistingClip): void {
  existing = hit;

  els.dupeExact.hidden = false;
  els.dupeExact.textContent = "Already clipped — editing the existing entry: ";
  const a = document.createElement("a");
  a.href = hit.notionUrl;
  a.target = "_blank";
  a.rel = "noopener";
  a.textContent = `${hit.title} ↗`;
  els.dupeExact.appendChild(a);

  // Pre-fill the form from the existing page (the form becomes the truth).
  els.title.value = hit.title;
  if (hit.url) els.url.value = hit.url;
  selectedMeanings.clear();
  for (const m of hit.meanings) selectedMeanings.add(m);
  renderMeaningChips();
  selectedProjects.clear();
  for (const id of hit.projectIds) selectedProjects.add(id);
  renderProjectChips(els.projectFilter.value);
  els.doctypeSelect.value = hit.docType ?? "";
  els.scoreSelect.value = hit.score ?? "";
  const rs = cache?.mapping.readState;
  if (rs) {
    if (rs.kind === "status") {
      els.readstateSelect.value = typeof hit.readState === "string" ? hit.readState : "";
    } else {
      els.readstateCheckbox.checked = hit.readState === true;
    }
  }

  els.save.textContent = "Update in Notion";
  els.editActions.hidden = false;
  els.replaceBody.checked = false;
}

function exitEditMode(): void {
  existing = null;
  els.save.textContent = "Save to Notion";
  els.editActions.hidden = true;
}

function wireEditActions(): void {
  els.saveAsNew.addEventListener("click", () => void onSave(true));
  els.trashExisting.addEventListener("click", () => {
    if (!existing) return;
    els.trashExisting.disabled = true;
    els.trashExisting.textContent = "Deleting…";
    void sendBg<ArchiveResponse>({ type: "archive-page", pageId: existing.id }).then((res) => {
      els.trashExisting.disabled = false;
      els.trashExisting.textContent = "Move to Trash";
      if (res.ok) {
        els.dupeExact.textContent = "Existing clip moved to Notion trash ✓ — saving now creates a new clip.";
        exitEditMode();
      } else {
        setStatus(`Delete failed: ${res.error}`, "error");
      }
    });
  });
}

async function runDupeChecks(url: string, title: string): Promise<void> {
  void sendBg<ExactCheckResponse>({ type: "check-exact", url }).then((res) => {
    if (!res.ok || !res.hit) return;
    enterEditMode(res.hit);
  });
  void sendBg<SimilarCheckResponse>({ type: "check-similar", title: cleanTitle(title), url }).then(
    (res) => {
      if (!res.ok || res.hits.length === 0) return;
      els.dupeSimilar.hidden = false;
      els.similarList.textContent = "";
      for (const hit of res.hits) {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = hit.notionUrl;
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = hit.title;
        a.title = hit.url ?? "";
        li.appendChild(a);
        els.similarList.appendChild(li);
      }
    },
  );
}

// ---------- file attach ----------

function setFile(file: File | null): void {
  attachedFile = file;
  els.dropzone.classList.toggle("has-file", Boolean(file));
  els.dropzoneLabel.hidden = Boolean(file);
  els.fileInfo.hidden = !file;
  if (file) {
    const mb = file.size / (1024 * 1024);
    els.fileName.textContent = `${file.name} (${mb >= 1 ? mb.toFixed(1) + " MB" : Math.ceil(file.size / 1024) + " KB"})`;
  }
}

function wireDropzone(): void {
  els.dropzone.addEventListener("click", (e) => {
    if (e.target === els.fileRemove) return;
    els.fileInput.click();
  });
  els.fileInput.addEventListener("change", () => {
    setFile(els.fileInput.files?.[0] ?? null);
  });
  els.fileRemove.addEventListener("click", (e) => {
    e.stopPropagation();
    els.fileInput.value = "";
    setFile(null);
  });
  els.dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    els.dropzone.classList.add("dragover");
  });
  els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("dragover"));
  els.dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    els.dropzone.classList.remove("dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) setFile(file);
  });
}

// ---------- file transfer to background (base64 chunks) ----------

const TRANSFER_CHUNK = 4 * 1024 * 1024; // 4 MB binary per message

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

async function transferFile(file: File): Promise<string> {
  const transferId = crypto.randomUUID();
  const buf = new Uint8Array(await file.arrayBuffer());
  const total = Math.max(1, Math.ceil(buf.length / TRANSFER_CHUNK));
  for (let i = 0; i < total; i++) {
    const chunk = buf.subarray(i * TRANSFER_CHUNK, (i + 1) * TRANSFER_CHUNK);
    await sendBg({
      type: "file-chunk",
      transferId,
      index: i,
      total,
      dataBase64: toBase64(chunk),
    });
    setStatus(`Uploading file… ${Math.round(((i + 1) / total) * 50)}%`);
  }
  return transferId;
}

// ---------- select fields under "More" (Type / Score / read state) ----------

/** Fill a select with an empty option + the mapping's options; returns whether shown. */
function wireSelect(
  row: HTMLElement,
  select: HTMLSelectElement,
  mapping: { name: string; options: string[] } | undefined,
  emptyLabel: string,
  defaultValue?: string,
): void {
  if (!mapping || mapping.options.length === 0) return;
  row.hidden = false;
  const empty = document.createElement("option");
  empty.value = "";
  empty.textContent = emptyLabel;
  select.appendChild(empty);
  for (const name of mapping.options) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    select.appendChild(opt);
  }
  if (defaultValue && mapping.options.includes(defaultValue)) select.value = defaultValue;
}

function wireReadState(): void {
  const rs = cache?.mapping.readState;
  if (!rs) return;
  if (rs.kind === "status") {
    els.readstateStatusRow.hidden = false;
    const def = document.createElement("option");
    def.value = "";
    def.textContent = "(default)";
    els.readstateSelect.appendChild(def);
    for (const name of rs.options ?? []) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      els.readstateSelect.appendChild(opt);
    }
  } else {
    els.readstateCheckboxRow.hidden = false;
    els.readstateCheckboxLabel.textContent = rs.name;
  }
}

function readStateValue(editMode: boolean): string | boolean | undefined {
  const rs = cache?.mapping.readState;
  if (!rs) return undefined;
  if (rs.kind === "status") return els.readstateSelect.value || undefined;
  // Checkbox: when editing, unchecked is an intentional value (clear it);
  // when creating, unchecked just means "leave the Notion default".
  if (editMode) return els.readstateCheckbox.checked;
  return els.readstateCheckbox.checked ? true : undefined;
}

// ---------- save ----------

async function onSave(asNew = false): Promise<void> {
  if (!cache) return;
  const updating = Boolean(existing) && !asNew;
  const title = els.title.value.trim() || "(untitled clip)";
  els.save.disabled = true;
  els.saveAsNew.disabled = true;
  setStatus(updating ? "Updating…" : "Saving…");
  try {
    const request: SaveRequest = {
      title,
      url: els.url.value.trim(),
      meanings: [...selectedMeanings],
      projectIds: [...selectedProjects],
      markdown: els.content.value,
    };
    const rsv = readStateValue(updating);
    if (rsv !== undefined) request.readState = rsv;
    if (els.scoreSelect.value) request.score = els.scoreSelect.value;
    if (els.doctypeSelect.value) request.docType = els.doctypeSelect.value;
    if (attachedFile) {
      request.fileTransferId = await transferFile(attachedFile);
      request.fileName = attachedFile.name;
      if (attachedFile.type) request.fileType = attachedFile.type;
    }
    setStatus(updating ? "Updating…" : "Saving…");
    const res =
      updating && existing
        ? await sendBg<SaveResponse>({
            type: "update",
            pageId: existing.id,
            request,
            replaceBody: els.replaceBody.checked,
          })
        : await sendBg<SaveResponse>({ type: "save", request });
    if (res.ok) {
      setStatus("", "success");
      els.status.hidden = false;
      els.status.innerHTML = `${updating ? "Updated" : "Saved"} ✓ <a href="${escapeHtml(res.pageUrl)}" target="_blank" rel="noopener">Open in Notion</a>`;
      setTimeout(() => window.close(), 1600);
    } else {
      setStatus(res.error, "error");
      els.save.disabled = false;
      els.saveAsNew.disabled = false;
    }
  } catch (e) {
    setStatus(e instanceof Error ? e.message : String(e), "error");
    els.save.disabled = false;
    els.saveAsNew.disabled = false;
  }
}

// ---------- save-in-progress polling (popover reopened mid-save) ----------

async function watchOngoingSave(): Promise<void> {
  els.save.disabled = true;
  setStatus("A save is still in progress…");
  const poll = setInterval(() => {
    void sendBg<GetStateResponse>({ type: "get-state" }).then((state) => {
      if (state.saveState.status === "saving") return;
      clearInterval(poll);
      els.save.disabled = false;
      if (state.saveState.status === "success" && state.saveState.pageUrl) {
        els.status.hidden = false;
        els.status.className = "status success";
        els.status.innerHTML = `Saved "${escapeHtml(state.saveState.title ?? "")}" ✓ <a href="${escapeHtml(state.saveState.pageUrl)}" target="_blank" rel="noopener">Open in Notion</a>`;
      } else if (state.saveState.status === "error") {
        setStatus(`Previous save failed: ${state.saveState.error ?? "unknown error"}`, "error");
      }
    });
  }, 800);
}

// ---------- init ----------

async function init(): Promise<void> {
  const state = await sendBg<GetStateResponse>({ type: "get-state" });
  if (!state.configured || !state.cache) {
    show(els.setup);
    $("open-options").addEventListener("click", () => void api.runtime.openOptionsPage());
    return;
  }
  cache = state.cache;

  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id ?? null;
  els.title.value = tab?.title ?? "";
  els.url.value = tab?.url ?? "";

  // Graceful degradation: any property missing from the live schema hides
  // its UI, so the popup works against a bare Reading List (title-only).
  const m = cache.mapping;
  if (!m.meaning || cache.meaningOptions.length === 0) {
    els.meaningField.hidden = true;
  } else {
    renderMeaningChips();
  }
  if (!m.project) {
    els.projectField.hidden = true;
  } else {
    if (cache.projects.length > 12) {
      els.projectFilter.hidden = false;
      els.projectFilter.addEventListener("input", () =>
        renderProjectChips(els.projectFilter.value),
      );
    }
    renderProjectChips();
  }
  if (!m.files) els.dropzone.hidden = true;
  if (!m.url) els.urlField.hidden = true;
  wireSelect(els.doctypeRow, els.doctypeSelect, cache.mapping.docType, "(none)", "Article");
  wireSelect(els.scoreRow, els.scoreSelect, cache.mapping.score, "(none)");
  wireReadState();
  wireDropzone();
  wireEditActions();
  els.save.addEventListener("click", () => void onSave());

  show(els.form);

  if (state.saveState.status === "saving") void watchOngoingSave();

  if (tab?.url && /^https?:/i.test(tab.url)) {
    void runExtraction();
    void runDupeChecks(tab.url, tab.title ?? "");
  } else {
    els.contentStatus.textContent = "not a web page";
    els.content.placeholder = "Paste content here, or leave empty to save a link-only clip.";
  }
}

void init().catch((e) => {
  show(els.form);
  setStatus(e instanceof Error ? e.message : String(e), "error");
});

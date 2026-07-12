import { api } from "../lib/api";
import type { BgRequest, CacheData, ConnectResponse, GetStateResponse, Settings } from "../lib/types";
import { normalizeNotionId } from "../lib/util";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const tokenEl = $<HTMLInputElement>("token");
const readingListEl = $<HTMLInputElement>("reading-list-id");
const projectsEl = $<HTMLInputElement>("projects-id");
const connectBtn = $<HTMLButtonElement>("connect");
const refreshBtn = $<HTMLButtonElement>("refresh");
const statusEl = $("status");
const summaryEl = $("summary");
const mappingTable = $<HTMLTableElement>("mapping-table");
const cacheInfo = $("cache-info");

function sendBg<T>(msg: BgRequest): Promise<T> {
  return api.runtime.sendMessage(msg) as Promise<T>;
}

function setStatus(text: string, kind: "" | "error" | "success" = ""): void {
  statusEl.hidden = !text;
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`;
}

function row(label: string, value: string): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<tr><td>${esc(label)}</td><td>${esc(value)}</td></tr>`;
}

function renderSummary(cache: CacheData): void {
  const m = cache.mapping;
  const rows = [
    row("Title property", m.title),
    row("URL property", m.url ?? "— not found —"),
    row("Meaning property", m.meaning ? `${m.meaning} (${cache.meaningOptions.join(", ")})` : "— not found —"),
    row("Project relation", m.project ?? (cache.projects.length ? "— not found —" : "— no Projects DB configured —")),
    row("Files property", m.files ?? "— not found —"),
    row("Type property", m.docType ? `${m.docType.name} (${m.docType.options.join(", ")})` : "— not found —"),
    row("Score property", m.score ? `${m.score.name} (${m.score.options.join(", ")})` : "— not found —"),
    row(
      "Read state",
      m.readState
        ? `${m.readState.name} (${m.readState.kind}${m.readState.options ? ": " + m.readState.options.join(", ") : ""})`
        : "— not found —",
    ),
    ...(cache.projects.length || m.project
      ? [
          row("Projects cached", String(cache.projects.length)),
          row("Unsorted fallback", cache.unsortedId ? "found ✓" : '— no project named "Unsorted" —'),
        ]
      : []),
  ];
  mappingTable.innerHTML = rows.join("");
  cacheInfo.textContent = `Cache refreshed ${new Date(cache.refreshedAt).toLocaleString()}. Refreshes automatically once a day.`;
  summaryEl.hidden = false;
  refreshBtn.hidden = false;
}

async function connect(): Promise<void> {
  const token = tokenEl.value.trim();
  const readingListDbId = normalizeNotionId(readingListEl.value);
  const projectsRaw = projectsEl.value.trim();
  const projectsDbId = projectsRaw ? normalizeNotionId(projectsRaw) : "";
  if (!token) return setStatus("Token is required.", "error");
  if (!readingListDbId) return setStatus("Reading List database ID/URL is invalid.", "error");
  if (projectsDbId === null)
    return setStatus("Projects database ID/URL is invalid (leave it empty if you have no Projects database).", "error");

  const settings: Settings = { token, readingListDbId, projectsDbId };
  connectBtn.disabled = true;
  setStatus("Connecting to Notion…");
  const res = await sendBg<ConnectResponse>({ type: "connect", settings });
  connectBtn.disabled = false;
  if (res.ok) {
    setStatus("Connected — settings saved.", "success");
    renderSummary(res.cache);
  } else {
    setStatus(
      `${res.error}\n\nCheck that the token is correct and that BOTH databases are shared with the integration (⋯ → Connections).`,
      "error",
    );
  }
}

async function refresh(): Promise<void> {
  refreshBtn.disabled = true;
  setStatus("Refreshing cache…");
  const res = await sendBg<ConnectResponse>({ type: "refresh-cache" });
  refreshBtn.disabled = false;
  if (res.ok) {
    setStatus("Cache refreshed.", "success");
    renderSummary(res.cache);
  } else {
    setStatus(res.error, "error");
  }
}

async function init(): Promise<void> {
  connectBtn.addEventListener("click", () => void connect());
  refreshBtn.addEventListener("click", () => void refresh());

  const { settings } = (await api.storage.local.get("settings")) as { settings?: Settings };
  if (settings) {
    tokenEl.value = settings.token;
    readingListEl.value = settings.readingListDbId;
    projectsEl.value = settings.projectsDbId;
  }
  const state = await sendBg<GetStateResponse>({ type: "get-state" });
  if (state.cache) renderSummary(state.cache);
}

void init();

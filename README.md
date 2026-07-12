# Notion Clipper (Safari Web Extension)

Clips the current page into a Notion **Reading List** database: pre-filled
title/URL, tag/project pickers (cached, no API round-trip at clip time),
Readability-extracted article body as real Notion blocks, optional drag-drop
file attachment, and duplicate detection — re-clipping an already-saved URL
switches the popup into edit mode that updates the existing entry in place.

Safari is the primary target; the extension also loads unpacked in Chrome for
quick dev iteration.

## Quick start

```sh
./setup.sh                    # deps + bundle + Xcode build + launch host app
./setup.sh --team ABCDE12345  # same, but signed (permanent install, see below)
```

Then follow the printed Safari steps, and do the Notion-side setup below.

## Notion setup

### 1. The Reading List database

**Only a title property is strictly required.** Every other property is
detected from your database's live schema *by type* (with name hints), and any
property that doesn't exist simply hides its control in the popup — the
extension works fine against Notion's stock Reading List template, or even a
bare one-column database. The full setup it can drive:

| Property (name flexible) | Type           | Popup feature it powers                             |
|--------------------------|----------------|-----------------------------------------------------|
| `Name`                   | title          | Title field *(required — every database has one)*   |
| `URL`                    | url            | URL field, exact-duplicate detection, edit mode     |
| `Meaning`                | multi-select   | Meaning chips (options come from your select values)|
| `Project`                | relation → Projects DB | Project chips *(needs the optional Projects DB)* |
| `Type`                   | select named "Type" | Type dropdown under More (defaults to `Article`)|
| `Score /5` (any name containing "score") | select | Score dropdown under More (empty by default) |
| `Status` / read checkbox | status or checkbox | Read-state control under More                  |
| `Files & media`          | files          | Drag-drop file attachment zone                      |

To recreate the full setup from scratch: start from Notion's **Reading List**
template (or an empty database), then add whichever properties above you want.
Select/multi-select option values (Meaning taxonomy, Type taxonomy, star
scores) are read from your schema — define whatever values you like; the
extension never hardcodes them.

### 2. Projects database (optional)

A separate database whose rows are your projects, related to the Reading List
via a relation property. If you use it:
- add a **relation** property on Reading List pointing at it (two-way not
  required by the extension, but useful for rollups);
- optionally create a project named **"Unsorted"** — clips saved with no
  project selected fall back to it automatically (matched by title).

No Projects database? Leave its field empty in the extension settings; the
Projects picker disappears.

### 3. Integration + connection

1. Create an **internal** integration at
   [notion.so/my-integrations](https://www.notion.so/my-integrations) and copy
   the token (`ntn_…` / `secret_…`). Internal, not public/OAuth.
2. Share the database(s) with it: open *Reading List* (and *Projects*, if
   used) in Notion → `⋯` menu → *Connections* → add your integration. The
   token is never entered anywhere in Notion — the connection is picked by
   integration name.
3. In the extension's **Settings** page: paste the token and the database
   ID(s) — pasting the full database URL works, the ID is extracted — and hit
   **Connect & Save**. The page shows the detected property mapping so you can
   see exactly which of the table above was found.

The property mapping, tag options, and project list are cached and refresh
daily; after changing schema or adding projects in Notion, hit **Refresh cache
now** in Settings.

## Building & installing

Prereqs: Node 18+, Xcode (from the App Store; run `xcodebuild -runFirstLaunch`
once after installing).

```sh
npm install
npm run build        # bundle to dist/
npm run typecheck
npm run safari       # build + compile the Xcode wrapper + launch the host app
```

The Xcode project in `safari/` **references** `../dist` rather than copying
it, so rebuilding `dist/` is enough — the converter never needs to run again.
(Regenerating from scratch — only if `safari/` is gone: `xcrun
safari-web-extension-converter dist --project-location safari --app-name
"Notion Clipper" --bundle-identifier com.feras.notion-clipper --macos-only
--no-open --no-prompt`, then fix the **app** target's bundle ID to
`com.feras.notion-clipper` in the pbxproj — the converter generates a
mismatched one and the build fails validation. `setup.sh` automates all of
this.)

### Option A — quick local run (unsigned)

1. `npm run safari` (or `./setup.sh`) — launches the host app, registering the
   extension.
2. Safari → Settings → Advanced → *Show features for web developers*.
3. Develop menu → **Developer Settings → Allow unsigned extensions** (asks for
   your password; **resets every time Safari fully quits** — re-enable after a
   restart).
4. Safari → Settings → Extensions → enable *Notion Clipper*. Using Safari
   **profiles**? Extensions are enabled per profile: Settings → Profiles →
   your profile → Extensions.
5. Grant permissions: `api.notion.com` must be **Allow** (background API
   calls have no page to prompt from), plus the sites you clip.

Alternative during development: Develop → Developer Settings → **Add
Temporary Extension…** → select the `dist/` folder. Reload button sits right
next to it; goes away when Safari quits.

### Option B — permanent install (signed, survives Safari restarts)

A properly signed build doesn't need the "Allow unsigned extensions" toggle at
all, so nothing resets when Safari quits. A **free** Apple ID works — no paid
developer account needed.

1. Generate/open the Xcode project:
   `xcrun safari-web-extension-converter dist --project-location safari
   --app-name "Notion Clipper" --macos-only` (skip if `safari/` already
   exists — just `open "safari/Notion Clipper/Notion Clipper.xcodeproj"`).
2. **Sign the app locally**: in Xcode, add your Apple ID under Settings →
   Accounts if you haven't. Then for **both** targets (*Notion Clipper* and
   *Notion Clipper Extension*): Signing & Capabilities → check *Automatically
   manage signing* → pick your Team (the "(Personal Team)" entry is fine).
   Keep the app and extension bundle IDs prefixed alike, e.g.
   `com.yourname.notion-clipper` / `com.yourname.notion-clipper.Extension`.
3. **Build and run the host application**: Product → Run (⌘R). The app window
   opens and the extension registers with Safari. To keep it around
   permanently, Product → *Build For* → *Running*, then drag the built app
   from `Products` into `/Applications` and launch it once from there.
4. **Enable the extension in Safari Settings**: Settings → Extensions →
   *Notion Clipper* → enable, grant `api.notion.com` (Allow) + site access.

CLI equivalent of steps 2–3 (find your 10-char team ID in Xcode → Settings →
Accounts, or on developer.apple.com):

```sh
./setup.sh --team ABCDE12345
```

Don't delete the built app — the extension lives inside it; Safari drops the
extension if the app disappears.

### Chrome (optional dev convenience)

`chrome://extensions` → Developer mode → *Load unpacked* → select `dist/`.

## Behavior details

- **Missing properties degrade gracefully**: the popup only renders controls
  for properties that exist in your Reading List schema (see the table above).
  No Meaning multi-select → no chips; no files property → no drop zone; no
  Projects database configured → no project picker and no Unsorted fallback;
  no URL property → no URL field and no exact-duplicate detection (title-based
  "similar clips" still works). The Settings page's detected-mapping table
  shows "— not found —" for anything it couldn't detect.

- **Extraction** runs Mozilla Readability against a clone of the page DOM and
  converts to a markdown-lite dialect shown in an editable textarea. If
  extraction fails (PDFs, video pages, app pages), paste content manually or
  leave empty to save a link-only clip. Text-only by design: images are
  dropped, inline links/bold/italic/code survive.
- **Saving** happens in the background worker, so closing the popover mid-save
  is safe — a ✓/! badge appears on the toolbar icon and reopening the popup
  shows the result. Bodies longer than 100 blocks are appended in chunks
  (Notion API limit). Text runs are split at 2,000 chars (ditto).
- **Files** attach to the Reading List's *Files & media* property. ≤20 MB
  uploads in one request; larger files use Notion's multi-part upload
  automatically. There is no client-side size cap — plan limits (5 MB/file on
  the free plan) are enforced by Notion and surfaced as the API's own error.
- **Duplicates / edit mode**: on popup open, an exact-URL query (hash and
  tracking params stripped) checks whether the page is already clipped. If it
  is, the popup switches to **edit mode**: the form pre-fills from the existing
  Notion row and the primary button becomes *Update in Notion*, patching
  properties in place. The page body is never touched on update unless the
  below-fold "Replace page body" checkbox is ticked (destructive: deletes all
  existing blocks, writes the textarea content). Two more below-fold actions:
  *Save as new clip* (ignores the match, creates a second row) and *Move to
  Trash* (archives the existing row — restorable from Notion's trash). In
  parallel, Notion's relevance search on the page title + a same-domain URL
  query populate the advisory "Similar clips" top-5 list. Lexical similarity
  only — the Notion API exposes no semantic search to internal integrations.
- **API**: plain REST with an internal integration token,
  `Notion-Version: 2022-06-28`, `database_id` parents. No OAuth/MCP.

## Layout

```
src/
  manifest.json        MV3; action popup + background service worker
  background.ts        token owner, cache refresh (daily alarm), dupe checks,
                       file upload (single + multi-part), save orchestration
  content.ts           Readability on demand; answers "extract-article"
  popup/               clip form (chips, textarea, dropzone, More section)
  options/             token/IDs, Connect validation, mapping display, refresh
  lib/notion.ts        typed REST client
  lib/schema.ts        property detection by type from the live DB schema
  lib/markdown.ts      Readability HTML → markdown-lite (runs in content script)
  lib/blocks.ts        markdown-lite → Notion blocks (runs in background)
safari/                committed Xcode wrapper (generated once by the converter)
```

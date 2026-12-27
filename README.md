# EduVault — GitHub Pages Library

A living library that reads `.docx`, `.xlsx`, `.csv`, `.md`, and `.txt` files from a `content/` folder in your GitHub repo and renders each file as a tab.

## What was broken (and fixed)

1. **Filename typo — the site could not boot at all.** `index.html` loads
   `readers.js`, but the file in the repo was named `reader.js`. The browser got a
   404, `window.LibraryReaders` stayed undefined, and every binary document
   (.docx/.xlsx/.csv) failed with "readers.js is not loaded — cannot render …".
   → renamed to **`readers.js`**.

2. **`config.js` still had placeholder values.** `owner: 'abc'`, `repo: 'xyz'`
   makes the app throw immediately ("Almost there — edit config.js"). This is the
   #1 reason "files in content are not getting picked up": the app never even
   asks GitHub for the file list. → you must set your real owner/repo (see below).

3. **Crash on a missing element.** `app.js` dereferenced
   `document.getElementById('fileCount')`, but `index.html` has no `#fileCount`
   element, so `renderSidebar()` threw `TypeError: Cannot set properties of null`,
   which killed the whole app after the API call. → the code now null-guards it.

4. **No `.nojekyll`.** GitHub Pages runs files through Jekyll by default; it
   ignores folders starting with `_` and can interfere with folder serving.
   → added an empty `.nojekyll` so Pages serves everything as-is.

## Setup checklist (do these in order)

1. Push these files to your repo **root** (or the folder you deploy from):
   `index.html`, `style.css`, `config.js`, `readers.js`, `app.js`, `.nojekyll`
2. Create a folder named `content` in the repo root and put your documents in it
   (`.txt`, `.md`, `.docx`, `.xlsx`, `.xls`, `.csv`, `.tsv`, `.html` …).
3. **Edit `config.js`** and set your real values:

   ```js
   window.SITE_CONFIG = {
     owner: 'YOUR-USERNAME',
     repo: 'YOUR-REPO-NAME',
     contentPath: 'content',
     siteName: 'EduVault',
   };
   ```

4. Enable Pages: repo → **Settings → Pages → Source: "Deploy from a branch" →
   branch `main` / `/(root)`** → Save.
5. Wait 1–3 minutes, then open `https://<owner>.github.io/<repo>/`.

## If it still shows nothing

| Symptom | Cause | Fix |
| --- | --- | --- |
| "Almost there — edit config.js" | `config.js` still has `abc`/`xyz` placeholders | Set real owner/repo, hard-refresh (Ctrl-Shift-R) |
| "Could not load library — GitHub API error (404)" | repo name, `content` folder, or `contentPath` wrong; folder empty | Check folder name matches `contentPath` exactly (case-sensitive) |
| "Content folder not found" | API returned a JSON object (usually 404) | Same as above — folder must exist on the default branch |
| "GitHub API error (403)" | API rate limit (60 req/hour per IP) | Wait, or use a token (advanced) |
| "Could not load …" when clicking a tab | `content/` folder missing that file on the default branch | The file list and the raw download both come from the default branch |
| Tabs appear, page blank | JS error — open DevTools console | Should not happen with the fixed files; check console message |

## How it works

- `index.html` — theme boot script, page shell, tab-bar overrides.
- `config.js` — the only file you normally edit (owner / repo / contentPath).
- `readers.js` — loads mammoth.js (Word) and SheetJS (Excel/CSV) on demand,
  sanitizes all document HTML through an allowlist before inserting it.
- `app.js` — lists `content/` via the GitHub contents API, builds the tab bar,
  renders markdown-lite for text files, delegates binaries to `readers.js`.

Tested end-to-end: docx, xlsx (multi-sheet), csv, md, and txt all render; 404 and
setup states show readable messages; dark/light theme, hash navigation, and
375px mobile viewport all verified with zero console errors.

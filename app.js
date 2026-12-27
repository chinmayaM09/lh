// app.js
(function () {
  const cfg = window.SITE_CONFIG || {};
  const API_BASE = 'https://api.github.com/repos';

  /* ── Allowed extensions (case-insensitive). Add new ones here. ── */
  const ALLOWED_EXT = /\.(txt|md|markdown|docx|xlsx|xlsm|xlsb|xls|ods|csv|tsv|html?)$/i;
  const PLAIN_TEXT_EXT = /\.(txt|md|markdown|rst|json)$/i;

  const els = {
    tabs:      document.getElementById('tabs'),
    fileCount: document.getElementById('fileCount'),
    content:   document.getElementById('content'),
    kicker:    document.getElementById('docKicker'),
    title:     document.getElementById('docTitle'),
    meta:      document.getElementById('docMeta'),
    body:      document.getElementById('docBody'),
    themeBtn:  document.getElementById('themeBtn'),
    refresh:   document.getElementById('refreshBtn'),
    brand:     document.getElementById('brandName'),
  };

  if (cfg.siteName) els.brand.textContent = cfg.siteName;

  let files = [];
  const fileMap = new Map();
  let activeName = null;

  /* ── Theme ─────────────────────────────────────── */
  els.themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch (_) {}
  });

  /* ── Helpers ───────────────────────────────────── */
  const escapeHtml = (s) =>
    s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Strip ANY known extension, not just .txt */
  const stripExt = (name) => name.replace(ALLOWED_EXT, '');

  /* ── Fetch file list from GitHub ───────────────── */
  async function loadFiles() {
    if (!cfg.owner || cfg.owner === 'your-github-username' || cfg.owner === 'chinmayaM09') {
      throw new Error('SETUP');
    }
    const res = await fetch(`${API_BASE}/${cfg.owner}/${cfg.repo}/contents/${cfg.contentPath || 'content'}`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error(`GitHub API error (${res.status})`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Content folder not found');
    return data
      .filter((f) => f.type === 'file' && ALLOWED_EXT.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  /* ── Fetch plain-text content (txt/md) ─────────── */
  async function loadTextFile(file) {
    const res = await fetch(file.path, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Could not load ${file.name}`);
    return await res.text();
  }

  /* ── Simple markdown-lite renderer ─────────────── */
  function renderText(text) {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let para = [];
    let listOpen = null;

    const flushPara = () => {
      if (para.length) {
        out.push(`<p>${para.join('<br>')}</p>`);
        para = [];
      }
    };
    const flushList = () => {
      if (listOpen) { out.push(`</${listOpen}>`); listOpen = null; }
    };

    for (const raw of lines) {
      const line = raw.trim();

      if (line === '') { flushPara(); flushList(); continue; }

      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        flushPara(); flushList();
        const level = Math.min(h[1].length + 1, 6);
        out.push(`<h${level}>${escapeHtml(h[2])}</h${level}>`);
        continue;
      }

      const ul = line.match(/^[-*]\s+(.*)$/);
      if (ul) {
        flushPara();
        if (listOpen !== 'ul') { flushList(); listOpen = 'ul'; out.push('<ul>'); }
        out.push(`<li>${escapeHtml(ul[1])}</li>`);
        continue;
      }

      const ol = line.match(/^\d+\.\s+(.*)$/);
      if (ol) {
        flushPara();
        if (listOpen !== 'ol') { flushList(); listOpen = 'ol'; out.push('<ol>'); }
        out.push(`<li>${escapeHtml(ol[1])}</li>`);
        continue;
      }

      if (line.startsWith('> ')) {
        flushPara(); flushList();
        out.push(`<blockquote>${escapeHtml(line.slice(2))}</blockquote>`);
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
        flushPara(); flushList();
        out.push('<hr />');
        continue;
      }

      flushList();
      para.push(escapeHtml(line));
    }

    flushPara(); flushList();
    return out.join('\n');
  }

  /* ── Sidebar render ────────────────────────────── */
  function renderSidebar() {
    els.tabs.innerHTML = '';
    // #fileCount is optional — index.html may not contain it.
    if (els.fileCount) {
      els.fileCount.textContent = files.length === 1 ? '1 file' : `${files.length} files`;
    }

    files.forEach((file, i) => {
      const displayName = stripExt(file.name);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tab';
      btn.dataset.name = file.name;                 // full filename = identity key
      btn.setAttribute('role', 'tab');
      btn.innerHTML = `
        <span class="tab-num">${String(i + 1).padStart(2, '0')}</span>
        <span class="tab-name">${escapeHtml(displayName)}</span>
      `;
      btn.addEventListener('click', () => selectFile(file.name));
      els.tabs.appendChild(btn);
    });
  }

  /* ── Decide which pipeline a file needs ────────── */
  function resolveKind(fileName) {
    const readers = window.LibraryReaders;
    if (readers) return readers.kindOf(fileName);
    // Fallback if readers.js is missing
    return PLAIN_TEXT_EXT.test(fileName) ? 'text' : 'unsupported';
  }

  /* ── Select a tab ──────────────────────────────── */
  async function selectFile(name) {
    if (name === activeName) return;
    activeName = name;

    document.querySelectorAll('.tab').forEach((t) => {
      const on = t.dataset.name === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    const file = fileMap.get(name);
    if (!file) return;

    els.content.classList.remove('reveal');
    els.kicker.textContent = '';
    els.meta.textContent = '';
    els.body.className = 'content-body';
    els.body.innerHTML = '<p class="loading">Loading library</p>';

    try {
      const kind = resolveKind(file.name);

      if (kind === 'unsupported') {
        throw new Error(
          'readers.js is not loaded — cannot render ' + file.name
        );
      }

      const displayName = stripExt(file.name);

      if (kind === 'text') {
        /* ── Plain text / markdown pipeline ── */
        const text = await loadTextFile(file);
        const words = text.trim().split(/\s+/).filter(Boolean).length;
        const minutes = Math.max(1, Math.round(words / 200));

        els.kicker.textContent = `${cfg.contentPath || 'content'}/${file.name}`;
        els.title.textContent = displayName;
        els.meta.textContent = `${words.toLocaleString()} words  ·  ${minutes} min read`;

        els.body.className = 'content-body';
        els.body.innerHTML = renderText(text);
      } else {
        /* ── Word / Excel / CSV / HTML pipeline ── */
        const readers = window.LibraryReaders;
        els.kicker.textContent = `${cfg.contentPath || 'content'}/${file.name}`;
        els.title.textContent = displayName;
        els.meta.textContent = kind.toUpperCase();

        const result = await readers.load(file.path, { images: true });

        els.body.className = 'content-body format-' + result.kind;
        els.body.innerHTML = '';
        if (result.fragment) els.body.appendChild(result.fragment);
        else if (result.text) els.body.innerHTML = renderText(result.text);
      }

      els.content.setAttribute('aria-busy', 'false');
      void els.content.offsetWidth;
      els.content.classList.add('reveal');

      history.replaceState(null, '', '#' + encodeURIComponent(file.name));
    } catch (err) {
      els.content.setAttribute('aria-busy', 'false');
      els.body.className = 'content-body';
      els.body.innerHTML = `<p class="error">${escapeHtml(err.message)}</p>`;
    }
  }

  /* ── Empty / error states ──────────────────────── */
  function renderEmpty() {
    els.tabs.innerHTML = '';
    if (els.fileCount) els.fileCount.textContent = '';
    els.kicker.textContent = '';
    els.title.textContent = 'Nothing here yet';
    els.meta.textContent = '';
    els.body.className = 'content-body';
    els.body.innerHTML = `
      <p>This library is waiting for its first page.</p>
      <p>Add a <code>.txt</code>, <code>.md</code>, <code>.docx</code>, or
      <code>.xlsx</code> file to the <code>${cfg.contentPath || 'content'}</code>
      folder in this repository — the filename becomes the tab's name, and the file's
      contents become the page.</p>
    `;
  }

  function renderSetupError() {
    els.kicker.textContent = '';
    els.title.textContent = 'Almost there';
    els.meta.textContent = '';
    els.body.className = 'content-body';
    els.body.innerHTML = `
      <p>Edit <code>config.js</code> and set your GitHub <strong>owner</strong> and
      <strong>repo</strong> — then refresh this page.</p>
      <p>Example:</p>
      <pre style="background:var(--paper-2);padding:1em;border-radius:8px;overflow:auto;font-family:var(--font-mono);font-size:0.85em;">window.SITE_CONFIG = {
  owner: 'chinmayaM09',
  repo:  'lh',
  contentPath: 'content',
  siteName: 'EduVault'
};</pre>
      <p>Then add <code>.txt</code>, <code>.docx</code>, or <code>.xlsx</code>
      files under <code>/content</code> in that repo.</p>
    `;
  }

  /* ── Boot ──────────────────────────────────────── */
  async function init() {
    els.body.innerHTML = '<p class="loading">Loading library</p>';
    els.title.textContent = 'Loading…';
    els.meta.textContent = '';
    els.kicker.textContent = '';
    activeName = null;
    fileMap.clear();

    try {
      files = await loadFiles();
    } catch (err) {
      if (err.message === 'SETUP') { renderSetupError(); return; }
      els.kicker.textContent = '';
      els.title.textContent = 'Could not load library';
      els.meta.textContent = '';
      els.body.innerHTML = `<p class="error">${escapeHtml(err.message)}</p>`;
      return;
    }

    if (!files.length) { renderEmpty(); return; }

    files.forEach((f) => fileMap.set(f.name, f));
    renderSidebar();

    const hash = decodeURIComponent(location.hash.slice(1));
    const initial = fileMap.has(hash) ? hash : files[0].name;
    await selectFile(initial);
  }

  els.refresh.addEventListener('click', init);
  window.addEventListener('hashchange', () => {
    const name = decodeURIComponent(location.hash.slice(1));
    if (fileMap.has(name)) selectFile(name);
  });

  init();
})();

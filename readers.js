/*!
 * readers.js — document format readers for the library.
 * Supports: .docx, .xlsx, .xls, .xlsm, .xlsb, .ods, .csv, .tsv, .html
 *
 * Exposes window.LibraryReaders with:
 *   load(url, options) -> Promise<{ kind, fragment?, text?, warnings }>
 *   notice(title, detail) -> HTMLElement
 *   kindOf(url) -> string
 *   isBinary(kind) -> boolean
 */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Configuration
   * ------------------------------------------------------------------ */
  const CONFIG = {
    // Optional parser locations. Self-hosting is strongly recommended —
    // download the two files and point these at ./vendor/… instead.
    mammoth: 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js',
    xlsx:    'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
    // Subresource-integrity (sha384). Fill these in for CDN use, e.g.
    //   openssl dgst -sha384 -binary mammoth.browser.min.js | openssl base64 -A
    integrity: {
      mammoth: '',
      xlsx: ''
    },
    maxDocxBytes: 25 * 1024 * 1024,   // 25 MB
    maxSheetRows: 2000,
    maxSheetCols: 200
  };

  /* ------------------------------------------------------------------ *
   * Lazy script loader
   * ------------------------------------------------------------------ */
  const scriptCache = new Map();

  function loadScript(src, integrity) {
    if (!src) return Promise.reject(new Error('No script URL configured.'));
    if (scriptCache.has(src)) return scriptCache.get(src);

    const p = new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      if (integrity) {
        s.integrity = integrity;
        s.crossOrigin = 'anonymous';
      }
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Failed to load ' + src)); };
      document.head.appendChild(s);
    });

    scriptCache.set(src, p);
    return p;
  }

  function ensureMammoth() {
    if (global.mammoth) return Promise.resolve();
    return loadScript(CONFIG.mammoth, CONFIG.integrity.mammoth);
  }

  function ensureXlsx() {
    if (global.XLSX) return Promise.resolve();
    return loadScript(CONFIG.xlsx, CONFIG.integrity.xlsx);
  }

  /* ------------------------------------------------------------------ *
   * HTML sanitizer — mammoth/SheetJS output is untrusted.
   * Everything is rebuilt from scratch through an allowlist; nothing
   * from the source document is ever inserted with innerHTML.
   * ------------------------------------------------------------------ */
  const ALLOWED = {
    p: [], br: [], hr: [],
    h1: [], h2: [], h3: [], h4: [], h5: [], h6: [],
    ul: [], ol: ['start'], li: [],
    dl: [], dt: [], dd: [],
    strong: [], b: [], em: [], i: [], u: [], s: [], del: [], ins: [],
    sub: [], sup: [], mark: [], small: [],
    blockquote: [], pre: [], code: [], kbd: [], samp: [], var: [],
    a: ['href', 'title'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    table: [], caption: [], colgroup: [], col: ['span'],
    thead: [], tbody: [], tfoot: [], tr: [],
    th: ['colspan', 'rowspan', 'scope'], td: ['colspan', 'rowspan'],
    figure: [], figcaption: [], div: [], span: []
  };

  // Removed entirely — including their children.
  const DROP = new Set([
    'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math',
    'link', 'meta', 'base', 'form', 'input', 'button', 'textarea',
    'select', 'option', 'audio', 'video', 'source', 'track', 'canvas',
    'template', 'noscript', 'portal'
  ]);

  const NUMERIC_ATTRS = { colspan: 1, rowspan: 1, width: 1, height: 1, span: 1, start: 1 };

  function safeUrl(url, isImage) {
    if (url == null) return null;
    const v = String(url).trim();
    if (!v) return null;

    if (/^data:/i.test(v)) {
      // Only base64 raster images; nothing else is allowed through data:.
      return isImage && /^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=\s]+$/i.test(v)
        ? v : null;
    }
    if (/^https?:\/\//i.test(v)) return v;
    if (isImage) return null;                       // no relative image paths from documents
    if (/^(mailto:|tel:)/i.test(v)) return v;
    if (/^#/.test(v)) return v;
    if (/^\.{0,2}\//.test(v)) return v;             // /x, ./x, ../x
    return null;
  }

  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function copyChildren(srcParent, destParent) {
    const kids = srcParent.childNodes;
    for (let i = 0; i < kids.length; i++) {
      const node = kids[i];

      if (node.nodeType === 3) {                    // text
        destParent.appendChild(document.createTextNode(node.nodeValue));
        continue;
      }
      if (node.nodeType !== 1) continue;            // drop comments, PIs, etc.

      const tag = node.tagName.toLowerCase();
      if (DROP.has(tag)) continue;

      // Unknown-but-harmless tags (e.g. <section>) are unwrapped, keeping text.
      if (!has(ALLOWED, tag)) { copyChildren(node, destParent); continue; }

      const el = document.createElement(tag);
      const allowedAttrs = ALLOWED[tag];

      for (let a = 0; a < allowedAttrs.length; a++) {
        const attr = allowedAttrs[a];
        if (!node.hasAttribute(attr)) continue;
        const raw = node.getAttribute(attr);

        if (attr === 'href') {
          const v = safeUrl(raw, false);
          if (v) el.setAttribute('href', v);
          continue;
        }
        if (attr === 'src') {
          const v = safeUrl(raw, true);
          if (v) el.setAttribute('src', v);
          continue;
        }
        if (has(NUMERIC_ATTRS, attr)) {
          if (/^\d{1,4}$/.test(raw)) el.setAttribute(attr, raw);
          continue;
        }
        el.setAttribute(attr, raw);
      }

      if (tag === 'a') {
        el.setAttribute('rel', 'noopener noreferrer');
        if (/^https?:/i.test(el.getAttribute('href') || '')) {
          el.setAttribute('target', '_blank');
        }
      }
      if (tag === 'img') {
        el.setAttribute('loading', 'lazy');
        el.setAttribute('decoding', 'async');
      }

      copyChildren(node, el);
      destParent.appendChild(el);
    }
  }

  function sanitizeToFragment(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html == null ? '' : html);   // inert: scripts do not run
    const out = document.createDocumentFragment();
    copyChildren(tpl.content, out);
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Notice helper
   * ------------------------------------------------------------------ */
  function notice(title, detail) {
    const el = document.createElement('div');
    el.className = 'doc-notice';
    el.setAttribute('role', 'note');

    const h = document.createElement('p');
    h.className = 'doc-notice-title';
    h.textContent = title;
    el.appendChild(h);

    if (detail) {
      const p = document.createElement('p');
      p.className = 'doc-notice-detail';
      p.textContent = detail;
      el.appendChild(p);
    }
    return el;
  }

  /* ------------------------------------------------------------------ *
   * .docx  (mammoth.js -> sanitized HTML)
   * ------------------------------------------------------------------ */
  async function readDocx(buffer, options) {
    await ensureMammoth();
    const mammoth = global.mammoth;
    if (!mammoth) throw new Error('The Word parser (mammoth.js) did not load.');

    const result = await mammoth.convertToHtml(
      { arrayBuffer: buffer },
      {
        // Embedded pictures come out as data: URIs. Large docs get heavy —
        // pass { images: false } to drop them.
        convertImage: mammoth.images.imgElement(function (image) {
          return image.read('base64').then(function (b64) {
            return {
              src: 'data:' + (image.contentType || 'image/png') + ';base64,' + b64
            };
          });
        }),
        styleMap: [
          "p[style-name='Title'] => h1:fresh",
          "p[style-name='Heading 1'] => h2:fresh",
          "p[style-name='Heading 2'] => h3:fresh",
          "p[style-name='Heading 3'] => h4:fresh",
          "p[style-name='Heading 4'] => h5:fresh",
          "p[style-name='Quote'] => blockquote:fresh",
          "r[style-name='Strong'] => strong",
          "u => u"
        ]
      }
    );

    const wrapper = document.createElement('div');
    wrapper.className = 'docx-body';
    wrapper.appendChild(sanitizeToFragment(result.value));

    if (options && options.images === false) {
      wrapper.querySelectorAll('img').forEach(function (img) { img.remove(); });
    }

    return {
      kind: 'docx',
      fragment: wrapper,
      warnings: (result.messages || []).map(function (m) { return m.message; })
    };
  }

  /* ------------------------------------------------------------------ *
   * .xlsx / .xls / .ods / .csv  (SheetJS -> DOM tables)
   * Cells are written with textContent, so nothing from a spreadsheet
   * can ever be interpreted as markup.
   * ------------------------------------------------------------------ */
  function cellText(cell) {
    if (!cell) return '';
    if (cell.w != null && cell.w !== '') return String(cell.w);   // formatted value
    if (cell.v == null) return '';
    if (cell.v instanceof Date) return cell.v.toLocaleString();
    return String(cell.v);
  }

  function buildSheetTable(XLSX, ws, maxRows, maxCols) {
    const range = XLSX.utils.decode_range(ws['!ref']);
    const startRow = range.s.r;
    const startCol = range.s.c;
    const endRow = Math.min(range.e.r, startRow + maxRows - 1);
    const endCol = Math.min(range.e.c, startCol + maxCols - 1);
    const truncated = endRow < range.e.r || endCol < range.e.c;

    // Merged-cell bookkeeping
    const anchors = new Map();
    const covered = new Set();
    (ws['!merges'] || []).forEach(function (m) {
      anchors.set(m.s.r + ':' + m.s.c, {
        rowSpan: m.e.r - m.s.r + 1,
        colSpan: m.e.c - m.s.c + 1
      });
      for (let r = m.s.r; r <= m.e.r; r++) {
        for (let c = m.s.c; c <= m.e.c; c++) {
          if (r === m.s.r && c === m.s.c) continue;
          covered.add(r + ':' + c);
        }
      }
    });

    const table = document.createElement('table');
    table.className = 'sheet-table';
    const tbody = document.createElement('tbody');

    for (let r = startRow; r <= endRow; r++) {
      const tr = document.createElement('tr');
      for (let c = startCol; c <= endCol; c++) {
        const key = r + ':' + c;
        if (covered.has(key)) continue;

        const cell = ws[XLSX.utils.encode_cell({ r: r, c: c })];
        const td = document.createElement('td');

        const anchor = anchors.get(key);
        if (anchor) {
          if (anchor.rowSpan > 1) td.rowSpan = Math.min(anchor.rowSpan, endRow - r + 1);
          if (anchor.colSpan > 1) td.colSpan = Math.min(anchor.colSpan, endCol - c + 1);
        }

        td.textContent = cellText(cell);
        if (cell && cell.t === 'n') td.classList.add('num');
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    return { table: table, truncated: truncated };
  }

  function workbookToFragment(XLSX, wb, options) {
    const maxRows = (options && options.maxRows) || CONFIG.maxSheetRows;
    const maxCols = (options && options.maxCols) || CONFIG.maxSheetCols;

    const root = document.createElement('div');
    root.className = 'sheet-stack';
    const warnings = [];

    if (!wb.SheetNames || !wb.SheetNames.length) {
      root.appendChild(notice('This workbook contains no sheets.'));
      return { fragment: root, warnings: warnings };
    }

    wb.SheetNames.forEach(function (sheetName) {
      const ws = wb.Sheets[sheetName];
      const section = document.createElement('section');
      section.className = 'sheet';

      const heading = document.createElement('h3');
      heading.className = 'sheet-name';
      heading.textContent = sheetName;
      section.appendChild(heading);

      if (!ws || !ws['!ref']) {
        section.appendChild(notice('This sheet is empty.'));
      } else {
        const built = buildSheetTable(XLSX, ws, maxRows, maxCols);
        const scroller = document.createElement('div');
        scroller.className = 'sheet-scroll';
        scroller.appendChild(built.table);
        section.appendChild(scroller);

        if (built.truncated) {
          const msg = 'Only the first ' + maxRows + ' rows × ' + maxCols +
                      ' columns are shown (' + sheetName + ').';
          section.appendChild(notice('Sheet truncated.', msg));
          warnings.push(msg);
        }
      }
      root.appendChild(section);
    });

    return { fragment: root, warnings: warnings };
  }

  async function readWorkbookBinary(buffer) {
    await ensureXlsx();
    const XLSX = global.XLSX;
    if (!XLSX) throw new Error('The spreadsheet parser (SheetJS) did not load.');

    const wb = XLSX.read(new Uint8Array(buffer), {
      type: 'array',
      cellDates: true,
      cellText: true,
      cellHTML: false,     // we build our own DOM
      cellStyles: false,
      sheetStubs: false
    });
    return wb;
  }

  async function readWorkbookText(text) {
    await ensureXlsx();
    const XLSX = global.XLSX;
    if (!XLSX) throw new Error('The spreadsheet parser (SheetJS) did not load.');
    return XLSX.read(text, { type: 'string', raw: true });
  }

  /* ------------------------------------------------------------------ *
   * Format dispatch
   * ------------------------------------------------------------------ */
  const KINDS = {
    // plain text handled by app.js
    md: 'text', markdown: 'text', txt: 'text', text: 'text', rst: 'text', json: 'text',
    // word
    docx: 'docx',
    // spreadsheets
    xlsx: 'xlsx', xlsm: 'xlsx', xlsb: 'xlsx', xls: 'xlsx', ods: 'xlsx',
    // delimited text -> parsed by SheetJS
    csv: 'csv', tsv: 'csv',
    // html (sanitized)
    html: 'html', htm: 'html'
  };

  function extensionOf(url) {
    const clean = String(url).split(/[?#]/)[0];
    const m = /\.([a-z0-9]+)$/i.exec(clean);
    return m ? m[1].toLowerCase() : '';
  }

  function kindOf(url) {
    const ext = extensionOf(url);
    return KINDS[ext] || 'unsupported';
  }

  function isBinary(kind) {
    return kind === 'docx' || kind === 'xlsx';
  }

  /* ------------------------------------------------------------------ *
   * Public entry point
   * ------------------------------------------------------------------ */
  async function load(url, options) {
    const opts = options || {};
    const kind = kindOf(url);

    if (kind === 'unsupported') {
      return {
        kind: 'unsupported',
        fragment: notice(
          'This file type cannot be previewed.',
          'Supported: .docx, .xlsx, .xls, .ods, .csv, .md, .txt, .html'
        ),
        warnings: []
      };
    }

    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' while loading ' + url);

    if (kind === 'text') {
      return { kind: 'text', text: await res.text(), warnings: [] };
    }

    if (kind === 'html') {
      const wrapper = document.createElement('div');
      wrapper.className = 'html-body';
      wrapper.appendChild(sanitizeToFragment(await res.text()));
      return { kind: 'html', fragment: wrapper, warnings: [] };
    }

    if (kind === 'csv') {
      const text = await res.text();
      const wb = await readWorkbookText(text);
      const out = workbookToFragment(global.XLSX, wb, opts);
      return { kind: 'xlsx', fragment: out.fragment, warnings: out.warnings };
    }

    // Binary formats
    const buffer = await res.arrayBuffer();

    if (kind === 'docx') {
      if (buffer.byteLength > CONFIG.maxDocxBytes) {
        return {
          kind: 'docx',
          fragment: notice(
            'This Word document is too large to preview.',
            'Limit: ' + Math.round(CONFIG.maxDocxBytes / 1048576) + ' MB.'
          ),
          warnings: []
        };
      }
      return await readDocx(buffer, opts);
    }

    // kind === 'xlsx'
    const wb = await readWorkbookBinary(buffer);
    const out = workbookToFragment(global.XLSX, wb, opts);
    return { kind: 'xlsx', fragment: out.fragment, warnings: out.warnings };
  }

  global.LibraryReaders = {
    load: load,
    notice: notice,
    kindOf: kindOf,
    isBinary: isBinary,
    CONFIG: CONFIG
  };
})(window);
// Darkroom's Document editor. WordCraft (./pkg, built from ../../document) owns the documents:
// the model, every edit as a command, undo, line breaking, pagination, hit testing, page
// rasters and the Word/ODT/RTF/HTML/Markdown/PDF files. This module is the control surface:
// the ribbon, the page canvases, the caret and selection overlay and keyboard/mouse input.
const $ = id => document.getElementById(id);
const stage = $('d-stage'), pagesEl = $('d-pages'), input = $('d-input');
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const NAV = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
const NAMED = { ...NAV, ' ': 'Space', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Escape: 'Escape', Insert: 'Insert' };
const EXPORTS = { pdf: 'application/pdf', odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf', html: 'text/html', md: 'text/markdown', txt: 'text/plain' };
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const FONT_FILES = ['Rubik-Regular', 'Rubik-Bold', 'Rubik-Italic', 'Rubik-BoldItalic', 'Caladea-Regular', 'Caladea-Bold', 'Caladea-Italic', 'Caladea-BoldItalic',
  'LiberationMono-Regular', 'LiberationMono-Bold', 'LiberationMono-Italic', 'LiberationMono-BoldItalic'];
const MAX_PIXELS = 24e6; // per page raster

let engine, loading, state, zoom = 1, fitWidth = false, catalog = [], chosen = null;
let pageEls = [], visible = new Set(), observer, drag = null, paintQueued = false, stylesKey = '', composing = false;

const say = (text, bad = false) => { $('d-status').textContent = text; $('d-status').classList.toggle('bad', bad); };
const parse = text => (text ? JSON.parse(text) : null);
const baseName = () => (state?.docs.find(d => d.active)?.name || state?.name || 'Document').replace(/\.[a-z0-9]+$/i, '');

/** Runs an engine command, then redraws. The command's result, or undefined when it failed. */
function run(id, params = {}, { focus = true, quiet = false } = {}) {
  if (!engine) return;
  try {
    const out = parse(engine.run(id, JSON.stringify(params)));
    refresh();
    if (!quiet) say(out?.warning || 'Ready');
    if (focus) focusText();
    return out ?? null;
  } catch (e) { say(String(e).replace(/^Error: /, ''), true); refresh(); }
}

// --- engine ---------------------------------------------------------------------------------

async function start() {
  if (engine) { fit(); return; }
  if (loading) return loading;
  $('d-load-message').textContent = 'Loading the document engine…'; $('d-retry').hidden = true;
  loading = (async () => {
    try {
      const mod = await import('./pkg/darkroom_document.js'); await mod.default(); engine = new mod.DocumentStudio();
      catalog = parse(engine.catalog()) || [];
      $('d-loading').hidden = true; $('d-editor').hidden = false;
      for (const id of ['d-new', 'd-open', 'd-save', 'd-export', 'd-docs', 'd-close']) $(id).disabled = false;
      observer = new IntersectionObserver(entries => {
        for (const e of entries) e.isIntersecting ? visible.add(+e.target.dataset.index) : visible.delete(+e.target.dataset.index);
        queuePaint();
      }, { root: stage, rootMargin: '400px 0px' });
      // Phones start at page width; wider screens at 100%.
      if (stage.clientWidth < 700) fitWidth = true;
      renderThemes(); renderCommands(); refresh(); fit(); focusText(); loadFonts();
      say('Ready — start typing.');
    } catch (e) {
      engine = null; $('d-loading').hidden = false; $('d-editor').hidden = true;
      $('d-load-message').textContent = 'The document editor could not load. Try again or check that this installation includes the document engine.';
      $('d-retry').hidden = false; console.error('Document engine:', e);
    } finally { loading = null; }
  })(); return loading;
}
$('d-retry').onclick = start;

/** The studio's other type families, from ../fonts, added in the background. */
async function loadFonts() {
  for (const name of FONT_FILES) {
    try {
      const r = await fetch(new URL(`../fonts/${name}.ttf`, import.meta.url));
      if (r.ok) engine.addFont(`${name}.ttf`, new Uint8Array(await r.arrayBuffer()));
    } catch { /* a missing family just isn't offered */ }
  }
  renderFonts();
}

// --- state → screen ------------------------------------------------------------------------

function refresh() {
  if (!engine) return;
  state = parse(engine.state());
  syncPages(); drawOverlay(); syncRibbon(); queuePaint();
  const page = (state.caret?.page ?? 0) + 1;
  $('d-info').textContent = `Page ${page} of ${state.pages.length} · ${state.words.toLocaleString()} word${state.words === 1 ? '' : 's'}${state.track ? ' · Tracking changes' : ''}${state.dirty ? ' · Unsaved' : ''}`;
}

function syncPages() {
  while (pageEls.length > state.pages.length) { const el = pageEls.pop(); observer.unobserve(el); el.remove(); }
  while (pageEls.length < state.pages.length) {
    const el = document.createElement('div'); el.className = 'd-page'; el.dataset.index = pageEls.length;
    el.innerHTML = '<canvas></canvas><div class="d-overlay"></div>';
    el.setAttribute('aria-label', `Page ${pageEls.length + 1}`);
    pagesEl.append(el); pageEls.push(el); observer.observe(el);
  }
  state.pages.forEach((p, i) => {
    const el = pageEls[i], w = `${Math.round(p.w * zoom)}px`, h = `${Math.round(p.h * zoom)}px`;
    if (el.style.width !== w || el.style.height !== h) { el.style.width = w; el.style.height = h; }
  });
}

function queuePaint() {
  if (paintQueued) return; paintQueued = true;
  requestAnimationFrame(() => { paintQueued = false; paint(); });
}

/** Rasterises the visible pages whose look changed since they were last drawn. */
function paint() {
  if (!engine || !state) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const look = `${state.doc}:${state.rev}:${state.marks}:${state.dark}:${state.header}:${zoom}:${dpr}`;
  for (const i of [...visible].sort((a, b) => a - b)) {
    const el = pageEls[i], p = state.pages[i];
    if (!el || !p || el.dataset.look === look) continue;
    let scale = zoom * dpr;
    if (p.w * p.h * scale * scale > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / (p.w * p.h));
    const w = Math.max(1, Math.ceil(p.w * scale)), h = Math.max(1, Math.ceil(p.h * scale)), size = `${w}x${h}`;
    try {
      // The engine redraws only the bands of rows that changed since this canvas was painted.
      const canvas = el.firstChild, px = engine.paintPage(i, scale, el.dataset.size !== size), bands = engine.paintedBands();
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const ctx = canvas.getContext('2d');
      for (let k = 0, at = px.byteOffset; k < bands.length; k += 2) {
        const rows = bands[k + 1] - bands[k];
        if (rows > 0) ctx.putImageData(new ImageData(new Uint8ClampedArray(px.buffer, at, w * rows * 4), w, rows), 0, bands[k]);
        at += w * rows * 4;
      }
      el.dataset.look = look; el.dataset.size = size;
    } catch (e) { console.error('Page render:', e); }
  }
}

/** Caret, selection highlight and the hidden text field that follows the caret (for IMEs). */
function drawOverlay() {
  pageEls.forEach(el => el.lastChild.replaceChildren());
  for (const [page, x, y, w, h] of state.rects) {
    const r = document.createElement('div'); r.className = 'd-sel';
    Object.assign(r.style, { left: `${x * zoom}px`, top: `${y * zoom}px`, width: `${Math.max(w * zoom, 2)}px`, height: `${h * zoom}px` });
    pageEls[page]?.lastChild.append(r);
  }
  const c = state.caret, host = c && pageEls[c.page];
  if (host) {
    const caret = document.createElement('div'); caret.className = 'd-caret'; caret.id = 'd-caret';
    caret.hidden = !state.collapsed;
    Object.assign(caret.style, { left: `${c.x * zoom}px`, top: `${c.y * zoom}px`, height: `${Math.max(c.h * zoom, 8)}px` });
    host.lastChild.append(caret);
    const box = host.getBoundingClientRect(), sb = stage.getBoundingClientRect();
    Object.assign(input.style, { left: `${box.left - sb.left + stage.scrollLeft + c.x * zoom}px`, top: `${box.top - sb.top + stage.scrollTop + c.y * zoom}px`, height: `${Math.max(c.h * zoom, 8)}px` });
  }
}

function revealCaret() {
  const caret = $('d-caret'); if (!caret) return;
  const r = caret.getBoundingClientRect(), s = stage.getBoundingClientRect();
  if (r.top < s.top + 20) stage.scrollTop -= s.top + 20 - r.top;
  else if (r.bottom > s.bottom - 20) stage.scrollTop += r.bottom - s.bottom + 20;
  if (r.left < s.left + 20) stage.scrollLeft -= s.left + 20 - r.left;
  else if (r.right > s.right - 20) stage.scrollLeft += r.right - s.right + 20;
}

function syncRibbon() {
  const f = state.format || {};
  const on = { ...f, marks: state.marks, track: state.track, dark: state.dark, underline: !!f.underline && f.underline !== 'none' };
  for (const b of document.querySelectorAll('#document-workspace [data-dstate]')) b.setAttribute('aria-pressed', String(!!on[b.dataset.dstate]));
  $('d-close-hf').hidden = !state.header;
  $('d-undo').disabled = !state.canUndo; $('d-redo').disabled = !state.canRedo;
  $('d-undo').title = state.undoLabel ? `Undo ${state.undoLabel} (Ctrl/Cmd+Z)` : 'Undo (Ctrl/Cmd+Z)';
  $('d-redo').title = state.redoLabel ? `Redo ${state.redoLabel} (Ctrl/Cmd+Y)` : 'Redo (Ctrl/Cmd+Y)';
  const active = document.activeElement;
  if (active !== $('d-size') && f.size) $('d-size').value = f.size;
  if (f.font) { renderFonts(f.font); $('d-font').value = f.font; }
  if (/^[0-9a-f]{6}$/i.test(f.color || '') && active !== $('d-color')) $('d-color').value = `#${f.color}`;
  const key = `${state.doc}:${state.rev}`;
  if (key !== stylesKey) { stylesKey = key; renderStyles(); }
  if (f.style) $('d-style').value = f.style;
  const docs = $('d-docs');
  docs.replaceChildren(...state.docs.map(d => new Option(`${d.name}${d.dirty ? ' •' : ''}`, d.id, false, d.active)));
}

let styleNames = '';
function renderStyles() {
  let list = [];
  try { list = parse(engine.run('styles.list', '{}')) || []; } catch { /* keep the last list */ }
  const shown = list.filter(s => s.kind === 'paragraph' || s.kind === 'linked').filter(s => s.quick || /^(Heading|Title|Subtitle|Quote|List)/.test(s.name));
  const names = shown.map(s => s.id).join();
  if (names === styleNames) return; styleNames = names;
  $('d-style').replaceChildren(...shown.map(s => new Option(s.name, s.id)));
}

let fontNames = '';
function renderFonts(current) {
  const list = parse(engine.run('font.list', '{"all":true}'));
  const families = new Set((list?.families || []).filter(n => !n.startsWith('.')));
  for (const f of list?.fonts || []) families.add(f.family || f.name || f);
  if (current) families.add(current);
  const names = [...families].filter(n => typeof n === 'string').sort((a, b) => a.localeCompare(b));
  if (names.join() === fontNames) return; fontNames = names.join();
  $('d-font').replaceChildren(...names.map(n => new Option(n, n)));
  if (state?.format?.font) $('d-font').value = state.format.font;
}

function renderThemes() {
  const themes = parse(engine.run('design.themes', '{}'));
  const names = (Array.isArray(themes) ? themes : themes?.themes || []).map(t => (typeof t === 'string' ? t : t.name)).filter(Boolean);
  $('d-theme').replaceChildren(new Option('Theme…', ''), ...names.map(n => new Option(n, n)));
}

// --- zoom ---------------------------------------------------------------------------------

function setZoom(z, keepFit = false) {
  zoom = Math.min(4, Math.max(0.25, z)); fitWidth = keepFit;
  const preset = [...$('d-zoom').options].find(o => +o.value === zoom);
  $('d-zoom').value = fitWidth ? 'width' : preset ? preset.value : '';
  if (!fitWidth && !preset) { const o = $('d-zoom').querySelector('[data-custom]') || $('d-zoom').appendChild(Object.assign(new Option('', ''), { hidden: true })); o.dataset.custom = '1'; o.value = String(zoom); o.textContent = `${Math.round(zoom * 100)}%`; $('d-zoom').value = o.value; }
  if (state) { syncPages(); drawOverlay(); queuePaint(); }
}
function fit() {
  if (!fitWidth || !state?.pages.length) return;
  const w = Math.max(...state.pages.map(p => p.w));
  setZoom((stage.clientWidth - 64) / w, true);
}
$('d-zoom').onchange = e => { if (e.target.value === 'width') { fitWidth = true; fit(); } else setZoom(+e.target.value); focusText(); };
$('d-zoom-in').onclick = () => setZoom(zoom * 1.25);
$('d-zoom-out').onclick = () => setZoom(zoom / 1.25);
window.addEventListener('resize', () => { if (!$('document-workspace').hidden) fit(); });
stage.addEventListener('wheel', e => {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault(); setZoom(zoom * Math.exp(-e.deltaY * 0.002));
}, { passive: false });

// --- keyboard and text input --------------------------------------------------------------------

function focusText() { if (!$('document-workspace').hidden && !$('d-editor').hidden) input.focus({ preventScroll: true }); }

/** The engine's name for a key press: `Mod+Shift+B`, `Alt+Left`, `Enter`… (`Mod` is ⌘ on a Mac). */
function chordOf(e) {
  let key = NAMED[e.key] || (/^F\d{1,2}$/.test(e.key) ? e.key : null);
  if (!key) {
    if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
    else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
    else key = { Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\' }[e.code] || (e.key.length === 1 ? e.key.toUpperCase() : null);
  }
  if (!key) return null;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  return [mod && 'Mod', isMac && e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

input.addEventListener('keydown', e => {
  if (!engine || composing || e.isComposing || e.key === 'Process') return;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const chord = chordOf(e); if (!chord) return;
  // The browser's own clipboard events carry the system clipboard.
  if (mod && !e.altKey && !e.shiftKey && ['C', 'X', 'V'].includes(chord.slice(-1))) return;
  if (mod && !e.altKey) {
    const local = { S: () => save(), O: () => $('d-file').click(), P: () => exportAs('pdf'), F: () => showFind(false), H: () => showFind(true) }[chord.replace(/^Mod\+(Shift\+)?/, '')];
    if (local && !e.shiftKey) { e.preventDefault(); local(); return; }
  }
  // A plain character is typed through the input event (keeps IMEs and dead keys working).
  if (!mod && !(isMac && e.ctrlKey) && e.key.length === 1 && !e.altKey) return;
  if (e.key === 'Escape' && state.header && state.collapsed) { e.preventDefault(); run('insert.closeHeader'); return; }
  let id = '', params = {};
  try {
    if (NAV[e.key] && e.shiftKey) { params = { extend: true }; id = engine.key(chord.replace('Shift+', ''), JSON.stringify(params)); }
    if (!id) id = engine.key(chord, '{}');
  } catch (err) { e.preventDefault(); say(String(err).replace(/^Error: /, ''), true); refresh(); return; }
  if (id || e.key === 'Tab') {
    e.preventDefault(); refresh(); revealCaret();
    if (id && !NAV[e.key] && !['text.backspace', 'text.delete', 'text.newParagraph'].includes(id)) say(catalog.find(c => c.id === id)?.label || 'Ready');
  }
});
input.addEventListener('compositionstart', () => { composing = true; });
input.addEventListener('compositionend', () => { composing = false; typeFromInput(); });
input.addEventListener('input', () => { if (!composing) typeFromInput(); });
function typeFromInput() {
  const text = input.value; input.value = '';
  if (!text || !engine) return;
  try { engine.run('text.insert', JSON.stringify({ text })); } catch (e) { say(String(e).replace(/^Error: /, ''), true); }
  refresh(); revealCaret();
}
input.addEventListener('copy', e => clip(e, 'edit.copy'));
input.addEventListener('cut', e => clip(e, 'edit.cut'));
function clip(e, id) {
  if (!engine || state.collapsed) return;
  e.preventDefault();
  try {
    engine.run(id, '{}');
    const c = parse(engine.clipboard());
    e.clipboardData.setData('text/plain', c.text); if (c.html) e.clipboardData.setData('text/html', c.html);
  } catch (err) { say(String(err).replace(/^Error: /, ''), true); }
  refresh();
}
input.addEventListener('paste', async e => {
  if (!engine) return;
  e.preventDefault();
  const picture = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
  if (picture) return insertPicture(picture);
  const text = e.clipboardData.getData('text/plain'), html = e.clipboardData.getData('text/html');
  if (text || html) run('edit.paste', html ? { text, html } : { text });
  revealCaret();
});
input.addEventListener('focus', () => stage.classList.add('typing'));
input.addEventListener('blur', () => stage.classList.remove('typing'));

// --- mouse --------------------------------------------------------------------------------

function pointAt(e) {
  const el = e.target.closest?.('.d-page') || pageEls.find(p => { const r = p.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; });
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { page: +el.dataset.index, x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
}

// Pointer events carry no click count, so double and triple clicks are counted here.
let lastDown = { t: 0, x: 0, y: 0, n: 0 };
pagesEl.addEventListener('pointerdown', e => {
  if (!engine || e.button !== 0) return;
  const at = pointAt(e); if (!at) return;
  e.preventDefault(); focusText();
  const near = e.timeStamp - lastDown.t < 500 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 5;
  const clicks = near ? lastDown.n + 1 : 1;
  lastDown = { t: e.timeStamp, x: e.clientX, y: e.clientY, n: clicks };
  const page = state.pages[at.page], margin = page && (at.y < page.h * 0.09 ? 'header' : at.y > page.h * 0.91 ? 'footer' : null);
  try {
    // As in Word: a double click in the top or bottom margin edits the header or footer, and a
    // click in the body while editing one goes back to the text.
    if (clicks === 2 && margin && !state.header) { engine.run(margin === 'header' ? 'insert.editHeader' : 'insert.editFooter', JSON.stringify({ page: at.page })); refresh(); return; }
    if (state.header && !margin) engine.run('insert.closeHeader', '{}');
    engine.run('caret.set', JSON.stringify({ ...at, extend: e.shiftKey }));
    if (clicks === 2) engine.run('select.word', '{}');
    else if (clicks >= 3) engine.run('select.paragraph', '{}');
  } catch { /* off the text: the caret stays */ }
  refresh();
  if (clicks === 1) { drag = { id: e.pointerId }; pagesEl.setPointerCapture(e.pointerId); }
});
let moveFrame = 0;
/** Extends the selection to the drag's latest pointer position. */
function dragTo() {
  cancelAnimationFrame(moveFrame); moveFrame = 0;
  const e = drag?.last; if (!e) return; drag.last = null;
  const at = pointAt(e); if (!at) return;
  try { engine.run('caret.set', JSON.stringify({ ...at, extend: true })); refresh(); } catch { /* between pages */ }
  const s = stage.getBoundingClientRect();
  if (e.clientY > s.bottom - 24) stage.scrollTop += 24; else if (e.clientY < s.top + 24) stage.scrollTop -= 24;
}
pagesEl.addEventListener('pointermove', e => {
  if (!drag || drag.id !== e.pointerId) return;
  drag.last = e;
  if (!moveFrame) moveFrame = requestAnimationFrame(dragTo);
});
const endDrag = e => {
  if (drag?.id !== e.pointerId) return;
  if (e.type === 'pointerup') { drag.last = e; dragTo(); }
  drag = null; focusText();
};
pagesEl.addEventListener('pointerup', endDrag);
pagesEl.addEventListener('pointercancel', endDrag);
stage.addEventListener('pointerdown', e => { if (e.target === stage || e.target === pagesEl) { e.preventDefault(); focusText(); } });
stage.addEventListener('scroll', () => drawOverlay(), { passive: true });

// --- ribbon -------------------------------------------------------------------------------

for (const tab of document.querySelectorAll('#document-workspace [data-dtab]')) {
  tab.onclick = () => {
    for (const t of document.querySelectorAll('#document-workspace [data-dtab]')) t.setAttribute('aria-selected', String(t === tab));
    for (const p of document.querySelectorAll('#document-workspace [data-dpanel]')) p.hidden = p.dataset.dpanel !== tab.dataset.dtab;
    if (tab.dataset.dtab === 'commands') $('d-command-search').focus();
  };
}
const selectTab = name => document.querySelector(`#document-workspace [data-dtab=${name}]`).click();

// Ribbon buttons keep the caret: a mousedown would take focus from the text first.
$('document-workspace').addEventListener('mousedown', e => { if (e.target.closest('.d-ribbon button[data-dcmd]')) e.preventDefault(); });
$('document-workspace').addEventListener('click', e => {
  const b = e.target.closest('[data-dcmd]'); if (!b) return;
  run(b.dataset.dcmd, b.dataset.dparams ? JSON.parse(b.dataset.dparams) : {});
});
for (const s of document.querySelectorAll('#document-workspace [data-dselect]')) {
  s.onchange = () => {
    if (!s.value) return;
    run(s.dataset.dselect, { [s.dataset.dkey]: 'dnumber' in s.dataset ? +s.value : s.value });
    s.value = '';
  };
}
const oneShot = (id, fn) => { $(id).onchange = e => { const v = e.target.value; if (!v) return; e.target.value = ''; fn(v); }; };

$('d-style').onchange = e => run('para.style', { style: e.target.value });
$('d-font').onchange = e => run('format.font', { name: e.target.value });
$('d-size').onchange = e => { const v = +e.target.value; if (v > 0) run('format.size', { size: v }); };
$('d-size').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.target.dispatchEvent(new Event('change')); } };
$('d-color').onchange = e => run('format.color', { color: e.target.value.slice(1).toUpperCase() });
oneShot('d-highlight', v => run('format.highlight', { color: v }));
oneShot('d-case', v => run('format.changeCase', { mode: v }));
oneShot('d-spacing', v => run('para.lineSpacing', { value: +v }));
oneShot('d-shading', v => v === 'shade' ? run('para.shading', { color: 'D9D9D9' }) : v === 'unshade' ? run('para.shading', { color: null }) : run('para.borders', { kind: v }));
oneShot('d-theme', v => run('design.theme', { name: v }));
oneShot('d-language', v => run('review.language', { lang: v }));
$('d-page-color').onchange = e => run('design.pageColor', { color: e.target.value.slice(1).toUpperCase() });

// Find and replace.
function showFind(replace) { selectTab('home'); const el = $(replace ? 'd-replace' : 'd-find'); el.focus(); el.select(); }
const findOptions = () => ({ text: $('d-find').value, matchCase: $('d-match-case').checked });
function find(back = false) {
  if (!$('d-find').value) return showFind(false);
  const out = run(back ? 'edit.findPrevious' : 'edit.findNext', findOptions(), { focus: false });
  if (out !== undefined) { revealCaret(); if (out?.found === false) say(`“${$('d-find').value}” wasn’t found.`); }
}
$('d-find-next').onclick = () => find(false);
$('d-find-prev').onclick = () => find(true);
$('d-find').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); find(e.shiftKey); } if (e.key === 'Escape') focusText(); };
$('d-replace-one').onclick = () => { if ($('d-find').value) run('edit.replace', { ...findOptions(), with: $('d-replace').value }, { focus: false }); };
$('d-replace-all').onclick = () => {
  if (!$('d-find').value) return showFind(false);
  const out = run('edit.replaceAll', { ...findOptions(), with: $('d-replace').value }, { focus: false });
  if (out) say(`Replaced ${out.count ?? out.replaced ?? 'every'} occurrence${(out.count ?? out.replaced) === 1 ? '' : 's'}.`);
};

// Insert.
$('d-table').onclick = () => run('insert.table', { rows: Math.max(1, +$('d-rows').value | 0), cols: Math.max(1, +$('d-cols').value | 0) });
$('d-picture').onclick = () => $('d-picture-file').click();
$('d-picture-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) insertPicture(f); };
async function insertPicture(file) {
  try { engine.insertPicture(new Uint8Array(await file.arrayBuffer()), file.name.replace(/\.[a-z0-9]+$/i, '')); refresh(); say(`Inserted ${file.name}.`); }
  catch (e) { say(String(e).replace(/^Error: /, ''), true); }
  focusText();
}
oneShot('d-shape', v => run('insert.shape', { kind: v }));
$('d-link-add').onclick = () => {
  const url = $('d-link').value.trim();
  if (!url) { $('d-link').focus(); return say('Type the link address first.', true); }
  if (!/^(https?:|mailto:|#)/i.test(url)) return say('Links must start with http://, https://, mailto: or #.', true);
  run('insert.link', { url });
};
$('d-close-hf').onclick = () => run('insert.closeHeader');
$('d-header').onclick = () => run('insert.header', $('d-hf-text').value ? { text: $('d-hf-text').value } : { preset: 'blank' });
$('d-footer').onclick = () => run('insert.footer', $('d-hf-text').value ? { text: $('d-hf-text').value } : { preset: 'blank' });

// Layout, design and references.
const pts = id => +$(id).value || 0;
$('d-indents').onclick = () => run('para.indents', { left: pts('d-indent-left'), right: pts('d-indent-right'), firstLine: pts('d-indent-first') });
$('d-spacing-set').onclick = () => run('para.spacing', { before: Math.max(0, pts('d-space-before')), after: Math.max(0, pts('d-space-after')) });
$('d-watermark-add').onclick = () => run('design.watermark', { text: $('d-watermark').value.trim() || 'CONFIDENTIAL', diagonal: true });
$('d-caption').onclick = () => run('references.caption', { label: $('d-caption-label').value, ...($('d-caption-text').value ? { text: $('d-caption-text').value } : {}) });

// Review.
$('d-comment-add').onclick = () => {
  const text = $('d-comment').value.trim();
  if (!text) { $('d-comment').focus(); return say('Type the comment first.', true); }
  if (run('review.newComment', { text }) !== undefined) { $('d-comment').value = ''; say('Comment added.'); }
};
$('d-comment').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('d-comment-add').click(); } };
$('d-word-count').onclick = () => {
  const c = run('review.wordCount', {}, { quiet: true }); if (!c) return;
  say(Object.entries(c).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${v.toLocaleString()}`).join(' · '));
};

// --- every command --------------------------------------------------------------------------

function renderCommands() {
  const q = $('d-command-search').value.trim().toLowerCase();
  const hits = catalog.filter(c => !q || `${c.id} ${c.label} ${c.location}`.toLowerCase().includes(q)).slice(0, 200);
  $('d-command-results').replaceChildren(...hits.map(c => {
    const b = document.createElement('button'); b.className = 'd-command'; b.setAttribute('role', 'option'); b.dataset.id = c.id;
    b.setAttribute('aria-selected', String(c.id === chosen?.id));
    b.innerHTML = '<strong></strong><small></small>';
    b.firstChild.textContent = c.label; b.lastChild.textContent = `${c.location || 'Commands'} · ${c.id}`;
    b.onclick = () => choose(c);
    return b;
  }));
}
function choose(c) {
  chosen = c; renderCommands();
  const info = $('d-command-info'); info.replaceChildren();
  const h = document.createElement('strong'); h.textContent = `${c.label} — ${c.id}`;
  const where = document.createElement('p'); where.textContent = [c.location, c.shortcut && `Shortcut: ${c.shortcut.replace(/Mod/g, isMac ? '⌘' : 'Ctrl')}`].filter(Boolean).join(' · ');
  const params = document.createElement('code'); params.textContent = c.params || '{}';
  info.append(h, where, params);
  $('d-command-params').value = '{}'; $('d-command-run').disabled = false; $('d-command-output').textContent = '';
}
$('d-command-search').oninput = renderCommands;
$('d-command-search').onkeydown = e => { if (e.key === 'Enter') { const first = $('d-command-results').firstChild; if (first) first.click(); } };
$('d-command-run').onclick = () => {
  if (!chosen) return;
  let params;
  try { params = JSON.parse($('d-command-params').value || '{}'); } catch (e) { return say(`Parameters must be JSON: ${e.message}`, true); }
  try {
    const out = parse(engine.run(chosen.id, JSON.stringify(params)));
    $('d-command-output').textContent = JSON.stringify(out, null, 2)?.slice(0, 20000) ?? 'Done';
    say(`${chosen.label}: done.`);
  } catch (e) { $('d-command-output').textContent = String(e).replace(/^Error: /, ''); say(String(e).replace(/^Error: /, ''), true); }
  refresh(); renderFonts(); stylesKey = '';
};

// --- files --------------------------------------------------------------------------------

/** Saves to a location the user picks, or downloads where the API is missing. */
async function putFile(blob, suggestedName, description) {
  if (window.showSaveFilePicker) {
    try {
      const ext = suggestedName.slice(suggestedName.lastIndexOf('.'));
      const handle = await window.showSaveFilePicker({ suggestedName, types: [{ description, accept: { [blob.type]: [ext] } }] });
      const w = await handle.createWritable(); await w.write(blob); await w.close(); return true;
    } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = suggestedName; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return true;
}

async function save() {
  if (!engine) return;
  const name = `${baseName()}.docx`;
  let bytes;
  try { bytes = engine.save(name); } catch (e) { return say(String(e).replace(/^Error: /, ''), true); }
  refresh();
  if (await putFile(new Blob([bytes], { type: DOCX }), name, 'Word document')) say(`Saved ${name}.`);
  focusText();
}
async function exportAs(ext) {
  if (!engine) return;
  const name = `${baseName()}.${ext}`;
  let bytes;
  try { bytes = engine.save(name); } catch (e) { return say(String(e).replace(/^Error: /, ''), true); }
  if (await putFile(new Blob([bytes], { type: EXPORTS[ext] }), name, `${$('d-export-format').selectedOptions[0].text} file`)) say(`Exported ${name}.`);
  focusText();
}
$('d-save').onclick = save;
$('d-export').onclick = () => exportAs($('d-export-format').value);

$('d-new').onclick = () => { if (run('file.new', { template: $('d-template').value }) !== undefined) { stage.scrollTop = 0; say('New document.'); } };
$('d-open').onclick = () => $('d-file').click();
$('d-file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  let password = null;
  for (;;) {
    try { engine.open(file.name, bytes, password); break; } catch (err) {
      const msg = String(err).replace(/^Error: /, '');
      if (/password/i.test(msg) && password === null) { password = prompt(`${file.name} is password protected. Password:`); if (password) continue; }
      return say(`Couldn’t open ${file.name}: ${msg}`, true);
    }
  }
  stage.scrollTop = 0; refresh(); fit(); say(`Opened ${file.name}.`); focusText();
};
$('d-docs').onchange = e => { try { engine.activate(e.target.value); } catch (err) { say(String(err), true); } refresh(); fit(); focusText(); };
$('d-close').onclick = () => {
  if (state.dirty && !confirm(`Close ${baseName()} without saving?`)) return;
  // Closing the last document leaves a new blank one.
  if (run('file.closeDocument', { id: Number(state.doc), force: true }, { quiet: true }) !== undefined) { stage.scrollTop = 0; say('Document closed.'); }
};

stage.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
stage.addEventListener('drop', async e => {
  const file = e.dataTransfer.files[0]; if (!file || !engine) return;
  e.preventDefault();
  if (file.type.startsWith('image/')) {
    const at = pointAt(e); if (at) try { engine.run('caret.set', JSON.stringify(at)); } catch { /* keep the caret */ }
    return insertPicture(file);
  }
  const dt = new DataTransfer(); dt.items.add(file); $('d-file').files = dt.files; $('d-file').dispatchEvent(new Event('change'));
});

window.addEventListener('beforeunload', e => { if (state?.docs.some(d => d.dirty)) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('workspacechange', e => { if (e.detail === 'document') start().then(() => { fit(); focusText(); }); });

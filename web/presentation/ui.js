// Darkroom's Slides workspace. DeckCraft (./pkg, built from ../../presentation) owns the
// presentations: the model, every edit as a command, undo, the pointer tools (select, move,
// resize, rotate, draw), text editing, slide rendering and PowerPoint/PDF files. This module is
// the control surface: the ribbon, the slide rail, the slide canvas with its selection overlay,
// keyboard and mouse input, speaker notes and the slide show.
const $ = id => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const stage = $('sl-stage'), slideEl = $('sl-slide'), canvas = $('sl-canvas'), overlay = $('sl-overlay'), input = $('sl-input');
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const FONT_FILES = ['Rubik-Regular', 'Rubik-Bold', 'Rubik-Italic', 'Rubik-BoldItalic', 'Caladea-Regular', 'Caladea-Bold', 'Caladea-Italic', 'Caladea-BoldItalic',
  'LiberationMono-Regular', 'LiberationMono-Bold', 'LiberationMono-Italic', 'LiberationMono-BoldItalic'];
const THUMB_W = 168;
const CURSORS = ['nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize'];

let engine, loading, state, catalog = [], chosen = null, zoom = 'fit', scale = 1, composing = false;
let drawnKey = '', thumbKeys = [], thumbQueue = false, drag = null, lastDown = { t: 0, x: 0, y: 0, n: 0 };
let fontFamilies = new Set(), show = null;

const say = (text, bad = false) => { $('sl-status').textContent = text; $('sl-status').classList.toggle('bad', bad); };
const parse = text => (text ? JSON.parse(text) : null);
const clean = e => String(e).replace(/^Error: /, '');
const baseName = () => (state?.title || 'Presentation').replace(/\.[a-z0-9]+$/i, '');

/** Runs an engine command, then redraws. The command's result, or undefined when it failed. */
function run(id, params = {}, { focus = true, quiet = false } = {}) {
  if (!engine) return;
  try {
    const out = parse(engine.run(id, JSON.stringify(params)));
    refresh();
    if (!quiet) say(out?.warning || 'Ready');
    if (focus) focusSlide();
    return out ?? null;
  } catch (e) { say(clean(e), true); refresh(); }
}

// --- engine ---------------------------------------------------------------------------------

async function start() {
  if (engine) { layout(); return; }
  if (loading) return loading;
  $('sl-load-message').textContent = 'Loading the presentation engine…'; $('sl-retry').hidden = true;
  loading = (async () => {
    try {
      const mod = await import('./pkg/darkroom_presentation.js'); await mod.default(); engine = new mod.PresentationStudio();
      catalog = parse(engine.catalog()) || [];
      $('sl-loading').hidden = true; $('sl-editor').hidden = false;
      for (const id of ['sl-new', 'sl-open', 'sl-docs', 'sl-close', 'sl-save', 'sl-pdf', 'sl-present']) $(id).disabled = false;
      fillChoices(); renderCommands(); refresh(); layout(); focusSlide(); loadFonts();
      say('Ready — click a placeholder and start typing.');
    } catch (e) {
      engine = null; $('sl-loading').hidden = false; $('sl-editor').hidden = true;
      $('sl-load-message').textContent = 'The presentation editor could not load. Try again or check that this installation includes the presentation engine.';
      $('sl-retry').hidden = false; console.error('Presentation engine:', e);
    } finally { loading = null; }
  })(); return loading;
}
$('sl-retry').onclick = start;

/** The studio's other type families, from ../fonts, added in the background. */
async function loadFonts() {
  for (const name of FONT_FILES) {
    try {
      const r = await fetch(new URL(`../fonts/${name}.ttf`, import.meta.url));
      if (r.ok) engine.addFont(new Uint8Array(await r.arrayBuffer()));
      fontFamilies.add(name.replace(/-.*/, '').replace('LiberationMono', 'Liberation Mono'));
    } catch { /* a missing family just isn't offered */ }
  }
  renderFonts();
}

/** Templates, themes, colour and font schemes, shapes and transitions for the ribbon's lists. */
function fillChoices() {
  const opt = (sel, items) => $(sel).append(...items.map(([v, t]) => new Option(t, v)));
  const templates = parse(engine.run('file.templates', '{}'))?.templates || [];
  opt('sl-template', templates.map(t => [t.name, `${t.name} — ${t.summary}`]));
  const themes = parse(engine.run('design.themes', '{}')) || {};
  opt('sl-theme', (themes.themes || []).map(t => [t.name, t.name]));
  opt('sl-colors', (themes.colorSchemes || []).map(n => [n, n]));
  opt('sl-fonts', (themes.fontSchemes || []).map(f => [f.name, `${f.name} (${f.major} / ${f.minor})`]));
  for (const f of themes.fontSchemes || []) { fontFamilies.add(f.major); fontFamilies.add(f.minor); }
  const presets = parse(engine.run('shape.presets', '{}')) || [];
  const groups = new Map();
  for (const p of presets) { if (!groups.has(p.category)) groups.set(p.category, []); groups.get(p.category).push(p); }
  for (const [cat, list] of groups) {
    const g = document.createElement('optgroup'); g.label = cat;
    g.append(...list.map(p => new Option(p.label, p.name)));
    $('sl-shape-tool').append(g);
  }
  opt('sl-transition', (parse(engine.run('transition.list', '{}')) || []).map(t => [t.id, `${t.label}${t.category ? ` · ${t.category}` : ''}`]));
  renderFonts();
}

function renderFonts() {
  try { for (const f of parse(engine.run('font.used', '{}')) || []) fontFamilies.add(f); } catch { /* none yet */ }
  const current = state?.format?.font;
  if (current) fontFamilies.add(current);
  const names = [...fontFamilies].filter(Boolean).sort((a, b) => a.localeCompare(b));
  $('sl-font').replaceChildren(...names.map(n => new Option(n, n)));
  if (current) $('sl-font').value = current;
}

// --- state → screen ------------------------------------------------------------------------

function refresh() {
  if (!engine) return;
  state = parse(engine.state());
  layout(); drawSlide(); drawOverlay(); syncRibbon(); syncRail(); syncNotes();
  const n = state.slides;
  $('sl-info').textContent = n ? `Slide ${state.current + 1} of ${n}${state.dirty ? ' · Unsaved' : ''}` : 'No slides';
  if (state.missingFonts?.length) say(`Substituted fonts: ${state.missingFonts.slice(0, 4).join(', ')}${state.missingFonts.length > 4 ? '…' : ''}`);
}

/** Sizes the slide to the zoom (or to fit the stage). */
function layout() {
  if (!state?.size) return;
  const { w, h } = state.size;
  const avail = { w: Math.max(100, stage.clientWidth - 48), h: Math.max(80, stage.clientHeight - 48) };
  scale = zoom === 'fit' ? Math.min(avail.w / w, avail.h / h) : +zoom;
  const cw = `${Math.round(w * scale)}px`, ch = `${Math.round(h * scale)}px`;
  if (slideEl.style.width !== cw || slideEl.style.height !== ch) { slideEl.style.width = cw; slideEl.style.height = ch; drawnKey = ''; drawSlide(); }
  overlay.setAttribute('viewBox', `0 0 ${w} ${h}`);
}

/** Redraws the current slide when it, the edited text or the size changed. */
function drawSlide() {
  if (!state?.slides) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const key = `${state.uid}:${state.rev}:${state.current}:${state.text?.shape ?? ''}:${state.themeKey}:${scale}:${dpr}`;
  if (key === drawnKey) return;
  try {
    const px = engine.renderSlide(state.current, scale * dpr, true), [w, h] = engine.renderedSize();
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4), w, h), 0, 0);
    drawnKey = key;
  } catch (e) { console.error('Slide render:', e); }
}

const el = (name, attrs) => { const e = document.createElementNS(SVG, name); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const points = pts => pts.map(p => p.join(',')).join(' ');

/** Selection boxes and handles, the text caret and highlight, and drag previews, in slide points. */
function drawOverlay() {
  const px = 1 / scale, parts = [];
  for (const sh of state.shapes || []) {
    parts.push(el('polygon', { points: points(sh.corners), class: 'sl-box', 'stroke-width': 1.25 * px }));
    const [rx, ry] = sh.rotate;
    parts.push(el('circle', { cx: rx, cy: ry, r: 4.5 * px, class: 'sl-handle', 'stroke-width': px }));
    for (const [x, y] of sh.handles) parts.push(el('rect', { x: x - 4 * px, y: y - 4 * px, width: 8 * px, height: 8 * px, class: 'sl-handle', 'stroke-width': px }));
  }
  const t = state.text;
  if (t) {
    for (const quad of t.rects || []) parts.push(el('polygon', { points: points(quad), class: 'sl-highlight' }));
    if (t.caret) {
      const [[x1, y1], [x2, y2]] = t.caret;
      parts.push(el('line', { x1, y1, x2, y2, class: 'sl-caret', 'stroke-width': 1.5 * px }));
      // The hidden text field follows the caret, so input methods open beside it.
      Object.assign(input.style, { left: `${slideEl.offsetLeft + x1 * scale}px`, top: `${slideEl.offsetTop + y1 * scale}px` });
    }
  }
  if (state.marquee) { const [x, y, w, h] = state.marquee; parts.push(el('rect', { x, y, width: w, height: h, class: 'sl-marquee', 'stroke-width': px })); }
  if (state.preview) parts.push(el('polygon', { points: points(state.preview), class: 'sl-preview', 'stroke-width': 1.25 * px }));
  if (state.ink?.length > 1) parts.push(el('polyline', { points: points(state.ink), class: 'sl-ink', 'stroke-width': 2 * px }));
  if (state.path?.length > 1) parts.push(el('polyline', { points: points(state.path), class: 'sl-preview', 'stroke-width': 1.25 * px }));
  for (const [x, y] of state.sites || []) parts.push(el('circle', { cx: x, cy: y, r: 3 * px, class: 'sl-site' }));
  overlay.replaceChildren(...parts);
  // The pointer shows what a press would do there.
  const hv = state.hover, tool = state.tool?.kind;
  slideEl.style.cursor = tool && tool !== 'select' ? 'crosshair'
    : hv?.kind === 'resize' ? CURSORS[hv.handle] || 'move'
      : hv?.kind === 'rotate' ? 'grab'
        : hv?.kind === 'shape' ? (hv.text && state.text?.shape === hv.id ? 'text' : 'move') : 'default';
}

function syncRibbon() {
  const f = state.format || {};
  for (const b of document.querySelectorAll('#slides-workspace [data-slstate]')) b.setAttribute('aria-pressed', String(!!f[b.dataset.slstate]));
  const tool = state.tool?.kind || 'select';
  for (const b of document.querySelectorAll('#slides-workspace [data-sltool]')) b.setAttribute('aria-pressed', String(b.dataset.sltool === tool));
  if (tool !== 'shape') $('sl-shape-tool').value = '';
  $('sl-undo').disabled = !state.canUndo; $('sl-redo').disabled = !state.canRedo;
  $('sl-undo').title = state.undoLabel ? `Undo ${state.undoLabel} (Ctrl/Cmd+Z)` : 'Undo (Ctrl/Cmd+Z)';
  $('sl-redo').title = state.redoLabel ? `Redo ${state.redoLabel} (Ctrl/Cmd+Y)` : 'Redo (Ctrl/Cmd+Y)';
  if (document.activeElement !== $('sl-size')) $('sl-size').value = f.size ?? '';
  if (f.font && document.activeElement !== $('sl-font')) { if (!fontFamilies.has(f.font)) { fontFamilies.add(f.font); renderFonts(); } $('sl-font').value = f.font; }
  $('sl-hide').textContent = state.hidden?.[state.current] ? 'Show slide' : 'Hide slide';
  $('sl-docs').replaceChildren(...state.docs.map((d, i) => new Option(`${d.title}${d.dirty ? ' •' : ''}`, i, false, d.active)));
}

// --- slide rail -------------------------------------------------------------------------------

function syncRail() {
  const list = $('sl-thumbs');
  while (list.children.length > state.slides) list.lastChild.remove();
  while (list.children.length < state.slides) {
    const li = document.createElement('li'), b = document.createElement('button'), c = document.createElement('canvas');
    b.className = 'sl-thumb'; b.append(c); li.append(b); list.append(li);
    b.onclick = () => { const i = [...list.children].indexOf(li); if (i !== state.current) run('slide.go', { index: i }); else focusSlide(); };
  }
  [...list.children].forEach((li, i) => {
    const b = li.firstChild;
    b.setAttribute('aria-current', String(i === state.current));
    b.setAttribute('aria-label', `Slide ${i + 1}${state.hidden?.[i] ? ' (hidden)' : ''}`);
    li.classList.toggle('hidden-slide', !!state.hidden?.[i]);
    li.dataset.n = i + 1;
  });
  list.children[state.current]?.firstChild.scrollIntoView({ block: 'nearest' });
  queueThumbs();
}

/** Redraws changed thumbnails, a few per frame so a big deck doesn't freeze the page. */
function queueThumbs() {
  if (thumbQueue) return; thumbQueue = true;
  requestAnimationFrame(function step() {
    thumbQueue = false;
    if (!engine || !state) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), s = (THUMB_W / state.size.w) * dpr;
    const list = $('sl-thumbs'); let drawn = 0;
    for (let i = 0; i < state.slides && drawn < 3; i++) {
      const key = `${state.uid}:${state.keys[i]}:${state.themeKey}:${state.size.w}x${state.size.h}:${s}`;
      if (thumbKeys[i] === key || !list.children[i]) continue;
      try {
        const px = engine.renderSlide(i, s, false), [w, h] = engine.renderedSize(), c = list.children[i].firstChild.firstChild;
        c.width = w; c.height = h;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4), w, h), 0, 0);
        thumbKeys[i] = key; drawn++;
      } catch (e) { console.error('Thumbnail:', e); thumbKeys[i] = key; }
    }
    thumbKeys.length = state.slides;
    if (drawn === 3) { thumbQueue = true; requestAnimationFrame(step); }
  });
}

$('sl-rail-new').onclick = $('sl-new-slide').onclick = () => run('slide.new', { layout: $('sl-new-layout').value, at: state.current + 1 });
$('sl-rail-delete').onclick = () => {
  if (state.slides <= 1) return say('A presentation keeps at least one slide.', true);
  run('slide.delete', { index: state.current });
};
$('sl-hide').onclick = () => run('slide.hide', { index: state.current, hidden: !state.hidden?.[state.current] });

// --- speaker notes --------------------------------------------------------------------------

function syncNotes() {
  const notes = $('sl-notes');
  if (document.activeElement !== notes && notes.value !== (state.notes || '')) notes.value = state.notes || '';
}
let notesTimer = 0;
$('sl-notes').addEventListener('input', () => {
  clearTimeout(notesTimer);
  notesTimer = setTimeout(() => run('slide.notes', { text: $('sl-notes').value, coalesce: true }, { focus: false, quiet: true }), 400);
});
$('sl-notes').addEventListener('blur', () => { clearTimeout(notesTimer); if (state && $('sl-notes').value !== (state.notes || '')) run('slide.notes', { text: $('sl-notes').value, coalesce: true }, { focus: false, quiet: true }); });
$('sl-show-notes').onchange = e => { $('sl-notes').hidden = !e.target.checked; layout(); drawOverlay(); };

// --- mouse ------------------------------------------------------------------------------------

function focusSlide() { if (!$('slides-workspace').hidden && !$('sl-editor').hidden && !show) input.focus({ preventScroll: true }); }

const mods = e => ({ shift: e.shiftKey, alt: e.altKey, cmd: isMac ? e.metaKey : e.ctrlKey });
function slidePoint(e) {
  const r = slideEl.getBoundingClientRect();
  return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
}
function pointer(kind, e) {
  const { x, y } = slidePoint(e);
  try { engine.pointer(JSON.stringify({ kind, x, y, mods: mods(e), tol: 5 / scale })); }
  catch (err) { say(clean(err), true); }
}

// Pointer events carry no click count, so double and triple clicks are counted here.
slideEl.addEventListener('pointerdown', e => {
  if (!engine || !state?.slides) return;
  e.preventDefault(); focusSlide();
  if (e.button === 2) { pointer('contextClick', e); refresh(); return; }
  if (e.button !== 0) return;
  const near = e.timeStamp - lastDown.t < 500 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 5;
  lastDown = { t: e.timeStamp, x: e.clientX, y: e.clientY, n: near ? lastDown.n + 1 : 1 };
  drag = { id: e.pointerId, clicks: lastDown.n };
  slideEl.setPointerCapture(e.pointerId);
  pointer('down', e); refresh();
});
let moveFrame = 0, lastMove = null;
slideEl.addEventListener('pointermove', e => {
  if (!engine || !state?.slides) return;
  lastMove = e;
  if (moveFrame) return;
  moveFrame = requestAnimationFrame(() => {
    moveFrame = 0;
    const ev = lastMove; if (!ev) return;
    pointer(drag?.id === ev.pointerId ? 'drag' : 'move', ev);
    if (drag) refresh(); else { state = parse(engine.state()); drawOverlay(); }
  });
});
function release(e) {
  if (drag?.id !== e.pointerId) return;
  cancelAnimationFrame(moveFrame); moveFrame = 0;
  const clicks = drag.clicks; drag = null;
  pointer('up', e);
  if (clicks === 2) pointer('doubleClick', e); else if (clicks >= 3) pointer('tripleClick', e);
  refresh(); focusSlide();
}
slideEl.addEventListener('pointerup', release);
slideEl.addEventListener('pointercancel', release);
slideEl.addEventListener('contextmenu', e => e.preventDefault());
stage.addEventListener('pointerdown', e => {
  // A press beside the slide clears the selection, as in PowerPoint.
  if (e.target === stage && engine) { e.preventDefault(); run('edit.deselect'); }
});
stage.addEventListener('wheel', e => {
  if (!(e.ctrlKey || e.metaKey) || !state) return;
  e.preventDefault(); setZoom(Math.min(4, Math.max(0.1, scale * Math.exp(-e.deltaY * 0.002))));
}, { passive: false });

// --- keyboard and text input --------------------------------------------------------------------

input.addEventListener('keydown', e => {
  if (!engine || composing || e.isComposing || e.key === 'Process') return;
  const mod = isMac ? e.metaKey : e.ctrlKey, key = e.key;
  // The browser's own clipboard events carry the system clipboard.
  if (mod && !e.altKey && !e.shiftKey && ['c', 'x', 'v'].includes(key.toLowerCase())) return;
  if (mod && !e.altKey) {
    const local = { s: save, o: () => $('sl-file').click(), p: () => exportPdf() }[key.toLowerCase()];
    if (local && !e.shiftKey) { e.preventDefault(); local(); return; }
  }
  if (key === 'F5') { e.preventDefault(); present(e.shiftKey ? state.current : 0); return; }
  // A plain character is typed through the input event (keeps input methods and dead keys working).
  if (!mod && key.length === 1 && !(isMac && e.ctrlKey)) return;
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(key)) return;
  let out;
  try { out = parse(engine.key(key.length === 1 ? key.toLowerCase() : key, JSON.stringify(mods(e)))); }
  catch (err) { e.preventDefault(); say(clean(err), true); refresh(); return; }
  if (out?.handled || key === 'Tab') { e.preventDefault(); refresh(); if (out?.command) say(catalog.find(c => c.id === out.command)?.label || 'Ready'); }
});
input.addEventListener('compositionstart', () => { composing = true; });
input.addEventListener('compositionend', () => { composing = false; typeFromInput(); });
input.addEventListener('input', () => { if (!composing) typeFromInput(); });
function typeFromInput() {
  const text = input.value; input.value = '';
  if (!text || !engine) return;
  try { engine.typeText(text); } catch (e) { say(clean(e), true); }
  refresh();
}
input.addEventListener('copy', e => clip(e, 'edit.copy'));
input.addEventListener('cut', e => clip(e, 'edit.cut'));
function clip(e, id) {
  if (!engine) return;
  e.preventDefault();
  try {
    const c = parse(engine.run(id, '{}'));
    if (c?.text != null) e.clipboardData.setData('text/plain', c.text);
    if (c?.html) e.clipboardData.setData('text/html', c.html);
  } catch (err) { say(clean(err), true); }
  refresh();
}
input.addEventListener('paste', async e => {
  if (!engine) return;
  e.preventDefault();
  const picture = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
  if (picture) return insertFile(picture, 'insert.picture');
  const text = e.clipboardData.getData('text/plain'), html = e.clipboardData.getData('text/html');
  if (text || html) run('edit.paste', html ? { text, html } : { text });
});
input.addEventListener('focus', () => stage.classList.add('typing'));
input.addEventListener('blur', () => stage.classList.remove('typing'));

// --- ribbon -------------------------------------------------------------------------------

for (const tab of document.querySelectorAll('#slides-workspace [data-sltab]')) {
  tab.onclick = () => {
    for (const t of document.querySelectorAll('#slides-workspace [data-sltab]')) t.setAttribute('aria-selected', String(t === tab));
    for (const p of document.querySelectorAll('#slides-workspace [data-slpanel]')) p.hidden = p.dataset.slpanel !== tab.dataset.sltab;
    if (tab.dataset.sltab === 'commands') $('sl-command-search').focus();
    layout();
  };
}
// Ribbon buttons keep the text selection: a mousedown would take focus from the slide first.
$('slides-workspace').addEventListener('mousedown', e => { if (e.target.closest('.d-ribbon button[data-slcmd], .d-ribbon button[data-sltool], .sl-rail button')) e.preventDefault(); });
$('slides-workspace').addEventListener('click', e => {
  const b = e.target.closest('[data-slcmd]'); if (!b) return;
  run(b.dataset.slcmd, b.dataset.slparams ? JSON.parse(b.dataset.slparams) : {});
});
for (const s of document.querySelectorAll('#slides-workspace [data-slselect]')) {
  s.onchange = () => {
    if (!s.value) return;
    run(s.dataset.slselect, { [s.dataset.slkey]: 'slnumber' in s.dataset ? +s.value : s.value });
    s.value = '';
  };
}
const oneShot = (id, fn) => { $(id).onchange = e => { const v = e.target.value; if (!v) return; e.target.value = ''; fn(v); }; };
function setTool(kind) {
  try { engine.setTool(JSON.stringify(kind)); } catch (e) { return say(clean(e), true); }
  refresh(); focusSlide();
  if (kind.kind !== 'select') say('Drag on the slide to draw it. Esc returns to selecting.');
}
for (const b of document.querySelectorAll('#slides-workspace [data-sltool]')) b.onclick = () => setTool({ kind: b.dataset.sltool });
$('sl-shape-tool').onchange = e => { if (e.target.value) setTool({ kind: 'shape', preset: e.target.value }); };

$('sl-font').onchange = e => run('format.font', { family: e.target.value });
$('sl-size').onchange = e => { const v = +e.target.value; if (v > 0) run('format.size', { size: v }); };
$('sl-size').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.target.dispatchEvent(new Event('change')); } };
$('sl-color').onchange = e => run('format.color', { color: e.target.value.toUpperCase() });
$('sl-fill').onchange = e => run('shape.fill', { color: e.target.value.toUpperCase() });
$('sl-line').onchange = e => run('shape.line', { color: e.target.value.toUpperCase() });
oneShot('sl-arrange', v => v.startsWith('align:') ? run('arrange.align', { edge: v.slice(6) }) : run(v));
oneShot('sl-theme', v => run('design.theme', { name: v }));
oneShot('sl-colors', v => run('design.colors', { name: v }));
oneShot('sl-fonts', v => run('design.fonts', { name: v }));
$('sl-background').onchange = e => run('design.background', { color: e.target.value.toUpperCase() });
$('sl-background-all').onclick = () => run('design.background', { color: $('sl-background').value.toUpperCase(), all: true });
oneShot('sl-transition', v => {
  const s = +$('sl-transition-duration').value;
  run('transition.set', { kind: v, ...(s > 0 ? { duration: Math.round(s * 1000) } : {}) });
});

function renderVariants() {
  const box = $('sl-variants');
  let v; try { v = parse(engine.run('design.variants', '{}')); } catch { return; }
  const key = JSON.stringify(v);
  if (box.dataset.key === key) return; box.dataset.key = key;
  box.replaceChildren(...(v?.variants || []).map((variant, i) => {
    const b = document.createElement('button');
    b.className = 'sl-variant'; b.title = variant.name; b.setAttribute('aria-pressed', String(i === v.current));
    b.style.background = `linear-gradient(90deg, ${variant.colors.slice(4, 8).join(', ')})`;
    b.onclick = () => { run('design.variant', { index: i }); renderVariants(); };
    return b;
  }));
}
document.querySelector('#slides-workspace [data-sltab="design"]').addEventListener('click', renderVariants);

// Find and replace.
$('sl-find-go').onclick = () => {
  const text = $('sl-find').value; if (!text) return $('sl-find').focus();
  const hits = run('text.find', { text }, { focus: false, quiet: true });
  if (!hits) return;
  if (!hits.length) return say(`“${text}” wasn’t found.`);
  const next = hits.find(h => h.slide > state.current) || hits[0];
  if (next.slide !== state.current) run('slide.go', { index: next.slide }, { focus: false, quiet: true });
  say(`${hits.length} match${hits.length === 1 ? '' : 'es'}; showing slide ${next.slide + 1}.`);
};
$('sl-find').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('sl-find-go').click(); } };
$('sl-replace-all').onclick = () => {
  const text = $('sl-find').value; if (!text) return $('sl-find').focus();
  const out = run('text.replace', { text, with: $('sl-replace').value }, { focus: false, quiet: true });
  if (out) say(`Replaced ${out.replaced ?? 0} occurrence${out.replaced === 1 ? '' : 's'}.`);
};

// Insert.
$('sl-table').onclick = () => run('insert.table', { rows: Math.max(1, +$('sl-rows').value | 0), cols: Math.max(1, +$('sl-cols').value | 0) });
$('sl-picture').onclick = () => $('sl-picture-file').click();
$('sl-video').onclick = () => $('sl-video-file').click();
$('sl-picture-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) insertFile(f, 'insert.picture'); };
$('sl-video-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) insertFile(f, 'insert.video'); };
async function insertFile(file, id) {
  if (file.size > 200 * 1024 * 1024) return say(`${file.name} is too large to embed (200 MB at most).`, true);
  const data = await toBase64(file);
  if (run(id, { data, name: file.name }) !== undefined) say(`Inserted ${file.name}.`);
}
function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
$('sl-link-add').onclick = () => {
  const url = $('sl-link').value.trim();
  if (!url) { $('sl-link').focus(); return say('Type the link address first.', true); }
  if (!/^(https?:|mailto:)/i.test(url)) return say('Links must start with http://, https:// or mailto:.', true);
  run('insert.hyperlink', { url });
};
$('sl-outline').onclick = () => $('sl-outline-dialog').showModal();
$('sl-outline-dialog').addEventListener('close', () => {
  if ($('sl-outline-dialog').returnValue !== 'create') return;
  const text = $('sl-outline-text').value.replace(/^ {2}/gm, '\t');
  if (text.trim()) run('slide.fromOutline', { text });
});

// --- every command --------------------------------------------------------------------------

function renderCommands() {
  const q = $('sl-command-search').value.trim().toLowerCase();
  const where = c => (Array.isArray(c.menu) ? c.menu.join(' › ') : c.menu) || 'Commands';
  const hits = catalog.filter(c => !q || `${c.id} ${c.label} ${where(c)}`.toLowerCase().includes(q)).slice(0, 200);
  $('sl-command-results').replaceChildren(...hits.map(c => {
    const b = document.createElement('button'); b.className = 'd-command'; b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(c.id === chosen?.id));
    b.innerHTML = '<strong></strong><small></small>';
    b.firstChild.textContent = c.label; b.lastChild.textContent = `${where(c)} · ${c.id}`;
    b.onclick = () => choose(c);
    return b;
  }));
}
function choose(c) {
  chosen = c; renderCommands();
  const info = $('sl-command-info'); info.replaceChildren();
  const h = document.createElement('strong'); h.textContent = `${c.label} — ${c.id}`;
  const where = document.createElement('p');
  where.textContent = [Array.isArray(c.menu) ? c.menu.join(' › ') : c.menu, c.shortcut && `Shortcut: ${c.shortcut.replace(/Cmd/g, isMac ? '⌘' : 'Ctrl')}`].filter(Boolean).join(' · ');
  const params = document.createElement('code'); params.textContent = c.params || '{}';
  info.append(h, where, params);
  $('sl-command-params').value = '{}'; $('sl-command-run').disabled = false; $('sl-command-output').textContent = '';
}
$('sl-command-search').oninput = renderCommands;
$('sl-command-search').onkeydown = e => { if (e.key === 'Enter') $('sl-command-results').firstChild?.click(); };
$('sl-command-run').onclick = () => {
  if (!chosen) return;
  let params;
  try { params = JSON.parse($('sl-command-params').value || '{}'); } catch (e) { return say(`Parameters must be JSON: ${e.message}`, true); }
  try {
    const out = parse(engine.run(chosen.id, JSON.stringify(params)));
    $('sl-command-output').textContent = JSON.stringify(out, null, 2)?.slice(0, 20000) ?? 'Done';
    say(`${chosen.label}: done.`);
  } catch (e) { $('sl-command-output').textContent = clean(e); say(clean(e), true); }
  refresh();
};

// --- zoom -----------------------------------------------------------------------------------

function setZoom(z) {
  zoom = z;
  const sel = $('sl-zoom'), preset = [...sel.options].find(o => o.value === String(z));
  if (preset) sel.value = preset.value;
  else { const o = sel.querySelector('[data-custom]') || sel.appendChild(Object.assign(new Option('', ''), { hidden: true })); o.dataset.custom = '1'; o.value = String(z); o.textContent = `${Math.round(z * 100)}%`; sel.value = o.value; }
  layout(); drawOverlay();
}
$('sl-zoom').onchange = e => { setZoom(e.target.value === 'fit' ? 'fit' : +e.target.value); focusSlide(); };
new ResizeObserver(() => { if (state && !$('slides-workspace').hidden) { layout(); drawOverlay(); } }).observe(stage);

// --- slide show ---------------------------------------------------------------------------

/** Full-screen slide show from slide `from`, skipping hidden slides. Transitions show as a fade. */
async function present(from = 0) {
  if (!engine || !state?.slides) return;
  const order = [...Array(state.slides).keys()].filter(i => !state.hidden?.[i] || i === from);
  if (!order.length) return say('Every slide is hidden.', true);
  show = { order, at: Math.max(0, order.indexOf(from)), front: $('sl-show-a'), back: $('sl-show-b') };
  $('sl-show').hidden = false;
  try { await $('sl-show').requestFullscreen?.(); } catch { /* the overlay still covers the window */ }
  showSlide(false);
}
function transitionMs(index) {
  try {
    const t = parse(engine.run('slide.inspect', JSON.stringify({ index })))?.transition;
    if (!t || t.kind === 'none' || t.kind === 'cut') return 0;
    return Math.min(1500, Math.max(200, t.duration ?? 700));
  } catch { return 0; }
}
function showSlide(animate = true) {
  const { order, at } = show, index = order[at];
  const box = $('sl-show'), w = box.clientWidth || innerWidth, h = box.clientHeight || innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2), s = Math.min(w / state.size.w, h / state.size.h);
  const c = show.back;
  try {
    const px = engine.renderSlide(index, s * dpr, false), [pw, ph] = engine.renderedSize();
    c.width = pw; c.height = ph; c.style.width = `${pw / dpr}px`; c.style.height = `${ph / dpr}px`;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, pw * ph * 4), pw, ph), 0, 0);
  } catch (e) { console.error('Slide show:', e); }
  const ms = animate ? transitionMs(index) : 0;
  c.style.transition = ms ? `opacity ${ms}ms ease` : 'none';
  show.front.style.transition = 'none';
  c.style.zIndex = 2; show.front.style.zIndex = 1;
  c.style.opacity = 0; void c.offsetWidth; c.style.opacity = 1;
  [show.front, show.back] = [c, show.front];
}
function step(by) {
  if (!show) return;
  const next = show.at + by;
  if (next < 0) return;
  if (next >= show.order.length) return endShow();
  show.at = next; showSlide(true);
}
function endShow() {
  if (!show) return;
  const index = show.order[show.at];
  show = null; $('sl-show').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (index !== state.current) run('slide.go', { index }); else focusSlide();
}
document.addEventListener('keydown', e => {
  if (!show) return;
  const k = e.key;
  if ([' ', 'ArrowRight', 'ArrowDown', 'PageDown', 'Enter', 'n'].includes(k)) { e.preventDefault(); step(1); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(k)) { e.preventDefault(); step(-1); }
  else if (k === 'Home') { e.preventDefault(); show.at = 0; showSlide(false); }
  else if (k === 'End') { e.preventDefault(); show.at = show.order.length - 1; showSlide(false); }
  else if (k === 'Escape') { e.preventDefault(); endShow(); }
}, true);
$('sl-show').addEventListener('click', () => step(1));
$('sl-show').addEventListener('contextmenu', e => { e.preventDefault(); step(-1); });
document.addEventListener('fullscreenchange', () => { if (show && !document.fullscreenElement) endShow(); });
$('sl-present').onclick = $('sl-present-current').onclick = () => present(state.current);
$('sl-present-start').onclick = () => present(0);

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
  const name = `${baseName()}.pptx`;
  let bytes;
  try { bytes = engine.save(name, 'pptx'); } catch (e) { return say(clean(e), true); }
  refresh();
  if (await putFile(new Blob([bytes], { type: PPTX }), name, 'PowerPoint presentation')) say(`Saved ${name}.`);
  focusSlide();
}
async function exportPdf() {
  if (!engine) return;
  const name = `${baseName()}.pdf`;
  let bytes;
  try { bytes = engine.save(name, 'pdf'); } catch (e) { return say(clean(e), true); }
  if (await putFile(new Blob([bytes], { type: 'application/pdf' }), name, 'PDF document')) say(`Exported ${name}.`);
  focusSlide();
}
$('sl-save').onclick = save;
$('sl-pdf').onclick = exportPdf;

$('sl-new').onclick = () => {
  const template = $('sl-template').value;
  if (run('file.new', template ? { template } : {}) !== undefined) { thumbKeys = []; say(template ? `New presentation from ${template}.` : 'New presentation.'); }
};
$('sl-open').onclick = () => $('sl-file').click();
$('sl-file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  say(`Opening ${file.name}…`);
  try {
    const out = parse(engine.open(file.name, new Uint8Array(await file.arrayBuffer())));
    thumbKeys = []; refresh(); renderFonts();
    const lost = out?.lostSlides ? ` ${out.lostSlides} slide${out.lostSlides === 1 ? '' : 's'} could not be read.` : '';
    say(`Opened ${file.name}.${lost}`, !!out?.lostSlides);
  } catch (err) { say(`Couldn’t open ${file.name}: ${clean(err)}`, true); }
  focusSlide();
};
$('sl-docs').onchange = e => { try { engine.activate(+e.target.value); } catch (err) { say(clean(err), true); } thumbKeys = []; refresh(); focusSlide(); };
$('sl-close').onclick = () => {
  if (state.dirty && !confirm(`Close ${baseName()} without saving?`)) return;
  engine.close(); thumbKeys = []; refresh(); say('Presentation closed.'); focusSlide();
};

slideEl.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
stage.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
stage.addEventListener('drop', e => {
  const file = e.dataTransfer.files[0]; if (!file || !engine) return;
  e.preventDefault();
  if (file.type.startsWith('image/')) return insertFile(file, 'insert.picture');
  if (file.type.startsWith('video/')) return insertFile(file, 'insert.video');
  const dt = new DataTransfer(); dt.items.add(file); $('sl-file').files = dt.files; $('sl-file').dispatchEvent(new Event('change'));
});

window.addEventListener('beforeunload', e => { if (state?.docs?.some(d => d.dirty)) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('workspacechange', e => { if (e.detail === 'slides') start().then(() => { layout(); drawOverlay(); focusSlide(); }); else if (show) endShow(); });

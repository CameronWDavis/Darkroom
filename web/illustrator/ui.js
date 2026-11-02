// Darkroom's Illustrator workspace. Vectorcraft (./pkg, built from ../../illustrator) owns the
// editable document: geometry, hit testing, text, booleans, undo history and every file
// encoder. This module is the control surface: tools, panels and an SVG overlay for handles.
// The artwork itself is previewed as an SVG image, so imported markup never enters the DOM.
const $ = id => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const stage = $('i-stage'), board = $('i-board'), overlay = $('i-overlay');
const FONT_FILES = ['Rubik-Regular', 'Rubik-Bold', 'Rubik-Italic', 'Rubik-BoldItalic', 'Caladea-Regular', 'Caladea-Bold', 'Caladea-Italic', 'Caladea-BoldItalic',
  'LiberationMono-Regular', 'LiberationMono-Bold', 'LiberationMono-Italic', 'LiberationMono-BoldItalic'];
const SWATCHES = ['#000000', '#ffffff', '#4d4d4d', '#a6a6a6', '#e23b3b', '#f08a24', '#f5c518', '#3fae5a', '#2bb5a6', '#2f80ed', '#5b4bdb', '#b44fd6', '#e95ca0', '#73b9b0', '#263b50', '#c7a5e9'];
const SNAP_PX = 6;

let engine, loading, snapshot, state, tool = 'select', zoom = 1, gesture = null, pen = [];
let imageUrl, paintRevision = '', frame = 0, boardIndex = 0, spaceDown = false, snapLines = [];
let artboard = { x: 0, y: 0, width: 960, height: 640 };
let direct = null; // { id, subpaths, sel: Set('subpath:anchor') } for the Direct Selection tool

const say = (text, bad = false) => { $('i-status').textContent = text; $('i-status').classList.toggle('bad', bad); };
const exec = (command, params = {}) => JSON.parse(engine.execute(command, JSON.stringify(params)));
const flatten = nodes => (nodes || []).flatMap(n => [n, ...flatten(n.children)]);
const selected = () => state?.selection || [];
const nodeOf = id => flatten(state?.layers).find(n => n.id === id);
const hex = c => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : null);

/** Runs an engine command, then redraws. Returns false (and says why) when it fails. */
function run(command, params = {}, fit = false) {
  if (!engine) return false;
  try {
    const result = exec(command, params);
    refresh(fit);
    say(result?.warning || result?.warnings?.join(' • ') || 'Ready');
    return true;
  } catch (e) { say(String(e), true); return false; }
}
/** Several commands as one undo step. */
const batch = (label, commands) => run('command.batch', { label, commands: commands.map(([command, params = {}]) => ({ command, params })) });

// --- engine ---------------------------------------------------------------------------------

async function start() {
  if (engine) { layout(); return; }
  if (loading) return loading;
  $('i-load-message').textContent = 'Loading the vector engine…'; $('i-retry').hidden = true;
  loading = (async () => {
    try {
      const mod = await import('./pkg/darkroom_illustrator.js'); await mod.default(); engine = new mod.IllustratorStudio();
      exec('file.new', { name: 'Untitled artwork', width: 960, height: 640, units: 'Points', colorMode: 'rgb' });
      exec('paint.setFill', { color: $('i-fill').value }); exec('paint.setStroke', { none: true });
      $('i-loading').hidden = true; $('i-editor').hidden = false;
      for (const id of ['i-save', 'i-export', 'i-place', 'i-close', 'i-to-image']) $(id).disabled = false;
      renderSwatches(); refresh(true); loadFonts();
    } catch (e) {
      engine = null; $('i-loading').hidden = false; $('i-editor').hidden = true;
      for (const id of ['i-save', 'i-export', 'i-place', 'i-close', 'i-to-image']) $(id).disabled = true;
      $('i-load-message').textContent = 'The vector editor could not load. Try again or check that this installation includes the Illustrator engine.';
      $('i-retry').hidden = false; console.error('Illustrator engine:', e);
    } finally { loading = null; }
  })(); return loading;
}

/** The studio's other type families, from ../fonts, added in the background. */
async function loadFonts() {
  for (const name of FONT_FILES) {
    try {
      const r = await fetch(new URL(`../fonts/${name}.ttf`, import.meta.url));
      if (r.ok) engine.add_font(new Uint8Array(await r.arrayBuffer()));
    } catch { /* a missing family just isn't offered */ }
  }
  renderFonts();
}
function renderFonts() {
  let families = ['Lato'];
  try { families = exec('text.fontList').families; } catch {}
  const current = $('i-font').value;
  $('i-font').replaceChildren(...families.map(f => new Option(f, f)));
  $('i-font').value = families.includes(current) ? current : families.includes('Lato') ? 'Lato' : families[0];
  renderStyles();
}
function renderStyles(want) {
  let styles = ['Regular'];
  try { styles = exec('text.fontList', { family: $('i-font').value }).styles; } catch {}
  const keep = want || $('i-font-style').value;
  $('i-font-style').replaceChildren(...styles.map(s => new Option(s, s)));
  $('i-font-style').value = styles.includes(keep) ? keep : styles.includes('Regular') ? 'Regular' : styles[0];
}

// --- state and drawing ------------------------------------------------------------------------

function refresh(fit = false) {
  snapshot = JSON.parse(engine.state());
  if (!snapshot.document) { exec('file.new', { name: 'Untitled artwork', width: 960, height: 640, colorMode: 'rgb' }); snapshot = JSON.parse(engine.state()); fit = true; }
  if (state?.uid !== snapshot.document.uid) { boardIndex = 0; direct = null; }
  state = snapshot.document;
  boardIndex = Math.min(boardIndex, state.artboards.length - 1); artboard = state.artboards[boardIndex];
  $('i-artboards').replaceChildren(...state.artboards.map((b, i) => Object.assign(new Option(b.name, i), { selected: i === boardIndex })));
  $('i-docs').replaceChildren(...snapshot.documents.map(d => Object.assign(new Option(d.title + (d.dirty ? ' •' : ''), d.index), { selected: d.index === snapshot.active })));
  $('i-undo').disabled = !state.history.length; $('i-redo').disabled = !state.redo.length;
  $('i-undo').title = state.history.length ? `Undo ${state.history.at(-1)} (Ctrl/Cmd+Z)` : 'Undo (Ctrl/Cmd+Z)';
  $('i-dimensions').textContent = `${Math.round(artboard.width)} × ${Math.round(artboard.height)} pt`;
  syncPanels();
  renderLayers();
  if (direct) reloadDirect();
  if (fit) fitView(); else layout();
  const revision = `${state.uid}:${state.revision}:${artboard.x}:${artboard.y}:${artboard.width}:${artboard.height}`;
  if (revision !== paintRevision) { paintRevision = revision; renderArtwork(); }
  drawOverlay();
}

function syncPanels() {
  const nodes = flatten(state.layers), one = selected().length === 1 ? nodes.find(n => n.id === selected()[0]) : null;
  $('i-selection-label').textContent = one ? one.name : selected().length ? `${selected().length} objects selected` : 'New object style';
  const paint = one || state.paint;
  $('i-fill-style').value = /radial/i.test(paint.fill) ? 'radial' : /linear/i.test(paint.fill) ? 'linear' : 'solid';
  if (hex(paint.fill)) $('i-fill').value = paint.fill;
  if (hex(paint.stroke)) $('i-stroke').value = paint.stroke;
  $('i-no-fill').checked = /^none$/i.test(paint.fill || ''); $('i-no-stroke').checked = /^none$/i.test(paint.stroke || '');
  $('i-stroke-width').value = paint.strokeWidth ?? 2; $('i-opacity').value = Math.round((one?.opacity ?? 1) * 100);
  $('i-blend').value = one?.blend || 'Normal';
  const so = one?.strokeOptions;
  if (so) {
    $('i-cap').value = so.cap; $('i-join').value = so.join; $('i-dashed').checked = !!so.dash?.length;
    if (so.dash?.length) $('i-dash').value = so.dash[0];
    $('i-arrow-start').value = so.startArrow || ''; $('i-arrow-end').value = so.endArrow || '';
  }
  for (const key of ['x', 'y', 'width', 'height']) { const el = $(`i-${key}`); el.disabled = !state.selectionBounds; el.value = state.selectionBounds ? Number(state.selectionBounds[key].toFixed(2)) : ''; }
  if (one?.kind === 'Type') {
    $('i-text').value = one.text || '';
    if (one.font && [...$('i-font').options].some(o => o.value === one.font)) { $('i-font').value = one.font; renderStyles(one.style); }
    if (one.size) $('i-font-size').value = Math.round(one.size * 100) / 100;
  }
  $('i-update-text').disabled = $('i-outlines').disabled = one?.kind !== 'Type';
  const none = !selected().length, few = selected().length < 2;
  for (const id of ['rotate', 'rotate-by', 'duplicate', 'front', 'back', 'forward', 'backward', 'flip-h', 'flip-v', 'group', 'ungroup', 'delete', 'expand', 'simplify', 'outline-stroke', 'offset', 'lock', 'hide', 'unclip', 'uncompound']) $(`i-${id}`).disabled = none;
  for (const id of ['unite', 'subtract', 'intersect', 'exclude', 'divide', 'clip', 'compound']) $(`i-${id}`).disabled = few;
  $('i-dist-h').disabled = $('i-dist-v').disabled = selected().length < 3;
  for (const b of document.querySelectorAll('[data-ialign]')) b.disabled = none;
  const layer = state.layers.find(l => l.id === state.currentLayer) || state.layers[0];
  if (document.activeElement !== $('i-layer-name')) $('i-layer-name').value = layer?.name || '';
  const i = state.layers.indexOf(layer);
  $('i-layer-up').disabled = i <= 0; $('i-layer-down').disabled = i < 0 || i >= state.layers.length - 1;
  $('i-layer-delete').disabled = state.layers.length < 2;
  if (document.activeElement !== $('i-ab-name')) $('i-ab-name').value = artboard.name;
  $('i-ab-width').value = Math.round(artboard.width); $('i-ab-height').value = Math.round(artboard.height);
  $('i-ab-delete').disabled = state.artboards.length < 2;
}

function renderArtwork() {
  const result = exec('document.serialize', { format: 'svg', artboard: boardIndex, outlineText: true, preserveEditing: false, images: 'embed', useArtboards: true });
  const text = result.text || result.files?.[boardIndex]?.text || result.files?.[0]?.text;
  if (!text) throw new Error('The vector engine did not return an SVG preview.');
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })), old = imageUrl; imageUrl = url;
  $('i-art').onload = () => { if (old) URL.revokeObjectURL(old); }; $('i-art').src = url;
}

function renderLayers() {
  const fragment = document.createDocumentFragment();
  const rows = (nodes, depth = 0) => {
    for (const n of nodes || []) {
      const row = document.createElement('div'); row.className = 'i-layer'; row.style.paddingLeft = `${depth * 12}px`; row.dataset.id = n.id;
      if (n.kind === 'Layer' && n.id === state.currentLayer) row.classList.add('current');
      const visible = document.createElement('button'); visible.className = 'btn sm'; visible.textContent = n.visible ? '◉' : '○';
      visible.title = n.visible ? 'Hide' : 'Show'; visible.setAttribute('aria-label', `${visible.title}: ${n.name}`);
      visible.onclick = () => run('layer.setProps', { id: n.id, visible: !n.visible });
      const select = document.createElement('button'); select.className = 'btn sm i-layer-name'; select.textContent = n.name; select.title = n.kind;
      select.setAttribute('aria-pressed', String(selected().includes(n.id)));
      select.onclick = e => run(n.kind === 'Layer' ? 'layer.target' : e.shiftKey ? 'select.toggle' : 'select.set', n.kind === 'Layer' ? { id: n.id, add: e.shiftKey } : e.shiftKey ? { id: n.id } : { ids: [n.id] });
      const lock = document.createElement('button'); lock.className = 'btn sm'; lock.textContent = n.locked ? '▣' : '◇';
      lock.setAttribute('aria-label', `${n.locked ? 'Unlock' : 'Lock'}: ${n.name}`);
      lock.onclick = () => run('layer.setProps', { id: n.id, locked: !n.locked });
      row.append(visible, select, lock); fragment.append(row); rows(n.children, depth + 1);
    }
  };
  rows(state.layers); $('i-layers').replaceChildren(fragment);
}

function renderSwatches() {
  const none = document.createElement('button'); none.className = 'i-swatch none'; none.title = 'None (Shift: no stroke)'; none.setAttribute('aria-label', 'No colour');
  none.onclick = e => paintWith(e.shiftKey ? 'stroke' : 'fill', null);
  $('i-swatches').replaceChildren(none, ...SWATCHES.map(c => {
    const b = document.createElement('button'); b.className = 'i-swatch'; b.style.background = c; b.title = `${c} (Shift: stroke)`; b.setAttribute('aria-label', c);
    b.onclick = e => paintWith(e.shiftKey ? 'stroke' : 'fill', c); return b;
  }));
}
function paintWith(part, color) {
  $(`i-no-${part}`).checked = !color;
  if (color) $(`i-${part}`).value = color;
  if (part === 'fill' && color) $('i-fill-style').value = 'solid';
  run(part === 'fill' ? 'paint.setFill' : 'paint.setStroke', color ? { color } : { none: true });
}

// --- view ---------------------------------------------------------------------------------------

function layout() {
  if (!state) return;
  board.style.width = `${artboard.width * zoom}px`; board.style.height = `${artboard.height * zoom}px`;
  overlay.setAttribute('viewBox', `${artboard.x} ${artboard.y} ${artboard.width} ${artboard.height}`);
  $('i-zoom').value = `${Math.round(zoom * 100)}%`;
}
function fitView() {
  zoom = Math.min(2, Math.max(.05, Math.min((stage.clientWidth - 80) / artboard.width, (stage.clientHeight - 80) / artboard.height)));
  layout(); stage.scrollLeft = stage.scrollTop = 0;
}
/** Zooms about a screen point (the stage centre by default), keeping it in place. */
function zoomBy(factor, at) {
  const r = stage.getBoundingClientRect(), ax = at ? at.x - r.left : stage.clientWidth / 2, ay = at ? at.y - r.top : stage.clientHeight / 2;
  const fx = (stage.scrollLeft + ax) / zoom, fy = (stage.scrollTop + ay) / zoom;
  zoom = Math.min(16, Math.max(.05, zoom * factor)); layout();
  stage.scrollLeft = fx * zoom - ax; stage.scrollTop = fy * zoom - ay; drawOverlay();
}
const point = e => { const r = board.getBoundingClientRect(); return { x: artboard.x + (e.clientX - r.left) / zoom, y: artboard.y + (e.clientY - r.top) / zoom }; };
function element(name, attrs) { const el = document.createElementNS(SVG, name); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; }
function box(a, b, square = false) {
  let dx = b.x - a.x, dy = b.y - a.y;
  if (square) { const d = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * d; dy = Math.sign(dy || 1) * d; }
  return { x: Math.min(a.x, a.x + dx), y: Math.min(a.y, a.y + dy), width: Math.abs(dx), height: Math.abs(dy) };
}
/** Line ends constrained to 45° steps with Shift. */
function lineEnd(a, b, constrain) {
  if (!constrain) return b;
  const ang = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
}
function penData(anchors, closed = false) {
  if (!anchors.length) return '';
  let d = `M${anchors[0].x},${anchors[0].y}`;
  const segment = (a, b) => (a.out || b.in ? ` C${(a.out || [a.x, a.y]).join(',')} ${(b.in || [b.x, b.y]).join(',')} ${b.x},${b.y}` : ` L${b.x},${b.y}`);
  for (let i = 1; i < anchors.length; i++) d += segment(anchors[i - 1], anchors[i]);
  if (closed) d += segment(anchors.at(-1), anchors[0]) + ' Z';
  return d;
}
/** Regular polygon or star outline for previews, as the engine draws it (first point up). */
function starPoints(c, r1, r2, n) {
  const pts = [], step = Math.PI / n;
  for (let k = 0; k < (r2 == null ? n : 2 * n); k++) {
    const r = r2 == null || k % 2 === 0 ? r1 : r2, a = -Math.PI / 2 + (r2 == null ? 2 * step : step) * k;
    pts.push(`${c.x + r * Math.cos(a)},${c.y + r * Math.sin(a)}`);
  }
  return pts.join(' ');
}
const rotateHandle = b => ({ x: b.x + b.width / 2, y: b.y - 24 / zoom });

function drawOverlay() {
  if (!state) return;
  const nodes = [], line = { stroke: '#7754c2', 'stroke-width': 1.5 / zoom, fill: 'none' };
  let b = state.selectionBounds;
  if (gesture?.kind === 'move' && b) b = { ...b, x: b.x + gesture.dx, y: b.y + gesture.dy };
  if (gesture?.kind === 'resize') b = gesture.bounds;
  if (b && tool === 'select') {
    if (gesture?.kind === 'rotate') {
      const c = gesture.center, a = gesture.angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
      const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x + b.width, b.y + b.height], [b.x, b.y + b.height]].map(([x, y]) => `${c.x + (x - c.x) * cos - (y - c.y) * sin},${c.y + (x - c.x) * sin + (y - c.y) * cos}`);
      nodes.push(element('polygon', { points: pts.join(' '), ...line, 'stroke-dasharray': `${4 / zoom} ${3 / zoom}` }));
    } else {
      nodes.push(element('rect', { ...b, ...line }));
      for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x + b.width, b.y + b.height], [b.x, b.y + b.height]]) nodes.push(element('rect', { x: x - 4 / zoom, y: y - 4 / zoom, width: 8 / zoom, height: 8 / zoom, ...line, fill: 'white', 'data-handle': `${x},${y}` }));
      const h = rotateHandle(b);
      nodes.push(element('line', { x1: h.x, y1: b.y, x2: h.x, y2: h.y, ...line }), element('circle', { cx: h.x, cy: h.y, r: 4.5 / zoom, ...line, fill: 'white', 'data-rotate': '1' }));
    }
  }
  if (gesture && ['rectangle', 'ellipse', 'marquee'].includes(gesture.kind)) {
    const r = box(gesture.start, gesture.end, gesture.square);
    nodes.push(gesture.kind === 'ellipse'
      ? element('ellipse', { cx: r.x + r.width / 2, cy: r.y + r.height / 2, rx: r.width / 2, ry: r.height / 2, ...line })
      : element('rect', { ...r, ...line, ...(gesture.kind === 'rectangle' ? { rx: Number($('i-radius').value) || 0 } : { 'stroke-dasharray': `${4 / zoom} ${3 / zoom}` }) }));
  }
  if (gesture?.kind === 'line') { const e = lineEnd(gesture.start, gesture.end, gesture.square); nodes.push(element('line', { x1: gesture.start.x, y1: gesture.start.y, x2: e.x, y2: e.y, ...line })); }
  if (gesture && (gesture.kind === 'polygon' || gesture.kind === 'star')) {
    const r = Math.hypot(gesture.end.x - gesture.start.x, gesture.end.y - gesture.start.y);
    nodes.push(element('polygon', { points: gesture.kind === 'polygon' ? starPoints(gesture.start, r, null, Number($('i-sides').value) || 6) : starPoints(gesture.start, r, r * (Number($('i-inner').value) || 45) / 100, Number($('i-points').value) || 5), ...line }));
  }
  const anchors = gesture?.kind === 'pencil' ? gesture.points : pen;
  if (anchors.length) {
    nodes.push(element('path', { d: penData(anchors), ...line }));
    for (const a of anchors) { nodes.push(element('circle', { cx: a.x, cy: a.y, r: 3 / zoom, fill: '#7754c2' })); if (a.out) nodes.push(element('line', { x1: a.in[0], y1: a.in[1], x2: a.out[0], y2: a.out[1], ...line })); }
  }
  if (tool === 'direct' && direct) drawDirect(nodes, line);
  for (const s of snapLines) nodes.push(s.axis === 'x'
    ? element('line', { x1: s.pos, y1: artboard.y - 1e4, x2: s.pos, y2: artboard.y + 1e4, stroke: '#ff4fd8', 'stroke-width': 1 / zoom })
    : element('line', { x1: artboard.x - 1e4, y1: s.pos, x2: artboard.x + 1e4, y2: s.pos, stroke: '#ff4fd8', 'stroke-width': 1 / zoom }));
  overlay.replaceChildren(...nodes);
}

// --- direct selection ------------------------------------------------------------------------------

function reloadDirect() {
  try {
    const sp = exec('document.node', { id: direct.id })?.kind?.path?.subpaths;
    if (!sp) { direct = null; return; }
    direct.subpaths = sp;
    for (const key of [...direct.sel]) { const [s, i] = key.split(':').map(Number); if (!sp[s]?.anchors[i]) direct.sel.delete(key); }
  } catch { direct = null; }
}
function pickDirect(id) {
  direct = { id, subpaths: [], sel: new Set() }; reloadDirect();
  if (!direct) { say('Direct Selection edits paths and shapes. Use Create outlines to edit text.', true); return false; }
  return true;
}
/** Anchor positions with a pending drag applied, for drawing. */
function anchorAt(s, i) {
  const a = direct.subpaths[s].anchors[i], g = gesture;
  const moved = g?.kind === 'anchors' && direct.sel.has(`${s}:${i}`), dx = moved ? g.end.x - g.start.x : 0, dy = moved ? g.end.y - g.start.y : 0;
  const shift = p => p && [p[0] + dx, p[1] + dy];
  let { in: hin, out: hout } = a;
  if (g?.kind === 'handle' && g.s === s && g.i === i) {
    const p = [g.end.x, g.end.y], mirror = [2 * a.p[0] - p[0], 2 * a.p[1] - p[1]];
    if (g.which === 'in') { hin = p; if (!g.independent && hout) hout = mirror; } else { hout = p; if (!g.independent && hin) hin = mirror; }
  }
  return { p: shift(a.p), in: shift(hin), out: shift(hout) };
}
function drawDirect(nodes, line) {
  for (let s = 0; s < direct.subpaths.length; s++) {
    const sp = direct.subpaths[s], n = sp.anchors.length;
    const pts = sp.anchors.map((_, i) => anchorAt(s, i));
    let d = '';
    pts.forEach((a, i) => {
      if (!i) { d = `M${a.p}`; return; }
      const b = pts[i - 1]; d += b.out || a.in ? ` C${b.out || b.p} ${a.in || a.p} ${a.p}` : ` L${a.p}`;
    });
    if (sp.closed && n > 1) { const a = pts[0], b = pts[n - 1]; d += (b.out || a.in ? ` C${b.out || b.p} ${a.in || a.p} ${a.p}` : ` L${a.p}`) + ' Z'; }
    nodes.push(element('path', { d, ...line }));
    pts.forEach((a, i) => {
      const on = direct.sel.has(`${s}:${i}`);
      if (on) for (const which of ['in', 'out']) if (a[which]) {
        nodes.push(element('line', { x1: a.p[0], y1: a.p[1], x2: a[which][0], y2: a[which][1], ...line, 'stroke-width': 1 / zoom }));
        nodes.push(element('circle', { cx: a[which][0], cy: a[which][1], r: 3.5 / zoom, fill: '#7754c2' }));
      }
      nodes.push(element('rect', { x: a.p[0] - 3.5 / zoom, y: a.p[1] - 3.5 / zoom, width: 7 / zoom, height: 7 / zoom, fill: on ? '#7754c2' : 'white', stroke: '#7754c2', 'stroke-width': 1.2 / zoom }));
    });
  }
}
/** The anchor or handle under a point: {type: 'anchor'|'handle', s, i, which?}. */
function directTarget(p) {
  const near = q => q && Math.hypot(q[0] - p.x, q[1] - p.y) * zoom < 7;
  for (const key of direct.sel) {
    const [s, i] = key.split(':').map(Number), a = direct.subpaths[s]?.anchors[i];
    for (const which of ['in', 'out']) if (near(a?.[which])) return { type: 'handle', s, i, which };
  }
  for (let s = 0; s < direct.subpaths.length; s++) for (let i = 0; i < direct.subpaths[s].anchors.length; i++) if (near(direct.subpaths[s].anchors[i].p)) return { type: 'anchor', s, i };
  return null;
}
/** The nearest point on a segment of the path, for Alt-click Add Anchor Point. */
function segmentAt(p) {
  let best = null;
  direct.subpaths.forEach((sp, s) => {
    const n = sp.anchors.length, count = sp.closed ? n : n - 1;
    for (let seg = 0; seg < count; seg++) {
      const a = sp.anchors[seg], b = sp.anchors[(seg + 1) % n];
      const p0 = a.p, p1 = a.out || a.p, p2 = b.in || b.p, p3 = b.p;
      for (let k = 1; k < 32; k++) {
        const t = k / 32, u = 1 - t;
        const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
        const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
        const d = Math.hypot(x - p.x, y - p.y) * zoom;
        if (d < 7 && (!best || d < best.d)) best = { s, segment: seg, t, d };
      }
    }
  });
  return best;
}
function directDelete() {
  if (!direct?.sel.size) return false;
  const anchors = [...direct.sel].map(k => k.split(':').map(Number));
  batch('Delete anchor points', [['select.anchors', { id: direct.id, anchors, mode: 'set' }], ['path.deleteAnchors']]);
  direct.sel.clear(); return true;
}

// --- snapping ----------------------------------------------------------------------------------------

/** Where a moved selection may snap: artboard edges and centre, and other objects' bounds. */
function snapTargets() {
  const xs = [artboard.x, artboard.x + artboard.width / 2, artboard.x + artboard.width], ys = [artboard.y, artboard.y + artboard.height / 2, artboard.y + artboard.height];
  const skip = new Set(selected());
  for (const layer of state.layers) for (const n of layer.children || []) {
    if (skip.has(n.id) || !n.visible || !n.bounds) continue;
    const b = n.bounds; xs.push(b.x, b.x + b.width / 2, b.x + b.width); ys.push(b.y, b.y + b.height / 2, b.y + b.height);
  }
  return { xs, ys };
}
function snapMove(b, dx, dy, targets) {
  snapLines = [];
  const tol = SNAP_PX / zoom, out = { dx, dy };
  for (const [axis, key, edges, list] of [['x', 'dx', [b.x, b.x + b.width / 2, b.x + b.width], targets.xs], ['y', 'dy', [b.y, b.y + b.height / 2, b.y + b.height], targets.ys]]) {
    let best = null;
    for (const v of edges) for (const t of list) { const diff = t - (v + out[key]); if (Math.abs(diff) <= tol && (!best || Math.abs(diff) < Math.abs(best.diff))) best = { diff, t }; }
    if (best) { out[key] += best.diff; snapLines.push({ axis, pos: best.t }); }
  }
  return out;
}

// --- tools -------------------------------------------------------------------------------------------------

const HINTS = {
  pen: 'Click anchors; drag for curves. Enter finishes, Escape cancels, click the first point to close.',
  direct: 'Click a path, then drag points or handles. Shift-click adds points; Alt-click converts a point or adds one on a segment.',
  eyedropper: 'Click an object to copy its fill and stroke to the selection.',
  polygon: 'Drag from the centre. Set the number of sides under Shapes.',
  star: 'Drag from the centre. Set points and inner radius under Shapes.',
};
function setTool(next) {
  if (pen.length > 1) finishPen();
  gesture = null; pen = []; snapLines = []; tool = next;
  if (next !== 'direct') direct = null;
  else if (selected().length === 1 && nodeOf(selected()[0])?.kind !== 'Group') pickDirect(selected()[0]);
  for (const b of document.querySelectorAll('[data-itool]')) { b.setAttribute('aria-pressed', String(b.dataset.itool === next)); b.classList.toggle('selected', b.dataset.itool === next); }
  stage.dataset.tool = next; drawOverlay();
  say(HINTS[next] || `${next[0].toUpperCase() + next.slice(1)} tool`);
}
function finishPen(closed = false) {
  if (pen.length < 2) { pen = []; drawOverlay(); return; }
  const anchors = pen; pen = []; create('path.create', { anchors, closed });
}
/** New objects take the panel's current defaults without repainting the selection. */
function create(command, params, needsStroke = false) {
  if (needsStroke && $('i-no-stroke').checked) $('i-no-stroke').checked = false;
  const kind = $('i-fill-style').value;
  try {
    exec('paint.setFill', { ids: [], ...($('i-no-fill').checked ? { none: true } : kind === 'solid' ? { color: $('i-fill').value } : { gradient: { kind, stops: [{ offset: 0, color: $('i-fill').value }, { offset: 1, color: $('i-fill-second').value }] } }) });
    exec('paint.setStroke', { ids: [], ...($('i-no-stroke').checked ? { none: true } : { color: $('i-stroke').value }) });
    exec('stroke.set', { ids: [], weight: Number($('i-stroke-width').value) });
  } catch (e) { say(String(e), true); return false; }
  return run(command, params);
}
for (const button of document.querySelectorAll('[data-itool]')) button.onclick = () => setTool(button.dataset.itool);

stage.addEventListener('pointerdown', e => {
  if (!engine || e.button !== 0) return;
  e.preventDefault(); stage.focus(); stage.setPointerCapture(e.pointerId);
  const p = point(e);
  if (tool === 'hand' || spaceDown) { gesture = { kind: 'hand', start: { x: e.clientX, y: e.clientY }, scroll: [stage.scrollLeft, stage.scrollTop] }; return; }
  if (tool === 'text') {
    create('text.create', { x: p.x, y: p.y, text: $('i-text').value || 'Your text', font: $('i-font').value, style: $('i-font-style').value, size: Number($('i-font-size').value), color: $('i-fill').value, justify: $('i-justify').value });
    return;
  }
  if (tool === 'eyedropper') { sample(p); return; }
  if (tool === 'pen') {
    if (pen.length > 2 && Math.hypot(p.x - pen[0].x, p.y - pen[0].y) * zoom < 10) { finishPen(true); return; }
    if (pen.length >= 1000) { say('Finish this path before adding more anchors.', true); return; }
    pen.push(p); gesture = { kind: 'pen', start: p, end: p }; drawOverlay(); return;
  }
  if (tool === 'direct') { directDown(e, p); return; }
  if (tool === 'select') {
    const b = state.selectionBounds, handle = e.target.dataset?.handle;
    if (b && e.target.dataset?.rotate) { gesture = { kind: 'rotate', start: p, center: { x: b.x + b.width / 2, y: b.y + b.height / 2 }, angle: 0 }; return; }
    if (handle && b) {
      const [x, y] = handle.split(',').map(Number);
      gesture = { kind: 'resize', start: p, end: p, base: { ...b }, opposite: { x: Math.abs(x - b.x) < .01 ? b.x + b.width : b.x, y: Math.abs(y - b.y) < .01 ? b.y + b.height : b.y }, bounds: { ...b } };
      return;
    }
    const hit = engine.hit(p.x, p.y, 4 / zoom);
    if (hit != null) {
      if (e.shiftKey) run('select.toggle', { id: hit }); else if (!selected().includes(hit)) run('select.set', { ids: [hit] });
      gesture = { kind: 'move', start: p, end: p, dx: 0, dy: 0, base: state.selectionBounds && { ...state.selectionBounds }, targets: $('i-snap').checked ? snapTargets() : null };
    } else {
      if (!e.shiftKey) run('select.none');
      gesture = { kind: 'marquee', start: p, end: p, initial: [...selected()] };
    }
    return;
  }
  gesture = { kind: tool, start: p, end: p, square: e.shiftKey, points: [p] };
});

function directDown(e, p) {
  const target = direct && directTarget(p);
  if (target?.type === 'handle') { gesture = { kind: 'handle', ...target, start: p, end: p, independent: e.altKey }; return; }
  if (target?.type === 'anchor') {
    const key = `${target.s}:${target.i}`, a = direct.subpaths[target.s].anchors[target.i];
    if (e.altKey) { run('path.convertAnchor', { id: direct.id, subpath: target.s, anchor: target.i, to: a.in || a.out ? 'corner' : 'smooth' }); return; }
    if (e.shiftKey) { direct.sel.has(key) ? direct.sel.delete(key) : direct.sel.add(key); drawOverlay(); return; }
    if (!direct.sel.has(key)) direct.sel = new Set([key]);
    gesture = { kind: 'anchors', start: p, end: p }; drawOverlay(); return;
  }
  if (direct && e.altKey) {
    const seg = segmentAt(p);
    if (seg) { run('path.insertAnchor', { id: direct.id, subpath: seg.s, segment: seg.segment, t: seg.t }); return; }
  }
  const leaf = engine.hit_leaf(p.x, p.y, 4 / zoom);
  if (leaf == null) { direct = null; run('select.none'); return; }
  if (direct?.id !== leaf) { if (!pickDirect(leaf)) return; run('select.set', { ids: [leaf] }); }
  // Clicking the path itself (not a point) drags the whole path.
  direct.sel = new Set(direct.subpaths.flatMap((sp, s) => sp.anchors.map((_, i) => `${s}:${i}`)));
  gesture = { kind: 'anchors', start: p, end: p, whole: true }; drawOverlay();
}

stage.addEventListener('pointermove', e => {
  if (engine && state) { const p = point(e); $('i-cursor').textContent = `${Math.round(p.x - artboard.x)}, ${Math.round(p.y - artboard.y)}`; }
  if (!gesture) return;
  const p = point(e); gesture.end = p; gesture.square = e.shiftKey;
  if (gesture.kind === 'hand') { stage.scrollLeft = gesture.scroll[0] + gesture.start.x - e.clientX; stage.scrollTop = gesture.scroll[1] + gesture.start.y - e.clientY; return; }
  if (gesture.kind === 'move') {
    let dx = p.x - gesture.start.x, dy = p.y - gesture.start.y;
    snapLines = [];
    if (gesture.targets && gesture.base && !e.altKey) ({ dx, dy } = snapMove(gesture.base, dx, dy, gesture.targets));
    gesture.dx = dx; gesture.dy = dy;
  }
  if (gesture.kind === 'resize') {
    if (e.shiftKey && gesture.base.width && gesture.base.height) {
      // Proportional: the larger relative change wins.
      const o = gesture.opposite, sx = Math.abs(p.x - o.x) / gesture.base.width, sy = Math.abs(p.y - o.y) / gesture.base.height, s = Math.max(sx, sy);
      gesture.bounds = box(o, { x: o.x + Math.sign(p.x - o.x || 1) * gesture.base.width * s, y: o.y + Math.sign(p.y - o.y || 1) * gesture.base.height * s });
    } else gesture.bounds = box(gesture.opposite, p);
  }
  if (gesture.kind === 'rotate') {
    const c = gesture.center, a = Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(gesture.start.y - c.y, gesture.start.x - c.x);
    let deg = ((a * 180 / Math.PI + 540) % 360) - 180;
    if (e.shiftKey) deg = Math.round(deg / 15) * 15;
    gesture.angle = deg;
  }
  if (gesture.kind === 'pencil' && gesture.points.length < 2000 && Math.hypot(p.x - gesture.points.at(-1).x, p.y - gesture.points.at(-1).y) * zoom > 3) gesture.points.push(p);
  if (gesture.kind === 'pen' && Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) * zoom > 3) { const a = pen.at(-1); a.out = [p.x, p.y]; a.in = [2 * a.x - p.x, 2 * a.y - p.y]; }
  cancelAnimationFrame(frame); frame = requestAnimationFrame(drawOverlay);
});

stage.addEventListener('pointerup', e => {
  if (!gesture) return;
  const g = gesture; gesture = null; snapLines = [];
  if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
  const moved = Math.hypot(g.end?.x - g.start.x, g.end?.y - g.start.y) * zoom;
  try {
    if (g.kind === 'move' && moved > 2 && selected().length) run('object.move', { dx: g.dx, dy: g.dy });
    else if (g.kind === 'resize' && moved > 2 && g.base.width && g.base.height) {
      const b = g.bounds, sx = b.width / g.base.width, sy = b.height / g.base.height;
      if (sx > .001 && sy > .001) run('object.transform', { matrix: [sx, 0, 0, sy, b.x - sx * g.base.x, b.y - sy * g.base.y] });
    } else if (g.kind === 'rotate' && Math.abs(g.angle) > .1) run('object.rotate', { angle: -g.angle, origin: [g.center.x, g.center.y] });
    else if (g.kind === 'marquee' && moved > 2) {
      const b = box(g.start, g.end), found = exec('document.find', { within: [b.x, b.y, b.width, b.height], select: true, limit: 10000 });
      if (g.initial.length) exec('select.add', { ids: g.initial });
      refresh(); say(`${found.selected} objects selected`);
    } else if ((g.kind === 'rectangle' || g.kind === 'ellipse') && moved > 3) {
      const r = box(g.start, g.end, g.square), radius = Number($('i-radius').value) || 0;
      create(`shape.${g.kind}`, g.kind === 'rectangle' && radius > 0 ? { ...r, radius } : r);
    } else if (g.kind === 'line' && moved > 3) { const end = lineEnd(g.start, g.end, g.square); create('shape.line', { x1: g.start.x, y1: g.start.y, x2: end.x, y2: end.y }, true); }
    else if ((g.kind === 'polygon' || g.kind === 'star') && moved > 3) {
      const radius = Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y);
      if (g.kind === 'polygon') create('shape.polygon', { cx: g.start.x, cy: g.start.y, radius, sides: Math.round(Number($('i-sides').value) || 6) });
      else create('shape.star', { cx: g.start.x, cy: g.start.y, radius1: radius, radius2: radius * (Number($('i-inner').value) || 45) / 100, points: Math.round(Number($('i-points').value) || 5) });
    } else if (g.kind === 'pencil' && g.points.length > 1) create('path.create', { anchors: g.points, closed: false }, true);
    else if (g.kind === 'anchors') {
      const dx = g.end.x - g.start.x, dy = g.end.y - g.start.y;
      if (moved > 1) {
        if (g.whole) run('object.move', { dx, dy });
        else if (direct.sel.size === 1) {
          const [s, i] = [...direct.sel][0].split(':').map(Number), a = direct.subpaths[s].anchors[i].p;
          run('path.moveAnchor', { id: direct.id, subpath: s, anchor: i, x: a[0] + dx, y: a[1] + dy });
        } else batch('Move anchor points', [['select.anchors', { id: direct.id, anchors: [...direct.sel].map(k => k.split(':').map(Number)), mode: 'set' }], ['path.moveAnchors', { dx, dy }]]);
      }
      if (g.whole) direct.sel.clear();
    } else if (g.kind === 'handle' && moved > 1) run('path.setHandle', { id: direct.id, subpath: g.s, anchor: g.i, which: g.which, x: g.end.x, y: g.end.y, independent: g.independent });
  } catch (err) { say(String(err), true); }
  drawOverlay();
});
stage.addEventListener('pointercancel', () => { gesture = null; snapLines = []; drawOverlay(); });
stage.addEventListener('wheel', e => {
  if (!engine || !(e.ctrlKey || e.metaKey)) return;
  e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, { x: e.clientX, y: e.clientY });
}, { passive: false });

/** Eyedropper: the fill, stroke and stroke weight of the object under the pointer. */
function sample(p) {
  const leaf = engine.hit_leaf(p.x, p.y, 4 / zoom), n = leaf != null && nodeOf(leaf);
  if (!n) { say('Click an object to sample it.', true); return; }
  const fill = /^none$/i.test(n.fill || '') ? { none: true } : hex(n.fill) ? { color: n.fill } : null;
  const stroke = /^none$/i.test(n.stroke || '') ? { none: true } : hex(n.stroke) ? { color: n.stroke } : null;
  if (fill?.color) { $('i-fill').value = fill.color; $('i-fill-style').value = 'solid'; } $('i-no-fill').checked = !!fill?.none;
  if (stroke?.color) $('i-stroke').value = stroke.color; $('i-no-stroke').checked = !!stroke?.none;
  if (n.strokeWidth != null) $('i-stroke-width').value = n.strokeWidth;
  const ids = selected().filter(id => id !== leaf), target = ids.length ? { ids } : { ids: [] };
  const steps = [];
  if (fill) steps.push(['paint.setFill', { ...target, ...fill }]);
  if (stroke) steps.push(['paint.setStroke', { ...target, ...stroke }]);
  if (n.strokeWidth != null) steps.push(['stroke.set', { ...target, weight: n.strokeWidth }]);
  if (steps.length && batch('Eyedropper', steps)) say(ids.length ? `Applied ${n.name}'s appearance.` : `Sampled ${n.name}: new objects use it.`);
}

// --- keyboard ------------------------------------------------------------------------------------------------

stage.addEventListener('keydown', e => {
  if (!engine) return;
  const key = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod) {
    const commands = { z: e.shiftKey ? 'edit.redo' : 'edit.undo', y: 'edit.redo', a: 'select.all', d: 'edit.duplicate', g: e.shiftKey ? 'object.ungroup' : 'object.group', c: 'edit.copy', v: 'edit.paste', x: 'edit.cut', j: 'path.join', ']': e.shiftKey ? 'object.arrange.bringToFront' : 'object.arrange.bringForward', '[': e.shiftKey ? 'object.arrange.sendToBack' : 'object.arrange.sendBackward', 7: e.altKey ? 'object.clippingMask.release' : 'object.clippingMask.make', 8: e.altKey ? 'object.compoundPath.release' : 'object.compoundPath.make', 2: e.altKey ? 'object.unlockAll' : 'object.lock', 3: e.altKey ? 'object.showAll' : 'object.hide' };
    // Letters and digits by physical key: Option changes e.key on a Mac.
    const code = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.code === 'BracketRight' ? ']' : e.code === 'BracketLeft' ? '[' : key;
    if (code === 's') { e.preventDefault(); download('vectorcraft'); return; }
    if (code === '0') { e.preventDefault(); fitView(); return; }
    if (code === 'o' && e.shiftKey) { e.preventDefault(); run('type.createOutlines'); return; }
    if (key === '=' || key === '+') { e.preventDefault(); zoomBy(1.25); return; }
    if (key === '-') { e.preventDefault(); zoomBy(.8); return; }
    if (commands[code]) { e.preventDefault(); run(commands[code]); return; }
    return;
  }
  if (e.key === ' ') { e.preventDefault(); if (!spaceDown) { spaceDown = true; stage.dataset.tool = 'hand'; } return; }
  if (e.key === 'Escape') { pen = []; gesture = null; if (direct) direct.sel.clear(); run('select.none'); return; }
  if (e.key === 'Enter' && tool === 'pen') { e.preventDefault(); finishPen(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (tool === 'direct' && directDelete()) return; if (selected().length) run('edit.clear'); return; }
  if (e.key.startsWith('Arrow') && (selected().length || direct?.sel.size)) {
    e.preventDefault();
    const d = e.shiftKey ? 10 : 1, dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
    if (tool === 'direct' && direct?.sel.size) batch('Nudge anchor points', [['select.anchors', { id: direct.id, anchors: [...direct.sel].map(k => k.split(':').map(Number)), mode: 'set' }], ['path.moveAnchors', { dx, dy }]]);
    else run('object.move', { dx, dy });
    return;
  }
  if (e.shiftKey && key === 'x') { run('paint.swap'); return; }
  if (key === 'd' && !e.shiftKey) { run('paint.default'); return; }
  const tools = { v: 'select', a: 'direct', m: 'rectangle', l: 'ellipse', p: 'pen', n: 'pencil', '\\': 'line', t: 'text', i: 'eyedropper', h: 'hand' };
  if (tools[key]) setTool(tools[key]);
});
stage.addEventListener('keyup', e => { if (e.key === ' ') { spaceDown = false; stage.dataset.tool = tool; } });
stage.addEventListener('blur', () => { spaceDown = false; stage.dataset.tool = tool; });

// --- panels ----------------------------------------------------------------------------------------------------

$('i-fit').onclick = fitView; $('i-zoom-in').onclick = () => zoomBy(1.25); $('i-zoom-out').onclick = () => zoomBy(.8);
const commands = {
  undo: 'edit.undo', redo: 'edit.redo', rotate: 'object.rotate', duplicate: 'edit.duplicate', front: 'object.arrange.bringToFront', back: 'object.arrange.sendToBack',
  forward: 'object.arrange.bringForward', backward: 'object.arrange.sendBackward', group: 'object.group', ungroup: 'object.ungroup',
  unite: 'object.pathfinder.unite', subtract: 'object.pathfinder.minusFront', intersect: 'object.pathfinder.intersect', exclude: 'object.pathfinder.exclude', divide: 'object.pathfinder.divide',
  delete: 'edit.clear', 'select-all': 'select.all', clip: 'object.clippingMask.make', unclip: 'object.clippingMask.release', compound: 'object.compoundPath.make', uncompound: 'object.compoundPath.release',
  'outline-stroke': 'object.path.outlineStroke', expand: 'object.expand', simplify: 'object.path.simplify', lock: 'object.lock', 'unlock-all': 'object.unlockAll', hide: 'object.hide', 'show-all': 'object.showAll',
  swap: 'paint.swap', outlines: 'type.createOutlines',
};
const extra = { rotate: { angle: 90 }, duplicate: { dx: 20, dy: 20 }, simplify: { auto: true } };
for (const [id, command] of Object.entries(commands)) $(`i-${id}`).onclick = () => run(command, extra[id] || {});
$('i-rotate-by').onclick = () => run('object.rotate', { angle: Number($('i-angle').value) || 0 });
$('i-flip-h').onclick = () => run('object.reflect', { axis: 'vertical' });
$('i-flip-v').onclick = () => run('object.reflect', { axis: 'horizontal' });
$('i-offset').onclick = () => run('object.path.offsetPath', { offset: Number($('i-offset-amount').value) || 0, joins: 'round' });
for (const b of document.querySelectorAll('[data-ialign]')) b.onclick = () => {
  const [axis, where] = b.dataset.ialign.split(':');
  // A single object aligns to the artboard, as in Illustrator.
  const to = selected().length < 2 ? 'artboard' : $('i-align-to').value;
  run('object.align', { [axis === 'h' ? 'horizontal' : 'vertical']: where, to, ...(to === 'artboard' ? { artboard: boardIndex } : {}) });
};
$('i-dist-h').onclick = () => run('object.distribute', { horizontal: 'center', to: $('i-align-to').value });
$('i-dist-v').onclick = () => run('object.distribute', { vertical: 'center', to: $('i-align-to').value });

for (const part of ['fill', 'stroke']) {
  const apply = () => run(part === 'fill' ? 'paint.setFill' : 'paint.setStroke', $(`i-no-${part}`).checked ? { none: true } : { color: $(`i-${part}`).value });
  $(`i-${part}`).onchange = () => { $(`i-no-${part}`).checked = false; if (part === 'fill') $('i-fill-style').value = 'solid'; apply(); };
  $(`i-no-${part}`).onchange = apply;
}
function gradientFill() {
  const kind = $('i-fill-style').value; $('i-no-fill').checked = false;
  run('paint.setFill', kind === 'solid' ? { color: $('i-fill').value } : { gradient: { kind, angle: 0, stops: [{ offset: 0, color: $('i-fill').value }, { offset: 1, color: $('i-fill-second').value }] } });
}
$('i-fill-style').onchange = gradientFill; $('i-fill-second').onchange = () => { if ($('i-fill-style').value !== 'solid') gradientFill(); };
$('i-stroke-width').onchange = e => run('stroke.set', { weight: Number(e.target.value) });
$('i-opacity').onchange = e => run('transparency.set', { opacity: Number(e.target.value) });
$('i-blend').onchange = e => run('transparency.set', { blend: e.target.value });
$('i-cap').onchange = e => run('stroke.set', { cap: e.target.value });
$('i-join').onchange = e => run('stroke.set', { join: e.target.value });
const dash = () => run('stroke.set', { dash: $('i-dashed').checked ? [Number($('i-dash').value) || 6, Number($('i-dash').value) || 6] : null });
$('i-dashed').onchange = dash; $('i-dash').onchange = () => { if ($('i-dashed').checked) dash(); };
$('i-arrow-start').onchange = e => run('stroke.set', { startArrow: e.target.value || null });
$('i-arrow-end').onchange = e => run('stroke.set', { endArrow: e.target.value || null });
for (const key of ['x', 'y', 'width', 'height']) $(`i-${key}`).onchange = e => run('object.setBounds', { [key]: Number(e.target.value), reference: 0 });

$('i-font').onchange = () => { renderStyles(); textStyle(); };
$('i-font-style').onchange = textStyle;
for (const id of ['i-tracking', 'i-justify']) $(id).onchange = textStyle;
/** Applies the Text panel's character settings to selected text (nothing when none is). */
function textStyle() {
  const one = selected().length === 1 && nodeOf(selected()[0]);
  if (one?.kind !== 'Type') return;
  run('text.setStyle', { font: $('i-font').value, style: $('i-font-style').value, size: Number($('i-font-size').value), tracking: Number($('i-tracking').value) || 0, justify: $('i-justify').value });
}
$('i-update-text').onclick = () => batch('Edit text', [['text.setText', { text: $('i-text').value }], ['text.setStyle', { size: Number($('i-font-size').value), font: $('i-font').value, style: $('i-font-style').value, tracking: Number($('i-tracking').value) || 0, justify: $('i-justify').value }]]);

// Layers: the current layer is where new art goes.
const currentLayer = () => state.layers.find(l => l.id === state.currentLayer) || state.layers[0];
$('i-layer-new').onclick = () => run('layer.new', { name: `Layer ${state.layers.length + 1}` });
$('i-layer-name').onchange = e => { const l = currentLayer(); if (l) run('layer.setProps', { id: l.id, name: e.target.value.trim() || l.name }); };
$('i-layer-delete').onclick = () => { const l = currentLayer(); if (l && confirm(`Delete ${l.name} and everything on it?`)) run('layer.delete', { id: l.id }); };
for (const [id, dir] of [['i-layer-up', -1], ['i-layer-down', 1]]) $(id).onclick = () => {
  const l = currentLayer(), i = state.layers.indexOf(l), other = state.layers[i + dir];
  if (l && other) run('layer.move', { id: l.id, target: other.id, place: dir < 0 ? 'above' : 'below' });
};

// Artboards.
$('i-ab-name').onchange = e => run('artboard.setProps', { index: boardIndex, name: e.target.value.trim() || artboard.name });
for (const key of ['width', 'height']) $(`i-ab-${key}`).onchange = e => { const v = Number(e.target.value); if (v > 0) run('artboard.setProps', { index: boardIndex, [key]: v }, true); };
$('i-ab-new').onclick = () => { if (run('artboard.new', { width: artboard.width, height: artboard.height, name: `Artboard ${state.artboards.length + 1}` })) { boardIndex = state.artboards.length - 1; paintRevision = ''; refresh(true); } };
$('i-ab-delete').onclick = () => { if (confirm(`Delete ${artboard.name}? Artwork on it stays on the canvas.`)) { const i = boardIndex; boardIndex = Math.max(0, i - 1); run('artboard.delete', { index: i }, true); } };
$('i-ab-fit').onclick = () => run('artboard.fitToArt', { index: boardIndex }, true);
$('i-artboards').onchange = e => { pen = []; gesture = null; boardIndex = Number(e.target.value); paintRevision = ''; refresh(true); };
$('i-docs').onchange = e => { pen = []; gesture = null; direct = null; run('document.activate', { index: Number(e.target.value) }, true); };

// --- files --------------------------------------------------------------------------------------------------------

$('i-new').onclick = () => $('i-new-dialog').showModal();
$('i-new-dialog').addEventListener('close', async () => {
  if ($('i-new-dialog').returnValue !== 'create') return;
  if (!engine) await start();
  if (engine) { pen = []; direct = null; run('file.new', { name: $('i-new-name').value, width: Number($('i-new-width').value), height: Number($('i-new-height').value), colorMode: 'rgb' }, true); }
});
$('i-open').onclick = () => $('i-file').click(); $('i-retry').onclick = start;
const base64 = bytes => { let binary = ''; for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(binary); };
$('i-file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  if (file.size > 50 * 1024 * 1024) { say('Open artwork smaller than 50 MB.', true); return; }
  await start(); if (!engine) return;
  try { pen = []; gesture = null; direct = null; run('document.open', { name: file.name, dataBase64: base64(new Uint8Array(await file.arrayBuffer())) }, true); } catch (err) { say(String(err), true); }
};
$('i-place').onclick = () => $('i-place-file').click();
$('i-place-file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file || !engine) return;
  if (file.size > 50 * 1024 * 1024) { say('Place files smaller than 50 MB.', true); return; }
  try { if (run('file.place', { name: file.name, dataBase64: base64(new Uint8Array(await file.arrayBuffer())), link: false })) setTool('select'); } catch (err) { say(String(err), true); }
};
$('i-close').onclick = () => {
  const doc = snapshot?.documents.find(d => d.index === snapshot.active);
  if (doc?.dirty && !confirm(`Close ${doc.title} without saving?`)) return;
  pen = []; direct = null; run('file.close', { index: snapshot.active }, true);
};
$('i-export-format').onchange = e => { $('i-export-scale').hidden = !['png', 'jpg'].includes(e.target.value); };

/** Serializes the document (or the current artboard, for images) to bytes or text. */
function serialize(format, scale = 1) {
  const raster = format === 'png' || format === 'jpg';
  const limit = Math.max(1, Math.min(scale, 8192 / Math.max(artboard.width, artboard.height)));
  return exec('document.serialize', { format, ...(format === 'svg' ? { artboard: boardIndex, useArtboards: true, outlineText: true, images: 'embed' } : {}), ...(raster ? { artboard: boardIndex, scale: limit } : {}) });
}
const fileName = ext => `${(state.title || 'artwork').replace(/\.(svg|vectorcraft|pdf|ai|eps)$/i, '')}.${ext}`;
function download(format) {
  if (!engine) return;
  try {
    const result = serialize(format, Number($('i-export-scale').value) || 1);
    const data = result.text ?? Uint8Array.from(atob(result.dataBase64), c => c.charCodeAt(0));
    const mime = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', pdf: 'application/pdf', vectorcraft: 'application/octet-stream' }[format];
    const url = URL.createObjectURL(new Blob([data], { type: mime })), a = document.createElement('a');
    a.href = url; a.download = fileName(format); a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    say(result.warnings?.join(' • ') || `Downloaded ${format === 'vectorcraft' ? 'the project' : format.toUpperCase()}.`);
  } catch (e) { say(String(e), true); }
}
$('i-save').onclick = () => download('vectorcraft'); $('i-export').onclick = () => download($('i-export-format').value);
$('i-to-image').onclick = () => {
  // The artboard at 2× as a PNG, imported like a dropped file.
  try {
    const result = serialize('png', 2), bytes = Uint8Array.from(atob(result.dataBase64), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], fileName('png'), { type: 'image/png' }));
    $('mode-image').click();
    const input = $('file-images'); input.files = dt.files; input.dispatchEvent(new Event('change'));
  } catch (e) { say(String(e), true); }
};

document.addEventListener('workspacechange', e => { if (e.detail === 'illustrator') start(); else { gesture = null; spaceDown = false; } });
window.addEventListener('beforeunload', e => { if (engine && (pen.length || JSON.parse(engine.state()).documents.some(d => d.dirty))) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('resize', () => { if (engine && !$('illustrator-workspace').hidden) layout(); });

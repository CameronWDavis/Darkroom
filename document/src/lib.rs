//! Darkroom's Document editor engine: a thin WebAssembly bridge over WordCraft's word processor.
//!
//! WordCraft does the real work — the document model, every edit as a registered command, undo,
//! line breaking and pagination, hit testing, page rasterising and Word/ODT/RTF/HTML/Markdown/PDF
//! files. This crate keeps one editing session alive in the page and turns its state into JSON
//! and its pages into RGBA rasters the browser can draw.

use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};

use base64::Engine as _;
use serde_json::{Value, json};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wordcraft_engine::layout::{Page, display::Draw, display::page_layers};
use wordcraft_engine::{self as wc, Session, keymap::KeyMap};

pub use wordcraft_engine as engine;

#[cfg(test)]
mod tests;

/// Largest file the editor opens (Word documents with pictures stay well under it).
const MAX_FILE: usize = 200 * 1024 * 1024;
/// Page rasters are capped so a zoomed-in page can't ask for gigabytes.
const MAX_SCALE: f32 = 8.0;
/// Repainting more than this share of a page's rows redraws the whole page instead.
const MOST_OF_A_PAGE: f32 = 0.6;

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct DocumentStudio {
    session: Session,
    keys: KeyMap,
    /// What each page index showed when it was last painted, to repaint only what changed.
    painted: HashMap<usize, Painted>,
    /// Pixel rows the last [`DocumentStudio::paint_page`] returned, as `[top, bottom, …]`.
    bands: Vec<u32>,
}

/// A painted page: everything page-wide in one key, then each display item's hash and the
/// vertical extent (points) it can draw in (`None`: unknown, so a change repaints the page).
struct Painted {
    key: u64,
    items: Vec<(u64, Option<(f32, f32)>)>,
}

impl Default for DocumentStudio {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl DocumentStudio {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new() -> DocumentStudio {
        #[cfg(target_arch = "wasm32")]
        console_error_panic_hook::set_once();
        let mut session = Session::new(wc::doc::Document::new());
        session.author = "Darkroom".into();
        session.initials = "D".into();
        DocumentStudio { session, keys: KeyMap::default(), painted: HashMap::new(), bands: Vec::new() }
    }

    /// Run any WordCraft command by id with JSON parameters; the command's JSON result.
    pub fn run(&mut self, id: &str, params: &str) -> Result<String, String> {
        let params: Value = if params.trim().is_empty() { json!({}) } else { serde_json::from_str(params).map_err(|e| format!("bad parameters: {e}"))? };
        let out = self.session.run(id, &params).map_err(|e| e.to_string())?;
        Ok(out.to_string())
    }

    /// Run the command a key chord is bound to (`Mod+B`, `Enter`, `Left`, …) with `params` (`{"extend":
    /// true}` for Shift+arrows). The command id that ran, or an empty string when nothing is bound.
    pub fn key(&mut self, chord: &str, params: &str) -> Result<String, String> {
        let Some(id) = self.keys.resolve(&self.session.registry, chord).map(|c| c.id.to_string()) else { return Ok(String::new()) };
        let params: Value = serde_json::from_str(params).unwrap_or_else(|_| json!({}));
        self.session.run(&id, &params).map_err(|e| e.to_string())?;
        Ok(id)
    }

    /// What the last Copy or Cut put on the clipboard, for the system clipboard: `{text, html}`.
    pub fn clipboard(&self) -> String {
        json!({"text": self.session.clipboard_text, "html": self.session.clipboard_html}).to_string()
    }

    /// Every command the engine has: id, label, ribbon location, parameters, shortcut.
    pub fn catalog(&self) -> String {
        serde_json::to_string(&self.session.registry.describe()).unwrap_or_else(|_| "[]".into())
    }

    /// Everything the UI draws around the pages: page sizes, caret, selection, formatting at the
    /// selection, undo state and the open documents.
    pub fn state(&mut self) -> String {
        state(&mut self.session).to_string()
    }

    /// Page `index` as straight (unpremultiplied) RGBA at `scale` pixels per point. Its size is
    /// `ceil(w * scale)` × `ceil(h * scale)` of the page in [`DocumentStudio::state`].
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = renderPage))]
    pub fn render_page(&mut self, index: usize, scale: f32) -> Result<Vec<u8>, String> {
        let layout = self.session.layout();
        let page = layout.pages.get(index).ok_or_else(|| format!("no page {}", index + 1))?;
        let scale = if scale.is_finite() { scale.clamp(0.05, MAX_SCALE) } else { 1.0 };
        let opts = render_options(&self.session);
        Ok(wc::render::render_page(&self.session.doc, page, scale, &opts).to_straight())
    }

    /// Page `index` repainted at `scale`: only the bands of pixel rows whose content changed since
    /// this page was last painted, stacked top to bottom ([`DocumentStudio::painted_bands`] says
    /// which rows), or the whole page when `full`, when it was never painted or when most of it
    /// changed. Straight RGBA, `ceil(w * scale)` pixels wide.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = paintPage))]
    pub fn paint_page(&mut self, index: usize, scale: f32, full: bool) -> Result<Vec<u8>, String> {
        let layout = self.session.layout();
        let page = layout.pages.get(index).ok_or_else(|| format!("no page {}", index + 1))?;
        let scale = if scale.is_finite() { scale.clamp(0.05, MAX_SCALE) } else { 1.0 };
        let opts = render_options(&self.session);
        let doc = &self.session.doc;
        let now = painted(doc, page, &opts, self.session.document_id());
        let height = ((page.h.min(1e6) * scale).ceil() as u32).clamp(1, wc::render::MAX_SIDE);
        let ranges = match self.painted.get(&index) {
            Some(before) if !full && before.key == now.key => changed(before, &now),
            _ => None,
        };
        self.painted.insert(index, now);
        let rows = ranges.map(|r| {
            r.into_iter().map(|(a, b)| (((a * scale).floor().max(0.0) as u32).min(height), ((b * scale).ceil().max(0.0) as u32).min(height))).filter(|(a, b)| b > a).collect::<Vec<_>>()
        });
        let rows = rows.filter(|r| r.iter().map(|(a, b)| b - a).sum::<u32>() as f32 <= height as f32 * MOST_OF_A_PAGE);
        let Some(rows) = rows else {
            let out = wc::render::render_page(doc, page, scale, &opts);
            self.bands = vec![0, out.height];
            return Ok(out.to_straight());
        };
        self.bands.clear();
        let mut pixels = Vec::new();
        for (top, bottom) in rows {
            // Just under the band's height, so rounding up lands on exactly its rows.
            let area = wordcraft_geom::Rect { x: 0.0, y: top as f32 / scale, w: page.w, h: ((bottom - top) as f32 - 0.01) / scale };
            let band = wc::render::render_area(doc, page, area, scale, &opts);
            self.bands.extend([top, top + band.height]);
            pixels.extend(band.to_straight());
        }
        Ok(pixels)
    }

    /// The pixel rows the last [`DocumentStudio::paint_page`] drew: `[top, bottom, …]` (empty
    /// when nothing on the page changed).
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = paintedBands))]
    pub fn painted_bands(&self) -> Vec<u32> {
        self.bands.clone()
    }

    /// Open a file's bytes (`.docx`, `.doc`, `.odt`, `.rtf`, `.html`, `.md`, `.txt`, …) as a new
    /// document in the session; its id.
    pub fn open(&mut self, name: &str, bytes: &[u8], password: Option<String>) -> Result<String, String> {
        if bytes.len() > MAX_FILE {
            return Err("That file is too large to open here.".into());
        }
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        let mut params = json!({"path": name, "data": data});
        if let Some(pw) = password.filter(|p| !p.is_empty()) {
            params["password"] = json!(pw);
        }
        self.session.run("file.open", &params).map_err(|e| e.to_string())?;
        self.session.file_name = Some(name.to_string());
        Ok(self.session.document_id().to_string())
    }

    /// The document saved in the format `name`'s extension names (`.docx`, `.pdf`, `.odt`, `.rtf`,
    /// `.html`, `.md`, `.txt`, …). Saving a Word document marks it saved.
    pub fn save(&mut self, name: &str) -> Result<Vec<u8>, String> {
        let ext = name.rsplit_once('.').map_or("", |(_, e)| e).to_ascii_lowercase();
        let keeps_everything = wc::io::is_word_package(&ext) || ext == "odt";
        if keeps_everything {
            self.session.stamp_save();
        }
        let bytes = wc::io::save_bytes(name, &self.session.doc)?;
        if keeps_everything {
            self.session.file_name = Some(name.to_string());
            self.session.dirty = false;
        }
        Ok(bytes)
    }

    /// Add a font (TTF, OTF, TTC, WOFF, WOFF2) so documents can use it.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = addFont))]
    pub fn add_font(&mut self, name: &str, bytes: &[u8]) -> Result<String, String> {
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        let out = self.session.run("font.add", &json!({"data": data, "name": name})).map_err(|e| e.to_string())?;
        Ok(out.to_string())
    }

    /// Insert a picture's bytes at the caret.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = insertPicture))]
    pub fn insert_picture(&mut self, bytes: &[u8], alt: &str) -> Result<String, String> {
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        let out = self.session.run("insert.picture", &json!({"data": data, "alt": alt})).map_err(|e| e.to_string())?;
        Ok(out.to_string())
    }

    /// Switch to another open document by id.
    pub fn activate(&mut self, id: &str) -> Result<(), String> {
        let id: u64 = id.parse().map_err(|_| "bad document id".to_string())?;
        self.session.switch_document(id).map_err(|e| e.to_string())
    }
}

fn hash_of(v: impl std::fmt::Debug) -> u64 {
    let mut h = DefaultHasher::new();
    format!("{v:?}").hash(&mut h);
    h.finish()
}

/// What `page` draws: the page-wide look in one key, then each display item.
fn painted(doc: &wc::doc::Document, page: &Page, opts: &wc::render::RenderOptions, id: u64) -> Painted {
    let key = hash_of((id, page.w, page.h, opts, opts.paper_of(doc), &doc.settings.watermark, &doc.settings.page_picture));
    let mut items = Vec::new();
    for (alpha, layer) in page_layers(doc, page, &opts.display) {
        for d in &layer {
            items.push((hash_of((alpha, d)), extent(d)));
        }
    }
    Painted { key, items }
}

/// The vertical span (points) a display item can paint in, with room for antialiasing; `None`
/// when it isn't known (turned, rotated and free-form drawing).
fn extent(d: &Draw) -> Option<(f32, f32)> {
    let span = |a: f32, b: f32| Some((a.min(b) - 2.0, a.max(b) + 2.0));
    let text = |base: f32, size: f32| span(base - size * 1.3, base + size * 0.6);
    match d {
        Draw::Glyphs { glyphs, size, .. } => {
            let (lo, hi) = glyphs.iter().fold((f32::INFINITY, f32::NEG_INFINITY), |(lo, hi), g| (lo.min(g.2), hi.max(g.2)));
            if lo > hi { Some((0.0, 0.0)) } else { span(lo - size * 1.3, hi + size * 0.6) }
        }
        Draw::Fill { rect, .. } | Draw::Image { rect, .. } | Draw::Clip { rect, .. } => span(rect.y, rect.y + rect.h),
        Draw::Shape { rect, .. } => span(rect.y - 24.0, rect.y + rect.h + 24.0),
        Draw::Line { y0, y1, width, .. } => span(y0.min(*y1) - width, y0.max(*y1) + width),
        Draw::Mark { baseline, size, .. } | Draw::MarkText { baseline, size, .. } => text(*baseline, *size),
        Draw::Ink { pts, width, .. } => {
            let (lo, hi) = pts.iter().fold((f32::INFINITY, f32::NEG_INFINITY), |(lo, hi), p| (lo.min(p.1), hi.max(p.1)));
            if lo > hi { Some((0.0, 0.0)) } else { span(lo - width, hi + width) }
        }
        Draw::Figure { draws, .. } => draws.iter().try_fold((f32::INFINITY, f32::NEG_INFINITY), |(lo, hi), d| extent(d).map(|(a, b)| (lo.min(a), hi.max(b)))),
        _ => None,
    }
}

/// The vertical spans (points) that differ between two paints of a page, merged; `None` when an
/// item of unknown extent changed (repaint everything).
fn changed(before: &Painted, now: &Painted) -> Option<Vec<(f32, f32)>> {
    let mut counts: HashMap<u64, i32> = HashMap::new();
    for (h, _) in &before.items {
        *counts.entry(*h).or_default() += 1;
    }
    for (h, _) in &now.items {
        *counts.entry(*h).or_default() -= 1;
    }
    let mut spans = Vec::new();
    for (h, e) in before.items.iter().chain(&now.items) {
        if counts.get(h).is_some_and(|c| *c != 0) {
            spans.push((*e)?);
        }
    }
    spans.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut merged: Vec<(f32, f32)> = Vec::new();
    for (a, b) in spans {
        match merged.last_mut() {
            Some(last) if a <= last.1 + 12.0 => last.1 = last.1.max(b),
            _ => merged.push((a, b)),
        }
    }
    Some(merged)
}

fn render_options(s: &Session) -> wc::render::RenderOptions {
    let mut o = wc::render::RenderOptions::default();
    o.display.marks = s.view.marks;
    o.display.always = s.prefs.marks.clone();
    o.display.placeholders = true;
    o.display.markup = s.view.show_markup;
    o.display.revisions = s.prefs.markup.clone();
    o.dark = s.view.dark_mode;
    let dim_body = s.in_header_footer();
    o.display.dim_header = !dim_body;
    o.display.dim_body = dim_body;
    o
}

fn state(s: &mut Session) -> Value {
    let layout = s.layout();
    let pages: Vec<Value> = layout.pages.iter().map(|p| json!({"w": p.w, "h": p.h, "number": p.number})).collect();
    let hint = s.page_hint;
    let (a, b) = s.sel.ordered();
    let caret = layout.caret_on(&s.sel.focus, hint).map(|c| json!({"page": c.page, "x": c.x, "y": c.top, "h": c.height}));
    let rects: Vec<Value> = if s.sel.is_collapsed() {
        Vec::new()
    } else {
        let segments = s.column_segments().map(<[_]>::to_vec).unwrap_or_else(|| vec![(a, b)]);
        segments.iter().flat_map(|(a, b)| layout.selection_rects(&s.doc, a, b, hint)).map(|(p, r)| json!([p, r.x, r.y, r.w, r.h])).collect()
    };
    let format = s.run("format.state", &json!({})).unwrap_or(Value::Null);
    let docs: Vec<Value> = s.documents().iter().map(|d| json!({"id": d.id.to_string(), "name": d.title, "dirty": d.dirty, "active": d.active})).collect();
    json!({
        "rev": s.rev(),
        "doc": s.document_id().to_string(),
        "pages": pages,
        "caret": caret,
        "rects": rects,
        "collapsed": s.sel.is_collapsed(),
        "format": format,
        "canUndo": s.can_undo(),
        "canRedo": s.can_redo(),
        "undoLabel": s.undo_label(),
        "redoLabel": s.redo_label(),
        "dirty": s.dirty,
        "words": s.word_count(),
        "name": s.file_name,
        "zoom": s.view.zoom,
        "marks": s.view.marks,
        "dark": s.view.dark_mode,
        "track": s.doc.settings.track_changes,
        "header": s.in_header_footer(),
        "docs": docs,
    })
}

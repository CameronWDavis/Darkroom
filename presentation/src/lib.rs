//! Darkroom's Presentation studio engine: a thin WebAssembly bridge over DeckCraft.
//!
//! DeckCraft does the real work — the presentation model, every edit as a registered command,
//! undo, pointer tools (select, move, resize, rotate, draw), text editing, slide rendering and
//! PowerPoint/PDF files. This crate keeps one editing session alive in the page, feeds it the
//! page's pointer and key events, and turns its state into JSON and its slides into RGBA rasters
//! the browser can draw.

use base64::Engine as _;
use deckcraft_engine::cmd::file as files;
use deckcraft_engine::cmd::text::layout::{caret_line, text_frame};
use deckcraft_engine::geom::{Point, Xfrm};
use deckcraft_engine::model::Presentation;
use deckcraft_engine::tools::box_handles;
use deckcraft_engine::{self as dc, Mods, PointerEvent, Session, ToolKind};
use serde_json::{Value, json};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

pub use deckcraft_engine as engine;

#[cfg(test)]
mod tests;

/// Largest file the studio opens. PowerPoint decks with video can be big, but every byte is
/// held in the page's memory, twice while it is parsed.
pub const MAX_FILE: usize = 300 * 1024 * 1024;
/// Largest font file accepted (DeckCraft's own `font.add` limit is 64 MB).
const MAX_FONT: usize = 64 * 1024 * 1024;
/// Slide rasters are capped so a zoomed-in slide can't ask for gigabytes.
const MAX_PIXELS: f64 = 40e6;

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct PresentationStudio {
    session: Session,
    /// Size of the raster the last `render_slide` returned.
    size: (u32, u32),
}

impl Default for PresentationStudio {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl PresentationStudio {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new() -> PresentationStudio {
        #[cfg(target_arch = "wasm32")]
        console_error_panic_hook::set_once();
        PresentationStudio { session: Session::with_new(), size: (0, 0) }
    }

    /// Run any DeckCraft command by id with JSON parameters; the command's JSON result.
    pub fn run(&mut self, id: &str, params: &str) -> Result<String, String> {
        let params = parse(params)?;
        let out = self.session.execute(id, &params).map_err(|e| e.to_string())?;
        Ok(out.to_string())
    }

    /// Every command the engine has: id, label, menu location, shortcut, parameters, enabled.
    pub fn catalog(&self) -> String {
        serde_json::to_string(&self.session.commands()).unwrap_or_else(|_| "[]".into())
    }

    /// One key press, as DeckCraft's keyboard handling sees it: `key` is a name (`Enter`,
    /// `ArrowLeft`, `Delete`…) or a character, `mods` is `{shift, alt, cmd}` JSON. While text is
    /// being edited this moves the caret and deletes; otherwise it nudges shapes and runs
    /// shortcuts. `{handled, command?}`.
    pub fn key(&mut self, key: &str, mods: &str) -> Result<String, String> {
        let mods: Mods = serde_json::from_str(mods).unwrap_or_default();
        let out = self.session.key(key, mods).map_err(|e| e.to_string())?;
        Ok(out.to_string())
    }

    /// Typed text: into the text being edited, or (as in PowerPoint) into the selected shape.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = typeText))]
    pub fn type_text(&mut self, text: &str) -> Result<String, String> {
        let out = self.session.type_text(text).map_err(|e| e.to_string())?;
        Ok(out.to_string())
    }

    /// A pointer event in slide points: `{kind: down|drag|up|move|doubleClick|tripleClick|
    /// contextClick, x, y, mods, tol}`. The active tool turns it into commands (select, move,
    /// resize, rotate, draw a shape, place the caret…); each finished gesture is one undo step.
    pub fn pointer(&mut self, event: &str) -> Result<String, String> {
        let ev: PointerEvent = serde_json::from_str(event).map_err(|e| format!("bad pointer event: {e}"))?;
        let out = self.session.pointer(ev).map_err(|e| e.to_string())?;
        Ok(out.to_string())
    }

    /// Choose the pointer tool: `{"kind":"select"}`, `{"kind":"shape","preset":"rect"}`,
    /// `{"kind":"textBox"}` or ink.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = setTool))]
    pub fn set_tool(&mut self, tool: &str) -> Result<(), String> {
        let kind: ToolKind = serde_json::from_str(tool).map_err(|e| format!("bad tool: {e}"))?;
        self.session.set_tool(kind);
        Ok(())
    }

    /// Everything the page draws around the slide: the deck, the selection with its handles, the
    /// text caret and highlight, drag previews, undo state and the open presentations.
    pub fn state(&mut self) -> String {
        state(&mut self.session).to_string()
    }

    /// Slide `index` as straight (unpremultiplied) RGBA at `scale` pixels per point; its size is
    /// in [`PresentationStudio::rendered_size`]. `edit` draws the editor's placeholder prompts and
    /// outlines (the slide being edited) instead of the slide as it will be shown.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = renderSlide))]
    pub fn render_slide(&mut self, index: usize, scale: f64, edit: bool) -> Result<Vec<u8>, String> {
        let st = self.session.doc().map_err(|e| e.to_string())?;
        let doc = &st.doc;
        if index >= doc.slides.len() {
            return Err(format!("no slide {}", index + 1));
        }
        let editing = st.selection.text.as_ref().map(|t| t.shape);
        let img = dc::render::render_slide(doc, index, &render_opts(doc, scale, edit, editing.as_ref()));
        self.size = (img.width, img.height);
        Ok(img.to_straight())
    }

    /// `[width, height]` of the raster the last [`PresentationStudio::render_slide`] returned.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = renderedSize))]
    pub fn rendered_size(&self) -> Vec<u32> {
        vec![self.size.0, self.size.1]
    }

    /// Open a file's bytes (`.pptx`, `.ppt`, `.pps`, `.pot`, `.deckcraft`, outline text…) as a
    /// new presentation in the session: `{slides, missingFonts, lostSlides, …}`.
    pub fn open(&mut self, name: &str, bytes: &[u8]) -> Result<String, String> {
        if bytes.len() > MAX_FILE {
            return Err(format!("That file is larger than {} MB, the most this studio opens.", MAX_FILE / (1024 * 1024)));
        }
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        let out = self.session.execute("file.openBytes", &json!({"name": name, "data": data})).map_err(|e| e.to_string())?;
        Ok(out.to_string())
    }

    /// The presentation as `format`: `pptx` (marks it saved), `deckcraft`, or `pdf`.
    pub fn save(&mut self, name: &str, format: &str) -> Result<Vec<u8>, String> {
        let doc = self.session.doc().map_err(|e| e.to_string())?.doc.clone();
        let bytes = match format {
            "pdf" => files::pdf_bytes(&doc, &json!({})),
            "pptx" | "deckcraft" => files::save_bytes(&doc, format),
            other => return Err(format!("can't save as {other}")),
        }
        .map_err(|e| e.to_string())?;
        if format != "pdf" {
            files::mark_saved(&mut self.session, Some(name.to_string())).map_err(|e| e.to_string())?;
        }
        Ok(bytes)
    }

    /// Add a font (TTF, OTF, TTC) for slides to use; `{faces}` added.
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(js_name = addFont))]
    pub fn add_font(&mut self, bytes: &[u8]) -> Result<String, String> {
        if bytes.len() > MAX_FONT {
            return Err("That font file is too large.".into());
        }
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        let out = self.session.execute("font.add", &json!({"data": data})).map_err(|e| e.to_string())?;
        Ok(out.to_string())
    }

    /// Switch to another open presentation by its index in `state().docs`.
    pub fn activate(&mut self, index: usize) -> Result<(), String> {
        if index >= self.session.documents().len() {
            return Err("no such presentation".into());
        }
        self.session.set_active(index);
        Ok(())
    }

    /// Close the active presentation (a new blank one replaces the last).
    pub fn close(&mut self) {
        if let Some(i) = self.session.active_index() {
            self.session.close_document(i);
        }
        if self.session.documents().is_empty() {
            self.session = Session::with_new();
        }
    }
}

fn parse(params: &str) -> Result<Value, String> {
    if params.trim().is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_str(params).map_err(|e| format!("bad parameters: {e}"))
}

fn render_opts<'a>(doc: &Presentation, scale: f64, edit: bool, editing: Option<&'a dc::model::ShapeId>) -> dc::render::RenderOpts<'a> {
    let size = doc.slide_size;
    let mut scale = if scale.is_finite() { scale.clamp(0.02, 16.0) } else { 1.0 };
    let pixels = size.width * size.height * scale * scale;
    if pixels > MAX_PIXELS {
        scale *= (MAX_PIXELS / pixels).sqrt();
    }
    dc::render::RenderOpts { scale, edit, editing_text: editing.copied(), ..Default::default() }
}

fn pt(p: Point) -> Value {
    json!([round(p.x), round(p.y)])
}

fn round(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// The four corners of a box (clockwise from its top-left, in its rotated frame).
fn corners(x: &Xfrm) -> Value {
    let a = x.affine();
    Value::Array([(0.0, 0.0), (x.w, 0.0), (x.w, x.h), (0.0, x.h)].iter().map(|&(px, py)| pt(a * Point::new(px, py))).collect())
}

fn state(s: &mut Session) -> Value {
    let docs: Vec<Value> = {
        let active = s.active_index();
        s.documents().iter().enumerate().map(|(i, d)| json!({"title": d.title, "dirty": d.is_dirty(), "active": Some(i) == active})).collect()
    };
    let format = s.execute("format.state", &json!({})).unwrap_or(Value::Null);
    let tool = &s.tool;
    let tool_json = serde_json::to_value(&tool.kind).unwrap_or(Value::Null);
    let hover = serde_json::to_value(&tool.hover).unwrap_or(Value::Null);
    let marquee = tool.marquee.map(|r| json!([round(r.x0), round(r.y0), round(r.width()), round(r.height())]));
    let preview = tool.preview.as_ref().map(corners);
    let guides = serde_json::to_value(&tool.guides).unwrap_or(Value::Null);
    let ink: Vec<Value> = tool.ink_preview.iter().map(|&(x, y, _)| json!([round(x), round(y)])).collect();
    let path: Vec<Value> = tool.path_preview.iter().map(|&p| pt(p)).collect();
    let sites: Vec<Value> = tool.sites.iter().map(|&p| pt(p)).collect();
    let editing_points = tool.edit_points.is_some();
    let Ok(st) = s.doc() else {
        return json!({"docs": docs, "slides": 0});
    };
    let doc = &st.doc;
    let sel = &st.selection;
    let size = dc::page_size(st);

    // Each slide's identity changes whenever DeckCraft copies it on write, which is what the
    // page keys its thumbnails on (the current slide is also redrawn on every revision).
    let keys: Vec<String> = doc.slides.iter().map(|sl| format!("{:x}", std::sync::Arc::as_ptr(sl) as usize)).collect();
    let hidden: Vec<bool> = doc.slides.iter().map(|sl| sl.hidden).collect();
    let theme_key = doc.masters.iter().map(|m| format!("{:x}", std::sync::Arc::as_ptr(m) as usize)).collect::<Vec<_>>().join(".");

    let shapes: Vec<Value> = s
        .selected_shapes()
        .into_iter()
        .map(|sh| {
            let x = dc::cmd::xfrm_of(doc, sel, sh);
            let (handles, rot) = box_handles(&x);
            json!({
                "id": sh.id.0,
                "corners": corners(&x),
                "handles": handles.iter().map(|&p| pt(p)).collect::<Vec<_>>(),
                "rotate": pt(rot),
            })
        })
        .collect();

    let text = sel.text.as_ref().filter(|t| !t.notes).map(|t| {
        let caret = caret_line(st, t).map(|(a, b)| json!([pt(a), pt(b)]));
        let rects: Vec<Value> = if t.anchor == t.caret {
            Vec::new()
        } else {
            text_frame(st, t)
                .map(|(layout, affine)| {
                    let (a, b) = t.ordered();
                    let pos = |p: (usize, usize)| deckcraft_text::Pos { para: p.0, ch: p.1 };
                    layout
                        .selection_rects(pos(a), pos(b))
                        .into_iter()
                        .map(|r| Value::Array([(r.x0, r.y0), (r.x1, r.y0), (r.x1, r.y1), (r.x0, r.y1)].iter().map(|&(x, y)| pt(affine * Point::new(x, y))).collect()))
                        .collect()
                })
                .unwrap_or_default()
        };
        json!({"shape": t.shape.0, "caret": caret, "rects": rects})
    });

    let slide = doc.slides.get(sel.slide);
    json!({
        "docs": docs,
        "title": st.title,
        "dirty": st.is_dirty(),
        "rev": st.revision,
        "uid": st.uid,
        "slides": doc.slides.len(),
        "current": sel.slide,
        "size": {"w": round(size.width), "h": round(size.height)},
        "keys": keys,
        "hidden": hidden,
        "themeKey": theme_key,
        "notes": slide.map(|sl| sl.notes.plain_text()).unwrap_or_default(),
        "target": format!("{:?}", sel.target),
        "shapes": shapes,
        "text": text,
        "editingNotes": sel.text.as_ref().is_some_and(|t| t.notes),
        "tool": tool_json,
        "hover": hover,
        "marquee": marquee,
        "preview": preview,
        "guides": guides,
        "ink": ink,
        "path": path,
        "sites": sites,
        "editingPoints": editing_points,
        "format": format,
        "canUndo": !st.history.undo.is_empty(),
        "canRedo": !st.history.redo.is_empty(),
        "undoLabel": st.history.undo.last().map(|h| h.label.clone()),
        "redoLabel": st.history.redo.last().map(|h| h.label.clone()),
        "missingFonts": st.missing_fonts,
    })
}

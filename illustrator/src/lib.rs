//! Native Darkroom browser controls over Vectorcraft's command engine.
use serde_json::{json, Value};
use vectorcraft_engine::{doc::hit::{hit_test, HitOptions}, Session};
use vectorcraft_geom::Point;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct IllustratorStudio { session: Session }

#[wasm_bindgen]
impl IllustratorStudio {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        console_error_panic_hook::set_once();
        static FONTS: std::sync::Once = std::sync::Once::new();
        FONTS.call_once(|| {
            vectorcraft_text::FontDb::global().add_font(include_bytes!("../../web/fonts/Lato-Regular.ttf").to_vec());
            vectorcraft_text::FontDb::global().add_font(include_bytes!("../../web/fonts/Lato-Bold.ttf").to_vec());
        });
        Self { session: Session::new() }
    }
    pub fn execute(&mut self, command: &str, params: &str) -> Result<String, String> {
        let params: Value = serde_json::from_str(params).map_err(|e| e.to_string())?;
        self.session.execute(command, &params).map(|v| v.to_string()).map_err(|e| e.to_string())
    }
    pub fn state(&self) -> String {
        json!({
            "document": vectorcraft_engine::inspect::document(&self.session),
            "active": self.session.active_index(),
            "documents": self.session.documents().iter().enumerate().map(|(i,d)| json!({
                "index": i, "title": d.title(), "dirty": d.is_dirty()
            })).collect::<Vec<_>>()
        }).to_string()
    }
    /// The object the Selection tool picks at a point: the topmost one, whole groups included.
    pub fn hit(&self, x: f64, y: f64, tolerance: f64) -> Option<f64> {
        self.hit_at(x, y, tolerance).map(|h| h.top_object(None).0 as f64)
    }
    /// The innermost object at a point, the path Direct Selection edits inside a group.
    pub fn hit_leaf(&self, x: f64, y: f64, tolerance: f64) -> Option<f64> {
        self.hit_at(x, y, tolerance).map(|h| h.leaf.0 as f64)
    }
    /// Adds a TrueType or OpenType font for text; returns how many faces were new.
    pub fn add_font(&self, bytes: &[u8]) -> u32 {
        if bytes.len() > 30 * 1024 * 1024 { return 0; }
        vectorcraft_text::FontDb::global().add_font(bytes.to_vec()) as u32
    }
}

impl IllustratorStudio {
    fn hit_at(&self, x: f64, y: f64, tolerance: f64) -> Option<vectorcraft_engine::doc::hit::Hit> {
        if !x.is_finite() || !y.is_finite() { return None; }
        let d = self.session.active()?;
        hit_test(&d.doc, Point::new(x,y), HitOptions { tol: tolerance.clamp(0.1,20.0), ..Default::default() })
    }
}

impl Default for IllustratorStudio { fn default() -> Self { Self::new() } }

#[cfg(test)]
mod tests {
    use super::*;
    fn run(s: &mut IllustratorStudio, command: &str, params: Value) -> Value {
        serde_json::from_str(&s.execute(command, &params.to_string()).unwrap()).unwrap()
    }
    #[test]
    fn artwork_history_and_native_svg_roundtrip() {
        let mut s = IllustratorStudio::new();
        run(&mut s,"file.new",json!({"name":"Artwork","width":960,"height":640}));
        run(&mut s,"paint.setFill",json!({"color":"#73b9b0"}));
        let id=run(&mut s,"shape.rectangle",json!({"x":40,"y":50,"width":120,"height":80}))["id"].clone();
        assert_eq!(s.hit(60.0,60.0,3.0),id.as_f64());
        run(&mut s,"object.move",json!({"dx":100,"dy":0}));
        assert_eq!(s.hit(60.0,60.0,3.0),None);
        run(&mut s,"edit.undo",json!({}));
        assert_eq!(s.hit(60.0,60.0,3.0),id.as_f64());
        run(&mut s,"text.create",json!({"x":40,"y":200,"text":"Darkroom","font":"Lato","size":36}));
        let svg=run(&mut s,"document.serialize",json!({"format":"svg","outlineText":true}));
        assert!(svg["text"].as_str().unwrap().contains("<svg"));
        let native=run(&mut s,"document.serialize",json!({"format":"vectorcraft"}));
        let mut reopened=IllustratorStudio::new();
        run(&mut reopened,"document.open",json!({"name":"art.vectorcraft","dataBase64":native["dataBase64"]}));
        let state:Value=serde_json::from_str(&reopened.state()).unwrap();
        assert_eq!(state["document"]["objects"],json!(3));
        assert!(reopened.hit(60.0,60.0,3.0).is_some());
    }
    #[test]
    fn leaf_hits_reach_inside_groups_and_fonts_load_once() {
        let mut s = IllustratorStudio::new();
        run(&mut s,"file.new",json!({"name":"Art","width":400,"height":300}));
        let a=run(&mut s,"shape.rectangle",json!({"x":10,"y":10,"width":100,"height":60}))["id"].as_f64();
        run(&mut s,"shape.ellipse",json!({"x":200,"y":10,"width":100,"height":60}));
        run(&mut s,"select.all",json!({}));
        let g=run(&mut s,"object.group",json!({}))["id"].as_f64();
        assert_eq!(s.hit(50.0,40.0,3.0),g);
        assert_eq!(s.hit_leaf(50.0,40.0,3.0),a);
        assert_eq!(s.hit_leaf(f64::NAN,0.0,3.0),None);
        let rubik=include_bytes!("../../web/fonts/Rubik-Regular.ttf");
        assert_eq!(s.add_font(rubik),1);
        assert_eq!(s.add_font(rubik),0,"already there");
        assert_eq!(s.add_font(b"not a font"),0);
        let fonts=run(&mut s,"text.fontList",json!({}));
        assert!(fonts["families"].as_array().unwrap().iter().any(|f|f=="Rubik"));
        run(&mut s,"text.create",json!({"x":20,"y":200,"text":"Hello","font":"Rubik","size":24}));
        let st:Value=serde_json::from_str(&s.state()).unwrap();
        assert_eq!(st["document"]["objects"],json!(5));
    }
}

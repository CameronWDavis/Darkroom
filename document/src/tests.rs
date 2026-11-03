use super::*;

fn state(s: &mut DocumentStudio) -> Value {
    serde_json::from_str(&s.state()).unwrap()
}

#[test]
fn typing_formatting_and_undo() {
    let mut s = DocumentStudio::new();
    s.run("text.insert", r#"{"text":"Hello world"}"#).unwrap();
    assert_eq!(s.key("Mod+A", "{}").unwrap(), "select.all");
    assert_eq!(s.key("Mod+B", "{}").unwrap(), "format.bold");
    let st = state(&mut s);
    assert_eq!(st["format"]["bold"], true);
    assert!(!st["rects"].as_array().unwrap().is_empty(), "a selection draws rectangles");
    assert_eq!(st["words"], 2);
    assert_eq!(st["canUndo"], true);
    assert_eq!(s.key("Mod+C", "{}").unwrap(), "edit.copy");
    let clip: Value = serde_json::from_str(&s.clipboard()).unwrap();
    assert_eq!(clip["text"].as_str().unwrap().trim(), "Hello world");
    assert!(clip["html"].as_str().unwrap().contains("<strong>Hello world</strong>"), "{clip}");
    // Shift+Left extends: Left with {"extend": true}.
    s.key("End", "{}").unwrap();
    s.key("Left", r#"{"extend":true}"#).unwrap();
    assert_eq!(state(&mut s)["collapsed"], false);
    s.run("edit.undo", "").unwrap();
    s.run("edit.undo", "").unwrap();
    let text: Value = serde_json::from_str(&s.run("document.text", "").unwrap()).unwrap();
    assert!(!text.to_string().contains("Hello"), "undo removes typing: {text}");
    assert_eq!(s.key("Ctrl+Alt+Shift+F11", "{}").unwrap(), "", "unbound keys run nothing");
}

#[test]
fn clicks_place_the_caret_and_pages_render() {
    let mut s = DocumentStudio::new();
    s.run("text.insert", r#"{"text":"One\nTwo\nThree","paragraphs":true}"#).unwrap();
    let st = state(&mut s);
    let page = &st["pages"][0];
    assert_eq!(page["w"], 612.0);
    let caret = &st["caret"];
    assert_eq!(caret["page"], 0);
    // Click back at the start of the first line.
    s.run("caret.set", &json!({"page": 0, "x": 72.0, "y": caret["y"].as_f64().unwrap() - 30.0}).to_string()).unwrap();
    let moved = state(&mut s);
    assert!(moved["caret"]["y"].as_f64().unwrap() < caret["y"].as_f64().unwrap());
    let px = s.render_page(0, 0.5).unwrap();
    assert_eq!(px.len(), 306 * 396 * 4);
    assert!(px.chunks(4).any(|p| p[0] < 128), "text is drawn");
    assert!(s.render_page(5, 1.0).is_err());
}

#[test]
fn files_round_trip() {
    let mut s = DocumentStudio::new();
    s.run("text.insert", r#"{"text":"Round trip"}"#).unwrap();
    let docx = s.save("Report.docx").unwrap();
    assert_eq!(&docx[..2], b"PK");
    assert_eq!(state(&mut s)["dirty"], false);
    let pdf = s.save("Report.pdf").unwrap();
    assert_eq!(&pdf[..5], b"%PDF-");
    for name in ["r.odt", "r.rtf", "r.html", "r.md", "r.txt"] {
        assert!(!s.save(name).unwrap().is_empty(), "{name}");
    }
    let first = state(&mut s)["doc"].clone();
    s.open("Notes.md", b"# Title\n\nSome *notes*.", None).unwrap();
    let st = state(&mut s);
    assert_ne!(st["doc"], first);
    assert_eq!(st["docs"].as_array().unwrap().len(), 2);
    let text = s.run("document.text", "").unwrap();
    assert!(text.contains("Title") && text.contains("notes"), "{text}");
    s.open("Report.docx", &docx, None).unwrap();
    assert!(s.run("document.text", "").unwrap().contains("Round trip"));
    s.activate(first.as_str().unwrap()).unwrap();
    assert_eq!(state(&mut s)["doc"], first);
    assert!(s.open("bad.docx", b"not a zip", None).is_err());
}

#[test]
fn catalog_lists_every_command() {
    let s = DocumentStudio::new();
    let cat: Value = serde_json::from_str(&s.catalog()).unwrap();
    let ids: Vec<&str> = cat.as_array().unwrap().iter().filter_map(|c| c["id"].as_str()).collect();
    assert!(ids.len() > 500);
    for id in ["format.bold", "insert.table", "review.trackChanges", "references.toc", "layout.orientation"] {
        assert!(ids.contains(&id), "{id}");
    }
}

#[test]
fn tables_pictures_and_review() {
    let mut s = DocumentStudio::new();
    s.run("insert.table", r#"{"rows":2,"cols":3}"#).unwrap();
    // A 1×1 PNG.
    let png = base64::engine::general_purpose::STANDARD
        .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==")
        .unwrap();
    s.run("caret.docEnd", "").unwrap();
    s.insert_picture(&png, "dot").unwrap();
    s.run("review.trackChanges", r#"{"value":true}"#).unwrap();
    s.run("text.insert", r#"{"text":"tracked"}"#).unwrap();
    s.run("review.newComment", r#"{"text":"Check this"}"#).unwrap();
    let st = state(&mut s);
    assert_eq!(st["track"], true);
    let inspect = s.run("document.inspect", "").unwrap();
    assert!(inspect.contains("table") || inspect.contains("Table"), "{inspect}");
}

#[test]
fn typing_repaints_only_the_changed_band() {
    let mut s = DocumentStudio::new();
    s.run("file.new", r#"{"template":"sample"}"#).unwrap();
    let full = s.paint_page(0, 1.0, false).unwrap();
    assert_eq!(s.painted_bands(), vec![0, 792]);
    assert_eq!(full.len(), 612 * 792 * 4);
    // Nothing changed: nothing to draw.
    assert!(s.paint_page(0, 1.0, false).unwrap().is_empty());
    assert!(s.painted_bands().is_empty());
    // Typing in the title redraws a band around it, matching a full render of those rows.
    s.run("text.insert", r#"{"text":"New "}"#).unwrap();
    let band = s.paint_page(0, 1.0, false).unwrap();
    let rows = s.painted_bands();
    assert_eq!(rows.len(), 2, "{rows:?}");
    let (top, bottom) = (rows[0] as usize, rows[1] as usize);
    assert!(bottom - top < 200, "{rows:?}");
    assert_eq!(band.len(), (bottom - top) * 612 * 4);
    let whole = s.render_page(0, 1.0).unwrap();
    let same = band.iter().zip(&whole[top * 612 * 4..bottom * 612 * 4]).filter(|(a, b)| a.abs_diff(**b) > 8).count();
    assert!(same < band.len() / 1000, "{same} bytes differ from a full render");
    // A page-wide change (a watermark) repaints everything; so does asking for it.
    s.run("design.watermark", r#"{"text":"DRAFT"}"#).unwrap();
    s.paint_page(0, 1.0, false).unwrap();
    assert_eq!(s.painted_bands(), vec![0, 792]);
    s.paint_page(0, 1.0, true).unwrap();
    assert_eq!(s.painted_bands(), vec![0, 792]);
}

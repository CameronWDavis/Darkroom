use super::*;

fn state(p: &mut PresentationStudio) -> Value {
    serde_json::from_str(&p.state()).unwrap()
}

/// The centre of the first shape on the current slide, from the engine's own inspection.
fn first_shape_centre(p: &mut PresentationStudio) -> (f64, f64) {
    let slide: Value = serde_json::from_str(&p.run("slide.inspect", "{}").unwrap()).unwrap();
    let shape = &slide["shapes"][0];
    // `box` is [x, y, width, height] in points.
    let b: Vec<f64> = shape["box"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    let (x, y, w, h) = (b[0], b[1], b[2], b[3]);
    (x + w / 2.0, y + h / 2.0)
}

fn press(p: &mut PresentationStudio, kind: &str, x: f64, y: f64) {
    p.pointer(&json!({"kind": kind, "x": x, "y": y}).to_string()).unwrap();
}

#[test]
fn a_new_session_has_one_slide_and_a_catalog() {
    let mut p = PresentationStudio::new();
    let s = state(&mut p);
    assert_eq!(s["slides"], 1);
    assert!(s["size"]["w"].as_f64().unwrap() > s["size"]["h"].as_f64().unwrap(), "slides are landscape by default");
    let catalog: Vec<Value> = serde_json::from_str(&p.catalog()).unwrap();
    assert!(catalog.len() > 150, "only {} commands", catalog.len());
    assert!(catalog.iter().any(|c| c["id"] == "file.openBytes"));
}

#[test]
fn slides_render_at_the_requested_scale() {
    let mut p = PresentationStudio::new();
    let s = state(&mut p);
    let (w, h) = (s["size"]["w"].as_f64().unwrap(), s["size"]["h"].as_f64().unwrap());
    let px = p.render_slide(0, 0.5, true).unwrap();
    let [rw, rh] = p.rendered_size()[..] else { panic!() };
    assert_eq!((rw, rh), ((w * 0.5).ceil() as u32, (h * 0.5).ceil() as u32));
    assert_eq!(px.len(), (rw * rh * 4) as usize);
    assert!(p.render_slide(5, 1.0, false).is_err(), "there is no sixth slide");
    // A huge zoom is capped instead of allocating gigabytes.
    p.render_slide(0, 16.0, false).unwrap();
    let [bw, bh] = p.rendered_size()[..] else { panic!() };
    assert!(f64::from(bw) * f64::from(bh) <= MAX_PIXELS * 1.01);
}

#[test]
fn clicking_typing_and_undo_go_through_the_engine() {
    let mut p = PresentationStudio::new();
    let before = state(&mut p)["rev"].clone();
    // The default slide is a title slide: click into its title placeholder and type.
    let (x, y) = first_shape_centre(&mut p);
    press(&mut p, "down", x, y);
    press(&mut p, "up", x, y);
    p.type_text("Hello from Darkroom").unwrap();
    let s = state(&mut p);
    assert_ne!(s["rev"], before);
    assert!(s["text"]["caret"].is_array(), "typing leaves a caret: {}", s["text"]);
    let slide: Value = serde_json::from_str(&p.run("slide.inspect", "{}").unwrap()).unwrap();
    assert!(slide.to_string().contains("Hello from Darkroom"));
    assert_eq!(s["canUndo"], true);

    p.key("Escape", "{}").unwrap();
    p.run("edit.undo", "{}").unwrap();
    let slide: Value = serde_json::from_str(&p.run("slide.inspect", "{}").unwrap()).unwrap();
    assert!(!slide.to_string().contains("Hello from Darkroom"), "undo takes the typing back");
}

#[test]
fn selecting_a_shape_reports_its_handles() {
    let mut p = PresentationStudio::new();
    let (x, y) = first_shape_centre(&mut p);
    press(&mut p, "down", x, y);
    press(&mut p, "up", x, y);
    p.key("Escape", "{}").unwrap();
    let s = state(&mut p);
    let shapes = s["shapes"].as_array().unwrap();
    assert_eq!(shapes.len(), 1, "{s}");
    assert_eq!(shapes[0]["handles"].as_array().unwrap().len(), 8);
    assert_eq!(shapes[0]["corners"].as_array().unwrap().len(), 4);
}

#[test]
fn a_deck_round_trips_through_pptx() {
    let mut p = PresentationStudio::new();
    p.run("slide.duplicate", "{}").unwrap();
    assert_eq!(state(&mut p)["slides"], 2);
    let bytes = p.save("deck.pptx", "pptx").unwrap();
    assert!(bytes.starts_with(b"PK"), "a PPTX is a zip");
    assert_eq!(state(&mut p)["dirty"], false, "saving marks the deck saved");

    let mut q = PresentationStudio::new();
    q.open("deck.pptx", &bytes).unwrap();
    let s = state(&mut q);
    assert_eq!(s["slides"], 2);
    assert_eq!(s["docs"].as_array().unwrap().len(), 2, "the opened deck sits beside the blank one");

    let pdf = q.save("deck.pdf", "pdf").unwrap();
    assert!(pdf.starts_with(b"%PDF"));
    assert!(q.save("deck.key", "key").is_err());
}

#[test]
fn junk_and_oversize_files_are_refused() {
    let mut p = PresentationStudio::new();
    assert!(p.open("junk.pptx", b"not a presentation").is_err());
    assert!(p.open("big.pptx", &vec![0u8; MAX_FILE + 1]).is_err());
    assert_eq!(state(&mut p)["docs"].as_array().unwrap().len(), 1, "nothing was added");
    assert!(p.add_font(b"not a font").is_err());
}

#[test]
fn tools_and_bad_input_are_handled() {
    let mut p = PresentationStudio::new();
    p.set_tool(r#"{"kind":"shape","preset":"rect"}"#).unwrap();
    assert!(p.set_tool(r#"{"kind":"laser"}"#).is_err());
    assert!(p.pointer("not json").is_err());
    assert!(p.run("no.such.command", "{}").is_err());
    assert!(p.run("slide.go", "not json").is_err());
    // Drawing a rectangle adds one shape.
    let before = serde_json::from_str::<Value>(&p.run("slide.inspect", "{}").unwrap()).unwrap()["shapes"].as_array().unwrap().len();
    press(&mut p, "down", 40.0, 40.0);
    press(&mut p, "drag", 140.0, 120.0);
    press(&mut p, "up", 140.0, 120.0);
    let after = serde_json::from_str::<Value>(&p.run("slide.inspect", "{}").unwrap()).unwrap()["shapes"].as_array().unwrap().len();
    assert_eq!(after, before + 1);
}

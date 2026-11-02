//! Native Darkroom controls use Gridcraft's engine, without its desktop UI.
use gridcraft_engine::{core::CellRef, Session};
use serde_json::{json, Value};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct OfficeStudio {
    session: Session,
}

#[wasm_bindgen]
impl OfficeStudio {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        console_error_panic_hook::set_once();
        let mut session = Session::new();
        session.prefs.user_name = "Darkroom".into();
        session.new_workbook();
        Self { session }
    }

    pub fn execute(&mut self, command: &str, params: &str) -> Result<String, String> {
        let params: Value = serde_json::from_str(params).map_err(|e| e.to_string())?;
        let result = self.session.execute(command, params).map_err(|e| e.to_string())?;
        // This front end supplies its own dialogs; do not accumulate unused UI requests.
        self.session.ui_requests.clear();
        Ok(result.to_string())
    }

    /// Read only the viewport, with resolved theme colours and display formatting.
    pub fn viewport(&self, row: u32, col: u32, rows: u32, cols: u32) -> Result<String, String> {
        if rows > 100 || cols > 50 || row.saturating_add(rows) > 1_048_576 || col.saturating_add(cols) > 16_384 {
            return Err("Viewport is outside the worksheet limits".into());
        }
        let d = self.session.doc().map_err(|e| e.to_string())?;
        let sh = d.wb.active().ok_or("No active worksheet")?;
        let mut cells = Vec::new();
        for r in row..row + rows {
            for c in col..col + cols {
                let at = CellRef::new(r, c);
                let st = d.wb.styles.get(sh.style_id(at));
                cells.push(json!({
                    "row": r, "col": c, "address": at.a1(),
                    "text": gridcraft_engine::display::cell_text(&d.wb, sh, at),
                    "input": sh.input_text(at), "style": st,
                    "color": st.font.color.hex(&d.wb.theme),
                    "fill": st.fill.fg.hex(&d.wb.theme),
                    "numeric": sh.value(at).is_number(),
                }));
            }
        }
        Ok(json!({"cells": cells}).to_string())
    }
}

impl Default for OfficeStudio {
    fn default() -> Self { Self::new() }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(s: &mut OfficeStudio, cmd: &str, p: Value) -> Value {
        serde_json::from_str(&s.execute(cmd, &p.to_string()).unwrap()).unwrap()
    }
    #[test]
    fn formulas_history_and_excel_roundtrip() {
        let mut s = OfficeStudio::new();
        run(&mut s, "range.setValues", json!({"range":"A1", "values":[[2,3,"=SUM(A1:B1)"]]}));
        assert_eq!(run(&mut s, "cell.get", json!({"cell":"C1"}))["value"].as_f64(), Some(5.0));
        run(&mut s, "cell.set", json!({"cell":"A1","input":"7"}));
        assert_eq!(run(&mut s, "cell.get", json!({"cell":"C1"}))["value"].as_f64(), Some(10.0));
        run(&mut s, "edit.undo", json!({}));
        assert_eq!(run(&mut s, "cell.get", json!({"cell":"C1"}))["value"].as_f64(), Some(5.0));
        let file = run(&mut s, "file.saveBytes", json!({"format":"xlsx"}));
        let mut reopened = OfficeStudio::new();
        run(&mut reopened, "file.open", json!({"name":"test.xlsx","base64":file["base64"]}));
        assert_eq!(run(&mut reopened, "cell.get", json!({"cell":"C1"}))["formula"], "=SUM(A1:B1)");
        assert!(s.viewport(0, 0, 101, 1).is_err());
    }
}

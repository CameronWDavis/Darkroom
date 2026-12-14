// Workspace switching, and the entry point for the video studio. The editor
// itself lives in ./video/: model.js (the sequence and its rules), renderer.js
// (WebGL compositing and grading), engine.js (playback, audio, export) and
// ui.js (bin, timeline and inspector). Media never leaves this browser.
import { startVideo, pauseVideo, isExporting } from "./video/ui.js";

const $ = (id) => document.getElementById(id);

const HINTS = { image: "Develop, retouch, and refine", pdf: "Organize, comment, fill, sign, redact, and protect", video: "Cut, grade, title, and mix", office: "Spreadsheets, formulas, and everyday office work", illustrator: "Draw, shape, and compose vector artwork", document: "Write, format, review, and export documents", slides: "Build, design, and present slide decks" };
const LABELS = { image: "Image studio", pdf: "Edit PDF", video: "Video studio", office: "Office sheets", illustrator: "Illustrator", document: "Document editor", slides: "Slides" };
const menu = $("workspace-menu"), trigger = $("workspace-menu-button");
function closeMenu(focus = false) { menu.hidden = true; trigger.setAttribute("aria-expanded", "false"); if (focus) trigger.focus(); }
trigger.onclick = () => { menu.hidden = !menu.hidden; trigger.setAttribute("aria-expanded", String(!menu.hidden)); };
document.addEventListener("click", e => { if (!e.target.closest(".workspace-picker")) closeMenu(); });
document.addEventListener("keydown", e => {
  if (menu.hidden) return;
  if (e.key === "Escape") { e.preventDefault(); closeMenu(true); }
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) && e.target.closest(".workspace-picker")) {
    e.preventDefault();
    const buttons = [...menu.querySelectorAll("button")], i = buttons.indexOf(document.activeElement);
    buttons[e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (i + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length].focus();
  }
});
document.querySelector(".workspace-picker").addEventListener("focusout", () => setTimeout(() => {
  if (!document.activeElement.closest(".workspace-picker")) closeMenu();
}, 0));

function switchWorkspace(mode) {
  if (isExporting()) { $("v-status").textContent = "Finish or cancel the export before changing workspace."; return; }
  const isVideo = mode === "video";
  $("image-workspace").hidden = mode !== "image";
  $("sleeve").hidden = mode !== "image";
  document.querySelector(".bar-actions").hidden = mode !== "image";
  $("pdf-workspace").hidden = mode !== "pdf";
  $("video-workspace").hidden = !isVideo;
  $("office-workspace").hidden = mode !== "office";
  $("illustrator-workspace").hidden = mode !== "illustrator";
  $("document-workspace").hidden = mode !== "document";
  $("slides-workspace").hidden = mode !== "slides";
  for (const name of Object.keys(HINTS)) {
    $("mode-" + name).classList.toggle("selected", name === mode);
    $("mode-" + name).setAttribute("aria-pressed", String(name === mode));
  }
  $("workspace-hint").textContent = HINTS[mode];
  $("workspace-label").textContent = LABELS[mode];
  closeMenu(true);
  if (isVideo) startVideo(); else pauseVideo();
  document.dispatchEvent(new CustomEvent("workspacechange", { detail: mode }));
  window.dispatchEvent(new Event("resize"));
}

$("mode-image").onclick = () => switchWorkspace("image");
$("mode-video").onclick = () => switchWorkspace("video");
$("mode-pdf").onclick = () => switchWorkspace("pdf");
$("mode-office").onclick = () => switchWorkspace("office");

$("mode-illustrator").onclick = () => switchWorkspace("illustrator");
$("mode-document").onclick = () => switchWorkspace("document");
$("mode-slides").onclick = () => switchWorkspace("slides");

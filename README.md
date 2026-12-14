# Darkroom — Browser Creative & Office Studio

Darkroom is an in-browser spreadsheet, video, image, vector, word-processing, presentation and PDF editor for editing photos, retouching images, writing and formatting documents, building slide decks, marking up and signing PDFs, and cutting, grading, and titling video. It brings a Photoshop-inspired image workspace, a Word-style document editor, a PowerPoint-style slides workspace, an Acrobat-style PDF workspace and a Premiere-inspired multi-track video editor together in one local creative studio.

Import files from your computer, make your edits, and export the result—all processing happens in your browser. Your images and videos are never uploaded to a server.

## What you can do

- **Edit images:** crop, rotate, flip, cut out subjects with a lasso, draw with brushes, and refine color and detail.
- **Edit PDFs:** organize, merge and split pages; highlight, comment and draw; fill in forms and sign; add text and images; redact; and protect with a password.
- **Edit video:** cut clips together on a multi-track timeline with transitions, color grading, titles, captions, motion, and a music track, then export MP4 or WebM.
- **Draw vector art:** pen, pencil and shape tools, point editing, pathfinder, alignment, layers, artboards and type, exported as SVG, PDF, PNG or JPEG.
- **Office sheets:** edit Excel-style worksheets with formulas, formatting, sorting, undo/redo and local Excel/CSV import and export.
- **Work locally:** keep original media on your machine and save image projects as portable `.darkroom` files.

## Getting started

1. Open the top-left workspace menu and choose **Image studio**, **Edit PDF**, **Video studio**, **Illustrator**, or **Office sheets**.
2. Import an image or video from your computer. Images can also be dropped onto the image workspace.
3. Use the tools and properties panel to make adjustments.
4. Export the finished image or video. Use **Save project** in Image studio to preserve your originals and editable instructions, or **Save…** in Video studio to keep the sequence.

Edits are kept in memory during your session. Save or export your work before closing or reloading the page.

## Office sheets

The top-left workspace menu opens a native spreadsheet interface built over
[Gridcraft](https://github.com/storytold/gridcraft)'s Rust engine, compiled to
WebAssembly. Cargo resolves the library dependency; no separate app checkout,
iframe, or hosted spreadsheet service is needed. The exact engine revision is
recorded in `Cargo.lock`. Workbooks stay in memory when switching workspaces.

- Create workbooks, switch between open workbooks, add and rename worksheets.
- Open `.xlsx`, `.csv`, and `.tsv` files up to 50 MB; download Excel workbooks or
  export the active worksheet as CSV. CSV exports contain values, not workbook formatting.
- Enter text, numbers and formulas in the formula bar; double-click a cell or
  press F2 to edit. Gridcraft handles calculation and formula dependencies.
- Select ranges by dragging, Shift-clicking, or entering a range in the name box.
  Navigate with arrows, Enter and Tab; Shift+arrows extends the selection.
- Copy, cut and paste ranges, fill down, undo/redo, sort, insert/delete rows and
  columns, and format fonts, colors, alignment and numbers.
- The viewport renders only visible cells. Scroll to extend the grid, or jump
  directly to an address such as `AZ2000` in the name box.

This first native interface does not expose every Gridcraft tool. Charts, pivot
tables, merged-cell layout, conditional-format previews, filters, variable row/column
sizes and print layout are not rendered by Darkroom yet. Gridcraft owns imported
workbook data; the grid is a simplified view, not an Excel layout preview.
Save/download before closing or refreshing. There is no automatic disk save.

Build the spreadsheet engine alongside the existing engines (Rust stable and the
`wasm32-unknown-unknown` target required):

```sh
cargo test --locked -p darkroom-office
cargo build --locked --release --target wasm32-unknown-unknown -p darkroom-office
# Use the wasm-bindgen-cli version matching Cargo.lock, as in the workflow.
wasm-bindgen --target web --out-dir web/office/pkg target/wasm32-unknown-unknown/release/darkroom_office.wasm
```

Serve `web/`, then run `node tests/office_editor.browser.cjs` with Playwright
installed (`DARKROOM_URL` defaults to `http://localhost:8080`; `PLAYWRIGHT_MODULE`
and `CHROME_PATH` may point to an existing local installation). The Pages build
includes this engine automatically. Gridcraft is MIT OR Apache-2.0; license copies
ship in `web/office/licenses/`.

## Image studio

- Neutral dark workspace with a left tool rail, right properties panel with collapsible sections, and document filmstrip.
- **Layers:** imported photos, editable text, drawings, shapes, gradients, fills, copied selections, retouching, and adjustments in an ordered stack above the photo, with visibility, naming, opacity, 11 blend modes, duplication, and deletion. New layers are added just above the selected one. Select a drawing layer before painting or erasing; new shapes and gradients get their own layers. The original photo stays at the bottom and can be made transparent with its opacity control.
- **Groups and clipping masks:** Ctrl/Cmd- or Shift-click layers to select several, then **Group** (Ctrl/Cmd+G) or **Ungroup** (Ctrl/Cmd+Shift+G). Groups nest up to five levels, fold open and closed, and have their own visibility, opacity, mask, and blend mode. The default *Pass through* blend lets adjustments inside a group reach the layers below it; any other mode composites the group on its own first. **Clip** (Ctrl/Cmd+Alt+G) constrains a layer to the shape of the layer or group directly below it — for example a texture or a clipped adjustment that recolors only one layer. Move up/down steps layers into and out of open groups.
- **Selections (W):** rectangle, ellipse, freehand lasso, and magic wand (tolerance, contiguous). Start a new selection or add, subtract, or intersect; Shift adds and Alt/Option subtracts while you drag. Refine with feather, expand/contract, smooth, and **Refine edge**, an edge-aware filter that pulls the outline onto edges in the photo for hair and soft subjects. Turn a selection into the selected layer's mask, a masked adjustment layer, a filled layer, a copy of the photo on its own layer, or a crop. Select all (Ctrl/Cmd+A), deselect (Ctrl/Cmd+D), and invert (Ctrl/Cmd+Shift+I). Selections take part in undo but are not saved in projects; the masks made from them are.
- **Editable text:** multiline text in Lato, Rubik, Caladea, or Liberation Mono, or a font you import (.ttf/.otf). Regular, bold, and italic (synthesized when a font has no italic), letter spacing, color, size, line spacing, and left, center, right, or justified alignment. With **T**, drag on the canvas to move the selected text; with no text selected, click to place point text or drag out a **paragraph box** that wraps lines, then drag the box's edge handle to rewrap it. Text renders at export resolution and remains editable in saved projects; imported fonts are saved inside projects that use them.
- **Photo layers:** click **+ Photo** to place another image in the current document. Each photo retains its original bytes in saved projects; duplicates share the same asset.
- **Transform handles (V):** drag the selected layer to move it, drag a corner to resize it, or use the round handle to rotate. Proportional resizing is on by default; Shift snaps rotation to 15°. Numeric controls provide precise placement and scaling.
- **Layer masks (M):** add a mask, then paint black to hide or white to reveal. Brush size and opacity, invert, disable, and remove controls are nondestructive. Masks move with transformed layers.
- **Adjustment layers:** brightness, contrast, exposure, saturation, and warmth affect the original and all layers below the adjustment. Reorder it to change its scope, lower its opacity to mix the result, or mask it to target an area.
- **Layer styles:** drop shadow, outline, outer glow, inner glow, and bevel (size, depth, light angle, highlight and shadow colors) on photos, text, drawings, shapes, gradients, fills, and copies. Styles stay editable and render at export resolution.
- **Retouching:** **Clone stamp (S)** — Alt/Option-click a source, then paint; **Healing brush (J)** — paint over a blemish and Darkroom picks a matching patch nearby, or Alt/Option-click a source; healing blends the patch into the surrounding color and light. **Dodge and burn (O)** lighten or darken shadows, midtones, or highlights. Brush size, hardness, and opacity/exposure are adjustable. Strokes go on a retouch layer that samples the layers beneath it, so the photo is never altered and each stroke can be undone or masked.
- **Guides, snapping, and alignment:** add vertical and horizontal guides from the Arrange panel, type exact positions, or drag them with the Transform tool (drag one off the image to delete it). Moving a layer snaps its edges and center to guides, the optional grid, the image edges and center, and other layers; hold Alt/Option to move freely. Align the selected layers' edges or centers to the canvas or to each other, and distribute three or more evenly. Guides are saved with the project.
- **Tools:** hand (pan), crop with aspect ratios, lasso cutouts, brush and paint eraser, gradient, shapes, and image color sampling.
- **Basic:** brightness, contrast, exposure (±2 stops), saturation, and temperature.
- **Levels:** input black/white points, midtone gamma, output range, and **Auto** levels.
- **Curves:** a master RGB curve plus separate red, green, and blue curves, drawn over the channel's histogram.
- **Color:** hue rotation, vibrance, shadows/highlights recovery, photo filters (warming, cooling, sepia, and custom colors), black & white, and inversion.
- **Effects and filters:** sharpen, blur, film grain (color or monochrome), vignette, pixelate, posterize, and threshold.
- **Gradient tool:** linear or radial, fading to a color or to transparent, with 11 blend modes (multiply, screen, overlay, soft light, and more) and opacity.
- **Shape tool:** rectangles, ellipses, and lines with fill and stroke. Hold **Shift** for squares, circles, and 45° lines.
- RGB and luminance histogram, a History panel you can click to jump to any step, zoom up to 800%, Ctrl+scroll zoom, Space-drag panning, and original comparison.
- Undo/redo, nondestructive project saving, and full-resolution PNG, JPEG, or lossless WebP export, resized from 25% to 200%.
- Shortcuts: **V** transform, **M** mask brush, **W** select, **S** clone, **J** heal, **O** dodge/burn, **T** text, **H** hand (or hold **Space**), **B** brush, **E** eraser, **G** gradient, **U** shapes, **C** crop, **L** lasso, **I** eyedropper, **[ ]** size, **\\** compare, **Escape** exit tool, **Ctrl/Cmd+Z** undo, **Ctrl/Cmd+Shift+Z** redo, **Ctrl/Cmd+= / − / 0** zoom, **Ctrl/Cmd+O / S** open/save project, **Ctrl/Cmd+Shift+E** export, **Ctrl/Cmd+G** group, **Ctrl/Cmd+Alt+G** clip, **Ctrl/Cmd+A / D** select all / deselect, **Ctrl/Cmd+; / '** guides / grid, **?** list all shortcuts.

Gradients, shapes, and brushwork are stored in source-image coordinates, so they stay attached to the subject through later crops, rotations, and flips. The filmstrip switches between independent documents; the Layers panel manages the overlay stack within each document. Global color adjustments affect the photo beneath the layers. Perspective transforms and PSD import/export are not implemented; groups move as a unit but cannot be scaled or rotated as one. Masks and styles are rasterized within the original document bounds before the layer transform; content or effects outside those bounds are clipped. Photo previews use cached images up to 1024 px; export decodes the originals. Complex-script shaping, emoji, and per-character styling are not supported in text. The magic wand and spot healing sample the original photo, not the layers above it. Very large selections are rasterized at up to 2048 px on the long edge before being scaled to the export. The eraser removes brush marks from the selected drawing layer without removing the source photograph. Older projects open with their existing artwork migrated into layers; new projects use format v6 and require an updated Darkroom to reopen.

## Size limits

Everything is processed inside the browser tab, so Darkroom refuses files that would exhaust its memory or that look like decompression bombs. Limits are checked before a file is read whenever possible, and the engine checks them again:

| What | Limit |
| --- | --- |
| Image file | 100 MB |
| Image dimensions | 16,384 px on the longest edge, 64 megapixels in total |
| Open images | 32 documents; 768 MB of original files and cached photo-layer previews |
| Project (`.darkroom`) file | 800 MB, with at most 152 entries |
| Project contents once decompressed | 768 MB total, 16 MB manifest |
| Compression ratio inside a project | 100:1 for any entry over 1 MB (zip-bomb protection) |
| Export | 16,384 px per edge and 64 megapixels after resizing |
| Imported photo assets | 64 per session/project; original image limits apply |
| Image overlay layers / text | 128 layers and groups, groups nested 5 deep; 1,000 characters per text layer, 4,000 per image |
| Imported fonts | 16 per session, 20 MB each |
| Guides / selection shapes | 64 guides per image; 64 combined shapes per selection |
| Video studio: video / audio / image file | 8 GB / 1 GB / 50 MB (images also 16,384 px and 64 MP) |
| Video studio: media bin and timeline | 64 files, 500 timeline items, 200 markers |
| Video project (`.json`) and captions (`.srt`) | 5 MB and 2 MB |
| Video export | 20 minutes of output |

Unused photo assets are retained in the current session so undo can restore removed layers. Saving includes only assets still referenced by layers, once per document; saving and reopening releases unused assets.

Sizes declared inside a zip are never trusted on their own: each entry is read through a hard cap, and its real decompressed size and ratio are measured. Image headers are checked for dimensions before any pixels are decoded. Video project files are rebuilt field by field from known defaults, so unknown keys and out-of-range values never reach the editor. The limits live in [src/limits.rs](src/limits.rs) and [web/video/model.js](web/video/model.js).

## Edit PDF

The **Edit PDF** workspace opens, edits and saves PDFs with the engine of [PdfCraft](https://github.com/storytold/pdfcraft), an open-source reimplementation of Adobe Acrobat in Rust, compiled to WebAssembly and loaded the first time you open the tab. Several PDFs can be open at once in tabs; drop files on the viewer or use **Open**.

- **View and find:** continuous pages with fit-width, fit-page and 25–600% zoom (Ctrl/Cmd+scroll), page thumbnails, page labels, and search with match-case and whole-word options. Select text with the Select tool and copy it with Ctrl/Cmd+C.
- **Organize pages:** select thumbnails (click, Ctrl/Cmd-click, Shift-click) to rotate, delete, duplicate or move them, drag thumbnails to reorder, insert blank pages or pages from another PDF (merge), extract the selection as a new PDF, or split every *n* pages.
- **Comment:** highlight, underline and strike through text; sticky notes with replies; text boxes; freehand drawing; rectangles, ovals, lines and arrows; and Acrobat's standard stamps. Choose color, opacity, line width and author. Move comments with the Select tool, edit or delete them in the panel, and find them all in the Comments list.
- **Fill & Sign:** fill text fields, check boxes, radio buttons and lists right on the page; type text anywhere; add check, cross and dot marks; and sign with a drawn or typed signature (or click a signature field). Clear the form or flatten fields into the page. These are visible signatures, like Acrobat's Fill & Sign, not certificate-based digital signatures.
- **Edit:** add page text (Helvetica, Times or Courier, with size, color, weight and alignment) and PNG or JPEG images; flatten comments; or send a page to Image studio at 144 dpi for retouching.
- **Redact:** mark areas, or every match of a word or phrase, then apply the marks to remove the text, images and drawings beneath them from the file for good.
- **Protect and describe:** AES-256 password protection with open and permissions passwords (printing, changes, copying), removal of security, and title, author, subject and keywords.
- Every change can be undone and redone (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z). **Save PDF** (Ctrl/Cmd+S) writes the edited document; unchanged documents are appended to rather than rewritten, so the original bytes remain inside the saved file. Shortcuts: **V** select, **H** hand (or hold Space), **N** note, **D** draw, **X** text box, **Delete** removes the selected comment.

Protected PDFs ask for their password when opened. Editing existing page text and digital signatures with certificates are not offered yet. The PDF engine is about 5.5 MB to download (compressed) and is fetched only when the Edit PDF tab is first opened.

## Video studio

A multi-track editor modelled on Premiere Pro's workflow, rendered on the GPU with WebGL 2.

- **Media bin:** import video, audio, and still images; thumbnails, durations, and usage counts. Drag media onto a track or double-click to add it.
- **Timeline:** V2 for titles, captions, and graphics, V1 for the main picture, and A2 for music and sound. V1 is magnetic: clips butt together, and deleting one closes the gap (ripple delete).
- **Editing:** selection and razor tools, split at playhead, drag to reorder, edge trimming that respects source media length, snapping to clip edges, the playhead, and markers, duplicate, 100-step undo, and timeline zoom.
- **Transitions:** cross dissolve, dip to black or white, wipes in four directions, push, slide, iris, cross zoom, clock wipe, and film dissolve, with adjustable duration and *Apply to all cuts*.
- **Color (Lumetri-style):** exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, saturation, and vibrance; creative looks (teal & orange, faded film, black & white, noir, warm vintage, cool, bleach bypass, vivid) with intensity; faded film, sharpen, vignette; and shadow/midtone/highlight color wheels. Copy and paste grades, or paste to every clip.
- **Motion:** fit or fill the frame, scale, position, rotation, and opacity, with optional animation to end values and easing — including a one-click Ken Burns move.
- **Titles and captions:** fonts, size, color, bold/italic, alignment, background box, outline, and shadow; entrance and exit animations (fade, slide, pop, typewriter); presets for centered titles, lower thirds, and captions. Import and export SubRip (`.srt`) captions.
- **Audio:** per-clip volume, mute, and fade in/out; constant-power crossfades through transitions; a music track with its own fades; master volume; waveforms for audio files up to 40 MB; and a level meter.
- **Sequence settings:** 16:9, 9:16, 1:1, 4:5, 4:3, or 21:9 at 480p, 720p, or 1080p and 24–60 fps.
- **Monitor and scopes:** frame-accurate timecode, frame stepping, loop playback, a luma waveform, and *Export frame* to PNG.
- **Projects:** save the sequence as a small JSON file. Media is referenced by name and size rather than embedded, because video is far too large to bundle; on open, use *Relink* to point at the files, as with Premiere's offline media.
- **Export:** MP4 (H.264 + AAC) or WebM (VP9/VP8 + Opus), whichever the browser can encode, at four quality levels, or audio only.

Shortcuts: **Space** play/pause, **J / K / L** back, stop, play, **← / →** one frame (**Shift** for one second), **↑ / ↓** previous/next edit point, **Home / End**, **V** selection, **C** razor, **S** snapping, **Ctrl/Cmd+K** split at playhead, **Delete** delete (ripple on V1), **M** marker, **T** title, **= / −** zoom, **\\** fit timeline, **Ctrl/Cmd+Z / Shift+Z** undo/redo, **Ctrl/Cmd+D** duplicate, **Ctrl/Cmd+O / S** open/save project, **Ctrl/Cmd+M** export.

Export plays the sequence in real time through the same GPU compositor as the preview, and records it with MediaRecorder, so a two-minute edit takes two minutes. Keep the tab visible; switching away cancels recording to avoid frozen frames. Clips play from the source files through `<video>` elements, so supported formats are whatever your browser can decode, usually MP4 (H.264) and WebM.

## Privacy and storage

All media processing runs locally in the browser. Darkroom does not upload your files or automatically save media or edits to browser storage. PDFs are opened, edited and saved inside the page, and their passwords never leave it.

The page makes no requests to other sites: its interface fonts are served from `web/fonts/ui/`, and a Content-Security-Policy in `index.html` allows scripts, styles, fonts and connections only from Darkroom's own origin, so a bug or a malicious file cannot send your work anywhere. Your media remains on your machine.

## Build and run locally

The image engine (`src/`) and the PDF engine (`pdf/`, a bridge over [PdfCraft](https://github.com/storytold/pdfcraft)'s crates, pinned to one commit) are written in Rust and compiled to WebAssembly. The interface uses HTML, CSS, and JavaScript; video editing uses browser media APIs.

Prerequisites: Rust 1.90 or newer (required by PdfCraft), `wasm-pack`, and Python 3 for the local web server.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
wasm-pack build --target web --out-dir web/pkg
wasm-pack build pdf --target web --out-dir ../web/pdf/pkg
python3 tools/serve.py
```

Open [Darkroom at localhost:8080](http://localhost:8080). `tools/serve.py` is Python's static file server with a deeper connection queue; plain `python3 -m http.server` can reset some of the many modules and engines the page loads at once. The video workspace also works without the WebAssembly builds. The image studio and the PDF workspace each display an error if their engine is missing.

PdfCraft keeps small safety patches to the `hayro` renderer and `lopdf` in its repository; the root `Cargo.toml` applies the same patches from the pinned commit. Update the commit in `pdf/Cargo.toml` and in that `[patch.crates-io]` table together.

Video import and export support depends on the codecs and media APIs available in your browser. The export controls report when the browser cannot encode a video or apply its color adjustments.

## Publish the website

The included [GitHub Actions workflow](.github/workflows/pages.yml) tests the app, compiles the image engine, and packages the complete `web` directory. Pushes and pull requests to `main` build the website; publishing is a separate, manual choice.

Commit and push the source files, `Cargo.lock`, and `.github/workflows/pages.yml` to GitHub first. The generated `web/pkg` and `web/pdf/pkg` directories are intentionally ignored by Git: the workflow rebuilds it with a binding generator that matches `Cargo.lock`.

### Download the website for your own page

1. Open the repository's **Actions** tab and select **Build website and publish Pages**.
2. Open a successful run, or choose **Run workflow** on `main` with **Publish this build to GitHub Pages** unchecked.
3. Download the **darkroom-web** artifact from the completed run's **Artifacts** section and unzip it.
4. Copy the extracted contents to your website's published directory, or a subfolder such as `darkroom/`.

Keep `index.html`, `styles.css`, `app.js`, `video.js`, `.nojekyll`, and the entire `video/`, `pdf/`, `fonts/`, and `pkg/` folders together. Relative asset paths allow the editor to run in a subfolder. Serve it over HTTPS with `.wasm` files served as `application/wasm`; GitHub Pages handles this for you.

If your existing GitHub Pages site publishes from a branch, put these built files in its selected root or `docs` directory (or a subfolder within it). The GitHub Pages branch selector cannot publish directly from a folder named `web`; use the workflow below for this repository instead. Do not upload only the source `web` folder without the compiled `pkg` files—the image editor needs them.

### Publish this repository with GitHub Pages

1. In **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**.
2. In **Actions → Build website and publish Pages → Run workflow**, select `main` and check **Publish this build to GitHub Pages**.
3. Wait for the `build` and `deploy` jobs to finish. The deployment provides the live website URL.

For `CameronWDavis/Darkroom`, the default project URL will be `https://cameronwdavis.github.io/Darkroom/` unless a custom domain is configured. Repeat the manual publish step when you want to release updated code. Publishing from branches other than `main` is disabled.

See GitHub's [custom Pages workflow documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) for publishing settings and permissions. Visitors need only a supported browser; Rust and the build tools are required only to build the site.

## Feature inspiration and fonts

The layer and live-text workflow was inspired by [PhotoCraft](https://github.com/storytold/photocraft). This implementation uses Darkroom's own operation pipeline; it does not embed PhotoCraft's engine or copy its source code.

[Lato](https://www.latofonts.com/) Regular and Bold are bundled with the image engine for consistent local rendering. Copyright © 2010–2014 tyPoland Łukasz Dziedzic; distributed under the [SIL Open Font License](web/fonts/OFL.txt). Font files were obtained from the [Google Fonts Lato directory](https://github.com/google/fonts/tree/main/ofl/lato). Text is never sent to a font service.

The interface uses [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) (© 2022 The Bricolage Grotesque Project Authors), [Instrument Sans](https://github.com/Instrument/instrument-sans) (© 2022 The Instrument Sans Project Authors) and [IBM Plex Mono](https://github.com/IBM/plex) (© 2017 IBM Corp.), all under the SIL Open Font License (`web/fonts/ui/OFL-*.txt`). The files are the Latin and Latin Extended subsets distributed by Google Fonts, hosted with the site.

The image studio's other text families are loaded from `web/fonts/` the first time they are used: [Rubik](https://github.com/googlefonts/rubik) (© 2015 Hubert & Fischer, [SIL Open Font License](web/fonts/Rubik-OFL.txt)), [Caladea](https://github.com/huertatipografica/Caladea) (© 2012 Huerta Tipográfica, [Apache License 2.0](web/fonts/Caladea-LICENSE.txt)), and [Liberation Mono](https://github.com/liberationfonts/liberation-fonts) (© 2010 Google Corporation, © 2012 Red Hat, Inc., [SIL Open Font License](web/fonts/LiberationMono-OFL.txt)). The files are the unmodified versions distributed with LibreOffice.

The Edit PDF workspace is built on [PdfCraft](https://github.com/storytold/pdfcraft) (© the PdfCraft contributors, MIT OR Apache-2.0): its engine, renderer and document model crates are compiled into `web/pdf/pkg` unchanged. Darkroom's own code there is the bridge in `pdf/src` and the interface in `web/pdf`. The PdfCraft and ArtCraft names and logos are not used.

## Validation

```sh
cargo test --workspace
for f in web/app.js web/video.js web/video/*.js web/pdf/ui.js; do node --input-type=module --check < "$f"; done
node --test tests/*.test.mjs
```

For browser integration coverage, build the image engine, serve `web`, and run `node tests/image_layers.browser.cjs` with Playwright installed. The test covers text, drawing and shape layers, ordering, visibility, undo/redo, project reopening, and image export. Run `node tests/photo_layers.browser.cjs` for photo imports, transform handles, mask painting, adjustment ordering, styles, project reopening, and export, and `node tests/studio_tools.browser.cjs` for selections, glows and bevels, groups and clipping, guides, snapping and alignment, typography and imported fonts, retouching, and their project round trip. `node tests/unsaved_warning.browser.cjs` checks that every workspace warns before the page closes with unsaved work, and not otherwise. With the PDF engine built, `node tests/pdf_editor.browser.cjs` opens `tests/fixtures/form.pdf` and covers forms, comments and replies, Fill & Sign, added text and images, page organizing and extraction, search, redaction, properties, password protection, save and reopen, and sending a page to Image studio. Set `DARKROOM_URL` to test another preview URL.

## Illustrator workspace

Choose **Illustrator** in the top-left workspace menu. This is a native Darkroom
vector-editing surface backed by [Vectorcraft](https://github.com/storytold/vectorcraft)
Rust libraries. Cargo downloads the libraries and pins their revision in
`illustrator/Cargo.lock`; Darkroom does not embed Vectorcraft's desktop UI.

`web/illustrator/ui.js` owns the browser tools, controls and selection overlay.
It sends commands to `illustrator/src/lib.rs`, a small WebAssembly bridge to
Vectorcraft's document model, geometry, text, undo history and file encoders.
Artwork is displayed as an SVG image; imported SVG markup is never inserted into
the page's DOM. The engine loads when the workspace first opens, and artwork
remains in memory when switching workspaces. Download projects before closing
or reloading; a download is not an automatic save to the original file.

- **Tools:** Selection (V) with move, resize (Shift keeps proportions) and a rotate handle (Shift snaps to 15°); Direct Selection (A) to drag anchor points and their handles, Shift-click several points, Alt/Option-click a point to switch it between corner and smooth or a segment to add a point, and Delete to remove points; Pen (P), Pencil (N), Line (\\), Rectangle (M, optional corner radius), Ellipse (L), Polygon and Star (drag from the centre); Text (T); Eyedropper (I) to copy an object's fill, stroke and weight; Hand (H, or hold Space). Ctrl/Cmd+scroll zooms around the pointer.
- **Appearance:** solid, linear and radial gradient fills, stroke colour and weight, swatches (Shift-click for stroke), opacity, 16 blend modes, swap fill and stroke (Shift+X), and stroke caps, corners, dashes and arrowheads. New objects use the current settings; selecting an object loads its paint, as in Illustrator.
- **Arrange:** exact position and size, rotate by any angle, flip, arrange front and back, align edges and centres to the selection or the artboard (a single object aligns to the artboard), and distribute three or more objects. Moving snaps to the artboard's edges and centre and to other objects' edges and centres; hold Alt/Option to move freely.
- **Objects:** group, pathfinder (unite, subtract, intersect, exclude, divide), clipping masks, compound paths, outline stroke, offset path, simplify, expand, and lock, hide, unlock all and show all.
- **Type:** Lato, Rubik, Caladea and Liberation Mono in their regular, bold and italic styles, with size, tracking and alignment; Create Outlines turns text into shapes.
- **Layers and artboards:** new, rename, reorder and delete layers, with per-object visibility and locking; add, rename, resize, fit and delete artboards.
- **Files:** open SVG, Vectorcraft, PDF and Illustrator files; place pictures and other artwork; save an editable `.vectorcraft` project; export the current artboard as SVG, PDF, or PNG and JPEG at 1×, 2× or 4×; close documents; or send the artboard to Image studio for retouching.
- Shortcuts follow Illustrator: Ctrl/Cmd+Z / Shift+Z undo and redo, Ctrl/Cmd+C / X / V clipboard, Ctrl/Cmd+D duplicate, Ctrl/Cmd+G / Shift+G group, Ctrl/Cmd+[ / ] arrange (with Shift: to back/front), Ctrl/Cmd+J join, Ctrl+7 / 8 clipping mask and compound path (with Alt: release), Ctrl+2 / 3 lock and hide (with Alt: unlock and show all; browsers keep Cmd+digit for switching tabs), Ctrl/Cmd+Shift+O create outlines, Ctrl/Cmd+0 fit, arrow keys nudge (Shift: 10 pt), D default colours.

Open local SVG, Vectorcraft and supported PDF/Illustrator files. Save an editable
`.vectorcraft` project, or export artwork through the format selector. Support for
Illustrator files depends on the data Vectorcraft can import; this is not a
complete replacement for every Adobe Illustrator feature.

The vector engine has its own Cargo workspace because its PDF backend patches
differ from the existing PDF editor's. Build it with:

```sh
cargo test --locked --manifest-path illustrator/Cargo.toml
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path illustrator/Cargo.toml
wasm-bindgen --target web --remove-name-section --remove-producers-section --out-dir web/illustrator/pkg illustrator/target/wasm32-unknown-unknown/release/darkroom_illustrator.wasm
```

The engine is built for size (`opt-level = "z"`): it is about 10 MB to download compressed and loads the first time the workspace opens. The bundled type families are fetched from `web/fonts/` after it starts.

Use wasm-bindgen-cli 0.2.127, matching this engine's manifest and lockfile. The
Pages workflow builds it alongside the other engines. The browser integration
suite is `node tests/illustrator_editor.browser.cjs`, with the same environment
variables as the Office browser test. Vectorcraft's MIT/Apache-2.0 notices and PDF
backend notices ship in `web/illustrator/licenses/`.

## Document editor workspace

Choose **Document editor** in the top-left workspace menu. It is a Word-style
word processor backed by [WordCraft](https://github.com/storytold/wordcraft)
Rust libraries (© the WordCraft contributors, MIT OR Apache-2.0). Cargo downloads
them and pins their revision in `document/Cargo.lock`; Darkroom does not embed
WordCraft's desktop UI, and the WordCraft and ArtCraft names and logos are not used.

`document/src/lib.rs` is a small WebAssembly bridge that keeps one WordCraft
editing session in the page: it runs commands, reports the caret, selection and
formatting, rasterises pages and reads and writes files. `web/document/ui.js`
owns the ribbon, keyboard and mouse input, and the caret and selection overlay;
the pages themselves are drawn by WordCraft's layout and renderer, so what you
see is what prints and exports. Documents stay in memory when switching
workspaces. Download them before closing or reloading.

- **Writing:** type directly on the page; click to place the caret, drag to select, double-click for a word and triple-click for a paragraph; Shift+arrows extend the selection. Word's keyboard shortcuts work (Ctrl/Cmd+B / I / U, Ctrl/Cmd+Enter page break, Ctrl/Cmd+Shift+L bullets, Ctrl/Cmd+Shift+E track changes, F7 spelling and so on). Copy, cut and paste use the system clipboard and keep formatting; pasted or dropped pictures are inserted.
- **Home:** undo and redo, Format Painter, paragraph styles, fonts and sizes, bold, italic, underline, strikethrough, subscript and superscript, font colour, highlight, change case, clear formatting, bullets, numbering and multilevel lists, indents, alignment, line spacing, borders and shading, sort, formatting marks, and find and replace.
- **Insert:** cover page, blank page and page break, tables, pictures, shapes, text boxes, links, headers, footers and page numbers, date, and symbols. Double-click the top or bottom margin to edit the header or footer; click the body or press Esc to return.
- **Layout and Design:** margins, orientation, paper size, columns, breaks, line numbers, hyphenation, vertical alignment, paragraph indents and spacing, text wrapping and arrangement of objects, style sets, paragraph spacing presets, themes, watermarks, page colour and page borders.
- **References and Review:** table of contents, footnotes and endnotes, captions and table of figures, citation styles and bibliography, field updates; spelling and grammar, word count, proofing language, comments, track changes, and accepting or rejecting changes.
- **View:** zoom (or Ctrl/Cmd+scroll, and page width on phones), print, web and draft layouts, formatting marks, dark page and field codes.
- **All commands:** all of WordCraft's 650+ commands, searchable by name or ribbon location, can be run with JSON parameters, so features without a ribbon control here (mail merge, equations, SmartArt, outlining, macros and more) are still available.
- **Files:** new blank, letter, resume, report or sample documents; open Word (`.docx`, `.doc`, `.dotx`, Word XML), OpenDocument, RTF, HTML, Markdown and text files (password-protected Word documents ask for the password); save as `.docx` (Ctrl/Cmd+S); export PDF (Ctrl/Cmd+P), ODT, RTF, HTML, Markdown or plain text. Several documents can be open at once.

File fidelity follows WordCraft, which is in alpha: everyday documents round-trip
well, but this is not a complete replacement for every Microsoft Word feature.
Fonts the document names but the browser engine does not have are substituted;
the studio's Rubik, Caladea and Liberation Mono families are added when the
workspace opens.

The document engine has its own Cargo workspace (WordCraft needs Rust 1.95 and
its own PDF backend patch). Build it with:

```sh
cargo test --locked --manifest-path document/Cargo.toml
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path document/Cargo.toml
wasm-bindgen --target web --remove-name-section --remove-producers-section --out-dir web/document/pkg document/target/wasm32-unknown-unknown/release/darkroom_document.wasm
```

The engine is built for size: it is about 7 MB to download compressed and loads the first time the workspace opens. Use wasm-bindgen-cli 0.2.127. The browser integration suite is `node tests/document_editor.browser.cjs`, with the same environment variables as the other browser tests. WordCraft's MIT/Apache-2.0 notices and the bundled fonts' OFL licences ship in `web/document/licenses/`.

## Slides workspace

Choose **Slides** in the top-left workspace menu. It is a PowerPoint-style presentation editor
backed by [DeckCraft](https://github.com/storytold/deckcraft) Rust libraries (© the DeckCraft
contributors, MIT OR Apache-2.0). Cargo downloads them and pins their revision in
`presentation/Cargo.lock`; Darkroom does not embed DeckCraft's desktop UI, and the DeckCraft and
ArtCraft names and logos are not used.

`presentation/src/lib.rs` is a small WebAssembly bridge that keeps one DeckCraft session in the
page: it feeds it pointer and key events, runs commands, reports the selection, caret and
formatting, and renders slides. `web/presentation/ui.js` owns the ribbon, the slide rail, the
selection overlay, speaker notes and the slide show. Slides are drawn by DeckCraft's renderer, so
the editor, the thumbnails, the slide show and the PDF export match.

- **Editing:** click a placeholder and type; click a shape to select it and drag it, its handles or its rotate handle; Shift-click to add to the selection; arrow keys nudge (Alt: 1 pt); double-click to edit a shape's text. DeckCraft's keyboard shortcuts work (Ctrl/Cmd+B / I / U, Ctrl/Cmd+Shift+N new slide, Ctrl/Cmd+D duplicate, Ctrl/Cmd+Alt+G group). Copy, cut and paste use the system clipboard; pasted or dropped pictures and videos are inserted.
- **Home:** undo and redo, Format Painter, new slides by layout, change or reset a slide's layout, fonts and sizes, bold, italic, underline, strikethrough, super- and subscript, font colour, bullets and numbering, list levels, line spacing, alignment, text box and shape drawing tools (184 shapes), shape fill and outline, arrange, group, align and flip, and find and replace.
- **Insert:** duplicate slides, slides from an outline, tables, pictures, video, charts, SmartArt, text boxes, WordArt, slide numbers, dates, symbols and links.
- **Design:** themes, colour and font schemes, theme variants, slide size, backgrounds and slide numbering.
- **Transitions and slide show:** set a transition per slide or for all; present full screen from the start (F5) or the current slide. Arrow keys, Space and clicks move through the slides, hidden slides are skipped, and Esc ends the show. The slide show crossfades between slides; the transition you choose is saved in the file and plays in PowerPoint.
- **All commands:** all of DeckCraft's 330+ commands, searchable, with JSON parameters (animations, master slides, sections, comments and more).
- **Files:** new blank presentations or DeckCraft's starter decks (Briefing, Lesson, Pitch, Field Notes, Quarterly, Evening Talk); open PowerPoint files (`.pptx`, `.ppt`, `.pps`, `.potx`…); save `.pptx` (Ctrl/Cmd+S); export PDF (Ctrl/Cmd+P). Several presentations can be open at once.

Fonts a deck names but the browser engine does not bundle are substituted; the status bar lists
them. The studio's Rubik, Caladea and Liberation Mono families are added when the workspace opens.
DeckCraft is pre-1.0, so complex decks may not round-trip every PowerPoint feature.

The engine has its own Cargo workspace. Build it with:

```sh
cargo test --locked --manifest-path presentation/Cargo.toml
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path presentation/Cargo.toml
wasm-bindgen --target web --remove-name-section --remove-producers-section --out-dir web/presentation/pkg presentation/target/wasm32-unknown-unknown/release/darkroom_presentation.wasm
```

It is about 5 MB to download compressed and loads the first time the workspace opens. The browser
integration suite is `node tests/slides_editor.browser.cjs`. DeckCraft's MIT/Apache-2.0 notices,
its attribution list and the licences of the fonts compiled into the engine ship in
`web/presentation/licenses/`.

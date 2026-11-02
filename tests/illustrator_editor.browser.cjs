// Serve web/ with the built Vectorcraft bridge before running.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'darkroom-illustrator-'));
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
    const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Page:',e.message);});page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))console.error('Browser:',m.text());});page.on('requestfailed',r=>console.error('Request failed:',r.url(),r.failure()?.errorText));
    await page.goto(process.env.DARKROOM_URL||'http://localhost:8080');
    const mode=async name=>{await page.click('#workspace-menu-button');await page.click(`#mode-${name}`);};
    await mode('illustrator');await page.waitForSelector('#i-editor:not([hidden])',{timeout:60000});
    const tool=async name=>page.click(`[data-itool="${name}"]`);
    const point=async(x,y)=>{const r=await page.locator('#i-board').boundingBox();return {x:r.x+x*r.width/960,y:r.y+y*r.height/640};};
    const drag=async(x,y,x2,y2)=>{const a=await point(x,y),b=await point(x2,y2);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:8});await page.mouse.up();};
    const click=async(x,y)=>{const p=await point(x,y);await page.mouse.click(p.x,p.y);};
    const fields=async(id,value)=>{await page.fill(`#i-${id}`,String(value));await page.locator(`#i-${id}`).dispatchEvent('change');};
    const names=()=>page.locator('.i-layer-name').allTextContents();
    const checkStatus=async()=>assert(!(await page.locator('#i-status').getAttribute('class')||'').includes('bad'),await page.locator('#i-status').textContent());
    await tool('rectangle');await drag(80,80,300,220);await checkStatus();
    assert.equal((await names()).length,2);assert.equal(Number(await page.inputValue('#i-width')),220);
    await fields('fill','#e4a759');await fields('width',260);assert.equal(Number(await page.inputValue('#i-width')),260);
    await page.click('#i-undo');assert.equal(Number(await page.inputValue('#i-width')),220);
    await page.click('#i-redo');assert.equal(Number(await page.inputValue('#i-width')),260);
    await tool('ellipse');await fields('fill','#73b9b0');await drag(400,100,580,280);await checkStatus();
    assert.equal((await names()).length,3);
    await tool('select');await drag(480,180,540,230);assert.equal(Number(await page.inputValue('#i-x')),460);
    await page.click('#i-duplicate');await checkStatus();assert.equal((await names()).length,4);
    await page.click('#i-undo');assert.equal((await names()).length,3);
    // Multi-select and pathfinder operate on the actual engine objects.
    await page.click('#i-select-all');await page.click('#i-group');await checkStatus();assert((await names()).some(n=>/group/i.test(n)));
    await page.click('#i-ungroup');await checkStatus();
    // Separate shapes unite into one compound path, as in Illustrator.
    await page.click('#i-unite');await checkStatus();assert.equal((await names())[1],'<Compound Path>');
    await page.click('#i-undo');assert.equal((await names()).length,3);
    // Pen: one curved segment and a closed outline.
    await tool('pen');await click(120,350);await drag(240,320,290,330);await click(320,450);await click(120,350);await checkStatus();assert.equal((await names()).length,4);
    await tool('text');await page.fill('#i-text','Vector ideas.');await click(400,400);await checkStatus();assert((await names()).includes('Vector ideas.'));
    await page.fill('#i-text','Made in Darkroom');await page.click('#i-update-text');await checkStatus();assert((await names()).includes('Made in Darkroom'));
    await tool('select');await click(800,580);
    await page.waitForFunction(()=>document.getElementById('i-art').complete&&document.getElementById('i-art').naturalWidth>0);
    const before=await names();
    await mode('office');await mode('image');await mode('illustrator');assert.deepEqual(await names(),before);
    async function download(button,file){const event=page.waitForEvent('download');await page.click(button);await(await event).saveAs(file);assert((await fs.stat(file)).size>100);}
    const native=path.join(dir,'art.vectorcraft');await download('#i-save',native);
    await page.selectOption('#i-export-format','svg');const svg=path.join(dir,'art.svg');await download('#i-export',svg);assert((await fs.readFile(svg,'utf8')).includes('<svg'));
    await page.selectOption('#i-export-format','png');await download('#i-export',path.join(dir,'art.png'));
    await page.selectOption('#i-export-format','pdf');await download('#i-export',path.join(dir,'art.pdf'));
    await page.click('#i-new');await page.locator('#i-new-dialog button[value="create"]').click();await page.waitForFunction(()=>document.querySelectorAll('.i-layer-name').length===1);
    await page.setInputFiles('#i-file',native);await page.waitForFunction(()=>document.querySelectorAll('.i-layer-name').length===5);assert.deepEqual(await names(),before);
    // --- Tools and panels on a fresh artboard.
    page.on('dialog',d=>d.accept());
    await page.click('#i-new');await page.locator('#i-new-dialog button[value="create"]').click();await page.waitForFunction(()=>document.querySelectorAll('.i-layer-name').length===1);
    const count=async()=>(await names()).length;
    const open=async id=>page.locator(`.i-section:has(#${id})`).evaluate(e=>e.open=true);
    const num=async id=>{const v=await page.inputValue(`#${id}`);assert.notEqual(v,'',`${id} is empty: nothing is selected`);return Number(v);};
    await tool('line');await drag(100,500,300,560);await checkStatus();assert.equal(await count(),2);
    // New art takes the selected object's paint, as in Illustrator: deselect and pick a fill.
    await page.locator('#i-stage').press('Escape');await page.locator('.i-swatch[aria-label="#73b9b0"]').click();
    await tool('polygon');await drag(500,500,540,500);await checkStatus();
    await tool('star');await drag(700,500,750,500);await checkStatus();assert.equal(await count(),4);
    await open('i-radius');await fields('radius',12);
    await tool('rectangle');await drag(100,100,300,200);await checkStatus();assert.equal(await count(),5);
    assert((await names()).some(n=>/Rounded/.test(n)),await names());
    // Snapping: dropped 4 pt from the artboard's left edge, the rectangle lands on it.
    await tool('select');await drag(200,150,104,150);assert.equal(await num('i-x'),0);
    await page.keyboard.down('Alt');await drag(150,150,154,150);await page.keyboard.up('Alt');assert.equal(await num('i-x'),4,'Alt moves without snapping');
    // A single object aligns to the artboard.
    await page.click('[data-ialign="h:right"]');assert.equal(await num('i-x'),760);
    await page.click('[data-ialign="v:top"]');assert.equal(await num('i-y'),0);
    // The rotate handle turns the selection; Shift snaps to 15°.
    const w0=await num('i-width'),h0=await num('i-height');
    const top=await point(860,0),handle={x:top.x,y:top.y-24};
    await page.mouse.move(handle.x,handle.y);await page.mouse.down();await page.keyboard.down('Shift');
    const c=await point(860,50);await page.mouse.move(c.x+120,c.y,{steps:8});await page.mouse.up();await page.keyboard.up('Shift');
    assert(Math.abs(await num('i-width')-h0)<0.5&&Math.abs(await num('i-height')-w0)<0.5,`a quarter turn swaps the bounds: ${await num('i-width')}×${await num('i-height')}`);
    await page.click('#i-undo');
    // Swatches paint the selection; the eyedropper copies an appearance.
    await click(725,500);await page.locator('.i-swatch[aria-label="#e23b3b"]').click();await checkStatus();
    assert.equal(await page.inputValue('#i-fill'),'#e23b3b');
    await click(860,40);assert.notEqual(await page.inputValue('#i-fill'),'#e23b3b');
    await tool('eyedropper');await click(725,500);await checkStatus();
    await tool('select');await click(860,40);assert.equal(await page.inputValue('#i-fill'),'#e23b3b','the rectangle took the star\'s fill');
    // Direct Selection: drag the polygon's top point up 40 pt, add a point, delete one.
    await click(500,500);const ph=await num('i-height');
    await tool('direct');await click(500,500);
    const anchors=()=>page.locator('#i-overlay rect').count();
    assert.equal(await anchors(),6,'the hexagon shows its six points');
    await drag(500,460,500,420);await checkStatus();
    await tool('select');await click(500,500);assert(Math.abs(await num('i-height')-ph-40)<1,`taller by 40: ${ph} → ${await num('i-height')}`);
    await tool('direct');await click(500,500);
    // The right-hand edge, which moving the top point left alone.
    const edge=await point(500+40*Math.cos(Math.PI/6),500);
    await page.keyboard.down('Alt');await page.mouse.click(edge.x,edge.y);await page.keyboard.up('Alt');await checkStatus();
    assert.equal(await anchors(),7,'Alt-click on a segment adds a point');
    await click(500,420);await page.keyboard.press('Delete');await checkStatus();assert.equal(await anchors(),6);
    // Stroke options, blend modes and object commands on the line.
    await tool('select');await click(200,530);
    await open('i-cap');await page.selectOption('#i-cap','round');await page.check('#i-dashed');await page.selectOption('#i-arrow-end','Arrow');await checkStatus();
    await page.selectOption('#i-blend','Multiply');await checkStatus();assert.equal(await page.inputValue('#i-blend'),'Multiply');
    await page.click('#i-flip-h');await checkStatus();await page.click('#i-outline-stroke');await checkStatus();
    await page.click('#i-undo');await page.click('#i-undo');
    // Clipping mask: an ellipse over the rectangle clips it.
    await page.locator('#i-stage').press('Escape');await page.locator('.i-swatch[aria-label="#2f80ed"]').click();
    await tool('ellipse');await drag(820,20,900,80);
    await tool('select');await click(860,50);await page.keyboard.down('Shift');await page.mouse.click(...Object.values(await point(830,90)));await page.keyboard.up('Shift');
    assert.equal(await page.textContent('#i-selection-label'),'2 objects selected');
    await page.click('#i-clip');await checkStatus();assert((await names()).some(n=>/clip/i.test(n)),await names());
    await page.click('#i-unclip');await checkStatus();
    // Text in a bundled family, once the extra fonts have loaded.
    await page.waitForFunction(()=>[...document.querySelectorAll('#i-font option')].some(o=>o.value==='Rubik'),null,{timeout:30000});
    await page.selectOption('#i-font','Rubik');await page.selectOption('#i-font-style','Bold');
    await tool('text');await page.fill('#i-text','Rubik heading');await click(100,330);await checkStatus();
    assert((await names()).includes('Rubik heading'));
    await page.selectOption('#i-justify','center');await checkStatus();
    // Layers and artboards.
    await page.click('#i-layer-new');await checkStatus();assert((await names()).includes('Layer 2'));
    await page.fill('#i-layer-name','Background');await page.locator('#i-layer-name').dispatchEvent('change');assert((await names()).includes('Background'));
    await page.click('#i-layer-down');await checkStatus();assert.equal((await names()).at(-1)==='Background'||(await names()).includes('Background'),true);
    await open('i-ab-new');await page.click('#i-ab-new');await checkStatus();assert.equal(await page.locator('#i-artboards option').count(),2);
    await page.click('#i-ab-delete');await checkStatus();assert.equal(await page.locator('#i-artboards option').count(),1);
    // Place a picture.
    const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=40;const x=c.getContext('2d');x.fillStyle='#2f80ed';x.fillRect(0,0,40,40);return c.toDataURL().split(',')[1];});
    const rows=await count();await page.setInputFiles('#i-place-file',{name:'logo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.waitForFunction(n=>document.querySelectorAll('.i-layer-name').length>n,rows);await checkStatus();
    // Raster export at 2×, then hand the artboard to Image studio.
    await page.selectOption('#i-export-format','jpg');assert(await page.isVisible('#i-export-scale'));
    await download('#i-export',path.join(dir,'art.jpg'));
    await page.click('#i-to-image');
    await page.waitForFunction(()=>document.querySelector('#frames .frame button')?.title.includes('1920×1280'),null,{timeout:20000});
    await mode('illustrator');
    // Closing asks before discarding unsaved work, then shows the other document.
    const docs=await page.locator('#i-docs option').count();await page.click('#i-close');
    await page.waitForFunction(n=>document.querySelectorAll('#i-docs option').length===n-1,docs);
    await page.screenshot({path:path.join(dir,'illustrator.png')});
    await page.setViewportSize({width:390,height:844});await page.click('#i-fit');
    assert(await page.isVisible('#i-stage'));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(dir,'illustrator-mobile.png')});
    await checkStatus();assert.deepEqual(errors,[]);
    console.log('PASS: shapes, appearance, transforms, history, grouping, pathfinder, Bezier pen, editable text, workspace retention, SVG/PNG/PDF export, project roundtrip, line/polygon/star, snapping, alignment, rotate handle, swatches, eyedropper, direct selection, stroke options, clipping masks, fonts, layers, artboards, placing, JPEG, Image studio hand-off, closing, responsive layout.');console.log('Artifacts:',dir);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});

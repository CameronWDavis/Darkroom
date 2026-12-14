// Serve web/ with the built DeckCraft bridge (web/presentation/pkg) before running.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'darkroom-slides-'));
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
    // Downloads instead of the save picker, so files land where the test can read them.
    await page.addInitScript(()=>{window.showSaveFilePicker=undefined;});
    const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Page:',e.message);});page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))console.error('Browser:',m.text());});
    page.on('dialog',d=>d.accept());
    await page.goto(process.env.DARKROOM_URL||'http://localhost:8080');
    const mode=async name=>{await page.click('#workspace-menu-button');await page.click(`#mode-${name}`);};
    await mode('slides');await page.waitForSelector('#sl-editor:not([hidden])',{timeout:90000});
    const info=()=>page.textContent('#sl-info');
    const checkStatus=async()=>assert(!(await page.getAttribute('#sl-status','class')||'').includes('bad'),await page.textContent('#sl-status'));
    const tab=name=>page.click(`[data-sltab="${name}"]`);
    /** Runs an engine command through the All commands panel; its JSON result. */
    async function command(id,params={}){
      await tab('commands');await page.fill('#sl-command-search',id);
      await page.locator('#sl-command-results .d-command',{hasText:id}).first().click();
      await page.fill('#sl-command-params',JSON.stringify(params));await page.click('#sl-command-run');
      const text=await page.textContent('#sl-command-output');await tab('home');
      return JSON.parse(text);
    }
    const inspect=()=>command('slide.inspect');
    const slideBox=()=>page.locator('#sl-slide').boundingBox();
    async function drag(x1,y1,x2,y2,w){const r=await slideBox(),k=r.width/w;await page.mouse.move(r.x+x1*k,r.y+y1*k);await page.mouse.down();await page.mouse.move(r.x+x2*k,r.y+y2*k,{steps:8});await page.mouse.up();}
    async function download(click,file){const event=page.waitForEvent('download');await click();await(await event).saveAs(file);return fs.readFile(file);}

    // A new deck has one title slide; the canvas shows it.
    assert.match(await info(),/Slide 1 of 1/);
    assert(await page.locator('#sl-canvas').evaluate(c=>c.width>400&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===0&&v<200)),'the slide is drawn');
    let slide=await inspect();const title=slide.shapes[0].box,W=960;
    // Click into the title placeholder and type, as in PowerPoint.
    await page.mouse.click(...await (async()=>{const r=await slideBox(),k=r.width/W;return [r.x+(title[0]+title[2]/2)*k,r.y+(title[1]+title[3]/2)*k];})());
    await page.keyboard.type('Quarterly Review');
    assert.match(await info(),/Unsaved/);
    slide=await inspect();assert(JSON.stringify(slide).includes('Quarterly Review'),'typed into the title');
    // Bold from the keyboard, then undo and redo.
    await page.focus('#sl-input');await page.keyboard.press('ControlOrMeta+A');await page.keyboard.press('ControlOrMeta+B');
    assert.equal(await page.getAttribute('[data-slstate=bold]','aria-pressed'),'true');
    await page.keyboard.press('Escape');await page.keyboard.press('Escape');
    await page.click('#sl-undo');await page.click('#sl-redo');await checkStatus();
    // New slides from the ribbon and the rail.
    await page.selectOption('#sl-new-layout','titleAndContent');await page.click('#sl-new-slide');await checkStatus();
    await page.waitForFunction(()=>document.querySelectorAll('#sl-thumbs li').length===2);
    assert.match(await info(),/Slide 2 of 2/);
    // Draw a rectangle with the shape tool and give it a fill.
    const before=(await inspect()).shapes.length;
    await page.selectOption('#sl-shape-tool','rect');
    await drag(80,380,280,500,W);await checkStatus();
    slide=await inspect();assert.equal(slide.shapes.length,before+1,'one shape drawn');
    assert(await page.locator('#sl-overlay .sl-handle').count()>=8,'the new shape is selected with handles');
    await page.locator('#sl-fill').evaluate(e=>{e.value='#d83f6b';e.dispatchEvent(new Event('change'));});await checkStatus();
    slide=await inspect();assert(JSON.stringify(slide.shapes.at(-1)).toLowerCase().includes('d83f6b'),'fill applied');
    // Move it by dragging; the engine moves it.
    const box=slide.shapes.at(-1).box;
    await drag(box[0]+box[2]/2,box[1]+box[3]/2,box[0]+box[2]/2+120,box[1]+box[3]/2,W);
    slide=await inspect();assert(Math.abs(slide.shapes.at(-1).box[0]-(box[0]+120))<2,`moved: ${slide.shapes.at(-1).box}`);
    // Speaker notes.
    await page.fill('#sl-notes','Mention the new hires.');await page.locator('#sl-notes').blur();
    slide=await inspect();assert(JSON.stringify(slide).includes('Mention the new hires.'),'notes saved');
    // Design: a theme and a transition.
    await tab('design');const themes=await page.$$eval('#sl-theme option',o=>o.map(x=>x.value).filter(Boolean));assert(themes.length>3);
    await page.selectOption('#sl-theme',themes[2]);await checkStatus();
    assert((await page.locator('.sl-variant').count())>=2,'variants offered');
    await tab('transitions');await page.selectOption('#sl-transition','fade');await checkStatus();
    slide=await inspect();assert.equal(slide.transition?.kind,'fade');
    // Insert: a table and a picture.
    await tab('insert');await page.fill('#sl-rows','2');await page.fill('#sl-cols','3');await page.click('#sl-table');await checkStatus();
    const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=40;const x=c.getContext('2d');x.fillStyle='#2f80ed';x.fillRect(0,0,40,40);return c.toDataURL().split(',')[1];});
    await page.setInputFiles('#sl-picture-file',{name:'dot.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.waitForFunction(()=>/Inserted dot\.png/.test(document.getElementById('sl-status').textContent));
    // The slide show: full screen, arrows move through the slides, Esc ends it.
    await page.click('#sl-present');await page.waitForSelector('#sl-show:not([hidden])');
    await page.keyboard.press('ArrowLeft');await page.keyboard.press('Escape');
    await page.waitForSelector('#sl-show',{state:'hidden'});assert.match(await info(),/Slide 1 of 2/);
    // Files: PowerPoint and PDF out, PowerPoint back in.
    const pptx=await download(()=>page.click('#sl-save'),path.join(dir,'deck.pptx'));assert.equal(pptx.subarray(0,2).toString(),'PK');
    assert.doesNotMatch(await info(),/Unsaved/);
    const pdf=await download(()=>page.click('#sl-pdf'),path.join(dir,'deck.pdf'));assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
    await page.setInputFiles('#sl-file',path.join(dir,'deck.pptx'));
    await page.waitForFunction(()=>/Opened deck\.pptx/.test(document.getElementById('sl-status').textContent));
    assert.equal(await page.locator('#sl-docs option').count(),2);assert.match(await info(),/of 2/);
    slide=await command('slide.inspect',{index:0});assert(JSON.stringify(slide).includes('Quarterly Review'),'the reopened deck has the title');
    await page.setInputFiles('#sl-file',{name:'broken.pptx',buffer:Buffer.from('not a deck')});
    await page.waitForFunction(()=>document.getElementById('sl-status').classList.contains('bad'));
    // A template, and the deck survives a trip to another workspace.
    await page.selectOption('#sl-template','Pitch');await page.click('#sl-new');await checkStatus();
    await page.waitForFunction(()=>document.querySelectorAll('#sl-thumbs li').length===5);
    const here=await info();await mode('document');await mode('slides');assert.equal(await info(),here);
    await page.waitForFunction(()=>[...document.querySelectorAll('#sl-thumbs canvas')].every(c=>c.width>0));
    await page.screenshot({path:path.join(dir,'slides.png')});
    await page.setViewportSize({width:390,height:844});await page.waitForTimeout(300);
    assert(await page.isVisible('#sl-stage'));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const r=await slideBox();assert(r.x>=0&&r.x+r.width<=390,'the slide fits a phone');
    await page.screenshot({path:path.join(dir,'slides-mobile.png')});
    assert.deepEqual(errors,[]);
    console.log('PASS: title slide, typing, bold, undo/redo, new slides, shape tool, fill, drag to move, speaker notes, themes and variants, transitions, tables, pictures, slide show, PPTX and PDF export, PPTX import, bad files, templates, workspace retention, responsive layout.');console.log('Artifacts:',dir);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});

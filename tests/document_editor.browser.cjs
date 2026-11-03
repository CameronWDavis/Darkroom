// Serve web/ with the built WordCraft bridge (web/document/pkg) before running.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'darkroom-document-'));
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
    // Downloads instead of the save picker, so files land where the test can read them.
    await page.addInitScript(()=>{window.showSaveFilePicker=undefined;});
    const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Page:',e.message);});page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))console.error('Browser:',m.text());});
    page.on('dialog',d=>d.accept());
    await page.goto(process.env.DARKROOM_URL||'http://localhost:8080');
    const mode=async name=>{await page.click('#workspace-menu-button');await page.click(`#mode-${name}`);};
    await mode('document');await page.waitForSelector('#d-editor:not([hidden])',{timeout:90000});
    const info=()=>page.textContent('#d-info');
    const pressed=sel=>page.getAttribute(sel,'aria-pressed');
    const selRects=()=>page.locator('.d-sel').count();
    const checkStatus=async()=>assert(!(await page.getAttribute('#d-status','class')||'').includes('bad'),await page.textContent('#d-status'));
    const tab=name=>page.click(`[data-dtab="${name}"]`);
    async function download(click,file){const event=page.waitForEvent('download');await click();await(await event).saveAs(file);return fs.readFile(file);}
    const exportAs=async(fmt,file)=>{await page.selectOption('#d-export-format',fmt);return download(()=>page.click('#d-export'),path.join(dir,file));};

    // Typing goes through the hidden text field into the engine; pages are canvases.
    await page.waitForFunction(()=>document.activeElement?.id==='d-input');
    await page.keyboard.type('Hello Darkroom documents');
    assert.match(await info(),/3 words/);
    assert.equal(await page.locator('.d-page').count(),1);
    assert(await page.locator('.d-page canvas').evaluate(c=>c.width>500&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===0&&v<100)),'text is drawn');
    // Shortcuts run the engine's commands; the ribbon follows the selection.
    await page.keyboard.press('ControlOrMeta+A');assert((await selRects())>0);
    await page.keyboard.press('ControlOrMeta+B');assert.equal(await pressed('[data-dstate=bold]'),'true');
    await page.keyboard.press('End');assert.equal(await selRects(),0);
    await page.keyboard.press('Shift+ArrowLeft');await page.keyboard.press('Shift+ArrowLeft');assert((await selRects())>0,'Shift+arrows extend');
    await page.keyboard.press('End');await page.keyboard.press('Enter');
    await page.selectOption('#d-style','Heading1');await page.keyboard.type('Second section');
    assert.equal(await page.inputValue('#d-style'),'Heading1');
    await page.keyboard.press('Enter');await page.keyboard.type('Body text here.');
    assert.match(await info(),/8 words/);
    await page.keyboard.press('ControlOrMeta+Z');assert.match(await info(),/5 words/);
    await page.click('#d-redo');assert.match(await info(),/8 words/);
    // Font size and color from the ribbon apply to the selection.
    await page.keyboard.press('Shift+Home');await page.fill('#d-size','18');await page.press('#d-size','Enter');await checkStatus();
    assert.equal(await page.inputValue('#d-size'),'18');
    // Mouse: a click places the caret, a drag selects, a double click selects a word.
    const box=await page.locator('.d-page').first().boundingBox();
    await page.mouse.click(box.x+box.width/2,box.y+box.height*0.7);assert.equal(await selRects(),0);
    const caret=await page.locator('#d-caret').boundingBox();assert(caret&&caret.height>8);
    await page.mouse.move(box.x+box.width*0.12,box.y+box.height*0.095);await page.mouse.down();await page.mouse.move(box.x+box.width*0.3,box.y+box.height*0.095,{steps:6});await page.mouse.up();
    assert((await selRects())>0,'drag selects');
    await page.mouse.click(box.x+box.width*0.25,box.y+box.height*0.12);await page.mouse.dblclick(box.x+box.width*0.25,box.y+box.height*0.12);assert((await selRects())>0,'double click selects a word');
    // Find and replace.
    await page.fill('#d-find','Hello');await page.fill('#d-replace','Goodbye');await page.click('#d-replace-all');await checkStatus();
    // Pasting goes through the engine (HTML keeps its formatting).
    await page.focus('#d-input');await page.keyboard.press('ControlOrMeta+End');await page.keyboard.type(' ');
    await page.evaluate(()=>{const dt=new DataTransfer();dt.setData('text/plain','Pasted words');dt.setData('text/html','<p><i>Pasted words</i></p>');document.getElementById('d-input').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));});
    await checkStatus();assert.match(await info(),/10 words/);
    // Insert: table, picture, page break.
    await tab('insert');await page.fill('#d-rows','2');await page.fill('#d-cols','3');await page.click('#d-table');await checkStatus();
    const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=40;const x=c.getContext('2d');x.fillStyle='#2f80ed';x.fillRect(0,0,40,40);return c.toDataURL().split(',')[1];});
    await page.focus('#d-input');await page.keyboard.press('ControlOrMeta+End');
    await page.setInputFiles('#d-picture-file',{name:'dot.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.waitForFunction(()=>/Inserted dot\.png/.test(document.getElementById('d-status').textContent));
    await page.focus('#d-input');await page.keyboard.press('ControlOrMeta+End');await page.click('[data-dcmd="insert.pageBreak"]');await checkStatus();
    await page.waitForFunction(()=>document.querySelectorAll('.d-page').length===2);
    await page.fill('#d-hf-text','Quarterly notes');await page.click('#d-header');await checkStatus();
    assert(await page.isVisible('#d-close-hf'),'editing the header');await page.click('#d-close-hf');assert(!(await page.isVisible('#d-close-hf')));
    // Layout and design.
    await tab('layout');await page.selectOption('[data-dselect="layout.orientation"]','landscape');await checkStatus();
    const wide=await page.locator('.d-page').first().boundingBox();assert(wide.width>wide.height,'landscape pages');
    await page.selectOption('[data-dselect="layout.orientation"]','portrait');
    await tab('design');await page.fill('#d-watermark','DRAFT');await page.click('#d-watermark-add');await checkStatus();
    await tab('references');await page.focus('#d-input');await page.keyboard.press('ControlOrMeta+Home');await page.click('[data-dcmd="references.toc"]');await checkStatus();
    // Review: track changes and comments.
    await tab('review');await page.click('[data-dcmd="review.trackChanges"]');assert.equal(await pressed('[data-dstate=track]'),'true');
    assert.match(await info(),/Tracking changes/);
    await page.focus('#d-input');await page.keyboard.press('ControlOrMeta+End');await page.keyboard.type(' Tracked addition.');
    await page.keyboard.press('Shift+Home');await page.fill('#d-comment','Please check this');await page.click('#d-comment-add');await checkStatus();
    await page.click('[data-dcmd="review.acceptAll"]');await checkStatus();
    await page.click('[data-dcmd="review.trackChanges"]');assert.equal(await pressed('[data-dstate=track]'),'false');
    // Every engine command is reachable from the command browser.
    await tab('commands');await page.fill('#d-command-search','word count');
    await page.locator('#d-command-results .d-command').first().click();
    await page.click('#d-command-run');await checkStatus();
    assert.match(await page.textContent('#d-command-output'),/\d/);
    assert((await page.locator('#d-command-results .d-command').count())>0);
    await page.fill('#d-command-search','');assert.equal(await page.locator('#d-command-results .d-command').count(),200);
    // View: zoom.
    await tab('view');const before=(await page.locator('.d-page').first().boundingBox()).width;
    await page.selectOption('#d-zoom','2');const after=(await page.locator('.d-page').first().boundingBox()).width;
    assert(Math.abs(after/before-2)<0.02,`zoom ${before}→${after}`);await page.selectOption('#d-zoom','1');
    // Files: Word, PDF and text out; Word and Markdown back in.
    const docx=await download(()=>page.click('#d-save'),path.join(dir,'notes.docx'));assert.equal(docx.subarray(0,2).toString(),'PK');
    assert.doesNotMatch(await info(),/Unsaved/);
    const pdf=await exportAs('pdf','notes.pdf');assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
    const txt=(await exportAs('txt','notes.txt')).toString();
    for (const s of ['Goodbye Darkroom documents','Second section','Pasted words','Tracked addition'])assert(txt.includes(s),`${s} in ${txt}`);
    assert(!txt.includes('Hello Darkroom'),'replaced');
    for (const [fmt,file,mark] of [['odt','notes.odt','PK'],['rtf','notes.rtf','{\\rtf'],['html','notes.html','<'],['md','notes.md','']]) {
      const bytes=await exportAs(fmt,file);assert(bytes.length>20,fmt);assert(bytes.toString('latin1').includes(mark),fmt);
    }
    await page.setInputFiles('#d-file',{name:'Plan.md',mimeType:'text/markdown',buffer:Buffer.from('# Launch plan\n\nShip the **document editor**.\n\n- Write\n- Review\n')});
    await page.waitForFunction(()=>/Opened Plan\.md/.test(document.getElementById('d-status').textContent));
    assert.match(await info(),/words/);assert.equal(await page.locator('#d-docs option').count(),2);
    await page.setInputFiles('#d-file',path.join(dir,'notes.docx'));
    await page.waitForFunction(()=>/Opened notes\.docx/.test(document.getElementById('d-status').textContent));
    assert.equal(await page.locator('#d-docs option').count(),3);
    const reopened=(await exportAs('txt','reopened.txt')).toString();assert(reopened.includes('Goodbye Darkroom documents'));
    // Switching documents and closing one.
    await page.selectOption('#d-docs',{index:1});assert.match(await page.locator('#d-docs option:checked').textContent(),/Launch plan|Plan/);
    await page.click('#d-close');await page.waitForFunction(()=>document.querySelectorAll('#d-docs option').length===2);
    await page.setInputFiles('#d-file',{name:'broken.docx',buffer:Buffer.from('not a word file')});
    await page.waitForFunction(()=>document.getElementById('d-status').classList.contains('bad'));
    // New from a template; the document survives a trip to another workspace.
    await page.selectOption('#d-template','sample');await page.click('#d-new');await checkStatus();
    await page.waitForFunction(()=>document.querySelectorAll('.d-page').length>=2);
    const words=await info();await mode('office');await mode('document');assert.equal(await info(),words);
    await page.screenshot({path:path.join(dir,'document.png')});
    await page.setViewportSize({width:390,height:844});await page.selectOption('#d-zoom','width');
    const fitted=await page.locator('.d-page').first().boundingBox();assert(fitted.x>=0&&fitted.x+fitted.width<=390,'page width zoom fits a phone');
    assert(await page.isVisible('#d-stage'));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(dir,'document-mobile.png')});
    assert.deepEqual(errors,[]);
    console.log('PASS: typing, shortcuts, styles, undo/redo, font size, caret placement, drag and word selection, find/replace, paste, tables, pictures, page breaks, headers, orientation, watermark, table of contents, track changes, comments, command browser, zoom, DOCX/PDF/ODT/RTF/HTML/Markdown/text export, Markdown and DOCX import, documents, templates, workspace retention, responsive layout.');console.log('Artifacts:',dir);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});

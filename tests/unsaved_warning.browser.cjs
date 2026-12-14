// Closing or reloading the page with unsaved work asks first, in every workspace; with nothing
// changed (or after saving) it doesn't. Serve web/ with every engine built before running.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const url=process.env.DARKROOM_URL||'http://localhost:8080';
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==','base64');
  /** Opens a fresh page, runs `work`, then asks the page whether leaving needs a warning (what
   *  the browser does before closing; headless Chrome never shows the prompt itself). */
  async function asks(mode,work){
    const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
    await page.addInitScript(()=>{window.showSaveFilePicker=undefined;});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    await page.click('#workspace-menu-button');await page.click(`#mode-${mode}`);
    await work(page);
    const asked=await page.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;});
    await page.close();
    assert.deepEqual(errors,[]);
    return asked;
  }
  const saveVia=async(page,button)=>{const d=page.waitForEvent('download');await page.click(button);await d;};
  const results={};
  // Image studio: importing alone loses nothing; an edit does, until the project is saved.
  const imageImport=async p=>{await p.setInputFiles('#file-images',{name:'dot.png',mimeType:'image/png',buffer:png});await p.waitForFunction(()=>!document.getElementById('btn-save').disabled);};
  const imageEdit=async p=>{await imageImport(p);await p.evaluate(()=>document.getElementById('btn-auto-levels').click());};
  results.imageImportOnly=await asks('image',imageImport);
  results.imageEdited=await asks('image',imageEdit);
  results.imageSaved=await asks('image',async p=>{await imageEdit(p);await saveVia(p,'#btn-save');});
  // Video studio: a title on the timeline, then saving the sequence.
  const title=async p=>{await p.waitForSelector('#v-title');await p.click('#v-title');};
  results.videoUntouched=await asks('video',async p=>{await p.waitForSelector('#v-title');});
  results.videoEdited=await asks('video',title);
  results.videoSaved=await asks('video',async p=>{await title(p);await saveVia(p,'#v-save');});
  // The other workspaces already track their documents.
  results.documentEdited=await asks('document',async p=>{await p.waitForSelector('#d-editor:not([hidden])',{timeout:90000});await p.waitForFunction(()=>document.activeElement?.id==='d-input');await p.keyboard.type('Draft');});
  results.officeEdited=await asks('office',async p=>{await p.waitForSelector('#o-editor:not([hidden])',{timeout:90000});await p.fill('#o-address','A1');await p.press('#o-address','Enter');await p.fill('#o-input','42');await p.click('#o-commit');});
  results.slidesEdited=await asks('slides',async p=>{await p.waitForSelector('#sl-editor:not([hidden])',{timeout:90000});await p.click('#sl-new-slide');});
  console.log(JSON.stringify(results));
  assert.deepEqual(results,{imageImportOnly:false,imageEdited:true,imageSaved:false,videoUntouched:false,videoEdited:true,videoSaved:false,documentEdited:true,officeEdited:true,slidesEdited:true});
  console.log('PASS: unsaved-work warnings in Image, Video, Document, Office and Slides; none without changes or after saving.');
  await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});

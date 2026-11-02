// Real Gridcraft WASM integration: serve web/ at DARKROOM_URL before running.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({ headless:true, ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}) });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'darkroom-office-'));
  try {
    const page = await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
    const errors=[]; page.on('pageerror',e=>{errors.push(e.message);console.error('Page error:',e.message);}); page.on('console',m=>{if(m.type()==='error')console.error('Browser:',m.text());});
    await page.goto(process.env.DARKROOM_URL || 'http://localhost:8080');
    const mode=async name=>{await page.click('#workspace-menu-button');await page.click(`#mode-${name}`);};
    await mode('office'); await page.waitForSelector('#o-editor:not([hidden])');
    const go=async range=>{await page.fill('#o-address',range);await page.press('#o-address','Enter');};
    const set=async(address,value)=>{await go(address);await page.fill('#o-input',value);await page.click('#o-commit');};
    const text=address=>page.locator(`#o-cell-${address}`).textContent();
    await set('A1','12');await set('B1','8');await set('C1','=SUM(A1:B1)');
    assert.equal(await text('C1'),'20');
    await set('A1','22');assert.equal(await text('C1'),'30');
    await page.click('[data-office-command="edit.undo"]');assert.equal(await text('C1'),'20');
    await page.click('[data-office-command="edit.redo"]');assert.equal(await text('C1'),'30');
    await go('A1:C1');await page.click('[data-office-command="home.bold"]');
    assert.equal(await page.locator('#o-cell-C1').evaluate(e=>getComputedStyle(e).fontWeight),'700');
    await page.selectOption('#o-format','Currency');assert.match(await text('C1'),/30\.00/);
    await page.click('#o-add-sheet');await set('A1','Second sheet');
    await page.locator('#o-sheets button').first().click();assert.match(await text('C1'),/30\.00/);
    await mode('video');assert(await page.isVisible('#video-workspace'));
    await mode('pdf');assert(await page.isVisible('#pdf-workspace'));
    await mode('image');assert(await page.isVisible('#image-workspace'));
    await mode('office');assert.match(await text('C1'),/30\.00/);
    // Far-away cells are reached and rendered without generating a huge DOM.
    await set('AZ2000','=C1*2');assert.equal(await text('AZ2000'),'60');
    assert(await page.locator('.o-cell').count()<5000);
    await go('A1');
    const download=page.waitForEvent('download');await page.click('#o-save');
    const file=path.join(dir,'workbook.xlsx');await(await download).saveAs(file);assert((await fs.stat(file)).size>1000);
    await page.click('#o-new');assert.equal(await text('A1'),'');
    await page.setInputFiles('#o-file',file);
    await page.waitForFunction(()=>document.querySelector('#o-cell-C1')?.textContent.includes('30.00'));
    await go('C1');assert.equal(await page.inputValue('#o-input'),'=SUM(A1:B1)');
    assert.equal(await page.locator('#o-sheets button').count(),2);
    // Menu dismissal and keyboard navigation.
    await page.click('#workspace-menu-button');await page.keyboard.press('Escape');assert(!(await page.isVisible('#workspace-menu')));
    assert.equal(await page.locator('#workspace-menu-button').getAttribute('aria-expanded'),'false');
    await page.screenshot({path:path.join(dir,'office.png')});
    await page.setViewportSize({width:390,height:844});
    assert(await page.isVisible('#o-grid'));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(dir,'office-mobile.png')});
    assert.deepEqual(errors,[]);
    console.log('PASS: workspace navigation, formulas, recalculation, undo/redo, formatting, sheets, virtual grid, Excel download/reopen, responsive layout.');
    console.log('Artifacts:',dir);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});

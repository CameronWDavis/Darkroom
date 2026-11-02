// Darkroom's DOM spreadsheet front end. Gridcraft owns all workbook data,
// calculation, formatting, structural edits, history and file interchange.
const $ = id => document.getElementById(id);
const grid = $('o-grid'), input = $('o-input');
const ROW_H = 28, COL_W = 120, HEADER_W = 48, HEADER_H = 28;
let engine, loading, state, pending = false, rendering = 0;
let anchor = 'A1', extent = 'A1', rowCount = 1000, colCount = 50;
let drag = false, clipboard = '';
const report = (message, bad = false) => { $('o-status').textContent = message; $('o-status').classList.toggle('bad', bad); };
function exec(command, params = {}) { return JSON.parse(engine.execute(command, JSON.stringify(params))); }
function column(n) { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; }
function position(address) {
  const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(address);
  if (!m) return null;
  const col = [...m[1].toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1, row = Number(m[2]) - 1;
  return row >= 0 && row < 1048576 && col < 16384 ? { row, col } : null;
}
function bounds() {
  const a = position(anchor), b = position(extent);
  return { top: Math.min(a.row,b.row), bottom: Math.max(a.row,b.row), left: Math.min(a.col,b.col), right: Math.max(a.col,b.col) };
}
function resizeSpace() {
  $('o-grid-space').style.width = `${HEADER_W + colCount * COL_W}px`;
  $('o-grid-space').style.height = `${HEADER_H + rowCount * ROW_H}px`;
}
function reveal(address) {
  const p = position(address); if (!p) return;
  rowCount = Math.max(rowCount, p.row + 100); colCount = Math.max(colCount, p.col + 20);
  rowCount = Math.min(rowCount, 1048576); colCount = Math.min(colCount, 16384); resizeSpace();
  const x = p.col * COL_W, y = p.row * ROW_H;
  if (x < grid.scrollLeft) grid.scrollLeft = x;
  else if (x + COL_W > grid.scrollLeft + grid.clientWidth - HEADER_W) grid.scrollLeft = x + COL_W - grid.clientWidth + HEADER_W;
  if (y < grid.scrollTop) grid.scrollTop = y;
  else if (y + ROW_H > grid.scrollTop + grid.clientHeight - HEADER_H) grid.scrollTop = y + ROW_H - grid.clientHeight + HEADER_H;
}
function refresh(scroll = false) {
  state = exec('document.inspect');
  const range = state.selection.split(',')[0].split(':');
  anchor = range[0]; extent = range[1] || anchor;
  if (!position(anchor) || !position(extent)) anchor = extent = state.activeCell;
  $('o-address').value = state.selection;
  const cell = exec('cell.get'); input.value = cell.input ?? ''; pending = false;
  $('o-font-size').value = cell.style.font.size;
  for (const [cmd, on] of [['home.bold',cell.style.font.bold],['home.italic',cell.style.font.italic]]) {
    document.querySelector(`[data-office-command="${cmd}"]`).setAttribute('aria-pressed', String(on));
  }
  for (const kind of ['undo','redo']) document.querySelector(`[data-office-command="edit.${kind}"]`).disabled = !state[kind].length;
  const books = exec('window.list'); $('o-books').replaceChildren(...books.map(book => {
    const option = document.createElement('option'); option.value = book.index; option.textContent = `${book.title}${book.dirty ? ' •' : ''}`; option.selected = book.active; return option;
  }));
  $('o-sheets').replaceChildren(...state.sheets.map((sheet,i) => {
    const button = document.createElement('button'); button.className = 'btn sm'; button.textContent = sheet.name;
    button.setAttribute('aria-pressed', String(i === state.activeSheet)); button.hidden = sheet.visibility !== 'Visible';
    button.onclick = () => perform('sheet.activate', {sheet:i}, true); return button;
  }));
  const stats = exec('selection.stats');
  $('o-stats').textContent = `Count ${stats.count ?? 0}   Sum ${Number(stats.sum ?? 0).toLocaleString()}   Average ${Number(stats.average ?? 0).toLocaleString()}`;
  if (scroll) reveal(state.activeCell);
  render();
}
function commit() {
  if (!pending) return true;
  try { exec('cell.set', {cell:state.activeCell,input:input.value}); pending = false; return true; }
  catch (e) { report(String(e),true); return false; }
}
function perform(command, params = {}, scroll = false) {
  if (!engine || !commit()) return false;
  try { exec(command,params); refresh(scroll); report('Ready'); return true; }
  catch (e) { report(String(e),true); return false; }
}
async function start() {
  if (engine) { render(); return; }
  if (loading) return loading;
  $('o-load-message').textContent = 'Loading the spreadsheet engine…'; $('o-retry').hidden = true;
  loading = (async () => {
    try {
      const mod = await import('./pkg/darkroom_office.js'); await mod.default(); engine = new mod.OfficeStudio();
      $('o-loading').hidden = true; $('o-editor').hidden = false;
      $('o-save').disabled = $('o-csv').disabled = false;
      resizeSpace(); refresh();
    } catch (e) {
      engine = null; $('o-loading').hidden = false; $('o-editor').hidden = true; $('o-save').disabled = $('o-csv').disabled = true; $('o-load-message').textContent = 'Office sheets could not load. Please try again or check that this installation includes the spreadsheet engine.';
      $('o-retry').hidden = false; console.error('Office engine:',e);
    } finally { loading = null; }
  })();
  return loading;
}
function render() {
  if (!engine || $('office-workspace').hidden) return;
  const row = Math.floor(grid.scrollTop / ROW_H), col = Math.floor(grid.scrollLeft / COL_W);
  const rows = Math.min(100, Math.ceil(grid.clientHeight / ROW_H) + 1, 1048576-row);
  const cols = Math.min(50, Math.ceil(grid.clientWidth / COL_W) + 1, 16384-col);
  const data = JSON.parse(engine.viewport(row,col,rows,cols)), fragment = document.createDocumentFragment(), range = bounds();
  const make = (cls,text,x,y,w,h) => { const el = document.createElement('div'); el.className=cls; el.textContent=text; Object.assign(el.style,{left:`${x}px`,top:`${y}px`,width:`${w}px`,height:`${h}px`}); fragment.append(el); return el; };
  for (const cell of data.cells) {
    const selected = cell.row >= range.top && cell.row <= range.bottom && cell.col >= range.left && cell.col <= range.right;
    const el = make(`o-cell${selected?' o-selected':''}${cell.address===state.activeCell?' o-active':''}`,cell.text, HEADER_W+cell.col*COL_W,HEADER_H+cell.row*ROW_H,COL_W,ROW_H);
    el.dataset.address=cell.address; el.id=`o-cell-${cell.address}`; el.setAttribute('role','gridcell'); el.setAttribute('aria-selected',String(selected)); el.setAttribute('aria-label',`${cell.address}: ${cell.text}`);
    const st=cell.style;
    Object.assign(el.style,{fontWeight:st.font.bold?'700':'400',fontStyle:st.font.italic?'italic':'normal',fontSize:`${Math.min(72,st.font.size)}pt`,color:cell.color||'#202125',backgroundColor:cell.fill||'#fff',textAlign:st.align.h==='General'?(cell.numeric?'right':'left'):st.align.h.toLowerCase()});
    if(st.font.underline!=='None')el.style.textDecoration='underline';
  }
  for(let c=col;c<col+cols;c++)make('o-col-head',column(c),HEADER_W+c*COL_W,grid.scrollTop,COL_W,HEADER_H).setAttribute('role','columnheader');
  for(let r=row;r<row+rows;r++)make('o-row-head',String(r+1),grid.scrollLeft,HEADER_H+r*ROW_H,HEADER_W,ROW_H).setAttribute('role','rowheader');
  make('o-corner','',grid.scrollLeft,grid.scrollTop,HEADER_W,HEADER_H);
  $('o-cells').replaceChildren(fragment); grid.setAttribute('aria-activedescendant',`o-cell-${state.activeCell}`);
}
function select(address, extend=false) {
  if(!commit())return;
  const origin=extend?anchor:address;
  if(perform('selection.set',{range:extend?`${origin}:${address}`:address,active:origin})) { anchor=origin;extent=address;render(); }
}
grid.addEventListener('scroll',()=>{
  if(grid.scrollTop+grid.clientHeight>rowCount*ROW_H-200)rowCount=Math.min(1048576,rowCount+500);
  if(grid.scrollLeft+grid.clientWidth>colCount*COL_W-200)colCount=Math.min(16384,colCount+25);
  resizeSpace(); cancelAnimationFrame(rendering); rendering=requestAnimationFrame(render);
});
grid.addEventListener('pointerdown',e=>{const cell=e.target.closest('[data-address]');if(!cell)return; e.preventDefault(); select(cell.dataset.address,e.shiftKey);grid.focus();drag=true;});
grid.addEventListener('pointerover',e=>{const cell=e.target.closest('[data-address]');if(drag&&cell)select(cell.dataset.address,true);});
window.addEventListener('pointerup',()=>drag=false);
grid.addEventListener('dblclick',()=>{input.focus();input.select();});
input.addEventListener('input',()=>pending=true);
function finishEdit(){if(commit()){refresh();grid.focus();}}
$('o-commit').onclick=finishEdit;
input.addEventListener('keydown',e=>{
  if(e.key==='Escape'){pending=false;refresh();grid.focus();}
  if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();if(commit())perform('selection.move',{dr:e.key==='Enter'?(e.shiftKey?-1:1):0,dc:e.key==='Tab'?(e.shiftKey?-1:1):0},true);grid.focus();}
});
$('o-address').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();if(perform('selection.set',{range:e.target.value.trim().toUpperCase()},true))grid.focus();}});
grid.addEventListener('keydown',e=>{
  const mod=e.ctrlKey||e.metaKey;
  if(mod&&['c','v','x'].includes(e.key.toLowerCase()))return;
  if(mod&&e.key.toLowerCase()==='s'){e.preventDefault();save('xlsx');return;}
  if(mod&&['z','y','b','i','d'].includes(e.key.toLowerCase())){
    e.preventDefault();const commands={z:e.shiftKey?'edit.redo':'edit.undo',y:'edit.redo',b:'home.bold',i:'home.italic',d:'edit.fillDown'};perform(commands[e.key.toLowerCase()]);return;
  }
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter','Tab'].includes(e.key)){
    e.preventDefault();const dr=e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:e.key==='Enter'?(e.shiftKey?-1:1):0;
    const dc=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:e.key==='Tab'?(e.shiftKey?-1:1):0;
    perform('selection.move',{dr,dc,extend:e.shiftKey&&e.key.startsWith('Arrow'),jump:mod},true);return;
  }
  if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();perform('edit.clearContents');return;}
  if(e.key==='F2'){e.preventDefault();input.focus();input.select();return;}
  if(!mod&&!e.altKey&&e.key.length===1){e.preventDefault();input.value=e.key;pending=true;input.focus();}
});
for(const type of ['copy','cut'])grid.addEventListener(type,e=>{
  if(!engine||!commit())return;
  try{const result=exec(type==='copy'?'edit.copy':'edit.cut');clipboard=result.text;e.clipboardData.setData('text/plain',clipboard);e.preventDefault();report(type==='copy'?'Copied selection':'Cut selection');}catch(err){report(String(err),true);}
});
grid.addEventListener('paste',e=>{e.preventDefault();const text=e.clipboardData.getData('text/plain');if(text.length>5*1024*1024){report('Paste up to 5 MB at a time.',true);return;}perform('edit.paste',text===clipboard?{}:{text});});
for(const button of document.querySelectorAll('[data-office-command]'))button.onclick=()=>perform(button.dataset.officeCommand);
for(const [id,command,key] of [['o-font-size','home.fontSize','size'],['o-color','home.fontColor','color'],['o-fill','home.fillColor','color'],['o-format','home.numberFormat','format']])$(id).onchange=e=>perform(command,{[key]:key==='size'?Number(e.target.value):e.target.value});
$('o-align').onchange=e=>perform(`home.align${e.target.value}`);
$('o-structure').onchange=e=>{if(e.target.value)perform(e.target.value);e.target.value='';};
$('o-books').onchange=e=>perform('window.activate',{index:Number(e.target.value)},true);
$('o-add-sheet').onclick=()=>perform('home.insertSheet',{},true);
$('o-rename-sheet').onclick=()=>{const name=prompt('Worksheet name',state.sheets[state.activeSheet].name);if(name?.trim())perform('sheet.rename',{name:name.trim()});};
$('o-new').onclick=async()=>{await start();if(engine)perform('file.new',{},true);};
$('o-open').onclick=()=>$('o-file').click();
$('o-retry').onclick=start;
$('o-file').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  if(file.size>50*1024*1024){report('Open a workbook smaller than 50 MB.',true);return;}
  await start();if(!engine||!commit())return;
  try{
    const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
    const result=exec('file.open',{name:file.name,base64:btoa(binary)});refresh(true);report(result.warnings?.join(' • ')||`Opened ${file.name}`);
  }catch(err){report(String(err),true);}
};
function save(format){
  if(!engine||!commit())return;
  try{
    const result=exec('file.saveBytes',{format});const bytes=Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0));
    const blob=new Blob([bytes],{type:format==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv'}),url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=`${state.title.replace(/\.(xlsx|csv|tsv)$/i,'')}.${format}`;link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
    refresh();report(format==='csv'?'Downloaded active sheet as CSV (values only).':'Downloaded Excel workbook.');
  }catch(err){report(String(err),true);}
}
$('o-save').onclick=()=>save('xlsx');$('o-csv').onclick=()=>save('csv');
document.addEventListener('workspacechange',e=>{if(e.detail==='office')start();else if(engine&&pending)commit();});
window.addEventListener('resize',()=>{cancelAnimationFrame(rendering);rendering=requestAnimationFrame(render);});
window.addEventListener('beforeunload',e=>{if(engine&&(pending||exec('window.list').some(b=>b.dirty))){e.preventDefault();e.returnValue='';}});

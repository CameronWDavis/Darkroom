// Exercises the shipped WebAssembly engine without launching a browser.
// Run after wasm-bindgen has generated web/illustrator/pkg.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const root = new URL('../web/illustrator/pkg/', import.meta.url);
const source = await readFile(new URL('darkroom_illustrator.js', root), 'utf8');
const mod = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
await mod.default({ module_or_path: await readFile(new URL('darkroom_illustrator_bg.wasm', root)) });
const engine = new mod.IllustratorStudio();
const run = (command, params = {}) => JSON.parse(engine.execute(command, JSON.stringify(params)));
const state = () => JSON.parse(engine.state()).document;
run('file.new', { name:'WASM test', width:480, height:320, colorMode:'rgb' });
run('paint.setFill', { ids:[], color:'#73b9b0' });
run('paint.setStroke', { ids:[], none:true });
run('stroke.set', { ids:[], weight:2 });
const rect = run('shape.rectangle', { x:20, y:20, width:100, height:80 }).id;
assert.equal(engine.hit(40,40,3), rect);
run('object.move', { dx:30, dy:20 });
assert.equal(state().selectionBounds.x, 50);
run('edit.undo');assert.equal(state().selectionBounds.x,20);
run('edit.redo');assert.equal(state().selectionBounds.x,50);
run('paint.setFill', { gradient:{ kind:'linear', stops:[{offset:0,color:'#73b9b0'},{offset:1,color:'#c7a5e9'}] } });
run('shape.ellipse', { x:100, y:40, width:100, height:80 });
run('select.all');run('object.group');
assert.notEqual(engine.hit(70,70,3),rect);
assert.equal(engine.hit_leaf(70,70,3),rect);
run('object.ungroup');run('object.pathfinder.unite');assert.equal(state().objects,2);
run('edit.undo');
run('path.create', { anchors:[{x:20,y:200,out:[50,150]},{x:120,y:200,in:[90,250]},{x:70,y:280}], closed:true });
run('text.create', { x:220,y:200,text:'Vector text',font:'Lato',size:24 });
run('command.batch', { label:'Edit text', commands:[{command:'text.setText',params:{text:'Darkroom'}},{command:'text.setStyle',params:{size:30}}] });
assert.equal(state().history.at(-1),'Edit text');
const svg = run('document.serialize',{format:'svg',artboard:0,outlineText:true,preserveEditing:false,images:'embed',useArtboards:true});
assert(svg.text.includes('<svg'));
for (const format of ['png','pdf']) {
  const data=Buffer.from(run('document.serialize',{format}).dataBase64,'base64');
  assert(data.length>100);
  assert(format==='png'?data.subarray(1,4).toString()==='PNG':data.subarray(0,4).toString()==='%PDF');
}
const before=state().objects;
const native=run('document.serialize',{format:'vectorcraft'});
run('document.open',{name:'roundtrip.vectorcraft',dataBase64:native.dataBase64});
assert.equal(state().objects,before);
engine.free();
console.log('PASS: shipped WASM geometry, hit testing, history, gradients, grouping, pathfinder, curves, text, SVG/PNG/PDF encoding and native project roundtrip.');

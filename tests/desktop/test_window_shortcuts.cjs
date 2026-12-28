'use strict';
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {bindWindowShortcuts}=require('../../src/desktop/window-shortcuts.cjs');

const actions=[];
const app={quit:()=>actions.push('quit')};
function makeWindow(name,platform='darwin'){
  const win={webContents:new EventEmitter(),close:()=>actions.push('close '+name)};
  bindWindowShortcuts(win,app,platform);
  return (key,modifiers={})=>{
    let handled=false;
    win.webContents.emit('before-input-event',{preventDefault(){handled=true;}},{key,meta:true,type:'keyDown',...modifiers});
    return handled;
  };
}
const main=makeWindow('main'),tray=makeWindow('tray');
assert.equal(main('w'),true);
assert.equal(tray('W'),true);
assert.equal(main('Q'),true);
assert.equal(tray('q'),true);
assert.deepEqual(actions,['close main','close tray','quit','quit']);
actions.length=0;
for(const key of ['w','q']){
  for(const modifiers of [{meta:false},{control:true},{shift:true},{alt:true},{type:'keyUp'}]){
    assert.equal(main(key,modifiers),false);
  }
  assert.equal(main(key,{isAutoRepeat:true}),true);
  assert.equal(makeWindow('other','win32')(key),false);
}
assert.equal(main('c'),false);
assert.deepEqual(actions,[]);
console.log('macOS Command+W closes the focused window and Command+Q exits from either window.');

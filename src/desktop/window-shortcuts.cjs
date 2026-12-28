'use strict';

// Accessory mode can leave a focused menu-bar panel without a visible app menu.
function bindWindowShortcuts(win,app,platform=process.platform){
  if(platform!=='darwin')return;
  win.webContents.on('before-input-event',(event,input)=>{
    if(input.type!=='keyDown'||!input.meta||input.shift||input.control||input.alt)return;
    const key=input.key.toLowerCase();
    if(key!=='w'&&key!=='q')return;
    event.preventDefault();
    if(input.isAutoRepeat)return;
    if(key==='w')win.close();
    else app.quit();
  });
}

module.exports={bindWindowShortcuts};

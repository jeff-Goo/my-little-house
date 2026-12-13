// Provide the unpacked synthetic sample folder as the output argument.
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
export async function proofs({run,check,wait,send,output,passes}){
  await run("enterWorld({name:'打样',id:'print',created:1,played:1,games:{}})");
  await run("travel('编程室')");
  await wait(350);
  await run("kid.x=0;kid.z=-.42;kid.face=Math.PI;toggleView()");
  await wait(200);
  const sceneImage=await send('Page.captureScreenshot',{clip:{x:0,y:75,width:1280,height:647,scale:1}});
  await writeFile(join(output,'hero.png'),Buffer.from(sceneImage.data,'base64'));
  await run(`plotter.open();window.confirm=()=>true;
    window.artButton=t=>[...desk.querySelectorAll('button')].find(x=>x.textContent===t).click();
    HTMLAnchorElement.prototype.click=async function(){
      const fr=new FileReader();fr.onload=()=>window.finalPNG=fr.result.split(',')[1];
      fr.readAsDataURL(await (await fetch(this.href)).blob());
    };`);
  for(const name of ['01-玉莲方阵','02-琥珀星环','03-星轨织锦','04-暮光花钟']){
    const txt=await readFile(join(output,name+'.txt'),'utf8');
    const {root}=await send('DOM.getDocument');
    const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'.plotter-files input'});
    await send('DOM.setFileInputFiles',{nodeId,files:[join(output,name+'.txt')]});
    await wait(300);
    await check(name+' native file input',"desk.querySelector('textarea').value",txt);
    await check(name+' ready',"desk.querySelector('.plotter-files p').textContent.includes('已打开')");
    await run("window.finalPNG=null;for(let i=plotter.compile(desk.querySelector('textarea').value).length;i>0;i--)artButton('单步');artButton('导出 PNG')");
    for(let i=0;i<80&&await run('!finalPNG');i++)await wait(50);
    const img=Buffer.from(await run('finalPNG'),'base64');
    assert.ok(img.equals(await readFile(join(output,name+'.png'))),name);
    passes.push(name+' re-exported bytes');
    console.log('MATCH',name);
  }
  await run(`window.confirm=()=>false;
    window.blankText='  '+String.fromCharCode(10,9);
    window.blankEditor=desk.querySelector('textarea');
    blankEditor.value=blankText;blankEditor.dispatchEvent(new Event('input'));`);
  const {root}=await send('DOM.getDocument');
  const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'.plotter-files input'});
  await send('DOM.setFileInputFiles',{nodeId,files:[join(output,'01-玉莲方阵.txt')]});
  await wait(300);
  await check('whitespace replacement asks', "desk.querySelector('.plotter-files p').textContent.includes('取消') && blankEditor.value===blankText");
  await check('whitespace draft survives tab change', "artButton('琥珀星环');artButton('玉莲方阵');blankEditor.value===blankText");
}

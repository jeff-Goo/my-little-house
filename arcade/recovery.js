'use strict';
// Each interrupted or completed restore has its own local snapshot. No automatic
// expiration. A failed parse must never turn into permission to overwrite it.
const recoveryShelf=(()=>{
  const prefix='gameroom-pre-restore-v1-';
  function parse(raw) {
    const data=JSON.parse(raw);
    if(data?.app!=='gameroom'||data.version!==1||!Number.isFinite(data.at)||
       !Array.isArray(data.worlds)||!data.worlds.length||!data.worlds.every(validImport))
      throw Error('旧版本不完整，已保留原始数据。');
    return data;
  }
  function keep(worlds) {
    const raw=JSON.stringify({app:'gameroom',version:1,at:Date.now(),worlds});
    parse(raw);
    const token=Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16).padStart(8,'0')).join('');
    const key=prefix+token;
    if(localStorage.getItem(key)!==null) throw Error('重复的恢复编号');
    localStorage.setItem(key,raw);
    if(localStorage.getItem(key)!==raw) throw Error('无法核对副本');
  }
  function keys() {
    const result=[];
    for(let i=0;i<localStorage.length;i++) {
      const key=localStorage.key(i);
      if(key?.startsWith(prefix)) result.push(key);
    }
    return result;
  }
  function download(raw) {
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([raw],{type:'application/json'}));
    link.download='gameroom-before-restore-'+new Date().toISOString().slice(0,10)+'.json';
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    link.click();
  }
  function recover(key,raw) {
    // Revalidate after the user has chosen the batch. Never partially import it.
    if(localStorage.getItem(key)!==raw) throw Error('副本已变化，请重新打开列表。');
    const data=parse(raw);
    const worlds=checkedWorlds();
    let count=0;
    for(const [index,w] of data.worlds.entries()) {
      // A recovered version is independent. Opening a second time must not
      // duplicate it or nominate it for automatic replacement on the next import.
      const id=key+'-'+index;
      if(worlds.some(x=>x.id===id)) continue;
      const {restored,restoredAt,from,...copy}=w;
      worlds.push({...copy,id,name:w.name+' · 找回的旧版'});
      count++;
    }
    if(count && !writeSaves(worlds)) return;
    showMenu();
    menuNote.textContent=count?'已找回 '+count+' 个旧版本，当前世界保持不变。':'这些旧版本已在世界列表里。';
  }
  function list() {
    menuList.replaceChildren();
    menuNote.textContent='仅保存在本浏览器。清理浏览器前请先导出，文件不含相册。';
    const rows=keys().map(key=>{
      const raw=localStorage.getItem(key);
      try { return {key,raw,data:parse(raw)}; }
      catch { return {key,raw,data:null}; }
    }).sort((a,b)=>(b.data?.at||0)-(a.data?.at||0));
    for(const [index,{key,raw,data}] of rows.entries()) {
      const row=element('div','',menuList);
      row.className='recoveryRow';
      const label=element('div','',row);
      element('strong',data?'#'+(rows.length-index)+'　'+new Date(data.at).toLocaleString('zh-CN',{hour12:false}):'副本损坏 · 已保留',label);
      if(data) {
        for(const w of data.worlds) {
          const notes=Object.keys(w.journal||{}).length;
          const projects=Object.keys(w.projects||{}).length;
          element('small',w.name+' · 日记 '+notes+' 篇 · 笔记 '+projects+' 篇',label);
        }
      } else element('small','请先导出原始文件',label);
      function button(title,fn) {
        element('button',title,row,()=>{
          try { fn(); }
          catch { menuNote.textContent='未能完成操作，请重新打开列表并检查浏览器存储。'; }
        });
      }
      if(data) button('找回',()=>recover(key,raw));
      button('导出',()=>{
        download(raw);
        menuNote.textContent='已请求下载 JSON，请检查下载目录。';
      });
      if(data) button('移除副本',()=>{
        if(!confirm('只移除这批本地旧版本？此操作无法撤销。当前世界和相册不会改变。')) return;
        if(localStorage.getItem(key)!==raw) throw Error('副本已变化');
        localStorage.removeItem(key);
        showMenu();
      });
    }
  }
  function menuButton(top) {
    try {
      const count=keys().length;
      if(!count) return;
      const b=element('button','找回旧版本 · '+count,top,()=>{
        if(b.dataset.open) return showMenu();
        try {
          list();
          b.dataset.open='yes';
          b.textContent='返回世界列表';
        } catch { showMenu(); menuNote.textContent='无法读取本地副本。'; }
      });
      b.id='recoveryButton';
    } catch { menuNote.textContent='浏览器存储不可用。'; }
  }
  return {keep,menuButton,download};
})();

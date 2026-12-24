'use strict';
// Reading state lives in memory, separately for each world. No text is placed
// in the 3D scene, and journal content is rendered only with textContent.
const readDiary=(()=>{
  const bookmarks=new Map();
  const weekdays=['一','二','三','四','五','六','日'];
  const datePattern=/^\d{4}-\d{2}-\d{2}$/;
  const asDate=day=>new Date(day+'T12:00:00');
  const shortDay=day=>day.slice(5).replace('-',' / ');
  return function openBook() {
    sheet('窗边阅读');
    const entries=world.journal||{};
    const days=Object.keys(entries).filter(day=>datePattern.test(day)&&Number.isFinite(+asDate(day))
      && typeof entries[day]==='string').sort();
    if(!days.length) {
      element('p','还没有日记。去书桌写下今天的故事吧。',desk);
      action('写日记',()=>{ sheet('书房'); notebook(); });
      return;
    }
    const last=bookmarks.get(world.id);
    let selected=days.includes(last)?last:days[days.length-1];
    let matches=days, month=selected.slice(0,7);
    const book=element('section','',desk);
    book.className='readingBook';
    const side=element('div','',book);
    const search=element('input','',side);
    search.type='search';
    search.placeholder='找日期或日记里的字';
    search.setAttribute('aria-label','查找日记');
    search.autocomplete='off';
    const navigation=element('div','',side);
    navigation.className='monthBar';
    function shift(direction) {
      const current=month;
      const date=direction>0?matches.find(d=>d.slice(0,7)>current):
        [...matches].reverse().find(d=>d.slice(0,7)<current);
      if(date) open(date);
    }
    const earlier=element('button','‹',navigation,()=>shift(-1));
    earlier.setAttribute('aria-label','上一个有日记的月份');
    const heading=element('strong','',navigation);
    const later=element('button','›',navigation,()=>shift(1));
    later.setAttribute('aria-label','下一个有日记的月份');
    const grid=element('div','',side);
    grid.className='monthGrid';
    const count=element('small','',side);
    count.setAttribute('role','status');
    const leaf=element('article','',book);
    const eyebrow=element('small','',leaf);
    const title=element('h3','',leaf);
    const prose=element('div','',leaf);
    prose.className='journalPage';
    const footer=element('div','',leaf);
    footer.className='readingNav';
    const prev=element('button','上一篇',footer,()=>open(matches[matches.indexOf(selected)-1]));
    const next=element('button','下一篇',footer,()=>open(matches[matches.indexOf(selected)+1]));
    const edit=element('button','去书桌',footer,()=>{
      sheet('书房');
      notebook(selected);
    });
    function calendar() {
      const first=asDate(month+'-01');
      const end=new Date(first);
      end.setMonth(first.getMonth()+1,0);
      grid.replaceChildren();
      for(const day of weekdays) element('span',day,grid);
      for(let i=0;i<(first.getDay()+6)%7;i++) element('span','',grid);
      const set=new Set(matches);
      for(let i=1;i<=end.getDate();i++) {
        const day=month+'-'+String(i).padStart(2,'0');
        if(!set.has(day)) {element('span',i,grid);continue;}
        const b=element('button',i,grid,()=>open(day));
        b.setAttribute('aria-label',day);
        if(day===selected) b.setAttribute('aria-current','date');
      }
      heading.textContent=month.replace('-',' 年 ')+' 月';
      earlier.disabled=!matches.length||matches[0].slice(0,7)>=month;
      later.disabled=!matches.length||matches[matches.length-1].slice(0,7)<=month;
    }
    function open(day) {
      const index=matches.indexOf(day);
      if(index<0) {
        title.textContent='没有找到';
        eyebrow.textContent='';
        prose.textContent='换个关键词，或清空搜索回到原来的日记。';
      } else {
        selected=day;
        month=day.slice(0,7);
        bookmarks.set(world.id,day);
        eyebrow.textContent='第 '+(index+1)+' 篇　/　共 '+matches.length+' 篇';
        title.textContent=shortDay(day)+'　星期'+weekdays[(asDate(day).getDay()+6)%7];
        prose.textContent=entries[day]||'那天没有留下文字。';
      }
      count.textContent=search.value.trim()?'找到 '+matches.length+' 篇':'共记录 '+days.length+' 天 · 点击有颜色的日期';
      prev.disabled=index<1;
      next.disabled=index<0||index>=matches.length-1;
      edit.disabled=index<0;
      calendar();
      prose.scrollTop=0;
    }
    search.oninput=()=>{
      const q=search.value.trim().toLocaleLowerCase();
      matches=days.filter(day=>day.includes(q)||entries[day].toLocaleLowerCase().includes(q));
      open(matches.includes(selected)?selected:matches[matches.length-1]);
    };
    open(selected);
  };
})();

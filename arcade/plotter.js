const plotter=(()=>{
  'use strict';
  const SIZE=360,LIMIT=1000,MAX_CHARS=4000,MAX_DEPTH=4,INK='#f3e6c8';
  const OPS={'前进':'forward','右转':'right','左转':'left','抬笔':'penup','落笔':'pendown'};
  const LABEL={forward:'前进',right:'右转',left:'左转',color:'颜色',penup:'抬笔',pendown:'落笔'};
  const NUM=/^\d+(?:\.\d+)?$/;
  const HEX=/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  const SAMPLES=[
    {name:'玉莲方阵',code:['# 玉莲方阵：十二片方形花瓣','颜色 #5fb59a',
      '# 外层重复 6 次，每次画一绿一金两片花瓣','重复 6',
      '  # 内层「前进、右转 90」做 4 次，画出一个正方形','  重复 4','    前进 110','    右转 90','  结束',
      '  # 转 30 度，换金色画第二片','  右转 30','  颜色 #e8b04a','  重复 4','    前进 110','    右转 90','  结束',
      '  # 再转 30 度换回绿色：6 次 × 60 度正好一圈','  右转 30','  颜色 #5fb59a','结束'].join('\n')},
    {name:'琥珀星环',code:['// 琥珀星环：两层旋转的五角星','颜色 #f0b45a',
      '// 外圈：「前进、右转 144」做 5 次是一颗五角星；共 9 颗，每颗错开 40 度','重复 9','  重复 5','    前进 150','    右转 144','  结束','  右转 40','结束',
      '// 内圈：换浅色，先偏 20 度，再画 9 颗小星','颜色 #f6ead2','右转 20','重复 9','  重复 5','    前进 70','    右转 144','  结束','  右转 40','结束'].join('\n')},
    {name:'星轨织锦',code:['# 星轨织锦：抬笔移动，绕圈点缀','颜色 #e8b04a',
      '# 8 颗小星：抬笔走到外圈，落笔画星，再抬笔回到中心','重复 8','  抬笔','  前进 120','  落笔','  重复 5','    前进 28','    右转 144','  结束','  抬笔','  右转 180','  前进 120',
      '  # 右转 225：连同画星和掉头的转角，每颗净转 45 度，8 颗正好一圈','  右转 225','结束',
      '# 虚线圆：抬笔移到圆边，「落笔 9、抬笔 9」交替，每段右转 10 度','颜色 #5fb59a','抬笔','前进 103','右转 95','重复 4','  重复 9','    落笔','    前进 9','    抬笔','    前进 9','    右转 10','  结束','结束'].join('\n')}
  ];
  const HELP=[
    '前进 60：沿当前朝向移动并画线（0–1000）',
    '右转 90 / 左转 45：原地转向（0–360 度）',
    '颜色 #ffaa44：更换笔色（#rgb 或 #rrggbb）',
    '抬笔 / 落笔：移动时不留痕 / 恢复画线',
    '重复 4 … 结束：循环，最多嵌套 4 层，展开后不超过 1000 步',
    '每行一条指令；以 # 或 // 开头的整行是注释',
    '写错时（如 forward 10、前进10、全角数字）会给出建议，点击建议按钮才会修改'
  ];
  // 速查里的「常见错误 → 正确写法」。测试会逐条确认 bad 报错、good 能编译，速查不会教错。
  const MISTAKES=[
    {bad:'前进10',good:'前进 10',tip:'指令和数字之间要有空格'},
    {bad:'前进 １０',good:'前进 10',tip:'数字要用半角，可切换到英文输入法'},
    {bad:'前进 35 // 走一段',good:'// 走一段\n前进 35',tip:'注释必须单独占一行'},
    {bad:'重复 4\n  前进 50\n  右转 90',good:'重复 4\n  前进 50\n  右转 90\n结束',tip:'每个「重复」都要配一个「结束」'},
    {bad:'颜色 red',good:'颜色 #ff0000',tip:'颜色写成 # 加 3 位或 6 位十六进制'}
  ];
  const shown=s=>s.split('\n').map(r=>r.trim()).join(' ⏎ ');
  // 纠错建议：常见误写 → 标准指令。只做提示，绝不自动改写或执行。
  const ALIAS={forward:'前进',fd:'前进',right:'右转',rt:'右转',left:'左转',lt:'左转',
    penup:'抬笔',pu:'抬笔',pendown:'落笔',pd:'落笔',color:'颜色',colour:'颜色',repeat:'重复',end:'结束',
    '前進':'前进','右轉':'右转','左轉':'左转','顏色':'颜色','抬筆':'抬笔','擡筆':'抬笔','擡笔':'抬笔',
    '落筆':'落笔','重複':'重复','結束':'结束'};
  const CMDS=['前进','右转','左转','颜色','抬笔','落笔','重复','结束'];
  const PREFIXES=[...CMDS,...Object.keys(ALIAS)].sort((a,b)=>b.length-a.length);
  const INVISIBLE=/[​-‍⁠﻿]/g;
  const half=s=>s.replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0)).replace(/。/g,'.');
  const memory=new Map();
  let active=null,probing=false,indent='';

  // fix：建议替换的整行（不含缩进）；仅在它本身能通过解析时才附带。
  function fail(line,msg,fix){
    let text=`第 ${line} 行：${msg}`;
    const ok=fix&&!probing&&valid(fix);
    if(ok) text+=`。是不是想写「${fix}」？`;
    const err=new Error(text);
    err.line=line;
    if(ok) err.fix={line,text:indent+fix};
    throw err;
  }

  function valid(fix){
    probing=true;
    const keep=indent;
    try{
      const head=fix.split(/\s+/)[0];
      if(head==='结束') return fix==='结束';
      parse(head==='重复'?fix+'\n结束':fix);
      return true;
    }catch(e){
      return false;
    }finally{
      probing=false;
      indent=keep;
    }
  }

  function guess(cmd,arg){
    const clean=cmd.replace(INVISIBLE,'');
    const direct=ALIAS[clean.toLowerCase()]||ALIAS[clean]||(CMDS.includes(clean)?clean:null);
    if(direct) return direct+(arg===undefined?'':' '+half(arg));
    if(arg!==undefined) return null;
    const low=clean.toLowerCase();
    for(const p of PREFIXES){
      if(!low.startsWith(p.toLowerCase())) continue;
      const rest=half(clean.slice(p.length));
      if(NUM.test(rest)||HEX.test(rest)) return `${ALIAS[p]||p} ${rest}`;
    }
    return null;
  }

  // 把建议套用到原文，只替换出错的那一行；超出字数上限时放弃。
  function applyFix(text,fix){
    if(typeof text!=='string'||!fix||typeof fix.text!=='string') return null;
    const parts=text.split(/(\r\n|\r|\n)/),i=(fix.line-1)*2;
    if(!Number.isInteger(fix.line)||fix.line<1||i>=parts.length) return null;
    parts[i]=fix.text;
    const out=parts.join('');
    return out.length>MAX_CHARS?null:out;
  }

  // 第 line 行在原文中的字符区间（不含换行符），供定位光标使用；行号无效或越界返回 null。
  function lineSpan(text,line){
    if(typeof text!=='string'||!Number.isInteger(line)||line<1) return null;
    const re=/\r\n|\r|\n/g;
    let start=0,m;
    for(let n=1;n<line;n++){
      m=re.exec(text);
      if(!m) return null;
      start=m.index+m[0].length;
    }
    m=re.exec(text);
    return {start,end:m?m.index:text.length};
  }

  function number(cmd,arg,line,min,max,integer){
    if(arg===undefined) fail(line,`「${cmd}」后面需要一个数字，例如「${cmd} ${integer?4:90}」`);
    if(!NUM.test(arg)) fail(line,`「${arg}」不是有效的数字，只能使用 0–9 和小数点`,NUM.test(half(arg))?`${cmd} ${half(arg)}`:null);
    const n=Number(arg);
    if(integer&&!Number.isInteger(n)) fail(line,`「${cmd}」的次数必须是整数`);
    if(n<min||n>max) fail(line,`「${cmd}」的数值需在 ${min} 到 ${max} 之间，当前是 ${arg}`);
    return n;
  }

  function parse(text){
    const root={body:[],line:0},stack=[root],lines=text.split(/\r\n|\r|\n/);
    for(let i=0;i<lines.length;i++){
      const line=i+1,src=lines[i].trim();
      if(!src||src.startsWith('#')||src.startsWith('//')) continue;
      const parts=src.split(/\s+/),cmd=parts[0],arg=parts[1],body=stack[stack.length-1].body;
      indent=lines[i].match(/^[ \t]*/)[0];
      // 行内注释只给文字说明，不提供一键修正：删掉注释会丢失用户写的内容。
      const note=s=>/^(#|\/\/)/.test(s)&&!HEX.test(s),TAIL='；注释必须单独占一行';
      if(parts.length>2){
        const at=parts.findIndex((p,j)=>j>0&&note(p));
        fail(line,`「${src}」包含多余内容，每行只能写一条指令${at>0?TAIL:''}`);
      }
      const bare=arg!==undefined&&note(arg)?TAIL:'';
      if(cmd==='重复'){
        if(stack.length>MAX_DEPTH) fail(line,`「重复」最多只能嵌套 ${MAX_DEPTH} 层`);
        const loop={count:number(cmd,arg,line,1,LIMIT,true),body:[],line};
        body.push(loop);
        stack.push(loop);
      }else if(cmd==='结束'){
        if(arg!==undefined) fail(line,'「结束」后面不需要参数'+bare);
        if(stack.length===1) fail(line,'多余的「结束」：前面没有对应的「重复」');
        stack.pop();
      }else if(cmd==='颜色'){
        if(arg===undefined||!HEX.test(arg)){
          const h=arg===undefined?'':half(arg),fix=HEX.test(h)?h:HEX.test('#'+h)?'#'+h:null;
          fail(line,'「颜色」需要 #rgb 或 #rrggbb 格式，例如「颜色 #ffaa44」',fix&&`颜色 ${fix}`);
        }
        body.push({op:'color',value:arg.toLowerCase(),line});
      }else if(cmd==='抬笔'||cmd==='落笔'){
        if(arg!==undefined) fail(line,`「${cmd}」后面不需要参数${bare}`);
        body.push({op:OPS[cmd],value:null,line});
      }else if(cmd==='前进'){
        body.push({op:'forward',value:number(cmd,arg,line,0,1000,false),line});
      }else if(cmd==='右转'||cmd==='左转'){
        body.push({op:OPS[cmd],value:number(cmd,arg,line,0,360,false),line});
      }else{
        fail(line,`不认识的指令「${cmd}」。可用：前进、右转、左转、颜色、抬笔、落笔、重复、结束`,guess(cmd,arg));
      }
    }
    if(stack.length>1) fail(stack[stack.length-1].line,'这个「重复」缺少对应的「结束」');
    return root;
  }

  // Bottom-up size check: linear in source size, never iterates loops.
  function measure(node){
    let total=0;
    for(const item of node.body){
      total+=item.body?measure(item)*item.count:1;
      if(total>LIMIT) fail(item.line,`展开后会超过 ${LIMIT} 步，请减少重复次数或指令`);
    }
    node.body=node.body.filter(item=>!item.body||item.size>0);
    node.size=total;
    return total;
  }

  // Empty loops were pruned, so work here is proportional to the output.
  function expand(body,out){
    for(const item of body){
      if(!item.body) out.push({op:item.op,value:item.value,line:item.line});
      else for(let k=0;k<item.count;k++) expand(item.body,out);
    }
    return out;
  }

  function compile(text){
    if(typeof text!=='string') throw new Error('程序内容必须是文本');
    if(text.length>MAX_CHARS){
      fail(text.slice(0,MAX_CHARS).split(/\r\n|\r|\n/).length,`程序共 ${text.length} 个字符，超过上限 ${MAX_CHARS}`);
    }
    const root=parse(text);
    measure(root);
    return expand(root.body,[]);
  }

  function open(){
    if(active) active.cleanup();
    sheet('画笔实验室');
    const key=typeof world!=='undefined'&&world&&world.id!=null?String(world.id):'default';
    if(!memory.has(key)) memory.set(key,{tab:0,texts:SAMPLES.map(s=>s.code)});
    const saved=memory.get(key);
    let ops=[],pc=0,frame=0,errLine=0,errText='';

    const root=element('div','',desk);
    root.className='plotter';
    const code=element('section','',root);
    code.className='plotter-code';
    const tabs=element('div','',code);
    tabs.className='plotter-tabs';
    tabs.setAttribute('role','tablist');
    tabs.setAttribute('aria-label','示例程序');
    const tabButtons=SAMPLES.map((s,i)=>{
      const b=element('button',s.name,tabs,()=>pick(i));
      b.setAttribute('role','tab');
      return b;
    });
    const editor=element('div','',code);
    editor.className='plotter-editor';
    const mark=element('div','',editor);
    mark.className='plotter-mark';
    const ta=element('textarea','',editor);
    ta.spellcheck=false;
    ta.wrap='off';
    ta.maxLength=MAX_CHARS;
    ta.setAttribute('aria-label','绘图程序');
    const help=element('details','',code);
    help.className='plotter-help';
    element('summary','指令速查',help);
    element('small','刷新会清空草稿，请先保存指令为 TXT。',code);
    const list=element('ul','',help);
    HELP.forEach(t=>element('li',t,list));
    const tipTitle=element('p','常见错误 → 正确写法（⏎ 表示换行）',help);
    tipTitle.className='plotter-help-title';
    const tips=element('ul','',help);
    tips.className='plotter-mistakes';
    MISTAKES.forEach(m=>element('li',`✗ ${shown(m.bad)} → ✓ ${shown(m.good)}：${m.tip}`,tips));

    const stage=element('section','',root);
    stage.className='plotter-stage';
    const cv=element('canvas','',stage);
    cv.setAttribute('role','img');
    cv.setAttribute('aria-label','绘图画布');
    const status=element('p','',stage);
    status.className='plotter-status';
    status.setAttribute('role','status');
    // 定位按钮：有错误时出现，点击后把光标放到出错行末尾（不选中、不改动文字）。
    const jumpBtn=element('button','',stage,jumpToError);
    jumpBtn.className='plotter-jump';
    jumpBtn.title='把光标移到出错的那一行';
    jumpBtn.hidden=true;
    // 纠错建议按钮：只在当前错误带有可验证的建议时出现，必须由用户点击。
    const fixBtn=element('button','',stage,applySuggestion);
    fixBtn.className='plotter-fix';
    fixBtn.hidden=true;
    let fixed=null;
    const bar=element('div','',stage);
    bar.className='plotter-bar';
    element('button','单步',bar,step);
    const runBtn=element('button','运行',bar,toggle);
    runBtn.className='is-primary';
    element('button','复位',bar,reset);
    element('button','导出 PNG',bar,exportPng);
    const foot=element('div','',stage);
    foot.className='plotter-bar plotter-foot';
    element('button','恢复示例',foot,restore);
    element('button','返回工作站',foot,back);
    const files=element('div','',code);
    files.className='plotter-bar plotter-files';
    plotterFiles(files,ta,compile,()=>saved.tab);
    root.querySelectorAll('button').forEach(b=>{b.type='button';});

    function say(text,error){
      status.textContent=text;
      status.classList.toggle('is-error',!!error);
    }
    function describe(){
      if(!pc) return `尚未开始 · 共 ${ops.length} 步`;
      const o=ops[pc-1];
      return `第 ${pc}/${ops.length} 步 · 第 ${o.line} 行 · ${LABEL[o.op]}${o.value===null?'':' '+o.value}`;
    }
    function load(follow){
      stop();
      pc=0;
      try{
        ops=compile(ta.value);
        errLine=0;
        errText='';
        say(ops.length?`已编译 ${ops.length} 步 · 点击「单步」或「运行」`:'程序是空的，写一行「前进 60」试试');
        offer(null,null);
      }catch(e){
        ops=[];
        errLine=e.line||0;
        errText=e.message;
        say(errText,true);
        offer(e.fix,e.fix?applyFix(ta.value,e.fix):null);
      }
      jumpBtn.hidden=!errLine;
      jumpBtn.textContent=errLine?`定位到第 ${errLine} 行`:'';
      paint(follow);
    }
    function jumpToError(){
      const span=errLine?lineSpan(ta.value,errLine):null;
      if(!span) return;
      ta.focus();
      try{ta.setSelectionRange(span.end,span.end);}catch(e){}
      placeMark(true);
    }
    function offer(fix,text){
      fixed=fix&&text!==null?{source:ta.value,text,line:fix.line,code:fix.text.trim()}:null;
      fixBtn.hidden=!fixed;
      fixBtn.textContent=fixed?`按建议修改第 ${fixed.line} 行为「${fixed.code}」`:'';
    }
    function applySuggestion(){
      const f=fixed;
      if(!f||ta.value!==f.source){offer(null,null);return;}
      stop();
      ta.value=f.text;
      const span=lineSpan(f.text,f.line),end=span?span.end:f.text.length;
      ta.dispatchEvent(new Event('input',{bubbles:true})); // 走现有校验与草稿保存，不运行
      ta.focus();
      try{ta.setSelectionRange(end,end);}catch(e){}
      placeMark(true);
      if(!errText) say(`已按建议修改第 ${f.line} 行 · 共 ${ops.length} 步，未运行`);
      else if(!fixBtn.hidden) fixBtn.focus();
    }
    function pick(i){
      saved.tab=i;
      ta.value=saved.texts[i];
      ta.scrollTop=0;
      tabButtons.forEach((b,j)=>b.setAttribute('aria-selected',String(i===j)));
      load(true);
    }
    function ready(){
      if(errText){say(errText,true);return false;}
      if(!ops.length){say('程序是空的，没有可执行的步骤',true);return false;}
      return true;
    }
    function step(){
      if(!ready()) return;
      stop();
      if(pc>=ops.length){say('已经是最后一步，点击「复位」重新开始');return;}
      pc++;
      paint(true);
      say(describe());
    }
    function toggle(){
      if(frame){stop();say(`已暂停 · ${describe()}`);return;}
      if(!ready()) return;
      if(pc>=ops.length) pc=0;
      const per=Math.max(1,Math.ceil(ops.length/240));
      runBtn.textContent='暂停';
      say('运行中…');
      const tick=()=>{
        if(!root.isConnected){cleanup();return;}
        pc=Math.min(ops.length,pc+per);
        paint(true);
        if(pc<ops.length) frame=requestAnimationFrame(tick);
        else{stop();say(`完成：共 ${ops.length} 步`);}
      };
      frame=requestAnimationFrame(tick);
    }
    function stop(){
      if(frame) cancelAnimationFrame(frame);
      frame=0;
      runBtn.textContent='运行';
    }
    function reset(){
      stop();
      pc=0;
      paint(true);
      if(errText) say(errText,true);
      else say(`已复位 · 共 ${ops.length} 步`);
    }
    function restore(){
      if(ta.value!==SAMPLES[saved.tab].code && !confirm('丢弃当前修改，恢复这一个示例吗？')) return;
      saved.texts[saved.tab]=SAMPLES[saved.tab].code;
      ta.value=saved.texts[saved.tab];
      ta.scrollTop=0;
      load(true);
      if(!errText) say(`已恢复示例「${SAMPLES[saved.tab].name}」 · 共 ${ops.length} 步`);
    }
    function paint(follow){
      draw(true);
      placeMark(follow);
    }
    function placeMark(follow){
      const line=errLine||(pc?ops[pc-1].line:0);
      mark.classList.toggle('is-on',line>0);
      mark.classList.toggle('is-error',errLine>0);
      if(!line) return;
      const cs=getComputedStyle(ta),lh=parseFloat(cs.lineHeight)||20,pad=parseFloat(cs.paddingTop)||10,y=(line-1)*lh;
      if(follow&&(y<ta.scrollTop||y+lh>ta.scrollTop+ta.clientHeight-pad*2)) ta.scrollTop=Math.max(0,y-lh*3);
      mark.style.top=`${pad+y-ta.scrollTop}px`;
      mark.style.height=`${lh}px`;
    }
    function draw(cursor,target=cv){
      const dpr=Math.min(window.devicePixelRatio||1,3);
      const px=cursor?Math.max(1,Math.round((cv.clientWidth||SIZE)*dpr)):SIZE*3;
      if(target.width!==px || target.height!==px){target.width=px;target.height=px;}
      const c=target.getContext('2d'),s=px/SIZE;
      c.setTransform(1,0,0,1,0,0);
      c.fillStyle='#16212b';
      c.fillRect(0,0,px,px);
      c.lineWidth=1;
      for(let g=20;g<SIZE;g+=20){
        const p=Math.round(g*s)+0.5;
        c.strokeStyle=g===SIZE/2?'rgba(95,181,154,.34)':g%60===0?'rgba(243,230,200,.13)':'rgba(243,230,200,.055)';
        c.beginPath();
        c.moveTo(p,0);c.lineTo(p,px);c.moveTo(0,p);c.lineTo(px,p);
        c.stroke();
      }
      c.setTransform(s,0,0,s,0,0);
      c.lineWidth=2;
      c.lineCap='round';
      c.lineJoin='round';
      let x=SIZE/2,y=SIZE/2,h=0,down=true,color=INK;
      for(let i=0;i<pc;i++){
        const o=ops[i];
        if(o.op==='forward'){
          const r=h*Math.PI/180,nx=x+Math.sin(r)*o.value,ny=y-Math.cos(r)*o.value;
          if(down){c.strokeStyle=color;c.beginPath();c.moveTo(x,y);c.lineTo(nx,ny);c.stroke();}
          x=nx;y=ny;
        }else if(o.op==='right') h+=o.value;
        else if(o.op==='left') h-=o.value;
        else if(o.op==='color') color=o.value;
        else down=o.op==='pendown';
      }
      if(!cursor) return;
      c.save();
      c.translate(x,y);
      c.rotate(h*Math.PI/180);
      c.beginPath();
      c.moveTo(0,-10);c.lineTo(6.5,6);c.lineTo(0,3);c.lineTo(-6.5,6);c.closePath();
      c.lineWidth=1.5;
      c.strokeStyle='#fdf6e6';
      c.fillStyle=down?'#e3a03c':'rgba(227,160,60,.18)';
      c.fill();
      c.stroke();
      c.restore();
    }
    function exportPng(){
      if(!cv.toBlob){say('此浏览器不支持导出 PNG',true);return;}
      const still=document.createElement('canvas'), name=SAMPLES[saved.tab].name;
      draw(false,still);
      still.toBlob(blob=>{
        if(!root.isConnected || !desk.open) return;
        if(!blob){say('导出失败，请重试',true);return;}
        const url=URL.createObjectURL(blob),a=document.createElement('a');
        a.href=url;
        a.download=`画笔实验室-${name}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
        say('已请求下载 1080 × 1080 PNG，请检查下载目录。');
      },'image/png');
    }
    function onResize(){paint(false);}
    function back(){
      cleanup();
      if(typeof workstation==='function') workstation();
    }
    function cleanup(){
      stop();
      desk.removeEventListener('close',cleanup);
      window.removeEventListener('resize',onResize);
      if(active===session) active=null;
    }
    const session={cleanup};
    active=session;
    desk.addEventListener('close',cleanup);
    window.addEventListener('resize',onResize);
    ta.addEventListener('input',()=>{saved.texts[saved.tab]=ta.value;load(false);});
    ta.addEventListener('scroll',()=>placeMark(false));
    pick(saved.tab);
  }

  return {open,compile,applyFix,lineSpan,mistakes:()=>MISTAKES.map(m=>({...m}))};
})();

import {stages,names,statusName,regs,mnemonic,lesson,number,note} from "./lesson.js";
import {draw} from "./diagram.js";
const $=id=>document.getElementById(id);
function node(tag,text,cls){
  const e=document.createElement(tag);e.textContent=text??"";if(cls)e.className=cls;return e;
}
function pressed(e,on){e.setAttribute("aria-pressed",String(on));}
const buttons=(selector)=>[...document.querySelectorAll(selector)];
let programs=[],source={},trace=null,index=-1,mode="program",pane="reg",hex=true,showCode=false;
let timer=null,serial=0,breakpoint=null,hiddenAnswer=false,quizStage=0,uploaded=null;
let starts=[],byPC=new Map(),listingRowsByPC=new Map(),mountedRows=[],lastListingPC=null;
const labels={program:"程序运行",instruction:"指令演示",demo:"实验案例",quiz:"源码抽查"};
const current=()=>trace?.frames[index];
const fmt=x=>number(x,hex);
function msg(text=""){$("notice").textContent=text;$("notice").hidden=!text;}
function pause(){clearInterval(timer);timer=null;$("play").textContent="▶ 播放";pressed($("play"),false);}
function options(select,items){
  select.replaceChildren(...items.map(([v,t])=>{const o=node("option",t);o.value=v;return o;}));
}
function populate(){
  const families=[...new Set(programs.filter(p=>p.family).map(p=>p.family))];
  if(!$("family").options.length) options($("family"),families.map(v=>[v,v]));
  const filtered=programs.filter(p=>mode==="program"?p.group!=="指令示例":mode==="instruction"?p.family===$("family").value:p.group==="实验案例");
  $("program").replaceChildren();
  for(const name of new Set(filtered.map(p=>p.group))){
    const group=document.createElement("optgroup");group.label=name;
    filtered.filter(p=>p.group===name).forEach(p=>{const o=node("option",p.label);o.value=p.id;group.append(o);});
    $("program").append(group);
  }
  $("familyLabel").hidden=mode!=="instruction";$("programLabel").hidden=mode==="quiz";
  $("uploadLabel").hidden=mode!=="program";$("draw").hidden=mode!=="quiz";
  $("quizPanel").hidden=mode!=="quiz";
  buttons("[data-mode]").forEach(b=>pressed(b,b.dataset.mode===mode));
}
async function setMode(value){
  mode=value;populate();
  if(value==="quiz"){await quiz();return;}
  hiddenAnswer=false;showCode=false;
  await load({id:$("program").value});
}
function mountListing(){
  const list=$("listing");list.replaceChildren();mountedRows=[];lastListingPC=null;
  for(const row of trace.listing){
    if(!row.asm&&!row.bytes&&!row.label)continue;
    const el=node("div","","rowYo"+(row.addr===null?" commentOnly":""));
    if(row.addr!==null){
      const addr=node("code",number(row.addr,true));el.append(addr);
      const [asm,...comment]=row.asm.split("#");
      el.append(node("b",asm.trim()||"·"),node("small",row.bytes));
      if(comment.length)el.append(node("small",comment.join("#").trim(),"comment"));
      mountedRows.push({start:BigInt(row.addr),end:BigInt(row.addr)+BigInt(row.bytes.replace(/\s/g,"").length/2),el,addr});el.title="原始清单 · "+row.asm;
    }else el.append(node("small",[row.label,row.asm].filter(Boolean).join("　")));
    list.append(el);
  }
  // Resolve packed .yo rows once. Several instruction addresses may share a listing row.
  listingRowsByPC=new Map();
  for(const pc of byPC.keys()){
    const address=BigInt(pc);
    listingRowsByPC.set(pc,mountedRows.filter(r=>r.start<=address&&address<r.end).map(r=>r.el));
  }
}
async function load(request,uploadName=""){
  const token=++serial;pause();trace=null;index=-1;msg("正在调用 Python 模拟器…");renderEnabled();
  try{
    const r=await fetch("/api/trace",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(request)});
    const data=await r.json();if(token!==serial)return;
    if(!r.ok)throw Error(data.error||"程序载入失败");
    trace=data;breakpoint=null;$("bp").value="";$("bpInfo").textContent="";
    starts=[];byPC=new Map();
    trace.frames.forEach((f,i)=>{if(f.stage==="fetch"){starts.push(i);if(!byPC.has(f.pc))byPC.set(f.pc,i);}});
    const p=programs.find(p=>p.id===request.id);
    $("title").textContent=uploadName||p?.label||"个人程序";
    $("subtitle").textContent=labels[mode]+"　/　Y86Simulator · "+starts.length+" 条动态指令";
    $("seek").max=trace.frames.length-1;
    index=mode==="program"?0:byPC.get(p?.focus)??0;
    if(mode==="quiz")index=trace.frames.findIndex((f,i)=>i>=index&&f.stage===stages[quizStage]);
    mountListing();msg(trace.limited?"已记录前 "+trace.limit+" 条指令，达到演示上限。最后一帧保留真实 STAT。":"");render();
  }catch(e){if(token===serial){trace=null;msg(e.message);$("title").textContent="程序未载入";$("subtitle").textContent="";
    $("listing").replaceChildren();$("source").replaceChildren();$("status").replaceChildren();$("stateData").replaceChildren();
    $("steps").replaceChildren();$("signals").replaceChildren();$("stageTitle").textContent="等待载入";$("explain").textContent="请选择教学程序，或检查 .yo 后重新打开。";
    $("kind").textContent="";$("position").textContent="";$("frameNumber").textContent="";draw($("diagram"),null);renderEnabled();}}
}
function renderEnabled(){
  const end=!trace||index===trace.frames.length-1;
  for(const id of ["next","nextI","run","play"])$(id).disabled=end;
  for(const id of ["prev","prevI","reset"])$(id).disabled=!trace||index<0;
  $("seek").disabled=!trace;
}
function inView(container,el){
  const r=el.getBoundingClientRect(),box=container.getBoundingClientRect();
  if(r.top<box.top||r.bottom>box.bottom)container.scrollTop+=r.top-box.top-container.clientHeight*.32;
}
function displayListing(pc){
  let activeEl;
  const visits=starts.filter(i=>i<=index).map(i=>trace.frames[i].pc);
  const at=BigInt(pc);
  const visitedRows=new Set();
  for(const address of new Set(visits)){
    const matches=listingRowsByPC.get(address);
    if(matches)for(const row of matches)visitedRows.add(row);
  }
  for(const {start,end,el,addr} of mountedRows){
    const active=start<=at&&at<end;
    const seen=visitedRows.has(el);
    el.classList.toggle("active",active);addr.classList.toggle("seen",seen);
    addr.textContent=(seen?"✓ ":"")+number(start,true);if(active)activeEl=el;
  }
  if($("history").open)$("addresses").textContent=visits.map(a=>number(a,true)).join(" → ")||"尚未取指";
  if(activeEl&&pc!==lastListingPC)inView($("listing"),activeEl);
  lastListingPC=pc;
}
function stateLine(container,key,value,changed=false){
  const row=node("div","","valrow"+(changed?" changed":""));
  row.append(node("span",key),node("span",(changed?"▸ ":"")+value));container.append(row);
}
function stackWord(mem,address){
  let word=0n;
  for(let i=0n;i<8n;i++){
    const a=address+i,base=a-a%8n;
    word|=((BigInt(mem[base]??0)>>((a%8n)*8n))&255n)<<(8n*i);
  }
  return BigInt.asIntN(64,word);
}
$("history").ontoggle=()=>{if(trace&&$("history").open)displayListing(current()?.pc??trace.initial.PC);};
function renderState(s,prev,f){
  const box=$("status");box.replaceChildren();
  const row=node("div","","statusline");
  row.append(node("strong","PC "+fmt(s.PC),prev.PC!==s.PC?"changed":""),node("span",statusName[s.STAT],"tag"));
  const flags=node("div","","flags");
  for(const [k,v] of Object.entries(s.CC))flags.append(node("span",k+" "+v,"chip"+(prev.CC[k]!==v?" changed":"")));
  box.append(row,flags);
  const data=$("stateData");data.replaceChildren();$("base").textContent=hex?"HEX ⇄":"DEC ⇄";
  buttons("[data-state]").forEach(b=>pressed(b,b.dataset.state===pane));
  const mem=trace.memory[s.mem],old=trace.memory[prev.mem];
  if(pane==="reg"||pane==="fields"){
    const key=pane==="reg"?"REG":"fields";
    for(const [k,v] of Object.entries(s[key]))stateLine(data,(pane==="reg"?"%":"")+k,fmt(v),prev[key][k]!==v);
  }else if(pane==="memory"){
    data.append(node("div","对齐八字节字 · 含程序区","detail"));
    if(f?.stage==="memory_stage") for(const a of f.access)data.append(node("div",(a.ok?"":"越界 · ")+(a.kind==="write"?"写 ":"读 ")+fmt(a.address)+" · "+fmt(a.value),"detail"));
    const keys=[...new Set([...Object.keys(mem),...Object.keys(old)])].sort((a,b)=>Number(a)-Number(b));
    for(const k of keys)stateLine(data,fmt(k),fmt(mem[k]||"0"),mem[k]!==old[k]);
    if(!keys.length)data.append(node("p","全部为零。","detail"));
  }else{
    const rsp=BigInt.asUintN(64,BigInt(s.REG.rsp));
    stateLine(data,"%rsp",fmt(s.REG.rsp),s.REG.rsp!==prev.REG.rsp);
    data.append(node("div","以当前 %rsp 为中心，每格 8 字节。","detail"));
    if(rsp>=8192n)data.append(node("p","当前栈指针位于 8192 字节内存之外。","detail"));
    for(let off=-16n;off<=32n;off+=8n){
      const a=rsp+off;if(a<0n||a+8n>8192n)continue;
      const word=stackWord(mem,a);
      stateLine(data,(off===0n?"栈顶 ":"")+fmt(a),fmt(word),word!==stackWord(old,a));
    }
  }
}
function renderSource(f){
  const name=f?.stage||"fetch",src=source[name],lines=f?.lines||[];
  $("codeHeader").textContent="cpu.py  /  Y86Simulator."+name+"()";
  const view=$("source");view.replaceChildren();
  let focus=null;
  const selected=lines.filter(n=>![112,117,125,129,174,175,213,214,216,217,289,321,322].includes(n)).at(-1)??lines.at(-1);
  src.lines.forEach((text,i)=>{
    const n=src.start+i,hit=lines.includes(n);
    const b=node("button",String(n).padStart(3)+"  "+text,(hit?"hit":"")+(n===selected?" selected":""));
    b.title=hit?"本次已执行":"源码上下文";
    b.onclick=()=>{view.querySelector(".selected")?.classList.remove("selected");b.classList.add("selected");$("lineNote").textContent="L"+n+"　"+note(n);};
    view.append(b);if(n===selected)focus=b;
  });
  $("lineNote").textContent=selected?"L"+selected+"　"+note(selected):"选择阶段后可查看本次执行路径。";
  if(f?.condition){
    const helper=source.check_cond,ln=f.condition.line,cc=f.condition.CC;
    $("lineNote").append(document.createElement("br"),node("code","check_cond · L"+ln+"　"+helper.lines[ln-helper.start].trim()),
      document.createTextNode("　ZF/SF/OF = "+[cc.ZF,cc.SF,cc.OF].join("/")+" → "+f.condition.value));
  }
  if(focus)inView(view,focus);
}
function render(){
  if(!trace)return;
  const f=current(),s=f?.state||trace.initial,prev=trace.frames[index-1]?.state||trace.initial;
  const pc=f?.pc??trace.initial.PC,ins=f?.instruction||1,start=starts[ins-1];
  const count=(starts[ins]??trace.frames.length)-start;
  const teaching=f?lesson(f,hex):null,mask=mode==="quiz"&&hiddenAnswer;
  const stage=f?stages.indexOf(f.stage):-1;
  $("presentContext").textContent=$("title").textContent+"　·　"+(f?"指令 "+ins+" / "+starts.length+"　@ "+number(f.pc,true):"初始状态");
  renderEnabled();if(mask){for(const id of ["next","prev","nextI","prevI","seek","reset","play","run"])$(id).disabled=true;}displayListing(pc);renderState(s,prev,f);
  $("steps").replaceChildren(...names.map((name,i)=>{
    const b=node("button",name);b.classList.toggle("active",stage===i);
    b.disabled=i>=count||mask;b.title=i>=count?"原始 run() 未调用此阶段":name;b.onclick=()=>move(start+i);return b;
  }));
  $("graph").hidden=showCode&&!mask;$("codeView").hidden=!showCode||mask;
  $("centerTitle").textContent=showCode&&!mask?"Python 执行路径":"CPU 数据通路";
  pressed($("codeTab"),showCode);pressed($("graphTab"),!showCode);
  draw($("diagram"),mask?null:f,hex);
  if(showCode&&!mask)renderSource(f);
  $("stageTitle").textContent=f?mnemonic(f)+"　/　"+names[stage]:"装载完成";
  $("kind").textContent=mask?"待作答":teaching?.kind||"初始快照";
  $("explain").textContent=mask?"请先说明本阶段的输入、所选分支，以及输出交给谁。":teaching?.text||"PC 指向程序起点。点击「下一阶段」查看第一次取指。";
  const sig=$("signals");sig.replaceChildren();
  if(f&&!mask){
    const facts=new Map(teaching.facts);
    for(const [k,v] of Object.entries(f.locals))if(!facts.has(k))facts.set(k,number(v,hex,true));
    for(const [k,v] of facts)sig.append(node("span",k+" "+v,"chip"));
    if(count<6)sig.append(node("span",names.slice(count).join("、")+" 未调用","chip"));
  }
  $("position").textContent="指令 "+(index<0?0:ins)+" / "+starts.length;
  $("seek").value=index;$("frameNumber").textContent=(index+1)+" / "+trace.frames.length;
  $("reveal").hidden=!mask;$("answer").hidden=mode!=="quiz"||mask;
  if(mode==="quiz"&&f){$("question").textContent="抽查 · "+mnemonic(f)+" 的 "+f.stage+"() 如何工作？";$("answer").textContent=teaching.text;}
}
function go(to){index=Math.max(-1,Math.min(trace.frames.length-1,to));render();}
function move(to){if(!trace)return;pause();go(to);}
function nextBreakpoint(end){
  if(breakpoint===null)return end;
  const hit=starts.find(i=>i>index&&i<=end&&trace.frames[i].pc===breakpoint);
  return hit??end;
}
function auto(){
  if(!trace)return;if(timer){pause();return;}
  timer=setInterval(()=>{
    const next=index+1,f=trace.frames[next];
    if(!f){pause();return;}
    if(next===trace.frames.length-1||(f.stage==="fetch"&&f.pc===breakpoint))pause();
    go(next);
  },Number($("speed").value));
  $("play").textContent="Ⅱ 暂停";pressed($("play"),true);
}
async function quiz(){
  quizStage=Math.floor(Math.random()*6);
  const ids=[["op-halt","op-irmovq"],["op-pushq","op-subq"],["overflow","op-je"],["op-ret","op-rmmovq"],["pop-rsp","op-mrmovq"],["op-ret","op-jmp"]];
  const pool=ids[quizStage];hiddenAnswer=true;showCode=true;
  await load({id:pool[Math.floor(Math.random()*pool.length)]});
}
buttons("[data-mode]").forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
buttons("[data-state]").forEach(b=>b.onclick=()=>{pane=b.dataset.state;render();});
$("program").onchange=()=>$("program").value==="uploaded"&&uploaded ? load({yo:uploaded.yo},uploaded.name) : load({id:$("program").value});
$("family").onchange=()=>{populate();load({id:$("program").value});};
$("upload").onchange=async e=>{
  const file=e.target.files[0];e.target.value="";if(!file)return;
  if(file.size>128*1024){msg("文件超过 128 KiB，请选择较小的教学程序。");return;}
  const version=serial,yo=await file.text();if(version!==serial)return;
  const old=$("program").querySelector('[value="uploaded"]');old?.remove();
  const o=node("option",file.name);o.value="uploaded";$("program").append(o);$("program").value=o.value;
  uploaded={yo,name:file.name};await load({yo},file.name);
};
$("draw").onclick=quiz;$("reveal").onclick=()=>{hiddenAnswer=false;render();};
$("next").onclick=()=>move(index+1);$("prev").onclick=()=>move(index-1);
$("nextI").onclick=()=>move(starts.find(i=>i>index)??trace.frames.length-1);
$("prevI").onclick=()=>{const n=current()?.instruction??1;move(n>1?starts[n-2]:-1);};
$("reset").onclick=()=>move(-1);$("play").onclick=auto;
$("run").onclick=()=>move(nextBreakpoint(trace.frames.length-1));
$("speed").onchange=()=>{if(timer){pause();auto();}};
$("seek").oninput=e=>move(Number(e.target.value));
$("base").onclick=()=>{hex=!hex;render();};
$("graphTab").onclick=()=>{showCode=false;render();};$("codeTab").onclick=()=>{showCode=true;render();};
$("breakForm").onsubmit=e=>{
  e.preventDefault();const value=$("bp").value.trim().replace(/^0x/i,"");
  if(value&&!/^[0-9a-f]{1,16}$/i.test(value)){$("bpInfo").textContent="请输入十六进制地址。";return;}
  breakpoint=value?BigInt("0x"+value).toString():null;
  $("bpInfo").textContent=value?"取指后暂停于 "+number(breakpoint,true):"已清除";pause();
};
async function presentation(){
  const on=!document.body.classList.contains("present");document.body.classList.toggle("present",on);
  pressed($("present"),on);$("present").textContent=on?"退出投屏":"⛶　投屏";
  try{if(on&&!document.fullscreenElement)await document.documentElement.requestFullscreen();else if(!on&&document.fullscreenElement)await document.exitFullscreen();}catch{/* Keep the presentation layout in windowed browsers. */}
}
$("present").onclick=presentation;
document.addEventListener("fullscreenchange",()=>{if(!document.fullscreenElement){document.body.classList.remove("present");pressed($("present"),false);$("present").textContent="⛶　投屏";}});
document.addEventListener("keydown",e=>{
  if(e.altKey||e.metaKey||e.ctrlKey||e.target.matches("input,select,textarea,button")||!trace||(mode==="quiz"&&hiddenAnswer))return;
  if(e.key==="ArrowRight"||e.key==="ArrowLeft"){e.preventDefault();move(index+(e.key==="ArrowRight"?1:-1));}
  if(e.code==="Space"){e.preventDefault();auto();}
});
try{
  const response=await fetch("/api/catalog");
  if(!response.ok)throw Error("读取案例目录失败");
  const data=await response.json();programs=data.programs;source=data.source;await setMode("program");
}catch(e){msg(e.message+"。请确认本地 Python 服务正在运行，再刷新页面。");}

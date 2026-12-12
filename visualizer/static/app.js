import {stages,names,statusName,regs,mnemonic,lesson,number,note} from "./lesson.js";
import {ExecutionTimeline} from "./timeline.js";
const $=id=>document.getElementById(id);
function node(tag,text,cls){
  const e=document.createElement(tag);e.textContent=text??"";if(cls)e.className=cls;return e;
}
function pressed(e,on){e.setAttribute("aria-pressed",String(on));}
const buttons=(selector)=>[...document.querySelectorAll(selector)];
let programs=[],source={},trace=null,index=-1,mode="program",pane="reg",hex=true,showCode=false;
let timer=null,serial=0,breakpoint=null,uploaded=null,activeCapture=null;
let starts=[],byPC=new Map(),mountedRows=[],lastListingPC=null;
const labels={program:"程序运行",instruction:"指令演示",demo:"实验案例"};
const current=()=>trace?.frames[index];
const fmt=x=>number(x,hex);
function msg(text=""){$("notice").textContent=text;$("notice").hidden=!text;}
function playbackLabel(playing){
  $("play").querySelector("use").setAttribute("href", "./icons.svg#"+(playing ? "pause" : "play"));
  $("play").querySelector("span").textContent=playing ? "暂停" : "播放";
  pressed($("play"),playing);
}
function pause(){clearInterval(timer);timer=null;playbackLabel(false);}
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
  $("familyLabel").hidden=mode!=="instruction";
  $("uploadLabel").hidden=mode!=="program";
  buttons("[data-mode]").forEach(b=>pressed(b,b.dataset.mode===mode));
}
async function setMode(value){
  mode=value;populate();
  showCode=false;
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
  for(const pc of byPC.keys()){
    const address=BigInt(pc);
    for(const r of mountedRows)if(r.first===undefined && r.start<=address && address<r.end)r.first=byPC.get(pc);
  }
}
async function cancelCapture(id) {
  if (!id) return;
  await fetch("./api/cancel", {method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({capture:id})});
}
async function load(request,uploadName=""){
  const token=++serial;pause();trace=null;index=-1;timeline.reset();msg("正在调用 Python 模拟器…");renderEnabled();
  try{
    const previous=activeCapture;
    if(previous)await cancelCapture(previous);
    if(token!==serial)return;
    activeCapture=Date.now().toString(36)+"-"+token;
    renderEnabled();
    const r=await fetch("./api/trace",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...request,capture:activeCapture})});
    const data=await r.json();if(token!==serial)return;
    if(!r.ok)throw Error(data.error||"程序载入失败");
    trace=data;breakpoint=null;$("bp").value="";$("bpInfo").textContent="";
    starts=[];byPC=new Map();
    trace.frames.forEach((f,i)=>{if(f.stage==="fetch"){starts.push(i);if(!byPC.has(f.pc))byPC.set(f.pc,i);}});
    const p=programs.find(p=>p.id===request.id);
    $("title").textContent=uploadName||p?.label||"个人程序";
    $("programNote").textContent=p?.description||"";
    $("subtitle").textContent=labels[mode]+"　/　Y86Simulator · "+starts.length+" 条动态指令";
    $("seek").max=trace.frames.length-1;
    index=trace.frames.length?(mode==="program"?0:byPC.get(p?.focus)??0):-1;
    timeline.reset(trace.frames,starts);
    initRegisters();
    mountListing();
    const status=trace.frames.at(-1)?.state.STAT;
    const notices={cancelled:"已停止采集，可回放已完成的阶段。",timeout:"采集超时，已保留完成的阶段。",
      limit:"已达 "+trace.limit+" 条指令上限，已保留完成的阶段。"};
    msg(notices[trace.stop] || (status===3?"程序因地址越界结束（ADR）。":status===4?"程序因非法指令结束（INS）。":""));
    render();
  }catch(e){if(token===serial){trace=null;msg(e.message);$("title").textContent="程序未载入";$("subtitle").textContent="";
    for(const id of ["listing","source","signals","locals","otherState","pcValue","pcWas","statTag","flags","addresses","bpInfo","codeHeader","lineNote","presentContext"])$(id).replaceChildren();
    initRegisters();$("emptyTimeline").hidden=false;$("localsPanel").hidden=true;
    $("programNote").textContent="";$("stageTitle").textContent="等待载入";$("explain").textContent="请选择教学程序，或检查 .yo 后重新打开。";
    $("kind").textContent="";$("position").textContent="";$("frameNumber").textContent="";renderEnabled();}}
  finally { if(token===serial){activeCapture=null;renderEnabled();} }

}
function renderEnabled(){
  const end=!trace?.frames.length||index===trace.frames.length-1;
  for(const id of ["next","nextI","run","play"])$(id).disabled=end;
  for(const id of ["prev","prevI"])$(id).disabled=!trace||index<0;
  $("reset").disabled=!trace||(index<0 && timeline.frontier<0);
  $("seek").disabled=!trace;
  $("cancelTrace").disabled=!activeCapture;
}
function inView(container,el){
  const r=el.getBoundingClientRect(),box=container.getBoundingClientRect();
  if(r.top<box.top||r.bottom>box.bottom)container.scrollTop+=r.top-box.top-container.clientHeight*.32;
}
let lastListingIndex=null;
function displayListing(pc,force=false){
  const order=current()?.instruction??0;
  if(!force && lastListingIndex===order && lastListingPC===pc)return;
  const at=BigInt(pc);
  for(const row of mountedRows){
    const active=row.start<=at && at<row.end;
    const seen=row.first!==undefined && row.first<=index;
    row.el.classList.toggle("active",active);row.addr.classList.toggle("seen",seen);
    row.addr.title=seen?"已取指":"未取指";row.el.setAttribute("aria-current",active?"location":"false");
    if(active && lastListingPC!==pc)inView($("listing"),row.el);
  }
  if($("history").open)$("addresses").textContent=starts.slice(0,order).map(i=>number(trace.frames[i].pc,true)).join(" → ")||"尚未取指";
  lastListingIndex=order;lastListingPC=pc;
}
function stateLine(container,key,value,changed=false,access=""){
  const row=node("div","","valrow"+(changed?" changed":""));
  const label=node("span",key);
  if(access)label.append(node("small",access,"accessMark"));
  row.append(label,node("span",(changed?"▸ ":"")+value,"value"));container.append(row);
}
function stackWord(mem,address){
  let word=0n;
  for(let i=0n;i<8n;i++){
    const a=address+i,base=a-a%8n;
    word|=((BigInt(mem[base]??0)>>((a%8n)*8n))&255n)<<(8n*i);
  }
  return BigInt.asIntN(64,word);
}
$("history").ontoggle=()=>{if(trace&&$("history").open)displayListing(current()?.pc??trace.initial.PC,true);};
const timeline=new ExecutionTimeline($("historyPort"),$("columnTrack"),i=>move(i),pause);
const regRows=new Map();
function setText(el,value){
  if(el.textContent!==value)el.textContent=value;
}
function initRegisters(){
  for(const {row} of regRows.values())row.remove();
  regRows.clear();
  $("emptyRegs").hidden=false;
  // At most 15 stable rows. Prefix membership is determined by the first observed access.
  for(const [i,f] of (trace?.frames||[]).entries()){
    const seen=f.writes.map(w=>w.reg);
    if(f.stage==="decode")for(const k of ["srcA","srcB"]){
      const id=f.locals[k];if(id!=="15")seen.push(regs[id]);
    }
    for(const name of seen){
      if(!name || regRows.has(name))continue;
      const row=node("div","","valrow registerRow"),label=node("span","%"+name);
      const mark=node("small","","accessMark"),value=node("span","","value");
      label.append(mark);row.append(label,value);row.hidden=true;row.dataset.reg=name;
      regRows.set(name,{row,mark,value,first:i});
    }
  }
}
function renderRegisters(s,prev,f){
  let count=0;
  const reads=f?.stage==="decode"?[regs[f.locals.srcA],regs[f.locals.srcB]]:[];
  const writes=new Set((f?.writes||[]).map(w=>w.reg));
  for(const [name,r] of regRows){
    const visible=index>=r.first;
    if(!visible){r.row.hidden=true;continue;}
    count++;
    if(!r.row.isConnected)$("registers").append(r.row);
    r.row.hidden=false;
    setText(r.mark,writes.has(name)?"写":reads.includes(name)?"读":"");
    setText(r.value,fmt(s.REG[name]));
    r.row.classList.toggle("changed",prev.REG[name]!==s.REG[name]);
  }
  $("emptyRegs").hidden=count>0;
}
function renderState(s,prev,f){
  const changed=prev.PC!==s.PC;
  setText($("pcValue"),fmt(s.PC));$("pcValue").classList.toggle("changed",changed);
  $("pcWas").hidden=!changed;if(changed)setText($("pcWas"),"由 "+fmt(prev.PC)+" 更新");
  setText($("statTag"),statusName[s.STAT]);
  $("statTag").className="tag"+(s.STAT>2?" fault":s.STAT===2?" halt":"");
  for(const [k,v] of Object.entries(s.CC)){
    let chip=$("flags").querySelector("[data-flag="+k+"]");
    if(!chip){
      chip=node("span","","chip");chip.dataset.flag=k;
      chip.append(node("span",k),node("b",""));$("flags").append(chip);
    }
    chip.classList.toggle("changed",prev.CC[k]!==v);
    setText(chip.lastChild,prev.CC[k]!==v?prev.CC[k]+"→"+v:String(v));
  }
  const data=$("otherState");data.hidden=pane==="reg";$("registers").hidden=pane!=="reg";
  $("base").textContent=hex?"HEX":"DEC";
  buttons("[data-state]").forEach(b=>pressed(b,b.dataset.state===pane));
  const mem=trace.memory[s.mem],old=trace.memory[prev.mem];
  if(pane==="reg"){renderRegisters(s,prev,f);return;}
  data.replaceChildren();
  if(pane==="fields"){
    for(const [k,v] of Object.entries(s.fields))stateLine(data,k,fmt(v),prev.fields[k]!==v);
  }else if(pane==="memory"){
    data.append(node("div","对齐八字节字 · 含程序区","detail"));
    if(f?.stage==="memory_stage") for(const a of f.access)data.append(node("div",(a.ok?"":"越界 · ")+(a.kind==="write"?"写 ":"读 ")+fmt(a.address)+" · "+fmt(a.value),"detail"));
    const accessed=new Map();
    for(const a of f?.stage==="memory_stage"?f.access:[]){
      if(!a.ok)continue;
      const begin=BigInt(a.address),end=begin+BigInt(a.size);
      for(let word=begin-begin%8n;word<end;word+=8n){
        accessed.set(String(word),a.kind==="read"?"读":"写");
      }
    }
    const keys=[...new Set([...Object.keys(mem),...Object.keys(old),...accessed.keys()])].sort((a,b)=>Number(a)-Number(b));
    for(const k of keys)stateLine(data,fmt(k),fmt(mem[k]||"0"),mem[k]!==old[k],accessed.get(k));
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
  const pc=f?.pc??trace.initial.PC,ins=f?.instruction||1;
  const teaching=f?lesson(f,hex):null;
  const stage=f?stages.indexOf(f.stage):-1;
  $("presentContext").textContent=$("title").textContent+"　·　"+(f?"指令 "+ins+" / "+starts.length+"　@ "+number(f.pc,true):"初始状态");
  renderEnabled();displayListing(pc);renderState(s,prev,f);
  $("graph").hidden=showCode;$("codeView").hidden=!showCode;
  $("centerTitle").textContent=showCode?"Python 执行路径":"指令执行时间轴";
  pressed($("codeTab"),showCode);pressed($("graphTab"),!showCode);
  timeline.show(index,hex);
  $("emptyTimeline").hidden=timeline.frontier>=0;
  if(showCode)renderSource(f);
  $("stageTitle").replaceChildren(...(f?[node("b",mnemonic(f)),node("small","　/　"+names[stage])]:["装载完成"]));
  $("kind").textContent=teaching?.kind||"初始快照";
  $("explain").textContent=teaching?.text||"PC 指向程序起点。点击「下一阶段」查看第一次取指。";
  const sig=$("signals");sig.replaceChildren();
  const locals=$("locals");locals.replaceChildren();
  function chip(key,value){
    const item=node("span","","chip");item.append(node("span",key),node("b",value));return item;
  }
  if(f){
    const facts=new Map(teaching.facts);
    for(const [k,v] of facts)sig.append(chip(k,v));
    for(const [k,v] of Object.entries(f.locals)){
      if(!facts.has(k))locals.append(chip(k,number(v,hex,true)));
    }
  }
  $("localsPanel").hidden=!locals.childElementCount;
  $("position").textContent="指令 "+(index<0?0:ins)+" / "+starts.length;
  $("seek").value=index;$("frameNumber").textContent=(index+1)+" / "+trace.frames.length;
}
// Backtracking preserves the replay frontier; reset starts a fresh classroom history.
function go(to){
  index=Math.max(-1,Math.min(trace.frames.length-1,to));
  render();
}
function move(to){if(!trace)return;pause();go(to);}
function nextBreakpoint(end){
  if(breakpoint===null)return end;
  const hit=starts.find(i=>i>index&&i<=end&&trace.frames[i].pc===breakpoint);
  return hit??end;
}
function auto(){
  if(!trace)return;if(timer){pause();return;}
  timer=setInterval(()=>{
    const next=nextBreakpoint(timeline.skippedFrame(index+1)),f=trace.frames[next];
    if(!f){pause();return;}
    if(next===trace.frames.length-1||(f.stage==="fetch"&&f.pc===breakpoint))pause();
    go(next);
  },Number($("speed").value));
  playbackLabel(true);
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
$("next").onclick=()=>{if(trace)move(nextBreakpoint(timeline.skippedFrame(index+1)));};$("prev").onclick=()=>move(index-1);
$("nextI").onclick=()=>{
  const order=current()?.instruction??0;
  move(nextBreakpoint(timeline.skippedFrame(order<starts.length?timeline.remembered(order):trace.frames.length-1)));
};
$("prevI").onclick=()=>{const n=current()?.instruction??1;move(n>1?timeline.remembered(n-2):-1);};
$("loopMode").onchange=()=>{pause();timeline.setSmart($("loopMode").value==="smart");};
$("cancelTrace").onclick=()=>{const capture=activeCapture;cancelCapture(capture).catch(()=>msg("停止请求未送达，请检查本地服务。"));};
$("reset").onclick=()=>{timeline.reset(trace.frames,starts);move(-1);};$("play").onclick=auto;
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
  pressed($("present"),on);$("present").querySelector("span").textContent=on?"退出投屏":"投屏";
  try{if(on&&!document.fullscreenElement)await document.documentElement.requestFullscreen();else if(!on&&document.fullscreenElement)await document.exitFullscreen();}catch{/* Keep the presentation layout in windowed browsers. */}
}
$("present").onclick=presentation;
document.addEventListener("fullscreenchange",()=>{if(!document.fullscreenElement){document.body.classList.remove("present");pressed($("present"),false);$("present").querySelector("span").textContent="投屏";}});
document.addEventListener("keydown",e=>{
  if(e.altKey||e.metaKey||e.ctrlKey||e.target.matches("input,select,textarea,button")||!trace)return;
  if(e.key==="ArrowRight"||e.key==="ArrowLeft"){e.preventDefault();$(e.key==="ArrowRight"?"next":"prev").click();}
  if(e.code==="Space"){e.preventDefault();auto();}
});
try{
  const response=await fetch("./api/catalog");
  if(!response.ok)throw Error("读取案例目录失败");
  const data=await response.json();programs=data.programs;source=data.source;await setMode("program");
}catch(e){msg(e.message+"。请确认本地 Python 服务正在运行，再刷新页面。");}

// The reserved page padding follows transport wrapping on window resize.
new ResizeObserver(([entry])=>{
  document.body.style.setProperty("--transport-space", Math.ceil(entry.target.getBoundingClientRect().height+24)+"px");
}).observe(document.querySelector(".transport"));

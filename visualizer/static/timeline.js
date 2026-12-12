import {findLoops} from "./loops.js";
import {lesson, mnemonic, names, number, regs, statusName} from "./lesson.js";

function element(tag, cls, text) {
  const item = document.createElement(tag);
  item.className = cls;
  if (text !== undefined) item.textContent = text;
  return item;
}

// Short labels interpret the observed path; operands, results and targets all come from the trace.
function summary(frame, hex) {
  const {stage, state, locals, writes, access} = frame;
  const v = state.fields;
  const fmt = x => number(x, hex);
  const math = x => number(x, hex, true);
  const report = lesson(frame, hex);
  if (report.idle) {
    const reason = {decode:"无需读取源寄存器", execute:"默认结果无后续用途",
      memory_stage:"无数据内存访问", write_back:v.icode === "2" && !v.Cnd ? "条件不成立，无寄存器写入" : "无寄存器写入"};
    return {idle:true, lines:[reason[stage]], detail:report.text};
  }
  let lines;
  switch (stage) {
    case "fetch":
      lines = frame.lines.includes(120) ? ["icode="+fmt(v.icode)+"   ifun="+fmt(v.ifun)] : [];
      if (state.STAT !== 1) lines.push("STAT → "+statusName[state.STAT]);
      else lines.push("valP="+fmt(v.valP));
      break;
    case "decode":
      lines = ["A","B"].filter(k=>locals["src"+k]!=="15")
        .map(k=>"val"+k+"="+fmt(v["val"+k])+"  ·  %"+regs[locals["src"+k]]);
      break;
    case "execute":
      lines = [];
      if (frame.lines.includes(254)) {
        const op=["+","−","&","⊕"][v.ifun];
        lines.push(math(locals.b)+" "+op+" "+math(locals.a), "valE="+fmt(v.valE));
      } else if (frame.lines.includes(271) && v.icode !== "7") {
        if (!frame.condition) lines.push(math(locals.aluB)+" + "+math(locals.aluA));
        lines.push("valE="+fmt(v.valE));
      }
      if (frame.condition) lines.push("Cnd="+fmt(v.Cnd));
      if (state.STAT !== 1) lines.push("STAT → "+statusName[state.STAT]);
      break;
    case "memory_stage": {
      const a = access[0];
      lines = [(a.kind === "read" ? "读 " : "写 ")+"M["+fmt(a.address)+"]",
        a.ok ? (a.kind === "read" ? "valM=" : "← ")+fmt(a.value) : "STAT → ADR"];
      break;
    }
    case "write_back":
      lines = writes.map(w=>"%"+w.reg+" ← "+fmt(w.after)+"  ("+w.from+")");
      break;
    case "update_pc":
      lines = [fmt(frame.pc)+" → "+fmt(state.PC),
        "PC ← "+(frame.lines.includes(368)?"valM":frame.lines.includes(371)?"valP":"valC")];
      break;
  }
  return {idle:false, lines, detail:report.text};
}

function bridge() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns,"svg");
  svg.setAttribute("class","pcBridge"); svg.setAttribute("viewBox","0 0 44 400");
  svg.setAttribute("preserveAspectRatio","none"); svg.setAttribute("aria-hidden","true");
  for (const d of ["M0 398 H14 Q22 398 22 389 V11 Q22 2 30 2 H42","M37 -2 L42 2 L37 6"]) {
    const path = document.createElementNS(ns,"path");
    path.setAttribute("d",d); svg.append(path);
  }
  return svg;
}

// Release the animation class on completion or interruption. A later switch
// back from the source view must not start a second entrance on an old card.
function arrive(el,target) {
  if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;
  function done(e) {
    if(e.target!==target || e.pseudoElement)return;
    el.classList.remove("arrived");
    el.removeEventListener("animationend",done);
    el.removeEventListener("animationcancel",done);
  }
  el.addEventListener("animationend",done);
  el.addEventListener("animationcancel",done);
  el.classList.add("arrived");
}

export class ExecutionTimeline {
  constructor(port, track, onSelect, onPause) {
    Object.assign(this,{port,track,onSelect,onPause});
    this.columns = [];
    this.hex = true;
    this.current = -1;
    this.frontier = -1;
    this.manual = false;
    this.smart = true;
    this.observer = new IntersectionObserver(entries=>{
      for (const entry of entries) {
        const col = this.columns[Number(entry.target.dataset.order)];
        if (entry.isIntersecting && col?.shell === entry.target && !col.cards) this.paint(col);
      }
    },{root:port,rootMargin:"0px 260px"});
    new ResizeObserver(()=>{
      if (port.clientWidth && this.current >= 0) this.center(this.order(this.current),false);
    }).observe(port);
    const startBrowse = () => {
      onPause();
      clearTimeout(this.settleTimer);
      this.manual = true;
    };
    port.addEventListener("wheel",e=>{if (e.deltaX || e.shiftKey) startBrowse();},{passive:true});
    port.addEventListener("pointerdown",startBrowse);
    port.addEventListener("keydown",e=>{
      if (e.target!==port || !["ArrowLeft","ArrowRight"].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation(); onPause();
      const position=this.visiblePosition.get(this.order(this.current)) ?? -1;
      const col=this.visible[position+(e.key==="ArrowRight"?1:-1)];
      if (col) onSelect(this.entryFrame(col));
    });
    port.addEventListener("scroll",()=>{
      clearTimeout(this.settleTimer);
      if (this.manual) this.settleTimer=setTimeout(()=>this.settle(),180);
    },{passive:true});
    // Wait for the last inertial scroll event. Seeking inside a native scrollend
    // handler can be superseded by the browser's own final snap position.
    port.addEventListener("scrollend",()=>{
      if (!this.manual) return;
      clearTimeout(this.settleTimer);
      this.settleTimer=setTimeout(()=>this.settle(),70);
    });
  }
  reset(frames=[],starts=[]) {
    this.observer.disconnect(); clearTimeout(this.settleTimer);
    this.manual=false; this.current=-1; this.frontier=-1;
    this.frames=frames; this.starts=starts; this.columns=[]; this.lastViewed=new Map();
    this.loops = findLoops(frames, starts);
    this.openLoops = new Set();
    this.summaryNodes = new Map();
    this.visible = []; this.visiblePosition = new Map();
    this.foldFrontier = -1;
    this.track.replaceChildren(); this.port.scrollLeft=0;
  }
  order(i) { return i<0 ? -1 : this.frames[i].instruction-1; }
  remembered(order) { return this.lastViewed.get(order) ?? this.starts[order]; }
  stride() {
    return this.visible[0].shell.offsetWidth+parseFloat(getComputedStyle(this.track).columnGap);
  }
  center(order,smooth) {
    if (!this.visiblePosition.has(order) || !this.port.clientWidth || !this.visible.length) return;
    this.manual=false; clearTimeout(this.settleTimer);
    const left=this.visiblePosition.get(order)*this.stride();
    if (Math.abs(this.port.scrollLeft-left)>1) {
      this.port.scrollTo({left,behavior:smooth&&!matchMedia("(prefers-reduced-motion: reduce)").matches?"smooth":"instant"});
    }
  }
  settle() {
    if (!this.manual || !this.visible.length) return;
    clearTimeout(this.settleTimer);
    const position=Math.max(0,Math.min(this.visible.length-1,Math.round(this.port.scrollLeft/this.stride())));
    const col=this.visible[position];
    this.manual=false;
    if (position!==this.visiblePosition.get(this.order(this.current))) this.onSelect(this.entryFrame(col));
    this.center(col.order,true);
  }
  appendColumn(order) {
    const start=this.starts[order];
    const shell=element("article","instructionColumn");
    shell.dataset.order=order;
    shell.id="instruction-"+(order+1);
    const col={shell,order,start,end:(this.starts[order+1]??this.frames.length)-1,cards:null};
    this.columns.push(col);
    this.track.append(shell);
    this.observer.observe(shell);
    return col;
  }
  activeLoops() {
    return this.smart ? this.loops.filter(loop=>!this.openLoops.has(loop.id)) : [];
  }
  skippedFrame(next) {
    return this.activeLoops().find(loop=>next>=loop.startFrame && next<loop.endFrame)?.endFrame ?? next;
  }
  entryFrame(col) {
    return col.loop?.endFrame ?? this.remembered(col.order);
  }
  setSmart(smart) {
    this.smart=smart;
    this.openLoops.clear();
    this.foldFrontier=-1;
    this.show(this.current,this.hex,true);
  }
  summaryNode(loop) {
    let item=this.summaryNodes.get(loop.id);
    if(item)return item;
    const shell=element("article","instructionColumn loopSummary");
    const head=element("header","columnHeading","循环摘要");
    const button=element("button","loopCard");
    button.type="button";
    const heading=element("strong","",loop.rounds.length+" 轮循环");
    const count=element("span","", "已折叠 "+(loop.rounds.length-1)+" 轮 · 第 1 轮保留");
    const pc=element("code","",number(loop.pc,true)+" → "+number(loop.exitPC,true));
    const progress=element("span","","执行进度 "+(loop.last+1)+" / "+this.starts.length+" 条");
    button.append(heading,count,pc,progress,element("span","loopAction","展开全部轮次 →"));
    button.addEventListener("click",()=>{
      for(const nested of this.loops) {
        if(nested.first>=loop.first && nested.last<=loop.last)this.openLoops.add(nested.id);
      }
      this.foldFrontier=-1;
      this.onSelect(loop.endFrame);
    });
    shell.append(head,button);
    this.columns[loop.last].shell.after(shell);
    item={shell,button,loop,order:loop.last};
    this.summaryNodes.set(loop.id,item);
    return item;
  }
  layout() {
    this.visible=[]; this.visiblePosition.clear();
    const covering=new Map();
    for(const loop of this.activeLoops()) {
      if(this.frontier<loop.endFrame || covering.has(loop.hiddenFrom) || covering.has(loop.last))continue;
      for(let order=loop.hiddenFrom;order<=loop.last;order++)covering.set(order,loop);
    }
    const used=new Set();
    for(const col of this.columns) {
      const loop=covering.get(col.order);
      col.shell.hidden=Boolean(loop);
      if(!loop) {
        this.visiblePosition.set(col.order,this.visible.length);
        this.visible.push(col);
      } else {
        this.visiblePosition.set(col.order,this.visible.length);
        if(col.order===loop.last) {
          const item=this.summaryNode(loop);
          item.shell.hidden=false;
          used.add(loop.id);
          this.visible.push(item);
        }
      }
    }
    for(const [id,item] of this.summaryNodes)if(!used.has(id))item.shell.hidden=true;
    this.foldFrontier=this.frontier;
  }
  mount(col) {
    const f=this.frames[col.start];
    const head=element("header","columnHeading");
    head.append(element("span","orderNumber",String(f.instruction).padStart(2,"0")),
      element("strong","",mnemonic(f)),element("code","",number(f.pc,true)));
    const lane=element("div","stageLane");
    col.shell.append(head,lane);
    if (col.order>0) lane.append(bridge());
    col.cards=names.map((name,i)=>{
      const slot=element("div","stageSlot");
      const card=element("button","stageCard");
      card.id="i"+f.instruction+"-s"+i;
      const title=element("span","stageName",name);
      const detail=element("span","stageValue");
      card.append(title,detail); slot.append(card); lane.append(slot);
      card.onclick=()=>this.onSelect(col.start+i);
      return {card,slot,detail,state:"",hex:null};
    });
  }
  paint(col,animateAt=-1) {
    if (!col.cards) this.mount(col);
    col.shell.classList.toggle("viewing",this.order(this.current)===col.order);
    col.cards.forEach((item,i)=>{
      const idx=col.start+i;
      const absent=idx>col.end;
      const pending=absent ? this.frontier<col.end : idx>this.frontier;
      let state=pending?"pending":absent?"absent":"visited";
      if (state==="visited" && (item.hex!==this.hex || !item.info)) {
        item.info=summary(this.frames[idx],this.hex);
        item.detail.replaceChildren(...item.info.lines.map(line=>element("span","",line)));
        item.card.title=item.info.detail+"\n"+item.info.lines.join("\n");
        item.hex=this.hex;
      }
      if (state==="visited") state=item.info.idle?"idle":idx===this.current?"current":"complete";
      if (state!==item.state) {
        item.slot.dataset.state=state;
        item.card.disabled=pending||absent;
        if (state==="absent") item.detail.textContent="未调用 · "+statusName[this.frames[col.end].state.STAT];
        item.state=state;
        if (idx===animateAt && !absent && !pending) arrive(item.slot,item.card);
      }
      const selected=!absent && idx===this.current;
      if(selected)item.card.setAttribute("aria-current","step");
      else item.card.removeAttribute("aria-current");
    });
  }
  show(index,hex,forceLayout=false) {
    const before=this.current, oldFront=this.frontier, oldOrder=this.order(before);
    const order=this.order(index), formatChanged=this.hex!==hex;
    this.current=index; this.hex=hex;
    if(index<0){
      if(forceLayout)this.layout();
      if(formatChanged) for(const col of this.columns){if(col.cards)this.paint(col);}
      else if(this.columns[oldOrder])this.paint(this.columns[oldOrder]);
      this.center(0,false);
      return;
    }
    this.frontier=Math.max(oldFront,index);
    this.lastViewed.set(order,index);
    const oldColumns=this.columns.length;
    while(this.columns.length<=order) this.appendColumn(this.columns.length);
    // An explicit seek within a folded interval restores the requested real stage.
    let revealed=false;
    for(const loop of this.activeLoops()) {
      if(this.frontier>=loop.endFrame && index>=loop.startFrame && index<loop.endFrame) {
        this.openLoops.add(loop.id);
        revealed=true;
      }
    }
    const changedLayout=forceLayout || revealed || this.foldFrontier<0 ||
      oldColumns!==this.columns.length ||
      this.activeLoops().some(loop=>loop.endFrame>this.foldFrontier && loop.endFrame<=this.frontier);
    if(changedLayout)this.layout();
    for(const item of this.summaryNodes.values()) {
      const active=!item.shell.hidden && item.loop.endFrame===index;
      if(active)item.button.setAttribute("aria-current","step");
      else item.button.removeAttribute("aria-current");
    }
    // Sequential steps touch only the old/new column. Large seeks allocate light shells;
    // offscreen history is populated once, on demand, and never unmounted during replay.
    const affected=new Set([this.columns[oldOrder],this.columns[order]]);
    if (formatChanged || index>oldFront+1) {
      for(const col of this.columns) {
        if(col.cards && (formatChanged || col.end>=oldFront && col.start<=index)) affected.add(col);
      }
    }
    for(const col of affected) if(col) this.paint(col,index===oldFront+1?index:-1);
    if(order!==oldOrder || changedLayout) {
      if(order>0 && index===oldFront+1 && index===this.starts[order]){
        const link=this.columns[order].shell.querySelector(".pcBridge");
        if(link)arrive(link,link);
      }
      const distance=Math.abs((this.visiblePosition.get(order)??0)-(this.visiblePosition.get(oldOrder)??-1));
      this.center(order,!revealed && !forceLayout && distance===1);
    }
  }
}

// A fixed schematic. Ports are shared between stages, including PC feedback and the register file.
import {number,regs} from "./lesson.js";
const ns="http://www.w3.org/2000/svg";
function el(tag,attrs={},value=""){
  const e=document.createElementNS(ns,tag);
  for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
  if(value)e.textContent=value;
  return e;
}
const blocks={
  pc:[35,32,110,58,"PC","程序计数器"],
  im:[248,32,156,58,"指令内存","Instruction Memory"],
  fields:[518,24,170,74,"指令字段","icode / ifun","rA / rB / valC / valP"],
  reg:[752,112,146,64,"寄存器文件","Register File"],
  operands:[752,218,146,54,"操作数","valA / valB"],
  mux:[518,157,160,58,"ALU 输入选择","aluA / aluB"],
  alu:[285,157,138,58,"ALU","valE"],
  cc:[44,157,150,58,"条件码与判断","CC / Cnd"],
  mem:[518,327,160,66,"数据内存","Data Memory","valM"],
  wb:[751,327,147,66,"写回选择","dstE / dstM"],
  next:[44,327,150,66,"PC 选择器","PC Update"]
};
// Every route ends at a hardware port. The three numbers place its live signal labels.
const paths={
  fetch:["pc","im","M145 61H245",197,56,95],
  parse:["im","fields","M404 61H515",461,55,105],
  src:["fields","reg","M688 54H825V109",786,49,177],
  values:["reg","operands","M826 176V215",758,189,200],
  immediate:["fields","mux","M600 98V154",553,122,150],
  operand:["operands","mux","M752 241H704V185H681",714,213,134],
  calc:["mux","alu","M518 186H426",471,179,94],
  flags:["alu","cc","M285 185H197",239,177,91],
  check:["fields","cc","M550 98V131H119V154",350,126,170],
  cond:["cc","next","M115 215V324",150,270,173],
  gate:["cc","wb","M159 215V301H772V324",440,295,173],
  target:["fields","next","M532 98V118H23V346H41",281,111,200],
  feedback:["next","pc","M74 327V263H8V62H32",54,253,90],
  addr:["alu","mem","M350 215V276H543V324",448,269,177],
  saved:["fields","mem","M659 98V133H705V289H597V324",653,282,155],
  data:["operands","mem","M795 272V310H649V324",719,305,150],
  wbE:["alu","wb","M395 215V254H730V279H847V324",545,247,212],
  wbM:["mem","wb","M678 359H748",713,351,88],
  return:["mem","next","M518 362H197",353,355,205],
  store:["wb","reg","M898 358H932V143H901",875,295,122]
};
function routeValues(f,hex){
  const active={},seen=n=>f.lines.includes(n),v=f.state.fields,l=f.locals;
  const val=x=>number(x,hex),field=k=>k+"="+val(v[k]),reg=x=>"%"+regs[x];
  switch(f.stage){
    case "fetch":
      if(f.access.length)active.fetch=["PC="+val(f.pc)];
      if(seen(120))active.parse=[field("icode"),field("ifun")];break;
    case "decode":{
      const used=["A","B"].filter(side=>l["src"+side]!=="15");
      if(used.length){active.src=used.map(x=>"src"+x+"="+reg(l["src"+x]));active.values=used.map(x=>field("val"+x));}break;
    }
    case "execute":{
      if(seen(225))active.immediate=[field("valC")];
      const operands=[];
      if(seen(223))operands.push(field("valA"));if(seen(235))operands.push(field("valB"));
      if(operands.length)active.operand=operands;
      if([223,225,227,229].some(seen))active.calc=["aluA="+number(l.aluA,hex,true),"aluB="+number(l.aluB,hex,true)];
      if(f.condition)active.check=[field("ifun")];
      if(seen(258))active.flags=["ZF/SF/OF",["ZF","SF","OF"].map(k=>f.state.CC[k]).join(" / ")];
      break;
    }
    case "memory_stage":
      if(seen(295)||seen(299)||seen(303))active.addr=[field("valE")];
      if(seen(299))active.saved=[field("valP")];
      if(seen(295)||seen(307))active.data=[field("valA")];break;
    case "write_back":
      for(const w of f.writes)active[w.from==="valE"?"wbE":"wbM"]=[field(w.from)];
      if(seen(331))active.gate=[field("Cnd")];
      if(f.writes.length)active.store=f.writes.map(w=>(w.from==="valE"?"dstE":"dstM")+"=%"+w.reg);
      break;
    case "update_pc":
      if(v.icode==="7")active.cond=[field("Cnd")];
      if(seen(368))active.return=[field("valM")];else active.target=[field(seen(371)?"valP":"valC")];
      active.feedback=["PC="+val(f.state.PC)];break;
  }
  return active;
}
function label(x,y,value,cls,max){
  const t=el("text",{x,y,class:cls,"text-anchor":"middle"},value);
  if(value.length*8.1>max){t.setAttribute("textLength",max);t.setAttribute("lengthAdjust","spacingAndGlyphs");}
  return t;
}
export function draw(svg,f,hex=true){
  svg.setAttribute("viewBox","0 0 945 425");svg.replaceChildren();
  const active=f?routeValues(f,hex):{},hot=new Set(),defs=el("defs");
  for(const [name,color] of [["off","var(--wire)"],["on","var(--accent)"]]){
    const m=el("marker",{id:name,viewBox:"0 0 8 8",refX:7,refY:4,markerWidth:6,markerHeight:6,orient:"auto"});
    m.append(el("path",{d:"M0 1 L7 4 L0 7",fill:"none",stroke:color,"stroke-width":1.5}));defs.append(m);
  }
  svg.append(defs);
  const sorted=Object.entries(paths).sort(([a],[b])=>Boolean(active[a])-Boolean(active[b]));
  let sequence=0;
  for(const [key,[from,to,d]] of sorted){
    const lit=Boolean(active[key]);
    svg.append(el("path",{d,class:"wire"+(lit?" hot":""),"marker-end":"url(#"+(lit?"on":"off")+")"}));
    if(lit){
      hot.add(from);hot.add(to);
      const pulse=el("path",{d,class:"signal-arrival",pathLength:1});
      pulse.style.animationDelay=(sequence++ * 65)+"ms";
      svg.append(pulse,el("path",{d,class:"flow"}));
    }
  }
  if(f?.condition)hot.add("cc");
  if(f?.stage==="fetch"&&!f.access.length)hot.add("pc");
  const info={};
  if(f?.stage==="execute" && (f.lines.includes(254) || (active.calc && f.lines.includes(271))))info.alu="valE="+number(f.state.fields.valE,hex);
  if(f?.condition)info.cc="Cnd="+String(f.condition.value);
  if(f?.stage==="memory_stage"&&f.access.length){
    const a=f.access[0];info.mem=a.ok?(a.kind==="read"?"valM=":"写入 ")+number(a.value,hex):"ADR";
  }
  for(const [key,[x,y,w,h,title,sub,extra]] of Object.entries(blocks)){
    const g=el("g");g.append(el("title",{},[title,info[key]||sub,extra].filter(Boolean).join(" · ")));
    const shape=key==="alu"?el("path",{d:`M${x} ${y}h${w}l-13 ${h/2} 13 ${h/2}H${x}l-14 -${h/2}Z`}):
      el("rect",{x,y,width:w,height:h,rx:key==="pc"?18:8});
    shape.setAttribute("class","block"+(hot.has(key)?" hot":""));
    g.append(shape,label(x+w/2,y+24,title,"svgname",w-10),label(x+w/2,y+44,info[key]||sub,"svghint",w-10));
    if(extra&&!info[key])g.append(label(x+w/2,y+61,extra,"svghint",w-10));
    svg.append(g);
  }
  for(const [key,items] of Object.entries(active)){
    const [,,,x,y,max]=paths[key];
    items.forEach((v,i)=>{
      const t=label(x,y+i*16,v,"wirelabel",max);t.append(el("title",{},v));svg.append(t);
    });
  }
}

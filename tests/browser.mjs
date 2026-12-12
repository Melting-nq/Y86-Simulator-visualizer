// Browser acceptance using Chromium's debugging pipe. No npm dependencies.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {once} from "node:events";
import {setTimeout as delay} from "node:timers/promises";

const executable=process.argv[2];
if(!executable)throw Error("Pass the path to a Chromium-family browser.");
const url=process.argv[3];
if(!url)throw Error("Pass the local test service URL.");
const profile=await mkdtemp(join(tmpdir(),"y86-browser-"));
const proc=spawn(executable,["--headless","--disable-gpu","--no-first-run","--disable-background-networking",
  "--disable-component-update","--remote-debugging-pipe","--user-data-dir="+profile,"about:blank"],
  {stdio:["ignore","ignore","ignore","pipe","pipe"]});
const exited=once(proc,"exit");
const pending=new Map(),errors=[];
let queue="",id=0,session;
proc.stdio[4].setEncoding("utf8");
proc.stdio[4].on("data",chunk=>{
  queue+=chunk;let split;
  while((split=queue.indexOf("\0"))>=0){
    const msg=JSON.parse(queue.slice(0,split));queue=queue.slice(split+1);
    if(msg.method==="Runtime.exceptionThrown")errors.push(msg.params.exceptionDetails.exception?.description||msg.params.exceptionDetails.text);
    const cb=pending.get(msg.id);
    if(cb){pending.delete(msg.id);msg.error?cb.reject(Error(msg.error.message)):cb.resolve(msg.result);}
  }
});
function cmd(method,params={},sessionId=session){
  const n=++id;
  return new Promise((resolve,reject)=>{
    pending.set(n,{resolve,reject});proc.stdio[3].write(JSON.stringify({id:n,method,params,sessionId})+"\0");
  });
}
async function ev(expression){
  const r=await cmd("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
  return r.result.value;
}
const sel=id=>"document.getElementById("+JSON.stringify(id)+")";
const click=id=>ev(sel(id)+".click()");
const text=id=>ev(sel(id)+".innerText");
const change=(id,value)=>ev(sel(id)+".value="+JSON.stringify(value)+";"+sel(id)+".dispatchEvent(new Event('change'))");
async function wait(expr){
  for(let i=0;i<150;i++){if(await ev(expr))return;await delay(40);}
  throw Error("Timed out: "+expr+" / "+await text("notice")+" / "+errors.join(","));
}
async function ready(){await wait("!document.getElementById('seek').disabled && document.getElementById('notice').hidden");}
async function mode(name){
  await ev("document.querySelector('[data-mode="+name+"]').click()");
  await ready();
}
async function dimensions(w,h){await cmd("Emulation.setDeviceMetricsOverride",{width:w,height:h,deviceScaleFactor:1,mobile:false});}
const watchdog=setTimeout(()=>{proc.kill();console.error("Browser test timed out");process.exit(1);},100000);
try{
  const {targetId}=await cmd("Target.createTarget",{url:"about:blank"});
  session=(await cmd("Target.attachToTarget",{targetId,flatten:true})).sessionId;
  await cmd("Runtime.enable");await dimensions(1440,900);
  await cmd("Page.navigate",{url});await ready();
  await wait("document.querySelector('#i1-s0[aria-current=step]')");
  await click("run");assert.equal(await text("statTag"),"HLT");
  assert.equal(await text("pcValue"),"0x16");
  const fingerprint=()=>ev("JSON.stringify([pcValue.textContent, statTag.textContent, flags.textContent, stateData.textContent, seek.value, frameNumber.textContent])");
  const cursor=()=>ev("Number(seek.value)");
  {
    await change("program","official-asum");await ready();
    await click("run");
    const final=await fingerprint();
    const finalIndex=await cursor();
    const summaries=()=>ev("Array.from(document.querySelectorAll('.loopSummary:not([hidden])'), x=>x.innerText)");
    assert.match((await summaries())[0], /4 轮循环/);
    assert.match((await summaries())[0], /已折叠 3 轮/);
    await wait("document.querySelector('.loopSummary:not([hidden]) .loopCard')");
    assert.equal(await ev("document.querySelectorAll('.instructionColumn[id]').length"),34);
    await ev("document.querySelector('.loopSummary .loopCard').click()");
    assert.equal((await summaries()).length,0);
    assert.match(await text("pcValue"),/0x90/);
    assert.equal(await cursor(),185);
    await change("loopMode","full");
    await click("run");assert.equal(await fingerprint(),final);
    assert.equal(await cursor(),finalIndex);
    const nodeBefore=await ev("window.keepNode=document.getElementById('instruction-12'); Boolean(window.keepNode)");
    assert.equal(nodeBefore,true);
    await change("loopMode","smart");
    assert.ok(await ev("window.keepNode===document.getElementById('instruction-12')"));
    assert.equal((await summaries()).length,1);
    const history = await ev("Array.from(document.querySelectorAll('.instructionColumn[id]')).map(x=>x.id)");
    assert.equal(history[11],"instruction-12");

    await click("reset");
    await ev("seek.value=95;seek.dispatchEvent(new Event('input'))");
    await change("speed","175");await click("play");
    await wait("document.querySelector('.loopCard[aria-current=step]')");
    await click("play");
    assert.equal(await text("pcValue"),"0x90");
    await click("run");assert.equal(await fingerprint(),final);
    assert.equal(await cursor(),finalIndex);
    console.log("asum: first round, 3 folded, real exit PC on summary, auto-skip and equal final display verified");
  }

  await change("program","official-asumr");await ready();await click("run");
  assert.equal(await ev("document.querySelectorAll('.loopSummary:not([hidden])').length"),0);
  assert.equal(await ev("document.querySelectorAll('.instructionColumn[id]').length"),63);

  await cmd("DOM.enable");
  const {root}=await cmd("DOM.getDocument");
  const {nodeId}=await cmd("DOM.querySelector",{nodeId:root.nodeId,selector:"#upload"});
  const nested=join(profile,"中文-双层循环.yo");
  await writeFile(nested,"0: 30f10200000000000000\nA: 30f00100000000000000\n14: 30f20200000000000000\n1e: 6102\n20: 741e00000000000000\n29: 6101\n2b: 741400000000000000\n34: 00\n".replaceAll("\\n","\n"));
  await cmd("DOM.setFileInputFiles",{nodeId,files:[nested]});await ready();
  await wait("document.getElementById('title').textContent.includes('双层循环')");
  await click("run");
  const nestedEnd=await fingerprint();
  assert.equal(await text("statTag"),"HLT");
  assert.equal(await ev("document.querySelectorAll('.loopSummary:not([hidden])').length"),2);
  await change("loopMode","full");assert.equal(await fingerprint(),nestedEnd);

  for(const [w,h,present] of [[1440,900,false],[1024,650,false],[850,720,false],[1280,720,true],[390,844,false]]){
    await dimensions(w,h);
    await ev("document.body.classList.toggle('present',"+present+")");
    await delay(75);
    const box=()=>ev("JSON.stringify(document.getElementById('next').getBoundingClientRect().toJSON())");
    const initial=await box();
    for(let i=0;i<64;i++){
      await ev("seek.value="+i+";seek.dispatchEvent(new Event('input'))");
      assert.equal(await box(),initial);
    }
  }
  await dimensions(1440,900);
  await change("program","official-asum");await ready();await click("run");
  await delay(500);
  await ev("window.scrollTo(0,0);document.querySelector('#historyPort').scrollIntoView({block:'center'})");
  const first=await ev("document.querySelector('#historyPort').scrollLeft");
  const pt=await ev("(()=>{const r=document.querySelector('#historyPort').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+120}})()");
  assert.ok(pt.x>0&&pt.y>0&&pt.y<900,JSON.stringify(pt));
  await cmd("Input.dispatchMouseEvent",{type:"mouseWheel",...pt,deltaX:-620,deltaY:0});
  await delay(500);
  assert.notEqual(await cursor(),198,JSON.stringify({first,pt,after:await ev("historyPort.scrollLeft")}));
  await ev("document.querySelector('#historyPort').dispatchEvent(new Event('scrollend'))");
  await delay(280);
  assert.ok(await ev("document.querySelector('#historyPort').scrollLeft")<first);
  await click("reset");
  const buttonPoint=await ev("(()=>{const r=document.querySelector('#next').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  for(let i=0;i<20;i++){
    await cmd("Input.dispatchMouseEvent",{type:"mousePressed",...buttonPoint,button:"left",clickCount:1});
    await cmd("Input.dispatchMouseEvent",{type:"mouseReleased",...buttonPoint,button:"left",clickCount:1});
  }
  assert.equal(await cursor(),19);
  const long=join(profile,"不停机.yo");
  await writeFile(long,"0: 700000000000000000 | jmp 0");
  await cmd("DOM.setFileInputFiles",{nodeId,files:[long]});
  await wait("document.getElementById('title').textContent.includes('不停机')");
  assert.match(await text("notice"),/512/);
  await click("run");
  assert.equal(await ev("document.querySelectorAll('.instructionColumn[id]').length"),512);
  assert.equal(await ev("document.querySelectorAll('.loopSummary:not([hidden])').length"),0);
  assert.equal(await cursor(),512*6-1);
  console.log("20 fixed-coordinate clicks and 512-instruction limit verified");
  assert.deepEqual(errors,[]);
  console.log("recursion, Chinese file import, nested loops, horizontal snap and 320 stationary button samples verified");
}finally{
  clearTimeout(watchdog);proc.kill();await exited.catch(()=>{});await rm(profile,{recursive:true,force:true,maxRetries:3});
}

export const stages = ["fetch","decode","execute","memory_stage","write_back","update_pc"];
export const names = ["Fetch","Decode","Execute","Memory","Write Back","Update PC"];
export const statusName = ["","AOK","HLT","ADR","INS"];
export const regs = "rax rcx rdx rbx rsp rbp rsi rdi r8 r9 r10 r11 r12 r13 r14 RNONE".split(" ");
const moves = "rrmovq cmovle cmovl cmove cmovne cmovge cmovg".split(" ");
const jumps = "jmp jle jl je jne jge jg".split(" ");
const ops = ["addq","subq","andq","xorq"];

export function mnemonic(f) {
  const {icode,ifun} = f.state.fields;
  if (f.stage==="fetch" && !f.lines.includes(120)) return "取指越界";
  return ["halt","nop",moves[ifun],"irmovq","rmmovq","mrmovq",ops[ifun],jumps[ifun],
    "call","ret","pushq","popq"][icode] || ("icode="+icode+" / ifun="+ifun);
}

export function number(value, hex, math=false) {
  if (typeof value==="boolean") return value ? "True" : "False";
  const n=BigInt(value);
  if (!hex) return n.toString();
  if (n<0n && math) return "-0x"+(-n).toString(16);
  return "0x"+(n<0n ? BigInt.asUintN(64,n) : n).toString(16);
}

export function lesson(f,hex) {
  const v=f.state.fields, l=f.locals, s=f.state;
  const has=n=>f.lines.includes(n), fmt=x=>number(x,hex), math=x=>number(x,hex,true);
  const reg=x=>regs[x]==="RNONE" ? "RNONE" : "%"+regs[x];
  const signal=(k,val)=>[k,String(val)];
  const field=k=>signal(k,fmt(v[k]));
  const local=k=>signal(k,math(l[k]));
  const facts=[];
  const record=(left,right)=>facts.push(...left,...right);
  let kind="",text="",idle=false;
  switch(f.stage) {
    case "fetch": {
      const outputs=[];
      if(has(120)) outputs.push(field("icode"),field("ifun"));
      if(has(153)) facts.push(field("rA"),field("rB"));
      if(has(158)) facts.push(field("valC"));
      if(has(163)) facts.push(field("valP"));
      record([signal("PC",fmt(f.pc))],outputs);
      kind="读取"; text="从 PC 指向的字节取高、低四位，得到指令类别和子功能。";
      if (has(163)) text+=" 共读取 "+f.access.reduce((n,a)=>n+a.size,0)+" 字节，顺序后继 valP = "+fmt(v.valP)+"。";
      if(s.STAT!==1) text+=(s.STAT===2?" 遇到 halt。":s.STAT===3?" 地址越界。":" 指令类别无效。")+" run() 在取指后记录终态，余下五阶段均未调用。";
      if(!has(120)) text="PC 已超出指令内存范围，直接设置 ADR。余下五阶段均未调用。";
      break;
    }
    case "decode": {
      const inputs=[],outputs=[];
      for(const side of ["A","B"]){
        if(l["src"+side]!=="15"){
          inputs.push(signal("src"+side,reg(l["src"+side])));
          outputs.push(field("val"+side));
        }
      }
      if(inputs.length) record(inputs,outputs);
      idle=!inputs.length;
      kind=inputs.length?"读取":"已调用 · 无有效源";
      text=["A","B"].map(x=>"src"+x+" 选中 "+reg(l["src"+x])+"，读得 val"+x+" = "+fmt(v["val"+x])+"。").join(" ");
      if (!inputs.length) text+=" 两个端口都读 REG[15] 的零。";
      break;
    }
    case "execute": {
      const used=has(223)||has(225)||has(227)||has(229);
      if(used){
        const result=has(254)||has(271)?[field("valE")]:[];
        record([local("aluA"),local("aluB")],result);
      }
      if(has(258)){
        record([signal("result",math(l.result)),signal("signed_result",math(l.signed_result))],[signal("ZF SF OF",Object.values(s.CC).join(" "))]);
      }
      if(f.condition) record([signal("ZF SF OF",["ZF","SF","OF"].map(k=>s.CC[k]).join(" "))],[field("Cnd")]);
      idle=!used && !f.condition && s.STAT!==4;
      kind=s.STAT===4?"非法子功能":f.condition?(used?"计算 / 判断":"条件判断"):used?"计算":"已调用 · 无有效结果";
      if(has(254)) text="aluB "+({0:"+",1:"−",2:"&",3:"⊕"}[v.ifun])+" aluA 得到 "+math(l.result)+"，截为 64 位得到 valE = "+fmt(v.valE)+"。按截断后的符号和零值更新 SF、ZF。OF = "+s.CC.OF+"。";
      else if(s.STAT===4) text="OPq 子功能未命中四种操作，execute 设置 INS 并返回。run() 接下来仍调用访存和写回。";
      else if(used){
        const from=has(223)?"译码的 valA":has(225)?"取指的 valC":has(227)?"压栈步长 −8":"弹栈步长 +8";
        text="aluA 取"+from+"（"+math(l.aluA)+"），aluB "+(has(235)?"取译码的 valB":"保留初值")+"（"+math(l.aluB)+"）。求和后截为 64 位，valE = "+fmt(v.valE)+"。";
      }
      else text="这个分支实际执行默认加法 0 + 0；valE 没有下游用途。";
      if(f.condition){
        const rules={86:"无条件成立",87:"(SF ⊕ OF) 或 ZF",88:"SF ⊕ OF",89:"ZF",90:"非 ZF",91:"非 (SF ⊕ OF)",92:"非 (SF ⊕ OF) 且非 ZF",93:"未知条件返回假"};
        text+=" ifun="+v.ifun+" 在 check_cond 第 "+f.condition.line+" 行选择「"+rules[f.condition.line]+"」。ZF/SF/OF="+[s.CC.ZF,s.CC.SF,s.CC.OF].join("/")+"，得到 Cnd="+f.condition.value+"，交给"+(v.icode==="7"?" PC 选择器。":"写回门控。");
      }
      break;
    }
    case "memory_stage": {
      const a=f.access[0];
      if(!a){idle=true;kind="已调用 · 无数据访问";text="先把 valM 清零。当前指令跳过所有读写分支，本阶段没有访问数据内存。";break;}
      const read=a.kind==="read", addrKey=has(307)?"valA":"valE", dataKey=has(299)?"valP":"valA";
      const inputs=[field(addrKey)], outputs=[];
      if(!read) inputs.push(field(dataKey));
      if(read && a.ok) outputs.push(field("valM"));
      if(!read && a.ok) outputs.push(signal("M[addr]",fmt(a.value)));
      record(inputs,outputs);
      kind=(read?"读取":"写入")+(a.ok?"":" · ADR");
      text="以 "+addrKey+" = "+fmt(a.address)+" 为起点，"+(read?"读取":"写入")+" 8 字节。"+(a.ok?(read?"读数进入 valM = ":"写入数据来自 "+dataKey+" = ")+fmt(a.value)+"。":"地址检查失败，STAT 变为 ADR。run() 仍会调用写回。");
      break;
    }
    case "write_back": {
      const input=[],output=[];
      for(const w of f.writes){
        input.push(field(w.from));output.push(signal(w.from==="valE"?"dstE":"dstM","%"+w.reg));
      }
      if(input.length) record(input,output);
      idle=!input.length;
      kind=input.length?"写入寄存器":"已调用 · 无写入";
      text=f.writes.map((w,i)=>(i+1)+". "+w.from+" → %"+w.reg+"，"+fmt(w.before)+" → "+fmt(w.after)+"。").join(" ");
      if(!text) text="dstE 与 dstM 均为 RNONE，两次写回检查均跳过。"+(v.icode==="2"?" 条件传送在此处检查 Cnd。":"");
      if(f.writes.length===2 && f.writes[0].reg===f.writes[1].reg) text+=" 同一寄存器连续写两次，第二次的 valM 成为最终值。";
      break;
    }
    case "update_pc": {
      const k=has(368)?"valM":has(371)?"valP":"valC";
      record([field(k)],[signal("PC",fmt(s.PC))]);
      const d=BigInt(s.PC)-BigInt(f.pc);
      kind="选择后继";text=({7:v.Cnd?"跳转条件成立":"跳转条件不成立，顺序前进",8:"调用，选择目标地址",9:"返回，选择从旧栈顶读出的地址"}[v.icode]||"顺序执行")+"。选择 "+k+"，PC 从 "+fmt(f.pc)+" → "+fmt(s.PC)+"（"+(d===0n?"原址":d<0n?"向低地址":"向高地址")+"）。";
    }
  }
  return {kind,text,facts,idle};
}

// Block annotations describe the source; line highlighting comes independently from Python.
const annotations = [
 [112,114,"检查指令首地址。越界时写 STAT 并提前返回。"],[116,121,"从指令内存读首字节，用移位与掩码拆出 icode、ifun。"],
 [125,131,"先检查类别范围，再识别 halt。提前返回的指令保留原来的部分暂存值。"],
 [133,145,"清理可选字段，并按类别决定本条机器码是否含寄存器字节和八字节常数。"],
 [147,155,"光标从 PC + 1 开始。寄存器字节的高四位给 rA，低四位给 rB。"],
 [157,163,"按需读取小端常数。光标越过全部字段后保存为 valP，供 call 或更新 PC 使用。"],
 [174,183,"A 端默认 RNONE。寄存器传送、存数、OPq、push 选择 rA，pop 与 ret 选择旧栈顶。"],
 [186,193,"B 端按指令选 rB 或 %rsp。最后两个端口都通过 REG 读取，供执行及访存使用。"],
 [213,219,"每条指令初始化 ALU 输入、valE 与 Cnd。"],[222,235,"选择 valA、valC 或栈步长作为 aluA；需要基址、第二操作数或栈指针时令 aluB = valB。"],
 [238,252,"把两个操作数看成有符号数。ifun 选择 B+A、B−A、按位与、异或；其它 OPq 子功能置 INS。"],
 [254,267,"保留低 64 位。用有符号结果判断零和负数，用未截断的加减结果判断是否溢出。"],
 [269,275,"普通地址计算采用加法。跳转和条件传送另外查询 check_cond，将结果交给 PC 或写回阶段。"],
 [289,299,"清零 valM。存数和 push 写 valA，call 写 valP；目的地址都是执行阶段的 valE。"],
 [301,307,"普通取数使用计算地址 valE；pop 和 ret 使用译码阶段保存的旧栈顶 valA。"],
 [321,335,"选 valE 的目的地。条件传送检查 Cnd；栈操作使用隐含的 %rsp。"],
 [337,346,"mrmovq 或 popq 选择 rA 接收 valM。先写 dstE 再写 dstM，每次都检查 RNONE。"],
 [361,371,"从 valC、valM、valP 中选择下一 PC；只有实际执行的赋值行决定本步选择。"]
];
export function note(line){
  return annotations.find(([lo,hi])=>line>=lo && line<=hi)?.[2] || "方法定义、说明或分支上下文。带竖线的代码是本次调用实际到达的行。";
}

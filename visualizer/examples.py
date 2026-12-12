"""Small machine-code listings, passed verbatim to the original .yo loader."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEST = ROOT / "test"
CLASSROOM = (
    ("simple.yo", "四指令加法", "沿 Fetch 到 Write Back 对照 ALU 结果与寄存器写入。"),
    ("asum.yo", "循环数组求和", "看条件码、向后跳转和逐轮部分和。"),
    ("asumr.yo", "递归数组求和", "对照返回地址、栈帧和递归调用。"),
    ("pushquestion.yo", "pushq %rsp", "观察压栈读取的旧 %rsp 值。"),
    ("poptest.yo", "popq %rsp", "观察同一寄存器在写回阶段的两次写入。"),
)
HALT = ("00", "halt")
NOP = ("10", "nop")
NAMES = ("rax", "rcx", "rdx", "rbx", "rsp")


def quad(value):
    return (value % (1 << 64)).to_bytes(8, "little").hex()


def imm(value, reg):
    return ("30f%x" % reg + quad(value), f"irmovq ${value}, %{NAMES[reg]}")


def program(*items):
    address = 0
    lines = []
    for code, asm in items:
        lines.append(f"0x{address:03x}: {code:<20} | {asm}")
        address += len(bytes.fromhex(code))
    return "\n".join(lines)


def catalog():
    records = {}
    def add(key, label, group, yo, focus=0, family="", description=""):
        records[key] = dict(id=key, label=label, group=group, yo=yo, focus=str(focus), family=family, description=description)

    def lesson(key, label, *items, focus=0):
        add(key, label, "实验案例", program(*items), focus)

    def official(name):
        return (TEST / (name + ".yo")).read_text(encoding="utf-8")

    base = imm(256, 4)
    a, b = imm(10, 0), imm(20, 3)
    push = ("a00f", "pushq %rax")
    pop = ("b03f", "popq %rbx")
    store = ("40040800000000000000", "rmmovq %rax, 8(%rsp)")
    load = ("50340800000000000000", "mrmovq 8(%rsp), %rbx")
    call = ("80" + quad(20), "call 0x14")
    ret = ("90", "ret")
    plus = ("6003", "addq %rax, %rbx")
    for name, label, description in CLASSROOM:
        path = ROOT / "visualizer" / "examples" / name if name == "simple.yo" else TEST / name
        add("addition" if name == "simple.yo" else "official-" + path.stem,
            label + " · " + name if name == "simple.yo" else name,
            "课堂演示", path.read_text(encoding="utf-8"), description=description)
    lesson("memory", "同一地址的读与写", base, a, store, load, HALT, focus=20)
    lesson("stack", "入栈与出栈", base, a, push, pop, HALT, focus=20)
    add("pop-rsp", "popq %rsp 的两次写回", "实验案例", official("poptest"), 22)
    add("push-rsp", "pushq %rsp 保存哪个值", "实验案例", official("pushquestion"), 10)
    lesson("call-ret", "调用与返回地址", base, call, HALT, ret, focus=10)
    lesson("branches", "同一组 CC 的两种跳转结果",
           ("6300", "xorq %rax, %rax"), ("74"+quad(21), "jne 0x15"),
           ("73"+quad(21), "je 0x15"), NOP, HALT, focus=2)
    lesson("overflow", "有符号加法溢出", imm(1, 0), imm((1 << 63) - 1, 3), plus, HALT, focus=20)
    for name, label in [("asum", "循环数组求和 · asum"), ("asumr", "递归数组求和 · asumr")]:
        add("demo-"+name, label, "实验案例", official(name))
    for path in sorted(TEST.glob("*.yo")):
        if "official-"+path.stem not in records:
            add("official-"+path.stem, path.name, "课程程序", path.read_text(encoding="utf-8"))

    def example(family, name, items, focus=0):
        add("op-"+name, name, "指令示例", program(*items), focus, family)

    example("halt", "halt", [HALT])
    example("nop", "nop", [NOP, HALT])
    for i, name in enumerate(("rrmovq", "cmovle", "cmovl", "cmove", "cmovne", "cmovge", "cmovg")):
        example("rrmovq / cmovXX", name, [a, (f"2{i}03", name+" %rax, %rbx"), HALT], 10)
    example("irmovq", "irmovq", [a, HALT])
    example("rmmovq", "rmmovq", [base, a, store, HALT], 20)
    example("mrmovq", "mrmovq", [base, a, store, load, HALT], 30)
    for i, name in enumerate(("addq", "subq", "andq", "xorq")):
        example("OPq", name, [a, b, (f"6{i}03", name+" %rax, %rbx"), HALT], 20)
    for i, name in enumerate(("jmp", "jle", "jl", "je", "jne", "jge", "jg")):
        example("jXX", name, [(f"7{i}"+quad(10), name+" 0xa"), NOP, HALT])
    for name, focus in (("call", 10), ("ret", 20)):
        example(name, name, [base, call, HALT, ret], focus)
    example("pushq", "pushq", [base, a, push, HALT], 20)
    example("popq", "popq", [base, a, push, pop, HALT], 22)
    return records

"""Observe a single execution of the baseline simulator. All calls originate in cpu.run()."""
import contextlib
import inspect
import time
import io
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from cpu import Y86Simulator  # noqa: E402

STAGES = ("fetch", "decode", "execute", "memory_stage", "write_back", "update_pc")
FIELDS = "icode ifun rA rB valC valP valA valB valE valM Cnd".split()
LIMIT = 512


def wire(value):
    if isinstance(value, bool):
        return value
    return str(value)


def sources():
    result = {}
    for name in STAGES + ("check_cond",):
        lines, start = inspect.getsourcelines(getattr(Y86Simulator, name))
        result[name] = {"start": start, "lines": [line.rstrip("\r\n") for line in lines]}
    return result


def listing(program):
    rows = []
    for line in program.splitlines():
        code, _, comment = line.partition("|")
        addr, sep, data = code.strip().partition(":")
        rows.append({"addr": str(int(addr, 16)) if addr.strip() and sep and data.strip() else None,
                     "bytes": data.strip(), "asm": comment.strip() if sep or not code.strip() else line.strip(),
                     "label": addr.strip() if sep else ""})
    return rows


class RecordingStop(Exception):
    """Stop at an instruction boundary while keeping completed snapshots."""


class Recorder:
    def __init__(self, cpu, limit, cancelled, deadline):
        self.cpu = cpu
        self.limit = limit
        self.cancelled = cancelled
        self.deadline = deadline
        self.frames = []
        self.memory = []
        self.active = None
        self.pending_write = None
        self.memory_dirty = True
        self.count = 0
        self.pc = cpu.PC
        self.codes = {getattr(Y86Simulator, name).__code__: name
                      for name in STAGES + ("read_mem", "write_mem", "check_cond")}

    def snapshot(self):
        cpu = self.cpu
        if self.memory_dirty:
            words = {str(8 * i): str(word) for i, (word,) in enumerate(
                struct.iter_unpack("<q", cpu.memory)) if word}
            if not self.memory or self.memory[-1] != words:
                self.memory.append(words)
            self.memory_dirty = False
        return {"PC": str(cpu.PC), "STAT": cpu.STAT, "CC": cpu.CC.copy(),
                "REG": {name: str(cpu.to_signed64(cpu.REG[i])) for i, name in cpu.REG_NAMES.items()},
                "mem": len(self.memory) - 1,
                "fields": {k: wire(getattr(cpu, k)) for k in FIELDS}}

    def trace_calls(self, frame, event, arg):
        name = self.codes.get(frame.f_code)
        if event != "call" or name is None or frame.f_locals.get("self") is not self.cpu:
            return None
        if name not in STAGES:
            return self.helper_event if self.active else None
        if name == "fetch":
            if self.cancelled and self.cancelled():
                raise RecordingStop("cancelled")
            if self.deadline and time.monotonic() >= self.deadline:
                raise RecordingStop("timeout")
            if self.count == self.limit:
                raise RecordingStop("limit")
            self.pc = self.cpu.PC
            self.count += 1
        self.active = {"stage": name, "pc": str(self.pc), "instruction": self.count,
                       "lines": [], "access": [], "writes": [], "condition": None}
        return self.stage_event

    def helper_event(self, frame, event, value):
        name = self.codes[frame.f_code]
        local = frame.f_locals
        if name == "check_cond":
            if event == "return":
                self.active["condition"] = {"line": frame.f_lineno, "value": bool(value),
                                            "CC": self.cpu.CC.copy()}
        elif event == "return":
            read = name == "read_mem"
            success = 0 <= local["addr"] <= self.cpu.mem_size - local["size"]
            self.active["access"].append({"kind": "read" if read else "write",
                                         "address": str(local["addr"]), "size": local["size"],
                                         "value": wire(value if read else local["val"]),
                                         "ok": success})
            if success and not read:
                self.memory_dirty = True
        return self.helper_event

    def stage_event(self, frame, event, value):
        record = self.active
        if self.pending_write:
            dest, before, name = self.pending_write
            record["writes"].append({"reg": self.cpu.REG_NAMES[dest], "from": name,
                                     "before": wire(before), "after": wire(self.cpu.REG[dest])})
            self.pending_write = None
        if event == "line":
            line = frame.f_lineno
            record["lines"].append(line)
            # The trace hook fires BEFORE a line. Sample the register again AFTER that assignment.
            if record["stage"] == "write_back" and line in (343, 346):
                dest, name = ("dstE", "valE") if line == 343 else ("dstM", "valM")
                index = frame.f_locals[dest]
                self.pending_write = index, self.cpu.REG[index], name
        elif event == "return":
            record["locals"] = {k: wire(v) for k, v in frame.f_locals.items()
                                if isinstance(v, (int, bool))}
            record["state"] = self.snapshot()
            self.frames.append(record)
            self.active = None
        return self.stage_event


def collect(program, limit=LIMIT, *, cancelled=None, deadline=None):
    if not 1 <= limit <= LIMIT:
        raise ValueError("无效的指令记录上限")
    cpu = Y86Simulator()
    cpu.load_program(io.StringIO(program))
    rec = Recorder(cpu, limit, cancelled, deadline)
    initial = rec.snapshot()
    previous = sys.gettrace()
    stop = None
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            sys.settrace(rec.trace_calls)
            cpu.run()
    except RecordingStop as exc:
        stop = str(exc)
    finally:
        sys.settrace(previous)
    return {"initial": initial, "frames": rec.frames, "memory": rec.memory,
            "listing": listing(program), "limited": stop == "limit", "limit": limit, "stop": stop}

// Recognize a loop only after repeated complete bodies and an observed exit.
// A call, return, changing instruction bytes, or incomplete trace breaks evidence.
export function findLoops(frames, starts) {
  const lastVisit = new Map();
  const pending = new Map();
  const loops = [];
  const signatures = starts.map(i => {
    const fetch = frames[i];
    return JSON.stringify([fetch.pc, fetch.access.map(a => [a.size, a.value, a.ok])]);
  });

  for (const [order, start] of starts.entries()) {
    const fetch = frames[start];
    const end = (starts[order + 1] ?? frames.length) - 1;
    const tail = frames[end];
    const next = frames[starts[order + 1]];
    const {icode, ifun, valC, Cnd} = tail.state.fields;
    if (icode === "8" || icode === "9") {
      lastVisit.clear();
      pending.clear();
      continue;
    }
    lastVisit.set(fetch.pc, order);
    if (tail.stage !== "update_pc" || tail.state.STAT !== 1 || icode !== "7" ||
        ifun === "0" || BigInt(valC) > BigInt(fetch.pc) || next?.pc !== tail.state.PC) continue;

    const entry = lastVisit.get(valC);
    const key = valC + ":" + fetch.pc;
    const run = pending.get(key);
    if (entry === undefined || entry > order) continue;
    if (run && entry <= run.last) {
      pending.delete(key);
      continue;
    }
    const body = signatures.slice(entry, order + 1).join("|");
    const repeats = run && entry === run.last + 1 && body === run.body;
    const rounds = repeats ? [...run.rounds, {first:entry, last:order}] : [{first:entry, last:order}];
    if (Cnd && tail.state.PC === valC) {
      pending.set(key, {body, last:order, rounds});
    } else {
      pending.delete(key);
      if (repeats && !Cnd && tail.state.PC === tail.state.fields.valP) {
        const first = rounds[0].first;
        const hiddenFrom = rounds[1].first;
        loops.push({id:key+":"+first, pc:valC, rounds, first, hiddenFrom, last:order,
          startFrame:starts[hiddenFrom], endFrame:end, exitPC:tail.state.PC});
      }
    }
  }

  // Intersecting non-nested regions are ambiguous. Preserve both in full.
  return loops.filter(a => !loops.some(b => a.first < b.first && b.first <= a.last && a.last < b.last ||
    b.first < a.first && a.first <= b.last && b.last < a.last))
    .sort((a,b)=>a.first-b.first || b.last-a.last);
}

# Y86-64 Simulator Visualizer

Observe how a Y86-64 instruction moves through six Python methods. A local Python server records real stage calls, register writes and memory accesses. The browser replays those snapshots and shows the matching Python source.

**Edition:** v2.0 · Instruction execution timeline. Replaced the fixed diagram with a column for each dynamic instruction. Added history snapping, stage restoration and a register list driven by observed accesses. Removed the quiz and retained source inspection.

## Requirements

Use Python 3.9 or later and a modern browser with JavaScript modules and BigInt. The visualizer uses the standard library and bundled HTML, CSS, JavaScript and SVG. It runs offline once its local inputs are available.

This repository distributes the visualizer separately from the CPU implementation and course fixtures. Supply your own authorized, compatible files privately. The collector is built for the original six method names, Python line layout, register model and trace format. A generic Y86 interpreter is insufficient.

| Path relative to the project root | Required contents |
| --- | --- |
| `cpu.py` | A working, source-compatible `Y86Simulator` |
| `test/` | The sample catalog requires `poptest.yo`, `pushquestion.yo`, `asum.yo` and `asumr.yo` at startup. Other listings from the same suite populate the remaining program choices. |

The starter skeleton alone does not execute the examples. The server reads the catalog when it starts, including when you intend to upload a different program. Keep course materials, grading data and completed implementations outside the public Git history.

## Start and explore

After the prerequisites are present in your local checkout, run the original command from the project root:

~~~sh
python3 -B visualizer/server.py
~~~

Open the address printed in the terminal. To use a different port, append `--port` and a port number. Stop this server with Ctrl-C.

1. Open the four-instruction addition example. Step through Fetch, Decode, Execute, Memory, Write Back and Update PC.
2. Switch the inspector to decimal. At the add instruction, compare the ALU output with the destination register before and after write-back.
3. Select the source view to see executed lines. Use the playback bar to step back, pause or replay.
4. Each timeline column represents a dynamic instruction. Scroll horizontally to review a loop iteration, or click a visited stage to restore its recorded state.

| Stage selected in the addition example | ALU result | Destination register |
| --- | ---: | ---: |
| Execute | 30 | 20 |
| Write Back | 30 | 30 |

See [CHANGELOG.md](CHANGELOG.md) for the version history.

## License

The visualizer is distributed under the [MIT License](LICENSE). Separately supplied CPU implementations and course materials are outside the scope of this license.

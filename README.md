# diff-speed-01

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Ngntier/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Ngntier/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in replacement for makefun-diff 1.0.0 for [make.fun](https://make.fun) — bounty
[/diff-speed-01-run-20261126](https://make.fun/bounty/diff-speed-01-run-20261126).
`solve.js` returns byte-identical patches to makefun-diff on every case, at
~2.4× the speed of the house baseline end-to-end on the practice set
(~4.2× on the diff computation alone).

## What it does

`main.ts` reads every case from `/input/cases.json`, answers each with
`run()` from `solve.js`, and writes `/output/answers.json`.

`solve.js` re-implements makefun-diff's exact rule from scratch: common
prefix/suffix trim, then Myers's greedy search (deletion wins ties over
insertion, no edge pruning, full snake following), then the same hunk
rendering (3 kept lines of context, runs ≤ 6 kept lines apart share a
hunk, `%` marker for a final line with no newline). Speed comes from
interning lines to integer ids once, a flat typed-array Myers table with
branch-cheap validity checks, and a module-level scratch workspace reused
across cases — no result ever carries from one case to the next.

## Run it

```sh
node main.ts
```

It reads `MAKEFUN_INPUT_DIR` (default `/input`) and writes to
`MAKEFUN_OUTPUT_DIR` (default `/output`). Node 22, built-ins only, nothing
to install.

## Practice score

4/4 cases byte-identical to the reference; 3,230 fuzz pairs vs the vendor
makefun-diff, 0 mismatches. Local benchmark on the practice set: ~0.92 s
vs ~2.27 s for the house baseline (3 runs each, full driver incl. Node
startup).

---

<sub>Entered on [make.fun](https://make.fun/?ref=nelit-ganti&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>

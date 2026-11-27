// Fast drop-in for makefun-diff 1.0.0: run(input) returns make.fun's own patch of
// { old, new } as one JSON string, byte-identical to makefun-diff 1.0.0.
//
// The edit script is the one the reference defines: common line prefix kept, then
// common suffix of what is left, then Myers's greedy search from the first lines
// which keeps on each diagonal the path reaching furthest into the old text and,
// when a deletion and an insertion reach the same point, takes the deletion's,
// never moves past either text's end, prunes no edge diagonal, and follows every
// run of equal lines as far as it goes; the first path to reach both ends wins.
//
// This file re-implements that same search, only faster:
//  - lines are interned to integer ids once (so every line comparison in the
//    search is one integer compare), keyed by the line's text without its '\n'
//    (a last line with no '\n' gets an id from a separate space, so it never
//    equals a line that does end in '\n');
//  - the search keeps its furthest-reaching points in one flat typed array (one
//    row per edit count d, no path object per diagonal per step), and the script
//    is recovered by walking those rows back down from the end, re-applying the
//    same tie-break at every step;
//  - that array is a module-level scratch workspace, reused across the cases of
//    one process: it is only ever read at entries the current run wrote (every
//    level's row is filled for every diagonal before any later level reads it),
//    so no result carries from one case to the next.
// The patch is then built by the reference's own hunk rule. Nothing here is
// copied from the vendor code: only its rule, stated above.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The patch's first word, and the kept lines a hunk shows before and after each change run. */
const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

/** A last line with no '\n' gets an id from this space, clear of every other line's id. */
const BARE_BASE = 1000000000;

/** Scratch workspaces for the Myers rows, reused across cases in one process. */
let V16 = null;
let V32 = null;

/** The rows array for a search whose old/new line counts are below 65535 (16-bit), else 32-bit. */
function rowsFor(use16, d) {
  let V = use16 ? V16 : V32;
  const need = (d + 1) * (d + 1);
  if (V === null || V.length < need) {
    // First use sizes for d = 8191; a later growth doubles and copies the rows
    // written so far (the search rewrites every row it reads, so a fresh array
    // would do, but the rows below d are still needed by this run).
    const size = V === null ? 8192 * 8192 : need * 2;
    const NV = new (use16 ? Uint16Array : Int32Array)(size);
    if (V !== null) NV.set(V.subarray(0, d * d));
    if (use16) V16 = NV;
    else V32 = NV;
    V = NV;
  }
  return V;
}

/**
 * The middle script's runs, as flat [kind, count, ...] in forward order, for the
 * line-id arrays a (N lines) and b (M lines). Myers's greedy search, rows stored
 * flat: level d's row at [d*d, (d+1)*d), entry k at d*d + (k + d), holding the
 * old lines consumed on that diagonal plus one, or 0 when no path reached it
 * (so a stored value of 0 is unreachable, and a deletion's candidate is the
 * stored value itself).
 */
function middleRuns(a, b, N, M) {
  const use16 = N < 65535 && M < 65535;
  let V = rowsFor(use16, 0);

  // d = 0: the run of equal lines from the first lines.
  let x = 0;
  const lim0 = N < M ? N : M;
  while (x < lim0 && a[x] === b[x]) x++;
  V[0] = x + 1;
  let D = 0;
  if (x !== N || x !== M) {
    let done = false;
    for (let d = 1; !done; d++) {
      if ((d + 1) * (d + 1) > V.length) V = rowsFor(use16, d);
      const Vl = V;
      const baseD = d * d;
      const baseP = (d - 1) * (d - 1);
      // k = -d: insertion only, from level d-1's diagonal -d+1 (its first entry).
      {
        const vi = Vl[baseP];
        let x = -1;
        if (vi !== 0 && vi + d - 2 < M) {
          x = vi - 1;
          const lim = M - d < N ? M - d : N;
          while (x < lim && a[x] === b[x + d]) x++;
        }
        Vl[baseD] = x + 1;
        if (x === N && x + d === M) {
          D = d;
          done = true;
        }
      }
      // Middle diagonals, both candidates: deletion one old line past level
      // d-1's point on k-1 (the stored value itself), insertion level d-1's
      // point on k+1, the deletion winning when both reach the same point
      // into the old text.
      if (!done) {
        let iDel = baseP;
        let iIns = baseP + 2;
        let iw = baseD + 2;
        for (let k = -d + 2; k <= d - 2; k += 2, iDel += 2, iIns += 2, iw += 2) {
          const vd = Vl[iDel];
          const vi = Vl[iIns];
          const xDel = vd <= N ? vd : 0;
          const xIns = vi - k - 2 < M ? vi - 1 : -1;
          if (xDel === 0 && xIns === -1) {
            Vl[iw] = 0;
            continue;
          }
          const isDel = xDel >= 1 && xDel >= xIns;
          let x = isDel ? xDel : xIns;
          // Follow the run of equal lines as far as it goes (y = x - k).
          const lim = M + k < N ? M + k : N;
          while (x < lim && a[x] === b[x - k]) x++;
          Vl[iw] = x + 1;
          if (x === N && x - k === M) {
            D = d;
            done = true;
            break;
          }
        }
      }
      // k = d: deletion only, from level d-1's diagonal d-1 (its last entry).
      if (!done) {
        const vd = Vl[baseP + 2 * d - 2];
        let x = -1;
        if (vd !== 0 && vd <= N) {
          x = vd;
          const lim = M + d < N ? M + d : N;
          while (x < lim && a[x] === b[x - d]) x++;
        }
        Vl[baseD + 2 * d] = x + 1;
        if (x === N && x - d === M) {
          D = d;
          done = true;
        }
      }
    }
  }

  // Walk the rows back down from (N, M), re-applying the same tie-break, and
  // collect the script's runs in reverse: each level gives one edit and the run
  // of equal lines the search followed after it.
  const ops = [];
  x = N;
  let y = M;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const baseP = (d - 1) * (d - 1);
    let xDel = 0;
    let xIns = -1;
    if (k > -d) {
      const vd = V[baseP + k + d - 2];
      xDel = vd <= N ? vd : 0;
    }
    if (k < d) {
      const vi = V[baseP + k + d];
      xIns = vi - k - 2 < M ? vi - 1 : -1;
    }
    if (xDel >= 1 && xDel >= xIns) {
      const px = xDel;
      if (x > px) ops.push(KEEP, x - px);
      ops.push(DELETE, 1);
      x = px - 1;
      y = px - k;
    } else {
      const px = xIns;
      if (x > px) ops.push(KEEP, x - px);
      ops.push(INSERT, 1);
      x = px;
      y = px - k - 1;
    }
  }
  if (x > 0) ops.push(KEEP, x);
  // Reverse the (kind, count) pairs into forward order.
  for (let i = 0, j = ops.length - 2; i < j; i += 2, j -= 2) {
    const tk = ops[i];
    const tc = ops[i + 1];
    ops[i] = ops[j];
    ops[i + 1] = ops[j + 1];
    ops[j] = tk;
    ops[j + 1] = tc;
  }
  return ops;
}

/**
 * makefun-diff 1.0.0's answer for one case's input: { old, new }, two strings.
 * Returns the patch as one JSON string.
 */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;

  // ---- tokenize: cut after every '\n'; a last line with no '\n' is a line too.
  // Lines are interned to integer ids (one Map for both texts, so a line shared
  // by old and new gets one id), keyed by the line's text without its '\n'; a
  // last line with no '\n' is re-keyed into the bare space afterwards.
  const partsA = oldText.split('\n');
  const partsB = newText.split('\n');
  let n = partsA.length;
  let m = partsB.length;
  const bareA = partsA[n - 1] !== '';
  const bareB = partsB[m - 1] !== '';
  if (!bareA) n--;
  if (!bareB) m--;
  const ids = new Map();
  const bareIds = new Map();
  let nextBare = BARE_BASE;
  // One-entry cache: runs of repeated lines (blank lines, closing braces) hit it.
  let lastPart = null;
  let lastId = -1;
  const intern = (part) => {
    if (part === lastPart) return lastId;
    let id = ids.get(part);
    if (id === undefined) {
      id = ids.size;
      ids.set(part, id);
    }
    lastPart = part;
    lastId = id;
    return id;
  };
  const A = new Int32Array(n);
  for (let i = 0; i < n; i++) A[i] = intern(partsA[i]);
  if (bareA && n > 0) {
    let id = bareIds.get(partsA[n - 1]);
    if (id === undefined) {
      id = nextBare++;
      bareIds.set(partsA[n - 1], id);
    }
    A[n - 1] = id;
  }
  const B = new Int32Array(m);
  for (let j = 0; j < m; j++) B[j] = intern(partsB[j]);
  if (bareB && m > 0) {
    let id = bareIds.get(partsB[m - 1]);
    if (id === undefined) {
      id = nextBare++;
      bareIds.set(partsB[m - 1], id);
    }
    B[m - 1] = id;
  }

  // ---- the common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  // ---- the runs: the kept prefix, the middle script, the kept suffix, with
  // adjacent runs of one kind joined.
  const ops = middleRuns(A.slice(prefix, n - suffix), B.slice(prefix, m - suffix), n - prefix - suffix, m - prefix - suffix);
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs.length - 2;
    if (last >= 0 && runs[last] === kind) runs[last + 1] += count;
    else runs.push(kind, count);
  };
  pushRun(KEEP, prefix);
  for (let i = 0; i < ops.length; i += 2) pushRun(ops[i], ops[i + 1]);
  pushRun(KEEP, suffix);

  // ---- the change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const kind = runs[i];
    const count = runs[i + 1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes.length === 0 ? undefined : changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // ---- the hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length === 0 ? undefined : hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // ---- the patch. A line that ends its text with no newline is written with
  // one and followed by a line %.
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) {
        if (at === n - 1 && bareA) out.push(`=${partsA[at]}\n%\n`);
        else out.push(`=${partsA[at]}\n`);
      }
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        if (idx === n - 1 && bareA) out.push(`-${partsA[idx]}\n%\n`);
        else out.push(`-${partsA[idx]}\n`);
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        if (idx === m - 1 && bareB) out.push(`+${partsB[idx]}\n%\n`);
        else out.push(`+${partsB[idx]}\n`);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      if (at === n - 1 && bareA) out.push(`=${partsA[at]}\n%\n`);
      else out.push(`=${partsA[at]}\n`);
    }
  }
  return out.join('');
}

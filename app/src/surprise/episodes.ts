import { thresholds, WINDOWS, type ScoredToken } from "./data";

export const FIRST_KEY_LAYER = 20;
export const KEY_BLOCK = 256;
export const MIN_GAP = 8;
export type Boundary = {
  seed: number;
  start: number;
  q: number | null;
  seedQ: number | null;
  choices: number;
};
export type EpisodeRuns = Record<string, Boundary[]>;
export const runKey = (window: number, gamma: number) => `${window}/${gamma}`;

type KeyBlock = { start: number; keys: Float32Array };

// For A = K Kᵀ, the edge weight within a group is the squared norm of its summed keys.
// A prefix of each key coordinate lets us evaluate exactly the same modularity as a dense graph.
export class KeyGraph {
  private prefix: Float64Array;
  readonly start: number;
  readonly end: number;
  constructor(
    blocks: KeyBlock[],
    private width: number,
  ) {
    this.start = blocks[0].start;
    const rows = blocks.reduce((n, b) => n + b.keys.length / width, 0);
    this.end = this.start + rows;
    this.prefix = new Float64Array((rows + 1) * width);
    let prev = 0;
    for (const block of blocks) {
      if (block.start !== this.start + prev / width) throw new Error("Missing attention keys.");
      for (let i = 0; i < block.keys.length; i++, prev++)
        this.prefix[prev + width] = this.prefix[prev] + block.keys[i];
    }
    if (!this.prefix.subarray(prev, prev + width).every(Number.isFinite))
      throw new Error("The model returned invalid attention keys.");
  }

  refine(previous: number, seed: number): Boundary {
    const half = Math.floor((seed - previous) / 2);
    const left = Math.max(0, previous - half, seed - KEY_BLOCK);
    const right = Math.min(this.end, seed + half, seed + KEY_BLOCK / 2);
    const first = Math.max(previous + MIN_GAP, left + 1);
    if (left < this.start || first > seed || right <= seed) throw new Error("Invalid boundary search.");
    const p = this.prefix,
      w = this.width;
    const a = (left - this.start) * w,
      z = (right - this.start) * w;
    const total = new Float64Array(w);
    let mass = 0;
    for (let j = 0; j < w; j++) {
      total[j] = p[z + j] - p[a + j];
      mass += total[j] * total[j];
    }
    const choices = seed - first + 1;
    if (!mass) return { seed, start: seed, q: null, seedQ: null, choices };
    const quality = (t: number) => {
      let within = 0,
        degree = 0;
      const b = (t - this.start) * w;
      for (let j = 0; j < w; j++) {
        const x = p[b + j] - p[a + j];
        within += x * x;
        degree += x * total[j];
      }
      return within / mass - (degree / mass) ** 2;
    };
    const seedQ = quality(seed);
    let q = seedQ,
      start = seed;
    for (let t = first; t < seed; t++) {
      const candidate = quality(t);
      if (candidate > q + 1e-12) {
        q = candidate;
        start = t;
      }
    }
    return { seed, start, q, seedQ, choices };
  }
}

// Score each 256-token batch with its neighbors. Batch edges never start an episode.
// The worker drops old keys after all ten window/cutoff settings have used them.
export class EpisodeBuilder {
  readonly runs: EpisodeRuns = {};
  private lastSeed: Record<string, number> = {};
  private blocks: KeyBlock[] = [];
  private next = 0;
  private processed = 0;
  constructor(
    private tokens: ScoredToken[],
    private width: number,
  ) {
    for (const w of WINDOWS)
      for (const g of [1, 2]) {
        const key = runKey(w, g);
        this.runs[key] = [];
        this.lastSeed[key] = 0;
      }
  }
  add(keys: Float32Array) {
    const n = keys.length / this.width;
    if (
      this.next % KEY_BLOCK ||
      !Number.isInteger(n) ||
      n < 1 ||
      n > KEY_BLOCK ||
      this.next + n > this.tokens.length
    )
      throw new Error("Invalid attention key batch.");
    this.blocks.push({ start: this.next, keys });
    this.next += n;
    if (this.blocks.length >= 2) this.score(this.blocks[this.blocks.length - 2]);
    if (this.blocks.length === 3) this.blocks.shift();
  }
  finish(): EpisodeRuns {
    if (this.next !== this.tokens.length) throw new Error("Incomplete attention keys.");
    this.score(this.blocks[this.blocks.length - 1]);
    this.blocks = [];
    return this.runs;
  }
  private score(block: KeyBlock) {
    if (block.start !== this.processed) throw new Error("Out-of-order boundary search.");
    const end = block.start + block.keys.length / this.width;
    let graph: KeyGraph | undefined;
    for (const w of WINDOWS) {
      const from = Math.max(0, block.start - w);
      const stats = thresholds(this.tokens.slice(from, end), w);
      for (const g of [1, 2]) {
        const key = runKey(w, g),
          out = this.runs[key];
        for (let i = block.start; i < end; i++) {
          const s = this.tokens[i].surprise,
            b = stats[i - from];
          if (s === null || !b || s <= (g === 1 ? b.one : b.two)) continue;
          const gap = i - this.lastSeed[key];
          this.lastSeed[key] = i;
          if (gap < MIN_GAP) continue;
          graph ??= new KeyGraph(this.blocks, this.width);
          out.push(graph.refine(out.at(-1)?.start ?? 0, i));
        }
      }
    }
    this.processed = end;
  }
}

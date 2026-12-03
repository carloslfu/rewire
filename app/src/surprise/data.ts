import type { TokenPiece } from "@rewire/engine/src/token-text.ts";

export const MAX_TOKENS = 8192;
export const WINDOWS = [8, 16, 32, 64, 128] as const;
export const MAX_CHARS = 50000;
export const CONTEXT = 512;
export const OVERLAP = 256;

export type ScoredToken = TokenPiece & { id: number; surprise: number | null };
export type Measurement = { text: string; tokens: ScoredToken[]; manifest: string };
export type Update =
  | { kind: "status"; message: string }
  | { kind: "result"; measurement: Measurement }
  | { kind: "error"; message: string };

export const examples = [
  {
    name: "Two scenes",
    hint: "Compare “Across” at the scene change with “porter” a sentence later.",
    text: "Mara filled the kettle and set it on the stove. She took two cups from the shelf. When the water boiled, she poured the tea.\n\nAcross town, the last train pulled out of the station. A porter walked the empty platform. He switched off the lights and locked the gate.",
  },
  {
    name: "Shuffled scenes",
    hint: "Same six sentences, still three per paragraph. “Porter” scores higher here. Does it cross the cutoff?",
    text: "Mara filled the kettle and set it on the stove. A porter walked the empty platform. She took two cups from the shelf.\n\nHe switched off the lights and locked the gate. Across town, the last train pulled out of the station. When the water boiled, she poured the tea.",
  },
  {
    name: "Broken pattern",
    hint: "Select “apr” in each “apricot.” How surprising is the same token the second and third time?",
    text: "The light was blue. The light was blue. The light was blue. The light was blue. The light was apricot. The light was apricot. The light was apricot.",
  },
] as const;

export type Stats = { mean: number; sd: number; one: number; two: number; count: number };

// Use only earlier measured tokens. Recomputing this small window keeps even flat passages stable.
export function thresholds(tokens: readonly ScoredToken[], window: number): (Stats | null)[] {
  const prior: number[] = [];
  return tokens.map(({ surprise }) => {
    let stats = null;
    if (prior.length >= 2) {
      const mean = prior.reduce((sum, value) => sum + value, 0) / prior.length;
      const variance = prior.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (prior.length - 1);
      const sd = Math.sqrt(variance);
      stats = { mean, sd, one: mean + sd, two: mean + 2 * sd, count: prior.length };
    }
    if (surprise !== null) {
      prior.push(surprise);
      if (prior.length > window) prior.shift();
    }
    return stats;
  });
}

export function crossing(s: number | null, baseline: Stats | null) {
  if (s === null || !baseline) return 0;
  return Number(s > baseline.one) + Number(s > baseline.two);
}

// Include both cutoffs at every offered window so hiding a line or changing windows never rescales the colors.
export function scaleCeiling(tokens: readonly ScoredToken[]) {
  let max = tokens.reduce((v, t) => Math.max(v, t.surprise ?? 0), 0);
  for (const window of WINDOWS) {
    for (const b of thresholds(tokens, window)) max = Math.max(max, b?.two ?? 0);
  }
  return Math.max(5, Math.ceil(max / 5) * 5);
}

export type ReadingSettings = { window: number; compare: boolean; ceiling: number };

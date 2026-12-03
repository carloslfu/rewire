import { EpisodeBuilder, KEY_BLOCK, KeyGraph, runKey } from "../src/surprise/episodes";
import { describe, expect, it } from "vitest";
import {
  crossing,
  examples,
  scaleCeiling,
  WINDOWS,
  thresholds,
  type ScoredToken,
} from "../src/surprise/data";
import samples from "../src/surprise/examples.json";
import { manifest_hash } from "../src/path/experiments.json";
import { textSegments } from "@rewire/engine/src/token-text.ts";

const series = (...xs: (number | null)[]): ScoredToken[] =>
  xs.map((surprise, id) => ({ text: "a", id, surprise }));

describe("token surprise", () => {
  it("withholds the first baseline and calculates sample SD from preceding scores only", () => {
    const stats = thresholds(series(null, 1, 3, 99, 2), 2);
    expect(stats.slice(0, 3)).toEqual([null, null, null]);
    expect(stats[3]).toEqual({
      count: 2,
      mean: 2,
      sd: Math.SQRT2,
      one: 2 + Math.SQRT2,
      two: 2 + 2 * Math.SQRT2,
    });
    expect(stats[4]?.mean).toBe(51);
  });
  it("uses strict comparisons, including when the window has no variation", () => {
    const b = thresholds(series(null, 3, 3, 3), 16)[3];
    expect([crossing(3, b), crossing(3.01, b)]).toEqual([0, 2]);
    const varied = thresholds(series(2, 4, 12), 8)[2]!;
    expect(crossing(varied.one, varied)).toBe(0);
    expect(crossing(varied.two, varied)).toBe(1);
  });
  it("shares a scale large enough for both thresholds at every window", () => {
    const ceiling = Math.max(...samples.map((s) => scaleCeiling(s.tokens)));
    expect(ceiling).toBe(50);
    for (const s of samples)
      for (const w of WINDOWS) {
        const stats = thresholds(s.tokens, w);
        expect(s.tokens.every((t, i) => Math.max(t.surprise ?? 0, stats[i]?.two ?? 0) <= ceiling)).toBe(
          true,
        );
      }
    expect(scaleCeiling(series(null, 0, 80, 0))).toBe(155);
  });
  it("compares the same sentences with a break after the third sentence", () => {
    const stories = examples
      .slice(0, 2)
      .map((e) => e.text.split("\n\n").map((p) => p.match(/[^.]+\./g)!.map((s) => s.trim())));
    for (const story of stories) expect(story.map((p) => p.length)).toEqual([3, 3]);
    expect(stories[0].flat().sort()).toEqual(stories[1].flat().sort());
    expect(stories[0]).not.toEqual(stories[1]);
  });
  it("keeps all example text and traces tied to the same pinned release", () => {
    samples.forEach((s, i) => {
      expect(s.manifest).toBe(manifest_hash);
      expect(
        textSegments(s.tokens)
          .map((g) => g.text)
          .join(""),
      ).toBe(examples[i].text);
      expect(s.text).toBe(examples[i].text);
      expect(s.tokens[0].surprise).toBeNull();
      expect(s.tokens.slice(1).every((t) => Number.isFinite(t.surprise) && t.surprise! >= 0)).toBe(
        true,
      );
    });
    const shared = samples[0].tokens.findIndex((t) => t.text === ".");
    expect(samples[0].tokens.slice(0, shared + 1)).toEqual(samples[1].tokens.slice(0, shared + 1));
  });
});

describe("episode refinement", () => {
  it("keeps or moves a seed according to dense-graph modularity and keeps ties at the crossing", () => {
    const split = new KeyGraph(
      [
        {
          start: 0,
          keys: Float32Array.from({ length: 48 }, (_, i) => Number((i < 24 ? 0 : 1) === i % 2)),
        },
      ],
      2,
    );
    expect(split.refine(0, 16)).toMatchObject({ start: 12, q: 0.25, choices: 9 });
    expect(split.refine(0, 12).start).toBe(12);
    const flat = new KeyGraph([{ start: 0, keys: new Float32Array(24).fill(1) }], 1);
    expect(flat.refine(0, 16)).toMatchObject({ start: 16, q: 0, seedQ: 0 });
    const zero = new KeyGraph([{ start: 0, keys: new Float32Array(24) }], 1);
    expect(zero.refine(0, 16)).toMatchObject({ start: 16, q: null });
  });

  it("matches a whole-passage search across scoring and paging seams", () => {
    const n = 1035,
      d = 4;
    const tokens = series(
      ...Array.from({ length: n }, (_, i) =>
        i === 0 ? null : i % 67 === 0 || [255, 256, 512, 1024, 1034].includes(i) ? 16 : 1,
      ),
    );
    const keys = Float32Array.from({ length: n * d }, (_, i) => Math.sin(i * 0.3) + Math.cos(i * 0.01));
    const dense = new KeyGraph([{ start: 0, keys }], d);
    const builder = new EpisodeBuilder(tokens, d);
    for (let start = 0; start < n; start += KEY_BLOCK)
      builder.add(keys.slice(start * d, (start + KEY_BLOCK) * d));
    const runs = builder.finish();
    for (const w of WINDOWS)
      for (const g of [1, 2]) {
        const b = thresholds(tokens, w);
        let last = 0,
          split = 0;
        const expected = [];
        for (let i = 0; i < n; i++) {
          if (crossing(tokens[i].surprise, b[i]) < g) continue;
          const gap = i - last;
          last = i;
          if (gap < 8) continue;
          const cut = dense.refine(split, i);
          expected.push([i, cut.start]);
          split = cut.start;
        }
        expect(runs[runKey(w, g)].map((b) => [b.seed, b.start])).toEqual(expected);
      }
  });

  it("preserves a single episode for passages with no eligible crossing", () => {
    const builder = new EpisodeBuilder(series(null, 0, 0, 7), 1);
    builder.add(new Float32Array(4));
    expect(Object.values(builder.finish())).toHaveLength(10);
    expect(Object.values(builder.runs).every((r) => r.length === 0)).toBe(true);
  });
});

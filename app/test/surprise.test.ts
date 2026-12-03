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
      expect(s.tokens.slice(1).every((t) => Number.isFinite(t.surprise) && t.surprise! >= 0)).toBe(true);
    });
    const shared = samples[0].tokens.findIndex((t) => t.text === ".");
    expect(samples[0].tokens.slice(0, shared + 1)).toEqual(samples[1].tokens.slice(0, shared + 1));
  });
});

import type { EpisodeRuns } from "./episodes";
import type { TokenPiece } from "@rewire/engine/src/token-text.ts";

export const MAX_TOKENS = 8192;
export const WINDOWS = [8, 16, 32, 64, 128] as const;
export const MAX_CHARS = 50000;
export const CONTEXT = 512;
export const OVERLAP = 256;

export type ScoredToken = TokenPiece & { id: number; surprise: number | null };
export type Measurement = {
  text: string;
  tokens: ScoredToken[];
  manifest: string;
  episodes: EpisodeRuns;
};
export type Update =
  | { kind: "status"; message: string }
  | { kind: "result"; measurement: Measurement }
  | { kind: "error"; message: string };

export const examples = [
  {
    name: "Two scenes",
    hint: "With a 16-token window and +1σ, compare the paragraph break with “porter” a sentence later.",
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
  {
    name: "The ferry key",
    hint: "Read the whole story once. Where would you put the moment a missing key becomes a rescue?",
    text: `At six every morning, Lena unlocked the ticket booth, counted the coins in the drawer, and set the brass ferry key on its hook. On Friday she counted the coins twice. The hook was empty. She checked the drawer under the receipt rolls and the pockets of yesterday's coat. Outside, the first passengers were lining up with their bicycles.

The man at the front of the queue took off one glove to check his watch. Lena knew his bicycle by the shopping bag tied over its torn saddle. Usually he bought his ticket without getting off. Today he put a foot on the ground and asked if there was anything he could do. She gave him a piece of chalk and asked him to put the departure time on the board. That bought her another minute.

Her phone rang. It was her father, calling from the slip across the river. He asked whether she could see the red canoe. She stepped onto the landing. A child was kneeling in the bow, holding a paddle too big for him. The current was taking him sideways under the footbridge.

For a moment she thought the child was waving. Then the paddle came down flat on the water, and she heard the hollow slap a little after she saw it. Her father was still talking. She put the phone on the counter without hanging up. From the little black speaker his voice went on asking whether she had heard him.

Lena ran past the ticket window. The boatman had already untied his skiff. She climbed in and pointed under the bridge, where the tip of the paddle kept flashing in the shade. When they came alongside, the boy handed her the paddle first, as if he had borrowed it and was bringing it back.

They brought the canoe back on a short rope. On the way the boy told Lena that the painter had been tied, he was sure of it. She thought he meant a man with a brush until he pointed to the wet rope at his feet. His grandfather had taught him the word. He was trying very hard to tell the story in the right order.

On the landing, the man with the covered saddle was holding the gate open. Someone had taken the chalk from him. Instead of a departure time the board said WAIT HERE. The passengers had put their bicycles against the rail to leave a path. Only when the boy was on the steps did Lena notice how cold her hands were.

By half past seven the boy was eating toast in the booth. His mother sat beside him with both hands around a paper cup. From the phone on the counter came the sound of gulls. Her father had left his own phone on the wall at the far slip. She picked hers up, said that everyone was safe, and waited until he came back to answer.

Lena opened the drawer to make change for the first crossing. There, caught in the fold of a roll of tickets, was the brass key. She left it there a moment longer.`,
  },
  {
    name: "Shift handover",
    hint: "Compare the change from routine checks to a freezer alarm with the return to deliveries.",
    text: `Morning handover, Thursday. The first delivery arrived at 06:20. We checked the seals, counted twelve crates and put the milk away. Two crates of peaches were soft on one side. I marked them for the kitchen and left a note on the invoice.

At 07:10 the freezer alarm sounded. The display read minus eight and the temperature was rising. Ana moved the ice cream to the spare freezer while I called maintenance. The engineer asked me to look behind the door. A strip of cardboard had caught under the seal. Once we pulled it free, the door closed properly. We wrote down the temperature every ten minutes until it was back in range.

The afternoon delivery is due at two. The driver has a new route and may come to the front entrance. Please leave the side gate open and the empty crates by the ramp. Ana has the signed invoice in her blue folder.`,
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

export type ReadingSettings = {
  window: number;
  compare: boolean;
  ceiling: number;
  gamma: number;
  view: "tokens" | "episodes";
  setView: (v: "tokens" | "episodes") => void;
};

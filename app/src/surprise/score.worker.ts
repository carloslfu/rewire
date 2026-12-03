/// <reference lib="webworker" />
import { getDevice } from "@rewire/engine/src/gpu.ts";
import { configOf, loadWeights, sha256, type Manifest } from "@rewire/engine/src/manifest.ts";
import { Model, RING } from "@rewire/engine/src/model.ts";
import { ChatTokenizer } from "@rewire/engine/src/tokenizer.ts";
import { ModelFiles } from "../live/files";
import { FULL, runUnits } from "../live/pace";
import release from "../live/release.json";
import { manifest_hash } from "../path/experiments.json";
import { CONTEXT, MAX_TOKENS, MAX_CHARS, OVERLAP, type ScoredToken, type Update } from "./data";

declare const self: DedicatedWorkerGlobalScope;
const post = (message: Update) => self.postMessage(message);
const status = (message: string) => post({ kind: "status", message });
const base = new URL(
  import.meta.env.VITE_WEIGHTS_URL ??
    `https://huggingface.co/${release.repository}/resolve/${release.revision}/`,
  self.location.origin,
);
if (!base.pathname.endsWith("/")) base.pathname += "/";

async function setup() {
  status("Checking WebGPU…");
  const device = await getDevice();
  device.addEventListener("uncapturederror", (event) =>
    post({ kind: "error", message: event.error.message }),
  );
  void device.lost.then(() =>
    post({ kind: "error", message: "The GPU disconnected. Try scoring again." }),
  );
  status("Opening the model and tokenizer…");
  const response = await fetch(new URL("manifest.json", base), { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Model manifest returned HTTP ${response.status}.`);
  const raw = await response.arrayBuffer();
  if ((await sha256(raw)) !== manifest_hash)
    throw new Error("The model files do not match the pinned release.");
  const manifest: Manifest = JSON.parse(new TextDecoder().decode(raw));
  const cache = await self.caches?.open("rewire-weights-v1").catch(() => null);
  const files = new ModelFiles(base.href, cache ?? null, { jsonVersion: manifest_hash });
  const [json, config] = await Promise.all([
    files.json("tokenizer.json"),
    files.json("tokenizer_config.json"),
  ]);
  const tokenizer = new ChatTokenizer(json.value, config.value, manifest.tokens, "");
  return { tokenizer, device, manifest, files };
}
let resources: ReturnType<typeof setup> | undefined;
let conversation: ReturnType<Model["conversation"]> | undefined;

async function score(text: string) {
  if (!text.trim() || text.length > MAX_CHARS)
    throw new Error(`Enter a passage of up to ${MAX_CHARS.toLocaleString("en-US")} characters.`);
  const { tokenizer, device, manifest, files } = await (resources ??= setup());
  const ids = tokenizer.plain(text);
  if (!ids.length || ids.length > MAX_TOKENS)
    throw new Error(
      `This passage has ${ids.length.toLocaleString("en-US")} tokens. The limit is ${MAX_TOKENS.toLocaleString("en-US")} per run.`,
    );
  const tokens: ScoredToken[] = ids.map((id) => ({ ...tokenizer.pieceData(id), id, surprise: null }));
  if (ids.length > 1) {
    if (!conversation) {
      let before = 0,
        last = -1;
      const weights = await loadWeights(device, manifest, async (file) => {
        const buffer = await files.file(file, (got) => {
          const pct = Math.floor((100 * (before + got)) / manifest.total_bytes);
          if (pct !== last) status(`Loading model weights · ${pct}%`);
          last = pct;
        });
        before += file.bytes;
        return buffer;
      });
      conversation = new Model(device, configOf(manifest, CONTEXT), weights.weights).conversation();
    }
    const c = conversation;
    c.rewind(0);
    let next = 1;
    while (next < ids.length) {
      if (c.length === CONTEXT) {
        c.rewind(0);
        c.read(ids.slice(next - OVERLAP, next - 1));
      }
      const count = Math.min(ids.length - next, CONTEXT - c.length);
      await runUnits({
        count,
        ring: RING,
        stale: () => false,
        pace: () => FULL,
        submit: (i) => c.compareStep(ids[next + i - 1], ids[next + i], i),
        take: async (i) => {
          const index = next + i;
          const result = await c.result(i);
          if (result.token !== ids[index] || !Number.isFinite(result.lp1) || result.lp1 > 0.00001)
            throw new Error("The GPU returned an invalid token score. Try another browser.");
          tokens[index].surprise = Math.max(0, -result.lp1);
          if (i % 8 === 0 || i === count - 1) status(`Scoring token ${index + 1} of ${ids.length}…`);
          return false;
        },
      });
      next += count;
    }
  }
  post({ kind: "result", measurement: { text, tokens, manifest: manifest_hash } });
}

let busy = false;
self.onmessage = async ({ data }: MessageEvent<string>) => {
  if (busy) return;
  busy = true;
  try {
    await score(data);
  } catch (e) {
    post({ kind: "error", message: e instanceof Error ? e.message : String(e) });
  } finally {
    busy = false;
  }
};

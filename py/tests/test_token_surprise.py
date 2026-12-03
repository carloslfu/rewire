"""Browser measurements against the independent PyTorch reference on the same quantized weights."""
import json
from pathlib import Path

import pytest
import torch

from rewire import chat, manifest
from rewire.conv import ARTIFACTS, ROOT
from rewire.ref import Cache, Changes, Model, rms


def reference_batches(model, ids, changes, capture_keys=False):
    # A 512-input context is replayed with its last 255 inputs before the next new input.
    # The row for input i predicts token i+1, even if input i+1 starts a new context.
    cache = Cache()
    i = 0
    while i < len(ids):
        if cache.length == 512:
            cache = Cache()
            model.run(torch.tensor([ids[i-255:i]]), cache, changes)
        count = min(48, 512-cache.length, len(ids)-i)
        cap = {} if capture_keys else None
        x = model.run(torch.tensor([ids[i:i+count]]), cache, changes, capture=cap)
        yield i, x[0], cap
        i += count


def test_browser_surprise_matches_teacher_forced_reference():
    fixture = ROOT / "app/src/surprise/examples.json"
    samples = json.loads(fixture.read_text())
    weight_dir = ARTIFACTS / "weights/gptqclip-g32-d4clip"
    if not (weight_dir / "manifest.json").exists():
        pytest.skip("requires the converted Rewire model weights")
    weights, _ = manifest.read(weight_dir, device="cpu")
    model = Model(weights, kv_half=True)
    changes = Changes.make({}, "cpu")
    with torch.no_grad():
        for sample in samples:
            ids = chat.plain(sample["text"])
            assert ids == [t["id"] for t in sample["tokens"]]
            values = []
            for i, x, _ in reference_batches(model, ids, changes):
                targets = ids[i+1:i+len(x)+1]
                if targets:
                    lp = torch.log_softmax(model.scores(x[:len(targets)], changes).float(), dim=-1)
                    values.append(-lp[torch.arange(len(targets)), targets])
            expected = torch.cat(values)
            actual = torch.tensor([t["surprise"] for t in sample["tokens"][1:]])
            torch.testing.assert_close(actual, expected, rtol=0, atol=0.01)


def test_episode_boundaries_match_dense_graph_of_real_qwen_keys():
    """Independent reference: explicit adjacency and null-model matrices, all public presets/settings."""
    import numpy as np
    from rewire.conv import HD, KVH

    weight_dir = ARTIFACTS / "weights/gptqclip-g32-d4clip"
    if not (weight_dir / "manifest.json").exists():
        pytest.skip("requires the converted Rewire model weights")
    weights, _ = manifest.read(weight_dir, device="cpu")
    model = Model(weights, kv_half=True)
    changes = Changes.make({}, "cpu")
    examples = json.loads((ROOT / "app/src/surprise/examples.json").read_text())
    with torch.no_grad():
        for sample in examples:
            tokens = sample["tokens"]
            ids = [t["id"] for t in tokens]
            batches = []
            for _, x, cap in reference_batches(model, ids, changes, capture_keys=True):
                keys = []
                for layer in range(20, len(cap["inter"])):
                    h = cap["inter"][layer]["h"]
                    raw = (h @ weights.mats()[layer]["k"].T).reshape(len(x), KVH, HD)
                    keys.append(rms(raw, weights.norms[layer]["k"]).reshape(len(x), -1))
                batches.append(torch.cat(keys, dim=-1))
            K = torch.cat(batches, dim=0).double()
            adjacency = (K @ K.T).numpy()
            for label, boundaries in sample["episodes"].items():
                window, gamma = map(int, label.split("/"))
                raw_previous = 0
                previous = 0
                expected = []
                for seed in range(3, len(tokens)):
                    history = [t["surprise"] for t in tokens[max(1, seed-window):seed]]
                    if tokens[seed]["surprise"] <= np.mean(history)+gamma*np.std(history, ddof=1):
                        continue
                    gap, raw_previous = seed-raw_previous, seed
                    if gap < 8:
                        continue
                    half = (seed-previous)//2
                    left = max(0, previous-half, seed-256)
                    right = min(len(ids), seed+half, seed+128)
                    graph = adjacency[left:right, left:right]
                    mass = graph.sum()
                    degree = graph.sum(axis=0)
                    modularity = (graph - np.outer(degree, degree)/mass)/(2*mass)
                    first = max(previous+8, left+1)
                    def quality(t):
                        cut = t-left
                        return modularity[:cut, :cut].sum() + modularity[cut:, cut:].sum()
                    start = max([seed, *range(first, seed)], key=quality)
                    expected.append((seed, start, quality(start), quality(seed), seed-first+1))
                    previous = start
                assert [(b["seed"], b["start"], b["choices"]) for b in boundaries] == [
                    (s, t, n) for s, t, _, _, n in expected]
                for b, (_, _, q, seed_q, _) in zip(boundaries, expected):
                    assert abs(b["q"]-q) < 2e-5
                    assert abs(b["seedQ"]-seed_q) < 2e-5

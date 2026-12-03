"""Browser measurements against the independent PyTorch reference on the same quantized weights."""
import json
from pathlib import Path

import pytest
import torch

from rewire import chat, manifest
from rewire.conv import ARTIFACTS, ROOT
from rewire.ref import Changes, Model, reply_logprobs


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
            expected = -reply_logprobs(model, ids[:1], ids[1:], changes)
            actual = torch.tensor([t["surprise"] for t in sample["tokens"][1:]])
            torch.testing.assert_close(actual, expected, rtol=0, atol=0.01)

"""Verify the exported CivicAI model math without retraining.

Reads frontend/public/models/civicai-image-model.json, checks the artifact shape,
and writes a deterministic feature/logit/probability fixture for the JavaScript
parity check in frontend/scripts/verify-model.mjs.

Usage: .\\.venv\\Scripts\\python.exe verify_model_math.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODEL = ROOT.parent / "frontend" / "public" / "models" / "civicai-image-model.json"
FIXTURE = ROOT / "model_math_fixture.json"


def main() -> None:
    model = json.loads(MODEL.read_text(encoding="utf-8"))
    count = int(model["feature_count"])
    coefficients = model["coefficients"]
    intercepts = model["intercepts"]
    assert len(coefficients) == 2, "expected two class rows"
    assert all(len(row) == count for row in coefficients), "coefficient width mismatch"
    assert len(intercepts) == 2, "expected two intercepts"

    features = [math.sin(i * 0.017) * 0.001 for i in range(count)]
    logits = [
        intercepts[index] + sum(coefficients[index][i] * features[i] for i in range(count))
        for index in range(2)
    ]
    maximum = max(logits)
    exponentials = [math.exp(value - maximum) for value in logits]
    total = sum(exponentials)
    probabilities = [value / total for value in exponentials]

    FIXTURE.write_text(
        json.dumps(
            {
                "feature_count": count,
                "features": features,
                "logits": logits,
                "probabilities": probabilities,
            },
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )
    print(f"Model math fixture written: {FIXTURE}")
    print(f"Classes: {', '.join(model['metadata']['classes'])}")
    print(f"Probabilities: {probabilities[0]:.9f}, {probabilities[1]:.9f}")


if __name__ == "__main__":
    main()

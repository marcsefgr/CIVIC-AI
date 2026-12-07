// Verify that the browser-side linear/softmax math matches the Python fixture.
// This checks the exported coefficients and inference formula, not image resizing
// or HOG parity (those still require a browser-level fixture).
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const model = JSON.parse(
  readFileSync(resolve(here, "../public/models/civicai-image-model.json"), "utf8"),
)
const fixture = JSON.parse(
  readFileSync(resolve(here, "../../ml/model_math_fixture.json"), "utf8"),
)

assert.equal(fixture.feature_count, model.feature_count, "feature count mismatch")
assert.equal(model.coefficients.length, 2, "expected two class rows")
assert.equal(model.intercepts.length, 2, "expected two intercepts")
assert.ok(
  model.coefficients.every((row) => row.length === model.feature_count),
  "coefficient width mismatch",
)

const logits = model.coefficients.map((row, index) => {
  let value = model.intercepts[index]
  for (let i = 0; i < row.length; i++) value += row[i] * fixture.features[i]
  return value
})
const maximum = Math.max(...logits)
const exponentials = logits.map((value) => Math.exp(value - maximum))
const total = exponentials.reduce((sum, value) => sum + value, 0)
const probabilities = exponentials.map((value) => value / total)

const close = (actual, expected, label) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${label}: expected ${expected}, got ${actual}`,
  )

logits.forEach((value, index) => close(value, fixture.logits[index], `logit ${index}`))
probabilities.forEach((value, index) =>
  close(value, fixture.probabilities[index], `probability ${index}`),
)

console.log("Model math parity: OK")
console.log(`Classes: ${model.metadata.classes.join(", ")}`)
console.log(`Probabilities: ${probabilities.map((value) => value.toFixed(9)).join(", ")}`)

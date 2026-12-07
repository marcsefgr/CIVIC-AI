export type ImageModelResult = {
  category: string | null
  score: number
  secondScore: number
  uncertain: boolean
}

type ImageModelArtifact = {
  metadata: {
    image_size: number
    confidence_threshold: number
    confidence_margin_threshold: number
    classes: string[]
  }
  coefficients: number[][]
  intercepts: number[]
}

let modelPromise: Promise<ImageModelArtifact> | null = null

function getModel() {
  if (!modelPromise) {
    modelPromise = fetch(`${import.meta.env.BASE_URL}models/civicai-image-model.json`, {
      credentials: "same-origin",
      cache: "no-cache",
    }).then(async (response) => {
      if (!response.ok) throw new Error("Image model could not be loaded.")
      return (await response.json()) as ImageModelArtifact
    })
  }
  return modelPromise
}

const CELL_SIZE = 8
const ORIENTATION_BINS = 9
const CELL_AREA = CELL_SIZE * CELL_SIZE

// numpy evaluates the training pipeline in float32:
//   rgb = uint8 / 255.0                       (float32 division)
//   luma = r * 0.2125 + g * 0.7154 + b * 0.0721  (float32, left to right)
// Rounding each operation keeps the browser bit-identical to skimage's input and
// prevents 1-ULP differences from flipping orientation bins on axis-aligned edges.
function toGrayscale(pixels: Uint8ClampedArray, size: number) {
  const grayscale = new Float32Array(size * size)
  for (let i = 0; i < grayscale.length; i++) {
    const p = i * 4
    const r = Math.fround(pixels[p] / 255)
    const g = Math.fround(pixels[p + 1] / 255)
    const b = Math.fround(pixels[p + 2] / 255)
    const rg = Math.fround(Math.fround(r * 0.2125) + Math.fround(g * 0.7154))
    grayscale[i] = Math.fround(rg + Math.fround(b * 0.0721))
  }
  return grayscale
}

function normalizeBlock(block: number[]) {
  let energy = 0
  for (const value of block) energy += value * value
  const norm = Math.sqrt(energy + 1e-10)
  for (let i = 0; i < block.length; i++) block[i] /= norm
}

// Mirrors scikit-image 0.25 `hog()` for pixels_per_cell=(8,8),
// cells_per_block=(2,2), orientations=9, L2-Hys. skimage does not interpolate:
// each pixel votes its whole magnitude into one cell and one orientation bin,
// only the border-normal gradient component is zero, cell histograms are
// divided by the cell area, and block normalisation uses sqrt(sum + 1e-10).
function extractHog(pixels: Uint8ClampedArray, size: number) {
  const cells = size / CELL_SIZE
  const grayscale = toGrayscale(pixels, size)
  const histograms = new Float64Array(cells * cells * ORIENTATION_BINS)

  for (let y = 0; y < size; y++) {
    const vertical = y > 0 && y < size - 1
    for (let x = 0; x < size; x++) {
      const horizontal = x > 0 && x < size - 1
      // skimage zeroes only the component normal to each border.
      const gx = horizontal
        ? Math.fround(grayscale[y * size + x + 1] - grayscale[y * size + x - 1])
        : 0
      const gy = vertical
        ? Math.fround(grayscale[(y + 1) * size + x] - grayscale[(y - 1) * size + x])
        : 0
      const magnitude = Math.hypot(gx, gy)
      if (magnitude === 0) continue
      const degrees = (Math.atan2(gy, gx) * 180) / Math.PI
      const angle = ((degrees % 180) + 180) % 180
      const bin = Math.min(
        ORIENTATION_BINS - 1,
        Math.floor((angle * ORIENTATION_BINS) / 180),
      )
      const cell = (Math.floor(y / CELL_SIZE) * cells + Math.floor(x / CELL_SIZE)) * ORIENTATION_BINS
      histograms[cell + bin] += magnitude
    }
  }
  for (let i = 0; i < histograms.length; i++) histograms[i] /= CELL_AREA

  const cellsPerBlock = 2
  const blocks = cells - cellsPerBlock + 1
  const features: number[] = []
  for (let blockY = 0; blockY < blocks; blockY++) {
    for (let blockX = 0; blockX < blocks; blockX++) {
      const block: number[] = []
      for (let cellY = 0; cellY < cellsPerBlock; cellY++) {
        for (let cellX = 0; cellX < cellsPerBlock; cellX++) {
          const start =
            ((blockY + cellY) * cells + blockX + cellX) * ORIENTATION_BINS
          for (let bin = 0; bin < ORIENTATION_BINS; bin++)
            block.push(histograms[start + bin])
        }
      }
      normalizeBlock(block)
      for (let i = 0; i < block.length; i++) block[i] = Math.min(block[i], 0.2)
      normalizeBlock(block)
      features.push(...block)
    }
  }
  return features
}

// Pillow's 8-bit resampler (ImagingResample, bilinear filter) quantises the
// normalised coefficients to 22 fractional bits and rounds the accumulated
// sum. Reproducing that here keeps the browser resize bit-compatible with
// Pillow's ImageOps.fit(..., BILINEAR) used by the training pipeline.
const PRECISION_BITS = 22
const PRECISION_SCALE = 2 ** PRECISION_BITS
const PRECISION_HALF = 2 ** (PRECISION_BITS - 1)

function resampleWeights(inSize: number, from: number, to: number, outSize: number) {
  const scale = (to - from) / outSize
  const filterscale = Math.max(scale, 1)
  const support = filterscale
  const starts: number[] = []
  const taps: number[][] = []
  for (let out = 0; out < outSize; out++) {
    const center = from + (out + 0.5) * scale
    let start = Math.trunc(center - support + 0.5)
    if (start < 0) start = 0
    let end = Math.trunc(center + support + 0.5)
    if (end > inSize) end = inSize
    const raw: number[] = []
    let sum = 0
    for (let index = start; index < end; index++) {
      const weight = Math.max(
        0,
        1 - Math.abs((index - center + 0.5) / filterscale),
      )
      raw.push(weight)
      sum += weight
    }
    const quantised = raw.map((weight) =>
      Math.trunc((sum === 0 ? 0 : weight / sum) * PRECISION_SCALE + 0.5),
    )
    starts.push(start)
    taps.push(quantised)
  }
  return { starts, taps }
}

function clip8(value: number) {
  return value < 0 ? 0 : value > 255 ? 255 : value
}

function resampleHorizontal(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  outWidth: number,
  weights: ReturnType<typeof resampleWeights>,
) {
  const output = new Uint8Array(outWidth * height * 3)
  for (let y = 0; y < height; y++) {
    const row = y * width * 4
    for (let outX = 0; outX < outWidth; outX++) {
      const start = weights.starts[outX]
      const taps = weights.taps[outX]
      let r = PRECISION_HALF
      let g = PRECISION_HALF
      let b = PRECISION_HALF
      for (let t = 0; t < taps.length; t++) {
        const index = row + (start + t) * 4
        r += source[index] * taps[t]
        g += source[index + 1] * taps[t]
        b += source[index + 2] * taps[t]
      }
      const base = (y * outWidth + outX) * 3
      output[base] = clip8(Math.trunc(r / PRECISION_SCALE))
      output[base + 1] = clip8(Math.trunc(g / PRECISION_SCALE))
      output[base + 2] = clip8(Math.trunc(b / PRECISION_SCALE))
    }
  }
  return output
}

function resampleVertical(
  source: Uint8Array,
  width: number,
  height: number,
  outHeight: number,
  weights: ReturnType<typeof resampleWeights>,
) {
  const output = new Uint8ClampedArray(width * outHeight * 4)
  for (let outY = 0; outY < outHeight; outY++) {
    const start = weights.starts[outY]
    const taps = weights.taps[outY]
    for (let x = 0; x < width; x++) {
      let r = PRECISION_HALF
      let g = PRECISION_HALF
      let b = PRECISION_HALF
      for (let t = 0; t < taps.length; t++) {
        const index = ((start + t) * width + x) * 3
        r += source[index] * taps[t]
        g += source[index + 1] * taps[t]
        b += source[index + 2] * taps[t]
      }
      const base = (outY * width + x) * 4
      output[base] = clip8(Math.trunc(r / PRECISION_SCALE))
      output[base + 1] = clip8(Math.trunc(g / PRECISION_SCALE))
      output[base + 2] = clip8(Math.trunc(b / PRECISION_SCALE))
      output[base + 3] = 255
    }
  }
  return output
}

// Equivalent to ImageOps.fit(image, (size, size), BILINEAR, centering=(0.5, 0.5)).
function fitResize(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  size: number,
) {
  const cropWidth = width >= height ? height : width
  const cropHeight = cropWidth
  const left = (width - cropWidth) / 2
  const top = (height - cropHeight) / 2
  const horizontal = resampleWeights(width, left, left + cropWidth, size)
  const vertical = resampleWeights(height, top, top + cropHeight, size)
  const intermediate = resampleHorizontal(pixels, width, height, size, horizontal)
  return resampleVertical(intermediate, size, height, size, vertical)
}

async function loadResizedPixels(photoUrl: string, size: number) {
  const response = await fetch(photoUrl, { credentials: "same-origin" })
  if (!response.ok) throw new Error("Report photo could not be loaded for image analysis.")
  const bitmap = await createImageBitmap(await response.blob())
  try {
    const canvas = document.createElement("canvas")
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext("2d", { willReadFrequently: true })
    if (!context) throw new Error("Image analysis is not supported in this browser.")
    context.drawImage(bitmap, 0, 0)
    const native = context.getImageData(0, 0, bitmap.width, bitmap.height).data
    return fitResize(native, bitmap.width, bitmap.height, size)
  } finally {
    bitmap.close()
  }
}

async function imageFeatures(photoUrl: string, size: number) {
  return extractHog(await loadResizedPixels(photoUrl, size), size)
}

export async function classifyReportPhoto(photoUrl: string): Promise<ImageModelResult> {
  const model = await getModel()
  const features = await imageFeatures(photoUrl, model.metadata.image_size)
  const logits = model.coefficients.map((row, index) => {
    let value = model.intercepts[index]
    for (let i = 0; i < row.length; i++) value += row[i] * features[i]
    return value
  })
  const maxLogit = Math.max(...logits)
  const exponentials = logits.map((value) => Math.exp(value - maxLogit))
  const total = exponentials.reduce((sum, value) => sum + value, 0)
  const scores = exponentials.map((value) => value / total)
  const ranked = scores
    .map((score, index) => ({ score, category: model.metadata.classes[index] }))
    .sort((a, b) => b.score - a.score)
  const best = ranked[0]
  const second = ranked[1]?.score ?? 0
  const uncertain =
    best.score < model.metadata.confidence_threshold ||
    best.score - second < model.metadata.confidence_margin_threshold
  return {
    category: uncertain ? null : best.category,
    score: best.score,
    secondScore: second,
    uncertain,
  }
}

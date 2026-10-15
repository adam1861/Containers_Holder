export type StereoPairSnapshot = {
  width: number;
  height: number;
  leftData: Uint8ClampedArray;
  rightData: Uint8ClampedArray;
  leftPreview: string;
  rightPreview: string;
  leftLabel: string;
  rightLabel: string;
  capturedAt: number;
};

export type StereoPointMatch = {
  xRight: number;
  disparityPx: number;
  confidence: number;
};

function luminance(data: Uint8ClampedArray, index: number) {
  return data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
}

export function matchRectifiedPoint(
  left: Uint8ClampedArray,
  right: Uint8ClampedArray,
  width: number,
  height: number,
  point: { x: number; y: number },
  maxDisparity: number,
  radius = 4,
): StereoPointMatch | null {
  const { x, y } = point;
  if (left.length !== right.length || left.length !== width * height * 4 ||
      x < radius || x >= width - radius || y < radius || y >= height - radius) return null;

  const disparityLimit = Math.min(Math.floor(maxDisparity), x - radius);
  if (disparityLimit < 1) return null;

  let sum = 0;
  let sumSquared = 0;
  let count = 0;
  for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
    for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
      const index = ((y + offsetY) * width + x + offsetX) * 4;
      const value = luminance(left, index);
      sum += value;
      sumSquared += value * value;
      count += 1;
    }
  }
  const textureVariance = sumSquared / count - (sum / count) ** 2;
  if (textureVariance < 20) return null;

  const candidates: Array<{ disparity: number; cost: number }> = [];
  for (let disparity = 1; disparity <= disparityLimit; disparity += 1) {
    let cost = 0;
    for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
      for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
        const leftIndex = ((y + offsetY) * width + x + offsetX) * 4;
        const rightIndex = ((y + offsetY) * width + x - disparity + offsetX) * 4;
        cost += Math.abs(luminance(left, leftIndex) - luminance(right, rightIndex));
      }
    }
    candidates.push({ disparity, cost: cost / count });
  }

  candidates.sort((a, b) => a.cost - b.cost);
  const best = candidates[0];
  if (!best) return null;
  const secondBest = candidates.find((candidate) => Math.abs(candidate.disparity - best.disparity) >= 3);
  const confidence = secondBest
    ? Math.max(0, Math.min(1, (secondBest.cost - best.cost) / (secondBest.cost + 1)))
    : 0;

  const costAt = (disparity: number) => candidates.find((candidate) => candidate.disparity === disparity)?.cost;
  const previousCost = costAt(best.disparity - 1);
  const nextCost = costAt(best.disparity + 1);
  let subpixelOffset = 0;
  if (previousCost !== undefined && nextCost !== undefined) {
    const denominator = previousCost - 2 * best.cost + nextCost;
    if (Math.abs(denominator) > 0.001) {
      subpixelOffset = Math.max(-0.5, Math.min(0.5, 0.5 * (previousCost - nextCost) / denominator));
    }
  }
  const disparityPx = best.disparity + subpixelOffset;
  return { xRight: x - disparityPx, disparityPx, confidence };
}

export function estimateDepthMm(focalLengthPx: number, baselineMm: number, disparityPx: number) {
  if (!Number.isFinite(focalLengthPx) || focalLengthPx <= 0 ||
      !Number.isFinite(baselineMm) || baselineMm <= 0 ||
      !Number.isFinite(disparityPx) || disparityPx <= 0) return null;
  return (focalLengthPx * baselineMm) / disparityPx;
}

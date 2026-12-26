// Client-side arithmetic vectors for the browser↔ingest parity check.
// Run by scripts/parity_vectors.py; prints JSON keyed by vector name.
import { filePoints, meanFilePoints, shrunkShare } from '../app/composables/useFilePoints'

const vectors: Array<[number | null, number | null, number | null, number | null]> = [
  [1, 0, 0, 10],
  [4, 0, 0, 50],
  [5, 1, 20, 20],
  [7, 2, 28.5714, 20],
  [5, 1, null, 20],
  [2, null, null, 50],
  [0, 0, 0, 10],
  [null, 0, 0, 10],
  [6, 1, 10.16, 10.1],
  [6, 1, 10.3, 10.06],
]

const out = {
  shrunk: [
    shrunkShare(1, 0, 10),
    shrunkShare(4, 0, 50),
    shrunkShare(5, 1, 20),
  ],
  filePoints: vectors.map(([insp, oos, rate, pooled]) => filePoints(insp, oos, rate, pooled)),
  mean: [
    meanFilePoints(2, -1),
    meanFilePoints(2, null),
    meanFilePoints(-2, -1.8),
    meanFilePoints(1.9, 2.1),
  ],
}

console.log(JSON.stringify(out))

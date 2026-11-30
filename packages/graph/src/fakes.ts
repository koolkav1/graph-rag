// Deterministic stand-ins for model calls, for tests and the end-to-end run
// over the invented example (D38). Never selectable through the environment.

import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from './providers.js';

const STOP = new Set(
  'a an and are as at be by for from has have in is it its of on or that the then this to was were when with'.split(
    ' ',
  ),
);

/** Bag of words hashed into a fixed number of dimensions: texts sharing words are close. */
export class HashingEmbedder implements EmbeddingProvider {
  readonly id: string;
  calls = 0;
  texts = 0;
  constructor(private readonly dimensions = 256) {
    this.id = `fake:hashing-${dimensions}`;
  }
  async embed(texts: string[]): Promise<number[][]> {
    this.calls++;
    this.texts += texts.length;
    return texts.map((t) => {
      const v = new Array<number>(this.dimensions).fill(0);
      for (const raw of t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
        if (STOP.has(raw) || raw.length < 2) continue;
        const word = raw.replace(/(ing|ed|es|s)$/, '');
        const h = createHash('sha256').update(word).digest();
        v[h.readUInt32BE(0) % this.dimensions] += h[4] & 1 ? 1 : -1;
      }
      const norm = Math.hypot(...v) || 1;
      return v.map((x) => x / norm);
    });
  }
}

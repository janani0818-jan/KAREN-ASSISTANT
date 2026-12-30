import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cosineSimilarity } from './semanticMemory.ts';

describe('Semantic memory similarity', () => {
  it('ranks identical-direction vectors above orthogonal vectors', () => {
    assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
    assert.ok(cosineSimilarity([0.8, 0.6], [1, 0]) > cosineSimilarity([0, 1], [1, 0]));
  });

  it('returns zero for invalid vector dimensions and zero magnitude', () => {
    assert.equal(cosineSimilarity([1, 0], [1]), 0);
    assert.equal(cosineSimilarity([0, 0], [1, 1]), 0);
  });
});

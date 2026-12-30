import { GoogleGenAI } from '@google/genai';
import type { MemoryItem } from '../src/types.ts';
import { isMemoryExpired } from '../src/lib/memoryManager.ts';
import { getMemoryEmbedding, getMemoryEncryptionStatus, listMemories, saveMemoryEmbedding } from './db.ts';

const EMBEDDING_MODEL = 'gemini-embedding-001';
const EMBEDDING_DIMENSIONS = 768;
const MAX_SEARCH_MEMORIES = 200;
const EMBEDDING_BATCH_SIZE = 64;

let cachedAi: GoogleGenAI | null = null;
let cachedApiKey = '';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured for semantic memory search.');
  }
  if (!cachedAi || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAi;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function embedTexts(texts: string[]): Promise<number[][]> {
  const response = await getAiClient().models.embedContent({
    model: EMBEDDING_MODEL,
    contents: texts,
    config: { outputDimensionality: EMBEDDING_DIMENSIONS },
  });
  const embeddings = response.embeddings?.map((entry) => entry.values ?? []);
  if (!embeddings || embeddings.length !== texts.length || embeddings.some((values) => values.length !== EMBEDDING_DIMENSIONS)) {
    throw new Error('Semantic memory embedding service returned an invalid response.');
  }
  return embeddings;
}

export interface SemanticMemoryMatch {
  memory: MemoryItem;
  similarity: number;
}

export async function searchSemanticMemories(
  query: string,
  options: { limit?: number; nowMs?: number } = {},
): Promise<SemanticMemoryMatch[]> {
  const cleanQuery = query.trim().slice(0, 500);
  if (!cleanQuery) return [];

  const nowMs = options.nowMs ?? Date.now();
  const memories = listMemories()
    .filter(
      (memory) =>
        !memory.deletedAt &&
        !isMemoryExpired(memory, nowMs) &&
        !memory.content.startsWith('[Encrypted memory') &&
        (!memory.encrypted || getMemoryEncryptionStatus().enabled),
    )
    .slice(0, MAX_SEARCH_MEMORIES);
  if (memories.length === 0) return [];

  const [queryEmbedding] = await embedTexts([cleanQuery]);
  const embeddingsById = new Map<string, number[]>();
  const missing: MemoryItem[] = [];
  for (const memory of memories) {
    const saved = getMemoryEmbedding(memory.id);
    if (saved?.memoryVersion === (memory.version ?? 1) && saved.values.length === EMBEDDING_DIMENSIONS) {
      embeddingsById.set(memory.id, saved.values);
    } else {
      missing.push(memory);
    }
  }

  for (let offset = 0; offset < missing.length; offset += EMBEDDING_BATCH_SIZE) {
    const batch = missing.slice(offset, offset + EMBEDDING_BATCH_SIZE);
    const vectors = await embedTexts(batch.map((memory) => memory.content));
    batch.forEach((memory, index) => {
      const values = vectors[index];
      saveMemoryEmbedding(memory.id, memory.version ?? 1, values);
      embeddingsById.set(memory.id, values);
    });
  }

  return memories
    .map((memory) => ({
      memory,
      similarity: cosineSimilarity(queryEmbedding, embeddingsById.get(memory.id) ?? []),
    }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, Math.max(1, Math.min(10, Math.floor(options.limit ?? 5))));
}

export { cosineSimilarity };

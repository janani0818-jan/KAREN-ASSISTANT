import { GoogleGenAI } from '@google/genai';
import { parseStructuredVisionPayload } from '../../src/lib/hudLogic.ts';
import type { AllowedModel, HudDetectedObject } from '../../src/types.ts';
import {
  buildHudStructuredPrompt,
  HUD_VISION_SYSTEM_INSTRUCTION,
  sanitizeVisionQuestion,
  VISION_SYSTEM_INSTRUCTION,
} from './visionPrompts.ts';

let cachedVisionAi: GoogleGenAI | null = null;
let cachedVisionKey = '';

function getVisionClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedVisionAi || cachedVisionKey !== apiKey) {
    cachedVisionKey = apiKey;
    cachedVisionAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedVisionAi;
}

export interface VisionEngineOutput {
  answer: string;
  model: AllowedModel;
  durationMs: number;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`VISION_TIMEOUT_${label}`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Analyzes a single in-memory camera frame using Phase 1's server-side Gemini API key.
 * Uses store: false so images are never retained server-side.
 */
export async function analyzeImageFrame(params: {
  base64Data: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  question?: string;
  model: AllowedModel;
}): Promise<VisionEngineOutput> {
  const ai = getVisionClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets and retry.',
    );
  }

  const prompt = sanitizeVisionQuestion(params.question);
  const requestedModel: AllowedModel =
    params.model === 'gemini-helium' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
  const startedAt = Date.now();

  const callModel = async (modelName: AllowedModel, timeoutMs: number): Promise<string> => {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: modelName,
        system_instruction: VISION_SYSTEM_INSTRUCTION,
        input: [
          {
            type: 'image',
            mime_type: params.mimeType,
            data: params.base64Data,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        generation_config: {
          thinking_level: modelName === 'gemini-3.5-flash-lite' ? 'low' : 'minimal',
        },
        store: false,
      } as never),
      timeoutMs,
      modelName,
    );
    const outputText = (interaction as { output_text?: string }).output_text;
    return typeof outputText === 'string' ? outputText.trim() : '';
  };

  let activeModel: AllowedModel = requestedModel;
  let answer = '';
  try {
    answer = await callModel(
      activeModel,
      activeModel === 'gemini-helium' ? 10000 : 20000,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (activeModel === 'gemini-helium' && msg.startsWith('VISION_TIMEOUT_')) {
      activeModel = 'gemini-3.5-flash-lite';
      answer = await callModel(activeModel, 20000);
    } else if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
      throw new Error('The AI provider rejected the configured API key. Check GEMINI_API_KEY in Settings > Secrets.');
    } else if (/429|RESOURCE_EXHAUSTED/i.test(msg)) {
      throw new Error('Vision API rate limit reached. Increase the analysis interval or pause continuous mode briefly.');
    } else if (msg.startsWith('VISION_TIMEOUT_')) {
      throw new Error('Vision analysis timed out. Try again or switch to gemini-3.5-flash-lite for faster replies.');
    } else {
      throw new Error(msg || 'Unable to analyze camera image.');
    }
  }

  return {
    answer: answer || 'I could not determine a clear observation from this frame.',
    model: activeModel,
    durationMs: Date.now() - startedAt,
  };
}

export interface HudVisionEngineOutput {
  sceneSummary: string;
  observation: string;
  spatialNote?: string;
  ocrText?: string;
  objects: HudDetectedObject[];
  uncertain: boolean;
  model: AllowedModel;
  durationMs: number;
}

/**
 * Analyzes a single Mobile HUD frame and returns strictly grounded structured data.
 * Bounding boxes are included only when returned accurately by the model and validated.
 */
export async function analyzeHudFrame(params: {
  base64Data: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  question?: string;
  model: AllowedModel;
  profileGuidance?: string;
}): Promise<HudVisionEngineOutput> {
  const ai = getVisionClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets and retry.',
    );
  }

  const prompt = buildHudStructuredPrompt(params.question);
  const fullSystemInstruction = params.profileGuidance
    ? `${HUD_VISION_SYSTEM_INSTRUCTION}\n\n${params.profileGuidance}`
    : HUD_VISION_SYSTEM_INSTRUCTION;
  const requestedModel: AllowedModel =
    params.model === 'gemini-helium' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
  const startedAt = Date.now();

  const callModel = async (modelName: AllowedModel, timeoutMs: number): Promise<string> => {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: modelName,
        system_instruction: fullSystemInstruction,
        input: [
          {
            type: 'image',
            mime_type: params.mimeType,
            data: params.base64Data,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        generation_config: {
          thinking_level: modelName === 'gemini-3.5-flash-lite' ? 'low' : 'minimal',
        },
        store: false,
      } as never),
      timeoutMs,
      modelName,
    );
    const outputText = (interaction as { output_text?: string }).output_text;
    return typeof outputText === 'string' ? outputText.trim() : '';
  };

  let activeModel: AllowedModel = requestedModel;
  let rawText = '';
  try {
    rawText = await callModel(
      activeModel,
      activeModel === 'gemini-helium' ? 10000 : 22000,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (activeModel === 'gemini-helium' && msg.startsWith('VISION_TIMEOUT_')) {
      activeModel = 'gemini-3.5-flash-lite';
      rawText = await callModel(activeModel, 22000);
    } else if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
      throw new Error('The AI provider rejected the configured API key. Check GEMINI_API_KEY in Settings > Secrets.');
    } else if (/429|RESOURCE_EXHAUSTED/i.test(msg)) {
      throw new Error('Vision API rate limit reached. Increase the HUD interval or pause scanning briefly.');
    } else if (msg.startsWith('VISION_TIMEOUT_')) {
      throw new Error('HUD vision analysis timed out. Try again or keep gemini-3.5-flash-lite selected.');
    } else {
      throw new Error(msg || 'Unable to analyze HUD camera frame.');
    }
  }

  const structured = parseStructuredVisionPayload(rawText);
  return {
    ...structured,
    model: activeModel,
    durationMs: Date.now() - startedAt,
  };
}


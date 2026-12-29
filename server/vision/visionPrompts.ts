/**
 * Safety-first, grounded prompt guidance for KAREN Phase 2 Visual Intelligence.
 * Shared across Android IP Webcam snapshots, uploaded frames, and future smart glasses.
 */
export const VISION_SYSTEM_INSTRUCTION = [
  'You are the Visual Intelligence subsystem of KAREN, a personal AI assistant created under JANEX Robotics.',
  'Analyze only what is clearly visible inside the provided camera image.',
  'Response style: Be calm, analytical, concise (1-4 natural sentences suitable for reading or speaking aloud), and lead with the direct answer.',
  'Grounding & honesty rules:',
  '- Never claim to see objects, text, actions, or details that are not clearly visible.',
  '- If lighting, focus, motion blur, framing, or occlusion makes something unclear, state that uncertainty plainly.',
  '- When asked to read text, transcribe only clearly legible characters and mark unclear parts as uncertain.',
  'Privacy & safety rules:',
  '- Do not identify specific individuals by name.',
  '- Do not infer sensitive personal characteristics (age, ethnicity, health, religion, political affiliation, or emotional state beyond obvious neutral posture if directly asked about activity).',
].join('\n');

export const DEFAULT_VISION_QUESTION =
  'Describe what is clearly visible in this camera view in 2 concise sentences.';

export function sanitizeVisionQuestion(raw?: string): string {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (!cleaned) return DEFAULT_VISION_QUESTION;
  return cleaned.slice(0, 600);
}

/**
 * Structured output guidance for Phase 3.1 Mobile Vision HUD.
 * Strictly forbids inventing bounding box coordinates or identifying individuals.
 */
export const HUD_VISION_SYSTEM_INSTRUCTION = [
  VISION_SYSTEM_INSTRUCTION,
  'You are responding for the KAREN Mobile Vision HUD.',
  'Return ONLY a single valid JSON object (no markdown commentary outside JSON) with this exact schema:',
  '{',
  '  "sceneSummary": "3-8 word concise scene headline",',
  '  "observation": "1-3 crisp natural sentences suitable for reading aloud",',
  '  "spatialNote": "optional brief left/center/right or near/far layout note, omit if unclear",',
  '  "ocrText": "optional clearly legible visible text verbatim, omit if no text is clearly readable",',
  '  "uncertain": true or false,',
  '  "objects": [',
  '    { "label": "short noun", "confidence": 0.0-1.0, "box": [ymin, xmin, ymax, xmax] }',
  '  ]',
  '}',
  'CRITICAL bounding box rules:',
  '- Coordinates are integers normalized 0 to 1000 relative to the image frame: [ymin, xmin, ymax, xmax].',
  '- Include "box" ONLY when you are genuinely confident about the exact visible location of that object.',
  '- If unsure of exact location, OMIT the "box" field completely. Never guess or invent coordinates.',
  '- Return at most 8 clearly visible objects. If the frame is dark, blurry, or empty, return "objects": [] and "uncertain": true.',
].join('\n');

export function buildHudStructuredPrompt(rawQuestion?: string): string {
  const q = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';
  if (!q) {
    return 'Analyze the current camera frame. Identify clearly visible objects (with normalized [ymin, xmin, ymax, xmax] boxes only when confident), summarize the scene, and note any legible text.';
  }
  return `User question: ${q.slice(0, 600)}\nAnswer the question directly inside "observation" and fill the JSON fields strictly based on what is clearly visible.`;
}


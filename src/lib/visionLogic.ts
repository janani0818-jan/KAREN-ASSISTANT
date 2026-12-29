export interface CameraUrlCheck {
  valid: boolean;
  normalized?: string;
  error?: string;
}

const BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
  '100.100.100.200',
]);

/**
 * Validates user-configured Android IP Webcam (or future smart-glasses) HTTP endpoints.
 * Permits local LAN IPv4 addresses (192.168.x.x, 10.x.x.x, 172.16-31.x.x) and standard hosts
 * while blocking unsafe schemes and cloud metadata endpoints.
 */
export function validateCameraUrl(rawUrl: string): CameraUrlCheck {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Enter your Android IP Webcam URL (e.g. http://192.168.1.25:8080/shot.jpg).' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format. Include http:// or https:// and the port.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only http:// and https:// camera endpoints are supported.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    return { valid: false, error: 'Camera URL is missing a hostname or IP address.' };
  }

  const unbracketed = host.replace(/^\[|\]$/g, '');
  const isBlockedMetadataIpv6 =
    unbracketed.startsWith('::ffff:169.254.') ||
    unbracketed.startsWith('::ffff:a9fe:') ||
    unbracketed.startsWith('0:0:0:0:0:ffff:169.254.') ||
    unbracketed.startsWith('0:0:0:0:0:ffff:a9fe:');

  if (BLOCKED_HOSTS.has(unbracketed) || unbracketed.startsWith('169.254.') || isBlockedMetadataIpv6) {
    return { valid: false, error: 'This network address is blocked for security reasons.' };
  }

  // Strip URL fragments so snapshots stay predictable
  parsed.hash = '';
  return { valid: true, normalized: parsed.toString() };
}

/**
 * Returns true when a URL points to a private local Wi-Fi / LAN address (RFC1918 or .local)
 * that a hosted cloud preview server cannot reach directly.
 */
export function isPrivateLanUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host.startsWith('192.168.') || host.startsWith('10.') || host.endsWith('.local')) {
      return true;
    }
    const m = host.match(/^172\.(\d{1,3})\./);
    if (m) {
      const second = Number(m[1]);
      if (second >= 16 && second <= 31) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Converts a base IP Webcam URL (e.g. http://192.168.1.25:8080) into its standard snapshot
 * endpoint (/shot.jpg) if no explicit image/video path was supplied.
 */
export function deriveSnapshotUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);
  const path = parsed.pathname.toLowerCase();

  if (path === '' || path === '/') {
    parsed.pathname = '/shot.jpg';
  } else if (path.endsWith('/video')) {
    // IP Webcam serves MJPEG on /video and single JPEG frames on /shot.jpg
    parsed.pathname = parsed.pathname.replace(/\/video\/?$/i, '/shot.jpg');
  }
  return parsed.toString();
}

/**
 * Masks credentials and query strings before displaying or surfacing camera host labels.
 */
export function formatSafeCameraLabel(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return 'Not configured';
  try {
    const parsed = new URL(trimmed);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return 'Invalid camera URL';
  }
}

/**
 * Clamps continuous visual analysis interval to safe bounds (3s minimum to prevent API floods).
 */
export function clampVisionIntervalSec(value: number): number {
  if (!Number.isFinite(value)) return 8;
  return Math.min(120, Math.max(3, Math.round(value)));
}

/**
 * Clamps snapshot HTTP timeout to safe bounds (1500ms to 15000ms).
 */
export function clampCameraTimeoutMs(value: number): number {
  if (!Number.isFinite(value)) return 5000;
  return Math.min(15000, Math.max(1500, Math.round(value)));
}

/**
 * Computes aspect-preserving resized image dimensions bounded to maxEdge pixels.
 */
export function computeResizedDimensions(
  width: number,
  height: number,
  maxEdge = 1024,
): { width: number; height: number; scaled: boolean } {
  if (width <= 0 || height <= 0) {
    return { width: 0, height: 0, scaled: false };
  }
  const longest = Math.max(width, height);
  if (longest <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height), scaled: false };
  }
  const ratio = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  };
}

/**
 * Returns true if the newly captured frame matches the previous analyzed frame hash
 * within the current continuous session (prevents unnecessary duplicate AI calls).
 */
export function shouldSkipDuplicateFrame(
  currentHash: string | null,
  lastAnalyzedHash: string | null,
  forceAnalyze: boolean,
): boolean {
  if (forceAnalyze) return false;
  if (!currentHash || !lastAnalyzedHash) return false;
  return currentHash === lastAnalyzedHash;
}

/**
 * Validates raw image magic bytes for JPEG, PNG, and WebP formats.
 */
export function detectImageMimeFromBytes(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export const VISION_QUESTION_PRESETS: Array<{ label: string; prompt: string }> = [
  { label: 'Describe scene', prompt: 'Describe what is visible in this scene clearly and concisely.' },
  { label: 'List objects', prompt: 'What objects are clearly visible in this image?' },
  { label: 'What is happening', prompt: 'What is happening in this image? Note anything uncertain.' },
  { label: 'Read visible text', prompt: 'Read any clearly visible text in this image. If text is blurry or unreadable, say so.' },
];

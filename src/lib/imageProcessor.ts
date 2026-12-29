import { computeResizedDimensions } from './visionLogic';

export interface ProcessedFrame {
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  bytes: number;
}

const MAX_INPUT_BYTES = 12 * 1024 * 1024;
const ALLOWED_UPLOAD_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Loads an image File, validates type/size, resizes it down to maxEdge using Canvas,
 * and returns a clean JPEG base64 payload in memory (never saved to disk).
 */
const ALLOWED_EXT_RE = /\.(jpe?g|png|webp)$/i;

/**
 * Loads an image File, validates type/size, resizes it down to maxEdge using Canvas,
 * and returns a clean JPEG base64 payload in memory (never saved to disk).
 */
export async function processImageFile(file: File, maxEdge = 1024, quality = 0.82): Promise<ProcessedFrame> {
  const mimeOk = ALLOWED_UPLOAD_TYPES.has(file.type) || (!file.type && ALLOWED_EXT_RE.test(file.name));
  if (!mimeOk) {
    throw new Error('Please choose a JPEG, PNG, or WebP image.');
  }
  if (file.size === 0 || file.size > MAX_INPUT_BYTES) {
    throw new Error('Image must be non-empty and under 12 MB.');
  }

  const dataUrl = await readBlobAsDataUrl(file);
  const img = await loadHtmlImage(dataUrl);
  return drawImageToJpeg(img, img.naturalWidth, img.naturalHeight, maxEdge, quality);
}

/**
 * Captures the current frame from an active HTMLVideoElement (browser webcam or smart-glasses feed),
 * resized cleanly in memory to JPEG.
 */
export function captureVideoFrame(video: HTMLVideoElement, maxEdge = 1024, quality = 0.8): ProcessedFrame {
  if (video.videoWidth <= 0 || video.videoHeight <= 0) {
    throw new Error('Camera video stream is not ready yet.');
  }
  return drawImageToJpeg(video, video.videoWidth, video.videoHeight, maxEdge, quality);
}

/**
 * Re-encodes an image data URL or remote snapshot blob down to maxEdge JPEG for low-latency vision analysis.
 */
export async function processImageBlob(blob: Blob, maxEdge = 1024, quality = 0.82): Promise<ProcessedFrame> {
  if (blob.size === 0) {
    throw new Error('Received an empty image frame.');
  }
  const dataUrl = await readBlobAsDataUrl(blob);
  const img = await loadHtmlImage(dataUrl);
  return drawImageToJpeg(img, img.naturalWidth, img.naturalHeight, maxEdge, quality);
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read image bytes.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image frame.'));
    img.src = src;
  });
}

function drawImageToJpeg(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxEdge: number,
  quality: number,
): ProcessedFrame {
  const { width, height } = computeResizedDimensions(srcWidth, srcHeight, maxEdge);
  if (width <= 0 || height <= 0) {
    throw new Error('Invalid image dimensions.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  ctx.drawImage(source, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
  const bytes = Math.floor((base64.length * 3) / 4);

  return {
    dataUrl,
    base64,
    mimeType: 'image/jpeg',
    width,
    height,
    bytes,
  };
}

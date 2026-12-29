import crypto from 'node:crypto';
import { detectImageMimeFromBytes, isPrivateLanUrl } from '../../src/lib/visionLogic.ts';

export interface RetrievedFrame {
  buffer: Buffer;
  base64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  bytes: number;
  sha256Short: string;
  fetchedAt: string;
  latencyMs: number;
}

const MAX_SNAPSHOT_BYTES = 6 * 1024 * 1024;

function formatCameraNetworkError(err: unknown, snapshotUrl: string): string {
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string | number; message?: string } };
  const code = String(e?.cause?.code ?? e?.code ?? '');
  const causeMsg = String(e?.cause?.message ?? e?.message ?? '');
  const isLan = isPrivateLanUrl(snapshotUrl);

  if (e?.name === 'AbortError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') {
    return isLan
      ? 'Camera request timed out. If you are using the cloud preview, it cannot reach private Wi-Fi IP addresses — run KAREN locally on your Windows 11 laptop, or use Browser camera / Upload image here.'
      : 'Camera request timed out. Confirm your phone and laptop are on the same Wi-Fi and IP Webcam is running.';
  }
  if (
    isLan &&
    (code === 'EHOSTUNREACH' ||
      code === 'ENETUNREACH' ||
      code === 'EPERM' ||
      code === 'EACCES' ||
      /request was cancelled/i.test(causeMsg))
  ) {
    return 'This cloud preview server cannot reach private Wi-Fi addresses (192.168.x.x / 10.x.x.x / 172.16-31.x.x). Run KAREN locally on your Windows 11 ARM64 laptop on the same Wi-Fi for direct Android IP Webcam access, or switch to Browser camera / Upload image here.';
  }
  if (code === 'ECONNREFUSED') {
    return 'Connection refused by the camera endpoint. Check that IP Webcam server is started and the port (usually 8080) matches.';
  }
  if (code === 'ECONNRESET') {
    return 'Connection was reset by the camera endpoint. Verify IP Webcam is still active and using /shot.jpg.';
  }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return 'Camera host is unreachable from this server. Confirm the phone and server share the same network.';
  }
  if (code === 'ENOTFOUND') {
    return 'Could not resolve the camera hostname. Verify the IP address shown inside IP Webcam.';
  }
  if (/CERT|SSL|TLS/i.test(code) || /certificate|ssl|tls/i.test(causeMsg)) {
    return 'Secure connection (HTTPS/TLS) failed. Android IP Webcam normally uses http:// (not https://) on local Wi-Fi.';
  }
  if (/request was cancelled/i.test(causeMsg)) {
    return 'The server environment blocked or cancelled the outbound camera request. Run KAREN locally on your laptop for direct Wi-Fi camera access.';
  }
  return 'Could not retrieve snapshot from the camera endpoint. Check Wi-Fi connectivity and the configured URL.';
}

/**
 * Fetches a single HTTP snapshot from an Android IP Webcam (or compatible smart-glasses endpoint)
 * with strict timeout, size cap, and image signature validation. Never writes images to disk
 * and never logs private camera URLs or image payloads.
 */
export async function fetchCameraSnapshot(
  snapshotUrl: string,
  timeoutMs: number,
): Promise<RetrievedFrame> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(snapshotUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8',
        'Cache-Control': 'no-cache',
      },
      redirect: 'manual',
    });

    if (response.status >= 300 && response.status < 400) {
      throw new Error('Camera endpoint returned a redirect. Point directly to the final snapshot URL (e.g. /shot.jpg).');
    }

    if (!response.ok) {
      throw new Error(`Camera endpoint returned HTTP ${response.status}. Confirm IP Webcam is active and serving snapshots.`);
    }

    const declaredLen = Number(response.headers.get('content-length') ?? '0');
    if (declaredLen > MAX_SNAPSHOT_BYTES) {
      throw new Error('Snapshot exceeds the 6 MB safety limit. Lower the camera resolution in IP Webcam settings.');
    }

    const arrayBuf = await response.arrayBuffer();
    if (arrayBuf.byteLength === 0) {
      throw new Error('Camera returned an empty snapshot.');
    }
    if (arrayBuf.byteLength > MAX_SNAPSHOT_BYTES) {
      throw new Error('Snapshot exceeds the 6 MB safety limit. Lower the camera resolution in IP Webcam settings.');
    }

    const uint8 = new Uint8Array(arrayBuf);
    const verifiedMime = detectImageMimeFromBytes(uint8);
    if (!verifiedMime) {
      throw new Error('Endpoint did not return a valid JPEG, PNG, or WebP image. For IP Webcam, try ending the URL with /shot.jpg.');
    }

    const buffer = Buffer.from(arrayBuf);
    const sha256Short = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);

    return {
      buffer,
      base64: buffer.toString('base64'),
      mimeType: verifiedMime,
      bytes: buffer.byteLength,
      sha256Short,
      fetchedAt: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    if (err instanceof Error && (err.message.startsWith('Camera ') || err.message.startsWith('Endpoint ') || err.message.startsWith('Snapshot '))) {
      throw err;
    }
    throw new Error(formatCameraNetworkError(err, snapshotUrl));
  } finally {
    clearTimeout(timer);
  }
}

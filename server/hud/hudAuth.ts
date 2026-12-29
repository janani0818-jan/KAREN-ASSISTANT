import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { getServerKeyValue, setServerKeyValue } from '../db.ts';

const HUD_TOKEN_DB_KEY = 'hud_pairing_token';

/**
 * Returns the active HUD pairing token (env var takes precedence over SQLite).
 * Returns null when pairing-token protection is disabled (local single-device mode).
 */
export function getActiveHudToken(): string | null {
  const envToken = process.env.KAREN_HUD_TOKEN?.trim();
  if (envToken) return envToken;
  const stored = getServerKeyValue(HUD_TOKEN_DB_KEY)?.trim();
  return stored ? stored : null;
}

export function isHudAuthEnabled(): boolean {
  return Boolean(getActiveHudToken());
}

export function getHudTokenPreview(): string | null {
  const token = getActiveHudToken();
  if (!token) return null;
  if (token.length <= 6) return '••••••';
  return `${token.slice(0, 4)}…${token.slice(-4)}`;
}

export function rotateHudPairingToken(): string {
  const token = crypto.randomBytes(18).toString('base64url');
  setServerKeyValue(HUD_TOKEN_DB_KEY, token);
  return token;
}

export function clearHudPairingToken(): boolean {
  if (process.env.KAREN_HUD_TOKEN?.trim()) {
    return false;
  }
  setServerKeyValue(HUD_TOKEN_DB_KEY, '');
  return true;
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Validates a provided candidate token against the active HUD pairing token.
 * Always passes when pairing-token protection is disabled.
 */
export function verifyHudToken(candidate: string | null | undefined): boolean {
  const active = getActiveHudToken();
  if (!active) return true;
  if (!candidate || typeof candidate !== 'string') return false;
  return timingSafeMatch(candidate.trim(), active);
}

export function extractBearerOrQueryToken(req: IncomingMessage): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const hudHeader = req.headers['x-karen-hud-token'];
  if (typeof hudHeader === 'string' && hudHeader.trim()) {
    return hudHeader.trim();
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const queryToken = parsed.searchParams.get('token');
      if (queryToken) return queryToken.trim();
    } catch {
      return null;
    }
  }
  return null;
}

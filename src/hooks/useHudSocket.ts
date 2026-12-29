import { useCallback, useEffect, useRef, useState } from 'react';
import { buildHudWsUrl } from '../lib/hudLogic';
import type { HudVisionResult, HudWsConnectionState, HudWsMessage } from '../types';

interface UseHudSocketOptions {
  enabled: boolean;
  serverBaseUrl: string;
  token: string;
  onAnalysis?: (result: HudVisionResult) => void;
  onPrivacyShutdown?: (message: string) => void;
  onServerError?: (message: string) => void;
}

/**
 * Maintains a real WebSocket link to KAREN's /ws/hud endpoint with exponential backoff
 * auto-reconnect, ping heartbeat, and idempotent event dispatch.
 */
export function useHudSocket({
  enabled,
  serverBaseUrl,
  token,
  onAnalysis,
  onPrivacyShutdown,
  onServerError,
}: UseHudSocketOptions) {
  const [wsState, setWsState] = useState<HudWsConnectionState>('disconnected');
  const [serverInFlight, setServerInFlight] = useState(false);
  const [serverPaused, setServerPaused] = useState(false);
  const [privacyLocked, setPrivacyLocked] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [connectedClients, setConnectedClients] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const lastAnalysisIdRef = useRef<string | null>(null);

  const callbacksRef = useRef({ onAnalysis, onPrivacyShutdown, onServerError });
  useEffect(() => {
    callbacksRef.current = { onAnalysis, onPrivacyShutdown, onServerError };
  }, [onAnalysis, onPrivacyShutdown, onServerError]);

  const cleanup = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.onerror = null;
      wsRef.current.onmessage = null;
      wsRef.current.onopen = null;
      try {
        wsRef.current.close();
      } catch {
        // ignore close errors
      }
      wsRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      cleanup();
      setWsState('disconnected');
      return;
    }

    let disposed = false;

    const connect = () => {
      if (disposed) return;
      cleanup();
      setWsState('connecting');

      let url: string;
      try {
        url = buildHudWsUrl(serverBaseUrl, '/ws/hud', token, window.location.origin);
      } catch {
        setWsState('error');
        return;
      }

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        attemptRef.current = 0;
        setWsState('connected');
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'hud:ping' }));
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(event.data)) as HudWsMessage;
          const payload = msg.payload;
          if (msg.type === 'hud:init' || msg.type === 'hud:status') {
            if (typeof payload?.inFlight === 'boolean') setServerInFlight(payload.inFlight);
            if (typeof payload?.paused === 'boolean') setServerPaused(payload.paused);
            if (typeof payload?.privacyLocked === 'boolean') setPrivacyLocked(payload.privacyLocked);
            if (typeof payload?.authEnabled === 'boolean') setAuthEnabled(payload.authEnabled);
            if (typeof payload?.connectedClients === 'number') setConnectedClients(payload.connectedClients);
          } else if (msg.type === 'hud:analysis' && payload?.analysis) {
            // Idempotent check to prevent duplicate updates when sender also receives WS echo
            if (lastAnalysisIdRef.current !== payload.analysis.id) {
              lastAnalysisIdRef.current = payload.analysis.id;
              callbacksRef.current.onAnalysis?.(payload.analysis);
            }
          } else if (msg.type === 'hud:privacy_shutdown') {
            setServerPaused(true);
            setPrivacyLocked(true);
            setServerInFlight(false);
            callbacksRef.current.onPrivacyShutdown?.(
              payload?.message ?? 'Privacy shutdown triggered.',
            );
          } else if (msg.type === 'hud:error' && payload?.message) {
            callbacksRef.current.onServerError?.(payload.message);
          }
        } catch {
          // ignore non-JSON frames
        }
      };

      ws.onerror = () => {
        if (disposed) return;
        setWsState('error');
      };

      ws.onclose = (ev) => {
        if (disposed) return;
        if (pingTimerRef.current !== null) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        // Code 1006 right after opening with no prior connect often indicates 401 token rejection
        if (ev.code === 1008 || ev.code === 4401) {
          setWsState('auth_required');
          return;
        }
        setWsState('disconnected');
        const delayMs = Math.min(12000, 1000 * Math.pow(1.6, attemptRef.current));
        attemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delayMs);
      };
    };

    connect();

    return () => {
      disposed = true;
      cleanup();
    };
  }, [cleanup, enabled, serverBaseUrl, token]);

  return {
    wsState,
    serverInFlight,
    serverPaused,
    privacyLocked,
    authEnabled,
    connectedClients,
  };
}

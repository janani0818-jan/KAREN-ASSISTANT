import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { HudVisionResult, HudWsMessage } from '../../src/types.ts';
import { extractBearerOrQueryToken, isHudAuthEnabled, verifyHudToken } from './hudAuth.ts';

export const HUD_WS_PATH = '/ws/hud';

interface HeartbeatSocket extends WebSocket {
  isAlive?: boolean;
}

/**
 * Real-time WebSocket hub for Phase 3.1 Mobile Vision HUD.
 * Runs in noServer mode attached strictly to /ws/hud so it never collides with Vite middleware upgrades.
 */
export class HudWsHub {
  private readonly wss = new WebSocketServer({ noServer: true });
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private stateSnapshotProvider: (() => {
    inFlight: boolean;
    paused: boolean;
    privacyLocked: boolean;
  }) | null = null;

  attach(
    server: Server,
    getStateSnapshot: () => { inFlight: boolean; paused: boolean; privacyLocked: boolean },
  ): void {
    this.stateSnapshotProvider = getStateSnapshot;

    server.on('upgrade', (req: IncomingMessage, socket, head) => {
      let pathname = '';
      try {
        pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      } catch {
        return;
      }
      if (pathname !== HUD_WS_PATH) {
        return;
      }

      const token = extractBearerOrQueryToken(req);
      if (!verifyHudToken(token)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Type: text/plain\r\n\r\nHUD token required\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    });

    this.wss.on('connection', (rawWs: WebSocket) => {
      const ws = rawWs as HeartbeatSocket;
      ws.isAlive = true;

      ws.on('pong', () => {
        ws.isAlive = true;
      });

      ws.on('message', (data) => {
        try {
          const text = typeof data === 'string' ? data : data.toString('utf8');
          const parsed = JSON.parse(text) as { type?: string };
          if (parsed?.type === 'hud:ping') {
            this.send(ws, { type: 'hud:pong', timestamp: new Date().toISOString() });
          }
        } catch {
          // Ignore malformed client frames gracefully
        }
      });

      ws.on('close', () => {
        this.broadcastClientCount();
      });

      ws.on('error', () => {
        // Prevent uncaught socket errors from crashing the server process
      });

      const snap = this.stateSnapshotProvider?.() ?? {
        inFlight: false,
        paused: false,
        privacyLocked: false,
      };
      this.send(ws, {
        type: 'hud:init',
        timestamp: new Date().toISOString(),
        payload: {
          ...snap,
          authEnabled: isHudAuthEnabled(),
          connectedClients: this.getClientCount(),
        },
      });
      this.broadcastClientCount();
    });

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.wss.clients) {
        const ws = client as HeartbeatSocket;
        if (ws.isAlive === false) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        try {
          ws.ping();
        } catch {
          ws.terminate();
        }
      }
    }, 25000);
  }

  getClientCount(): number {
    let count = 0;
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) count += 1;
    }
    return count;
  }

  private send(ws: WebSocket, message: HudWsMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  broadcast(message: HudWsMessage): void {
    const serialized = JSON.stringify(message);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  }

  broadcastStatus(state: { inFlight: boolean; paused: boolean; privacyLocked: boolean }): void {
    this.broadcast({
      type: 'hud:status',
      timestamp: new Date().toISOString(),
      payload: {
        ...state,
        authEnabled: isHudAuthEnabled(),
        connectedClients: this.getClientCount(),
      },
    });
  }

  broadcastClientCount(): void {
    const snap = this.stateSnapshotProvider?.();
    if (!snap) return;
    this.broadcastStatus(snap);
  }

  broadcastAnalysis(analysis: HudVisionResult): void {
    this.broadcast({
      type: 'hud:analysis',
      timestamp: new Date().toISOString(),
      payload: { analysis },
    });
  }

  broadcastError(message: string): void {
    this.broadcast({
      type: 'hud:error',
      timestamp: new Date().toISOString(),
      payload: { message },
    });
  }

  broadcastPrivacyShutdown(): void {
    this.broadcast({
      type: 'hud:privacy_shutdown',
      timestamp: new Date().toISOString(),
      payload: {
        inFlight: false,
        paused: true,
        privacyLocked: true,
        message: 'Privacy shutdown active. Camera and frame transmission halted.',
      },
    });
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.wss.close();
  }
}

export const hudWsHub = new HudWsHub();

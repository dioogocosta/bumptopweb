/**
 * Cliente WebSocket compartilhado para salas multiplayer em tempo real (Durable Objects),
 * com medição de RTT / clockOffset, reconciliação por sequência, buffer de interpolação
 * e fallback automático para HTTP polling quando o WebSocket não estiver disponível.
 */

export type TransportMode = 'websocket' | 'http-fallback' | 'connecting';

export interface RealtimeMetrics {
  mode: TransportMode;
  connected: boolean;
  rttMs: number;
  p95RttMs: number;
  clockOffsetMs: number;
  txHz: number;
  rxHz: number;
  txBytesPerSec: number;
  rxBytesPerSec: number;
  reconnectCount: number;
  lastPropagationMs: number;
}

export interface InterpSample {
  ts: number;
  x: number;
  z: number;
  yaw: number;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Buffer temporal de interpolação (50–100 ms) para suavizar movimentos remotos em 60 FPS
 * mesmo com pacotes chegando a 20–30 Hz ou com jitter de rede.
 */
export class InterpolationBuffer {
  private samples: InterpSample[] = [];
  private delayMs: number;

  constructor(delayMs = 70) {
    this.delayMs = delayMs;
  }

  setDelayMs(ms: number): void {
    this.delayMs = Math.max(30, Math.min(250, ms));
  }

  push(sample: InterpSample): void {
    const last = this.samples[this.samples.length - 1];
    if (last && sample.ts < last.ts) {
      // Descarta pacote fora de ordem para evitar retrocesso visual
      return;
    }
    if (last && sample.ts === last.ts) {
      this.samples[this.samples.length - 1] = sample;
    } else {
      this.samples.push(sample);
    }
    if (this.samples.length > 24) {
      this.samples.shift();
    }
  }

  sample(serverNowMs: number): { x: number; z: number; yaw: number } | null {
    if (this.samples.length === 0) return null;
    if (this.samples.length === 1) {
      const s = this.samples[0]!;
      return { x: s.x, z: s.z, yaw: s.yaw };
    }

    const renderTs = serverNowMs - this.delayMs;

    // Remove amostras antigas mantendo pelo menos 1 anterior ao renderTs
    while (this.samples.length >= 3 && this.samples[1]!.ts <= renderTs) {
      this.samples.shift();
    }

    const older = this.samples[0]!;
    const newer = this.samples[1];
    if (!newer || renderTs <= older.ts) {
      return { x: older.x, z: older.z, yaw: older.yaw };
    }
    if (renderTs >= newer.ts) {
      // Pequena extrapolação limitada a 80ms para evitar saltos em micro-jitter
      const last = this.samples[this.samples.length - 1]!;
      return { x: last.x, z: last.z, yaw: last.yaw };
    }

    const span = newer.ts - older.ts;
    const t = span > 0 ? Math.max(0, Math.min(1, (renderTs - older.ts) / span)) : 1;
    return {
      x: older.x + (newer.x - older.x) * t,
      z: older.z + (newer.z - older.z) * t,
      yaw: lerpAngle(older.yaw, newer.yaw, t),
    };
  }

  clear(): void {
    this.samples = [];
  }
}

export function resolveRealtimeWsBaseUrl(): string | null {
  try {
    const win = window as unknown as { __BUMPTOP_WS_URL__?: string };
    if (typeof win.__BUMPTOP_WS_URL__ === 'string' && win.__BUMPTOP_WS_URL__.trim()) {
      return win.__BUMPTOP_WS_URL__.trim();
    }
    const stored = localStorage.getItem('bumptop.realtimeWsUrl');
    if (stored && stored.trim()) return stored.trim();
  } catch {
    // ignore
  }
  const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_REALTIME_WS_URL;
  return envUrl && envUrl.trim() ? envUrl.trim() : null;
}

export interface RealtimeClientOptions {
  game: 'kanban' | 'tron';
  code: string;
  clientId: string;
  userId: string;
  nickname: string;
  charId?: string;
  voiceEnabled?: boolean;
  hostUserId?: string;
  taigaToken?: string | null;
  wsBaseUrl?: string | null;
  onSnapshot: (room: Record<string, unknown>, seq: number, serverNow: number) => void;
  onDelta: (delta: Record<string, unknown>) => void;
  onVoice?: (chunk: { id: string; userId: string; nickname: string; dataUrl: string; createdAt: number }) => void;
  onModeChange?: (mode: TransportMode) => void;
}

export class RealtimeRoomClient {
  private opts: RealtimeClientOptions;
  private ws: WebSocket | null = null;
  private disposed = false;
  private mode: TransportMode = 'http-fallback';
  private reconnectTimer = 0;
  private pingTimer = 0;
  private backoffMs = 300;
  private reconnectCount = 0;
  private msgSeq = 0;
  private lastServerSeq = 0;

  private rttSamples: number[] = [];
  private rttMs = 0;
  private p95RttMs = 0;
  private clockOffsetMs = 0;
  private lastPropagationMs = 0;

  // Contadores de janela de 1 segundo
  private txCount = 0;
  private rxCount = 0;
  private txBytes = 0;
  private rxBytes = 0;
  private txHz = 0;
  private rxHz = 0;
  private txBytesPerSec = 0;
  private rxBytesPerSec = 0;
  private rateTimer = 0;

  // Cache do último delta enviado para evitar reenvio sem mudança
  private lastSentMove = { x: NaN, z: NaN, yaw: NaN, carry: '' as string | null, charId: '' };

  constructor(opts: RealtimeClientOptions) {
    this.opts = opts;
    this.rateTimer = window.setInterval(() => {
      this.txHz = this.txCount;
      this.rxHz = this.rxCount;
      this.txBytesPerSec = this.txBytes;
      this.rxBytesPerSec = this.rxBytes;
      this.txCount = 0;
      this.rxCount = 0;
      this.txBytes = 0;
      this.rxBytes = 0;
    }, 1000);
  }

  connect(): void {
    if (this.disposed) return;
    const base = this.opts.wsBaseUrl !== undefined ? this.opts.wsBaseUrl : resolveRealtimeWsBaseUrl();
    if (!base || typeof WebSocket === 'undefined') {
      this.setMode('http-fallback');
      return;
    }

    this.setMode('connecting');
    const url = new URL(base.startsWith('ws') ? base : `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${base}`);
    if (!url.pathname.endsWith('/ws')) {
      url.pathname = `${url.pathname.replace(/\/$/, '')}/ws`;
    }
    url.searchParams.set('game', this.opts.game);
    url.searchParams.set('code', this.opts.code);
    url.searchParams.set('clientId', this.opts.clientId);
    url.searchParams.set('uid', this.opts.userId);
    url.searchParams.set('nick', this.opts.nickname);
    if (this.opts.charId) url.searchParams.set('charId', this.opts.charId);
    if (this.opts.voiceEnabled !== undefined) url.searchParams.set('voice', this.opts.voiceEnabled ? '1' : '0');
    if (this.opts.hostUserId) url.searchParams.set('hostUserId', this.opts.hostUserId);
    if (this.opts.taigaToken) url.searchParams.set('token', this.opts.taigaToken);

    let opened = false;
    const ws = new WebSocket(url.toString());
    this.ws = ws;

    // Timeout rápido de conexão: se falhar em 1.6s, ativa fallback HTTP sem travar o jogador
    const connectTimeout = window.setTimeout(() => {
      if (!opened && !this.disposed && this.ws === ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        this.setMode('http-fallback');
      }
    }, 1600);

    ws.onopen = () => {
      window.clearTimeout(connectTimeout);
      if (this.disposed) {
        ws.close();
        return;
      }
      opened = true;
      this.backoffMs = 300;
      this.setMode('websocket');
      this.sendRaw({ t: 'ping', c: Date.now() });
      this.pingTimer = window.setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.sendRaw({ t: 'ping', c: Date.now() });
        }
      }, 2000);
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      this.rxCount += 1;
      this.rxBytes += ev.data.length;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const t = String(msg.t || '');
      if (t === 'pong') {
        const clientSent = Number(msg.c || 0);
        const serverTs = Number(msg.s || 0);
        const now = Date.now();
        if (clientSent > 0 && serverTs > 0) {
          const rtt = Math.max(1, now - clientSent);
          this.rttSamples.push(rtt);
          if (this.rttSamples.length > 40) this.rttSamples.shift();
          this.rttMs = Math.round(
            this.rttSamples.reduce((a, b) => a + b, 0) / this.rttSamples.length,
          );
          const sorted = [...this.rttSamples].sort((a, b) => a - b);
          this.p95RttMs = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? this.rttMs;
          this.clockOffsetMs = serverTs + rtt / 2 - now;
        }
        return;
      }

      const serverTs = Number(msg.s || 0);
      if (serverTs > 0) {
        const estLocalOfServer = serverTs - this.clockOffsetMs;
        this.lastPropagationMs = Math.max(0, Math.round(Date.now() - estLocalOfServer));
      }

      if (t === 'snap' && msg.room && typeof msg.room === 'object') {
        const seq = Number(msg.seq || 0);
        if (seq > 0 && seq < this.lastServerSeq) return;
        if (seq > this.lastServerSeq) this.lastServerSeq = seq;
        this.opts.onSnapshot(msg.room as Record<string, unknown>, seq, serverTs || this.getServerNow());
        return;
      }

      if (t === 'd' || t === 'td') {
        const seq = Number(msg.seq || 0);
        if (seq > 0 && seq <= this.lastServerSeq) return;
        if (seq > this.lastServerSeq) this.lastServerSeq = seq;
        this.opts.onDelta(msg);
        return;
      }

      if (t === 'v' && msg.chunk && typeof msg.chunk === 'object') {
        this.opts.onVoice?.(
          msg.chunk as { id: string; userId: string; nickname: string; dataUrl: string; createdAt: number },
        );
      }
    };

    ws.onclose = () => {
      window.clearTimeout(connectTimeout);
      window.clearInterval(this.pingTimer);
      if (this.ws === ws) this.ws = null;
      if (this.disposed) return;
      this.setMode('http-fallback');
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose tratará o fallback e reconexão
    };
  }

  private setMode(next: TransportMode): void {
    if (this.mode === next) return;
    this.mode = next;
    this.opts.onModeChange?.(next);
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(5000, Math.round(this.backoffMs * 1.6));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = 0;
      if (this.disposed) return;
      this.reconnectCount += 1;
      this.connect();
    }, delay);
  }

  isWsOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN && this.mode === 'websocket';
  }

  getServerNow(): number {
    return Date.now() + this.clockOffsetMs;
  }

  getMetrics(): RealtimeMetrics {
    return {
      mode: this.mode,
      connected: this.isWsOpen(),
      rttMs: this.rttMs,
      p95RttMs: this.p95RttMs,
      clockOffsetMs: Math.round(this.clockOffsetMs),
      txHz: this.txHz,
      rxHz: this.rxHz,
      txBytesPerSec: this.txBytesPerSec,
      rxBytesPerSec: this.rxBytesPerSec,
      reconnectCount: this.reconnectCount,
      lastPropagationMs: this.lastPropagationMs,
    };
  }

  /** Registra tráfego HTTP fallback quando o WS não está ativo, mantendo métricas precisas. */
  recordHttpTraffic(txBytes: number, rxBytes: number, rttMs: number): void {
    this.txCount += 1;
    this.rxCount += 1;
    this.txBytes += txBytes;
    this.rxBytes += rxBytes;
    const r = Math.max(1, Math.round(rttMs));
    this.rttSamples.push(r);
    if (this.rttSamples.length > 40) this.rttSamples.shift();
    this.rttMs = Math.round(this.rttSamples.reduce((a, b) => a + b, 0) / this.rttSamples.length);
    const sorted = [...this.rttSamples].sort((a, b) => a - b);
    this.p95RttMs = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? this.rttMs;
    this.lastPropagationMs = this.rttMs;
  }

  private sendRaw(obj: Record<string, unknown>): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    const json = JSON.stringify(obj);
    this.ws.send(json);
    this.txCount += 1;
    this.txBytes += json.length;
    return true;
  }

  sendMoveDelta(p: {
    x: number;
    z: number;
    yaw: number;
    carryingCardId: string | null;
    characterId: string;
    speaking?: boolean;
  }): boolean {
    const qx = Math.round(p.x * 100) / 100;
    const qz = Math.round(p.z * 100) / 100;
    const qyaw = Math.round(p.yaw * 100) / 100;
    const changed =
      Math.abs(qx - this.lastSentMove.x) > 0.005 ||
      Math.abs(qz - this.lastSentMove.z) > 0.005 ||
      Math.abs(qyaw - this.lastSentMove.yaw) > 0.01 ||
      p.carryingCardId !== this.lastSentMove.carry ||
      p.characterId !== this.lastSentMove.charId ||
      p.speaking === true;
    if (!changed) return true;
    this.lastSentMove = { x: qx, z: qz, yaw: qyaw, carry: p.carryingCardId, charId: p.characterId };
    return this.sendRaw({
      t: 'm',
      x: qx,
      z: qz,
      yaw: qyaw,
      carry: p.carryingCardId,
      charId: p.characterId,
      spk: p.speaking ? true : undefined,
    });
  }

  sendTronMove(p: {
    x: number;
    z: number;
    dir: number;
    alive: boolean;
    score: number;
    trailActive: boolean;
    baseSegIdx: number;
    newSegs: Array<{ x1: number; z1: number; x2: number; z2: number }>;
    round: number;
    matchGen: number;
  }): boolean {
    return this.sendRaw({
      t: 'tm',
      x: Math.round(p.x * 100) / 100,
      z: Math.round(p.z * 100) / 100,
      dir: p.dir,
      alive: p.alive,
      score: p.score,
      trailActive: p.trailActive,
      baseSegIdx: p.baseSegIdx,
      newSegs: p.newSegs.map((s) => ({
        x1: Math.round(s.x1 * 100) / 100,
        z1: Math.round(s.z1 * 100) / 100,
        x2: Math.round(s.x2 * 100) / 100,
        z2: Math.round(s.z2 * 100) / 100,
      })),
      round: p.round,
      matchGen: p.matchGen,
    });
  }

  sendAction(
    type: 'place' | 'start' | 'restart' | 'toggle_voice' | 'v' | 'seed' | 'tseed' | 'trestart',
    data: Record<string, unknown>,
  ): boolean {
    const mid = `${++this.msgSeq}_${Date.now().toString(36)}`;
    return this.sendRaw({ t: type, mid, ...data });
  }

  dispose(): void {
    this.disposed = true;
    window.clearTimeout(this.reconnectTimer);
    window.clearInterval(this.pingTimer);
    window.clearInterval(this.rateTimer);
    if (this.ws) {
      try {
        this.ws.close(1000, 'leave');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}

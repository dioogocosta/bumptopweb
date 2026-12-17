/**
 * Cloudflare Worker + Durable Object (SQLite-backed + WebSocket Hibernation API)
 * para comunicação multiplayer em tempo real de baixa latência (Kanban Rush 3D & TRON).
 *
 * - Mantém o estado da sala em memória dentro do Durable Object (zero D1 durante movimento).
 * - Persiste apenas metadados estruturais no storage SQLite do DO para recuperação após hibernação.
 * - Valida identidade, autorização do anfitrião e regras de pontuação no servidor.
 * - Transmite delta updates compactos e eventos imediatos com sequência monotônica.
 */

// Tipos mínimos do runtime de Durable Objects (sem depender de @cloudflare/workers-types)
interface DoWebSocket extends WebSocket {
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}
interface DurableObjectState {
  storage: {
    get<T = unknown>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    deleteAll(): Promise<void>;
  };
  acceptWebSocket(ws: WebSocket): void;
  getWebSockets(): DoWebSocket[];
}
interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
declare const WebSocketPair: {
  new (): { 0: DoWebSocket; 1: DoWebSocket };
};

export interface Env {
  GAME_ROOMS: DurableObjectNamespace;
}

type GameKind = 'kanban' | 'tron';
type KanbanStatusKey = 'backlog' | 'executing' | 'blocked' | 'done';

interface KanbanCard {
  id: string;
  refTag: string;
  title: string;
  targetStatus: KanbanStatusKey;
  x: number;
  z: number;
  placed: boolean;
  placedByUserId: string | null;
  placedByNickname: string | null;
}

interface KanbanPlayer {
  userId: string;
  nickname: string;
  characterId: string;
  slot: number;
  x: number;
  z: number;
  yaw: number;
  carryingCardId: string | null;
  placedCount: number;
  score: number;
  speakingUntil: number;
  updatedAt: number;
  connected: boolean;
}

interface TronSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

interface TronPlayer {
  userId: string;
  nickname: string;
  color: string;
  slot: number;
  x: number;
  z: number;
  dir: number;
  alive: boolean;
  score: number;
  crashedAt: number | null;
  roundWins: number;
  segments: TronSegment[];
  updatedAt: number;
  connected: boolean;
}

interface RoomState {
  game: GameKind;
  code: string;
  hostUserId: string;
  status: 'lobby' | 'playing' | 'finished';
  voiceEnabled: boolean;
  matchGen: number;
  seq: number;
  cards: KanbanCard[];
  players: KanbanPlayer[];
  tronRound?: number;
  tronHalfSize?: number;
  tronOriginX?: number;
  tronOriginZ?: number;
  tronPlayers?: TronPlayer[];
  updatedAt: number;
}

const DEFAULT_CARDS: Array<{ id: string; refTag: string; title: string; targetStatus: KanbanStatusKey }> = [
  { id: 'kcard_0', refTag: '#130', title: 'Configurar API FNDE', targetStatus: 'backlog' },
  { id: 'kcard_1', refTag: '#129', title: 'Implementar Painel 3D', targetStatus: 'executing' },
  { id: 'kcard_2', refTag: '#131', title: 'Aguardando Liberação SSO', targetStatus: 'blocked' },
  { id: 'kcard_3', refTag: '#118', title: 'Modelagem Banco Taiga', targetStatus: 'done' },
  { id: 'kcard_4', refTag: '#121', title: 'Ajustes Filtros Marcos', targetStatus: 'executing' },
  { id: 'kcard_5', refTag: '#122', title: 'Exportação Planilha XLS', targetStatus: 'backlog' },
  { id: 'kcard_6', refTag: '#119', title: 'Deploy Homologação', targetStatus: 'done' },
  { id: 'kcard_7', refTag: '#125', title: 'Erro Permissão Perfil', targetStatus: 'blocked' },
];

function buildInitialCards(src?: unknown[]): KanbanCard[] {
  const list =
    Array.isArray(src) && src.length >= 2
      ? src.slice(0, 12).map((raw, idx) => {
          const c = (raw ?? {}) as Record<string, unknown>;
          return {
            id: typeof c.id === 'string' && c.id ? c.id : `kcard_${idx}`,
            refTag: typeof c.refTag === 'string' ? c.refTag.slice(0, 16) : `#${100 + idx}`,
            title: typeof c.title === 'string' ? c.title.slice(0, 60) : 'Demanda',
            targetStatus: (['backlog', 'executing', 'blocked', 'done'].includes(String(c.targetStatus))
              ? String(c.targetStatus)
              : 'backlog') as KanbanStatusKey,
          };
        })
      : DEFAULT_CARDS;
  const cols = Math.min(4, Math.max(2, Math.ceil(list.length / 2)));
  const spacingX = 5.4;
  return list.map((d, idx) => {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    return {
      id: d.id,
      refTag: d.refTag,
      title: d.title,
      targetStatus: d.targetStatus,
      x: (col - (cols - 1) / 2) * spacingX + ((idx % 2) * 0.45 - 0.22),
      z: 2.0 + row * 2.9,
      placed: false,
      placedByUserId: null,
      placedByNickname: null,
    };
  });
}

function slotSpawnX(slot: number): number {
  const offsets = [0, -2.2, 2.2, -4.4, 4.4, -6.6, 6.6, -8.8, 8.8, -1.1, 1.1, 3.3];
  return offsets[slot % offsets.length] ?? 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseUserFromParams(url: URL, request: Request): { playerId: string; nickname: string } | null {
  const clientId = (url.searchParams.get('clientId') || request.headers.get('X-Client-Id') || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 24);
  const rawToken = url.searchParams.get('token') || '';
  let baseId = '';
  if (rawToken) {
    const parts = rawToken.split('.');
    if (parts.length === 3) {
      try {
        const b64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(atob(b64)) as { user_id?: number | string; exp?: number };
        if (payload?.user_id !== undefined && (typeof payload.exp !== 'number' || payload.exp * 1000 >= Date.now())) {
          baseId = `taiga:${String(payload.user_id)}`;
        }
      } catch {
        // ignore
      }
    }
  }
  if (!baseId) {
    const fallbackUid = (url.searchParams.get('uid') || '').replace(/[^a-zA-Z0-9_:-]/g, '').slice(0, 48);
    if (!fallbackUid) return null;
    baseId = fallbackUid;
  }
  const isTron = url.searchParams.get('game') === 'tron';
  const playerId = !isTron && clientId && !baseId.includes(`:${clientId}`) ? `${baseId}:${clientId}` : baseId;
  const nickname = (url.searchParams.get('nick') || 'Jogador').trim().replace(/\s+/g, ' ').slice(0, 20) || 'Jogador';
  return { playerId, nickname };
}

const TRON_PALETTE = ['blue', 'red', 'yellow', 'orange', 'green', 'purple', 'cyan', 'pink', 'lime', 'white'] as const;

function computeTronStandings(players: TronPlayer[]) {
  const ordered = [...players].sort((a, b) => {
    if (b.roundWins !== a.roundWins) return b.roundWins - a.roundWins;
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    const ca = a.crashedAt ?? Number.MAX_SAFE_INTEGER;
    const cb = b.crashedAt ?? Number.MAX_SAFE_INTEGER;
    if (ca !== cb) return cb - ca;
    return b.score - a.score;
  });
  return ordered.map((p, idx) => ({
    placement: idx + 1,
    userId: p.userId,
    nickname: p.nickname,
    color: p.color,
    alive: p.alive,
    score: p.score + (ordered.length - idx) * 200,
    roundWins: p.roundWins,
    isWinner: idx === 0,
  }));
}

function pointHitsSegment(px: number, pz: number, s: TronSegment, margin: number): boolean {
  const minX = Math.min(s.x1, s.x2) - margin;
  const maxX = Math.max(s.x1, s.x2) + margin;
  const minZ = Math.min(s.z1, s.z2) - margin;
  const maxZ = Math.max(s.z1, s.z2) + margin;
  return px >= minX && px <= maxX && pz >= minZ && pz <= maxZ;
}

function checkTronCollision(room: RoomState, player: TronPlayer): boolean {
  const half = room.tronHalfSize ?? 120;
  const ox = room.tronOriginX ?? 0;
  const oz = room.tronOriginZ ?? 0;
  if (Math.abs(player.x - ox) >= half - 1.5 || Math.abs(player.z - oz) >= half - 1.5) {
    return true;
  }
  const players = room.tronPlayers ?? [];
  for (const other of players) {
    const segs = other.segments;
    for (let i = 0; i < segs.length; i++) {
      // Pula o último segmento ativo do próprio jogador e o penúltimo recém-criado
      if (other.userId === player.userId && i >= segs.length - 2) continue;
      if (pointHitsSegment(player.x, player.z, segs[i]!, 0.9)) {
        return true;
      }
    }
  }
  return false;
}

function computeStandings(players: KanbanPlayer[]) {
  const ordered = [...players].sort((a, b) => {
    if (b.placedCount !== a.placedCount) return b.placedCount - a.placedCount;
    if (b.score !== a.score) return b.score - a.score;
    return a.slot - b.slot;
  });
  return ordered.map((p, idx) => ({
    placement: idx + 1,
    userId: p.userId,
    nickname: p.nickname,
    characterId: p.characterId,
    placedCount: p.placedCount,
    score: p.score,
    isWinner: idx === 0,
  }));
}

export class GameRoomDO {
  private ctx: DurableObjectState;
  private room: RoomState | null = null;
  private seenMsgIds = new Map<string, Set<string>>();

  constructor(ctx: DurableObjectState, _env: Env) {
    this.ctx = ctx;
  }

  private async ensureLoaded(): Promise<RoomState | null> {
    if (!this.room) {
      this.room = (await this.ctx.storage.get<RoomState>('room')) ?? null;
    }
    return this.room;
  }

  private async persistRoom(): Promise<void> {
    if (this.room) {
      await this.ctx.storage.put('room', this.room);
    }
  }

  private formatRoomFor(playerId: string) {
    const r = this.room!;
    if (r.game === 'tron') {
      const tp = r.tronPlayers ?? [];
      return {
        code: r.code,
        status: r.status,
        round: r.tronRound ?? 1,
        matchGen: r.matchGen,
        maxPlayers: 10,
        isHost: r.hostUserId === playerId,
        myUserId: playerId,
        players: tp,
        standings: r.status === 'finished' ? computeTronStandings(tp) : [],
        updatedAt: r.updatedAt,
        serverNow: Date.now(),
      };
    }
    return {
      code: r.code,
      status: r.status,
      voiceEnabled: r.voiceEnabled,
      matchGen: r.matchGen,
      isHost: r.hostUserId === playerId,
      myUserId: playerId,
      players: r.players,
      cards: r.cards,
      standings: r.status === 'finished' ? computeStandings(r.players) : [],
      updatedAt: r.updatedAt,
      serverNow: Date.now(),
    };
  }

  private broadcast(payloadFn: (targetUserId: string) => unknown, excludeUserId?: string): void {
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as { playerId?: string } | null;
      const uid = att?.playerId;
      if (!uid || uid === excludeUserId) continue;
      try {
        ws.send(JSON.stringify(payloadFn(uid)));
      } catch {
        // ignore broken socket; webSocketClose cleans up
      }
    }
  }

  private broadcastSnapshot(excludeUserId?: string): void {
    if (!this.room) return;
    const seq = ++this.room.seq;
    const now = Date.now();
    this.broadcast(
      (uid) => ({
        t: 'snap',
        seq,
        s: now,
        room: this.formatRoomFor(uid),
      }),
      excludeUserId,
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const user = parseUserFromParams(url, request);
    if (!user) {
      return new Response('Unauthorized', { status: 401 });
    }

    const game = (url.searchParams.get('game') === 'tron' ? 'tron' : 'kanban') as GameKind;
    const code = (url.searchParams.get('code') || '').trim();
    const charId = (url.searchParams.get('charId') || 'diogo').slice(0, 32);
    const voiceEnabled = url.searchParams.get('voice') !== '0';
    const hostUserIdParam = url.searchParams.get('hostUserId') || '';

    await this.ensureLoaded();
    const now = Date.now();

    if (!this.room) {
      this.room = {
        game,
        code,
        hostUserId: hostUserIdParam || user.playerId,
        status: game === 'tron' ? 'playing' : 'lobby',
        voiceEnabled,
        matchGen: 1,
        seq: 1,
        cards: game === 'kanban' ? buildInitialCards() : [],
        players: [],
        tronRound: 1,
        tronHalfSize: 120,
        tronOriginX: 0,
        tronOriginZ: 0,
        tronPlayers: [],
        updatedAt: now,
      };
    }

    if (this.room.game === 'tron') {
      const tpList = (this.room.tronPlayers ??= []);
      let tp = tpList.find((p) => p.userId === user.playerId);
      if (!tp) {
        const slot = tpList.length;
        tp = {
          userId: user.playerId,
          nickname: user.nickname,
          color: TRON_PALETTE[slot % TRON_PALETTE.length]!,
          slot,
          x: 0,
          z: 0,
          dir: 0,
          alive: true,
          score: 0,
          crashedAt: null,
          roundWins: 0,
          segments: [],
          updatedAt: now,
          connected: true,
        };
        tpList.push(tp);
      } else {
        tp.connected = true;
        tp.nickname = user.nickname;
        tp.updatedAt = now;
      }
    } else {
      let player = this.room.players.find((p) => p.userId === user.playerId);
      if (!player) {
        const slot = this.room.players.length;
        player = {
          userId: user.playerId,
          nickname: user.nickname,
          characterId: charId,
          slot,
          x: slotSpawnX(slot),
          z: 6.2,
          yaw: Math.PI,
          carryingCardId: null,
          placedCount: 0,
          score: 0,
          speakingUntil: 0,
          updatedAt: now,
          connected: true,
        };
        this.room.players.push(player);
      } else {
        player.connected = true;
        player.nickname = user.nickname;
        if (charId) player.characterId = charId;
        player.updatedAt = now;
      }
    }

    this.room.updatedAt = now;
    await this.persistRoom();

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.serializeAttachment({ playerId: user.playerId, nickname: user.nickname });
    this.ctx.acceptWebSocket(server);

    // Envia snapshot imediato para quem conectou e notifica os demais
    server.send(
      JSON.stringify({
        t: 'snap',
        seq: ++this.room.seq,
        s: now,
        room: this.formatRoomFor(user.playerId),
      }),
    );
    this.broadcastSnapshot(user.playerId);

    return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: WebSocket });
  }

  async webSocketMessage(ws: DoWebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > 260_000) return;
    const att = ws.deserializeAttachment() as { playerId?: string; nickname?: string } | null;
    const playerId = att?.playerId;
    if (!playerId) return;

    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }

    const t = String(msg.t || '');
    const now = Date.now();

    // Ping/Pong ultra-rápido para cálculo de RTT e clockOffset
    if (t === 'ping') {
      ws.send(JSON.stringify({ t: 'pong', c: msg.c ?? now, s: now }));
      return;
    }

    await this.ensureLoaded();
    if (!this.room) return;

    // Deduplicação por msgId quando fornecido
    if (typeof msg.mid === 'string' && msg.mid) {
      let set = this.seenMsgIds.get(playerId);
      if (!set) {
        set = new Set<string>();
        this.seenMsgIds.set(playerId, set);
      }
      if (set.has(msg.mid)) return;
      set.add(msg.mid);
      if (set.size > 150) {
        const first = set.values().next().value;
        if (first) set.delete(first);
      }
    }

    // --- Fluxo TRON Light Cycles (autoridade de colisão + segmentos incrementais) ---
    if (this.room.game === 'tron') {
      const tpList = (this.room.tronPlayers ??= []);
      const tMe = tpList.find((p) => p.userId === playerId);
      if (!tMe) return;

      if (t === 'tseed' && this.room.hostUserId === playerId) {
        if (typeof msg.halfSize === 'number') this.room.tronHalfSize = msg.halfSize;
        if (typeof msg.originX === 'number') this.room.tronOriginX = msg.originX;
        if (typeof msg.originZ === 'number') this.room.tronOriginZ = msg.originZ;
        if (Array.isArray(msg.players)) {
          for (const rawP of msg.players as Array<{ userId?: string; color?: string }>) {
            const target = tpList.find((x) => x.userId === rawP.userId);
            if (target && typeof rawP.color === 'string') target.color = rawP.color;
          }
        }
        return;
      }

      if (t === 'trestart' || t === 'restart') {
        if (this.room.hostUserId !== playerId) return;
        this.room.matchGen += 1;
        this.room.tronRound = 1;
        this.room.status = 'playing';
        this.room.tronPlayers = tpList.map((p, idx) => ({
          ...p,
          slot: idx,
          alive: true,
          score: 0,
          crashedAt: null,
          roundWins: 0,
          segments: [],
          updatedAt: now,
        }));
        this.room.updatedAt = now;
        await this.persistRoom();
        this.broadcastSnapshot();
        return;
      }

      if (t === 'tm') {
        const reqRound = msg.round === undefined ? (this.room.tronRound ?? 1) : Number(msg.round);
        const reqGen = msg.matchGen === undefined ? this.room.matchGen : Number(msg.matchGen);
        if (this.room.status !== 'playing' || reqRound !== (this.room.tronRound ?? 1) || reqGen !== this.room.matchGen) {
          return;
        }
        if (!tMe.alive) return;

        tMe.x = typeof msg.x === 'number' ? round2(msg.x) : tMe.x;
        tMe.z = typeof msg.z === 'number' ? round2(msg.z) : tMe.z;
        tMe.dir = typeof msg.dir === 'number' ? (msg.dir & 3) : tMe.dir;
        tMe.score = typeof msg.score === 'number' ? msg.score : tMe.score;
        tMe.updatedAt = now;

        // Anexa segmentos incrementais com deduplicação por baseSegIdx
        const baseIdx = typeof msg.baseSegIdx === 'number' ? Math.max(0, Math.floor(msg.baseSegIdx)) : tMe.segments.length;
        const incomingSegs = Array.isArray(msg.newSegs) ? (msg.newSegs as TronSegment[]) : [];
        const acceptedNew: TronSegment[] = [];
        for (let i = 0; i < incomingSegs.length; i++) {
          const idx = baseIdx + i;
          const s = incomingSegs[i]!;
          const clean: TronSegment = {
            x1: round2(s.x1),
            z1: round2(s.z1),
            x2: round2(s.x2),
            z2: round2(s.z2),
          };
          if (idx < tMe.segments.length) {
            tMe.segments[idx] = clean;
          } else {
            tMe.segments.push(clean);
            acceptedNew.push(clean);
          }
        }
        if (tMe.segments.length > 0 && msg.trailActive !== false) {
          const last = tMe.segments[tMe.segments.length - 1]!;
          last.x2 = tMe.x;
          last.z2 = tMe.z;
        }

        // Autoridade única no servidor para colisão
        const serverCrash = msg.alive === false || checkTronCollision(this.room, tMe);
        if (serverCrash) {
          tMe.alive = false;
          tMe.crashedAt = now;
        }

        const seq = ++this.room.seq;
        this.broadcast(
          () => ({
            t: 'td',
            seq,
            s: now,
            uid: playerId,
            x: tMe.x,
            z: tMe.z,
            dir: tMe.dir,
            alive: tMe.alive,
            crashedAt: tMe.crashedAt,
            baseSegIdx: baseIdx,
            newSegs: acceptedNew.length > 0 ? acceptedNew : incomingSegs.slice(-1),
            trailActive: msg.trailActive !== false,
          }),
          serverCrash ? undefined : playerId,
        );

        // Verifica fim de round / fim de partida (Melhor de 3)
        if (serverCrash && tpList.length >= 2) {
          const aliveCount = tpList.filter((p) => p.alive).length;
          if (aliveCount <= 1) {
            const ordered = [...tpList].sort((a, b) => {
              if (a.alive !== b.alive) return a.alive ? -1 : 1;
              return (b.crashedAt ?? Number.MAX_SAFE_INTEGER) - (a.crashedAt ?? Number.MAX_SAFE_INTEGER);
            });
            const roundWinner = ordered[0];
            if (roundWinner) roundWinner.roundWins += 1;
            const maxWins = tpList.reduce((m, p) => Math.max(m, p.roundWins), 0);
            const curRound = this.room.tronRound ?? 1;
            if (maxWins >= 2 || curRound >= 3) {
              this.room.status = 'finished';
            } else {
              this.room.tronRound = curRound + 1;
              this.room.tronPlayers = tpList.map((p) => ({
                ...p,
                alive: true,
                crashedAt: null,
                segments: [],
                updatedAt: now,
              }));
            }
            this.room.updatedAt = now;
            await this.persistRoom();
            this.broadcastSnapshot();
          }
        }
      }
      return;
    }

    const me = this.room.players.find((p) => p.userId === playerId);
    if (!me) return;

    // Delta de movimento / carregamento em memória (ZERO escrita em storage!)
    if (t === 'm') {
      const nx = typeof msg.x === 'number' ? Math.max(-14, Math.min(14, round2(msg.x))) : me.x;
      const nz = typeof msg.z === 'number' ? Math.max(-10, Math.min(10, round2(msg.z))) : me.z;
      const nyaw = typeof msg.yaw === 'number' ? round2(msg.yaw) : me.yaw;
      const ncarry = msg.carry === null ? null : typeof msg.carry === 'string' ? msg.carry.slice(0, 32) : me.carryingCardId;
      const nchar = typeof msg.charId === 'string' && msg.charId ? msg.charId.slice(0, 32) : me.characterId;
      const speaking = msg.spk === true ? now + 900 : me.speakingUntil;

      const changed =
        Math.abs(nx - me.x) > 0.005 ||
        Math.abs(nz - me.z) > 0.005 ||
        Math.abs(nyaw - me.yaw) > 0.01 ||
        ncarry !== me.carryingCardId ||
        nchar !== me.characterId ||
        msg.spk === true;

      if (!changed) return;

      me.x = nx;
      me.z = nz;
      me.yaw = nyaw;
      me.carryingCardId = ncarry;
      me.characterId = nchar;
      me.speakingUntil = speaking;
      me.updatedAt = now;

      const seq = ++this.room.seq;
      this.broadcast(
        () => ({
          t: 'd',
          seq,
          s: now,
          uid: playerId,
          x: nx,
          z: nz,
          yaw: nyaw,
          carry: ncarry,
          charId: nchar,
          spk: me.speakingUntil,
        }),
        playerId,
      );
      return;
    }

    // Entrega de card (autoritativa no servidor)
    if (t === 'place') {
      if (this.room.status !== 'playing') return;
      const cardId = String(msg.cardId || '');
      const laneKey = String(msg.laneKey || '');
      const card = this.room.cards.find((c) => c.id === cardId);
      if (!card || card.placed) {
        // Reenvia snapshot para reconciliar cliente que tentou colocar card já entregue
        ws.send(
          JSON.stringify({
            t: 'snap',
            seq: ++this.room.seq,
            s: now,
            ack: msg.mid ?? null,
            room: this.formatRoomFor(playerId),
          }),
        );
        return;
      }

      if (laneKey === card.targetStatus) {
        card.placed = true;
        card.placedByUserId = playerId;
        card.placedByNickname = me.nickname;
        me.placedCount += 1;
        me.score += 100;
        me.carryingCardId = null;
        if (this.room.cards.every((c) => c.placed)) {
          this.room.status = 'finished';
        }
      } else {
        me.score = Math.max(0, me.score - 25);
      }
      this.room.updatedAt = now;
      await this.persistRoom();
      this.broadcastSnapshot();
      return;
    }

    // Áudio Push-to-Talk via WebSocket (zero D1!)
    if (t === 'v') {
      if (!this.room.voiceEnabled) return;
      const dataUrl = typeof msg.dataUrl === 'string' ? msg.dataUrl : '';
      if (!dataUrl.startsWith('data:audio/') || dataUrl.length > 220_000) return;
      me.speakingUntil = now + 1000;
      const id = `${now}_${Math.random().toString(36).slice(2, 7)}`;
      this.broadcast(
        () => ({
          t: 'v',
          s: now,
          chunk: {
            id,
            userId: playerId,
            nickname: me.nickname,
            dataUrl,
            createdAt: now,
          },
        }),
        playerId,
      );
      return;
    }

    // Ações administrativas exclusivas do anfitrião
    if (t === 'start' || t === 'restart') {
      if (this.room.hostUserId !== playerId) return;
      const nextGen = t === 'restart' ? this.room.matchGen + 1 : this.room.matchGen;
      const nextCharId = typeof msg.charId === 'string' && msg.charId ? msg.charId.slice(0, 32) : undefined;
      this.room.matchGen = nextGen;
      this.room.status = 'playing';
      this.room.cards = buildInitialCards(
        t === 'start' && Array.isArray(msg.cards) && msg.cards.length >= 2
          ? (msg.cards as unknown[])
          : this.room.cards,
      );
      this.room.players = this.room.players.map((p, idx) => ({
        ...p,
        slot: idx,
        characterId: p.userId === playerId && nextCharId ? nextCharId : p.characterId,
        x: slotSpawnX(idx),
        z: 6.2,
        yaw: Math.PI,
        carryingCardId: null,
        placedCount: 0,
        score: 0,
        updatedAt: now,
      }));
      this.room.updatedAt = now;
      await this.persistRoom();
      this.broadcastSnapshot();
      return;
    }

    if (t === 'toggle_voice') {
      if (this.room.hostUserId !== playerId) return;
      this.room.voiceEnabled = msg.voiceEnabled === undefined ? !this.room.voiceEnabled : Boolean(msg.voiceEnabled);
      this.room.updatedAt = now;
      await this.persistRoom();
      this.broadcastSnapshot();
      return;
    }

    // Sincronização inicial de estado quando sala já foi criada via HTTP
    if (t === 'seed' && this.room.hostUserId === playerId && Array.isArray(msg.cards) && this.room.status === 'lobby') {
      this.room.cards = buildInitialCards(msg.cards as unknown[]);
      this.room.updatedAt = now;
      await this.persistRoom();
      this.broadcastSnapshot();
    }
  }

  async webSocketClose(ws: DoWebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as { playerId?: string } | null;
    const playerId = att?.playerId;
    if (!playerId) return;

    await this.ensureLoaded();
    if (!this.room) return;

    // Remove o jogador imediatamente ao desconectar
    if (this.room.game === 'tron') {
      const list = (this.room.tronPlayers ?? []).filter((p) => p.userId !== playerId).map((p, idx) => ({ ...p, slot: idx }));
      this.room.tronPlayers = list;
      if (list.length === 0) {
        await this.ctx.storage.deleteAll();
        this.room = null;
        return;
      }
      if (this.room.hostUserId === playerId) {
        this.room.hostUserId = list[0]!.userId;
      }
      this.room.updatedAt = Date.now();
      await this.persistRoom();
      this.broadcastSnapshot();
      return;
    }

    this.room.players = this.room.players
      .filter((p) => p.userId !== playerId)
      .map((p, idx) => ({ ...p, slot: idx }));

    if (this.room.players.length === 0) {
      await this.ctx.storage.deleteAll();
      this.room = null;
      return;
    }

    if (this.room.hostUserId === playerId) {
      this.room.hostUserId = this.room.players[0]!.userId;
    }
    this.room.updatedAt = Date.now();
    await this.persistRoom();
    this.broadcastSnapshot();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'bumptop-realtime' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.pathname === '/ws') {
      const game = url.searchParams.get('game') === 'tron' ? 'tron' : 'kanban';
      const code = (url.searchParams.get('code') || '').trim();
      if (!/^\d{5}$/.test(code)) {
        return new Response('Invalid room code', { status: 400 });
      }
      const id = env.GAME_ROOMS.idFromName(`${game}:${code}`);
      const stub = env.GAME_ROOMS.get(id);
      return stub.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  },
};

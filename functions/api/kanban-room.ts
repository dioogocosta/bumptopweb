/**
 * API Multiplayer Online + Chat de Voz Push-to-Talk do Kanban Rush 3D (/api/kanban-room).
 * - GET  ?code=XXXXX[&sinceVoice=TS] -> estado atual da sala (lobby / playing / finished) + chunks de áudio
 * - POST { action: 'create' | 'join' | 'start' | 'sync' | 'restart' | 'leave' | 'toggle_voice' | 'voice', ... }
 */
import { ensureSchema, getSessionUser, json, type D1Like, type EnvLike, type FnCtx } from './_lib';

export type KanbanStatusKey = 'backlog' | 'executing' | 'blocked' | 'done';

export interface KanbanRoomCard {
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

export interface KanbanRoomPlayer {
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
}

export interface KanbanVoiceChunk {
  id: string;
  userId: string;
  nickname: string;
  dataUrl: string;
  createdAt: number;
}

interface KanbanRoomRow {
  code: string;
  host_user_id: string;
  status: 'lobby' | 'playing' | 'finished';
  voice_enabled: number;
  cards_json: string;
  players_json: string;
  match_gen: number;
  created_at: number;
  updated_at: number;
}

const DEFAULT_CARDS: Array<{ refTag: string; title: string; targetStatus: KanbanStatusKey }> = [
  { refTag: '#130', title: 'Configurar API FNDE', targetStatus: 'backlog' },
  { refTag: '#129', title: 'Implementar Painel 3D', targetStatus: 'executing' },
  { refTag: '#131', title: 'Aguardando Liberação SSO', targetStatus: 'blocked' },
  { refTag: '#118', title: 'Modelagem Banco Taiga', targetStatus: 'done' },
  { refTag: '#121', title: 'Ajustes Filtros Marcos', targetStatus: 'executing' },
  { refTag: '#122', title: 'Exportação Planilha XLS', targetStatus: 'backlog' },
  { refTag: '#119', title: 'Deploy Homologação', targetStatus: 'done' },
  { refTag: '#125', title: 'Erro Permissão Perfil', targetStatus: 'blocked' },
];

function buildInitialCards(rawCards?: unknown): KanbanRoomCard[] {
  const src =
    Array.isArray(rawCards) && rawCards.length >= 2
      ? rawCards.slice(0, 12).map((c: Record<string, unknown>, idx) => ({
          id: typeof c.id === 'string' && c.id ? c.id : `kcard_${idx}`,
          refTag: typeof c.refTag === 'string' ? c.refTag.slice(0, 16) : `#${100 + idx}`,
          title: typeof c.title === 'string' ? c.title.slice(0, 60) : 'Demanda',
          targetStatus: (['backlog', 'executing', 'blocked', 'done'].includes(String(c.targetStatus))
            ? String(c.targetStatus)
            : 'backlog') as KanbanStatusKey,
        }))
      : DEFAULT_CARDS.map((d, idx) => ({ id: `kcard_${idx}`, ...d }));

  const cols = Math.min(4, Math.max(2, Math.ceil(src.length / 2)));
  const spacingX = 5.4;
  return src.map((d, idx) => {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const x = (col - (cols - 1) / 2) * spacingX + ((idx % 2) * 0.45 - 0.22);
    const z = 2.0 + row * 2.9;
    return {
      id: d.id,
      refTag: d.refTag,
      title: d.title,
      targetStatus: d.targetStatus,
      x,
      z,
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

function parseTaigaJwtUserId(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(b64)) as { user_id?: number | string; exp?: number };
    if (!payload || payload.user_id === undefined || payload.user_id === null) return null;
    if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) return null;
    return `taiga:${String(payload.user_id)}`;
  } catch {
    return null;
  }
}

async function resolveLoggedUser(
  db: D1Like,
  request: Request,
): Promise<{ userId: string; defaultNick: string } | null> {
  const taigaId = parseTaigaJwtUserId(request);
  const session = await getSessionUser(db, request);
  if (session) {
    return {
      userId: session.userId,
      defaultNick: session.email.split('@')[0] || 'Jogador',
    };
  }
  if (taigaId) {
    const hint = request.headers.get('X-Taiga-Name')?.trim();
    return {
      userId: taigaId,
      defaultNick: (hint && hint.slice(0, 20)) || 'Equipe FNDE',
    };
  }
  return null;
}

function sanitizeNick(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback.slice(0, 20);
  const clean = raw.trim().replace(/\s+/g, ' ').slice(0, 20);
  return clean.length >= 2 ? clean : fallback.slice(0, 20);
}

function resolvePlayerId(baseUserId: string, request: Request): string {
  const cid = request.headers.get('X-Client-Id')?.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return cid ? `${baseUserId}:${cid}` : baseUserId;
}

function computeStandings(players: KanbanRoomPlayer[]) {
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

async function loadMergedPlayers(db: D1Like, row: KanbanRoomRow): Promise<KanbanRoomPlayer[]> {
  let players: KanbanRoomPlayer[] = [];
  try {
    players = JSON.parse(row.players_json) as KanbanRoomPlayer[];
  } catch {
    return [];
  }
  const pRows = await db
    .prepare(`SELECT user_id, state_json FROM kanban_room_players WHERE room_code = ?`)
    .bind(row.code)
    .all<{ user_id: string; state_json: string }>();
  const byUser = new Map<string, Partial<KanbanRoomPlayer> & { matchGen?: number }>();
  for (const r of pRows.results ?? []) {
    try {
      byUser.set(r.user_id, JSON.parse(r.state_json) as Partial<KanbanRoomPlayer> & { matchGen?: number });
    } catch {
      // ignore
    }
  }
  return players.map((p) => {
    const live = byUser.get(p.userId);
    if (!live) return p;
    if ((live.matchGen ?? row.match_gen) !== row.match_gen) return p;
    return {
      ...p,
      characterId: typeof live.characterId === 'string' && live.characterId ? live.characterId : p.characterId,
      x: typeof live.x === 'number' ? live.x : p.x,
      z: typeof live.z === 'number' ? live.z : p.z,
      yaw: typeof live.yaw === 'number' ? live.yaw : p.yaw,
      carryingCardId: live.carryingCardId !== undefined ? live.carryingCardId : p.carryingCardId,
      speakingUntil: typeof live.speakingUntil === 'number' ? Math.max(p.speakingUntil ?? 0, live.speakingUntil) : (p.speakingUntil ?? 0),
      updatedAt: live.updatedAt ?? p.updatedAt,
    };
  });
}

async function loadRecentVoiceChunks(
  db: D1Like,
  roomCode: string,
  excludeUserId: string,
  sinceTs: number,
  now: number,
): Promise<KanbanVoiceChunk[]> {
  await db.prepare(`DELETE FROM kanban_voice_chunks WHERE room_code = ? AND created_at < ?`).bind(roomCode, now - 4000).run();
  const minTs = Math.max(sinceTs, now - 3500);
  const rows = await db
    .prepare(
      `SELECT id, user_id, nickname, data_url, created_at
       FROM kanban_voice_chunks
       WHERE room_code = ? AND created_at > ? AND user_id != ?
       ORDER BY created_at ASC
       LIMIT 16`,
    )
    .bind(roomCode, minTs, excludeUserId)
    .all<{ id: string; user_id: string; nickname: string; data_url: string; created_at: number }>();
  return (rows.results ?? []).map((r) => ({
    id: r.id,
    userId: r.user_id,
    nickname: r.nickname,
    dataUrl: r.data_url,
    createdAt: Number(r.created_at),
  }));
}

function formatRoomResponse(
  row: KanbanRoomRow,
  currentUserId: string,
  overridePlayers?: KanbanRoomPlayer[],
  overrideCards?: KanbanRoomCard[],
  voiceChunks?: KanbanVoiceChunk[],
) {
  let players: KanbanRoomPlayer[] = overridePlayers ?? [];
  if (!overridePlayers) {
    try {
      players = JSON.parse(row.players_json) as KanbanRoomPlayer[];
    } catch {
      players = [];
    }
  }
  let cards: KanbanRoomCard[] = overrideCards ?? [];
  if (!overrideCards) {
    try {
      cards = JSON.parse(row.cards_json) as KanbanRoomCard[];
    } catch {
      cards = [];
    }
  }
  return {
    code: row.code,
    status: row.status,
    voiceEnabled: Number(row.voice_enabled) === 1,
    matchGen: Number(row.match_gen ?? 1),
    isHost: row.host_user_id === currentUserId,
    myUserId: currentUserId,
    players,
    cards,
    standings: row.status === 'finished' ? computeStandings(players) : [],
    voiceChunks: voiceChunks ?? [],
    updatedAt: row.updated_at,
    serverNow: Date.now(),
  };
}

export const onRequestGet = async (ctx: FnCtx<EnvLike>): Promise<Response> => {
  const db = ctx.env.DB;
  if (!db) return json({ error: 'AUTH_UNAVAILABLE' }, 503);
  try {
    await ensureSchema(db);
    const user = await resolveLoggedUser(db, ctx.request);
    if (!user) return json({ error: 'AUTH_REQUIRED' }, 401);
    const playerId = resolvePlayerId(user.userId, ctx.request);

    const url = new URL(ctx.request.url);
    const code = (url.searchParams.get('code') || '').trim();
    if (!/^\d{5}$/.test(code)) return json({ error: 'INVALID_CODE' }, 400);

    const row = await db.prepare(`SELECT * FROM kanban_rooms WHERE code = ?`).bind(code).first<KanbanRoomRow>();
    if (!row) return json({ error: 'ROOM_NOT_FOUND' }, 404);

    const now = Date.now();
    const merged = await loadMergedPlayers(db, row);
    const sinceVoice = Number(url.searchParams.get('sinceVoice') || 0);
    const voiceChunks =
      Number(row.voice_enabled) === 1
        ? await loadRecentVoiceChunks(db, code, playerId, sinceVoice, now)
        : [];
    return json({ room: formatRoomResponse(row, playerId, merged, undefined, voiceChunks) });
  } catch (e) {
    console.warn('kanban-room get error', e);
    return json({ error: 'AUTH_UNAVAILABLE' }, 500);
  }
};

export const onRequestPost = async (ctx: FnCtx<EnvLike>): Promise<Response> => {
  const db = ctx.env.DB;
  if (!db) return json({ error: 'AUTH_UNAVAILABLE' }, 503);
  try {
    await ensureSchema(db);
    const user = await resolveLoggedUser(db, ctx.request);
    if (!user) return json({ error: 'AUTH_REQUIRED' }, 401);
    const playerId = resolvePlayerId(user.userId, ctx.request);

    const body = (await ctx.request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return json({ error: 'BAD_PAYLOAD' }, 400);
    const action = String(body.action || '');
    const now = Date.now();

    if (action === 'create') {
      const nickname = sanitizeNick(body.nickname, user.defaultNick);
      const characterId = typeof body.characterId === 'string' && body.characterId ? body.characterId.slice(0, 32) : 'diogo';
      const voiceEnabled = body.voiceEnabled === false ? 0 : 1;
      const cards = buildInitialCards(body.cards);

      let code = '';
      for (let i = 0; i < 6; i++) {
        const candidate = String(10000 + Math.floor(Math.random() * 90000));
        const exists = await db.prepare(`SELECT code FROM kanban_rooms WHERE code = ?`).bind(candidate).first();
        if (!exists) {
          code = candidate;
          break;
        }
      }
      if (!code) code = String(10000 + Math.floor(Math.random() * 90000));

      const hostPlayer: KanbanRoomPlayer = {
        userId: playerId,
        nickname,
        characterId,
        slot: 0,
        x: slotSpawnX(0),
        z: 6.2,
        yaw: Math.PI,
        carryingCardId: null,
        placedCount: 0,
        score: 0,
        speakingUntil: 0,
        updatedAt: now,
      };

      await db
        .prepare(
          `INSERT INTO kanban_rooms (code, host_user_id, status, voice_enabled, cards_json, players_json, match_gen, created_at, updated_at)
           VALUES (?, ?, 'lobby', ?, ?, ?, 1, ?, ?)`,
        )
        .bind(code, playerId, voiceEnabled, JSON.stringify(cards), JSON.stringify([hostPlayer]), now, now)
        .run();

      const row = await db.prepare(`SELECT * FROM kanban_rooms WHERE code = ?`).bind(code).first<KanbanRoomRow>();
      return json({ room: formatRoomResponse(row!, playerId) });
    }

    const code = String(body.code || '').trim();
    if (!/^\d{5}$/.test(code)) return json({ error: 'INVALID_CODE' }, 400);

    const row = await db.prepare(`SELECT * FROM kanban_rooms WHERE code = ?`).bind(code).first<KanbanRoomRow>();
    if (!row) return json({ error: 'ROOM_NOT_FOUND' }, 404);

    let players = JSON.parse(row.players_json) as KanbanRoomPlayer[];
    let cards = JSON.parse(row.cards_json) as KanbanRoomCard[];

    if (action === 'join') {
      const nickname = sanitizeNick(body.nickname, user.defaultNick);
      const characterId = typeof body.characterId === 'string' && body.characterId ? body.characterId.slice(0, 32) : 'diogo';
      const existing = players.find((p) => p.userId === playerId);
      if (existing) {
        existing.nickname = nickname;
        existing.characterId = characterId;
        existing.updatedAt = now;
      } else {
        if (row.status !== 'lobby') return json({ error: 'ROOM_ALREADY_STARTED' }, 409);
        if (players.length >= 12) return json({ error: 'ROOM_FULL' }, 409);
        const slot = players.length;
        players.push({
          userId: playerId,
          nickname,
          characterId,
          slot,
          x: slotSpawnX(slot),
          z: 6.2,
          yaw: Math.PI,
          carryingCardId: null,
          placedCount: 0,
          score: 0,
          speakingUntil: 0,
          updatedAt: now,
        });
      }
      await db
        .prepare(`UPDATE kanban_rooms SET players_json = ?, updated_at = ? WHERE code = ?`)
        .bind(JSON.stringify(players), now, code)
        .run();
      const updated = await db.prepare(`SELECT * FROM kanban_rooms WHERE code = ?`).bind(code).first<KanbanRoomRow>();
      return json({ room: formatRoomResponse(updated!, playerId) });
    }

    if (action === 'leave') {
      players = players
        .filter((p) => p.userId !== playerId)
        .map((p, idx) => ({ ...p, slot: idx }));
      await db.prepare(`DELETE FROM kanban_room_players WHERE room_code = ? AND user_id = ?`).bind(code, playerId).run();

      if (players.length === 0) {
        await db.prepare(`DELETE FROM kanban_voice_chunks WHERE room_code = ?`).bind(code).run();
        await db.prepare(`DELETE FROM kanban_rooms WHERE code = ?`).bind(code).run();
        return json({ left: true, deleted: true });
      }
      const nextHost = row.host_user_id === playerId ? players[0]!.userId : row.host_user_id;
      await db
        .prepare(`UPDATE kanban_rooms SET host_user_id = ?, players_json = ?, updated_at = ? WHERE code = ?`)
        .bind(nextHost, JSON.stringify(players), now, code)
        .run();
      const updated = await db.prepare(`SELECT * FROM kanban_rooms WHERE code = ?`).bind(code).first<KanbanRoomRow>();
      return json({ left: true, room: formatRoomResponse(updated!, playerId) });
    }

    if (action === 'toggle_voice') {
      if (row.host_user_id !== playerId) return json({ error: 'FORBIDDEN' }, 403);
      const nextVoice = body.voiceEnabled === undefined ? (Number(row.voice_enabled) === 1 ? 0 : 1) : body.voiceEnabled ? 1 : 0;
      await db
        .prepare(`UPDATE kanban_rooms SET voice_enabled = ?, updated_at = ? WHERE code = ?`)
        .bind(nextVoice, now, code)
        .run();
      const updated = await db.prepare(`SELECT * FROM kanban_rooms WHERE code = ?`).bind(code).first<KanbanRoomRow>();
      const merged = await loadMergedPlayers(db, updated!);
      return json({ room: formatRoomResponse(updated!, playerId, merged) });
    }

    if (action === 'start' || action === 'restart') {
      if (row.host_user_id !== playerId) return json({ error: 'FORBIDDEN' }, 403);
      const nextGen = action === 'restart' ? Number(row.match_gen ?? 1) + 1 : Number(row.match_gen ?? 1);
      const nextCharId =
        typeof body.characterId === 'string' && body.characterId ? body.characterId.slice(0, 32) : undefined;
      const freshCards =
        action === 'start' && Array.isArray(body.cards) && body.cards.length >= 2
          ? buildInitialCards(body.cards)
          : cards.map((c, idx) => {
              const base = buildInitialCards(cards)[idx]!;
              return { ...base, id: c.id, refTag: c.refTag, title: c.title, targetStatus: c.targetStatus };
            });

      players = players.map((p, idx) => ({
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
      await db.prepare(`DELETE FROM kanban_room_players WHERE room_code = ?`).bind(code).run();
      await db
        .prepare(
          `UPDATE kanban_rooms SET status = 'playing', cards_json = ?, players_json = ?, match_gen = ?, updated_at = ? WHERE code = ?`,
        )
        .bind(JSON.stringify(freshCards), JSON.stringify(players), nextGen, now, code)
        .run();
      const updated = await db.prepare(`SELECT * FROM kanban_rooms WHERE code = ?`).bind(code).first<KanbanRoomRow>();
      return json({ room: formatRoomResponse(updated!, playerId) });
    }

    if (action === 'voice') {
      if (Number(row.voice_enabled) !== 1) return json({ error: 'VOICE_DISABLED' }, 403);
      const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
      if (!dataUrl.startsWith('data:audio/') || dataUrl.length > 220_000) {
        return json({ error: 'BAD_AUDIO' }, 400);
      }
      const me = players.find((p) => p.userId === playerId);
      const nick = me?.nickname ?? user.defaultNick;
      const chunkId = `${now}_${Math.random().toString(36).slice(2, 8)}`;
      await db.prepare(`DELETE FROM kanban_voice_chunks WHERE room_code = ? AND created_at < ?`).bind(code, now - 4000).run();
      await db
        .prepare(
          `INSERT INTO kanban_voice_chunks (id, room_code, user_id, nickname, data_url, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(chunkId, code, playerId, nick, dataUrl, now)
        .run();

      // Marca speakingUntil no estado do jogador
      if (me) {
        const prev = await db
          .prepare(`SELECT state_json FROM kanban_room_players WHERE room_code = ? AND user_id = ?`)
          .bind(code, playerId)
          .first<{ state_json: string }>();
        let parsed: Record<string, unknown> = {};
        if (prev) {
          try {
            parsed = JSON.parse(prev.state_json) as Record<string, unknown>;
          } catch {
            // ignore
          }
        }
        parsed.speakingUntil = now + 1000;
        parsed.matchGen = Number(row.match_gen ?? 1);
        parsed.updatedAt = now;
        await db
          .prepare(
            `INSERT INTO kanban_room_players (room_code, user_id, state_json, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(room_code, user_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
          )
          .bind(code, playerId, JSON.stringify(parsed), now)
          .run();
      }
      return json({ ok: true, id: chunkId });
    }

    if (action === 'sync') {
      const reqMatchGen = body.matchGen === undefined ? Number(row.match_gen ?? 1) : Number(body.matchGen);
      const meBase = players.find((p) => p.userId === playerId);
      if (meBase && reqMatchGen === Number(row.match_gen ?? 1)) {
        const liveState = {
          characterId: typeof body.characterId === 'string' && body.characterId ? body.characterId.slice(0, 32) : meBase.characterId,
          x: typeof body.x === 'number' ? body.x : meBase.x,
          z: typeof body.z === 'number' ? body.z : meBase.z,
          yaw: typeof body.yaw === 'number' ? body.yaw : meBase.yaw,
          carryingCardId: body.carryingCardId === null ? null : typeof body.carryingCardId === 'string' ? body.carryingCardId : meBase.carryingCardId,
          speakingUntil: body.speaking === true ? now + 900 : 0,
          matchGen: Number(row.match_gen ?? 1),
          updatedAt: now,
        };
        await db
          .prepare(
            `INSERT INTO kanban_room_players (room_code, user_id, state_json, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(room_code, user_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
          )
          .bind(code, playerId, JSON.stringify(liveState), now)
          .run();
      }

      let roomChanged = false;
      let nextStatus = row.status;
      if (
        row.status === 'playing' &&
        reqMatchGen === Number(row.match_gen ?? 1) &&
        body.placeCard &&
        typeof body.placeCard === 'object'
      ) {
        const pc = body.placeCard as { cardId?: unknown; laneKey?: unknown };
        const card = cards.find((c) => c.id === pc.cardId);
        const me = players.find((p) => p.userId === playerId);
        if (card && !card.placed && me) {
          if (pc.laneKey === card.targetStatus) {
            card.placed = true;
            card.placedByUserId = playerId;
            card.placedByNickname = me.nickname;
            me.placedCount += 1;
            me.score += 100;
            me.carryingCardId = null;
          } else {
            me.score = Math.max(0, me.score - 25);
          }
          roomChanged = true;
          if (cards.every((c) => c.placed)) {
            nextStatus = 'finished';
          }
          await db
            .prepare(`UPDATE kanban_rooms SET status = ?, cards_json = ?, players_json = ?, updated_at = ? WHERE code = ?`)
            .bind(nextStatus, JSON.stringify(cards), JSON.stringify(players), now, code)
            .run();
        }
      }

      const freshRow = roomChanged
        ? await db.prepare(`SELECT * FROM kanban_rooms WHERE code = ?`).bind(code).first<KanbanRoomRow>()
        : row;
      const mergedPlayers = await loadMergedPlayers(db, freshRow!);
      const sinceVoice = Number(body.sinceVoice ?? 0);
      const voiceChunks =
        Number(freshRow!.voice_enabled) === 1
          ? await loadRecentVoiceChunks(db, code, playerId, sinceVoice, now)
          : [];
      return json({ room: formatRoomResponse(freshRow!, playerId, mergedPlayers, cards, voiceChunks) });
    }

    return json({ error: 'BAD_ACTION' }, 400);
  } catch (e) {
    console.warn('kanban-room post error', e);
    return json({ error: 'AUTH_UNAVAILABLE' }, 500);
  }
};

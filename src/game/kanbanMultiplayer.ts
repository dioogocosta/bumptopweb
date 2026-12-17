/**
 * Cliente Multiplayer Online + Chat de Voz Push-to-Talk do Kanban Rush 3D (`/api/kanban-room`).
 * Inclui fallback automático via localStorage/BroadcastChannel quando `/api/kanban-room`
 * não está disponível (ex.: vite preview local sem Wrangler).
 */
import type { TronAuthHeaders } from './tronMultiplayer';

export type KanbanStatusKey = 'backlog' | 'executing' | 'blocked' | 'done';

export interface KanbanOnlineCard {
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

export interface KanbanOnlinePlayer {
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

export interface KanbanStanding {
  placement: number;
  userId: string;
  nickname: string;
  characterId: string;
  placedCount: number;
  score: number;
  isWinner: boolean;
}

export interface KanbanVoiceChunk {
  id: string;
  userId: string;
  nickname: string;
  dataUrl: string;
  createdAt: number;
}

export interface KanbanOnlineRoom {
  code: string;
  status: 'lobby' | 'playing' | 'finished';
  voiceEnabled: boolean;
  matchGen: number;
  isHost: boolean;
  myUserId: string;
  players: KanbanOnlinePlayer[];
  cards: KanbanOnlineCard[];
  standings: KanbanStanding[];
  voiceChunks?: KanbanVoiceChunk[];
  updatedAt: number;
  serverNow?: number;
}

const LOCAL_ROOMS_KEY = 'bumptop.kanban.localRooms';
const LOCAL_VOICE_KEY = 'bumptop.kanban.localVoice';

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

let memClientId: string | null = null;
export function getTabClientId(): string {
  if (memClientId) return memClientId;
  try {
    const key = 'bumptop.kanban.tabClientId';
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = `c_${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(key, id);
    }
    memClientId = id;
    return id;
  } catch {
    memClientId = `c_${Math.random().toString(36).slice(2, 10)}`;
    return memClientId;
  }
}

function buildHeaders(auth?: TronAuthHeaders): HeadersInit {
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Client-Id': getTabClientId(),
  };
  if (auth?.taigaToken) h['Authorization'] = `Bearer ${auth.taigaToken}`;
  if (auth?.taigaName) h['X-Taiga-Name'] = auth.taigaName;
  return h;
}

export async function createKanbanRoom(opts: {
  nickname: string;
  characterId: string;
  voiceEnabled: boolean;
  cards?: Array<{ id: string; refTag: string; title: string; targetStatus: KanbanStatusKey }>;
  auth?: TronAuthHeaders;
}): Promise<KanbanOnlineRoom | null> {
  try {
    const res = await fetch('/api/kanban-room', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(opts.auth),
      body: JSON.stringify({
        action: 'create',
        nickname: opts.nickname,
        characterId: opts.characterId,
        voiceEnabled: opts.voiceEnabled,
        cards: opts.cards,
      }),
    });
    if (res.status === 404 || res.status === 503) {
      return localCreateRoom(opts);
    }
    if (!res.ok) return null;
    const data = (await res.json()) as { room: KanbanOnlineRoom };
    return data.room;
  } catch {
    return localCreateRoom(opts);
  }
}

export async function joinKanbanRoom(opts: {
  code: string;
  nickname: string;
  characterId: string;
  auth?: TronAuthHeaders;
}): Promise<{ room?: KanbanOnlineRoom; error?: string }> {
  try {
    const res = await fetch('/api/kanban-room', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(opts.auth),
      body: JSON.stringify({
        action: 'join',
        code: opts.code.trim(),
        nickname: opts.nickname,
        characterId: opts.characterId,
      }),
    });
    if (res.status === 404 && !res.headers.get('content-type')?.includes('application/json')) {
      return localJoinRoom(opts);
    }
    if (res.status === 503) return localJoinRoom(opts);
    const data = (await res.json().catch(() => ({}))) as { room?: KanbanOnlineRoom; error?: string };
    if (!res.ok) return { error: data.error || 'ROOM_NOT_FOUND' };
    return { room: data.room };
  } catch {
    return localJoinRoom(opts);
  }
}

export async function fetchKanbanRoom(
  code: string,
  auth?: TronAuthHeaders,
  sinceVoice = 0,
): Promise<KanbanOnlineRoom | null> {
  try {
    const res = await fetch(
      `/api/kanban-room?code=${encodeURIComponent(code.trim())}&sinceVoice=${sinceVoice}`,
      {
        credentials: 'same-origin',
        headers: buildHeaders(auth),
      },
    );
    if (res.status === 404 && !res.headers.get('content-type')?.includes('application/json')) {
      return localGetRoom(code, auth, sinceVoice);
    }
    if (res.status === 503) return localGetRoom(code, auth, sinceVoice);
    if (!res.ok) return null;
    const data = (await res.json()) as { room: KanbanOnlineRoom };
    return data.room;
  } catch {
    return localGetRoom(code, auth, sinceVoice);
  }
}

export async function startKanbanRoom(
  code: string,
  auth?: TronAuthHeaders,
  cards?: Array<{ id: string; refTag: string; title: string; targetStatus: KanbanStatusKey }>,
): Promise<KanbanOnlineRoom | null> {
  try {
    const res = await fetch('/api/kanban-room', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(auth),
      body: JSON.stringify({ action: 'start', code, cards }),
    });
    if (res.status === 404 || res.status === 503) return localStartRoom(code, auth, cards);
    if (!res.ok) return null;
    const data = (await res.json()) as { room: KanbanOnlineRoom };
    return data.room;
  } catch {
    return localStartRoom(code, auth, cards);
  }
}

export async function restartKanbanRoom(
  code: string,
  characterId: string,
  auth?: TronAuthHeaders,
): Promise<KanbanOnlineRoom | null> {
  try {
    const res = await fetch('/api/kanban-room', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(auth),
      body: JSON.stringify({ action: 'restart', code, characterId }),
    });
    if (res.status === 404 || res.status === 503) return localRestartRoom(code, characterId, auth);
    if (!res.ok) return null;
    const data = (await res.json()) as { room: KanbanOnlineRoom };
    return data.room;
  } catch {
    return localRestartRoom(code, characterId, auth);
  }
}

export async function toggleKanbanRoomVoice(
  code: string,
  voiceEnabled: boolean,
  auth?: TronAuthHeaders,
): Promise<KanbanOnlineRoom | null> {
  try {
    const res = await fetch('/api/kanban-room', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(auth),
      body: JSON.stringify({ action: 'toggle_voice', code, voiceEnabled }),
    });
    if (res.status === 404 || res.status === 503) return localToggleVoice(code, voiceEnabled, auth);
    if (!res.ok) return null;
    const data = (await res.json()) as { room: KanbanOnlineRoom };
    return data.room;
  } catch {
    return localToggleVoice(code, voiceEnabled, auth);
  }
}

export async function syncKanbanRoom(opts: {
  code: string;
  matchGen: number;
  characterId: string;
  x: number;
  z: number;
  yaw: number;
  carryingCardId: string | null;
  speaking?: boolean;
  sinceVoice?: number;
  placeCard?: { cardId: string; laneKey: KanbanStatusKey };
  auth?: TronAuthHeaders;
}): Promise<KanbanOnlineRoom | null> {
  try {
    const res = await fetch('/api/kanban-room', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(opts.auth),
      body: JSON.stringify({
        action: 'sync',
        code: opts.code,
        matchGen: opts.matchGen,
        characterId: opts.characterId,
        x: opts.x,
        z: opts.z,
        yaw: opts.yaw,
        carryingCardId: opts.carryingCardId,
        speaking: opts.speaking,
        sinceVoice: opts.sinceVoice ?? 0,
        placeCard: opts.placeCard,
      }),
    });
    if (res.status === 404 || res.status === 503) return localSyncRoom(opts);
    if (!res.ok) return null;
    const data = (await res.json()) as { room: KanbanOnlineRoom };
    return data.room;
  } catch {
    return localSyncRoom(opts);
  }
}

export async function leaveKanbanRoom(
  code: string,
  auth?: TronAuthHeaders,
  keepalive = false,
): Promise<void> {
  try {
    const res = await fetch('/api/kanban-room', {
      method: 'POST',
      credentials: 'same-origin',
      keepalive,
      headers: buildHeaders(auth),
      body: JSON.stringify({ action: 'leave', code }),
    });
    if (res.status === 404 || res.status === 503) {
      localLeaveRoom(code, auth);
    }
  } catch {
    localLeaveRoom(code, auth);
  }
}

export async function sendKanbanVoiceChunk(
  code: string,
  dataUrl: string,
  auth?: TronAuthHeaders,
): Promise<boolean> {
  try {
    const res = await fetch('/api/kanban-room', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(auth),
      body: JSON.stringify({ action: 'voice', code, dataUrl }),
    });
    if (res.status === 404 || res.status === 503) {
      return localSendVoice(code, dataUrl, auth);
    }
    return res.ok;
  } catch {
    return localSendVoice(code, dataUrl, auth);
  }
}

// ---------------------------------------------------------------------------
// Gerenciador de Áudio Push-to-Talk (Tecla V ou Botão Microfone Mobile)
// ---------------------------------------------------------------------------

export class KanbanVoiceManager {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private recording = false;
  private disposed = false;
  private playedIds = new Set<string>();
  private lastVoiceTs = 0;
  private onChunkReady: (dataUrl: string) => void;
  private onTalkingChange?: (talking: boolean) => void;
  private onError?: (msg: string) => void;

  constructor(opts: {
    onChunkReady: (dataUrl: string) => void;
    onTalkingChange?: (talking: boolean) => void;
    onError?: (msg: string) => void;
  }) {
    this.onChunkReady = opts.onChunkReady;
    this.onTalkingChange = opts.onTalkingChange;
    this.onError = opts.onError;
  }

  isTalking(): boolean {
    return this.recording;
  }

  getLastVoiceTs(): number {
    return this.lastVoiceTs;
  }

  async startTalking(): Promise<void> {
    if (this.disposed || this.recording) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.onError?.('Microfone indisponível neste navegador.');
      return;
    }
    this.recording = true;
    this.onTalkingChange?.(true);
    try {
      if (!this.stream) {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      }
      if (!this.recording || this.disposed) return;

      const mimeType =
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';

      const rec = mimeType
        ? new MediaRecorder(this.stream, { mimeType, audioBitsPerSecond: 24000 })
        : new MediaRecorder(this.stream);
      this.recorder = rec;
      rec.ondataavailable = (ev) => {
        if (this.disposed || !ev.data || ev.data.size < 200) return;
        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string' && !this.disposed) {
            this.onChunkReady(reader.result);
          }
        };
        reader.readAsDataURL(ev.data);
      };
      rec.start(320);
    } catch {
      this.recording = false;
      this.onTalkingChange?.(false);
      this.onError?.('Permissão de microfone negada.');
    }
  }

  stopTalking(): void {
    if (!this.recording) return;
    this.recording = false;
    this.onTalkingChange?.(false);
    try {
      if (this.recorder && this.recorder.state !== 'inactive') {
        this.recorder.stop();
      }
    } catch {
      // ignore
    }
    this.recorder = null;
  }

  playIncomingChunks(chunks?: KanbanVoiceChunk[], enabled = true): void {
    if (!enabled || !chunks?.length || this.disposed) return;
    for (const c of chunks) {
      if (c.createdAt > this.lastVoiceTs) this.lastVoiceTs = c.createdAt;
      if (this.playedIds.has(c.id)) continue;
      this.playedIds.add(c.id);
      if (this.playedIds.size > 200) {
        const first = this.playedIds.values().next().value;
        if (first) this.playedIds.delete(first);
      }
      try {
        const audio = new Audio(c.dataUrl);
        audio.volume = 0.95;
        void audio.play().catch(() => {});
      } catch {
        // ignore
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopTalking();
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Fallback Local (localStorage + BroadcastChannel)
// ---------------------------------------------------------------------------

interface LocalRoomStore {
  code: string;
  hostUserId: string;
  status: 'lobby' | 'playing' | 'finished';
  voiceEnabled: boolean;
  matchGen: number;
  cards: KanbanOnlineCard[];
  players: KanbanOnlinePlayer[];
  updatedAt: number;
}

function getLocalUserId(auth?: TronAuthHeaders): string {
  if (auth?.localUserId) return auth.localUserId;
  try {
    const key = 'bumptop.kanban.localUserId';
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = `local_${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(key, id);
    }
    return id;
  } catch {
    return 'local_player';
  }
}

function readLocalRooms(): Record<string, LocalRoomStore> {
  try {
    const raw = localStorage.getItem(LOCAL_ROOMS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, LocalRoomStore>) : {};
  } catch {
    return {};
  }
}

function writeLocalRooms(rooms: Record<string, LocalRoomStore>): void {
  try {
    localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(rooms));
  } catch {
    // ignore
  }
}

function buildLocalCards(
  src?: Array<{ id: string; refTag: string; title: string; targetStatus: KanbanStatusKey }>,
): KanbanOnlineCard[] {
  const list = src && src.length >= 2 ? src.slice(0, 12) : DEFAULT_CARDS;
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

function computeLocalStandings(players: KanbanOnlinePlayer[]): KanbanStanding[] {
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

function toOnlineRoom(
  r: LocalRoomStore,
  myUserId: string,
  voiceChunks: KanbanVoiceChunk[] = [],
): KanbanOnlineRoom {
  return {
    code: r.code,
    status: r.status,
    voiceEnabled: r.voiceEnabled,
    matchGen: r.matchGen,
    isHost: r.hostUserId === myUserId,
    myUserId,
    players: r.players,
    cards: r.cards,
    standings: r.status === 'finished' ? computeLocalStandings(r.players) : [],
    voiceChunks,
    updatedAt: r.updatedAt,
    serverNow: Date.now(),
  };
}

function localCreateRoom(opts: {
  nickname: string;
  characterId: string;
  voiceEnabled: boolean;
  cards?: Array<{ id: string; refTag: string; title: string; targetStatus: KanbanStatusKey }>;
  auth?: TronAuthHeaders;
}): KanbanOnlineRoom {
  const rooms = readLocalRooms();
  const code = String(10000 + Math.floor(Math.random() * 90000));
  const myUserId = getLocalUserId(opts.auth);
  const now = Date.now();
  const room: LocalRoomStore = {
    code,
    hostUserId: myUserId,
    status: 'lobby',
    voiceEnabled: opts.voiceEnabled,
    matchGen: 1,
    cards: buildLocalCards(opts.cards),
    players: [
      {
        userId: myUserId,
        nickname: opts.nickname.trim() || 'Jogador',
        characterId: opts.characterId || 'diogo',
        slot: 0,
        x: 0,
        z: 6.2,
        yaw: Math.PI,
        carryingCardId: null,
        placedCount: 0,
        score: 0,
        speakingUntil: 0,
        updatedAt: now,
      },
    ],
    updatedAt: now,
  };
  rooms[code] = room;
  writeLocalRooms(rooms);
  return toOnlineRoom(room, myUserId);
}

function localJoinRoom(opts: {
  code: string;
  nickname: string;
  characterId: string;
  auth?: TronAuthHeaders;
}): { room?: KanbanOnlineRoom; error?: string } {
  const rooms = readLocalRooms();
  const r = rooms[opts.code.trim()];
  if (!r) return { error: 'ROOM_NOT_FOUND' };
  const myUserId = getLocalUserId(opts.auth);
  const now = Date.now();
  const existing = r.players.find((p) => p.userId === myUserId);
  if (existing) {
    existing.nickname = opts.nickname.trim() || existing.nickname;
    existing.characterId = opts.characterId || existing.characterId;
    existing.updatedAt = now;
  } else {
    if (r.status !== 'lobby') return { error: 'ROOM_ALREADY_STARTED' };
    if (r.players.length >= 12) return { error: 'ROOM_FULL' };
    const slot = r.players.length;
    r.players.push({
      userId: myUserId,
      nickname: opts.nickname.trim() || `Jogador ${slot + 1}`,
      characterId: opts.characterId || 'diogo',
      slot,
      x: (slot % 2 === 0 ? -1 : 1) * Math.ceil(slot / 2) * 2.2,
      z: 6.2,
      yaw: Math.PI,
      carryingCardId: null,
      placedCount: 0,
      score: 0,
      speakingUntil: 0,
      updatedAt: now,
    });
  }
  r.updatedAt = now;
  writeLocalRooms(rooms);
  return { room: toOnlineRoom(r, myUserId) };
}

function localGetVoiceChunks(code: string, myUserId: string, sinceVoice: number): KanbanVoiceChunk[] {
  try {
    const raw = localStorage.getItem(LOCAL_VOICE_KEY);
    if (!raw) return [];
    const all = JSON.parse(raw) as Array<KanbanVoiceChunk & { roomCode: string }>;
    const now = Date.now();
    const fresh = all.filter((c) => now - c.createdAt < 4000);
    if (fresh.length !== all.length) localStorage.setItem(LOCAL_VOICE_KEY, JSON.stringify(fresh));
    return fresh.filter((c) => c.roomCode === code && c.userId !== myUserId && c.createdAt > sinceVoice);
  } catch {
    return [];
  }
}

function localSendVoice(code: string, dataUrl: string, auth?: TronAuthHeaders): boolean {
  try {
    const rooms = readLocalRooms();
    const r = rooms[code];
    if (!r || !r.voiceEnabled) return false;
    const myUserId = getLocalUserId(auth);
    const me = r.players.find((p) => p.userId === myUserId);
    const now = Date.now();
    const raw = localStorage.getItem(LOCAL_VOICE_KEY);
    const all = raw ? (JSON.parse(raw) as Array<KanbanVoiceChunk & { roomCode: string }>) : [];
    const fresh = all.filter((c) => now - c.createdAt < 4000);
    fresh.push({
      id: `${now}_${Math.random().toString(36).slice(2, 7)}`,
      roomCode: code,
      userId: myUserId,
      nickname: me?.nickname ?? 'Jogador',
      dataUrl,
      createdAt: now,
    });
    localStorage.setItem(LOCAL_VOICE_KEY, JSON.stringify(fresh));
    if (me) {
      me.speakingUntil = now + 1000;
      writeLocalRooms(rooms);
    }
    return true;
  } catch {
    return false;
  }
}

function localGetRoom(code: string, auth?: TronAuthHeaders, sinceVoice = 0): KanbanOnlineRoom | null {
  const rooms = readLocalRooms();
  const r = rooms[code.trim()];
  if (!r) return null;
  const myUserId = getLocalUserId(auth);
  return toOnlineRoom(r, myUserId, r.voiceEnabled ? localGetVoiceChunks(code.trim(), myUserId, sinceVoice) : []);
}

function localStartRoom(
  code: string,
  auth?: TronAuthHeaders,
  cards?: Array<{ id: string; refTag: string; title: string; targetStatus: KanbanStatusKey }>,
): KanbanOnlineRoom | null {
  const rooms = readLocalRooms();
  const r = rooms[code];
  if (!r) return null;
  const myUserId = getLocalUserId(auth);
  if (r.hostUserId !== myUserId) return null;
  r.status = 'playing';
  if (cards && cards.length >= 2) r.cards = buildLocalCards(cards);
  r.players = r.players.map((p, idx) => ({
    ...p,
    slot: idx,
    carryingCardId: null,
    placedCount: 0,
    score: 0,
    updatedAt: Date.now(),
  }));
  r.updatedAt = Date.now();
  writeLocalRooms(rooms);
  return toOnlineRoom(r, myUserId);
}

function localRestartRoom(code: string, characterId: string, auth?: TronAuthHeaders): KanbanOnlineRoom | null {
  const rooms = readLocalRooms();
  const r = rooms[code];
  if (!r) return null;
  const myUserId = getLocalUserId(auth);
  if (r.hostUserId !== myUserId) return null;
  r.status = 'playing';
  r.matchGen += 1;
  r.cards = buildLocalCards(
    r.cards.map((c) => ({ id: c.id, refTag: c.refTag, title: c.title, targetStatus: c.targetStatus })),
  );
  r.players = r.players.map((p, idx) => ({
    ...p,
    slot: idx,
    characterId: p.userId === myUserId && characterId ? characterId : p.characterId,
    x: (idx % 2 === 0 ? -1 : 1) * Math.ceil(idx / 2) * 2.2,
    z: 6.2,
    yaw: Math.PI,
    carryingCardId: null,
    placedCount: 0,
    score: 0,
    updatedAt: Date.now(),
  }));
  r.updatedAt = Date.now();
  writeLocalRooms(rooms);
  return toOnlineRoom(r, myUserId);
}

function localToggleVoice(code: string, voiceEnabled: boolean, auth?: TronAuthHeaders): KanbanOnlineRoom | null {
  const rooms = readLocalRooms();
  const r = rooms[code];
  if (!r) return null;
  r.voiceEnabled = voiceEnabled;
  r.updatedAt = Date.now();
  writeLocalRooms(rooms);
  return toOnlineRoom(r, getLocalUserId(auth));
}

function localSyncRoom(opts: {
  code: string;
  matchGen: number;
  characterId: string;
  x: number;
  z: number;
  yaw: number;
  carryingCardId: string | null;
  speaking?: boolean;
  sinceVoice?: number;
  placeCard?: { cardId: string; laneKey: KanbanStatusKey };
  auth?: TronAuthHeaders;
}): KanbanOnlineRoom | null {
  const rooms = readLocalRooms();
  const r = rooms[opts.code];
  if (!r) return null;
  const myUserId = getLocalUserId(opts.auth);
  const now = Date.now();
  const me = r.players.find((p) => p.userId === myUserId);
  if (me && opts.matchGen === r.matchGen) {
    me.characterId = opts.characterId || me.characterId;
    me.x = opts.x;
    me.z = opts.z;
    me.yaw = opts.yaw;
    me.carryingCardId = opts.carryingCardId;
    if (opts.speaking) me.speakingUntil = now + 900;
    me.updatedAt = now;

    if (opts.placeCard && r.status === 'playing') {
      const card = r.cards.find((c) => c.id === opts.placeCard!.cardId);
      if (card && !card.placed) {
        if (opts.placeCard.laneKey === card.targetStatus) {
          card.placed = true;
          card.placedByUserId = myUserId;
          card.placedByNickname = me.nickname;
          me.placedCount += 1;
          me.score += 100;
          me.carryingCardId = null;
        } else {
          me.score = Math.max(0, me.score - 25);
        }
        if (r.cards.every((c) => c.placed)) {
          r.status = 'finished';
        }
      }
    }
    r.updatedAt = now;
    writeLocalRooms(rooms);
  }
  return toOnlineRoom(r, myUserId, r.voiceEnabled ? localGetVoiceChunks(opts.code, myUserId, opts.sinceVoice ?? 0) : []);
}

function localLeaveRoom(code: string, auth?: TronAuthHeaders): void {
  const rooms = readLocalRooms();
  const r = rooms[code];
  if (!r) return;
  const myUserId = getLocalUserId(auth);
  r.players = r.players.filter((p) => p.userId !== myUserId).map((p, idx) => ({ ...p, slot: idx }));
  if (r.players.length === 0) {
    delete rooms[code];
  } else {
    if (r.hostUserId === myUserId) r.hostUserId = r.players[0]!.userId;
    r.updatedAt = Date.now();
  }
  writeLocalRooms(rooms);
}

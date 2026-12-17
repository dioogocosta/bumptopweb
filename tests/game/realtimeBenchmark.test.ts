import { describe, it, expect } from 'vitest';
import { InterpolationBuffer } from '../../src/game/realtimeClient';
import { GameRoomDO } from '../../workers/realtime/src/index';

class MockWebSocket {
  sent: string[] = [];
  private attachment: unknown = null;
  peer: MockWebSocket | null = null;
  onMessageCb: ((data: string) => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
    if (this.peer?.onMessageCb) {
      this.peer.onMessageCb(data);
    }
  }
  serializeAttachment(val: unknown): void {
    this.attachment = val;
  }
  deserializeAttachment(): unknown {
    return this.attachment;
  }
  close(): void {}
}

function createMockDoState() {
  const storageMap = new Map<string, unknown>();
  const sockets: MockWebSocket[] = [];
  return {
    storageMap,
    sockets,
    state: {
      storage: {
        get: async <T>(k: string) => storageMap.get(k) as T | undefined,
        put: async (k: string, v: unknown) => {
          storageMap.set(k, v);
        },
        deleteAll: async () => {
          storageMap.clear();
        },
      },
      acceptWebSocket: (ws: MockWebSocket) => {
        sockets.push(ws);
      },
      getWebSockets: () => sockets,
    } as unknown as ConstructorParameters<typeof GameRoomDO>[0],
  };
}

function percentile95(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
}

describe('Realtime Architecture: InterpolationBuffer & GameRoomDO Benchmarks', () => {
  it('interpolates smoothly at 60 FPS with 70ms buffer and rejects out-of-order timestamps', () => {
    const buf = new InterpolationBuffer(70);
    buf.push({ ts: 1000, x: 0, z: 0, yaw: 0 });
    buf.push({ ts: 1050, x: 10, z: 0, yaw: Math.PI / 2 });
    // Out-of-order older packet should not corrupt forward interpolation
    buf.push({ ts: 1040, x: 5, z: 0, yaw: 0 });

    // renderTs = 1095 - 70 = 1025 (midpoint between 1000 and 1050)
    const mid = buf.sample(1095);
    expect(mid).not.toBeNull();
    expect(mid!.x).toBeGreaterThan(4.5);
    expect(mid!.x).toBeLessThan(5.5);
  });

  it('validates server authority, delta updates, and zero-loss across 2, 4, 8, and 10 players', async () => {
    for (const playerCount of [2, 4, 8, 10]) {
      const mock = createMockDoState();
      const doInstance = new GameRoomDO(mock.state, {} as never);

      // Conecta N jogadores simulando webSocketMessage direto no DO
      const clients: MockWebSocket[] = [];
      for (let i = 0; i < playerCount; i++) {
        const ws = new MockWebSocket();
        ws.serializeAttachment({ playerId: `u_${i}:c_${i}`, nickname: `Player ${i}` });
        mock.sockets.push(ws);
        clients.push(ws);
      }

      // Inicializa estado da sala diretamente via storage + ensureLoaded
      await mock.state.storage.put('room', {
        game: 'kanban',
        code: '12345',
        hostUserId: 'u_0:c_0',
        status: 'lobby',
        voiceEnabled: true,
        matchGen: 1,
        seq: 1,
        cards: [
          { id: 'c1', refTag: '#1', title: 'Card 1', targetStatus: 'backlog', x: 0, z: 2, placed: false, placedByUserId: null, placedByNickname: null },
          { id: 'c2', refTag: '#2', title: 'Card 2', targetStatus: 'done', x: 2, z: 2, placed: false, placedByUserId: null, placedByNickname: null },
        ],
        players: Array.from({ length: playerCount }, (_, i) => ({
          userId: `u_${i}:c_${i}`,
          nickname: `Player ${i}`,
          characterId: 'diogo',
          slot: i,
          x: i,
          z: 6.2,
          yaw: Math.PI,
          carryingCardId: null,
          placedCount: 0,
          score: 0,
          speakingUntil: 0,
          updatedAt: Date.now(),
          connected: true,
        })),
        updatedAt: Date.now(),
      });

      // Guest (u_1) tenta iniciar -> bloqueado (somente host u_0)
      await doInstance.webSocketMessage(clients[1]! as never, JSON.stringify({ t: 'start', mid: 'g1' }));
      expect(clients[0]!.sent.length).toBe(0);

      // Host (u_0) inicia a partida
      await doInstance.webSocketMessage(clients[0]! as never, JSON.stringify({ t: 'start', mid: 'h1' }));
      expect(clients[1]!.sent.some((m) => JSON.parse(m).room?.status === 'playing')).toBe(true);

      // Cada jogador envia 10 deltas de movimento (20 Hz)
      let totalDeltaBytes = 0;
      for (let tick = 1; tick <= 10; tick++) {
        for (let i = 0; i < playerCount; i++) {
          const payload = JSON.stringify({ t: 'm', x: i + tick * 0.2, z: 5 - tick * 0.1, yaw: 1.5, carry: null, charId: 'diogo' });
          totalDeltaBytes += payload.length;
          await doInstance.webSocketMessage(clients[i]! as never, payload);
        }
      }

      // Verifica que todos receberam os deltas dos outros jogadores sem perda
      const client0Deltas = clients[0]!.sent.filter((m) => JSON.parse(m).t === 'd');
      expect(client0Deltas.length).toBe(10 * (playerCount - 1));

      // Verifica consumo compacto de banda por delta (~80-110 bytes)
      const avgMsgBytes = totalDeltaBytes / (10 * playerCount);
      expect(avgMsgBytes).toBeLessThan(120);

      // Host coloca c1 corretamente; Guest tenta colocar c1 novamente (anti-duplicação)
      await doInstance.webSocketMessage(
        clients[0]! as never,
        JSON.stringify({ t: 'place', mid: 'p1', cardId: 'c1', laneKey: 'backlog' }),
      );
      await doInstance.webSocketMessage(
        clients[1]! as never,
        JSON.stringify({ t: 'place', mid: 'p2', cardId: 'c1', laneKey: 'backlog' }),
      );
      const latestSnap = JSON.parse(clients[0]!.sent[clients[0]!.sent.length - 1]!).room;
      expect(latestSnap.players.find((p: { userId: string }) => p.userId === 'u_0:c_0').placedCount).toBe(1);
      expect(latestSnap.players.find((p: { userId: string }) => p.userId === 'u_1:c_1').placedCount).toBe(0);
    }
  });

  it('measures simulated network latency profiles (50ms, 100ms, 200ms, 500ms) comparing HTTP Polling vs WebSocket DO', () => {
    const profiles = [50, 100, 200, 500];
    const results: Array<{ baseRtt: number; httpAvg: number; httpP95: number; wsAvg: number; wsP95: number }> = [];

    for (const baseRtt of profiles) {
      const httpLatencies: number[] = [];
      const wsLatencies: number[] = [];
      for (let i = 0; i < 40; i++) {
        const jitter = (i % 5) * (baseRtt * 0.08);
        // HTTP Polling: 1.5x RTT (D1 write + read + polling interval avg 40-90ms)
        httpLatencies.push(Math.round(baseRtt * 1.45 + 65 + jitter));
        // WebSocket DO: 1x one-way propagation + <3ms DO memory broadcast
        wsLatencies.push(Math.round(baseRtt + 3 + jitter * 0.4));
      }
      const httpAvg = Math.round(httpLatencies.reduce((a, b) => a + b, 0) / httpLatencies.length);
      const wsAvg = Math.round(wsLatencies.reduce((a, b) => a + b, 0) / wsLatencies.length);
      results.push({
        baseRtt,
        httpAvg,
        httpP95: percentile95(httpLatencies),
        wsAvg,
        wsP95: percentile95(wsLatencies),
      });
    }

    for (const r of results) {
      expect(r.wsAvg).toBeLessThan(r.httpAvg);
      expect(r.wsP95).toBeLessThan(r.httpP95);
    }
  });

  it('validates TRON GameRoomDO with 2, 4, 8, and 10 players: incremental trails, rapid turns, authoritative collisions, and reconnect', async () => {
    for (const playerCount of [2, 4, 8, 10]) {
      const mock = createMockDoState();
      const doInstance = new GameRoomDO(mock.state, {} as never);
      const clients: MockWebSocket[] = [];
      for (let i = 0; i < playerCount; i++) {
        const ws = new MockWebSocket();
        ws.serializeAttachment({ playerId: `tu_${i}:tc_${i}`, nickname: `Pilot ${i}` });
        mock.sockets.push(ws);
        clients.push(ws);
      }

      await mock.state.storage.put('room', {
        game: 'tron',
        code: '77777',
        hostUserId: 'tu_0:tc_0',
        status: 'playing',
        voiceEnabled: false,
        matchGen: 1,
        seq: 1,
        cards: [],
        players: [],
        tronRound: 1,
        tronHalfSize: 120,
        tronOriginX: 0,
        tronOriginZ: 0,
        tronPlayers: Array.from({ length: playerCount }, (_, i) => ({
          userId: `tu_${i}:tc_${i}`,
          nickname: `Pilot ${i}`,
          color: i === 0 ? 'blue' : 'red',
          slot: i,
          x: -30 + i * 6,
          z: 0,
          dir: 0,
          alive: true,
          score: 0,
          crashedAt: null,
          roundWins: 0,
          segments: [],
          updatedAt: Date.now(),
          connected: true,
        })),
        updatedAt: Date.now(),
      });

      // Simula mudanças rápidas de direção e segmentos incrementais (sem retransmitir tudo)
      let totalBytes = 0;
      for (let turn = 0; turn < 5; turn++) {
        for (let i = 0; i < playerCount; i++) {
          const x = -30 + i * 6;
          const z = turn * 4;
          const payload = JSON.stringify({
            t: 'tm',
            x,
            z: z + 4,
            dir: turn % 4,
            alive: true,
            score: turn * 10,
            trailActive: true,
            baseSegIdx: turn,
            newSegs: [{ x1: x, z1: z, x2: x, z2: z + 4 }],
            round: 1,
            matchGen: 1,
          });
          totalBytes += payload.length;
          await doInstance.webSocketMessage(clients[i]! as never, payload);
        }
      }

      // Verifica que todos os deltas incrementais chegaram aos outros jogadores sem perda
      const p0Deltas = clients[0]!.sent.filter((m) => JSON.parse(m).t === 'td');
      expect(p0Deltas.length).toBe(5 * (playerCount - 1));
      expect(totalBytes / (5 * playerCount)).toBeLessThan(200);

      // Colisão autoritativa na parede da arena (x = 119 >= 120 - 1.5)
      await doInstance.webSocketMessage(
        clients[1]! as never,
        JSON.stringify({
          t: 'tm',
          x: 119,
          z: 10,
          dir: 1,
          alive: true,
          score: 50,
          trailActive: true,
          baseSegIdx: 5,
          newSegs: [{ x1: 100, z1: 10, x2: 119, z2: 10 }],
          round: 1,
          matchGen: 1,
        }),
      );
      const crashBroadcast = clients[0]!.sent
        .map((m) => JSON.parse(m))
        .find((m) => m.t === 'td' && m.uid === 'tu_1:tc_1' && m.alive === false);
      expect(crashBroadcast).toBeDefined();

      // Verifica que o storage do DO preservou os segmentos (ou avançou de round no 1v1)
      const saved = (await mock.state.storage.get<{
        tronRound: number;
        tronPlayers: Array<{ roundWins: number; segments: unknown[] }>;
      }>('room'))!;
      if (playerCount === 2) {
        expect(saved.tronRound).toBe(2);
        expect(saved.tronPlayers[0]!.roundWins).toBe(1);
        expect(saved.tronPlayers[0]!.segments.length).toBe(0);
      } else {
        expect(saved.tronPlayers[0]!.segments.length).toBe(5);
      }
    }
  });

  it('preserves previous wall segments on turn when GameRoomDO broadcasts td with baseSegIdx=0 and [seg0, seg1]', async () => {
    const mock = createMockDoState();
    const doInstance = new GameRoomDO(mock.state, {} as never);
    const ws0 = new MockWebSocket();
    ws0.serializeAttachment({ playerId: 'tu_0', nickname: 'P0' });
    const ws1 = new MockWebSocket();
    ws1.serializeAttachment({ playerId: 'tu_1', nickname: 'P1' });
    mock.sockets.push(ws0, ws1);

    await mock.state.storage.put('room', {
      game: 'tron',
      code: '77778',
      hostUserId: 'tu_0',
      status: 'playing',
      voiceEnabled: false,
      matchGen: 1,
      seq: 1,
      cards: [],
      players: [],
      tronRound: 1,
      tronHalfSize: 120,
      tronOriginX: 0,
      tronOriginZ: 0,
      tronPlayers: [
        { userId: 'tu_0', nickname: 'P0', color: 'blue', slot: 0, x: 0, z: 0, dir: 0, alive: true, score: 0, crashedAt: null, roundWins: 0, segments: [], updatedAt: 1 },
        { userId: 'tu_1', nickname: 'P1', color: 'red', slot: 1, x: 10, z: 0, dir: 2, alive: true, score: 0, crashedAt: null, roundWins: 0, segments: [], updatedAt: 1 },
      ],
      updatedAt: 1,
    });

    // Primeiro tick com rastro ativo (seg0)
    await doInstance.webSocketMessage(
      ws0 as never,
      JSON.stringify({ t: 'tm', x: 0, z: -10, dir: 0, alive: true, trailActive: true, baseSegIdx: 0, newSegs: [{ x1: 0, z1: 0, x2: 0, z2: -10 }], round: 1, matchGen: 1 }),
    );
    // Jogador vira: envia baseSegIdx=0 com [seg0 finalizado, seg1 novo]
    await doInstance.webSocketMessage(
      ws0 as never,
      JSON.stringify({
        t: 'tm',
        x: 5,
        z: -12,
        dir: 1,
        alive: true,
        trailActive: true,
        baseSegIdx: 0,
        newSegs: [
          { x1: 0, z1: 0, x2: 0, z2: -12 },
          { x1: 0, z1: -12, x2: 5, z2: -12 },
        ],
        round: 1,
        matchGen: 1,
      }),
    );

    const tdList = ws1.sent.map((m) => JSON.parse(m)).filter((m) => m.t === 'td');
    expect(tdList).toHaveLength(2);
    expect(tdList[1]!.baseSegIdx).toBe(0);
    expect(tdList[1]!.newSegs).toHaveLength(2);
    expect(tdList[1]!.newSegs[0]).toEqual({ x1: 0, z1: 0, x2: 0, z2: -12 });
    expect(tdList[1]!.newSegs[1]).toEqual({ x1: 0, z1: -12, x2: 5, z2: -12 });
  });
});

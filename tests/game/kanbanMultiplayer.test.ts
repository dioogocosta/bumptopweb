import { describe, it, expect, beforeEach } from 'vitest';

const store = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
    },
    configurable: true,
  });
}
import {
  createKanbanRoom,
  joinKanbanRoom,
  startKanbanRoom,
  syncKanbanRoom,
  restartKanbanRoom,
  leaveKanbanRoom,
  toggleKanbanRoomVoice,
  sendKanbanVoiceChunk,
  fetchKanbanRoom,
} from '../../src/game/kanbanMultiplayer';
import { getKanbanVoiceEnabled, saveKanbanVoiceEnabled } from '../../src/game/kanbanCharacters';

describe('kanbanMultiplayer (localStorage fallback)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('creates a 5-digit room, allows joining, toggling voice, placing cards, restarting, and immediate leave', async () => {
    const hostAuth = { localUserId: 'u_host' };
    const guestAuth = { localUserId: 'u_guest' };

    const room = await createKanbanRoom({
      nickname: 'Diogo',
      characterId: 'diogo',
      voiceEnabled: true,
      cards: [
        { id: 'c1', refTag: '#1', title: 'Card 1', targetStatus: 'backlog' },
        { id: 'c2', refTag: '#2', title: 'Card 2', targetStatus: 'done' },
      ],
      auth: hostAuth,
    });
    expect(room).not.toBeNull();
    expect(room!.code).toMatch(/^\d{5}$/);
    expect(room!.status).toBe('lobby');
    expect(room!.voiceEnabled).toBe(true);
    expect(room!.players).toHaveLength(1);

    const joined = await joinKanbanRoom({
      code: room!.code,
      nickname: 'Iasmim',
      characterId: 'iasmim',
      auth: guestAuth,
    });
    expect(joined.room?.players).toHaveLength(2);

    // Host toggles voice off and back on
    const muted = await toggleKanbanRoomVoice(room!.code, false, hostAuth);
    expect(muted?.voiceEnabled).toBe(false);
    const unmuted = await toggleKanbanRoomVoice(room!.code, true, hostAuth);
    expect(unmuted?.voiceEnabled).toBe(true);

    // Voice chunk sent by host is fetched by guest
    const sent = await sendKanbanVoiceChunk(room!.code, 'data:audio/webm;base64,AAAA', hostAuth);
    expect(sent).toBe(true);
    const guestPoll = await fetchKanbanRoom(room!.code, guestAuth, 0);
    expect(guestPoll?.voiceChunks?.length).toBe(1);

    // Guest cannot start or restart (only host)
    const guestStart = await startKanbanRoom(room!.code, guestAuth);
    expect(guestStart).toBeNull();
    const guestRestart = await restartKanbanRoom(room!.code, 'lucas', guestAuth);
    expect(guestRestart).toBeNull();

    // Host starts match
    const started = await startKanbanRoom(room!.code, hostAuth);
    expect(started?.status).toBe('playing');

    // Guest places c1, Host places c2 -> finishes match, tie-break or winner
    const afterC1 = await syncKanbanRoom({
      code: room!.code,
      matchGen: 1,
      characterId: 'iasmim',
      x: -10,
      z: -5,
      yaw: 0,
      carryingCardId: null,
      placeCard: { cardId: 'c1', laneKey: 'backlog' },
      auth: guestAuth,
    });
    expect(afterC1?.cards.find((c) => c.id === 'c1')?.placed).toBe(true);
    expect(afterC1?.status).toBe('playing');

    const afterC2 = await syncKanbanRoom({
      code: room!.code,
      matchGen: 1,
      characterId: 'diogo',
      x: 10,
      z: -5,
      yaw: 0,
      carryingCardId: null,
      placeCard: { cardId: 'c2', laneKey: 'done' },
      auth: hostAuth,
    });
    expect(afterC2?.status).toBe('finished');
    expect(afterC2?.standings).toHaveLength(2);

    // Restart with a new character
    const restarted = await restartKanbanRoom(room!.code, 'ray', hostAuth);
    expect(restarted?.status).toBe('playing');
    expect(restarted?.matchGen).toBe(2);
    expect(restarted?.players.find((p) => p.userId === 'u_host')?.characterId).toBe('ray');
    expect(restarted?.cards.every((c) => !c.placed)).toBe(true);

    // Guest leaves -> removed immediately
    await leaveKanbanRoom(room!.code, guestAuth);
    const afterLeave = await fetchKanbanRoom(room!.code, hostAuth, 0);
    expect(afterLeave?.players).toHaveLength(1);
    expect(afterLeave?.players[0]?.userId).toBe('u_host');
  });

  it('persists Root voice setting', () => {
    expect(getKanbanVoiceEnabled()).toBe(true);
    saveKanbanVoiceEnabled(false);
    expect(getKanbanVoiceEnabled()).toBe(false);
    saveKanbanVoiceEnabled(true);
    expect(getKanbanVoiceEnabled()).toBe(true);
  });
});

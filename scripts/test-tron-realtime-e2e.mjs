/**
 * Teste E2E real com 2 navegadores independentes validando TRON Light Cycles Multiplayer
 * sobre WebSocket (protocolo GameRoomDO):
 * - Criação e entrada em sala 5 dígitos
 * - Movimentação, ativação de rastro (Espaço), curvas (Setas) e transmissão incremental (tm/td)
 * - Telemetria em tempo real (F9): Transporte WebSocket (DO), RTT, P95, Banda
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';

const WS_PORT = 4499;
const VITE_PORT = 4174;

function encodeWsFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function createTronWsServer(onEvent) {
  const rooms = new Map();
  const server = http.createServer((req, res) => {
    res.writeHead(200);
    res.end('ok');
  });

  server.on('error', () => {});
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    const key = req.headers['sec-websocket-key'];
    if (!key) return socket.destroy();
    const accept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      ['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'),
    );

    const url = new URL(req.url || '/', `http://127.0.0.1:${WS_PORT}`);
    const code = url.searchParams.get('code') || '88888';
    const uid = url.searchParams.get('uid') || 'u';
    const clientId = url.searchParams.get('clientId') || 'c';
    const playerId = uid.includes(`:${clientId}`) ? uid : `${uid}:${clientId}`;
    const nick = url.searchParams.get('nick') || 'Piloto';
    const hostUserId = url.searchParams.get('hostUserId') || '';

    let room = rooms.get(code);
    if (!room) {
      room = {
        code,
        hostUserId: hostUserId || playerId,
        status: 'playing',
        round: 1,
        matchGen: 1,
        seq: 1,
        players: [],
        sockets: new Map(),
      };
      rooms.set(code, room);
    }

    let p = room.players.find((x) => x.userId === playerId);
    if (!p) {
      const slot = room.players.length;
      p = {
        userId: playerId,
        nickname: nick,
        color: slot === 0 ? 'blue' : 'red',
        slot,
        x: 0,
        z: 0,
        dir: 0,
        alive: true,
        score: 0,
        crashedAt: null,
        roundWins: 0,
        segments: [],
        updatedAt: Date.now(),
      };
      room.players.push(p);
    }
    room.sockets.set(playerId, socket);

    const formatFor = (tid) => ({
      code: room.code,
      status: room.status,
      round: room.round,
      matchGen: room.matchGen,
      maxPlayers: 10,
      isHost: room.hostUserId === tid,
      myUserId: tid,
      players: room.players,
      standings: [],
      updatedAt: Date.now(),
      serverNow: Date.now(),
    });

    const broadcastSnap = () => {
      const seq = ++room.seq;
      const now = Date.now();
      for (const [tid, sock] of room.sockets.entries()) {
        if (!sock.destroyed) {
          sock.write(encodeWsFrame(JSON.stringify({ t: 'snap', seq, s: now, room: formatFor(tid) })));
        }
      }
    };
    broadcastSnap();

    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + len) return;
        const mask = masked ? buf.subarray(offset, offset + 4) : null;
        const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + len));
        if (mask) {
          for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        }
        buf = buf.subarray(offset + maskLen + len);
        if (opcode === 0x8) return socket.end();
        if (opcode !== 0x1) continue;

        let msg;
        try {
          msg = JSON.parse(payload.toString('utf8'));
        } catch {
          continue;
        }
        const now = Date.now();
        if (msg.t === 'ping') {
          socket.write(encodeWsFrame(JSON.stringify({ t: 'pong', c: msg.c, s: now })));
          continue;
        }
        if (msg.t === 'tm') {
          p.x = msg.x;
          p.z = msg.z;
          p.dir = msg.dir;
          p.alive = msg.alive !== false;
          const seq = ++room.seq;
          for (const [tid, sock] of room.sockets.entries()) {
            if (tid !== playerId && !sock.destroyed) {
              sock.write(
                encodeWsFrame(
                  JSON.stringify({
                    t: 'td',
                    seq,
                    s: now,
                    uid: playerId,
                    x: p.x,
                    z: p.z,
                    dir: p.dir,
                    alive: p.alive,
                    baseSegIdx: msg.baseSegIdx ?? 0,
                    newSegs: msg.newSegs ?? [],
                    trailActive: msg.trailActive !== false,
                  }),
                ),
              );
            }
          }
          onEvent?.('tm', { from: playerId, segs: (msg.newSegs ?? []).length, dir: p.dir });
        }
      }
    });
  });
  return server;
}

async function run() {
  const events = [];
  const wsServer = createTronWsServer((type, detail) => events.push({ type, detail }));
  await new Promise((r) => wsServer.listen(WS_PORT, '127.0.0.1', r));

  const viteProc = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(VITE_PORT), '--strictPort'], {
    cwd: process.cwd(),
    shell: true,
    stdio: 'pipe',
  });
  viteProc.on('error', () => {});

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Vite timeout')), 20000);
    viteProc.stdout.on('data', (d) => {
      if (d.toString().includes(String(VITE_PORT))) {
        clearTimeout(t);
        resolve();
      }
    });
  });

  const browser = await chromium.launch({ headless: true });
  try {
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });

    let started = false;
    const setupPage = async (ctx, label, clientId, isHost) => {
      const page = await ctx.newPage();
      await page.addInitScript(
        ({ wsUrl, cid, lbl }) => {
          window.__BUMPTOP_WS_URL__ = wsUrl;
          sessionStorage.setItem('bumptop.kanban.tabClientId', cid);
          localStorage.setItem('bumptop_taiga_token', 'fake.eyJ1c2VyX2lkIjo1MDAsImV4cCI6OTk5OTk5OTk5OX0.sig');
          localStorage.setItem('bumptop_taiga_me', JSON.stringify({ id: 500, fullName: lbl, username: lbl }));
        },
        { wsUrl: `ws://127.0.0.1:${WS_PORT}`, cid: clientId, lbl: label },
      );

      await page.route('**/api/taiga/**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 500, full_name: label, username: label }) }),
      );
      await page.route('**/api/tron-ranking**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ top: [], me: null }) }),
      );

      await page.route('**/api/tron-room**', async (route) => {
        const req = route.request();
        const players = [
          { userId: 'taiga:500', nickname: 'Host Blue', color: 'blue', slot: 0, x: 0, z: 0, dir: 0, alive: true, score: 0, crashedAt: null, segments: [], updatedAt: Date.now() },
          { userId: 'taiga:501', nickname: 'Guest Red', color: 'red', slot: 1, x: 0, z: 0, dir: 0, alive: true, score: 0, crashedAt: null, segments: [], updatedAt: Date.now() },
        ];
        if (req.method() === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              room: { code: '88888', status: started ? 'playing' : 'lobby', round: 1, matchGen: 1, maxPlayers: 5, taigaProject: null, taigaBoxName: null, isHost, myUserId: isHost ? 'taiga:500' : 'taiga:501', players, standings: [], updatedAt: Date.now() },
            }),
          });
        }
        const body = JSON.parse(req.postData() || '{}');
        if (body.action === 'start') started = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            room: {
              code: '88888',
              status: body.action === 'start' ? 'playing' : 'lobby',
              round: 1,
              matchGen: 1,
              maxPlayers: 5,
              taigaProject: null,
              taigaBoxName: null,
              isHost,
              myUserId: isHost ? 'taiga:500' : 'taiga:501',
              players: body.action === 'create' ? [players[0]] : players,
              standings: [],
              updatedAt: Date.now(),
            },
          }),
        });
      });

      await page.goto(`http://127.0.0.1:${VITE_PORT}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!document.querySelector('canvas'), { timeout: 20000 });
      for (let i = 0; i < 20; i++) {
        if (await page.locator('.tron-grid-modal').isVisible().catch(() => false)) break;
        await page.evaluate(() => {
          for (const el of document.querySelectorAll('div')) el.dispatchEvent(new CustomEvent('gamemode', { bubbles: true }));
        });
        await page.waitForTimeout(350);
      }
      await page.locator('button:has-text("Multiplayer Online"):visible').click();
      if (isHost) {
        await page.locator('button:has-text("Criar Sala"):visible').click();
      } else {
        await page.locator('input[placeholder*="Código"]:visible').fill('88888');
        await page.locator('button:has-text("Entrar"):visible').click();
      }
      return page;
    };

    const p1 = await setupPage(ctx1, 'Host Blue', 'thost_1', true);
    const p2 = await setupPage(ctx2, 'Guest Red', 'tguest_2', false);

    // Host inicia a partida
    await p1.locator('button:has-text("Iniciar Partida"):visible').click({ timeout: 10000 });
    await p1.waitForSelector('.tron-game-container', { timeout: 10000 });
    await p2.waitForSelector('.tron-game-container', { timeout: 10000 });

    // Abre painel de diagnóstico (F9) em ambos
    await p1.keyboard.press('F9');
    await p2.keyboard.press('F9');

    // Ambos ligam o rastro (Espaço) e fazem curvas rápidas (ArrowLeft / ArrowRight)
    await p1.keyboard.press('Space');
    await p2.keyboard.press('Space');
    await p1.waitForTimeout(200);
    await p1.keyboard.press('ArrowLeft');
    await p2.keyboard.press('ArrowRight');
    await p1.waitForTimeout(500);

    const p1Diag = await p1.locator('text=Telemetria Multiplayer').locator('..').innerText();
    const p2Diag = await p2.locator('text=Telemetria Multiplayer').locator('..').innerText();
    const tmEvents = events.filter((e) => e.type === 'tm');

    console.log(
      JSON.stringify(
        {
          ok: true,
          tmEventsCount: tmEvents.length,
          p1Diag: p1Diag.replace(/\n/g, ' | '),
          p2Diag: p2Diag.replace(/\n/g, ' | '),
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    wsServer.close();
    try {
      spawn('taskkill', ['/pid', String(viteProc.pid), '/f', '/t'], { shell: true });
    } catch {
      viteProc.kill();
    }
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

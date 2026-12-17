import * as THREE from 'three';
import {
  DIR_VEC,
  TronEngine,
  type BikeColor,
  type CycleState,
  type PlayerBikeColor,
  type SplitOrientation,
  type TrailSegment,
  type TronGameMode,
} from './tronEngine';
import type { ThreeRenderer } from '@render/three/threeRenderer';
import type { World } from '@core/world';
import type { SceneSnapshot } from '@core/model/types';
import { t } from '@core/i18n/i18n';
import { renderTronRankingBox, type TronRankingResponse } from './tronRanking';
import {
  buildWhatsAppShareUrl,
  fetchTronRoom,
  restartTronRoom,
  syncTronRoom,
  type TronAuthHeaders,
  type TronOnlineRoom,
  type TronStanding,
} from './tronMultiplayer';
import { getTabClientId } from './kanbanMultiplayer';
import { InterpolationBuffer, RealtimeRoomClient } from './realtimeClient';
import { RealtimeDiagnosticsPanel } from './realtimeDiagnostics';

const COLOR_HEX: Record<BikeColor, number> = {
  blue: 0x00d2ff,
  red: 0xff2a55,
  yellow: 0xfacc15,
  orange: 0xf97316,
  green: 0x22c55e,
  purple: 0xa855f7,
  cyan: 0x06b6d4,
  pink: 0xec4899,
  lime: 0x84cc16,
  white: 0xf8fafc,
};

const COLOR_CSS: Record<BikeColor, string> = {
  blue: '#00d2ff',
  red: '#ff2a55',
  yellow: '#facc15',
  orange: '#f97316',
  green: '#22c55e',
  purple: '#a855f7',
  cyan: '#06b6d4',
  pink: '#ec4899',
  lime: '#84cc16',
  white: '#f8fafc',
};

interface Shard {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

interface CycleVisual {
  group: THREE.Group;
  yaw: number;
  bank: number;
}

export interface TronGameHost {
  parent: HTMLElement;
  renderer: ThreeRenderer;
  world: World;
  playerColor: PlayerBikeColor;
  mode?: TronGameMode;
  splitOrientation?: SplitOrientation;
  boxId: string;
  onExit: () => void;
  rankingOpts?: {
    isLoggedIn: boolean;
    onScoreSubmit?: (score: number, level: number) => Promise<TronRankingResponse | null>;
  };
  onlineOpts?: {
    room: TronOnlineRoom;
    auth?: TronAuthHeaders;
  };
}

export class TronGameView {
  private container: HTMLDivElement;
  private renderer: ThreeRenderer;
  private world: World;
  private boxId: string;
  private preGameSnapshot: SceneSnapshot;

  private gameGroup = new THREE.Group();
  private engine: TronEngine;

  private cycleVisuals = new Map<string, CycleVisual>();
  private trailMeshes = new Map<number, THREE.Mesh>();
  private shards: Shard[] = [];
  private trailMatCache = new Map<BikeColor, THREE.MeshStandardMaterial>();

  private scoreEl!: HTMLElement;
  private levelEl!: HTMLElement;
  private botsEl!: HTMLElement;
  private statusOverlay!: HTMLDivElement;
  private statusTitleEl!: HTMLElement;
  private statusSubEl!: HTMLElement;
  private statusRankingEl!: HTMLDivElement;
  private nextBtn!: HTMLButtonElement;
  private minimapCanvas!: HTMLCanvasElement;
  private rankingOpts?: TronGameHost['rankingOpts'];
  private onlineOpts?: TronGameHost['onlineOpts'];
  private onlineSyncTimer = 0;
  private onlineSyncInFlight = false;
  private onlineFinished = false;
  private onlineRound = 1;
  private onlineMatchGen = 1;
  private realtime: RealtimeRoomClient | null = null;
  private diagnostics: RealtimeDiagnosticsPanel | null = null;
  private remoteInterps = new Map<string, InterpolationBuffer>();
  private sentSegCount = 0;
  private maxLevelReached = 1;

  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private cam2Pos = new THREE.Vector3();
  private cam2Look = new THREE.Vector3();
  private splitOrientation: SplitOrientation;
  private p1BadgeEl?: HTMLElement;
  private p2BadgeEl?: HTMLElement;
  private trailTouchBtn?: HTMLButtonElement;
  private trailHudBtn?: HTMLButtonElement;
  private bgmAudio: HTMLAudioElement | null = null;
  private bgmMuted = false;
  private bgmVolume = 0.45;
  private muteBtn?: HTMLButtonElement;
  private raf = 0;
  private lastTs = 0;
  private frameCount = 0;
  private disposed = false;
  private onExitCb: (() => void) | null = null;
  private onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(host: TronGameHost) {
    this.renderer = host.renderer;
    this.world = host.world;
    this.boxId = host.boxId;
    this.onExitCb = host.onExit;
    this.rankingOpts = host.rankingOpts;
    this.onlineOpts = host.onlineOpts;
    if (host.onlineOpts?.room) {
      this.onlineRound = host.onlineOpts.room.round ?? 1;
      this.onlineMatchGen = host.onlineOpts.room.matchGen ?? 1;
    }
    this.splitOrientation = host.splitOrientation ?? 'vertical';

    // Salva o snapshot pré-jogo para restaurar os papéis/itens ao sair
    this.preGameSnapshot = this.world.toSnapshot();

    // No modo multiplayer online sem caixa Taiga vinculada, limpa a cena para proteger itens pessoais
    if (host.mode === 'online' && host.onlineOpts && !host.onlineOpts.room.taigaProject) {
      this.world.loadSnapshot({
        ...this.preGameSnapshot,
        objects: [],
        piles: {},
        boxes: [
          {
            id: 'tron-clean',
            name: 'Arena TRON',
            type: 'comum',
            pos: { x: 0, z: 0 },
            halfSize: 130,
            wallHeight: 55,
            wallThickness: 10,
          },
        ],
        currentBoxId: 'tron-clean',
      });
      this.boxId = 'tron-clean';
    }

    const box = this.world.getBox(this.boxId);
    const originX = box?.pos.x ?? 0;
    const originZ = box?.pos.z ?? 0;
    const halfSize = Math.max(40, (box?.halfSize ?? 130) - 4);

    const onlineRoster =
      host.mode === 'online' && host.onlineOpts
        ? host.onlineOpts.room.players.map((p) => ({
            id: p.userId,
            color: p.color,
            slot: p.slot,
            isLocal: p.userId === host.onlineOpts!.room.myUserId,
          }))
        : undefined;

    this.engine = new TronEngine({
      halfSize,
      originX,
      originZ,
      mode: host.mode ?? 'solo',
      playerColor: host.playerColor,
      onlineRoster,
      level: 1,
    });

    // Container transparente de HUD sobre o canvas principal do BumpTop
    this.container = document.createElement('div');
    this.container.className = 'tron-game-container';

    this.buildArenaOverlay(originX, originZ, halfSize);
    this.renderer.getScene().add(this.gameGroup);

    this.buildHud();
    this.syncVisualsFromEngine();
    this.snapCameraToPlayer();

    host.parent.appendChild(this.container);

    if (host.mode === 'online' && host.onlineOpts) {
      this.setupRealtimeClient(originX, originZ, halfSize);
      this.diagnostics = new RealtimeDiagnosticsPanel(this.container);
    }

    this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    window.addEventListener('keydown', this.onKeyDownBound);

    this.lastTs = performance.now();
    this.initBgm();
    this.playSynthTone(440, 0.12, 'sawtooth');
    this.loop(this.lastTs);
  }

  private initBgm(): void {
    try {
      this.bgmMuted = localStorage.getItem('bumptop.tron.bgmMuted') === '1';
      const savedVol = Number(localStorage.getItem('bumptop.tron.bgmVolume'));
      if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 1) {
        this.bgmVolume = savedVol;
      }
      const audio = new Audio('/audio/tron-theme.mp3');
      audio.loop = true;
      audio.volume = this.bgmVolume;
      audio.muted = this.bgmMuted;
      this.bgmAudio = audio;
      this.syncAudioUi();
      const tryPlay = () => {
        if (!this.bgmAudio || this.disposed) return;
        if (!this.bgmAudio.paused) return;
        void this.bgmAudio.play().catch(() => {
          const unlock = () => {
            window.removeEventListener('keydown', unlock);
            window.removeEventListener('pointerdown', unlock);
            if (this.bgmAudio && !this.disposed && this.engine.status === 'playing' && this.bgmAudio.paused) {
              void this.bgmAudio.play().catch(() => {});
            }
          };
          window.addEventListener('keydown', unlock, { once: true });
          window.addEventListener('pointerdown', unlock, { once: true });
        });
      };
      tryPlay();
    } catch {
      // Sem suporte a Audio (ex.: ambiente headless)
    }
  }

  private ensureBgmPlaying(fromStart = false): void {
    if (!this.bgmAudio || this.disposed) return;
    if (fromStart) {
      this.bgmAudio.currentTime = 0;
    }
    if (this.bgmAudio.paused) {
      void this.bgmAudio.play().catch(() => {});
    }
  }

  private stopBgm(): void {
    if (!this.bgmAudio) return;
    this.bgmAudio.pause();
    this.bgmAudio.currentTime = 0;
  }

  private syncAudioUi(): void {
    if (this.muteBtn) {
      this.muteBtn.textContent = this.bgmMuted ? '🔇' : '🔊';
      this.muteBtn.title = this.bgmMuted ? 'Ativar som' : 'Desabilitar som';
      this.muteBtn.style.borderColor = this.bgmMuted
        ? 'rgba(244,63,94,0.6)'
        : 'rgba(56,189,248,0.45)';
    }
  }

  /** Adiciona grade neon e borda luminosa sobre o piso/paredes reais da caixa BumpTop. */
  private buildArenaOverlay(ox: number, oz: number, hs: number): void {
    const size = hs * 2;

    const gridMain = new THREE.GridHelper(size, 32, 0x9333ea, 0x4c1d95);
    gridMain.position.set(ox, 0.08, oz);
    const mats = Array.isArray(gridMain.material) ? gridMain.material : [gridMain.material];
    for (const m of mats) {
      m.transparent = true;
      m.opacity = 0.55;
    }
    this.gameGroup.add(gridMain);

    // Moldura neon nas bordas da sala
    const borderGeo = new THREE.BoxGeometry(size, 5.5, size);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(borderGeo),
      new THREE.LineBasicMaterial({ color: 0x00d2ff, transparent: true, opacity: 0.75 }),
    );
    edges.position.set(ox, 2.75, oz);
    this.gameGroup.add(edges);
  }

  private makePixelCircuitTexture(hexNum: number): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 32;
    const ctx = c.getContext('2d')!;
    const hex = `#${hexNum.toString(16).padStart(6, '0')}`;

    ctx.fillStyle = '#090f1d';
    ctx.fillRect(0, 0, 64, 32);

    ctx.fillStyle = '#04070e';
    ctx.fillRect(0, 15, 64, 2);
    ctx.fillRect(20, 0, 2, 16);
    ctx.fillRect(44, 16, 2, 16);

    ctx.fillStyle = hex;
    ctx.fillRect(4, 6, 22, 3);
    ctx.fillRect(26, 6, 3, 12);
    ctx.fillRect(26, 18, 28, 3);
    ctx.fillRect(10, 22, 12, 3);
    ctx.fillRect(40, 8, 16, 3);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(6, 6, 3, 3);
    ctx.fillRect(50, 18, 3, 3);
    ctx.fillRect(52, 8, 3, 3);

    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return tex;
  }

  private createLightCycleMesh(color: BikeColor): THREE.Group {
    const hex = COLOR_HEX[color];
    const group = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.3,
      metalness: 0.65,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x050811,
      roughness: 0.4,
      metalness: 0.4,
    });
    const neonMat = new THREE.MeshStandardMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: 1.85,
      roughness: 0.2,
    });
    const pixelSideMat = new THREE.MeshBasicMaterial({
      map: this.makePixelCircuitTexture(hex),
    });

    // Chassi em blocos estilo LEGO (frente aponta para -Z)
    const lowerBrick = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.52, 3.5), bodyMat);
    lowerBrick.position.set(0, 0.72, 0);
    group.add(lowerBrick);

    const upperBrick = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.56, 2.35), bodyMat);
    upperBrick.position.set(0, 1.18, -0.15);
    group.add(upperBrick);

    // Pinos (studs) LEGO no bico e na traseira
    const studGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.14, 10);
    [
      [-0.28, 1.52, -1.05],
      [0.28, 1.52, -1.05],
      [-0.28, 1.04, 1.25],
      [0.28, 1.04, 1.25],
    ].forEach(([sx, sy, sz]) => {
      const stud = new THREE.Mesh(studGeo, darkMat);
      stud.position.set(sx, sy, sz);
      group.add(stud);
    });

    // Painéis laterais com textura pixel-art de circuito neon
    const sidePanelGeo = new THREE.BoxGeometry(0.12, 0.62, 2.55);
    const leftPanel = new THREE.Mesh(sidePanelGeo, pixelSideMat);
    leftPanel.position.set(-0.64, 0.95, -0.05);
    const rightPanel = new THREE.Mesh(sidePanelGeo, pixelSideMat);
    rightPanel.position.set(0.64, 0.95, -0.05);
    group.add(leftPanel, rightPanel);

    // Friso neon superior e farol frontal
    const topStrip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 3.2), neonMat);
    topStrip.position.set(0, 1.48, -0.15);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.42, 0.65), neonMat);
    nose.position.set(0, 0.85, -1.75);
    group.add(topStrip, nose);

    // Rodas de luz vazadas (hubless) estilo Tron + LEGO
    const buildWheel = (zPos: number) => {
      const wGrp = new THREE.Group();
      wGrp.position.set(0, 0.82, zPos);
      const tire = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.16, 10, 22), darkMat);
      tire.rotation.y = Math.PI / 2;
      const neonRim = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.08, 8, 22), neonMat);
      neonRim.rotation.y = Math.PI / 2;
      neonRim.scale.set(1.04, 1.04, 1.4);
      wGrp.add(tire, neonRim);
      group.add(wGrp);
    };
    buildWheel(-1.55);
    buildWheel(1.55);

    // Piloto estilo LEGO sentado na moto com capacete e visor luminoso
    const rider = new THREE.Group();
    rider.position.set(0, 1.42, 0.25);
    rider.rotation.x = -0.35;

    const riderTorso = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.78, 0.5), darkMat);
    riderTorso.position.y = 0.4;
    const suitLine = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 0.54), neonMat);
    suitLine.position.y = 0.4;

    const helmet = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.58, 14), bodyMat);
    helmet.position.set(0, 1.05, 0.02);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, 0.22), neonMat);
    visor.position.set(0, 1.05, -0.28);

    const armGeo = new THREE.BoxGeometry(0.24, 0.65, 0.24);
    const armL = new THREE.Mesh(armGeo, darkMat);
    armL.position.set(-0.5, 0.52, -0.28);
    armL.rotation.x = -0.95;
    const armR = armL.clone();
    armR.position.x = 0.5;

    rider.add(riderTorso, suitLine, helmet, visor, armL, armR);
    group.add(rider);

    // Luz neon dinâmica sob a moto
    const glow = new THREE.PointLight(hex, 2.2, 28);
    glow.position.set(0, 2.4, 0);
    group.add(glow);

    return group;
  }

  private getTrailMaterial(color: BikeColor): THREE.MeshStandardMaterial {
    let mat = this.trailMatCache.get(color);
    if (!mat) {
      const hex = COLOR_HEX[color];
      mat = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 1.35,
        transparent: true,
        opacity: 0.86,
        roughness: 0.2,
      });
      this.trailMatCache.set(color, mat);
    }
    return mat;
  }

  private buildHud(): void {
    const topLeft = document.createElement('div');
    topLeft.className = 'tron-hud-tl';

    this.levelEl = document.createElement('div');
    this.levelEl.className = 'tron-level-badge';

    this.botsEl = document.createElement('div');
    this.botsEl.className = 'tron-bots-badge';

    const hintEl = document.createElement('div');
    hintEl.className = 'tron-controls-hint';
    hintEl.textContent = t('ui.tron.controlsHint');

    topLeft.append(this.levelEl, this.botsEl, hintEl);
    this.container.appendChild(topLeft);

    const topRight = document.createElement('div');
    topRight.className = 'tron-hud-tr';

    this.minimapCanvas = document.createElement('canvas');
    this.minimapCanvas.width = 124;
    this.minimapCanvas.height = 124;
    this.minimapCanvas.className = 'tron-minimap';

    const actionsRow = document.createElement('div');
    actionsRow.className = 'tron-hud-actions';

    this.trailHudBtn = document.createElement('button');
    this.trailHudBtn.type = 'button';
    this.trailHudBtn.className = 'tron-restart-btn';
    this.trailHudBtn.title = 'Ligar/Desligar Parede Luminosa (Espaço)';
    this.trailHudBtn.addEventListener('click', () => this.togglePlayerTrail('p1'));
    actionsRow.appendChild(this.trailHudBtn);

    const audioBox = document.createElement('div');
    audioBox.style.cssText =
      'display:flex;align-items:center;gap:6px;padding:3px 8px;border-radius:8px;background:rgba(15,23,42,0.82);border:1px solid rgba(56,189,248,0.35);';

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.style.cssText =
      'border:none;background:transparent;color:#e2e8f0;font-size:15px;cursor:pointer;padding:2px 4px;';
    this.muteBtn.addEventListener('click', () => {
      this.bgmMuted = !this.bgmMuted;
      if (this.bgmAudio) this.bgmAudio.muted = this.bgmMuted;
      try {
        localStorage.setItem('bumptop.tron.bgmMuted', this.bgmMuted ? '1' : '0');
      } catch {
        // ignore
      }
      this.syncAudioUi();
    });

    const volSlider = document.createElement('input');
    volSlider.type = 'range';
    volSlider.min = '0';
    volSlider.max = '1';
    volSlider.step = '0.05';
    volSlider.value = String(this.bgmVolume);
    volSlider.title = 'Volume da música de fundo';
    volSlider.style.cssText = 'width:62px;accent-color:#38bdf8;cursor:pointer;';
    volSlider.addEventListener('input', () => {
      this.bgmVolume = Number(volSlider.value);
      if (this.bgmAudio) {
        this.bgmAudio.volume = this.bgmVolume;
        if (this.bgmVolume > 0 && this.bgmMuted) {
          this.bgmMuted = false;
          this.bgmAudio.muted = false;
          this.syncAudioUi();
        }
      }
      try {
        localStorage.setItem('bumptop.tron.bgmVolume', String(this.bgmVolume));
      } catch {
        // ignore
      }
    });
    audioBox.append(this.muteBtn, volSlider);
    actionsRow.appendChild(audioBox);
    this.syncAudioUi();

    if (this.engine.mode !== 'online' || this.onlineOpts?.room.isHost) {
      const restartBtn = document.createElement('button');
      restartBtn.type = 'button';
      restartBtn.className = 'tron-restart-btn';
      restartBtn.textContent = `↻ ${t('ui.tron.restart')}`;
      restartBtn.addEventListener('click', () => this.restartMatch());
      actionsRow.appendChild(restartBtn);
    }

    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'tron-exit-btn';
    exitBtn.textContent = `✕ ${t('ui.tron.exit')}`;
    exitBtn.addEventListener('click', () => this.exit());
    actionsRow.appendChild(exitBtn);

    topRight.append(actionsRow, this.minimapCanvas);
    this.container.appendChild(topRight);

    this.scoreEl = document.createElement('div');
    this.scoreEl.className = 'tron-score';
    this.scoreEl.textContent = 'SCORE : 0';
    this.container.appendChild(this.scoreEl);

    if (this.engine.mode === 'local2p') {
      const divider = document.createElement('div');
      divider.className = `tron-split-divider ${this.splitOrientation}`;
      this.container.appendChild(divider);

      this.p1BadgeEl = document.createElement('div');
      this.p1BadgeEl.className = `tron-p-badge p1 ${this.splitOrientation}`;
      this.container.appendChild(this.p1BadgeEl);

      this.p2BadgeEl = document.createElement('div');
      this.p2BadgeEl.className = `tron-p-badge p2 ${this.splitOrientation}`;
      this.container.appendChild(this.p2BadgeEl);
    }

    const touchWrap = document.createElement('div');
    touchWrap.className = 'tron-touch-controls';
    if (this.engine.mode === 'local2p') {
      touchWrap.style.display = 'none';
    }
    const leftBtn = document.createElement('button');
    leftBtn.type = 'button';
    leftBtn.className = 'tron-touch-btn';
    leftBtn.textContent = '◀';
    leftBtn.setAttribute('aria-label', 'Virar à esquerda');
    leftBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.turn('left');
    });

    this.trailTouchBtn = document.createElement('button');
    this.trailTouchBtn.type = 'button';
    this.trailTouchBtn.className = 'tron-touch-btn';
    this.trailTouchBtn.style.cssText = 'min-width:94px;font-size:13px;font-weight:700;';
    this.trailTouchBtn.setAttribute('aria-label', 'Ligar ou desligar rastro luminoso');
    this.trailTouchBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.togglePlayerTrail('p1');
    });

    const rightBtn = document.createElement('button');
    rightBtn.type = 'button';
    rightBtn.className = 'tron-touch-btn';
    rightBtn.textContent = '▶';
    rightBtn.setAttribute('aria-label', 'Virar à direita');
    rightBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.turn('right');
    });

    touchWrap.append(leftBtn, this.trailTouchBtn, rightBtn);
    this.container.appendChild(touchWrap);

    this.statusOverlay = document.createElement('div');
    this.statusOverlay.className = 'tron-status-overlay';
    this.statusOverlay.style.display = 'none';

    const card = document.createElement('div');
    card.className = 'tron-status-card';

    this.statusTitleEl = document.createElement('h2');
    this.statusTitleEl.className = 'tron-status-title';

    this.statusSubEl = document.createElement('p');
    this.statusSubEl.className = 'tron-status-sub';

    this.statusRankingEl = document.createElement('div');
    this.statusRankingEl.className = 'tron-ranking-box';
    this.statusRankingEl.style.display = 'none';

    const btnRow = document.createElement('div');
    btnRow.className = 'tron-status-actions';

    this.nextBtn = document.createElement('button');
    this.nextBtn.type = 'button';
    this.nextBtn.className = 'tron-btn-primary';
    this.nextBtn.addEventListener('click', () => this.advanceOrRetry());

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'tron-btn-secondary';
    backBtn.textContent = t('ui.tron.exit');
    backBtn.addEventListener('click', () => this.exit());

    btnRow.append(this.nextBtn, backBtn);
    card.append(this.statusTitleEl, this.statusSubEl, this.statusRankingEl, btnRow);
    this.statusOverlay.appendChild(card);
    this.container.appendChild(this.statusOverlay);

    this.updateHud();
  }

  private togglePlayerTrail(target: 'p1' | 'p2' = 'p1'): void {
    const active = this.engine.toggleTrail(target);
    this.playSynthTone(active ? 760 : 320, 0.07, 'triangle');
    this.syncTrailButtons();
    if (this.engine.mode === 'online' && this.realtime?.isWsOpen()) {
      this.sendTronWsMove();
    }
  }

  private syncTrailButtons(): void {
    const active = Boolean(this.engine.getPlayer()?.trailActive);
    if (this.trailHudBtn) {
      this.trailHudBtn.textContent = active ? '⚡ Rastro: ON (Espaço)' : '⚡ Rastro: OFF (Espaço)';
      this.trailHudBtn.style.borderColor = active ? '#22c55e' : 'rgba(148,163,184,0.45)';
      this.trailHudBtn.style.color = active ? '#4ade80' : '#cbd5e1';
    }
    if (this.trailTouchBtn) {
      this.trailTouchBtn.textContent = active ? '⚡ ON' : '⚡ OFF';
      this.trailTouchBtn.style.borderColor = active ? '#22c55e' : 'rgba(148,163,184,0.45)';
      this.trailTouchBtn.style.background = active
        ? 'rgba(34,197,94,0.28)'
        : 'rgba(15,23,42,0.75)';
      this.trailTouchBtn.style.color = active ? '#86efac' : '#cbd5e1';
    }
  }

  private turn(side: 'left' | 'right', target: 'p1' | 'p2' = 'p1'): void {
    const ok = target === 'p2' ? this.engine.turnPlayer2(side) : this.engine.turnPlayer(side);
    if (ok) {
      this.playSynthTone(target === 'p2' ? 540 : 620, 0.05, 'square');
      const cycle = target === 'p2' ? this.engine.getPlayer2() : this.engine.getPlayer();
      const vis = cycle ? this.cycleVisuals.get(cycle.id) : undefined;
      if (vis) {
        vis.bank = side === 'left' ? 0.36 : -0.36;
      }
      if (this.engine.mode === 'online' && !this.onlineFinished) {
        if (this.realtime?.isWsOpen()) {
          this.sendTronWsMove();
        } else if (!this.onlineSyncInFlight) {
          this.onlineSyncTimer = 0;
          void this.pollOnlineSync();
        }
      }
    }
  }

  private restartMatch(): void {
    if (this.engine.mode === 'online') {
      if (!this.onlineOpts?.room.isHost) return;
      this.advanceOrRetry();
      return;
    }
    if (this.engine.mode === 'solo') {
      this.engine.level = 1;
      this.engine.score = 0;
    } else if (this.engine.mode === 'local2p') {
      this.engine.p1Wins = 0;
      this.engine.p2Wins = 0;
    }
    this.clearArenaVisuals();
    this.engine.resetRound();
    this.syncVisualsFromEngine();
    this.snapCameraToPlayer();
    this.statusRankingEl.style.display = 'none';
    this.statusOverlay.style.display = 'none';
    this.updateHud();
    this.ensureBgmPlaying(true);
    this.playSynthTone(520, 0.1, 'sawtooth');
  }

  private startOnlineRound(round: number, matchGen: number): void {
    this.onlineRound = round;
    this.onlineMatchGen = matchGen;
    this.onlineFinished = false;
    this.sentSegCount = 0;
    for (const buf of this.remoteInterps.values()) buf.clear();
    this.clearArenaVisuals();
    this.engine.resetRound();
    this.syncVisualsFromEngine();
    this.snapCameraToPlayer();
    this.statusRankingEl.style.display = 'none';
    this.statusOverlay.style.display = 'none';
    this.nextBtn.style.display = '';
    this.nextBtn.disabled = false;
    this.updateHud();
    this.playSynthTone(520, 0.12, 'triangle');
  }

  private advanceOrRetry(): void {
    if (this.engine.mode === 'online' && this.onlineOpts) {
      if (!this.onlineOpts.room.isHost) return;
      if (this.realtime?.isWsOpen()) {
        this.nextBtn.disabled = true;
        this.realtime.sendAction('trestart', {});
        setTimeout(() => {
          if (!this.disposed && this.onlineFinished) this.nextBtn.disabled = false;
        }, 2500);
        return;
      }
      this.nextBtn.disabled = true;
      void restartTronRoom(this.onlineOpts.room.code, this.onlineOpts.auth).then((room) => {
        this.nextBtn.disabled = false;
        if (!room || this.disposed) return;
        this.onlineOpts!.room = room;
        this.engine.score = 0;
        this.startOnlineRound(room.round ?? 1, room.matchGen ?? this.onlineMatchGen + 1);
      });
      return;
    }
    let shouldRestartBgm = false;
    if (this.engine.mode === 'solo') {
      if (this.engine.status === 'won') {
        this.engine.level += 1;
        this.maxLevelReached = Math.max(this.maxLevelReached, this.engine.level);
      } else {
        this.engine.level = 1;
        this.engine.score = 0;
        shouldRestartBgm = true;
      }
    }
    this.ensureBgmPlaying(shouldRestartBgm);
    this.clearArenaVisuals();
    this.engine.resetRound();
    this.syncVisualsFromEngine();
    this.snapCameraToPlayer();
    this.statusRankingEl.style.display = 'none';
    this.statusOverlay.style.display = 'none';
    this.updateHud();
    this.ensureBgmPlaying(true);
    this.playSynthTone(520, 0.1, 'sawtooth');
  }

  private clearArenaVisuals(): void {
    for (const v of this.cycleVisuals.values()) {
      this.gameGroup.remove(v.group);
    }
    this.cycleVisuals.clear();

    for (const m of this.trailMeshes.values()) {
      this.gameGroup.remove(m);
      m.geometry.dispose();
    }
    this.trailMeshes.clear();

    for (const s of this.shards) {
      this.gameGroup.remove(s.mesh);
      s.mesh.geometry.dispose();
    }
    this.shards = [];
  }

  private syncVisualsFromEngine(): void {
    for (const c of this.engine.cycles) {
      let vis = this.cycleVisuals.get(c.id);
      if (!vis) {
        const group = this.createLightCycleMesh(c.color);
        const targetYaw = dirToYaw(c.dir);
        group.rotation.y = targetYaw;
        this.gameGroup.add(group);
        vis = { group, yaw: targetYaw, bank: 0 };
        this.cycleVisuals.set(c.id, vis);
      }
      vis.group.visible = c.alive;
      vis.group.position.set(c.x, 0, c.z);
    }

    const activeSegIds = new Set<number>();
    for (const seg of this.engine.segments) {
      activeSegIds.add(seg.id);
      this.updateTrailMesh(seg);
    }
    for (const [id, mesh] of this.trailMeshes.entries()) {
      if (!activeSegIds.has(id)) {
        this.gameGroup.remove(mesh);
        mesh.geometry.dispose();
        this.trailMeshes.delete(id);
      }
    }
  }

  private updateTrailMesh(seg: TrailSegment): void {
    let mesh = this.trailMeshes.get(seg.id);
    if (!mesh) {
      const geo = new THREE.BoxGeometry(1, 2.2, 1);
      mesh = new THREE.Mesh(geo, this.getTrailMaterial(seg.color));
      this.gameGroup.add(mesh);
      this.trailMeshes.set(seg.id, mesh);
    }

    const dx = Math.abs(seg.x2 - seg.x1);
    const dz = Math.abs(seg.z2 - seg.z1);
    const thickness = 0.48;
    const sx = Math.max(thickness, dx + thickness);
    const sz = Math.max(thickness, dz + thickness);

    mesh.scale.set(sx, 1, sz);
    mesh.position.set((seg.x1 + seg.x2) / 2, 1.1, (seg.z1 + seg.z2) / 2);
  }

  private spawnExplosion(x: number, z: number, color: BikeColor): void {
    const hex = COLOR_HEX[color];
    const mat = new THREE.MeshBasicMaterial({ color: hex });
    for (let i = 0; i < 24; i++) {
      const geo = new THREE.BoxGeometry(0.65, 0.65, 0.65);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, 1.1, z);
      const angle = Math.random() * Math.PI * 2;
      const spd = 10 + Math.random() * 20;
      this.gameGroup.add(mesh);
      this.shards.push({
        mesh,
        vx: Math.cos(angle) * spd,
        vy: 6 + Math.random() * 14,
        vz: Math.sin(angle) * spd,
        life: 1.3 + Math.random() * 0.5,
      });
    }
    this.playSynthTone(130, 0.28, 'sawtooth');
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.code === 'F9' && !e.repeat) {
      this.diagnostics?.toggle();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      this.exit();
      return;
    }
    if (this.engine.status !== 'playing') {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.advanceOrRetry();
      }
      return;
    }
    if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      this.togglePlayerTrail('p1');
      return;
    }
    if (this.engine.mode === 'local2p') {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.turn('left', 'p1');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.turn('right', 'p1');
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        this.turn('left', 'p2');
      } else if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        this.turn('right', 'p2');
      } else if ((e.key === 'w' || e.key === 'W') && !e.repeat) {
        e.preventDefault();
        this.togglePlayerTrail('p2');
      }
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      this.turn('left', 'p1');
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      this.turn('right', 'p1');
    }
  }

  private snapCameraToPlayer(): void {
    const p = this.engine.getPlayer();
    if (p) {
      const v = DIR_VEC[p.dir];
      this.camPos.set(p.x - v.dx * 21, 9.5, p.z - v.dz * 21);
      this.camLook.set(p.x + v.dx * 16, 1.4, p.z + v.dz * 16);
    }
    if (this.engine.mode === 'local2p') {
      const p2 = this.engine.getPlayer2();
      if (p2) {
        const v2 = DIR_VEC[p2.dir];
        this.cam2Pos.set(p2.x - v2.dx * 21, 9.5, p2.z - v2.dz * 21);
        this.cam2Look.set(p2.x + v2.dx * 16, 1.4, p2.z + v2.dz * 16);
      }
      this.renderer.renderSplitScreen(
        { pos: this.camPos, lookAt: this.camLook },
        { pos: this.cam2Pos, lookAt: this.cam2Look },
        this.splitOrientation,
      );
      return;
    }
    this.renderer.setCameraOverride(this.camPos, this.camLook);
  }

  private updateCamera(dt: number): void {
    const alpha = 1 - Math.exp(-8 * dt);
    const stepCam = (c: CycleState | undefined, pos: THREE.Vector3, look: THREE.Vector3) => {
      if (!c) return;
      const v = DIR_VEC[c.dir];
      const desiredPos = c.alive
        ? new THREE.Vector3(c.x - v.dx * 21, 9.5, c.z - v.dz * 21)
        : new THREE.Vector3(c.x - v.dx * 30, 17, c.z - v.dz * 30);
      const desiredLook = new THREE.Vector3(c.x + v.dx * 16, 1.4, c.z + v.dz * 16);
      pos.lerp(desiredPos, alpha);
      look.lerp(desiredLook, alpha);
    };

    stepCam(this.engine.getPlayer(), this.camPos, this.camLook);
    if (this.engine.mode === 'local2p') {
      stepCam(this.engine.getPlayer2(), this.cam2Pos, this.cam2Look);
      return;
    }
    this.renderer.setCameraOverride(this.camPos, this.camLook);
  }

  private updateHud(): void {
    this.syncTrailButtons();
    if (this.engine.mode === 'online') {
      const aliveCount = this.engine.cycles.filter((c) => c.alive).length;
      const code = this.onlineOpts?.room.code ?? '';
      const winsStr = (this.onlineOpts?.room.players ?? [])
        .map((p) => `${p.nickname}: ${p.roundWins ?? 0}`)
        .join(' · ');
      this.levelEl.textContent = `ONLINE · SALA ${code} · ROUND ${this.onlineRound}/3`;
      this.botsEl.textContent = winsStr || `${t('ui.tron.alivePlayers')}: ${aliveCount}/${this.engine.cycles.length}`;
      this.scoreEl.textContent = `SCORE : ${this.engine.score}`;
      return;
    }
    if (this.engine.mode === 'local2p') {
      this.levelEl.textContent = `LIGHT CYCLES · ${t('ui.tron.mode2pBadge')}`;
      this.botsEl.textContent = `P1 ${this.engine.p1Wins} × ${this.engine.p2Wins} P2`;
      this.scoreEl.textContent = `P1 ${this.engine.p1Wins} : ${this.engine.p2Wins} P2`;
      if (this.p1BadgeEl) this.p1BadgeEl.textContent = `PLAYER 1 · ← / →`;
      if (this.p2BadgeEl) this.p2BadgeEl.textContent = `PLAYER 2 · A / D`;
      return;
    }
    const aliveBots = this.engine.cycles.filter((c) => !c.isPlayer && c.alive).length;
    this.levelEl.textContent = `LIGHT CYCLES · ${t('ui.tron.level')} ${this.engine.level}`;
    this.botsEl.textContent = `${t('ui.tron.opponents')}: ${aliveBots}`;
    this.scoreEl.textContent = `SCORE : ${this.engine.score}`;
  }

  private drawMinimap(): void {
    const ctx = this.minimapCanvas.getContext('2d');
    if (!ctx) return;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    const hs = this.engine.halfSize;
    const ox = this.engine.originX;
    const oz = this.engine.originZ;
    const toPxX = (val: number) => ((val - ox + hs) / (hs * 2)) * (w - 8) + 4;
    const toPxZ = (val: number) => ((val - oz + hs) / (hs * 2)) * (h - 8) + 4;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(4, 9, 20, 0.85)';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    ctx.lineWidth = 2;
    for (const seg of this.engine.segments) {
      ctx.strokeStyle = COLOR_CSS[seg.color];
      ctx.beginPath();
      ctx.moveTo(toPxX(seg.x1), toPxZ(seg.z1));
      ctx.lineTo(toPxX(seg.x2), toPxZ(seg.z2));
      ctx.stroke();
    }

    for (const c of this.engine.cycles) {
      if (!c.alive) continue;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(toPxX(c.x), toPxZ(c.z), c.isPlayer ? 3.5 : 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);

    const dt = Math.min((now - this.lastTs) / 1000, 0.05);
    this.lastTs = now;
    this.frameCount++;

    if (this.engine.status === 'playing') {
      const events = this.engine.step(dt);
      for (const ev of events) {
        if (ev.type === 'crash') {
          this.spawnExplosion(ev.x, ev.z, ev.color);
          this.updateHud();
          if (this.engine.mode === 'online') {
            if (this.realtime?.isWsOpen()) {
              this.sendTronWsMove();
            } else if (!this.onlineSyncInFlight) {
              this.onlineSyncTimer = 0;
              void this.pollOnlineSync();
            }
          }
        }
      }

      // Faz papéis, notas e documentos da sala voarem quando qualquer moto passa perto (a cada 3 frames)
      if (this.frameCount % 3 === 0) {
        for (const c of this.engine.cycles) {
          if (!c.alive) continue;
          const v = DIR_VEC[c.dir];
          this.world.scatterObjectsNear(c.x, c.z, 9.5, v.dx, v.dz, this.boxId);
        }
      }

      if (this.engine.status !== 'playing' && this.engine.mode !== 'online') {
        this.showEndOverlay();
      }
    }

    // Sincroniza estado multiplayer online (WS: 30 Hz incremental; HTTP fallback: 50ms)
    if (this.engine.mode === 'online' && this.onlineOpts) {
      this.onlineSyncTimer += dt;
      if (this.realtime?.isWsOpen()) {
        if (!this.onlineFinished && this.onlineSyncTimer >= 0.033) {
          this.onlineSyncTimer = 0;
          this.sendTronWsMove();
        }
        // Aplica interpolação temporal suave (60 FPS) para motos remotas
        const srvNow = this.realtime.getServerNow();
        for (const [uid, buf] of this.remoteInterps.entries()) {
          const c = this.engine.cycles.find((x) => x.id === uid);
          if (!c || !c.alive || c.isPlayer) continue;
          const sampled = buf.sample(srvNow);
          if (sampled) {
            c.x += (sampled.x - c.x) * Math.min(1, dt * 24);
            c.z += (sampled.z - c.z) * Math.min(1, dt * 24);
          }
        }
      } else {
        const interval = this.onlineFinished ? 1.0 : 0.05;
        if (this.onlineSyncTimer >= interval && !this.onlineSyncInFlight) {
          this.onlineSyncTimer = 0;
          void this.pollOnlineSync();
        }
      }
      if (this.diagnostics && this.realtime) {
        this.diagnostics.tickFrame(now, this.realtime.getMetrics(), this.onlineOpts.room.players.length);
      }
    }

    for (const c of this.engine.cycles) {
      const vis = this.cycleVisuals.get(c.id);
      if (!vis) continue;
      vis.group.visible = c.alive;
      if (c.alive) {
        vis.group.position.set(c.x, 0, c.z);
        const targetYaw = dirToYaw(c.dir);
        vis.yaw = lerpAngle(vis.yaw, targetYaw, 1 - Math.exp(-16 * dt));
        vis.bank *= Math.exp(-6 * dt);
        vis.group.rotation.y = vis.yaw;
        vis.group.rotation.z = vis.bank;
      }
    }

    const activeSegIds = new Set<number>();
    for (const seg of this.engine.segments) {
      activeSegIds.add(seg.id);
      this.updateTrailMesh(seg);
    }
    for (const [id, mesh] of this.trailMeshes.entries()) {
      if (!activeSegIds.has(id)) {
        this.gameGroup.remove(mesh);
        mesh.geometry.dispose();
        this.trailMeshes.delete(id);
      }
    }

    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i]!;
      s.life -= dt;
      if (s.life <= 0) {
        this.gameGroup.remove(s.mesh);
        s.mesh.geometry.dispose();
        this.shards.splice(i, 1);
        continue;
      }
      s.vy -= 22 * dt;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y = Math.max(0.25, s.mesh.position.y + s.vy * dt);
      s.mesh.position.z += s.vz * dt;
      s.mesh.rotation.x += 5 * dt;
      s.mesh.rotation.y += 4 * dt;
    }

    this.updateCamera(dt);
    // Garante render a 60 FPS mesmo quando os itens do BumpTop estão em repouso (sleep optimization)
    if (this.engine.mode === 'local2p') {
      this.renderer.renderSplitScreen(
        { pos: this.camPos, lookAt: this.camLook },
        { pos: this.cam2Pos, lookAt: this.cam2Look },
        this.splitOrientation,
      );
    } else {
      this.renderer.render();
    }
    if (this.frameCount % 3 === 0) {
      this.drawMinimap();
    }
  };

  private showEndOverlay(): void {
    if (this.engine.mode === 'local2p') {
      const w = this.engine.winner;
      if (w === 'p1') {
        this.statusTitleEl.textContent = t('ui.tron.p1Wins');
        this.statusTitleEl.style.color = '#00d2ff';
      } else if (w === 'p2') {
        this.statusTitleEl.textContent = t('ui.tron.p2Wins');
        this.statusTitleEl.style.color = '#ff2a55';
      } else {
        this.statusTitleEl.textContent = t('ui.tron.drawTitle');
        this.statusTitleEl.style.color = '#facc15';
      }
      this.statusSubEl.textContent = `Player 1 (${this.engine.p1Wins}) × (${this.engine.p2Wins}) Player 2`;
      this.nextBtn.textContent = t('ui.tron.nextRound');
      this.statusRankingEl.style.display = 'none';
      this.statusOverlay.style.display = 'flex';
      this.updateHud();
      return;
    }

    const won = this.engine.status === 'won';
    if (!won) {
      // Ao finalizar a partida (derrota), para a música
      this.stopBgm();
    }
    this.maxLevelReached = Math.max(this.maxLevelReached, this.engine.level);
    this.statusTitleEl.textContent = won ? t('ui.tron.wonTitle') : t('ui.tron.lostTitle');
    this.statusTitleEl.style.color = won ? '#4ade80' : '#ff2a55';
    this.statusSubEl.textContent = won
      ? t('ui.tron.wonSub', { score: this.engine.score, level: this.engine.level + 1 })
      : t('ui.tron.lostSub', { score: this.engine.score });
    this.nextBtn.textContent = won ? t('ui.tron.nextLevel') : t('ui.tron.retry');

    if (this.rankingOpts?.isLoggedIn && this.rankingOpts.onScoreSubmit) {
      if (!won) {
        this.statusRankingEl.style.display = 'block';
        this.statusRankingEl.textContent = '...';
      } else {
        this.statusRankingEl.style.display = 'none';
      }
      void this.rankingOpts
        .onScoreSubmit(this.engine.score, this.maxLevelReached)
        .then((data) => {
          if (!won && this.statusOverlay.style.display !== 'none') {
            renderTronRankingBox(this.statusRankingEl, data);
          }
        });
    } else {
      this.statusRankingEl.style.display = 'none';
    }

    this.statusOverlay.style.display = 'flex';
  }

  private setupRealtimeClient(originX: number, originZ: number, halfSize: number): void {
    if (!this.onlineOpts || this.realtime) return;
    const room = this.onlineOpts.room;
    const me = room.players.find((p) => p.userId === room.myUserId);
    const hostPlayer = room.players[0];
    this.realtime = new RealtimeRoomClient({
      game: 'tron',
      code: room.code,
      clientId: getTabClientId(),
      userId: room.myUserId,
      nickname: me?.nickname ?? 'Piloto',
      hostUserId: room.isHost ? room.myUserId : hostPlayer?.userId,
      taigaToken: this.onlineOpts.auth?.taigaToken ?? null,
      onSnapshot: (srvRaw) => {
        if (this.disposed || !this.onlineOpts) return;
        const srvRoom = srvRaw as unknown as TronOnlineRoom;
        this.applyOnlineRoomSnapshot(srvRoom);
      },
      onDelta: (delta) => {
        if (this.disposed || !this.onlineOpts) return;
        const uid = String(delta.uid || '');
        if (!uid) return;
        const prevAlive = this.engine.cycles.find((c) => c.id === uid)?.alive;
        const x = Number(delta.x ?? 0);
        const z = Number(delta.z ?? 0);
        const dir = Number(delta.dir ?? 0) as 0 | 1 | 2 | 3;
        const alive = delta.alive !== false;
        const baseSegIdx = Number(delta.baseSegIdx ?? 0);
        const newSegs = Array.isArray(delta.newSegs)
          ? (delta.newSegs as Array<{ x1: number; z1: number; x2: number; z2: number }>)
          : [];
        const trailActive = delta.trailActive !== false;
        this.engine.applyIncrementalRemoteSegments(uid, baseSegIdx, newSegs, x, z, dir, alive, trailActive);
        if (uid !== this.onlineOpts.room.myUserId) {
          let buf = this.remoteInterps.get(uid);
          if (!buf) {
            buf = new InterpolationBuffer(70);
            this.remoteInterps.set(uid, buf);
          }
          const srvTs = Number(delta.s || this.realtime?.getServerNow() || Date.now());
          buf.push({ ts: srvTs, x, z, yaw: dirToYaw(dir) });
        }
        if (prevAlive && !alive) {
          const cyc = this.engine.cycles.find((c) => c.id === uid);
          if (cyc) this.spawnExplosion(x, z, cyc.color);
          this.updateHud();
        }
      },
      onModeChange: (mode) => {
        if (mode === 'websocket' && this.onlineOpts?.room.isHost && this.realtime?.isWsOpen()) {
          this.realtime.sendAction('tseed', {
            halfSize,
            originX,
            originZ,
            players: this.onlineOpts.room.players.map((p) => ({ userId: p.userId, color: p.color })),
          });
        }
      },
    });
    this.realtime.connect();
  }

  private sendTronWsMove(): void {
    if (!this.realtime?.isWsOpen() || this.disposed) return;
    const me = this.engine.getPlayer();
    if (!me) return;
    const allSegs = this.engine.getLocalPlayerSegments();
    const baseSegIdx = Math.max(0, Math.min(this.sentSegCount, allSegs.length - 1));
    const newSegs = allSegs.slice(baseSegIdx);
    this.sentSegCount = Math.max(0, allSegs.length - 1);
    this.realtime.sendTronMove({
      x: me.x,
      z: me.z,
      dir: me.dir,
      alive: me.alive,
      score: this.engine.score,
      trailActive: me.trailActive,
      baseSegIdx,
      newSegs,
      round: this.onlineRound,
      matchGen: this.onlineMatchGen,
    });
  }

  private applyOnlineRoomSnapshot(room: TronOnlineRoom): void {
    if (!this.onlineOpts) return;
    this.onlineOpts.room = room;
    const srvRound = room.round ?? 1;
    const srvGen = room.matchGen ?? 1;
    if (room.status === 'playing' && (srvGen > this.onlineMatchGen || srvRound > this.onlineRound)) {
      if (srvGen > this.onlineMatchGen) this.engine.score = 0;
      this.startOnlineRound(srvRound, srvGen);
      return;
    }
    if (this.onlineFinished) return;
    for (const p of room.players) {
      if (p.userId !== room.myUserId) {
        const prevAlive = this.engine.cycles.find((c) => c.id === p.userId)?.alive;
        this.engine.applyRemotePlayerState(p.userId, {
          x: p.x,
          z: p.z,
          dir: p.dir as 0 | 1 | 2 | 3,
          alive: p.alive,
          segments: p.segments,
          ageMs: room.serverNow ? Math.max(0, room.serverNow - p.updatedAt) : 0,
        });
        let buf = this.remoteInterps.get(p.userId);
        if (!buf) {
          buf = new InterpolationBuffer(70);
          this.remoteInterps.set(p.userId, buf);
        }
        buf.push({ ts: room.serverNow ?? Date.now(), x: p.x, z: p.z, yaw: dirToYaw(p.dir as 0 | 1 | 2 | 3) });
        if (prevAlive && !p.alive) {
          this.spawnExplosion(p.x, p.z, p.color);
        }
      }
    }
    this.updateHud();
    if (room.status === 'finished' && !this.onlineFinished) {
      this.onlineFinished = true;
      this.showOnlineEndOverlay(room.code, room.standings);
    }
  }

  private async pollOnlineSync(): Promise<void> {
    if (!this.onlineOpts || this.onlineSyncInFlight || this.disposed) return;
    const me = this.engine.getPlayer();
    if (!me) return;
    this.onlineSyncInFlight = true;
    const t0 = performance.now();
    try {
      const room = this.onlineFinished
        ? await fetchTronRoom(this.onlineOpts.room.code, this.onlineOpts.auth)
        : await syncTronRoom({
            code: this.onlineOpts.room.code,
            x: me.x,
            z: me.z,
            dir: me.dir,
            alive: me.alive,
            score: this.engine.score,
            segments: this.engine.getLocalPlayerSegments(),
            round: this.onlineRound,
            matchGen: this.onlineMatchGen,
            auth: this.onlineOpts.auth,
          });
      const rtt = performance.now() - t0;
      const rxLen = room ? JSON.stringify(room).length : 0;
      this.realtime?.recordHttpTraffic(280, rxLen, rtt);
      if (!room || this.disposed) return;
      this.applyOnlineRoomSnapshot(room);
    } finally {
      this.onlineSyncInFlight = false;
    }
  }

  private showOnlineEndOverlay(roomCode: string, standings: TronStanding[]): void {
    const winner = standings.find((s) => s.isWinner) ?? standings[0];
    // Efeitos de celebração 3D e fanfarra para o vencedor!
    if (winner) {
      const wCycle = this.engine.cycles.find((c) => c.id === winner.userId);
      if (wCycle) {
        this.spawnExplosion(wCycle.x, wCycle.z, wCycle.color);
        this.spawnExplosion(wCycle.x + 4, wCycle.z - 4, 'yellow');
      }
      this.playSynthTone(523.25, 0.12, 'triangle');
      setTimeout(() => this.playSynthTone(659.25, 0.14, 'triangle'), 110);
      setTimeout(() => this.playSynthTone(783.99, 0.25, 'triangle'), 230);
    }

    this.statusTitleEl.textContent = winner
      ? `🏆 ${t('ui.tron.winnerBanner', { name: winner.nickname })}`
      : t('ui.tron.matchFinished');
    this.statusTitleEl.style.color = '#facc15';
    this.statusSubEl.textContent = t('ui.tron.bestOf3Sub', { code: roomCode });

    this.statusRankingEl.style.display = 'block';
    this.statusRankingEl.textContent = '';

    const list = document.createElement('div');
    list.className = 'tron-ranking-table';
    for (const s of standings) {
      const row = document.createElement('div');
      row.className = s.isWinner ? 'tron-ranking-row me' : 'tron-ranking-row';
      const medal = s.placement <= 3 ? ['🥇', '🥈', '🥉'][s.placement - 1]! : `${s.placement}º`;
      row.innerHTML =
        `<span>${medal}</span>` +
        `<span class="tron-ranking-nick">${s.nickname}</span>` +
        `<span>${s.roundWins ?? 0}V ${s.isWinner ? '🏆' : ''}</span>` +
        `<span class="tron-ranking-score">${s.score} pts</span>`;
      list.appendChild(row);
    }
    this.statusRankingEl.appendChild(list);

    // Botão Compartilhar no WhatsApp
    const waLink = document.createElement('a');
    waLink.className = 'tron-whatsapp-btn';
    waLink.href = buildWhatsAppShareUrl(roomCode, standings);
    waLink.target = '_blank';
    waLink.rel = 'noopener noreferrer';
    waLink.textContent = `📲 ${t('ui.tron.shareWhatsApp')}`;
    this.statusRankingEl.appendChild(waLink);

    const isHost = Boolean(this.onlineOpts?.room.isHost);
    if (isHost) {
      this.nextBtn.style.display = '';
      this.nextBtn.disabled = false;
      this.nextBtn.textContent = `↻ ${t('ui.tron.restartMatch')}`;
    } else {
      this.nextBtn.style.display = 'none';
      this.statusSubEl.textContent = `${t('ui.tron.bestOf3Sub', { code: roomCode })} • Aguardando o anfitrião reiniciar`;
    }
    this.statusOverlay.style.display = 'flex';
  }

  private playSynthTone(freq: number, dur: number, type: OscillatorType): void {
    if (this.bgmMuted) return;
    try {
      const Ctx = window.AudioContext;
      if (!Ctx) return;
      const ac = new Ctx();
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ac.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start();
      osc.stop(ac.currentTime + dur);
      osc.onended = () => void ac.close();
    } catch {
      // Sem áudio (ex.: headless)
    }
  }

  exit(): void {
    const cb = this.onExitCb;
    this.dispose();
    cb?.();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.src = '';
      this.bgmAudio = null;
    }
    window.removeEventListener('keydown', this.onKeyDownBound);
    this.realtime?.dispose();
    this.realtime = null;
    this.diagnostics?.dispose();
    this.diagnostics = null;
    this.clearArenaVisuals();
    for (const m of this.trailMatCache.values()) m.dispose();
    this.trailMatCache.clear();
    this.renderer.getScene().remove(this.gameGroup);
    this.renderer.setCameraOverride(null);
    // Restaura a posição original dos papéis e documentos após o minigame
    this.world.loadSnapshot(this.preGameSnapshot);
    this.container.remove();
  }
}

function dirToYaw(dir: CycleState['dir']): number {
  if (dir === 0) return 0;
  if (dir === 1) return -Math.PI / 2;
  if (dir === 2) return Math.PI;
  return Math.PI / 2;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

import * as THREE from 'three';
import type { ThreeRenderer } from '@render/three/threeRenderer';
import type { World } from '@core/world';
import type { SceneSnapshot } from '@core/model/types';
import { renderKanbanRankingBox, type KanbanRankingResponse } from './kanbanRanking';
import {
  buildLegoCharacterMesh,
  getKanbanCharacterScale,
  getKanbanCharacters,
  mountKanbanCharacterPreview,
  type KanbanCharacterDef,
  type LegoRig,
} from './kanbanCharacters';

export type KanbanStatusKey = 'backlog' | 'executing' | 'blocked' | 'done';

interface KanbanLaneDef {
  key: KanbanStatusKey;
  label: string;
  color: number;
  hex: string;
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
  centerX: number;
  centerZ: number;
}

interface KanbanCardEntity {
  id: string;
  title: string;
  refTag: string;
  targetStatus: KanbanStatusKey;
  mesh: THREE.Group;
  x: number;
  z: number;
  homeX: number;
  homeZ: number;
  placed: boolean;
  shakeTimer: number;
  bounceTimer: number;
}

interface BurstParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

export interface KanbanGameHost {
  parent: HTMLElement;
  renderer: ThreeRenderer;
  world: World;
  boxId: string;
  characterId: string;
  rankingOpts?: {
    isLoggedIn: boolean;
    onScoreSubmit?: (
      timeSeconds: number,
      score: number,
      characterName: string,
    ) => Promise<KanbanRankingResponse | null>;
  };
  onExit: () => void;
}

const ARENA_HALF_W = 14;
const ARENA_HALF_D = 10;

const LANES: KanbanLaneDef[] = [
  {
    key: 'backlog',
    label: 'BACKLOG',
    color: 0x38bdf8,
    hex: '#38bdf8',
    xMin: -13.2,
    xMax: -6.9,
    zMin: -9.0,
    zMax: -2.2,
    centerX: -10.05,
    centerZ: -5.6,
  },
  {
    key: 'executing',
    label: 'EM EXECUÇÃO',
    color: 0xf59e0b,
    hex: '#f59e0b',
    xMin: -6.5,
    xMax: -0.2,
    zMin: -9.0,
    zMax: -2.2,
    centerX: -3.35,
    centerZ: -5.6,
  },
  {
    key: 'blocked',
    label: 'IMPEDIMENTOS',
    color: 0xf43f5e,
    hex: '#f43f5e',
    xMin: 0.2,
    xMax: 6.5,
    zMin: -9.0,
    zMax: -2.2,
    centerX: 3.35,
    centerZ: -5.6,
  },
  {
    key: 'done',
    label: 'CONCLUÍDO',
    color: 0x22c55e,
    hex: '#22c55e',
    xMin: 6.9,
    xMax: 13.2,
    zMin: -9.0,
    zMax: -2.2,
    centerX: 10.05,
    centerZ: -5.6,
  },
];

const SAMPLE_DEMANDS: Array<{ refTag: string; title: string; status: KanbanStatusKey }> = [
  { refTag: '#130', title: 'Configurar API FNDE', status: 'backlog' },
  { refTag: '#129', title: 'Implementar Painel 3D', status: 'executing' },
  { refTag: '#131', title: 'Aguardando Liberação SSO', status: 'blocked' },
  { refTag: '#118', title: 'Modelagem Banco Taiga', status: 'done' },
  { refTag: '#121', title: 'Ajustes Filtros Marcos', status: 'executing' },
  { refTag: '#122', title: 'Exportação Planilha XLS', status: 'backlog' },
  { refTag: '#119', title: 'Deploy Homologação', status: 'done' },
  { refTag: '#125', title: 'Erro Permissão Perfil', status: 'blocked' },
];

function normalizeStatusKey(raw?: string): KanbanStatusKey {
  const s = (raw ?? '').toLowerCase();
  if (s.includes('conclu') || s.includes('done') || s.includes('fechad') || s.includes('closed')) {
    return 'done';
  }
  if (s.includes('imped') || s.includes('block') || s.includes('paus')) {
    return 'blocked';
  }
  if (
    s.includes('exec') ||
    s.includes('andamento') ||
    s.includes('progress') ||
    s.includes('test') ||
    s.includes('review')
  ) {
    return 'executing';
  }
  return 'backlog';
}

function makeTextTexture(
  lines: string[],
  opts: {
    bg: string;
    border: string;
    color: string;
    width?: number;
    height?: number;
    fontSize?: number;
    badge?: { text: string; bg: string };
  },
): THREE.CanvasTexture {
  const w = opts.width ?? 512;
  const h = opts.height ?? 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = opts.bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = opts.border;
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  if (opts.badge) {
    ctx.fillStyle = opts.badge.bg;
    ctx.fillRect(16, 16, w - 32, 46);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.badge.text, w / 2, 39);
  }

  ctx.fillStyle = opts.color;
  const fs = opts.fontSize ?? 34;
  ctx.font = `bold ${fs}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const startY = opts.badge ? 104 : h / 2 - ((lines.length - 1) * (fs + 10)) / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line.slice(0, 26), w / 2, startY + idx * (fs + 12));
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export class KanbanGameView {
  private host: KanbanGameHost;
  private scene: THREE.Scene;
  private preGameSnapshot: SceneSnapshot;
  private gameGroup = new THREE.Group();
  private characterDef: KanbanCharacterDef & { name: string };
  private rig: LegoRig;

  private playerX = 0;
  private playerZ = 4.5;
  private playerVx = 0;
  private playerVz = 0;
  private playerYaw = Math.PI;
  private walkPhase = 0;
  private jumpOffset = 0;
  private jumpVel = 0;
  private camX = 0;
  private camZ = 18;

  private cards: KanbanCardEntity[] = [];
  private draggedCard: KanbanCardEntity | null = null;
  private carriedCard: KanbanCardEntity | null = null;
  private dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.45);
  private particles: BurstParticle[] = [];

  private keys = new Set<string>();
  private touchMove = { x: 0, z: 0 };

  private score = 0;
  private placedCount = 0;
  private elapsedSeconds = 0;
  private finished = false;
  private disposed = false;
  private rafId = 0;
  private lastTime = 0;

  private hudEl: HTMLDivElement;
  private charBadgeEl!: HTMLDivElement;
  private timerEl!: HTMLSpanElement;
  private scoreEl!: HTMLSpanElement;
  private progressEl!: HTMLSpanElement;
  private actionBtn!: HTMLButtonElement;
  private toastEl!: HTMLDivElement;
  private toastTimer = 0;
  private victoryOverlayEl: HTMLDivElement | null = null;
  private pickerOverlayEl: HTMLDivElement | null = null;

  private audioCtx: AudioContext | null = null;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;

  constructor(host: KanbanGameHost) {
    this.host = host;
    this.scene = host.renderer.getScene();

    // Salva e limpa o mundo 3D de fundo (como no TRON) para evitar lag de renderização e física
    this.preGameSnapshot = this.host.world.toSnapshot();
    const initialWorldObjs = this.host.world.listObjects();

    this.host.world.loadSnapshot({
      ...this.preGameSnapshot,
      objects: [],
      piles: {},
      boxes: [
        {
          id: 'kanban-arena',
          name: 'Kanban Arena',
          type: 'comum',
          pos: { x: 0, z: 0 },
          halfSize: 40,
          wallHeight: 10,
          wallThickness: 2,
        },
      ],
      currentBoxId: 'kanban-arena',
    });

    const allChars = getKanbanCharacters();
    this.characterDef =
      allChars.find((c) => c.id === host.characterId) ?? allChars[0];

    this.gameGroup.name = 'kanban-game-group';
    this.scene.add(this.gameGroup);

    this.buildArena();

    this.rig = buildLegoCharacterMesh(this.characterDef);
    this.rig.root.scale.setScalar(getKanbanCharacterScale());
    this.spawnPlayerRandomly();
    this.rig.root.position.set(this.playerX, 0, this.playerZ);
    this.gameGroup.add(this.rig.root);

    this.spawnCardsFromWorldOrSample(initialWorldObjs);

    this.hudEl = this.createHud();
    this.host.parent.appendChild(this.hudEl);

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);

    const canvas = this.host.renderer.getCanvas();
    canvas.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);

    this.updateCamera();
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private spawnPlayerRandomly(): void {
    this.playerX = (Math.random() - 0.5) * 16;
    this.playerZ = 1.5 + Math.random() * 6.5;
    this.playerYaw = Math.PI;
  }

  private buildArena(): void {
    // Dark TRON floor (MeshBasicMaterial evita recompilação de shaders)
    const floorGeo = new THREE.PlaneGeometry(ARENA_HALF_W * 2 + 2, ARENA_HALF_D * 2 + 2);
    const floorMat = new THREE.MeshBasicMaterial({
      color: 0x070d1a,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    this.gameGroup.add(floor);

    const grid = new THREE.GridHelper(ARENA_HALF_W * 2, 28, 0x0ea5e9, 0x102342);
    grid.position.y = -0.005;
    this.gameGroup.add(grid);

    // Outer neon border
    const borderPts = [
      new THREE.Vector3(-ARENA_HALF_W, 0.05, -ARENA_HALF_D),
      new THREE.Vector3(ARENA_HALF_W, 0.05, -ARENA_HALF_D),
      new THREE.Vector3(ARENA_HALF_W, 0.05, ARENA_HALF_D),
      new THREE.Vector3(-ARENA_HALF_W, 0.05, ARENA_HALF_D),
      new THREE.Vector3(-ARENA_HALF_W, 0.05, -ARENA_HALF_D),
    ];
    const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
    const borderLine = new THREE.Line(
      borderGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8 }),
    );
    this.gameGroup.add(borderLine);

    // 4 Kanban lanes
    for (const lane of LANES) {
      const w = lane.xMax - lane.xMin;
      const d = lane.zMax - lane.zMin;

      const padGeo = new THREE.PlaneGeometry(w, d);
      const padMat = new THREE.MeshBasicMaterial({
        color: lane.color,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
      });
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(lane.centerX, 0.01, lane.centerZ);
      this.gameGroup.add(pad);

      const rectPts = [
        new THREE.Vector3(lane.xMin, 0.03, lane.zMin),
        new THREE.Vector3(lane.xMax, 0.03, lane.zMin),
        new THREE.Vector3(lane.xMax, 0.03, lane.zMax),
        new THREE.Vector3(lane.xMin, 0.03, lane.zMax),
        new THREE.Vector3(lane.xMin, 0.03, lane.zMin),
      ];
      const rectLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(rectPts),
        new THREE.LineBasicMaterial({ color: lane.color }),
      );
      this.gameGroup.add(rectLine);

      // Header sign above lane
      const tex = makeTextTexture([lane.label], {
        bg: '#091122',
        border: lane.hex,
        color: lane.hex,
        width: 512,
        height: 128,
        fontSize: 42,
      });
      const signGeo = new THREE.PlaneGeometry(w * 0.9, 1.3);
      const signMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
      const sign = new THREE.Mesh(signGeo, signMat);
      sign.position.set(lane.centerX, 0.9, lane.zMin - 0.15);
      sign.rotation.x = -0.35;
      this.gameGroup.add(sign);
    }

    // Spawn zone label
    const spawnTex = makeTextTexture(['ÁREA DE DEMANDAS — ARRASTE PARA A RAIA CERTA'], {
      bg: '#060c18',
      border: '#38bdf8',
      color: '#bae6fd',
      width: 1024,
      height: 120,
      fontSize: 30,
    });
    const spawnBanner = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 1.1),
      new THREE.MeshBasicMaterial({ map: spawnTex, transparent: true, opacity: 0.9 }),
    );
    spawnBanner.rotation.x = -Math.PI / 2;
    spawnBanner.position.set(0, 0.02, -0.6);
    this.gameGroup.add(spawnBanner);
  }

  private spawnCardsFromWorldOrSample(
    worldObjs: ReturnType<World['listObjects']>,
  ): void {
    const items: Array<{ refTag: string; title: string; status: KanbanStatusKey }> = [];

    for (const obj of worldObjs) {
      const meta = (obj.meta ?? {}) as Record<string, unknown>;
      const taigaStatus = typeof meta.taigaStatus === 'string' ? meta.taigaStatus : undefined;
      const taigaRef =
        typeof meta.taigaRef === 'string' || typeof meta.taigaRef === 'number'
          ? String(meta.taigaRef)
          : undefined;
      if (taigaStatus || taigaRef || typeof meta.noteText === 'string') {
        const refTag = taigaRef ? `#${taigaRef}` : 'NOTA';
        const title = obj.label || 'Item';
        const status = normalizeStatusKey(taigaStatus);
        items.push({ refTag, title, status });
        if (items.length >= 10) break;
      }
    }

    const source = items.length >= 3 ? items : SAMPLE_DEMANDS;

    source.forEach((item, idx) => {
      const lane = LANES.find((l) => l.key === item.status) ?? LANES[0];
      const cols = 4;
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const jitterX = (Math.random() - 0.5) * 1.6;
      const jitterZ = (Math.random() - 0.5) * 1.1;
      const x = -8.5 + col * 5.6 + jitterX;
      const z = 1.6 + row * 3.2 + jitterZ;

      const cardGroup = new THREE.Group();
      const bodyGeo = new THREE.BoxGeometry(2.5, 0.24, 1.55);
      const bodyMat = new THREE.MeshBasicMaterial({
        color: 0x0f172a,
      });
      const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
      bodyMesh.position.y = 0.12;
      cardGroup.add(bodyMesh);

      const tex = makeTextTexture([`${item.refTag}`, item.title], {
        bg: '#0d172a',
        border: lane.hex,
        color: '#f8fafc',
        width: 512,
        height: 320,
        fontSize: 32,
        badge: { text: lane.label, bg: lane.hex },
      });
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(2.4, 1.45),
        new THREE.MeshBasicMaterial({ map: tex }),
      );
      face.rotation.x = -Math.PI / 2;
      face.position.y = 0.25;
      cardGroup.add(face);

      cardGroup.position.set(x, 0, z);
      this.gameGroup.add(cardGroup);

      this.cards.push({
        id: `card-${idx}`,
        title: item.title,
        refTag: item.refTag,
        targetStatus: item.status,
        mesh: cardGroup,
        x,
        z,
        homeX: x,
        homeZ: z,
        placed: false,
        shakeTimer: 0,
        bounceTimer: 0,
      });
    });
  }

  private createHud(): HTMLDivElement {
    const hud = document.createElement('div');
    hud.style.cssText = [
      'position:fixed',
      'inset:0',
      'pointer-events:none',
      'z-index:1200',
      'font-family:Inter,system-ui,sans-serif',
      'color:#e2e8f0',
    ].join(';');

    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 768;

    const topBar = document.createElement('div');
    topBar.style.cssText = [
      'position:absolute',
      'top:10px',
      'left:50%',
      'transform:translateX(-50%)',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'flex-wrap:wrap',
      'width:max-content',
      'max-width:calc(100vw - 16px)',
      `gap:${isNarrow ? '6px 10px' : '14px'}`,
      `padding:${isNarrow ? '8px 12px' : '10px 18px'}`,
      'background:rgba(7,13,26,0.9)',
      'border:1px solid rgba(56,189,248,0.45)',
      'border-radius:14px',
      'box-shadow:0 8px 32px rgba(0,0,0,0.45)',
      'pointer-events:auto',
    ].join(';');

    this.charBadgeEl = document.createElement('div');
    this.charBadgeEl.style.cssText = 'font-weight:700;color:#38bdf8;font-size:13px;white-space:nowrap;';
    this.charBadgeEl.textContent = `🧱 ${this.characterDef.name}`;
    topBar.appendChild(this.charBadgeEl);

    this.timerEl = document.createElement('span');
    this.timerEl.style.cssText =
      'font-variant-numeric:tabular-nums;font-weight:700;font-size:14px;white-space:nowrap;';
    this.timerEl.textContent = '⏱ 00:00';
    topBar.appendChild(this.timerEl);

    this.scoreEl = document.createElement('span');
    this.scoreEl.style.cssText = 'font-weight:700;color:#fbbf24;font-size:14px;white-space:nowrap;';
    this.scoreEl.textContent = '⭐ 0 pts';
    topBar.appendChild(this.scoreEl);

    this.progressEl = document.createElement('span');
    this.progressEl.style.cssText = 'font-weight:600;color:#4ade80;font-size:13px;white-space:nowrap;';
    this.progressEl.textContent = `0 / ${this.cards.length}`;
    topBar.appendChild(this.progressEl);

    this.actionBtn = document.createElement('button');
    this.actionBtn.textContent = '✋ Pegar (Espaço)';
    this.actionBtn.style.cssText = [
      'padding:6px 12px',
      'border-radius:8px',
      'border:1px solid rgba(56,189,248,0.6)',
      'background:rgba(14,165,233,0.22)',
      'color:#bae6fd',
      'font-weight:700',
      'cursor:pointer',
    ].join(';');
    this.actionBtn.onclick = () => this.toggleCarryNearestCard();
    topBar.appendChild(this.actionBtn);

    const restartBtn = document.createElement('button');
    restartBtn.textContent = '🔄 Reiniciar';
    restartBtn.style.cssText = [
      'padding:6px 10px',
      'border-radius:8px',
      'border:1px solid rgba(148,163,184,0.45)',
      'background:rgba(30,41,59,0.75)',
      'color:#e2e8f0',
      'font-weight:600',
      'cursor:pointer',
    ].join(';');
    restartBtn.onclick = () => this.openCharacterPickerForRestart();
    topBar.appendChild(restartBtn);

    const exitBtn = document.createElement('button');
    exitBtn.textContent = 'Sair';
    exitBtn.style.cssText = [
      'padding:6px 12px',
      'border-radius:8px',
      'border:1px solid rgba(244,63,94,0.6)',
      'background:rgba(244,63,94,0.2)',
      'color:#fecdd3',
      'font-weight:600',
      'cursor:pointer',
    ].join(';');
    exitBtn.onclick = () => this.host.onExit();
    topBar.appendChild(exitBtn);

    hud.appendChild(topBar);

    // Controls hint
    const hint = document.createElement('div');
    hint.style.cssText = [
      'position:absolute',
      isNarrow ? 'bottom:16px;right:14px;left:auto;transform:none;max-width:52vw;' : 'bottom:14px;left:50%;transform:translateX(-50%);',
      'padding:7px 12px',
      'background:rgba(7,13,26,0.82)',
      'border:1px solid rgba(56,189,248,0.28)',
      'border-radius:10px',
      `font-size:${isNarrow ? '11px' : '12px'}`,
      'color:#94a3b8',
    ].join(';');
    hint.textContent = isNarrow
      ? 'Andar: setas • Pegar/Soltar: botão ✋ (câmera segue o boneco)'
      : 'Mover: WASD ou Setas • Pegar / Soltar card: Espaço (ou clique e arraste com o mouse)';
    hud.appendChild(hint);

    // Toast
    this.toastEl = document.createElement('div');
    this.toastEl.style.cssText = [
      'position:absolute',
      isNarrow ? 'top:106px' : 'top:76px',
      'left:50%',
      'transform:translateX(-50%)',
      'max-width:90vw',
      'text-align:center',
      'padding:10px 16px',
      'border-radius:10px',
      'font-weight:700',
      'font-size:13px',
      'opacity:0',
      'transition:opacity 0.2s',
      'pointer-events:none',
    ].join(';');
    hud.appendChild(this.toastEl);

    // Touch D-Pad for mobile/tablet
    const dpadSize = isNarrow ? 46 : 40;
    const dpad = document.createElement('div');
    dpad.style.cssText = [
      'position:absolute',
      isNarrow ? 'bottom:16px' : 'bottom:54px',
      'left:14px',
      'display:grid',
      `grid-template-columns:repeat(3,${dpadSize}px)`,
      `grid-template-rows:repeat(3,${dpadSize}px)`,
      'gap:5px',
      'pointer-events:auto',
      'touch-action:none',
      'user-select:none',
    ].join(';');
    const mkPadBtn = (label: string, dx: number, dz: number) => {
      const btn = document.createElement('button');
      btn.textContent = label;
      btn.style.cssText = [
        'border-radius:10px',
        'border:1px solid rgba(56,189,248,0.45)',
        'background:rgba(15,23,42,0.82)',
        'color:#e2e8f0',
        'font-weight:700',
        'font-size:16px',
        'cursor:pointer',
        'touch-action:none',
        'user-select:none',
      ].join(';');
      const down = (e: Event) => {
        e.preventDefault();
        this.touchMove.x = dx;
        this.touchMove.z = dz;
      };
      const up = () => {
        this.touchMove.x = 0;
        this.touchMove.z = 0;
      };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('pointerleave', up);
      return btn;
    };
    dpad.appendChild(document.createElement('div'));
    dpad.appendChild(mkPadBtn('▲', 0, -1));
    dpad.appendChild(document.createElement('div'));
    dpad.appendChild(mkPadBtn('◀', -1, 0));
    dpad.appendChild(document.createElement('div'));
    dpad.appendChild(mkPadBtn('▶', 1, 0));
    dpad.appendChild(document.createElement('div'));
    dpad.appendChild(mkPadBtn('▼', 0, 1));
    dpad.appendChild(document.createElement('div'));
    hud.appendChild(dpad);

    return hud;
  }

  private showToast(msg: string, kind: 'ok' | 'err'): void {
    this.toastEl.textContent = msg;
    this.toastEl.style.background =
      kind === 'ok' ? 'rgba(21,128,61,0.92)' : 'rgba(190,18,60,0.92)';
    this.toastEl.style.border =
      kind === 'ok' ? '1px solid #4ade80' : '1px solid #fb7185';
    this.toastEl.style.color = '#ffffff';
    this.toastEl.style.opacity = '1';
    this.toastTimer = 2.0;
  }

  private playTone(freq: number, duration: number, type: OscillatorType = 'sine'): void {
    try {
      if (!this.audioCtx) {
        this.audioCtx = new AudioContext();
      }
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, this.audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + duration);
      osc.connect(gain);
      gain.connect(this.audioCtx.destination);
      osc.start();
      osc.stop(this.audioCtx.currentTime + duration);
    } catch {
      // Ignore audio errors when blocked
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }
    if (e.code === 'Space' && !e.repeat) {
      this.toggleCarryNearestCard();
    }
    this.keys.add(e.code);
    this.keys.add(e.key.toLowerCase());
    if (e.key === 'Escape') {
      this.host.onExit();
    }
  }

  private toggleCarryNearestCard(): void {
    if (this.finished) return;
    if (this.carriedCard) {
      const card = this.carriedCard;
      this.carriedCard = null;
      this.actionBtn.textContent = '✋ Pegar (Espaço)';
      this.evaluateCardDrop(card);
      return;
    }

    let best: KanbanCardEntity | null = null;
    let bestDist = 4.5;
    for (const c of this.cards) {
      if (c.placed) continue;
      const d = Math.hypot(c.x - this.playerX, c.z - this.playerZ);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }

    if (!best) {
      this.showToast('Chegue perto de um card e aperte Espaço para pegar!', 'err');
      return;
    }

    this.carriedCard = best;
    this.playerYaw = Math.atan2(best.x - this.playerX, best.z - this.playerZ);
    this.playTone(480, 0.08, 'triangle');
    this.actionBtn.textContent = '📥 Soltar (Espaço)';
    this.showToast(`📦 Carregando ${best.refTag} — leve até a raia e aperte Espaço!`, 'ok');
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
    this.keys.delete(e.key.toLowerCase());
  }

  private pointerToFloor(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.host.renderer.getCanvas().getBoundingClientRect();
    const rayData = this.host.renderer.screenToRay({
      x: clientX - rect.left,
      y: clientY - rect.top,
    });
    const ray = new THREE.Ray(
      new THREE.Vector3(rayData.origin.x, rayData.origin.y, rayData.origin.z),
      new THREE.Vector3(rayData.direction.x, rayData.direction.y, rayData.direction.z),
    );
    const hit = new THREE.Vector3();
    return ray.intersectPlane(this.dragPlane, hit);
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.finished || e.button !== 0) return;
    const hit = this.pointerToFloor(e.clientX, e.clientY);
    if (!hit) return;

    // Pick closest unplaced card within radius
    let best: KanbanCardEntity | null = null;
    let bestDist = 2.1;
    for (const card of this.cards) {
      if (card.placed) continue;
      const d = Math.hypot(hit.x - card.x, hit.z - card.z);
      if (d < bestDist) {
        bestDist = d;
        best = card;
      }
    }

    if (best) {
      this.draggedCard = best;
      this.playTone(480, 0.08, 'triangle');
      // Turn character toward the card
      const dx = best.x - this.playerX;
      const dz = best.z - this.playerZ;
      if (Math.hypot(dx, dz) > 0.1) {
        this.playerYaw = Math.atan2(dx, dz);
      }
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.draggedCard || this.finished) return;
    const hit = this.pointerToFloor(e.clientX, e.clientY);
    if (!hit) return;

    this.draggedCard.x = THREE.MathUtils.clamp(hit.x, -ARENA_HALF_W + 1.4, ARENA_HALF_W - 1.4);
    this.draggedCard.z = THREE.MathUtils.clamp(hit.z, -ARENA_HALF_D + 1.0, ARENA_HALF_D - 1.0);

    // Move character smoothly along with the card being carried
    const targetCharX = this.draggedCard.x;
    const targetCharZ = Math.min(ARENA_HALF_D - 0.8, this.draggedCard.z + 1.6);
    const dx = targetCharX - this.playerX;
    const dz = targetCharZ - this.playerZ;
    if (Math.hypot(dx, dz) > 0.05) {
      this.playerYaw = Math.atan2(dx, dz);
      this.playerX += dx * 0.28;
      this.playerZ += dz * 0.28;
      this.walkPhase += 0.35;
    }
  }

  private handlePointerUp(): void {
    if (!this.draggedCard) return;
    const card = this.draggedCard;
    this.draggedCard = null;
    this.evaluateCardDrop(card);
  }

  private evaluateCardDrop(card: KanbanCardEntity): void {
    // Check if dropped inside any lane
    const lane = LANES.find(
      (l) => card.x >= l.xMin && card.x <= l.xMax && card.z >= l.zMin && card.z <= l.zMax,
    );

    if (!lane) {
      return;
    }

    if (lane.key === card.targetStatus) {
      card.placed = true;
      card.bounceTimer = 0.5;
      this.placedCount += 1;
      this.score += 100;
      this.jumpVel = 5.5;
      this.playTone(660, 0.12, 'sine');
      setTimeout(() => this.playTone(880, 0.18, 'sine'), 90);
      this.spawnBurst(card.x, 0.5, card.z, lane.color);
      this.showToast(`✅ ${card.refTag} movido para ${lane.label}! (+100 pts)`, 'ok');

      this.scoreEl.textContent = `⭐ ${this.score} pts`;
      this.progressEl.textContent = `${this.placedCount} / ${this.cards.length}`;

      if (this.placedCount >= this.cards.length) {
        this.finishGame();
      }
    } else {
      card.shakeTimer = 0.55;
      card.x = card.homeX;
      card.z = card.homeZ;
      this.score = Math.max(0, this.score - 15);
      this.scoreEl.textContent = `⭐ ${this.score} pts`;
      this.playTone(190, 0.25, 'sawtooth');
      this.showToast(
        `❌ Local incorreto! ${card.refTag} pertence a outra raia. Tente novamente!`,
        'err',
      );
    }
  }

  private spawnBurst(x: number, y: number, z: number, color: number): void {
    const geo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
    const mat = new THREE.MeshBasicMaterial({ color });
    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      this.gameGroup.add(mesh);
      const angle = (Math.PI * 2 * i) / 14;
      const speed = 2.2 + Math.random() * 2.5;
      this.particles.push({
        mesh,
        vx: Math.cos(angle) * speed,
        vy: 2.5 + Math.random() * 3,
        vz: Math.sin(angle) * speed,
        life: 0.7,
      });
    }
  }

  private finishGame(): void {
    this.finished = true;
    const bonus = Math.max(0, Math.round(300 - this.elapsedSeconds * 3));
    this.score += bonus;
    this.scoreEl.textContent = `⭐ ${this.score} pts`;
    this.playTone(523, 0.12);
    setTimeout(() => this.playTone(659, 0.12), 110);
    setTimeout(() => this.playTone(784, 0.25), 220);

    const mins = Math.floor(this.elapsedSeconds / 60)
      .toString()
      .padStart(2, '0');
    const secs = Math.floor(this.elapsedSeconds % 60)
      .toString()
      .padStart(2, '0');

    const overlay = document.createElement('div');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'background:rgba(4,9,20,0.82)',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'z-index:1300',
      'pointer-events:auto',
    ].join(';');

    const card = document.createElement('div');
    card.style.cssText = [
      'background:#0f172a',
      'border:1px solid #22c55e',
      'border-radius:16px',
      'padding:28px 34px',
      'text-align:center',
      'width:92vw',
      'max-width:480px',
      'color:#f8fafc',
      'box-shadow:0 20px 60px rgba(0,0,0,0.6)',
    ].join(';');
    card.innerHTML = `
      <div style="font-size:38px;margin-bottom:8px;">🏆</div>
      <h2 style="margin:0 0 8px;color:#4ade80;font-size:22px;">Kanban Concluído!</h2>
      <p style="margin:0 0 14px;color:#cbd5e1;font-size:14px;">
        Personagem: <strong>${this.characterDef.name}</strong>
      </p>
      <div style="display:flex;justify-content:center;gap:20px;margin-bottom:20px;font-size:15px;">
        <div>⏱ Tempo: <strong>${mins}:${secs}</strong></div>
        <div>⭐ Pontuação: <strong style="color:#fbbf24;">${this.score}</strong></div>
      </div>
    `;

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:12px;justify-content:center;';

    const retryBtn = document.createElement('button');
    retryBtn.textContent = '🔄 Começar Nova Partida';
    retryBtn.style.cssText =
      'padding:10px 18px;border-radius:10px;border:none;background:#0ea5e9;color:#fff;font-weight:700;cursor:pointer;';
    retryBtn.onclick = () => this.openCharacterPickerForRestart();

    const exitBtn = document.createElement('button');
    exitBtn.textContent = 'Sair';
    exitBtn.style.cssText =
      'padding:10px 18px;border-radius:10px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;font-weight:600;cursor:pointer;';
    exitBtn.onclick = () => this.host.onExit();

    btnRow.appendChild(retryBtn);
    btnRow.appendChild(exitBtn);

    const rankWrap = document.createElement('div');
    rankWrap.className = 'tron-ranking-box';
    rankWrap.style.cssText = 'margin-top:16px;text-align:left;';
    if (this.host.rankingOpts?.isLoggedIn && this.host.rankingOpts.onScoreSubmit) {
      rankWrap.textContent = 'Carregando ranking...';
      void this.host.rankingOpts
        .onScoreSubmit(this.elapsedSeconds, this.score, this.characterDef.name)
        .then((data) => {
          renderKanbanRankingBox(rankWrap, data);
        });
    }

    card.appendChild(btnRow);
    if (this.host.rankingOpts?.isLoggedIn) {
      card.appendChild(rankWrap);
    }
    overlay.appendChild(card);
    this.hudEl.appendChild(overlay);
    this.victoryOverlayEl = overlay;
  }

  private openCharacterPickerForRestart(): void {
    if (this.pickerOverlayEl) {
      this.pickerOverlayEl.remove();
      this.pickerOverlayEl = null;
    }

    const overlay = document.createElement('div');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'background:rgba(4,9,20,0.86)',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'z-index:1350',
      'pointer-events:auto',
    ].join(';');

    const modal = document.createElement('div');
    modal.style.cssText = [
      'background:#0f172a',
      'border:1px solid #38bdf8',
      'border-radius:16px',
      'padding:20px 24px',
      'width:92vw',
      'max-width:640px',
      'color:#f8fafc',
      'box-shadow:0 20px 60px rgba(0,0,0,0.65)',
    ].join(';');

    const title = document.createElement('h3');
    title.style.cssText = 'margin:0 0 12px;color:#38bdf8;font-size:18px;';
    title.textContent = '🧱 Escolha o Personagem para a Nova Partida';
    modal.appendChild(title);

    const split = document.createElement('div');
    split.style.cssText = 'display:flex;gap:14px;align-items:stretch;flex-wrap:wrap;';

    const grid = document.createElement('div');
    grid.style.cssText =
      'flex:1 1 280px;display:grid;grid-template-columns:repeat(auto-fill,minmax(125px,1fr));gap:7px;max-height:260px;overflow-y:auto;padding:4px 2px;';

    const previewBox = document.createElement('div');
    previewBox.style.cssText =
      'flex:0 0 210px;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:10px;border-radius:12px;background:radial-gradient(circle at 50% 35%,rgba(14,165,233,0.18),rgba(9,13,26,0.92));border:1px solid rgba(56,189,248,0.35);margin:0 auto;';
    const previewCanvas = document.createElement('div');
    previewCanvas.style.cssText = 'width:190px;height:210px;';
    const previewName = document.createElement('div');
    previewName.style.cssText = 'font-weight:700;font-size:14px;color:#38bdf8;text-align:center;';
    const previewTip = document.createElement('div');
    previewTip.style.cssText = 'font-size:10px;color:#64748b;text-align:center;';
    previewTip.textContent = '🖱️ Arraste para girar 360°';
    previewBox.append(previewCanvas, previewName, previewTip);

    split.append(grid, previewBox);
    modal.appendChild(split);

    let chosenId = this.characterDef.id;
    const chars = getKanbanCharacters();
    const previewCtrl = mountKanbanCharacterPreview(previewCanvas, chosenId);
    previewName.textContent = this.characterDef.name;

    const btnMap = new Map<string, HTMLButtonElement>();
    chars.forEach((ch) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btnMap.set(ch.id, btn);
      const isSel = ch.id === chosenId;
      btn.style.cssText = [
        'display:flex',
        'flex-direction:column',
        'align-items:flex-start',
        'gap:2px',
        'padding:7px 9px',
        'border-radius:9px',
        `border:1.5px solid ${isSel ? '#38bdf8' : 'rgba(148,163,184,0.25)'}`,
        `background:${isSel ? 'rgba(56,189,248,0.18)' : 'rgba(15,23,42,0.75)'}`,
        'color:#f8fafc',
        'text-align:left',
        'cursor:pointer',
      ].join(';');
      btn.innerHTML =
        `<strong style="font-size:12px;">${ch.name}</strong>` +
        `<span style="font-size:10px;color:#94a3b8;line-height:1.2;">${ch.roleHint}</span>`;
      btn.addEventListener('click', () => {
        chosenId = ch.id;
        for (const [id, b] of btnMap.entries()) {
          const active = id === chosenId;
          b.style.borderColor = active ? '#38bdf8' : 'rgba(148,163,184,0.25)';
          b.style.background = active ? 'rgba(56,189,248,0.18)' : 'rgba(15,23,42,0.75)';
        }
        previewCtrl.setCharacter(ch.id);
        previewName.textContent = ch.name;
      });
      grid.appendChild(btn);
    });

    const closePicker = () => {
      previewCtrl.dispose();
      overlay.remove();
      this.pickerOverlayEl = null;
    };

    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;margin-top:14px;';
    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = 'Cancelar';
    cancelBtn.style.cssText =
      'padding:9px 16px;border-radius:9px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;font-weight:600;cursor:pointer;';
    cancelBtn.onclick = closePicker;

    const confirmBtn = document.createElement('button');
    confirmBtn.textContent = '▶ Começar Partida';
    confirmBtn.style.cssText =
      'padding:9px 18px;border-radius:9px;border:none;background:#0ea5e9;color:#fff;font-weight:700;cursor:pointer;';
    confirmBtn.onclick = () => {
      closePicker();
      this.switchCharacter(chosenId);
      this.resetGame();
    };

    footer.append(cancelBtn, confirmBtn);
    modal.appendChild(footer);
    overlay.appendChild(modal);
    this.hudEl.appendChild(overlay);
    this.pickerOverlayEl = overlay;
  }

  private switchCharacter(charId: string): void {
    const allChars = getKanbanCharacters();
    const nextDef = allChars.find((c) => c.id === charId) ?? allChars[0];
    this.characterDef = nextDef;
    this.charBadgeEl.textContent = `🧱 ${this.characterDef.name}`;
    this.gameGroup.remove(this.rig.root);
    this.rig = buildLegoCharacterMesh(this.characterDef);
    this.rig.root.scale.setScalar(getKanbanCharacterScale());
    this.rig.root.position.set(this.playerX, 0, this.playerZ);
    this.gameGroup.add(this.rig.root);
  }

  private resetGame(): void {
    if (this.victoryOverlayEl) {
      this.victoryOverlayEl.remove();
      this.victoryOverlayEl = null;
    }
    this.carriedCard = null;
    this.draggedCard = null;
    this.actionBtn.textContent = '✋ Pegar (Espaço)';
    this.elapsedSeconds = 0;
    this.score = 0;
    this.placedCount = 0;
    this.finished = false;
    this.scoreEl.textContent = '⭐ 0 pts';
    this.progressEl.textContent = `0 / ${this.cards.length}`;
    this.spawnPlayerRandomly();
    this.cards.forEach((c) => {
      c.placed = false;
      c.x = c.homeX;
      c.z = c.homeZ;
      c.shakeTimer = 0;
      c.bounceTimer = 0;
      c.mesh.position.set(c.x, 0, c.z);
      c.mesh.rotation.set(0, 0, 0);
    });
  }

  private updateCamera(dt = 0.05): void {
    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 860;
    if (isNarrow) {
      const targetX = THREE.MathUtils.clamp(this.playerX * 0.9, -10.5, 10.5);
      const targetZ = THREE.MathUtils.clamp(this.playerZ * 0.45 + 16.5, 12.5, 22);
      const alpha = Math.min(1, dt * 7);
      this.camX += (targetX - this.camX) * alpha;
      this.camZ += (targetZ - this.camZ) * alpha;
      this.host.renderer.setCameraOverride(
        { x: this.camX, y: 18.5, z: this.camZ },
        { x: this.camX * 0.95, y: 0, z: this.camZ - 18.5 },
      );
      return;
    }

    this.host.renderer.setCameraOverride(
      { x: 0, y: 18, z: 18 },
      { x: 0, y: 0, z: -1 },
    );
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    if (!this.finished) {
      this.elapsedSeconds += dt;
      const mins = Math.floor(this.elapsedSeconds / 60)
        .toString()
        .padStart(2, '0');
      const secs = Math.floor(this.elapsedSeconds % 60)
        .toString()
        .padStart(2, '0');
      this.timerEl.textContent = `⏱ ${mins}:${secs}`;
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.style.opacity = '0';
      }
    }

    // Keyboard & touch movement com aceleração suave (60fps fluido)
    let moveX = this.touchMove.x;
    let moveZ = this.touchMove.z;
    if (this.keys.has('KeyW') || this.keys.has('w') || this.keys.has('ArrowUp') || this.keys.has('arrowup')) moveZ -= 1;
    if (this.keys.has('KeyS') || this.keys.has('s') || this.keys.has('ArrowDown') || this.keys.has('arrowdown')) moveZ += 1;
    if (this.keys.has('KeyA') || this.keys.has('a') || this.keys.has('ArrowLeft') || this.keys.has('arrowleft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('d') || this.keys.has('ArrowRight') || this.keys.has('arrowright')) moveX += 1;

    const mag = Math.hypot(moveX, moveZ);
    const maxSpeed = 8.5;
    const targetVx = mag > 0.01 && !this.finished ? (moveX / mag) * maxSpeed : 0;
    const targetVz = mag > 0.01 && !this.finished ? (moveZ / mag) * maxSpeed : 0;
    const blend = Math.min(1, dt * 16);
    this.playerVx += (targetVx - this.playerVx) * blend;
    this.playerVz += (targetVz - this.playerVz) * blend;

    const velMag = Math.hypot(this.playerVx, this.playerVz);
    if (velMag > 0.08 && !this.finished) {
      this.playerX = THREE.MathUtils.clamp(
        this.playerX + this.playerVx * dt,
        -ARENA_HALF_W + 0.8,
        ARENA_HALF_W - 0.8,
      );
      this.playerZ = THREE.MathUtils.clamp(
        this.playerZ + this.playerVz * dt,
        -ARENA_HALF_D + 0.8,
        ARENA_HALF_D - 0.8,
      );
      const targetYaw = Math.atan2(this.playerVx, this.playerVz);
      let diff = targetYaw - this.playerYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.playerYaw += diff * Math.min(1, dt * 14);
      this.walkPhase += dt * (velMag * 1.6);
    } else {
      this.walkPhase *= 0.82;
    }

    // Jump physics
    if (this.jumpOffset > 0 || this.jumpVel !== 0) {
      this.jumpOffset += this.jumpVel * dt;
      this.jumpVel -= 18 * dt;
      if (this.jumpOffset <= 0) {
        this.jumpOffset = 0;
        this.jumpVel = 0;
      }
    }

    // Atualiza posição do card sendo carregado via Espaço
    if (this.carriedCard && !this.finished) {
      this.carriedCard.x = THREE.MathUtils.clamp(
        this.playerX + Math.sin(this.playerYaw) * 1.45,
        -ARENA_HALF_W + 1.2,
        ARENA_HALF_W - 1.2,
      );
      this.carriedCard.z = THREE.MathUtils.clamp(
        this.playerZ + Math.cos(this.playerYaw) * 1.45,
        -ARENA_HALF_D + 0.9,
        ARENA_HALF_D - 0.9,
      );
    }

    // Animate LEGO rig
    this.rig.root.position.set(this.playerX, this.jumpOffset, this.playerZ);
    this.rig.root.rotation.y = this.playerYaw;
    const swing = Math.sin(this.walkPhase) * 0.55;
    this.rig.leftLeg.rotation.x = swing;
    this.rig.rightLeg.rotation.x = -swing;
    if (this.draggedCard || this.carriedCard) {
      // Carrying pose: arms raised forward
      this.rig.leftArm.rotation.x = -1.1;
      this.rig.rightArm.rotation.x = -1.1;
    } else {
      this.rig.leftArm.rotation.x = -swing * 0.8;
      this.rig.rightArm.rotation.x = swing * 0.8;
    }

    // Animate cards
    for (const c of this.cards) {
      let y = 0;
      let rotZ = 0;
      if (this.draggedCard === c || this.carriedCard === c) {
        y = 0.85;
      } else if (c.bounceTimer > 0) {
        c.bounceTimer -= dt;
        y = Math.abs(Math.sin(c.bounceTimer * 14)) * 0.45;
      } else if (c.shakeTimer > 0) {
        c.shakeTimer -= dt;
        rotZ = Math.sin(c.shakeTimer * 40) * 0.14;
      }
      c.mesh.position.set(c.x, y, c.z);
      c.mesh.rotation.z = rotZ;
    }

    // Update burst particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.vy -= 9 * dt;
      if (p.life <= 0) {
        this.gameGroup.remove(p.mesh);
        this.particles.splice(i, 1);
      }
    }

    this.updateCamera(dt);
    this.host.renderer.render();
    this.rafId = requestAnimationFrame(this.loop);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    this.host.renderer.getCanvas().removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    this.hudEl.remove();
    this.scene.remove(this.gameGroup);
    this.host.renderer.setCameraOverride(null);
    this.host.world.loadSnapshot(this.preGameSnapshot);
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
  }
}

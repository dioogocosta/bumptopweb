import * as THREE from 'three';

export type LegoPropType =
  | 'robot'
  | 'dj'
  | 'pill'
  | 'cert'
  | 'knife'
  | 'pencil'
  | 'acaraje'
  | 'retro'
  | 'sign'
  | 'bottle'
  | 'calculator'
  | 'oncinha'
  | 'tablet'
  | 'sheet'
  | 'papaya';

export interface KanbanCharacterDef {
  id: string;
  defaultName: string;
  roleHint: string;
  skin: number;
  shirt: number;
  pants: number;
  hairColor: number;
  hairStyle: 'bald' | 'short' | 'wavy' | 'long' | 'ponytail' | 'beanie' | 'headband' | 'receding';
  beard?: 'full' | 'long' | 'stubble' | 'trimmed';
  beardColor?: number;
  glasses?: boolean;
  sunglasses?: boolean;
  tie?: boolean;
  retroTracksuit?: boolean;
  shirtText?: string;
  prop: LegoPropType;
}

export const KANBAN_CHARACTERS: KanbanCharacterDef[] = [
  {
    id: 'diogo',
    defaultName: 'Diogo',
    roleHint: 'Segurando o Robozinho',
    skin: 0xf1c29b,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x271c15,
    hairStyle: 'bald',
    beard: 'full',
    glasses: true,
    prop: 'robot',
  },
  {
    id: 'carlin',
    defaultName: 'Carlin',
    roleHint: 'Camisa azul, gravata e Pílula',
    skin: 0xf2c5a0,
    shirt: 0xbfdbfe,
    pants: 0x1e293b,
    hairColor: 0x94a3b8,
    hairStyle: 'receding',
    glasses: true,
    tie: true,
    prop: 'pill',
  },
  {
    id: 'edy',
    defaultName: 'Edy',
    roleHint: 'DJ "Tá pronto?"',
    skin: 0xe7ae80,
    shirt: 0x141416,
    pants: 0x1e293b,
    hairColor: 0x1c1917,
    hairStyle: 'short',
    beard: 'long',
    sunglasses: true,
    shirtText: 'Tá pronto?',
    prop: 'dj',
  },
  {
    id: 'fernando',
    defaultName: 'Fernando',
    roleHint: 'Segurando o Certificado',
    skin: 0xe6b086,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x262626,
    hairStyle: 'short',
    beard: 'trimmed',
    prop: 'cert',
  },
  {
    id: 'iasmim',
    defaultName: 'Iasmim',
    roleHint: 'Rabo de cavalo e Certificado',
    skin: 0xebb790,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x3f2a1d,
    hairStyle: 'ponytail',
    prop: 'cert',
  },
  {
    id: 'ivana',
    defaultName: 'Ivana',
    roleHint: 'Óculos escuros e Faca de Chef',
    skin: 0xd69364,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x3b2316,
    hairStyle: 'long',
    sunglasses: true,
    prop: 'knife',
  },
  {
    id: 'jota',
    defaultName: 'Jota',
    roleHint: 'Gorro preto e Lápis Gigante',
    skin: 0xefc099,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x6b7280,
    hairStyle: 'beanie',
    beard: 'full',
    beardColor: 0x6b7280,
    glasses: true,
    prop: 'pencil',
  },
  {
    id: 'lucas',
    defaultName: 'Lucas',
    roleHint: 'Segurando o Acarajé',
    skin: 0xd99b6c,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x1c1917,
    hairStyle: 'short',
    prop: 'acaraje',
  },
  {
    id: 'luciano',
    defaultName: 'Luciano',
    roleHint: 'Agasalho Retrô Neon 80s',
    skin: 0xe7ae80,
    shirt: 0xec4899,
    pants: 0xec4899,
    hairColor: 0x271c15,
    hairStyle: 'headband',
    beard: 'full',
    glasses: true,
    retroTracksuit: true,
    prop: 'retro',
  },
  {
    id: 'marra',
    defaultName: 'Marra',
    roleHint: 'Placa "Faz do jeito que tu quiser!"',
    skin: 0xebb890,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x262626,
    hairStyle: 'wavy',
    beard: 'stubble',
    sunglasses: true,
    prop: 'sign',
  },
  {
    id: 'monique',
    defaultName: 'Monique',
    roleHint: 'Cabelo longo e Garrafa Verde',
    skin: 0xe6ad80,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x452719,
    hairStyle: 'long',
    prop: 'bottle',
  },
  {
    id: 'philips',
    defaultName: 'Philips',
    roleHint: 'Segurando a Calculadora',
    skin: 0xdca072,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x3b2a1e,
    hairStyle: 'short',
    beard: 'trimmed',
    prop: 'calculator',
  },
  {
    id: 'ray',
    defaultName: 'Ray',
    roleHint: 'Com a Oncinha do lado',
    skin: 0xe6ae82,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x64748b,
    hairStyle: 'receding',
    prop: 'oncinha',
  },
  {
    id: 'sinarae',
    defaultName: 'Sinarae',
    roleHint: 'Segurando o Tablet Scrum',
    skin: 0xdf9f74,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x3b2316,
    hairStyle: 'long',
    prop: 'tablet',
  },
  {
    id: 'thomas',
    defaultName: 'Thomas',
    roleHint: 'Cabelo grisalho e Planilha',
    skin: 0xefc09b,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x94a3b8,
    hairStyle: 'short',
    beard: 'stubble',
    beardColor: 0x94a3b8,
    prop: 'sheet',
  },
  {
    id: 'tonin',
    defaultName: 'Tonin',
    roleHint: 'Segurando o Mamão gigante',
    skin: 0xd89668,
    shirt: 0x18181b,
    pants: 0x1e293b,
    hairColor: 0x262626,
    hairStyle: 'wavy',
    prop: 'papaya',
  },
];

const STORAGE_KEY = 'bumptop_kanban_char_names_v2';
const KANBAN_SCALE_KEY = 'bumptop_kanban_char_scale';
export const DEFAULT_KANBAN_CHAR_SCALE = 0.42;

export function getKanbanCharacterScale(): number {
  try {
    const raw = localStorage.getItem(KANBAN_SCALE_KEY);
    if (!raw) return DEFAULT_KANBAN_CHAR_SCALE;
    const n = Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_KANBAN_CHAR_SCALE;
    return Math.min(1.2, Math.max(0.2, n));
  } catch {
    return DEFAULT_KANBAN_CHAR_SCALE;
  }
}

export function saveKanbanCharacterScale(scale: number): void {
  try {
    const clamped = Math.min(1.2, Math.max(0.2, scale));
    localStorage.setItem(KANBAN_SCALE_KEY, String(clamped));
  } catch {
    // ignore storage errors
  }
}

export function loadKanbanCharacterNames(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveKanbanCharacterNames(names: Record<string, string>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(names));
  } catch {
    // Ignore storage errors
  }
}

export function getKanbanCharacters(): Array<KanbanCharacterDef & { name: string }> {
  const saved = loadKanbanCharacterNames();
  return KANBAN_CHARACTERS.map((c) => ({
    ...c,
    name: saved[c.id]?.trim() || c.defaultName,
  }));
}

export interface LegoRig {
  root: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  head: THREE.Group;
}

function makeFlatTexture(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w = 256,
  h = 256,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Constrói um boneco LEGO 3D fiel às imagens individuais + prop / oncinha. */
export function buildLegoCharacterMesh(def: KanbanCharacterDef): LegoRig {
  const root = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({ color: def.skin, roughness: 0.45 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: def.shirt, roughness: 0.55 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: def.pants, roughness: 0.6 });
  const hairMat = new THREE.MeshStandardMaterial({ color: def.hairColor, roughness: 0.7 });
  const beardMat = new THREE.MeshStandardMaterial({
    color: def.beardColor ?? def.hairColor,
    roughness: 0.75,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.4 });

  // Pernas (pivô na cintura y = 2.4)
  const makeLeg = (xOff: number) => {
    const piv = new THREE.Group();
    piv.position.set(xOff, 2.4, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.2, 1.35), pantsMat);
    leg.position.y = -1.1;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.45, 1.75), darkMat);
    foot.position.set(0, -2.15, 0.2);
    piv.add(leg, foot);
    root.add(piv);
    return piv;
  };
  const leftLeg = makeLeg(-0.7);
  const rightLeg = makeLeg(0.7);

  // Tronco LEGO
  const torso = new THREE.Mesh(new THREE.BoxGeometry(2.7, 2.6, 1.55), shirtMat);
  torso.position.y = 3.7;
  root.add(torso);

  // Detalhes de roupa: Gravata (Carlin), "Tá pronto?" (Edy), Agasalho 80s (Luciano)
  if (def.tie) {
    const tieTex = makeFlatTexture((ctx, w, h) => {
      ctx.fillStyle = '#1e3a8a';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#93c5fd';
      ctx.lineWidth = 14;
      for (let y = -40; y < h + 40; y += 44) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y + 60);
        ctx.stroke();
      }
    }, 128, 256);
    const tie = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 1.8, 0.12),
      new THREE.MeshBasicMaterial({ map: tieTex }),
    );
    tie.position.set(0, 3.65, 0.8);
    root.add(tie);
  }

  if (def.shirtText) {
    const tTex = makeFlatTexture((ctx, w, h) => {
      ctx.fillStyle = '#141416';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 46px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Tá', w / 2, h * 0.36);
      ctx.fillText('pronto?', w / 2, h * 0.66);
    }, 256, 200);
    const badge = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.4),
      new THREE.MeshBasicMaterial({ map: tTex }),
    );
    badge.position.set(0, 3.75, 0.79);
    root.add(badge);
  }

  if (def.retroTracksuit) {
    const retroTex = makeFlatTexture((ctx, w, h) => {
      ctx.fillStyle = '#ec4899';
      ctx.fillRect(0, 0, w, h);
      // V neon ciano, amarelo e roxo
      ctx.fillStyle = '#06b6d4';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w / 2, h * 0.45);
      ctx.lineTo(w, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 26;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.38);
      ctx.lineTo(w / 2, h * 0.75);
      ctx.lineTo(w, h * 0.38);
      ctx.stroke();
      ctx.fillStyle = '#7c3aed';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.55);
      ctx.lineTo(w / 2, h * 0.9);
      ctx.lineTo(w, h * 0.55);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();
    });
    const front = new THREE.Mesh(
      new THREE.PlaneGeometry(2.65, 2.55),
      new THREE.MeshBasicMaterial({ map: retroTex }),
    );
    front.position.set(0, 3.7, 0.79);
    root.add(front);
  }

  // Cabeça cilíndrica LEGO
  const head = new THREE.Group();
  head.position.y = 5.9;
  const skull = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 1.85, 16), skinMat);
  const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 12), skinMat);
  stud.position.y = 1.05;
  head.add(skull, stud);

  // Olhos + Sorriso
  const eyeGeo = new THREE.SphereGeometry(0.13, 8, 8);
  const eyeL = new THREE.Mesh(eyeGeo, darkMat);
  eyeL.position.set(-0.36, 0.15, 0.98);
  const eyeR = new THREE.Mesh(eyeGeo, darkMat);
  eyeR.position.set(0.36, 0.15, 0.98);
  head.add(eyeL, eyeR);

  if (def.glasses || def.sunglasses) {
    const lensMat = new THREE.MeshStandardMaterial({
      color: def.sunglasses ? 0x09090b : 0xbae6fd,
      roughness: 0.15,
      metalness: 0.5,
      transparent: !def.sunglasses,
      opacity: def.sunglasses ? 1 : 0.45,
    });
    const lensGeo = new THREE.BoxGeometry(0.56, 0.38, 0.14);
    const l1 = new THREE.Mesh(lensGeo, lensMat);
    l1.position.set(-0.38, 0.18, 1.06);
    const l2 = new THREE.Mesh(lensGeo, lensMat);
    l2.position.set(0.38, 0.18, 1.06);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.1), darkMat);
    bridge.position.set(0, 0.22, 1.06);
    head.add(l1, l2, bridge);
  }

  // Barba
  if (def.beard === 'full' || def.beard === 'trimmed') {
    const beard = new THREE.Mesh(
      new THREE.BoxGeometry(1.55, def.beard === 'full' ? 0.78 : 0.62, 0.45),
      beardMat,
    );
    beard.position.set(0, -0.52, 0.85);
    head.add(beard);
  } else if (def.beard === 'long') {
    const beard = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.25, 0.45), beardMat);
    beard.position.set(0, -0.78, 0.85);
    head.add(beard);
  } else if (def.beard === 'stubble') {
    const stubble = new THREE.Mesh(
      new THREE.CylinderGeometry(1.07, 1.07, 0.55, 16, 1, false, -Math.PI * 0.45, Math.PI * 0.9),
      beardMat,
    );
    stubble.position.set(0, -0.55, 0.04);
    head.add(stubble);
  }

  // Cabelos / Gorro / Faixa
  if (def.hairStyle === 'short') {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.12, 0.55, 16), hairMat);
    cap.position.y = 0.78;
    head.add(cap);
  } else if (def.hairStyle === 'wavy') {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.14, 1.12, 0.65, 16), hairMat);
    cap.position.y = 0.82;
    const tuft = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.45, 0.75), hairMat);
    tuft.position.set(0, 1.05, 0.45);
    head.add(cap, tuft);
  } else if (def.hairStyle === 'receding') {
    const sideBack = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.1, 0.7, 16, 1, false, Math.PI * 0.35, Math.PI * 1.3),
      hairMat,
    );
    sideBack.position.y = 0.35;
    head.add(sideBack);
  } else if (def.hairStyle === 'long') {
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.14, 1.14, 0.6, 16), hairMat);
    top.position.y = 0.78;
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.55, 0.95), hairMat);
    back.position.set(0, -0.3, -0.58);
    head.add(top, back);
  } else if (def.hairStyle === 'ponytail') {
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.14, 1.14, 0.6, 16), hairMat);
    top.position.y = 0.78;
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.22, 1.4, 10), hairMat);
    tail.position.set(0, -0.4, -1.15);
    tail.rotation.x = 0.25;
    head.add(top, tail);
  } else if (def.hairStyle === 'beanie') {
    const beanie = new THREE.Mesh(
      new THREE.SphereGeometry(1.18, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6),
      darkMat,
    );
    beanie.position.y = 0.48;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.16, 8, 20), darkMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.55;
    head.add(beanie, rim);
  } else if (def.hairStyle === 'headband') {
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(1.13, 1.13, 0.35, 16),
      new THREE.MeshStandardMaterial({ color: 0xec4899 }),
    );
    band.position.y = 0.56;
    const stripe = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.15, 0.12, 16),
      new THREE.MeshStandardMaterial({ color: 0x06b6d4 }),
    );
    stripe.position.y = 0.56;
    head.add(band, stripe);
  }
  root.add(head);

  // Braços + Mãos LEGO (pivô nos ombros y = 4.7)
  const makeArm = (xOff: number) => {
    const piv = new THREE.Group();
    piv.position.set(xOff, 4.7, 0);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.05, 0.95), shirtMat);
    arm.position.y = -0.92;
    if (def.retroTracksuit) {
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(0.48, 0.48, 0.32, 12),
        new THREE.MeshStandardMaterial({ color: 0x06b6d4 }),
      );
      band.position.y = -1.75;
      piv.add(band);
    }
    const hand = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.42, 12), skinMat);
    hand.position.y = -2.08;
    piv.add(arm, hand);
    root.add(piv);
    return piv;
  };
  const leftArm = makeArm(-1.82);
  const rightArm = makeArm(1.82);

  // Prop exclusivo (ou Oncinha do lado do Ray!)
  if (def.prop === 'oncinha') {
    const jag = buildLegoOncinha();
    jag.position.set(2.85, 0, 0.3);
    root.add(jag);
  } else if (def.prop !== 'retro') {
    const propMesh = buildLegoProp(def.prop);
    propMesh.position.set(0, -1.9, 1.05);
    rightArm.add(propMesh);
  }

  return { root, leftArm, rightArm, leftLeg, rightLeg, head };
}

/** Constrói a oncinha LEGO 3D ao lado do personagem Ray. */
function buildLegoOncinha(): THREE.Group {
  const g = new THREE.Group();
  const furMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.55 });
  const chestMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.6 });
  const spotMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.7 });

  // Corpo sentado/em pé estilo LEGO
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.6, 2.2), furMat);
  body.position.set(0, 1.5, 0);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.35, 0.25), chestMat);
  chest.position.set(0, 1.45, 1.08);
  g.add(body, chest);

  // Patinhas
  const legGeo = new THREE.BoxGeometry(0.45, 1.0, 0.45);
  [
    [-0.45, 0.5, 0.75],
    [0.45, 0.5, 0.75],
    [-0.45, 0.5, -0.75],
    [0.45, 0.5, -0.75],
  ].forEach(([lx, ly, lz]) => {
    const leg = new THREE.Mesh(legGeo, furMat);
    leg.position.set(lx, ly, lz);
    g.add(leg);
  });

  // Cabeça + focinho + orelhas
  const head = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.2, 1.25), furMat);
  head.position.set(0, 2.75, 0.85);
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.45, 0.45), chestMat);
  snout.position.set(0, 2.52, 1.55);
  const nose = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.18, 0.12),
    new THREE.MeshStandardMaterial({ color: 0xbe123c }),
  );
  nose.position.set(0, 2.66, 1.78);
  const earGeo = new THREE.BoxGeometry(0.32, 0.35, 0.22);
  const earL = new THREE.Mesh(earGeo, furMat);
  earL.position.set(-0.48, 3.45, 0.85);
  const earR = new THREE.Mesh(earGeo, furMat);
  earR.position.set(0.48, 3.45, 0.85);

  const eyeGeo = new THREE.SphereGeometry(0.11, 8, 8);
  const eyeL = new THREE.Mesh(eyeGeo, spotMat);
  eyeL.position.set(-0.34, 2.86, 1.48);
  const eyeR = new THREE.Mesh(eyeGeo, spotMat);
  eyeR.position.set(0.34, 2.86, 1.48);
  g.add(head, snout, nose, earL, earR, eyeL, eyeR);

  // Pintinhas da onça
  const spotGeo = new THREE.BoxGeometry(0.22, 0.22, 0.08);
  [
    [-0.72, 1.7, 0.4],
    [-0.72, 1.3, -0.3],
    [0.72, 1.6, 0.3],
    [0.72, 1.2, -0.4],
    [0, 3.36, 0.9],
  ].forEach(([sx, sy, sz], i) => {
    const sp = new THREE.Mesh(spotGeo, spotMat);
    sp.position.set(sx, sy, sz);
    if (i < 4) sp.rotation.y = Math.PI / 2;
    else sp.rotation.x = Math.PI / 2;
    g.add(sp);
  });

  // Rabinho
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 1.5, 8), furMat);
  tail.position.set(0, 1.85, -1.35);
  tail.rotation.x = -0.65;
  g.add(tail);

  return g;
}

function buildLegoProp(prop: LegoPropType): THREE.Group {
  const g = new THREE.Group();
  if (prop === 'robot') {
    const metal = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.45 });
    const red = new THREE.MeshStandardMaterial({ color: 0xef4444 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.95, 0.6), metal);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, 0.5), metal);
    head.position.y = 0.78;
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const e1 = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), eyeMat);
    e1.position.set(-0.15, 0.82, 0.26);
    const e2 = e1.clone();
    e2.position.x = 0.15;
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.6, 0.2), red);
    armL.position.set(-0.55, 0.05, 0);
    const armR = armL.clone();
    armR.position.x = 0.55;
    const footL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.35), red);
    footL.position.set(-0.22, -0.58, 0.05);
    const footR = footL.clone();
    footR.position.x = 0.22;
    g.add(body, head, e1, e2, armL, armR, footL, footR);
  } else if (prop === 'dj') {
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 0.28, 1.15),
      new THREE.MeshStandardMaterial({ color: 0x1e293b }),
    );
    const p1 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.38, 0.08, 16),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
    );
    p1.position.set(-0.65, 0.18, 0);
    const p2 = p1.clone();
    p2.position.x = 0.65;
    g.add(deck, p1, p2);
  } else if (prop === 'pencil') {
    const wood = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.22, 2.5, 6),
      new THREE.MeshStandardMaterial({ color: 0xfacc15 }),
    );
    const eraser = new THREE.Mesh(
      new THREE.CylinderGeometry(0.23, 0.23, 0.38, 8),
      new THREE.MeshStandardMaterial({ color: 0xf472b6 }),
    );
    eraser.position.y = 1.4;
    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 0.5, 6),
      new THREE.MeshStandardMaterial({ color: 0xd6b48c }),
    );
    tip.position.y = -1.5;
    tip.rotation.x = Math.PI;
    g.add(wood, eraser, tip);
    g.rotation.z = -0.65;
  } else if (prop === 'knife') {
    const handle = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.85, 0.18),
      new THREE.MeshStandardMaterial({ color: 0x292524 }),
    );
    handle.position.y = -0.45;
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 1.9, 0.06),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.7, roughness: 0.2 }),
    );
    blade.position.y = 0.9;
    g.add(handle, blade);
    g.rotation.z = -0.35;
  } else if (prop === 'pill') {
    const cap1 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 0.9, 12),
      new THREE.MeshStandardMaterial({ color: 0xef4444 }),
    );
    cap1.position.y = 0.45;
    const cap2 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 0.9, 12),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc }),
    );
    cap2.position.y = -0.45;
    g.add(cap1, cap2);
    g.rotation.z = 0.9;
  } else if (prop === 'acaraje') {
    const bun = new THREE.Mesh(
      new THREE.SphereGeometry(0.75, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.85 }),
    );
    bun.scale.set(1.25, 0.72, 0.95);
    const vatapa = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 0.25, 0.55),
      new THREE.MeshStandardMaterial({ color: 0xfacc15 }),
    );
    vatapa.position.y = 0.35;
    const shrimp = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xfb7185 }),
    );
    shrimp.position.set(0, 0.52, 0.1);
    g.add(bun, vatapa, shrimp);
  } else if (prop === 'papaya') {
    const papaya = new THREE.Mesh(
      new THREE.SphereGeometry(0.68, 12, 12),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.5 }),
    );
    papaya.scale.set(0.88, 1.45, 0.88);
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.2, 0.3, 8),
      new THREE.MeshStandardMaterial({ color: 0x65a30d }),
    );
    stem.position.y = 1.05;
    g.add(papaya, stem);
    g.rotation.z = 0.45;
  } else if (prop === 'bottle') {
    const b = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 1.45, 12),
      new THREE.MeshStandardMaterial({ color: 0x16a34a, transparent: true, opacity: 0.85 }),
    );
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.22, 0.55, 10),
      new THREE.MeshStandardMaterial({ color: 0x15803d }),
    );
    neck.position.y = 0.95;
    g.add(b, neck);
  } else if (prop === 'sign') {
    const tex = makeFlatTexture((ctx, w, h) => {
      ctx.fillStyle = '#fefce8';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 8;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 34px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Faz do jeito', w / 2, 70);
      ctx.fillText('que tu', w / 2, 120);
      ctx.fillText('quiser!', w / 2, 170);
    }, 256, 200);
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(1.65, 1.25, 0.12),
      new THREE.MeshBasicMaterial({ map: tex }),
    );
    g.add(board);
  } else if (prop === 'calculator') {
    const tex = makeFlatTexture((ctx, w, h) => {
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#a7f3d0';
      ctx.fillRect(20, 18, w - 40, 48);
      ctx.fillStyle = '#94a3b8';
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          ctx.fillRect(22 + c * 52, 84 + r * 40, 42, 30);
        }
      }
    });
    const calc = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 1.55, 0.16),
      new THREE.MeshBasicMaterial({ map: tex }),
    );
    g.add(calc);
  } else if (prop === 'tablet') {
    const tex = makeFlatTexture((ctx, w, h) => {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(14, 14, w - 28, h - 28);
      ctx.fillStyle = '#0ea5e9';
      ctx.fillRect(14, 14, w - 28, 36);
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(28, 66, 90, 40);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(130, 66, 90, 40);
    });
    const tab = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 1.15, 0.12),
      new THREE.MeshBasicMaterial({ map: tex }),
    );
    g.add(tab);
  } else if (prop === 'sheet') {
    const tex = makeFlatTexture((ctx, w, h) => {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(10, 10, 140, 34);
      ctx.fillStyle = '#0284c7';
      ctx.fillRect(156, 10, 90, 34);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 3;
      for (let y = 54; y < h - 10; y += 28) {
        ctx.strokeRect(10, y, w - 20, 28);
      }
    });
    const sh = new THREE.Mesh(
      new THREE.BoxGeometry(1.65, 1.15, 0.1),
      new THREE.MeshBasicMaterial({ map: tex }),
    );
    g.add(sh);
  } else {
    // cert
    const tex = makeFlatTexture((ctx, w, h) => {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 8;
      ctx.strokeRect(10, 10, w - 20, h - 20);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(40, 56, w - 80, 12);
      ctx.fillRect(40, 84, w - 80, 10);
      ctx.fillStyle = '#eab308';
      ctx.beginPath();
      ctx.arc(w / 2, 145, 22, 0, Math.PI * 2);
      ctx.fill();
    }, 256, 192);
    const cert = new THREE.Mesh(
      new THREE.BoxGeometry(1.55, 1.15, 0.1),
      new THREE.MeshBasicMaterial({ map: tex }),
    );
    g.add(cert);
  }
  return g;
}

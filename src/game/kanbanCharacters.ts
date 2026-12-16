import * as THREE from 'three';

export type LegoPropType =
  | 'robot'
  | 'dj'
  | 'food'
  | 'pencil'
  | 'knife'
  | 'bottle'
  | 'sign'
  | 'tablet'
  | 'cert'
  | 'sheet'
  | 'pill'
  | 'retro'
  | 'helmet';

export interface KanbanCharacterDef {
  id: string;
  defaultName: string;
  roleHint: string;
  skin: number;
  shirt: number;
  pants: number;
  hairColor: number;
  hairStyle: 'bald' | 'short' | 'long' | 'beanie' | 'headband';
  beard?: boolean;
  glasses?: boolean;
  sunglasses?: boolean;
  prop: LegoPropType;
}

export const KANBAN_CHARACTERS: KanbanCharacterDef[] = [
  {
    id: 'diogo',
    defaultName: 'Diogo',
    roleHint: 'Segurando o Robozinho',
    skin: 0xf1c27d,
    shirt: 0x111827,
    pants: 0x1e3a8a,
    hairColor: 0x27272a,
    hairStyle: 'bald',
    beard: true,
    glasses: true,
    prop: 'robot',
  },
  {
    id: 'dj',
    defaultName: 'DJ Tá Pronto?',
    roleHint: 'Mesa de DJ',
    skin: 0xe0ac69,
    shirt: 0x09090b,
    pants: 0x1e293b,
    hairColor: 0x18181b,
    hairStyle: 'short',
    beard: true,
    sunglasses: true,
    prop: 'dj',
  },
  {
    id: 'chef-prato',
    defaultName: 'Mestre Cuca',
    roleHint: 'Prato de Camarão',
    skin: 0xc68642,
    shirt: 0x111827,
    pants: 0x1d4ed8,
    hairColor: 0x18181b,
    hairStyle: 'short',
    prop: 'food',
  },
  {
    id: 'lapis',
    defaultName: 'Designer Lápis',
    roleHint: 'Gorro e Lápis Gigante',
    skin: 0xf1c27d,
    shirt: 0x111827,
    pants: 0x1e3a8a,
    hairColor: 0x6b7280,
    hairStyle: 'beanie',
    beard: true,
    glasses: true,
    prop: 'pencil',
  },
  {
    id: 'faca',
    defaultName: 'Chef Lâmina',
    roleHint: 'Óculos Escuros e Faca',
    skin: 0xc68642,
    shirt: 0x111827,
    pants: 0x1e293b,
    hairColor: 0x3b2314,
    hairStyle: 'long',
    sunglasses: true,
    prop: 'knife',
  },
  {
    id: 'onca',
    defaultName: 'Guardiã da Onça',
    roleHint: 'Onça e Garrafa',
    skin: 0xd2996c,
    shirt: 0x111827,
    pants: 0x0f172a,
    hairColor: 0x451a03,
    hairStyle: 'long',
    prop: 'bottle',
  },
  {
    id: 'faz-do-jeito',
    defaultName: 'Faz do Jeito',
    roleHint: 'Placa "Faz do jeito que quiser"',
    skin: 0xf1c27d,
    shirt: 0x111827,
    pants: 0x1e3a8a,
    hairColor: 0x18181b,
    hairStyle: 'short',
    sunglasses: true,
    prop: 'sign',
  },
  {
    id: 'tablet',
    defaultName: 'Scrum Tablet',
    roleHint: 'Tablet Kanban',
    skin: 0xe0ac69,
    shirt: 0x111827,
    pants: 0x1e3a8a,
    hairColor: 0x451a03,
    hairStyle: 'long',
    prop: 'tablet',
  },
  {
    id: 'cert-a',
    defaultName: 'Certificado A',
    roleHint: 'Barba e Diploma',
    skin: 0xe0ac69,
    shirt: 0x111827,
    pants: 0x1e3a8a,
    hairColor: 0x18181b,
    hairStyle: 'short',
    beard: true,
    prop: 'cert',
  },
  {
    id: 'cert-b',
    defaultName: 'Certificado B',
    roleHint: 'Diploma na Mão',
    skin: 0xf1c27d,
    shirt: 0x111827,
    pants: 0x1e3a8a,
    hairColor: 0x3b2314,
    hairStyle: 'long',
    prop: 'cert',
  },
  {
    id: 'planilha',
    defaultName: 'Analista Dados',
    roleHint: 'Calculadora e Planilha',
    skin: 0xf1c27d,
    shirt: 0x111827,
    pants: 0x1e293b,
    hairColor: 0x9ca3af,
    hairStyle: 'short',
    beard: true,
    prop: 'sheet',
  },
  {
    id: 'capsula',
    defaultName: 'Doutor Saúde',
    roleHint: 'Gravata e Cápsula',
    skin: 0xf1c27d,
    shirt: 0xbfdbfe,
    pants: 0x1e3a8a,
    hairColor: 0x6b7280,
    hairStyle: 'bald',
    glasses: true,
    prop: 'pill',
  },
  {
    id: 'retro80',
    defaultName: 'Retrô Neon',
    roleHint: 'Faixa e Jaqueta 80s',
    skin: 0xe0ac69,
    shirt: 0xec4899,
    pants: 0x06b6d4,
    hairColor: 0x18181b,
    hairStyle: 'headband',
    beard: true,
    glasses: true,
    prop: 'retro',
  },
  {
    id: 'capacete',
    defaultName: 'Engenheiro',
    roleHint: 'Capacete Amarelo',
    skin: 0xf1c27d,
    shirt: 0x111827,
    pants: 0x1e3a8a,
    hairColor: 0x6b7280,
    hairStyle: 'short',
    prop: 'helmet',
  },
];

const CHAR_NAMES_KEY = 'bumptop.kanban.charNames';

export function getKanbanCharacters(): Array<KanbanCharacterDef & { name: string }> {
  let saved: Record<string, string> = {};
  try {
    saved = JSON.parse(localStorage.getItem(CHAR_NAMES_KEY) || '{}') as Record<string, string>;
  } catch {
    saved = {};
  }
  return KANBAN_CHARACTERS.map((c) => ({
    ...c,
    name: saved[c.id]?.trim() || c.defaultName,
  }));
}

export function saveKanbanCharacterNames(names: Record<string, string>): void {
  try {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(names)) {
      const t = v.trim().slice(0, 24);
      if (t) clean[k] = t;
    }
    localStorage.setItem(CHAR_NAMES_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }
}

export interface LegoRig {
  root: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  head: THREE.Group;
}

/** Constrói um boneco 3D estilo LEGO com as características e acessório do personagem. */
export function buildLegoCharacterMesh(def: KanbanCharacterDef): LegoRig {
  const root = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({ color: def.skin, roughness: 0.45 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: def.shirt, roughness: 0.55 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: def.pants, roughness: 0.6 });
  const hairMat = new THREE.MeshStandardMaterial({ color: def.hairColor, roughness: 0.7 });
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

  // Tronco LEGO trapezoidal/blocado
  const torso = new THREE.Mesh(new THREE.BoxGeometry(2.7, 2.6, 1.55), shirtMat);
  torso.position.y = 3.7;
  root.add(torso);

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
    const lensGeo = new THREE.BoxGeometry(0.55, 0.36, 0.14);
    const l1 = new THREE.Mesh(lensGeo, lensMat);
    l1.position.set(-0.38, 0.18, 1.06);
    const l2 = new THREE.Mesh(lensGeo, lensMat);
    l2.position.set(0.38, 0.18, 1.06);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.1), darkMat);
    bridge.position.set(0, 0.22, 1.06);
    head.add(l1, l2, bridge);
  }

  if (def.beard) {
    const beard = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.72, 0.45), hairMat);
    beard.position.set(0, -0.52, 0.85);
    head.add(beard);
  }

  if (def.hairStyle === 'short') {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.12, 0.55, 16), hairMat);
    cap.position.y = 0.78;
    head.add(cap);
  } else if (def.hairStyle === 'long') {
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.14, 1.14, 0.6, 16), hairMat);
    top.position.y = 0.78;
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.25, 2.2, 0.65), hairMat);
    back.position.set(0, -0.25, -0.78);
    head.add(top, back);
  } else if (def.hairStyle === 'beanie') {
    const beanie = new THREE.Mesh(
      new THREE.SphereGeometry(1.12, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat,
    );
    beanie.position.y = 0.45;
    head.add(beanie);
  } else if (def.hairStyle === 'headband') {
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(1.12, 1.12, 0.36, 16),
      new THREE.MeshStandardMaterial({ color: 0xec4899, emissive: 0xec4899, emissiveIntensity: 0.35 }),
    );
    band.position.y = 0.55;
    head.add(band);
  }
  root.add(head);

  // Braços articulados (pivô nos ombros y = 4.7)
  const makeArm = (xOff: number) => {
    const piv = new THREE.Group();
    piv.position.set(xOff, 4.7, 0);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.1, 0.95), shirtMat);
    arm.position.y = -0.95;
    const hand = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.45, 10), skinMat);
    hand.position.y = -2.1;
    piv.add(arm, hand);
    root.add(piv);
    return piv;
  };
  const leftArm = makeArm(-1.8);
  const rightArm = makeArm(1.8);

  // Acessório característico na mão direita
  const propMesh = buildLegoProp(def.prop);
  propMesh.position.set(0, -2.1, 0.85);
  rightArm.add(propMesh);

  return { root, leftArm, rightArm, leftLeg, rightLeg, head };
}

function buildLegoProp(prop: LegoPropType): THREE.Group {
  const g = new THREE.Group();
  if (prop === 'robot') {
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 1.1, 0.6),
      new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.6 }),
    );
    const hd = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.6, 0.55),
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 0.35 }),
    );
    hd.position.y = 0.85;
    g.add(body, hd);
  } else if (prop === 'pencil') {
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 2.8, 8),
      new THREE.MeshStandardMaterial({ color: 0xfacc15 }),
    );
    shaft.rotation.x = Math.PI / 3;
    g.add(shaft);
  } else if (prop === 'knife') {
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 1.9, 0.45),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.2 }),
    );
    blade.position.y = 0.7;
    g.add(blade);
  } else if (prop === 'pill') {
    const cap1 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.38, 0.8, 12),
      new THREE.MeshStandardMaterial({ color: 0xef4444 }),
    );
    cap1.position.y = 0.4;
    const cap2 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.38, 0.8, 12),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc }),
    );
    cap2.position.y = -0.4;
    g.add(cap1, cap2);
  } else if (prop === 'helmet') {
    const helm = new THREE.Mesh(
      new THREE.SphereGeometry(0.65, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshStandardMaterial({ color: 0xfacc15 }),
    );
    g.add(helm);
  } else if (prop === 'bottle') {
    const b = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.26, 1.4, 10),
      new THREE.MeshStandardMaterial({ color: 0x22c55e, transparent: true, opacity: 0.85 }),
    );
    g.add(b);
  } else {
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 0.95, 0.14),
      new THREE.MeshStandardMaterial({
        color: prop === 'food' ? 0xf97316 : prop === 'tablet' ? 0x38bdf8 : 0xf8fafc,
      }),
    );
    g.add(board);
  }
  return g;
}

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

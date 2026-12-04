import * as THREE from 'three';
import type { World } from '@core/world';
import type { SceneLink } from '@core/model/types';

interface AnimatedLinkItem {
  curve: THREE.QuadraticBezierCurve3;
  pulses: Array<{ mesh: THREE.Mesh; offset: number }>;
}

/**
 * Renderiza a arquitetura procedural estilo TRON / Energy Command sobre o mundo 3D:
 * - Paredes divisórias holográficas (Ponto A -> Ponto B) com postes ajustáveis
 * - Salas/Departamentos nomeados com borda luminosa e rótulo flutuante
 * - Links visuais animados com pulsos de energia viajando entre objetos, salas e negócios
 * - Linha de pré-visualização ao desenhar uma nova parede
 */
export class BlueprintOverlay {
  private readonly root = new THREE.Group();
  private readonly previewGroup = new THREE.Group();
  private readonly animatedLinks: AnimatedLinkItem[] = [];
  private lastSignature = '';
  private previewLine: THREE.Mesh | null = null;

  constructor(scene: THREE.Scene) {
    this.root.name = 'tron-blueprint-overlay';
    this.previewGroup.name = 'tron-wall-preview';
    scene.add(this.root);
    scene.add(this.previewGroup);
  }

  sync(world: World): void {
    const activeBoxId = world.getCurrentBoxId();
    const activeBox = world.getBox(activeBoxId);
    const boxes = activeBox ? [activeBox] : [];
    const activeRoomIds = new Set((activeBox?.rooms ?? []).map((r) => r.id));
    const belongsToActive = (type: SceneLink['fromType'], id: string): boolean => {
      if (type === 'box') return id === activeBoxId;
      if (type === 'room') return activeRoomIds.has(id);
      if (type === 'object') return world.getObject(id)?.meta?.boxId === activeBoxId;
      return false;
    };
    const links = world
      .listLinks()
      .filter((l) => belongsToActive(l.fromType, l.fromId) && belongsToActive(l.toType, l.toId));
    const sig = JSON.stringify({
      activeBoxId,
      boxes: boxes.map((b) => ({
        id: b.id,
        pos: b.pos,
        walls: b.walls ?? [],
        rooms: b.rooms ?? [],
      })),
      links,
    });
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;
    this.clearRoot();

    for (const box of boxes) {
      const ox = box.pos.x;
      const oz = box.pos.z;

      // 1. Salas / Departamentos no piso
      for (const room of box.rooms ?? []) {
        const hex = parseColor(room.color, 0x38bdf8);
        const cx = ox + room.x;
        const cz = oz + room.z;

        const floorGeo = new THREE.PlaneGeometry(room.w, room.d);
        const floorMat = new THREE.MeshBasicMaterial({
          color: hex,
          transparent: true,
          opacity: 0.08,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const floorMesh = new THREE.Mesh(floorGeo, floorMat);
        floorMesh.rotation.x = -Math.PI / 2;
        floorMesh.position.set(cx, 0.14, cz);
        this.root.add(floorMesh);

        const hw = room.w / 2;
        const hd = room.d / 2;
        const pts = [
          new THREE.Vector3(cx - hw, 0.28, cz - hd),
          new THREE.Vector3(cx + hw, 0.28, cz - hd),
          new THREE.Vector3(cx + hw, 0.28, cz + hd),
          new THREE.Vector3(cx - hw, 0.28, cz + hd),
        ];
        const borderGeo = new THREE.BufferGeometry().setFromPoints(pts);
        const borderMat = new THREE.LineBasicMaterial({
          color: hex,
          transparent: true,
          opacity: 0.78,
        });
        const border = new THREE.LineLoop(borderGeo, borderMat);
        this.root.add(border);

        const sprite = createRoomLabelSprite(room.name, hex);
        sprite.position.set(cx, 8.5, cz);
        this.root.add(sprite);
      }

      // 2. Paredes divisórias (Ponto A -> Ponto B)
      for (const w of box.walls ?? []) {
        const hex = parseColor(w.color, 0x00d2ff);
        const x1 = ox + w.x1;
        const z1 = oz + w.z1;
        const x2 = ox + w.x2;
        const z2 = oz + w.z2;
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 1) continue;
        const wallH = w.height ?? 26;

        const geo = new THREE.BoxGeometry(len, wallH, 1.1);
        const mat = new THREE.MeshStandardMaterial({
          color: hex,
          emissive: hex,
          emissiveIntensity: 0.35,
          transparent: true,
          opacity: 0.22,
          roughness: 0.2,
          depthWrite: false,
        });
        const wallMesh = new THREE.Mesh(geo, mat);
        wallMesh.position.set((x1 + x2) / 2, wallH / 2, (z1 + z2) / 2);
        wallMesh.rotation.y = -Math.atan2(dz, dx);

        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geo),
          new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.92 }),
        );
        edges.position.copy(wallMesh.position);
        edges.rotation.copy(wallMesh.rotation);

        // Postes nas extremidades (indicam pontos A/B ajustáveis)
        const postGeo = new THREE.CylinderGeometry(0.95, 0.95, wallH + 1, 8);
        const postMat = new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.88 });
        const p1 = new THREE.Mesh(postGeo, postMat);
        p1.position.set(x1, wallH / 2, z1);
        const p2 = new THREE.Mesh(postGeo, postMat);
        p2.position.set(x2, wallH / 2, z2);

        this.root.add(wallMesh, edges, p1, p2);
      }
    }

    // 3. Links visuais animados (Energy Command Flow)
    for (const link of links) {
      const pA = resolveEndpoint(world, link.fromType, link.fromId);
      const pB = resolveEndpoint(world, link.toType, link.toId);
      if (!pA || !pB) continue;

      const hex = parseColor(link.color, 0xfb923c);
      const mid = new THREE.Vector3(
        (pA.x + pB.x) / 2,
        Math.max(pA.y, pB.y) + Math.min(26, Math.max(8, pA.distanceTo(pB) * 0.22)),
        (pA.z + pB.z) / 2,
      );
      const curve = new THREE.QuadraticBezierCurve3(pA, mid, pB);
      const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.36, 6, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.52,
      });
      const tube = new THREE.Mesh(tubeGeo, tubeMat);
      this.root.add(tube);

      const pulseGeo = new THREE.SphereGeometry(0.95, 10, 10);
      const pulseMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const glowMat = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.9,
      });
      const pulses: Array<{ mesh: THREE.Mesh; offset: number }> = [];
      for (let k = 0; k < 3; k++) {
        const orb = new THREE.Mesh(pulseGeo, k === 0 ? pulseMat : glowMat);
        this.root.add(orb);
        pulses.push({ mesh: orb, offset: k / 3 });
      }
      this.animatedLinks.push({ curve, pulses });
    }
  }

  setWallPreview(start: { x: number; z: number } | null, end: { x: number; z: number } | null): void {
    if (!start || !end) {
      if (this.previewLine) this.previewLine.visible = false;
      return;
    }
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const len = Math.max(0.5, Math.hypot(dx, dz));
    if (!this.previewLine) {
      const geo = new THREE.BoxGeometry(1, 24, 1.2);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x00d2ff,
        transparent: true,
        opacity: 0.55,
      });
      this.previewLine = new THREE.Mesh(geo, mat);
      this.previewGroup.add(this.previewLine);
    }
    this.previewLine.visible = true;
    this.previewLine.scale.set(len, 1, 1);
    this.previewLine.position.set((start.x + end.x) / 2, 12, (start.z + end.z) / 2);
    this.previewLine.rotation.y = -Math.atan2(dz, dx);
  }

  tick(nowSec: number): void {
    for (const item of this.animatedLinks) {
      for (const p of item.pulses) {
        const u = (nowSec * 0.42 + p.offset) % 1;
        const pos = item.curve.getPointAt(u);
        p.mesh.position.copy(pos);
        const s = 0.85 + 0.3 * Math.sin(nowSec * 6 + p.offset * 6.28);
        p.mesh.scale.setScalar(s);
      }
    }
  }

  private clearRoot(): void {
    this.animatedLinks.length = 0;
    while (this.root.children.length > 0) {
      const ch = this.root.children.pop()!;
      this.root.remove(ch);
      const obj = ch as THREE.Mesh;
      obj.geometry?.dispose?.();
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) m.dispose();
      } else {
        (obj.material as THREE.Material | undefined)?.dispose?.();
      }
    }
  }

  dispose(): void {
    this.clearRoot();
    this.previewGroup.clear();
  }
}

function resolveEndpoint(
  world: World,
  type: SceneLink['fromType'],
  id: string,
): THREE.Vector3 | null {
  if (type === 'object') {
    const o = world.getObject(id);
    if (!o) return null;
    return new THREE.Vector3(o.pose.position.x, o.pose.position.y + 2, o.pose.position.z);
  }
  if (type === 'box') {
    const b = world.getBox(id);
    if (!b) return null;
    return new THREE.Vector3(b.pos.x, 4, b.pos.z);
  }
  if (type === 'room') {
    for (const b of world.listBoxes()) {
      const r = b.rooms?.find((rm) => rm.id === id);
      if (r) return new THREE.Vector3(b.pos.x + r.x, 3.5, b.pos.z + r.z);
    }
  }
  return null;
}

function parseColor(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const clean = raw.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return Number.isFinite(n) ? n : fallback;
}

function createRoomLabelSprite(name: string, hex: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const cssHex = `#${hex.toString(16).padStart(6, '0')}`;

  ctx.fillStyle = 'rgba(7, 13, 31, 0.84)';
  ctx.strokeStyle = cssHex;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(6, 10, 500, 76, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = name.length > 26 ? `${name.slice(0, 24)}…` : name;
  ctx.fillText(label, 256, 48);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(38, 7.2, 1);
  sprite.renderOrder = 50;
  return sprite;
}

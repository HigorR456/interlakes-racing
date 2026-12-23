import type { Material, Mesh, MeshStandardMaterial, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Color, Group, Matrix4, Mesh as ThreeMesh, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Arquibancadas e placas de publicidade em volta da pista, em unidades do modelo. As posições vêm
 * do print anotado: vermelho, laranja, amarelo (retas), azul (quinas) e marrom (placas).
 *
 * Nos modelos a frente é o lado -Z e o módulo vai de x = 0 a x = -10. Uma fileira começa em
 * `start` (ponto da linha da frente) e anda para -X local, com o público olhando para o lado
 * da pista; cada quina gira a fileira `turn` graus em volta da frente e ela segue dali.
 */
interface StandRow {
  start: [number, number];
  /** Giro em Y do primeiro módulo (graus): 0 = de frente para -Z. */
  yaw: number;
  /** Todos os módulos na mesma altura, a do que fica no chão mais baixo (os outros entram um pouco no chão). */
  flat?: boolean;
  /** `building`: modelos empilhados no lugar de um módulo (nome, altura da base e giro em graus). */
  pieces: ({ model: string; count: number } | { corner: string; turn: number } | { building: [string, number, number][] })[];
}

const ROWS: StandRow[] = [
  // vermelho: coberta, da parte de baixo do mapa até a largada, com a quina no canto
  {
    start: [84.77, 219.99],
    yaw: 5.41,
    pieces: [
      { model: 'grandStandCovered', count: 3 },
      { corner: 'grandStandCoveredRound', turn: 82.83 },
      { model: 'grandStandCovered', count: 11 },
    ],
  },
  // laranja: coberta com toldo, depois da largada
  { start: [38.96, 130.96], yaw: -78.93, pieces: [{ model: 'grandStandAwning', count: 8 }] },
  // amarelo: aberta, no alto à esquerda
  { start: [32.62, 43.74], yaw: -136.42, flat: true, pieces: [{ model: 'grandStand', count: 4 }] },
  { start: [63.89, 18.72], yaw: -172.85, flat: true, pieces: [{ model: 'grandStand', count: 4 }] },
  // amarelo: aberta, à direita, com um prédio na ponta e a quina no canto de cima
  {
    start: [187.95, 58.4],
    yaw: 162.41,
    flat: true,
    pieces: [
      // o canto aberto da garagem fica para fora da fileira, e as janelas de cima, para a pista
      { building: [['pitsGarageCorner', 0, -90], ['pitsOfficeRoof', 7, 0]] },
      { corner: 'grandStandRound', turn: 90.02 },
      { model: 'grandStand', count: 18 },
    ],
  },
];

/** Placas (marrom): centro da placa e giro em Y (graus), de frente para a pista. */
const BILLBOARDS: { at: [number, number]; yaw: number }[] = [
  { at: [56.3, 18.2], yaw: -156 },
  { at: [25.0, 50.7], yaw: -115 },
  { at: [21.5, 64.4], yaw: -94 },
  { at: [152.3, 197.8], yaw: 45 },
  { at: [141.0, 211.0], yaw: 44 },
];

/** Escala das arquibancadas (a mesma dos boxes) e das placas. */
const STAND_SCALE = 0.7;
const BILLBOARD_SCALE = 0.9;

/**
 * Cores das arquibancadas: gradiente [embaixo e na frente, em cima e atrás] de cada material dos
 * modelos. Os que não estão aqui (vidro) ficam com a cor original, e o prédio também.
 */
const GRADIENTS: Record<string, [string, string]> = {
  // assentos e toldo
  blue: ['#123f9e', '#6fa6ff'],
  // faixa da frente, fundo e moldura do teto (eram marrons)
  road: ['#0b2560', '#2b62bd'],
  // estrutura (puxada para o azul: a luz do céu é quente e deixava o branco bege)
  grey: ['#737b98', '#e4eaff'],
  _defaultMat: ['#737b98', '#e4eaff'],
};
/** Parte do gradiente que vem do fundo (da frente para trás); o resto vem da altura. */
const GRADIENT_DEPTH = 0.3;

/** Medidas dos modelos: largura e fundo do módulo reto e raio da frente da quina. */
const MODULE = 10;
const CORNER_RADIUS = 6.3662;
/** Centro da placa no modelo (x) e fundo dos pés dela. */
const BILLBOARD_X = -4.362;
const BILLBOARD_DEPTH = 4.362;

/** A altura dos módulos anda em degraus deste tamanho, para a fileira não ficar toda em dentes. */
const LEVEL_STEP = 0.5;
/** Quanto a base entra no chão. */
const SINK = 0.15;

/** Folga sem árvores atrás e dos lados, e na frente (para não tapar a vista da pista). */
const TREE_MARGIN = 2.5;
const TREE_FRONT = 9;

const DEG = Math.PI / 180;

/** Retângulo girado no chão: origem, eixos e limites (unidades do modelo). */
interface Footprint {
  x: number;
  z: number;
  yaw: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Stands {
  group: Group;
  /** Verdadeiro onde uma árvore atravessaria ou taparia uma arquibancada ou placa. */
  blocksTree: (x: number, z: number) => boolean;
}

/** Ponto (mundo da pista) de um ponto local do modelo colocado em (x, z) com giro `yaw`. */
function toWorld(x: number, z: number, yaw: number, lx: number, lz: number): [number, number] {
  return [x + Math.cos(yaw) * lx + Math.sin(yaw) * lz, z - Math.sin(yaw) * lx + Math.cos(yaw) * lz];
}

/** Menor e maior altura do chão embaixo de pontos locais do modelo. */
function groundRange(f: Footprint, ground: (x: number, z: number) => number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;

  for (let i = 0; i <= 6; i++) {
    for (let k = 0; k <= 6; k++) {
      const h = ground(...toWorld(f.x, f.z, f.yaw, f.minX + ((f.maxX - f.minX) * i) / 6, f.minZ + ((f.maxZ - f.minZ) * k) / 6));

      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }

  return [lo, hi];
}

/** Abre ou fecha a quina (90° no modelo) para `turn` radianos, girando os vértices em volta do centro dela. */
function bendCorner(geo: BufferGeometry, turn: number): void {
  const k = turn / (Math.PI / 2);
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i) + CORNER_RADIUS;
    const r = Math.hypot(x, z);
    const phi = Math.atan2(-x, z);
    const d = phi * (k - 1);
    const nx = nor.getX(i);
    const nz = nor.getZ(i);

    pos.setX(i, -r * Math.sin(phi * k));
    pos.setZ(i, r * Math.cos(phi * k) - CORNER_RADIUS);
    nor.setX(i, nx * Math.cos(d) - nz * Math.sin(d));
    nor.setZ(i, nz * Math.cos(d) + nx * Math.sin(d));
  }
}

/** Pinta os vértices com o gradiente, pela altura e pelo fundo do módulo (na quina, pela distância até a frente). */
function paintGradient(geo: BufferGeometry, [from, to]: [string, string], isCorner: boolean): void {
  const pos = geo.attributes.position;
  const a = new Color(from);
  const b = new Color(to);
  const c = new Color();
  const colors = new Float32Array(pos.count * 3);

  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox!;

  for (let i = 0; i < pos.count; i++) {
    const depth = isCorner ? Math.hypot(pos.getX(i), pos.getZ(i) + CORNER_RADIUS) - CORNER_RADIUS : pos.getZ(i);
    const up = (pos.getY(i) - min.y) / (max.y - min.y || 1);
    const back = Math.max(0, Math.min(1, depth / MODULE));

    c.lerpColors(a, b, up * (1 - GRADIENT_DEPTH) + back * GRADIENT_DEPTH).toArray(colors, i * 3);
  }
  geo.setAttribute('color', new BufferAttribute(colors, 3));
}

/**
 * Monta as arquibancadas e as placas (filhas do grupo da pista). `ground` dá a altura do chão e
 * `base` é a altura do grupo em que ela vale 0. Cada fileira vira uma malha por material, para
 * desenhar pouco; a base de cada módulo é esticada para baixo até o ponto mais fundo do chão.
 */
export function buildStands(
  sources: Record<string, Object3D>,
  ground: (x: number, z: number) => number,
  base: number,
): Stands {
  const group = new Group();
  const footprints: Footprint[] = [];

  // já ficam na altura do chão: o relevo não as entorta
  group.userData.noTerrain = true;

  for (const row of ROWS) {
    const parts = new Map<string, { material: Material; geos: BufferGeometry[] }>();
    let [x, z] = row.start;
    let yaw = row.yaw * DEG;

    /** Um módulo já posicionado: `models` = nome, altura da base e giro (rad) dentro do módulo. */
    const spots: { f: Footprint; lo: number; hi: number; turn: number; models: [string, number, number][]; building: boolean }[] = [];
    const S = STAND_SCALE;

    const spot = (models: [string, number, number][], turn: number, building: boolean): void => {
      const outer = CORNER_RADIUS + MODULE;
      const f: Footprint = turn
        ? { x, z, yaw, minX: -outer * S, maxX: 0, minZ: -CORNER_RADIUS * S, maxZ: MODULE * S }
        : { x, z, yaw, minX: -MODULE * S, maxX: 0, minZ: 0, maxZ: MODULE * S };
      const [lo, hi] = groundRange(f, ground);

      footprints.push(f);
      spots.push({ f, lo, hi, turn, models, building });
    };

    for (const p of row.pieces) {
      if ('corner' in p) {
        const r = CORNER_RADIUS * S;
        const [cx, cz] = toWorld(x, z, yaw, 0, -r);

        spot([[p.corner, 0, 0]], p.turn * DEG, false);
        yaw -= p.turn * DEG;
        [x, z] = toWorld(cx, cz, yaw, 0, r);
        continue;
      }
      for (let i = 0; i < ('count' in p ? p.count : 1); i++) {
        if ('building' in p) spot(p.building.map(([name, y, deg]) => [name, y, deg * DEG]), 0, true);
        else spot([[p.model, 0, 0]], 0, false);
        [x, z] = toWorld(x, z, yaw, -MODULE * S, 0);
      }
    }

    const lowest = Math.min(...spots.map((s) => s.hi));

    for (const { f, lo, hi, turn, models, building } of spots) {
      const level = row.flat ? lowest : Math.ceil((hi - 0.05) / LEVEL_STEP) * LEVEL_STEP;
      const drop = Math.max(0, level - lo + SINK) / S;
      const place = new Matrix4().makeRotationY(f.yaw).scale(new Vector3(S, S, S)).setPosition(f.x, base + level, f.z);

      for (const [name, y, spin] of models) {
        const source = sources[name];

        if (!source) {
          console.warn(`Modelo de arquibancada ausente: ${name}`);
          continue;
        }

        // gira em volta do meio do módulo
        const m = place
          .clone()
          .multiply(new Matrix4().makeTranslation(-MODULE / 2, y, MODULE / 2))
          .multiply(new Matrix4().makeRotationY(spin))
          .multiply(new Matrix4().makeTranslation(MODULE / 2, 0, -MODULE / 2));

        source.updateMatrixWorld(true);
        source.traverse((o) => {
          const mesh = o as Mesh;

          if (!mesh.isMesh) return;
          const src = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
          const flat = src.index ? src.toNonIndexed() : src;
          const geo = new BufferGeometry();

          // os materiais são cores sólidas: bastam posição e normal
          for (const attr of ['position', 'normal']) {
            const a = flat.attributes[attr];
            const data = new Float32Array(a.count * 3);

            for (let i = 0; i < a.count; i++) data.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
            geo.setAttribute(attr, new BufferAttribute(data, 3));
          }
          if (turn) bendCorner(geo, turn);
          const material = mesh.material as Material;
          const gradient = building ? undefined : GRADIENTS[material.name];

          if (gradient) paintGradient(geo, gradient, turn !== 0);
          const pos = geo.attributes.position;

          if (y === 0) for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 0.01) pos.setY(i, -drop);
          geo.applyMatrix4(m);

          // o prédio tem as próprias cores, mesmo onde o nome do material é o mesmo
          const key = `${building ? name : ''}:${material.name}`;

          if (!parts.has(key)) {
            let used = material;

            if (gradient) {
              // a cor vem dos vértices
              const painted = (material as MeshStandardMaterial).clone();

              painted.color.set(0xffffff);
              painted.vertexColors = true;
              used = painted;
            }
            parts.set(key, { material: used, geos: [] });
          }
          parts.get(key)!.geos.push(geo);
        });
      }
    }

    for (const { material, geos } of parts.values()) {
      const mesh = new ThreeMesh(mergeGeometries(geos), material);

      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  if (sources.billboard) {
    for (const { at, yaw: deg } of BILLBOARDS) {
      const yaw = deg * DEG;
      const S = BILLBOARD_SCALE;
      const [x, z] = toWorld(at[0], at[1], yaw, -BILLBOARD_X * S, 0);
      const f: Footprint = { x, z, yaw, minX: 2 * BILLBOARD_X * S, maxX: 0, minZ: 0, maxZ: BILLBOARD_DEPTH * S };
      const m = sources.billboard.clone();

      // os pés vão até o ponto mais baixo do chão, para nenhum ficar no ar
      m.position.set(x, base + groundRange(f, ground)[0], z);
      m.rotation.y = yaw;
      m.scale.setScalar(S);
      group.add(m);
      footprints.push(f);
    }
  }

  return {
    group,
    blocksTree: (x, z) =>
      footprints.some((f) => {
        const dx = x - f.x;
        const dz = z - f.z;
        const lx = Math.cos(f.yaw) * dx - Math.sin(f.yaw) * dz;
        const lz = Math.sin(f.yaw) * dx + Math.cos(f.yaw) * dz;

        return lx > f.minX - TREE_MARGIN && lx < f.maxX + TREE_MARGIN && lz > f.minZ - TREE_FRONT && lz < f.maxZ + TREE_MARGIN;
      }),
  };
}

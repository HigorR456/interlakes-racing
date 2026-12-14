import type { Scene3DSource } from '@pixi/3d';
import { Container3D, Model3D, Quaternion, Vector3 } from '@pixi/3d';

import type { WallSpec } from './Physics';
import scenery from './scenery.json';

// Interruptor de teste: false remove as árvores (usado para investigar as sombras).
const SHOW_TREES = true;

const CELL_RAW = 9.99;
const GRID_SCALE = 0.75;

// Altura dos trechos elevados, em unidades do modelo. Tem de ser igual a ELEV em tools/make_assets.py.
const ELEV = 3.0;
// Topo do chão físico (mesmo valor que PhysicsWorld.addStaticGround usa em racing.example.ts).
const GROUND_TOP = -0.115;

/** Comprimento das peças retas originais (reta, rampa, largada), em unidades do modelo. */
const PIECE_LEN = 10;
/** Cada módulo de curva gira 7,5°. Tem de ser igual a CURVE_STEP em tools/make_assets.py. */
const CURVE_STEP_DEG = 7.5;
/** Raios do catálogo de curvas (eixo da pista), em unidades do modelo. */
export type CurveRadius = 8 | 12 | 18 | 26 | 36;

/**
 * Peças de pista. Cada peça começa onde a anterior termina, na mesma direção, então as
 * retas podem ficar em qualquer ângulo (diagonais sem "escadinha") e as curvas têm vários raios.
 *
 *   straight   reta de qualquer comprimento (modelo track-straight, esticado ou repetido)
 *   curve      curva de raio `radius`; `turn` em graus, múltiplo de 7,5. Positivo vira à esquerda.
 *              É montada com módulos track-curve-r{raio}-{l|r} de 7,5° cada.
 *   finish     largada (10 de comprimento)
 *   ramp-up    rampa de subida (10 de comprimento), do chão até o elevado
 *   ramp-down  rampa de descida
 *   high       peça elevada (ELEV acima do chão), com base de concreto
 */
export type TrackPiece =
  | { piece: 'straight'; length: number; high?: boolean }
  | { piece: 'curve'; radius: CurveRadius; turn: number; high?: boolean }
  | { piece: 'finish'; high?: boolean }
  | { piece: 'ramp-up' }
  | { piece: 'ramp-down' };

/**
 * Traçado gerado por tools/design_track.py a partir do esboço (sentido anti-horário).
 * Começa na largada, no trecho elevado da esquerda, descendo.
 * Coordenadas em unidades do modelo; yaw em graus (0 = +Z, 90 = +X).
 */
const TRACK_START = { x: 61.73, z: 126.644, yaw: 15 };
const TRACK_PIECES: TrackPiece[] = [
  // reta elevada da esquerda (largada no ponto vermelho), bico de baixo e rampa de descida
  { piece: 'finish', high: true },
  { piece: 'straight', length: 63.05, high: true },
  { piece: 'curve', radius: 8, turn: 120, high: true },
  { piece: 'straight', length: 6.589, high: true },
  { piece: 'curve', radius: 18, turn: -82.5, high: true },
  { piece: 'ramp-down' },
  // fundo e lado direito, subindo
  { piece: 'straight', length: 5.979 },
  { piece: 'curve', radius: 8, turn: 112.5 },
  { piece: 'straight', length: 89.668 },
  { piece: 'curve', radius: 36, turn: -7.5 },
  { piece: 'straight', length: 30.951 },
  { piece: 'curve', radius: 8, turn: 97.5 },
  // reta de cima da direita e perna direita do V (diagonal)
  { piece: 'straight', length: 28.912 },
  { piece: 'curve', radius: 8, turn: 67.5 },
  { piece: 'straight', length: 79.979 },
  // fundo do V e perna esquerda
  { piece: 'curve', radius: 8, turn: -120 },
  { piece: 'straight', length: 50.655 },
  { piece: 'curve', radius: 8, turn: -15 },
  { piece: 'straight', length: 12.465 },
  { piece: 'curve', radius: 8, turn: -45 },
  // morrinho e lóbulo de cima
  { piece: 'straight', length: 10.166 },
  { piece: 'curve', radius: 8, turn: -90 },
  { piece: 'straight', length: 34.554 },
  { piece: 'curve', radius: 8, turn: 82.5 },
  { piece: 'straight', length: 38.914 },
  { piece: 'curve', radius: 12, turn: 120 },
  { piece: 'straight', length: 9.975 },
  { piece: 'curve', radius: 36, turn: 15 },
  { piece: 'straight', length: 38.902 },
  // curva grande de cima à esquerda e rampa de subida
  { piece: 'curve', radius: 36, turn: 105 },
  { piece: 'ramp-up' },
  { piece: 'straight', length: 54.622, high: true },
];

interface NpcTruck {
  key: string;
  /** Célula da grade (de 10 unidades) com a barraca onde o caminhão fica. */
  cell: [number, number];
  /** Giro da barraca, em quartos de volta. */
  tentQuarters: number;
  y: number;
  rotDeg: number;
}

// Caminhões estacionados nas barracas do meio da pista.
const NPC_TRUCKS: NpcTruck[] = [
  { key: 'vehicle-truck-green', cell: [10, 14], tentQuarters: 2, y: -0.01, rotDeg: 98.0 },
  { key: 'vehicle-truck-purple', cell: [12, 16], tentQuarters: 3, y: -0.14, rotDeg: 0.0 },
  { key: 'vehicle-truck-red', cell: [9, 17], tentQuarters: 3, y: -0.15, rotDeg: 155.9 },
];

/** Uma peça já posicionada: entrada (x, z) em unidades do modelo e direção yaw (rad). */
interface PlacedPiece {
  kind: 'straight' | 'finish' | 'ramp-up' | 'ramp-down' | 'curve';
  x: number;
  z: number;
  yaw: number;
  length: number;
  high: boolean;
  radius: number;
  /** +1 vira à esquerda, -1 à direita (só curvas). */
  sign: number;
  /** Ângulo da curva, em radianos (só curvas). */
  angle: number;
}

const DEG = Math.PI / 180;

/** Direção da pista (para frente) e o vetor lateral (+X local) para um yaw. */
function fwd(yaw: number): [number, number] {
  return [Math.sin(yaw), Math.cos(yaw)];
}

function lat(yaw: number): [number, number] {
  return [Math.cos(yaw), -Math.sin(yaw)];
}

/** Percorre a lista de peças e devolve cada uma posicionada, mais o ponto onde o laço termina. */
function layoutPieces(): { placed: PlacedPiece[]; end: { x: number; z: number; yaw: number } } {
  let x = TRACK_START.x;
  let z = TRACK_START.z;
  let yaw = TRACK_START.yaw * DEG;
  const placed: PlacedPiece[] = [];

  for (const p of TRACK_PIECES) {
    const high = 'high' in p && !!p.high;

    if (p.piece === 'curve') {
      const sign = p.turn > 0 ? 1 : -1;
      const steps = Math.round(Math.abs(p.turn) / CURVE_STEP_DEG);
      const a = CURVE_STEP_DEG * DEG;

      for (let i = 0; i < steps; i++) {
        placed.push({ kind: 'curve', x, z, yaw, length: p.radius * a, high, radius: p.radius, sign, angle: a });
        // centro da curva fica do lado de dentro
        const [lx, lz] = lat(yaw);
        const cx = x + sign * p.radius * lx;
        const cz = z + sign * p.radius * lz;

        yaw += sign * a;
        const [nx, nz] = lat(yaw);

        x = cx - sign * p.radius * nx;
        z = cz - sign * p.radius * nz;
      }
      continue;
    }

    const length = p.piece === 'straight' ? p.length : PIECE_LEN;
    // retas longas viram várias peças de ~10; cada uma é esticada um pouco para fechar o comprimento
    const count = p.piece === 'straight' ? Math.max(1, Math.round(length / PIECE_LEN)) : 1;
    const each = length / count;
    const [fx, fz] = fwd(yaw);

    for (let i = 0; i < count; i++) {
      placed.push({ kind: p.piece, x, z, yaw, length: each, high, radius: 0, sign: 0, angle: 0 });
      x += fx * each;
      z += fz * each;
    }
  }

  return { placed, end: { x, z, yaw } };
}

function modelKey(p: PlacedPiece): string {
  const hi = p.high ? '-high' : '';

  switch (p.kind) {
    case 'curve':
      return `track-curve-r${p.radius}-${p.sign > 0 ? 'l' : 'r'}${hi}`;
    case 'ramp-up':
    case 'ramp-down':
      return 'track-ramp';
    case 'finish':
      return `track-finish${hi}`;
    default:
      return `track-straight${hi}`;
  }
}

/** Pontos do eixo da pista a cada ~`ds` unidades do modelo. */
function sampleCenterline(placed: PlacedPiece[], ds: number): { x: number; z: number; high: boolean }[] {
  const out: { x: number; z: number; high: boolean }[] = [];

  for (const p of placed) {
    const n = Math.max(1, Math.ceil(p.length / ds));
    const high = p.high || p.kind === 'ramp-up' || p.kind === 'ramp-down';

    for (let i = 0; i < n; i++) {
      const t = i / n;

      if (p.kind === 'curve') {
        const [lx, lz] = lat(p.yaw);
        const cx = p.x + p.sign * p.radius * lx;
        const cz = p.z + p.sign * p.radius * lz;
        const [nx, nz] = lat(p.yaw + p.sign * p.angle * t);

        out.push({ x: cx - p.sign * p.radius * nx, z: cz - p.sign * p.radius * nz, high });
      } else {
        const [fx, fz] = fwd(p.yaw);

        out.push({ x: p.x + fx * p.length * t, z: p.z + fz * p.length * t, high });
      }
    }
  }

  return out;
}

const _q = new Quaternion();
const _yAxis = new Vector3(0, 1, 0);

function placeModel(
  source: Scene3DSource,
  parent: Container3D,
  x: number,
  y: number,
  z: number,
  yawRad: number,
): Container3D {
  const root = new Model3D(source);

  root.position.set(x, y, z);
  _q.setFromAxisAngle(_yAxis, yawRad);
  root.quaternion.copyFrom(_q);
  parent.addChild(root);

  return root;
}

export interface BuiltTrack {
  walls: WallSpec[];
  /** Pisos físicos dos trechos elevados e das rampas (não contam como muro para a câmera). */
  decks: WallSpec[];
  /** Onde o carro nasce: logo depois da linha de largada. */
  spawn: [number, number, number];
  /** Direção do carro ao nascer (rad). */
  spawnYaw: number;
  /** Retângulo (em coordenadas do mundo) que cobre a pista e a decoração em volta. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  finishCenter: Vector3;
  finishForward: Vector3;
  finishRight: Vector3;
  /** Pontos do eixo da pista (mundo) por onde o carro tem de passar para a volta valer. */
  checkpoints: { x: number; z: number }[];
  /** Raio (mundo) em volta de cada checkpoint que conta como passagem. */
  checkpointRadius: number;
  /** Eixo da pista (mundo), um ponto a cada ~0,75; `high` = trecho elevado ou rampa. */
  path: { x: number; z: number; high: boolean }[];
  cellSize: number;
}

/** Distância de um ponto a um polígono fechado (0 dentro dele). */
function distToPolygon(x: number, z: number, poly: [number, number][]): number {
  let inside = false;
  let best = Infinity;

  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];

    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;

    const dx = xj - xi;
    const dz = zj - zi;
    const t = Math.max(0, Math.min(1, ((x - xi) * dx + (z - zi) * dz) / (dx * dx + dz * dz || 1)));

    best = Math.min(best, Math.hypot(x - (xi + dx * t), z - (zi + dz * t)));
  }

  return inside ? 0 : best;
}

export function buildTrack(parent: Container3D, sources: Record<string, Scene3DSource>): BuiltTrack {
  const trackGroup = new Container3D();

  trackGroup.scale.set(GRID_SCALE, GRID_SCALE, GRID_SCALE);
  trackGroup.position.set(0, -0.5, 0);
  parent.addChild(trackGroup);

  const { placed, end } = layoutPieces();
  const gap = Math.hypot(end.x - TRACK_START.x, end.z - TRACK_START.z);

  if (gap > 0.05) console.warn(`A pista não fecha: sobra ${gap.toFixed(3)} unidades entre o fim e a largada.`);

  for (const p of placed) {
    const source = sources[modelKey(p)];

    if (!source) {
      console.warn(`Modelo de pista ausente: ${modelKey(p)}`);
      continue;
    }

    if (p.kind === 'curve') {
      placeModel(source, trackGroup, p.x, 0.5, p.z, p.yaw);
    } else {
      // reta, rampa e largada têm o centro na origem do modelo
      const [fx, fz] = fwd(p.yaw);
      const yaw = p.kind === 'ramp-down' ? p.yaw + Math.PI : p.yaw;
      const m = placeModel(source, trackGroup, p.x + (fx * p.length) / 2, 0.5, p.z + (fz * p.length) / 2, yaw);

      if (p.kind === 'straight') m.scale.z = p.length / PIECE_LEN;
    }
  }

  // -- Decoração --

  const samples = sampleCenterline(placed, 1);
  const S = scenery.scale;
  const lakes = Object.values(scenery.lakes).map((poly) => poly.map(([x, z]) => [x * S, z * S] as [number, number]));

  for (const name of Object.keys(scenery.lakes)) {
    const source = sources[`decoration-lake-${name}`];

    if (source) placeModel(source, trackGroup, 0, 0.5, 0, 0);
  }

  const buildings = scenery.buildings.map((b) => ({ x: b.x * S, z: b.y * S, half: b.half * S }));

  for (const b of buildings) {
    const source = sources['decoration-building'];

    if (!source) continue;
    const m = placeModel(source, trackGroup, b.x, 0.5, b.z, 0);
    const k = b.half / 5;

    m.scale.set(k, k, k);
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const s of samples) {
    minX = Math.min(minX, s.x);
    maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z);
    maxZ = Math.max(maxZ, s.z);
  }

  const gMinX = Math.floor(minX / CELL_RAW);
  const gMaxX = Math.floor(maxX / CELL_RAW);
  const gMinZ = Math.floor(minZ / CELL_RAW);
  const gMaxZ = Math.floor(maxZ / CELL_RAW);
  const pad = 4;
  const half = CELL_RAW / 2;

  for (let gz = gMinZ - pad; gz <= gMaxZ + pad; gz++) {
    for (let gx = gMinX - pad; gx <= gMaxX + pad; gx++) {
      const px = (gx + 0.5) * CELL_RAW;
      const pz = (gz + 0.5) * CELL_RAW;

      // célula livre só se o quadrado inteiro fica fora da pista (com folga), dos lagos e dos prédios
      let free = true;

      for (const s of samples) {
        const dx = Math.max(Math.abs(s.x - px) - half, 0);
        const dz = Math.max(Math.abs(s.z - pz) - half, 0);

        if (dx * dx + dz * dz < 5.6 * 5.6) {
          free = false;
          break;
        }
      }

      if (free && lakes.some((poly) => distToPolygon(px, pz, poly) < half * Math.SQRT2)) free = false;
      if (free && buildings.some((b) => Math.abs(b.x - px) < b.half + half && Math.abs(b.z - pz) < b.half + half)) free = false;
      if (!free) continue;

      const distX = gx < gMinX ? gMinX - gx : gx > gMaxX ? gx - gMaxX : 0;
      const distZ = gz < gMinZ ? gMinZ - gz : gz > gMaxZ ? gz - gMaxZ : 0;
      const dist = Math.max(distX, distZ);

      let key = 'decoration-forest';
      let yawQuarters = 0;

      if (dist <= 1) {
        const h = pseudoHash(gx, gz);
        const truck = NPC_TRUCKS.find((t) => t.cell[0] === gx && t.cell[1] === gz);

        if (truck) {
          key = 'decoration-tents';
          yawQuarters = truck.tentQuarters;
        } else if (h % 11 === 0) {
          key = 'decoration-tents';
          yawQuarters = h % 4;
        } else {
          key = 'decoration-empty';
        }
      }

      const source = sources[key];

      if (!source || (!SHOW_TREES && (key === 'decoration-forest' || key === 'decoration-empty'))) continue;

      placeModel(source, trackGroup, px, 0.5, pz, (yawQuarters * Math.PI) / 2);
    }
  }

  // Caminhões estacionados ficam em `parent`, fora do grupo escalado da pista
  for (const npc of NPC_TRUCKS) {
    const source = sources[npc.key];

    if (!source) continue;

    const npcRoot = placeModel(
      source,
      parent,
      (npc.cell[0] + 0.5) * CELL_RAW * GRID_SCALE,
      npc.y,
      (npc.cell[1] + 0.5) * CELL_RAW * GRID_SCALE,
      ((npc.rotDeg + 180) * Math.PI) / 180,
    );

    npcRoot.scale.set(0.5, 0.5, 0.5);
  }

  // -- Colisões --

  const { walls, decks } = buildColliders(placed);

  // -- Largada e checkpoints --

  const finish = placed.find((p) => p.kind === 'finish')!;
  const [ffx, ffz] = fwd(finish.yaw);
  const finishWorld = {
    x: (finish.x + (ffx * finish.length) / 2) * GRID_SCALE,
    z: (finish.z + (ffz * finish.length) / 2) * GRID_SCALE,
  };
  const finishCenter = new Vector3(finishWorld.x, 0, finishWorld.z);
  const finishForward = new Vector3(ffx, 0, ffz);
  const finishRight = new Vector3(finishForward.z, 0, -finishForward.x);

  // um checkpoint a cada ~15 unidades, menos perto da largada
  const checkpoints: { x: number; z: number }[] = [];

  for (let i = 15; i < samples.length - 10; i += 15) {
    checkpoints.push({ x: samples[i].x * GRID_SCALE, z: samples[i].z * GRID_SCALE });
  }

  const spawn: [number, number, number] = [
    finishWorld.x + finishForward.x * 1.25,
    0.5 + (finish.high ? ELEV * GRID_SCALE : 0),
    finishWorld.z + finishForward.z * 1.25,
  ];
  const cell = CELL_RAW * GRID_SCALE;

  return {
    walls,
    decks,
    spawn,
    spawnYaw: finish.yaw,
    bounds: {
      minX: (gMinX - pad) * cell,
      maxX: (gMaxX + pad + 1) * cell,
      minZ: (gMinZ - pad) * cell,
      maxZ: (gMaxZ + pad + 1) * cell,
    },
    finishCenter,
    finishForward,
    finishRight,
    checkpoints,
    checkpointRadius: 4,
    path: samples.map((s) => ({ x: s.x * GRID_SCALE, z: s.z * GRID_SCALE, high: s.high })),
    cellSize: cell,
  };
}

function pseudoHash(gx: number, gz: number): number {
  let h = gx * 374761393 + gz * 668265263;

  h = (h ^ (h >> 13)) * 1274126177;

  return (h ^ (h >> 16)) >>> 0;
}

function yawQuat(yaw: number): [number, number, number, number] {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}

/**
 * Colisões geradas a partir das peças posicionadas:
 *   muros  caixas dos dois lados de cada peça (nas curvas, uma caixa por trecho de arco);
 *          nas peças elevadas vão do chão até acima do muro, cobrindo também a base de concreto
 *   decks  pisos dos trechos elevados e das rampas
 */
function buildColliders(placed: PlacedPiece[]): { walls: WallSpec[]; decks: WallSpec[] } {
  const S = GRID_SCALE;
  const WALL_HALF_THICK = 0.25;
  const WALL_X = 4.75;
  const WALL_HALF_H = 1.5;
  const DECK_HALF_THICK = 0.2;
  const DECK_HALF_W = 5;
  const OVERLAP = 0.06;

  const hThick = WALL_HALF_THICK * S;
  const liftY = ELEV * S;
  const groundY = 0.5 * S - 0.5;

  const walls: WallSpec[] = [];
  const decks: WallSpec[] = [];

  /** Muro com o pé no chão; `high` estica até acima do elevado. */
  const wall = (x: number, z: number, yaw: number, halfLen: number, high: boolean): void => {
    const hH = (WALL_HALF_H + (high ? ELEV / 2 : 0)) * S;

    walls.push({
      halfExtents: [hThick, hH, halfLen * S],
      position: [x * S, groundY + hH, z * S],
      quaternion: yawQuat(yaw),
    });
  };

  const deck = (x: number, z: number, yaw: number, halfW: number, halfLen: number): void => {
    decks.push({
      halfExtents: [halfW * S, DECK_HALF_THICK, halfLen * S],
      position: [x * S, GROUND_TOP + liftY - DECK_HALF_THICK, z * S],
      quaternion: yawQuat(yaw),
    });
  };

  // Inclinação da rampa (sobe ELEV ao longo de uma peça)
  const slope = Math.atan2(ELEV, PIECE_LEN);
  const slopeCos = Math.cos(slope);
  const slopeSin = Math.sin(slope);

  for (const p of placed) {
    if (p.kind === 'curve') {
      const [lx, lz] = lat(p.yaw);
      const cx = p.x + p.sign * p.radius * lx;
      const cz = p.z + p.sign * p.radius * lz;
      const outer = (p.radius + WALL_X) * p.angle;
      const n = Math.max(1, Math.ceil(outer / 1.5));
      const da = p.angle / n;

      for (let i = 0; i < n; i++) {
        const hm = p.yaw + p.sign * da * (i + 0.5);
        const [mx, mz] = lat(hm);
        const c = Math.cos(da / 2);

        for (const side of [-1, 1]) {
          // distância do centro da curva até o muro (com sinal, no eixo lateral)
          const r = side * WALL_X - p.sign * p.radius;
          const halfLen = Math.abs(r) * Math.sin(da / 2) + OVERLAP;

          wall(cx + r * mx * c, cz + r * mz * c, hm, halfLen, p.high);
        }

        if (p.high) {
          const r = -p.sign * p.radius;

          deck(cx + r * mx * c, cz + r * mz * c, hm, DECK_HALF_W, (p.radius + DECK_HALF_W) * Math.sin(da / 2) + OVERLAP);
        }
      }
      continue;
    }

    const [fx, fz] = fwd(p.yaw);
    const [lx, lz] = lat(p.yaw);
    const mx = p.x + (fx * p.length) / 2;
    const mz = p.z + (fz * p.length) / 2;

    if (p.kind === 'ramp-up' || p.kind === 'ramp-down') {
      // a rampa de descida é a de subida virada para trás
      const rad = p.kind === 'ramp-down' ? p.yaw + Math.PI : p.yaw;
      const sy = Math.sin(rad / 2);
      const cy = Math.cos(rad / 2);
      const sx = Math.sin(-slope / 2);
      const cx2 = Math.cos(-slope / 2);
      // gira em Y (rad) depois de inclinar em torno de X: a rampa sobe em direção ao yaw `rad`
      const q: [number, number, number, number] = [cy * sx, sy * cx2, -sy * sx, cy * cx2];
      const hSlopeLen = ((p.length / 2) * S) / slopeCos;

      for (const side of [-1, 1]) {
        walls.push({
          halfExtents: [hThick, WALL_HALF_H * S, hSlopeLen],
          position: [(mx + side * WALL_X * lx) * S, groundY + WALL_HALF_H * S + liftY / 2, (mz + side * WALL_X * lz) * S],
          quaternion: q,
        });
      }

      // normal da superfície, girada em Y
      const nx = -slopeSin * Math.sin(rad);
      const ny = slopeCos;
      const nz = -slopeSin * Math.cos(rad);

      decks.push({
        halfExtents: [DECK_HALF_W * S, DECK_HALF_THICK, hSlopeLen],
        position: [mx * S - nx * DECK_HALF_THICK, GROUND_TOP + liftY / 2 - ny * DECK_HALF_THICK, mz * S - nz * DECK_HALF_THICK],
        quaternion: q,
      });
      continue;
    }

    // reta e largada
    for (const side of [-1, 1]) {
      wall(mx + side * WALL_X * lx, mz + side * WALL_X * lz, p.yaw, p.length / 2 + OVERLAP, p.high);
    }

    if (p.high) deck(mx, mz, p.yaw, DECK_HALF_W, p.length / 2 + OVERLAP);
  }

  return { walls, decks };
}

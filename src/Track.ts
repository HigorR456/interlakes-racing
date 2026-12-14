import type { Scene3DSource } from '@pixi/3d';
import { Container3D, Model3D, Quaternion, Vector3 } from '@pixi/3d';

import type { WallSpec } from './Physics';

const ORIENT_DEG: Record<number, number> = { 0: 0, 10: 180, 16: 90, 22: 270 };

// Interruptor de teste: false remove as árvores (usado para investigar as sombras).
const SHOW_TREES = true;

const CELL_RAW = 9.99;
const GRID_SCALE = 0.75;

// Altura dos trechos elevados, em unidades do modelo. Tem de ser igual a ELEV em tools/make_assets.py.
const ELEV = 3.0;
// Topo do chão físico (mesmo valor que PhysicsWorld.addStaticGround usa em racing.example.ts).
const GROUND_TOP = -0.115;

type TrackCell = [number, number, string, number];

/**
 * Peças de pista:
 *   track-straight / track-corner / track-finish   no chão
 *   track-straight-high / -corner-high / -finish-high   elevadas (ELEV acima do chão)
 *   track-ramp   reta em rampa; no giro 0 sobe em direção a +Z
 *
 * Orientações (ORIENT_DEG): 0 = 0°, 10 = 180°, 16 = 90°, 22 = 270°.
 *   reta:  0 e 10 correm no eixo Z; 16 e 22 no eixo X
 *   curva: 0 = oeste+sul, 16 = leste+sul, 10 = leste+norte, 22 = oeste+norte (sul = +Z)
 * O sentido de corrida é anti-horário: sobe pela direita, desce pela esquerda.
 */
const TRACK_CELLS: TrackCell[] = [
  // lado esquerdo (descendo): rampa, trecho elevado com a largada, curva do fundo e rampa de saída
  [1, 3, 'track-ramp', 0],
  [1, 4, 'track-straight-high', 0],
  [1, 5, 'track-straight-high', 0],
  [1, 6, 'track-corner-high', 10],
  [2, 6, 'track-corner-high', 0],
  [2, 7, 'track-finish-high', 0],
  [2, 8, 'track-straight-high', 0],
  [2, 9, 'track-corner-high', 10],
  [3, 9, 'track-corner-high', 0],
  [3, 10, 'track-straight-high', 0],
  [3, 11, 'track-corner-high', 10],
  [4, 11, 'track-corner-high', 22],
  [4, 10, 'track-corner-high', 16],
  [5, 10, 'track-ramp', 22],
  // fundo e lado direito (subindo)
  [6, 10, 'track-corner', 0],
  [6, 11, 'track-corner', 10],
  [7, 11, 'track-corner', 22],
  [7, 10, 'track-straight', 0],
  [7, 9, 'track-straight', 0],
  [7, 8, 'track-straight', 0],
  [7, 7, 'track-corner', 16],
  [8, 7, 'track-corner', 22],
  [8, 6, 'track-straight', 0],
  [8, 5, 'track-corner', 16],
  [9, 5, 'track-corner', 22],
  [9, 4, 'track-straight', 0],
  [9, 3, 'track-corner', 0],
  [8, 3, 'track-straight', 22],
  [7, 3, 'track-straight', 22],
  [6, 3, 'track-corner', 16],
  [6, 4, 'track-corner', 22],
  [5, 4, 'track-corner', 16],
  [5, 5, 'track-straight', 0],
  [5, 6, 'track-corner', 22],
  // "dedo" do meio
  [4, 6, 'track-straight', 22],
  [3, 6, 'track-corner', 10],
  [3, 5, 'track-corner', 0],
  [2, 5, 'track-corner', 10],
  [2, 4, 'track-straight', 0],
  [2, 3, 'track-straight', 0],
  [2, 2, 'track-corner', 16],
  [3, 2, 'track-straight', 22],
  [4, 2, 'track-corner', 0],
  [4, 3, 'track-corner', 10],
  [5, 3, 'track-corner', 22],
  [5, 2, 'track-corner', 16],
  [6, 2, 'track-corner', 22],
  // lóbulo de cima
  [6, 1, 'track-straight', 0],
  [6, 0, 'track-corner', 0],
  [5, 0, 'track-straight', 22],
  [4, 0, 'track-straight', 22],
  [3, 0, 'track-straight', 22],
  [2, 0, 'track-corner', 16],
  [2, 1, 'track-corner', 22],
  [1, 1, 'track-corner', 16],
  [1, 2, 'track-straight', 0],
];

// Lagos (azul), prédios (brancos) e barracas. O resto em volta é preenchido com floresta.
const DECO_CELLS: TrackCell[] = [
  // lago de dentro do lóbulo
  [3, 1, 'decoration-lake', 0],
  [4, 1, 'decoration-lake', 0],
  [5, 1, 'decoration-lake', 0],
  // lago do meio da pista
  [8, 4, 'decoration-lake', 0],
  [7, 4, 'decoration-lake', 0],
  [7, 5, 'decoration-lake', 0],
  [6, 5, 'decoration-lake', 0],
  [6, 6, 'decoration-lake', 0],
  [7, 6, 'decoration-lake', 0],
  // prédios
  [-1, 0, 'decoration-building', 0],
  [0, 0, 'decoration-building', 0],
  // barracas (os caminhões estacionados ficam nelas)
  [5, 8, 'decoration-tents', 10],
  [4, 7, 'decoration-tents', 22],
  [5, 9, 'decoration-tents', 22],
];

interface NpcTruck {
  key: string;
  cell: [number, number];
  y: number;
  rotDeg: number;
}

const NPC_TRUCKS: NpcTruck[] = [
  { key: 'vehicle-truck-green', cell: [5, 8], y: -0.01, rotDeg: 98.0 },
  { key: 'vehicle-truck-purple', cell: [4, 7], y: -0.14, rotDeg: 0.0 },
  { key: 'vehicle-truck-red', cell: [5, 9], y: -0.15, rotDeg: 155.9 },
];

interface PieceInfo {
  shape: 'straight' | 'corner' | 'finish' | 'ramp' | 'bump';
  high: boolean;
}

function pieceInfo(key: string): PieceInfo {
  return {
    high: key.endsWith('-high'),
    shape: key.replace(/^track-/, '').replace(/-high$/, '') as PieceInfo['shape'],
  };
}

function pieceWorldPosition(gx: number, gz: number): { x: number; z: number } {
  return {
    x: (gx + 0.5) * CELL_RAW * GRID_SCALE,
    z: (gz + 0.5) * CELL_RAW * GRID_SCALE,
  };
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
  /** Onde o carro nasce: logo depois da linha de largada, olhando para +Z. */
  spawn: [number, number, number];
  /** Retângulo (em coordenadas do mundo) que cobre a pista e a decoração em volta. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  finishCenter: Vector3;
  finishForward: Vector3;
  finishRight: Vector3;
  requiredCellKeys: Set<string>;
  cellSize: number;
}

export function buildTrack(parent: Container3D, sources: Record<string, Scene3DSource>): BuiltTrack {
  const trackGroup = new Container3D();

  trackGroup.scale.set(GRID_SCALE, GRID_SCALE, GRID_SCALE);
  trackGroup.position.set(0, -0.5, 0);
  parent.addChild(trackGroup);

  for (const [gx, gz, key, orient] of TRACK_CELLS) {
    const source = sources[key];

    if (!source) continue;

    const px = (gx + 0.5) * CELL_RAW;
    const pz = (gz + 0.5) * CELL_RAW;
    const yaw = ((ORIENT_DEG[orient] ?? 0) * Math.PI) / 180;

    placeModel(source, trackGroup, px, 0.5, pz, yaw);
  }

  // Decorations
  const occupied = new Set<string>();
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const [gx, gz] of TRACK_CELLS) {
    occupied.add(`${gx},${gz}`);
    if (gx < minX) minX = gx;
    if (gx > maxX) maxX = gx;
    if (gz < minZ) minZ = gz;
    if (gz > maxZ) maxZ = gz;
  }

  for (const [gx, gz, key, orient] of DECO_CELLS) {
    occupied.add(`${gx},${gz}`);
    if (gx < minX) minX = gx;
    if (gx > maxX) maxX = gx;
    if (gz < minZ) minZ = gz;
    if (gz > maxZ) maxZ = gz;

    const source = sources[key];

    if (!source || (!SHOW_TREES && (key === 'decoration-forest' || key === 'decoration-empty'))) continue;

    const px = (gx + 0.5) * CELL_RAW;
    const pz = (gz + 0.5) * CELL_RAW;
    const yaw = ((ORIENT_DEG[orient] ?? 0) * Math.PI) / 180;

    placeModel(source, trackGroup, px, 0.5, pz, yaw);
  }

  const pad = 4;

  for (let gz = minZ - pad; gz <= maxZ + pad; gz++) {
    for (let gx = minX - pad; gx <= maxX + pad; gx++) {
      if (occupied.has(`${gx},${gz}`)) continue;

      const distX = gx < minX ? minX - gx : gx > maxX ? gx - maxX : 0;
      const distZ = gz < minZ ? minZ - gz : gz > maxZ ? gz - maxZ : 0;
      const dist = Math.max(distX, distZ);

      const px = (gx + 0.5) * CELL_RAW;
      const pz = (gz + 0.5) * CELL_RAW;

      let key = 'decoration-forest';
      let yawQuarters = 0;

      if (dist <= 1) {
        const h = pseudoHash(gx, gz);

        if (h % 7 === 0) {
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

  // Parked trucks go in `parent`, outside the scaled track group
  for (const npc of NPC_TRUCKS) {
    const source = sources[npc.key];

    if (!source) continue;

    const at = pieceWorldPosition(npc.cell[0], npc.cell[1]);
    const npcRoot = placeModel(source, parent, at.x, npc.y, at.z, ((npc.rotDeg + 180) * Math.PI) / 180);

    npcRoot.scale.set(0.5, 0.5, 0.5);
  }

  // Walls
  const { walls, decks } = buildColliders();

  // Finish line frame for lap detection (matches `track-finish` cell at gx=0, gz=0)
  const finishCell = TRACK_CELLS.find(([, , key]) => key.startsWith('track-finish'))!;
  const finishOrient = finishCell[3];
  const finishYaw = ((ORIENT_DEG[finishOrient] ?? 0) * Math.PI) / 180;
  const finishWorld = pieceWorldPosition(finishCell[0], finishCell[1]);
  const finishCenter = new Vector3(finishWorld.x, 0, finishWorld.z);
  const finishForward = new Vector3(Math.sin(finishYaw), 0, Math.cos(finishYaw));
  const finishRight = new Vector3(finishForward.z, 0, -finishForward.x);

  const requiredCellKeys = new Set<string>();

  for (const [gx, gz, key] of TRACK_CELLS) {
    if (!key.startsWith('track-finish')) requiredCellKeys.add(`${gx},${gz}`);
  }

  const cell = CELL_RAW * GRID_SCALE;
  const finishHigh = pieceInfo(finishCell[2]).high;
  const spawn: [number, number, number] = [
    finishWorld.x + finishForward.x * 1.25,
    0.5 + (finishHigh ? ELEV * GRID_SCALE : 0),
    finishWorld.z + finishForward.z * 1.25,
  ];

  return {
    walls,
    decks,
    spawn,
    bounds: {
      minX: (minX - pad) * cell,
      maxX: (maxX + pad + 1) * cell,
      minZ: (minZ - pad) * cell,
      maxZ: (maxZ + pad + 1) * cell,
    },
    finishCenter,
    finishForward,
    finishRight,
    requiredCellKeys,
    cellSize: CELL_RAW * GRID_SCALE,
  };
}

function pseudoHash(gx: number, gz: number): number {
  let h = gx * 374761393 + gz * 668265263;

  h = (h ^ (h >> 13)) * 1274126177;

  return (h ^ (h >> 16)) >>> 0;
}

function buildColliders(): { walls: WallSpec[]; decks: WallSpec[] } {
  const S = GRID_SCALE;
  const CELL_HALF = CELL_RAW / 2;
  const WALL_HALF_THICK = 0.25;
  const WALL_X = 4.75;
  const WALL_HALF_H = 1.5;
  const DECK_HALF_THICK = 0.2;

  const wallY = (0.5 + WALL_HALF_H) * S - 0.5;
  const hThick = WALL_HALF_THICK * S;
  const hHeight = WALL_HALF_H * S;
  const hLen = CELL_HALF * S;
  const liftY = ELEV * S;

  // Inclinação da rampa (sobe ELEV ao longo de uma célula)
  const slope = Math.atan2(ELEV, CELL_RAW);
  const slopeCos = Math.cos(slope);
  const slopeSin = Math.sin(slope);

  const ARC_SPAN = -Math.PI / 2;
  const ARC_CENTER_X = -CELL_HALF;
  const ARC_CENTER_Z = CELL_HALF;
  const OUTER_R = 2 * CELL_HALF - WALL_HALF_THICK;
  const OUTER_SEG = 8;
  const OUTER_SEG_HALF_LEN = ((OUTER_R * (Math.PI / 2)) / OUTER_SEG / 2) * S;
  const INNER_R = WALL_HALF_THICK;
  const INNER_SEG = 3;
  const INNER_SEG_HALF_LEN = ((INNER_R * (Math.PI / 2)) / INNER_SEG / 2) * S;

  const walls: WallSpec[] = [];
  const decks: WallSpec[] = [];

  for (const [gx, gz, key, orient] of TRACK_CELLS) {
    const { shape, high } = pieceInfo(key);

    if (shape === 'bump') continue;

    const cx = (gx + 0.5) * CELL_RAW * S;
    const cz = (gz + 0.5) * CELL_RAW * S;
    const deg = ORIENT_DEG[orient] ?? 0;
    const rad = (deg * Math.PI) / 180;
    const cr = Math.cos(rad);
    const sr = Math.sin(rad);
    const lift = high ? liftY : 0;

    if (high) {
      decks.push({
        halfExtents: [hLen, DECK_HALF_THICK, hLen],
        position: [cx, GROUND_TOP + liftY - DECK_HALF_THICK, cz],
        quaternion: [0, 0, 0, 1],
      });
    }

    if (shape === 'ramp') {
      // gira em Y (rad) depois de inclinar em torno de X: quando rad = 0 a rampa sobe em direção a +Z
      const sy = Math.sin(rad / 2);
      const cy = Math.cos(rad / 2);
      const sx = Math.sin(-slope / 2);
      const cx2 = Math.cos(-slope / 2);
      const q: [number, number, number, number] = [cy * sx, sy * cx2, -sy * sx, cy * cx2];
      const hSlopeLen = hLen / slopeCos;

      for (const side of [-1, 1]) {
        const lx = side * WALL_X;

        walls.push({
          halfExtents: [hThick, hHeight, hSlopeLen],
          position: [cx + lx * cr * S, wallY + (liftY / 2), cz + -lx * sr * S],
          quaternion: q,
        });
      }

      // normal da superfície, girada em Y
      const nx = -slopeSin * sr;
      const ny = slopeCos;
      const nz = -slopeSin * cr;

      decks.push({
        halfExtents: [hLen, DECK_HALF_THICK, hSlopeLen],
        position: [
          cx - nx * DECK_HALF_THICK,
          GROUND_TOP + liftY / 2 - ny * DECK_HALF_THICK,
          cz - nz * DECK_HALF_THICK,
        ],
        quaternion: q,
      });
    } else if (shape === 'straight' || shape === 'finish') {
      for (const side of [-1, 1]) {
        const lx = side * WALL_X;
        const wx = cx + lx * cr * S;
        const wz = cz + -lx * sr * S;

        walls.push({
          halfExtents: [hThick, hHeight, hLen],
          position: [wx, wallY + lift, wz],
          quaternion: [0, Math.sin(rad / 2), 0, Math.cos(rad / 2)],
        });
      }
    } else if (shape === 'corner') {
      const wcx = cx + (ARC_CENTER_X * cr + ARC_CENTER_Z * sr) * S;
      const wcz = cz + (-ARC_CENTER_X * sr + ARC_CENTER_Z * cr) * S;
      const arcStart = -rad;

      addArcWalls(walls, wcx, wcz, arcStart, OUTER_R, OUTER_SEG, OUTER_SEG_HALF_LEN, hThick, hHeight, ARC_SPAN, S, lift);
      addArcWalls(walls, wcx, wcz, arcStart, INNER_R, INNER_SEG, INNER_SEG_HALF_LEN, hThick, hHeight, ARC_SPAN, S, lift);
    }
  }

  return { walls, decks };
}

function addArcWalls(
  walls: WallSpec[],
  wcx: number,
  wcz: number,
  arcStart: number,
  radius: number,
  numSeg: number,
  segHalfLen: number,
  hThick: number,
  hHeight: number,
  arcSpan: number,
  scale: number,
  lift = 0,
): void {
  for (let i = 0; i < numSeg; i++) {
    const aMid = arcStart + ((i + 0.5) / numSeg) * arcSpan;
    const wx = wcx + radius * Math.cos(aMid) * scale;
    const wz = wcz + radius * Math.sin(aMid) * scale;
    const wallY = (0.5 + 1.5) * scale - 0.5 + lift;
    const halfAng = -aMid / 2;

    walls.push({
      halfExtents: [hThick, hHeight, segHalfLen],
      position: [wx, wallY, wz],
      quaternion: [0, Math.sin(halfAng), 0, Math.cos(halfAng)],
    });
  }
}

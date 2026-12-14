import type { Scene3DSource } from '@pixi/3d';
import { Container3D, Model3D, Quaternion, Vector3 } from '@pixi/3d';

import type { WallSpec } from './Physics';

const ORIENT_DEG: Record<number, number> = { 0: 0, 10: 180, 16: 90, 22: 270 };

// Interruptor de teste: false remove as árvores (usado para investigar as sombras).
const SHOW_TREES = true;

const CELL_RAW = 9.99;
const GRID_SCALE = 0.75;

type TrackCell = [number, number, string, number];

const TRACK_CELLS: TrackCell[] = [
  [-6, -3, 'track-corner', 10],
  [-6, -4, 'track-straight', 0],
  [-6, -5, 'track-straight', 0],
  [-6, -6, 'track-straight', 0],
  [-6, -7, 'track-straight', 0],
  [-6, -8, 'track-corner', 16],
  [-5, -8, 'track-corner', 22],
  [-5, -9, 'track-corner', 16],
  [-4, -9, 'track-straight', 22],
  [-3, -9, 'track-straight', 22],
  [-2, -9, 'track-straight', 22],
  [-1, -9, 'track-corner', 0],
  [-1, -8, 'track-straight', 0],
  [-1, -7, 'track-corner', 22],
  [-2, -7, 'track-corner', 16],
  [-2, -6, 'track-corner', 22],
  [-3, -6, 'track-corner', 10],
  [-3, -7, 'track-corner', 0],
  [-4, -7, 'track-straight', 22],
  [-5, -7, 'track-corner', 16],
  [-5, -6, 'track-straight', 0],
  [-5, -5, 'track-straight', 0],
  [-5, -4, 'track-corner', 10],
  [-4, -4, 'track-corner', 0],
  [-4, -3, 'track-corner', 10],
  [-3, -3, 'track-straight', 22],
  [-2, -3, 'track-corner', 22],
  [-2, -4, 'track-straight', 0],
  [-2, -5, 'track-corner', 16],
  [-1, -5, 'track-corner', 22],
  [-1, -6, 'track-corner', 16],
  [0, -6, 'track-straight', 22],
  [1, -6, 'track-straight', 22],
  [2, -6, 'track-corner', 0],
  [2, -5, 'track-straight', 0],
  [2, -4, 'track-corner', 22],
  [1, -4, 'track-corner', 16],
  [1, -3, 'track-straight', 0],
  [1, -2, 'track-corner', 22],
  [0, -2, 'track-corner', 16],
  [0, -1, 'track-straight', 0],
  [0, 0, 'track-finish', 0],
  [0, 1, 'track-straight', 0],
  [0, 2, 'track-corner', 22],
  [-1, 2, 'track-corner', 10],
  [-1, 1, 'track-corner', 0],
  [-2, 1, 'track-straight', 22],
  [-3, 1, 'track-corner', 16],
  [-3, 2, 'track-corner', 22],
  [-4, 2, 'track-corner', 10],
  [-4, 1, 'track-straight', 0],
  [-4, 0, 'track-corner', 0],
  [-5, 0, 'track-corner', 10],
  [-5, -1, 'track-straight', 0],
  [-5, -2, 'track-straight', 0],
  [-5, -3, 'track-corner', 0],
];

const DECO_CELLS: TrackCell[] = [
  [-2, -1, 'decoration-tents', 10],
  [-3, -2, 'decoration-tents', 22],
  [-2, 0, 'decoration-tents', 22],
];

interface NpcTruck {
  key: string;
  x: number;
  y: number;
  z: number;
  rotDeg: number;
}

const NPC_TRUCKS: NpcTruck[] = [
  { key: 'vehicle-truck-green', x: -11.24, y: -0.01, z: -3.75, rotDeg: 98.0 },
  { key: 'vehicle-truck-purple', x: -18.73, y: -0.14, z: -11.24, rotDeg: 0.0 },
  { key: 'vehicle-truck-red', x: -11.24, y: -0.15, z: 3.75, rotDeg: 155.9 },
];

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

    const npcRoot = placeModel(source, parent, npc.x, npc.y, npc.z, ((npc.rotDeg + 180) * Math.PI) / 180);

    npcRoot.scale.set(0.5, 0.5, 0.5);
  }

  // Walls
  const walls = buildWallColliders();

  // Finish line frame for lap detection (matches `track-finish` cell at gx=0, gz=0)
  const finishCell = TRACK_CELLS.find(([, , key]) => key === 'track-finish')!;
  const finishOrient = finishCell[3];
  const finishYaw = ((ORIENT_DEG[finishOrient] ?? 0) * Math.PI) / 180;
  const finishWorld = pieceWorldPosition(finishCell[0], finishCell[1]);
  const finishCenter = new Vector3(finishWorld.x, 0, finishWorld.z);
  const finishForward = new Vector3(Math.sin(finishYaw), 0, Math.cos(finishYaw));
  const finishRight = new Vector3(finishForward.z, 0, -finishForward.x);

  const requiredCellKeys = new Set<string>();

  for (const [gx, gz, key] of TRACK_CELLS) {
    if (key !== 'track-finish') requiredCellKeys.add(`${gx},${gz}`);
  }

  return {
    walls,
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

function buildWallColliders(): WallSpec[] {
  const S = GRID_SCALE;
  const CELL_HALF = CELL_RAW / 2;
  const WALL_HALF_THICK = 0.25;
  const WALL_X = 4.75;
  const WALL_HALF_H = 1.5;

  const wallY = (0.5 + WALL_HALF_H) * S - 0.5;
  const hThick = WALL_HALF_THICK * S;
  const hHeight = WALL_HALF_H * S;
  const hLen = CELL_HALF * S;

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

  for (const [gx, gz, key, orient] of TRACK_CELLS) {
    if (key === 'track-bump') continue;

    const cx = (gx + 0.5) * CELL_RAW * S;
    const cz = (gz + 0.5) * CELL_RAW * S;
    const deg = ORIENT_DEG[orient] ?? 0;
    const rad = (deg * Math.PI) / 180;
    const cr = Math.cos(rad);
    const sr = Math.sin(rad);

    if (key === 'track-straight' || key === 'track-finish') {
      for (const side of [-1, 1]) {
        const lx = side * WALL_X;
        const wx = cx + lx * cr * S;
        const wz = cz + -lx * sr * S;

        walls.push({
          halfExtents: [hThick, hHeight, hLen],
          position: [wx, wallY, wz],
          quaternion: [0, Math.sin(rad / 2), 0, Math.cos(rad / 2)],
        });
      }
    } else if (key === 'track-corner') {
      const wcx = cx + (ARC_CENTER_X * cr + ARC_CENTER_Z * sr) * S;
      const wcz = cz + (-ARC_CENTER_X * sr + ARC_CENTER_Z * cr) * S;
      const arcStart = -rad;

      addArcWalls(walls, wcx, wcz, arcStart, OUTER_R, OUTER_SEG, OUTER_SEG_HALF_LEN, hThick, hHeight, ARC_SPAN, S);
      addArcWalls(walls, wcx, wcz, arcStart, INNER_R, INNER_SEG, INNER_SEG_HALF_LEN, hThick, hHeight, ARC_SPAN, S);
    }
  }

  return walls;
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
): void {
  for (let i = 0; i < numSeg; i++) {
    const aMid = arcStart + ((i + 0.5) / numSeg) * arcSpan;
    const wx = wcx + radius * Math.cos(aMid) * scale;
    const wz = wcz + radius * Math.sin(aMid) * scale;
    const wallY = (0.5 + 1.5) * scale - 0.5;
    const halfAng = -aMid / 2;

    walls.push({
      halfExtents: [hThick, hHeight, segHalfLen],
      position: [wx, wallY, wz],
      quaternion: [0, Math.sin(halfAng), 0, Math.cos(halfAng)],
    });
  }
}

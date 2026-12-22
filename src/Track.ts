import type { BufferGeometry, Mesh, Object3D } from 'three';
import { Group, Quaternion, Vector3 } from 'three';

import barriers from './barriers.json';
import type { WallSpec } from './Physics';
import scenery from './scenery.json';
import { applyTerrain, LAKE_LEVELS, terrainHeight } from './Terrain';
import trackData from './track.json';

// Interruptor de teste: false remove as árvores (usado para investigar as sombras).
const SHOW_TREES = true;

const CELL_RAW = 9.99;
/** Quanto o chão elevado (decoration-plateau) fica abaixo da altura dele, em unidades do modelo. */
const PLATEAU_SINK = 0.03;
const GRID_SCALE = 0.75;

// Altura dos trechos elevados, em unidades do modelo. Tem de ser igual a ELEV em tools/make_assets.py.
const ELEV = 3.0;
// Topo do chão físico (mesmo valor que o piso de floorMesh em racing.example.ts).
const GROUND_TOP = -0.115;

/** Comprimento das peças retas originais (reta, largada), em unidades do modelo. */
const PIECE_LEN = 10;
/** Cada módulo de curva gira 7,5°. Tem de ser igual a CURVE_STEP em tools/make_assets.py. */
const CURVE_STEP_DEG = 7.5;

/** Em quantos módulos (de ~7,5°) uma curva de `turn` graus é dividida. Igual a modules() em tools/design_track.py. */
function curveModules(turn: number): number {
  return Math.max(1, Math.round(Math.abs(turn) / CURVE_STEP_DEG));
}
/** Raios do catálogo de curvas (eixo da pista), em unidades do modelo. */
export type CurveRadius = 8 | 12 | 18 | 26 | 36;
type Slope = 'up' | 'down';

/**
 * Peças de pista. Cada peça começa onde a anterior termina, na mesma direção, então as
 * retas podem ficar em qualquer ângulo (diagonais sem "escadinha") e as curvas têm vários raios.
 *
 *   straight   reta de qualquer comprimento (modelo track-straight, esticado ou repetido)
 *   curve      curva de raio `radius`; `turn` em graus. Positivo vira à esquerda. É montada
 *              com módulos track-curve-r{raio}-{l|r} de 7,5° cada; se `turn` não é múltiplo de
 *              7,5, todos abrem ou fecham um pouquinho (bendModule).
 *   finish     largada (10 de comprimento)
 *   high       peça elevada (ELEV acima do chão), com base de concreto
 *   slope      peça de rampa ('up' sobe do chão ao elevado, 'down' desce). Peças seguidas com o
 *              mesmo slope formam uma rampa só, de perfil arredondado (começa e termina na
 *              horizontal), desenhada pelo modelo track-ramp-up / track-ramp-down.
 */
export type TrackPiece =
  | { piece: 'straight'; length: number; high?: boolean; slope?: Slope }
  | { piece: 'curve'; radius: CurveRadius; turn: number; high?: boolean; slope?: Slope }
  | { piece: 'finish'; high?: boolean };

/**
 * Traçado em src/track.json, gerado por tools/design_track.py a partir do esboço (sentido
 * anti-horário). Começa na largada, no trecho elevado da esquerda, descendo.
 * Coordenadas em unidades do modelo; yaw em graus (0 = +Z, 90 = +X).
 */
const TRACK_START: { x: number; z: number; yaw: number } = trackData.start;
const TRACK_PIECES = trackData.pieces as TrackPiece[];

/**
 * Áreas de escape, em src/barriers.json (gerado por tools/design_barriers.py):
 *   open        lados da pista sem muro. side 1 = esquerda de quem dirige (+X local), -1 = direita;
 *               from/to = distância (unidades do modelo) desde a entrada da largada, ao longo do eixo.
 *               Uma peça fica sem muro naquele lado se o meio dela cai no intervalo.
 *   walls       barreiras, linhas de pontos (x, z, h) em unidades do modelo (modelo track-barriers);
 *               h = altura da grama ao lado (sobe junto com a rampa)
 *   clearCells  células da grade de decoração dentro das áreas de escape: ficam sem árvores
 *   terrain     grama elevada das áreas de escape ao lado das rampas: grade de alturas
 *               (modelo decoration-escape-terrain; aqui vira piso físico)
 *   plateau     chão elevado fora da pista (além dos muros), que acompanha a rampa: mesma grade, só
 *               visual (modelo decoration-plateau); árvores, barracas e prédios sobem com ele
 */
const OPEN_SIDES = barriers.open as { side: number; from: number; to: number }[];
const KERBS = (barriers.kerbs ?? []) as { side: number; from: number; to: number; width: number }[];

/** Largura da zebra (unidades do modelo) do lado `side` no ponto `s` da pista; 0 sem zebra. */
function kerbWidth(side: number, s: number): number {
  let w = 0;

  for (const k of KERBS) if (k.side === side && k.from <= s && s <= k.to) w = Math.max(w, k.width);

  return w;
}
const ESCAPE_WALLS = barriers.walls as [number, number, number][][];
const ESCAPE_TERRAIN = barriers.terrain as { x0: number; z0: number; step: number; rows: [number, number, number[]][] };
const PLATEAU = barriers.plateau as { x0: number; z0: number; step: number; rows: [number, number, number[]][] };
const PLATEAU_H = new Map<number, number>();

for (const [iz, ix0, hs] of PLATEAU.rows) hs.forEach((h, j) => PLATEAU_H.set(iz * 100000 + ix0 + j, h));

/** Altura do chão elevado (unidades do modelo) no ponto; 0 fora dele. */
function plateauHeight(x: number, z: number): number {
  const fx = (x - PLATEAU.x0) / PLATEAU.step;
  const fz = (z - PLATEAU.z0) / PLATEAU.step;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;
  const at = (i: number, k: number) => PLATEAU_H.get(k * 100000 + i) ?? 0;

  return (at(ix, iz) * (1 - u) + at(ix + 1, iz) * u) * (1 - v) + (at(ix, iz + 1) * (1 - u) + at(ix + 1, iz + 1) * u) * v;
}

/** Menor e maior altura do chão elevado num quadrado de meio-lado `half`. */
function plateauRange(x: number, z: number, half: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;

  for (let i = -2; i <= 2; i++) {
    for (let k = -2; k <= 2; k++) {
      const h = plateauHeight(x + (i * half) / 2, z + (k * half) / 2);

      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }

  return [lo, hi];
}

/** Menor altura do chão elevado no quadrado (o modelo fica todo por baixo da grama). */
function plateauMin(x: number, z: number, half: number): number {
  return plateauRange(x, z, half)[0];
}

const CLEAR_CELLS = new Set((barriers.clearCells as [number, number][]).map(([x, z]) => `${x},${z}`));

interface NpcTruck {
  key: string;
  /** Célula da grade (de 10 unidades) onde o caminhão deveria ficar; ele vai para a célula livre mais próxima. */
  near: [number, number];
  /** Giro da barraca, em quartos de volta. */
  tentQuarters: number;
  y: number;
  rotDeg: number;
}

// Caminhões estacionados nas barracas do meio da pista.
const NPC_TRUCKS: NpcTruck[] = [
  { key: 'vehicle-truck-green', near: [8, 13], tentQuarters: 2, y: -0.01, rotDeg: 98.0 },
  { key: 'vehicle-truck-purple', near: [10, 13], tentQuarters: 3, y: -0.14, rotDeg: 0.0 },
  { key: 'vehicle-truck-red', near: [9, 14], tentQuarters: 3, y: -0.15, rotDeg: 155.9 },
];

/** Uma peça já posicionada: entrada (x, z) em unidades do modelo e direção yaw (rad). */
interface PlacedPiece {
  kind: 'straight' | 'finish' | 'curve';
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
  /** Rampa a que a peça pertence (só peças com slope). */
  ramp: RampRun | null;
  /** Distância do começo da rampa até a entrada desta peça. */
  rampS0: number;
  /** Distância da entrada da largada até a entrada desta peça. */
  s0: number;
  /** Lado sem muro (área de escape): esquerdo (+X local) e direito. */
  openL: boolean;
  openR: boolean;
}

interface RampRun {
  slope: Slope;
  /** Nome do modelo da rampa (track-ramp-up, track-ramp-down, ...). */
  key: string;
  length: number;
}

/** Altura da pista (unidades do modelo) na peça `p`, a uma distância `u` da entrada dela. */
function heightAt(p: PlacedPiece, u: number): number {
  if (p.ramp) {
    const k = (1 - Math.cos((Math.PI * (p.rampS0 + u)) / p.ramp.length)) / 2;

    return ELEV * (p.ramp.slope === 'up' ? k : 1 - k);
  }

  return p.high ? ELEV : 0;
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
    const high = p.piece !== 'finish' && p.slope ? false : !!p.high;
    const base = { high, ramp: null, rampS0: 0, s0: 0, openL: false, openR: false };

    if (p.piece === 'curve') {
      const sign = p.turn > 0 ? 1 : -1;
      const steps = curveModules(p.turn);
      const a = (Math.abs(p.turn) / steps) * DEG;

      for (let i = 0; i < steps; i++) {
        placed.push({ ...base, kind: 'curve', x, z, yaw, length: p.radius * a, radius: p.radius, sign, angle: a });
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
      placed.push({ ...base, kind: p.piece, x, z, yaw, length: each, radius: 0, sign: 0, angle: 0 });
      x += fx * each;
      z += fz * each;
    }
  }

  // rampas: peças seguidas com o mesmo slope (o laço pode dar a volta no fim da lista)
  const slopes: (Slope | undefined)[] = [];

  for (const p of TRACK_PIECES) {
    const n = p.piece === 'curve' ? curveModules(p.turn) : p.piece === 'straight' ? Math.max(1, Math.round(p.length / PIECE_LEN)) : 1;
    const slope = p.piece === 'finish' ? undefined : p.slope;

    for (let i = 0; i < n; i++) slopes.push(slope);
  }

  const first = slopes.findIndex((s) => !s);
  const count: Record<string, number> = {};
  let run: RampRun | null = null;

  for (let k = 0; k < placed.length; k++) {
    const i = (first + k) % placed.length;
    const slope = slopes[i];

    if (!slope) {
      run = null;
      continue;
    }

    if (!run || run.slope !== slope) {
      count[slope] = (count[slope] ?? 0) + 1;
      run = { slope, key: `track-ramp-${slope}${count[slope] > 1 ? `-${count[slope]}` : ''}`, length: 0 };
    }

    placed[i].ramp = run;
    placed[i].rampS0 = run.length;
    run.length += placed[i].length;
  }

  // lados sem muro: no chão e nas rampas (a grama ao lado sobe junto); no elevado o carro cairia
  let s = 0;

  for (const p of placed) {
    p.s0 = s;
    s += p.length;
    const mid = p.s0 + p.length / 2;
    const isOpen = (side: number): boolean => OPEN_SIDES.some((r) => r.side === side && r.from <= mid && mid < r.to);

    if (p.high || p.kind === 'finish') continue;
    p.openL = isOpen(1);
    p.openR = isOpen(-1);
  }

  return { placed, end: { x, z, yaw } };
}

function modelKey(p: PlacedPiece): string {
  const hi = p.high ? '-high' : '';
  // peças sem muro de um lado: track-...-open-l, -open-r ou -open-lr
  const open = p.openL || p.openR ? `-open-${p.openL ? 'l' : ''}${p.openR ? 'r' : ''}` : '';

  switch (p.kind) {
    case 'curve':
      return `track-curve-r${p.radius}-${p.sign > 0 ? 'l' : 'r'}${hi}${open}`;
    case 'finish':
      return `track-finish${hi}`;
    default:
      return `track-straight${hi}${open}`;
  }
}

interface CenterSample {
  x: number;
  z: number;
  /** Direção da pista (rad). */
  yaw: number;
  /** Altura da pista, em unidades do modelo. */
  y: number;
  /** Trecho elevado ou rampa. */
  high: boolean;
  ramp: boolean;
  /** Distância desde a largada, em unidades do modelo (só nos pontos de sampleCenterline). */
  s?: number;
}

/** Ponto do eixo da peça `p` a uma fração `t` do comprimento dela. */
function pointOn(p: PlacedPiece, t: number): CenterSample {
  const high = p.high || !!p.ramp;
  const y = heightAt(p, p.length * t);

  if (p.kind === 'curve') {
    const [lx, lz] = lat(p.yaw);
    const cx = p.x + p.sign * p.radius * lx;
    const cz = p.z + p.sign * p.radius * lz;
    const yaw = p.yaw + p.sign * p.angle * t;
    const [nx, nz] = lat(yaw);

    return { x: cx - p.sign * p.radius * nx, z: cz - p.sign * p.radius * nz, yaw, y, high, ramp: !!p.ramp };
  }

  const [fx, fz] = fwd(p.yaw);

  return { x: p.x + fx * p.length * t, z: p.z + fz * p.length * t, yaw: p.yaw, y, high, ramp: !!p.ramp };
}

/** Pontos do eixo da pista a cada ~`ds` unidades do modelo. */
function sampleCenterline(placed: PlacedPiece[], ds: number): CenterSample[] {
  const out: CenterSample[] = [];

  for (const p of placed) {
    const n = Math.max(1, Math.ceil(p.length / ds));

    for (let i = 0; i < n; i++) out.push({ ...pointOn(p, i / n), s: p.s0 + (p.length * i) / n });
  }

  return out;
}

const _q = new Quaternion();
const _wq = new Quaternion();
const _wp = new Quaternion();
const _yAxis = new Vector3(0, 1, 0);
const _xAxis = new Vector3(1, 0, 0);

function placeModel(
  source: Object3D,
  parent: Object3D,
  x: number,
  y: number,
  z: number,
  yawRad: number,
): Object3D {
  const root = source.clone();

  root.position.set(x, y, z);
  _q.setFromAxisAngle(_yAxis, yawRad);
  root.quaternion.copy(_q);
  parent.add(root);

  return root;
}

/**
 * Abre ou fecha um módulo de curva (7,5°) para o ângulo da peça, girando cada vértice em volta do
 * centro da curva: o raio e o perfil não mudam. `cache` reaproveita a geometria entre peças iguais.
 */
function bendModule(root: Object3D, p: PlacedPiece, cache: Map<string, BufferGeometry>): void {
  const k = p.angle / (CURVE_STEP_DEG * DEG);

  if (Math.abs(k - 1) < 1e-6) return;
  const cx = p.sign * p.radius;

  root.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh) return;
    const key = `${mesh.geometry.uuid},${k.toFixed(5)}`;
    let geo = cache.get(key);

    if (!geo) {
      geo = mesh.geometry.clone();
      const pos = geo.attributes.position;
      const nor = geo.attributes.normal;

      for (let i = 0; i < pos.count; i++) {
        const rx = p.sign * (cx - pos.getX(i));
        const rz = pos.getZ(i);
        const r = Math.hypot(rx, rz);
        const phi = Math.atan2(rz, rx);

        pos.setX(i, cx - p.sign * r * Math.cos(phi * k));
        pos.setZ(i, r * Math.sin(phi * k));
        const yaw = p.sign * phi * (k - 1);
        const nx = nor.getX(i);
        const nz = nor.getZ(i);

        nor.setX(i, nx * Math.cos(yaw) + nz * Math.sin(yaw));
        nor.setZ(i, nz * Math.cos(yaw) - nx * Math.sin(yaw));
      }
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      cache.set(key, geo);
    }
    mesh.geometry = geo;
  });
}

export interface DeckMesh {
  positions: number[];
  indices: number[];
}

export interface BuiltTrack {
  walls: WallSpec[];
  /** Piso físico contínuo de cada trecho elevado, rampas incluídas (malha de triângulos, em coordenadas do mundo). */
  decks: DeckMesh[];
  /** Onde o carro nasce: logo depois da linha de largada. */
  spawn: [number, number, number];
  /** Direção do carro ao nascer (rad). */
  spawnYaw: number;
  /** Retângulo (em coordenadas do mundo) que cobre a pista e a decoração em volta. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  finishCenter: Vector3;
  finishForward: Vector3;
  finishRight: Vector3;
  /**
   * Portões ao longo do eixo da pista (mundo) por onde o carro tem de passar para a volta valer:
   * ponto do eixo e direção da pista (fx, fz). O portão atravessa a pista e as áreas de escape.
   */
  checkpoints: { x: number; z: number; fx: number; fz: number }[];
  /** Meia largura (mundo) de cada portão: cobre a pista e as áreas de escape. */
  checkpointRadius: number;
  /** Eixo da pista (mundo), um ponto a cada ~0,75; `y` = altura do piso; `high` = trecho elevado ou rampa. */
  path: { x: number; z: number; y: number; high: boolean; ramp: boolean; kerbL: number; kerbR: number }[];
  /** Meia largura da pista (mundo), da linha do eixo até o começo do muro: além disso é grama. */
  roadHalfWidth: number;
  cellSize: number;
  /**
   * Verdadeiro onde outro piso cobre o chão (mundo): embaixo da pista elevada e das rampas, longe
   * das pontas delas, e embaixo da grama elevada. Ali o piso do chão desce um pouco, para o carro
   * não ficar trocando entre dois pisos quase colados (com o relevo eles não ficam paralelos, e
   * a esfera tropeçava).
   */
  coveredFloor: (x: number, z: number) => boolean;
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

export function buildTrack(parent: Object3D, sources: Record<string, Object3D>): BuiltTrack {
  const trackGroup = new Group();

  trackGroup.scale.set(GRID_SCALE, GRID_SCALE, GRID_SCALE);
  trackGroup.position.set(0, -0.5, 0);
  parent.add(trackGroup);

  const { placed, end } = layoutPieces();
  const gap = Math.hypot(end.x - TRACK_START.x, end.z - TRACK_START.z);

  if (gap > 0.05) console.warn(`A pista não fecha: sobra ${gap.toFixed(3)} unidades entre o fim e a largada.`);

  const bent = new Map<string, BufferGeometry>();

  for (const p of placed) {
    // cada rampa é um modelo só, colocado na entrada da primeira peça dela
    if (p.ramp && p.rampS0 > 0) continue;
    const key = p.ramp ? p.ramp.key : modelKey(p);
    const source = sources[key];

    if (!source) {
      console.warn(`Modelo de pista ausente: ${key}`);
      continue;
    }

    if (p.kind === 'curve' || p.ramp) {
      const m = placeModel(source, trackGroup, p.x, 0.5, p.z, p.yaw);

      if (!p.ramp) bendModule(m, p, bent);
    } else {
      // reta e largada têm o centro na origem do modelo
      const [fx, fz] = fwd(p.yaw);
      const m = placeModel(source, trackGroup, p.x + (fx * p.length) / 2, 0.5, p.z + (fz * p.length) / 2, p.yaw);

      if (p.kind === 'straight') m.scale.z = p.length / PIECE_LEN;
    }
  }

  // -- Decoração --

  const samples = sampleCenterline(placed, 1);
  const S = scenery.scale;
  const lakes = Object.values(scenery.lakes).map((poly) => poly.map(([x, z]) => [x * S, z * S] as [number, number]));

  // barreiras das áreas de escape: um modelo só, em coordenadas absolutas
  if (sources['track-barriers']) placeModel(sources['track-barriers'], trackGroup, 0, 0.5, 0, 0);
  // zebras: também um modelo só (tools/make_assets.py, a partir de src/barriers.json)
  if (sources['track-kerbs']) placeModel(sources['track-kerbs'], trackGroup, 0, 0.5, 0, 0);
  if (sources['decoration-escape-terrain']) placeModel(sources['decoration-escape-terrain'], trackGroup, 0, 0.5, 0, 0);
  // o chão elevado passa por baixo da beira da pista; onde ele chega à altura do asfalto, ficava
  // rente a ele e, com o relevo, aparecia por cima. PLATEAU_SINK o deixa sempre embaixo.
  if (sources['decoration-plateau']) placeModel(sources['decoration-plateau'], trackGroup, 0, 0.5 - PLATEAU_SINK, 0, 0);

  for (const name of Object.keys(scenery.lakes)) {
    const source = sources[`decoration-lake-${name}`];

    // a água fica plana, na altura dela no fundo da baixada (o relevo não entorta o lago)
    if (source) placeModel(source, trackGroup, 0, 0.5 + (LAKE_LEVELS[name] ?? 0), 0, 0).userData.noTerrain = true;
  }

  // `angle` é o giro do prédio no esboço (eixo y para baixo = +Z); o giro em Y do modelo é o oposto
  const buildings = scenery.buildings.map((b) => ({ x: b.x * S, z: b.y * S, half: b.half * S, yaw: -(b.angle ?? 0) * DEG }));

  for (const b of buildings) {
    const source = sources['decoration-building'];

    if (!source) continue;
    const m = placeModel(source, trackGroup, b.x, 0.5 + plateauMin(b.x, b.z, b.half), b.z, b.yaw);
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

  // 1) células livres: o quadrado inteiro fica fora da pista (com folga), dos lagos e dos prédios
  const freeCells: { gx: number; gz: number; dist: number }[] = [];

  for (let gz = gMinZ - pad; gz <= gMaxZ + pad; gz++) {
    for (let gx = gMinX - pad; gx <= gMaxX + pad; gx++) {
      const px = (gx + 0.5) * CELL_RAW;
      const pz = (gz + 0.5) * CELL_RAW;
      let free = true;

      for (const s of samples) {
        const dx = Math.max(Math.abs(s.x - px) - half, 0);
        const dz = Math.max(Math.abs(s.z - pz) - half, 0);

        if (dx * dx + dz * dz < 5.6 * 5.6) {
          free = false;
          break;
        }
      }

      // áreas de escape ficam só com o chão de grama, sem árvores nem barracas
      if (free && CLEAR_CELLS.has(`${gx},${gz}`)) free = false;
      if (free && lakes.some((poly) => distToPolygon(px, pz, poly) < half * Math.SQRT2)) free = false;
      // prédio girado: a célula fica ocupada se o centro dela está a menos de meia diagonal do quadrado do prédio
      if (free && buildings.some((b) => Math.hypot(b.x - px, b.z - pz) < (b.half + half) * Math.SQRT2)) free = false;
      if (!free) continue;

      const distX = gx < gMinX ? gMinX - gx : gx > gMaxX ? gx - gMaxX : 0;
      const distZ = gz < gMinZ ? gMinZ - gz : gz > gMaxZ ? gz - gMaxZ : 0;

      freeCells.push({ gx, gz, dist: Math.max(distX, distZ) });
    }
  }

  // 2) cada caminhão fica na célula livre de dentro da pista mais próxima da desejada, numa barraca
  const truckCells = new Map<string, NpcTruck>();
  const truckAt = new Map<NpcTruck, [number, number]>();

  for (const npc of NPC_TRUCKS) {
    let best: { gx: number; gz: number } | null = null;
    let bestD = Infinity;

    for (const c of freeCells) {
      if (c.dist > 0 || truckCells.has(`${c.gx},${c.gz}`)) continue;
      const d = Math.hypot(c.gx - npc.near[0], c.gz - npc.near[1]);

      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }

    if (!best) continue;
    truckCells.set(`${best.gx},${best.gz}`, npc);
    truckAt.set(npc, [best.gx, best.gz]);
  }

  // 3) decoração: floresta longe da pista; perto dela, grama e algumas barracas
  for (const { gx, gz, dist } of freeCells) {
    const px = (gx + 0.5) * CELL_RAW;
    const pz = (gz + 0.5) * CELL_RAW;
    let key = 'decoration-forest';
    let yawQuarters = 0;

    if (dist <= 1) {
      const h = pseudoHash(gx, gz);
      const [plateauLo, plateauHi] = plateauRange(px, pz, CELL_RAW / 2);
      const truck = truckCells.get(`${gx},${gz}`);

      if (truck) {
        key = 'decoration-tents';
        yawQuarters = truck.tentQuarters;
      } else if (h % 11 === 0 && plateauHi - plateauLo < 0.02) {
        // barraca só em chão elevado plano: na descida ao lado da rampa a grama cobriria o piso dela
        key = 'decoration-tents';
        yawQuarters = h % 4;
      } else {
        key = 'decoration-empty';
      }
    }

    const source = sources[key];

    if (!source || (!SHOW_TREES && (key === 'decoration-forest' || key === 'decoration-empty'))) continue;

    // no chão elevado a célula fica logo abaixo da grama (as árvores atravessam a malha dele)
    const lift = plateauMin(px, pz, CELL_RAW / 2);

    const cellRoot = placeModel(source, trackGroup, px, 0.5 + (lift > 0.01 ? lift - 0.03 : 0), pz, (yawQuarters * Math.PI) / 2);

    // longe do asfalto o relevo pode ser mais grosso (as árvores não precisam ser picadas)
    cellRoot.userData.terrainEdge = 5;
  }

  // tudo o que está no chão (pista, grama, árvores, barracas, barreiras) segue o relevo da baixada
  applyTerrain(trackGroup);

  // Caminhões estacionados ficam em `parent`, fora do grupo escalado da pista
  for (const npc of NPC_TRUCKS) {
    const source = sources[npc.key];
    const cell = truckAt.get(npc);

    if (!source || !cell) continue;

    const cx = (cell[0] + 0.5) * CELL_RAW;
    const cz = (cell[1] + 0.5) * CELL_RAW;
    const lift = plateauMin(cx, cz, CELL_RAW / 2);
    const npcRoot = placeModel(
      source,
      parent,
      cx * GRID_SCALE,
      npc.y + ((lift > 0.01 ? lift - 0.03 : 0) + terrainHeight(cx, cz)) * GRID_SCALE,
      (cell[1] + 0.5) * CELL_RAW * GRID_SCALE,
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

  // um portão a cada ~15 unidades, menos perto da largada
  const checkpoints: { x: number; z: number; fx: number; fz: number }[] = [];

  for (let i = 15; i < samples.length - 10; i += 15) {
    const [fx, fz] = fwd(samples[i].yaw);

    checkpoints.push({ x: samples[i].x * GRID_SCALE, z: samples[i].z * GRID_SCALE, fx, fz });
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
    checkpointRadius: 16,
    path: samples.map((s) => ({
      x: s.x * GRID_SCALE,
      z: s.z * GRID_SCALE,
      y: GROUND_TOP + (s.y + terrainHeight(s.x, s.z)) * GRID_SCALE,
      high: s.high,
      ramp: s.ramp,
      // largura da zebra de cada lado (mundo): ali o carro anda como no asfalto
      kerbL: kerbWidth(1, s.s ?? 0) * GRID_SCALE,
      kerbR: kerbWidth(-1, s.s ?? 0) * GRID_SCALE,
    })),
    // o asfalto termina a 4,5 do eixo (unidades do modelo); ali começa o muro ou a zebra
    roadHalfWidth: 4.5 * GRID_SCALE,
    cellSize: cell,
    coveredFloor: coveredFloor(samples),
  };
}

/** Altura (unidades do modelo) do piso de cima a partir da qual o chão embaixo dele é rebaixado. */
const COVER_MIN = 0.5;

function coveredFloor(samples: CenterSample[]): (x: number, z: number) => boolean {
  const S = GRID_SCALE;
  const B = 4; // balde da grade de busca, em unidades do modelo
  const buckets = new Map<string, number[]>();
  // Só onde o piso de cima está bem acima do chão (COVER_MIN): perto do pé das rampas ele fica rente
  // ao chão, e um chão rebaixado ali deixava uma beirada onde o carro, saindo pelo lado, batia e pulava.
  const inner = samples.map((s) => (s.high || s.ramp) && s.y > COVER_MIN);

  samples.forEach((s, i) => {
    const k = `${Math.floor(s.x / B)},${Math.floor(s.z / B)}`;

    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k)!.push(i);
  });

  const t = ESCAPE_TERRAIN;
  const grass = new Set<string>();

  for (const [iz, ix0, hs] of t.rows) hs.forEach((h, j) => h > COVER_MIN && grass.add(`${ix0 + j},${iz}`));

  return (xw: number, zw: number): boolean => {
    const x = xw / S;
    const z = zw / S;

    if (grass.has(`${Math.round((x - t.x0) / t.step)},${Math.round((z - t.z0) / t.step)}`)) return true;
    // o ponto do eixo mais perto tem de estar no meio de um trecho elevado ou de rampa
    const bx = Math.floor(x / B);
    const bz = Math.floor(z / B);
    let best = Infinity;
    let at = -1;

    for (let i = -2; i <= 2; i++) {
      for (let k = -2; k <= 2; k++) {
        for (const j of buckets.get(`${bx + i},${bz + k}`) ?? []) {
          const d = (samples[j].x - x) ** 2 + (samples[j].z - z) ** 2;

          if (d < best) {
            best = d;
            at = j;
          }
        }
      }
    }

    return at >= 0 && inner[at] && best < 4.4 * 4.4;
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
 *          nas peças elevadas e nas rampas vão do chão até acima do muro. Os lados abertos
 *          (áreas de escape) não têm muro; as barreiras novas viram caixas por trecho reto
 *   decks  piso de cada trecho elevado, da base da rampa de subida até a base da de descida,
 *          numa malha só de triângulos: sem emendas entre os blocos, o carro não pula
 */
function buildColliders(placed: PlacedPiece[]): { walls: WallSpec[]; decks: DeckMesh[] } {
  const S = GRID_SCALE;
  const WALL_HALF_THICK = 0.25;
  const WALL_X = 4.75;
  const WALL_HALF_H = 1.5;
  const DECK_HALF_W = 5;
  const OVERLAP = 0.06;

  const hThick = WALL_HALF_THICK * S;
  const groundY = 0.5 * S - 0.5;

  const walls: WallSpec[] = [];

  /**
   * Muro com o pé no chão; `tall` estica até acima do elevado (ou, se for número, de tanto a mais).
   * Na baixada a caixa inclina junto com o chão (da altura de uma ponta à da outra) e desce o
   * bastante para cobrir a curvinha do chão no meio: uma caixa por trecho, como no chão plano. Com
   * várias caixas curtas, raspar no muro tocava o som de batida a cada caixa.
   */
  const wall = (x: number, z: number, yaw: number, halfLen: number, tall: boolean | number): void => {
    const extra = typeof tall === 'number' ? tall : tall ? ELEV : 0;
    const [fx, fz] = fwd(yaw);
    const at = (c: number): number => terrainHeight(x + fx * c, z + fz * c);
    const hA = at(-halfLen);
    const hB = at(halfLen);
    let sag = 0;

    for (let k = 0; k <= 8; k++) {
      const c = -halfLen + (2 * halfLen * k) / 8;

      sag = Math.max(sag, Math.abs(at(c) - (hA + ((hB - hA) * k) / 8)));
    }

    if (hA === 0 && hB === 0 && sag === 0) {
      const hH = (WALL_HALF_H + extra / 2) * S;

      walls.push({
        halfExtents: [hThick, hH, halfLen * S],
        position: [x * S, groundY + hH, z * S],
        quaternion: yawQuat(yaw),
      });

      return;
    }

    const pitch = Math.atan2(hB - hA, 2 * halfLen);
    const bottom = -(sag + 0.3);
    const top = 2 * WALL_HALF_H + extra + sag;
    const hH = ((top - bottom) / 2) * S;

    // gira em Y (direção) e depois em X local: ângulo negativo levanta a ponta da frente (+Z)
    _wq.setFromAxisAngle(_yAxis, yaw).multiply(_wp.setFromAxisAngle(_xAxis, -pitch));
    walls.push({
      halfExtents: [hThick, hH, (halfLen / Math.cos(pitch)) * S],
      position: [x * S, groundY + ((hA + hB) / 2 + (top + bottom) / 2) * S, z * S],
      quaternion: [_wq.x, _wq.y, _wq.z, _wq.w],
    });
  };

  for (const p of placed) {
    const tall = p.high || !!p.ramp;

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
          if (side > 0 ? p.openL : p.openR) continue;
          // distância do centro da curva até o muro (com sinal, no eixo lateral)
          const r = side * WALL_X - p.sign * p.radius;
          const halfLen = Math.abs(r) * Math.sin(da / 2) + OVERLAP;

          wall(cx + r * mx * c, cz + r * mz * c, hm, halfLen, tall);
        }
      }
      continue;
    }

    const [fx, fz] = fwd(p.yaw);
    const [lx, lz] = lat(p.yaw);
    const mx = p.x + (fx * p.length) / 2;
    const mz = p.z + (fz * p.length) / 2;

    for (const side of [-1, 1]) {
      if (side > 0 ? p.openL : p.openR) continue;
      wall(mx + side * WALL_X * lx, mz + side * WALL_X * lz, p.yaw, p.length / 2 + OVERLAP, tall);
    }
  }

  // barreiras das áreas de escape: uma caixa por trecho reto de cada linha
  for (const line of ESCAPE_WALLS) {
    for (let i = 1; i < line.length; i++) {
      const [ax, az, ah] = line[i - 1];
      const [bx, bz, bh] = line[i];
      const len = Math.hypot(bx - ax, bz - az);

      if (len < 1e-3) continue;
      wall((ax + bx) / 2, (az + bz) / 2, Math.atan2(bx - ax, bz - az), len / 2 + OVERLAP, Math.max(ah, bh));
    }
  }

  // Piso: grupos seguidos de peças elevadas ou de rampa (o laço pode dar a volta no fim da lista)
  const decks: DeckMesh[] = [];
  const raised = placed.map((p) => p.high || !!p.ramp);
  const start = raised.findIndex((r) => !r);
  let mesh: DeckMesh | null = null;
  let last: PlacedPiece | null = null;

  // vértices em cada fileira do piso, de uma beira à outra: na baixada o chão curva de lado, e o
  // piso tem de curvar junto (com só as duas beiras, o meio ficava acima do chão)
  const ACROSS = 10;
  const addRow = (s: CenterSample): void => {
    const m = mesh!;
    const [lx, lz] = lat(s.yaw);
    const y = GROUND_TOP + s.y * S;
    const row = m.positions.length / 3;

    for (let k = 0; k <= ACROSS; k++) {
      const off = -DECK_HALF_W + (2 * DECK_HALF_W * k) / ACROSS;
      const px = s.x + lx * off;
      const pz = s.z + lz * off;

      // a pista segue o relevo (zero no elevado e no alto das rampas; no pé delas pode não ser)
      m.positions.push(px * S, y + terrainHeight(px, pz) * S, pz * S);
    }
    // triângulos com a face para cima (anti-horário visto de cima)
    if (row >= ACROSS + 1) {
      const prev = row - (ACROSS + 1);

      for (let k = 0; k < ACROSS; k++) m.indices.push(prev + k, row + k, prev + k + 1, prev + k + 1, row + k, row + k + 1);
    }
  };

  /** Ponto 1 unidade antes (dir = -1) ou depois (dir = 1), afundado abaixo do chão. */
  const sunk = (s: CenterSample, dir: number): CenterSample => {
    const [fx, fz] = fwd(s.yaw);

    return { ...s, x: s.x + fx * dir, z: s.z + fz * dir, y: -0.06 / S };
  };

  for (let k = 0; k <= placed.length; k++) {
    const i = (start + k) % placed.length;
    const p = placed[i];

    if (k < placed.length && raised[i]) {
      if (!mesh) {
        mesh = { positions: [], indices: [] };
        // a borda da malha fica um pouco abaixo e antes do chão: a esfera não tropeça nela
        const s = pointOn(p, 0);

        if (s.y < 0.01) addRow(sunk(s, -1));
      }
      const n = Math.max(1, Math.ceil(p.length / 0.5));

      for (let j = 0; j < n; j++) addRow(pointOn(p, j / n));
      last = p;
    } else if (mesh && last) {
      const s = pointOn(last, 1);

      addRow(s);
      if (s.y < 0.01) addRow(sunk(s, 1));
      decks.push(mesh);
      mesh = null;
      last = null;
    }
  }

  // Grama elevada das áreas de escape: mais um piso, em malha de triângulos
  const t = ESCAPE_TERRAIN;

  if (t && t.rows.length) {
    const terrain: DeckMesh = { positions: [], indices: [] };
    const index = new Map<string, number>();
    const height = new Map<string, number>();

    for (const [iz, ix0, hs] of t.rows) {
      hs.forEach((h, j) => {
        const key = `${ix0 + j},${iz}`;

        index.set(key, terrain.positions.length / 3);
        height.set(key, h);
        const x = t.x0 + (ix0 + j) * t.step;
        const z = t.z0 + iz * t.step;

        terrain.positions.push(x * S, GROUND_TOP + (h + terrainHeight(x, z)) * S, z * S);
      });
    }

    for (const [iz, ix0, hs] of t.rows) {
      for (let j = 0; j < hs.length; j++) {
        const ix = ix0 + j;
        const keys = [`${ix},${iz}`, `${ix + 1},${iz}`, `${ix + 1},${iz + 1}`, `${ix},${iz + 1}`];

        if (!keys.every((k) => index.has(k)) || Math.max(...keys.map((k) => height.get(k)!)) < 0.005) continue;
        const [a, b, c, d] = keys.map((k) => index.get(k)!);

        // face para cima
        terrain.indices.push(a, d, c, a, c, b);
      }
    }

    if (terrain.indices.length) decks.push(terrain);
  }

  return { walls, decks };
}

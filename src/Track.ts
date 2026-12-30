import type { Mesh, Object3D, Texture } from 'three';
import { Box3, BufferGeometry, Group, Quaternion, Vector3 } from 'three';

import barriers from './barriers.json';
import { BLOCK_HALF, BLOCK_TOP, blockOffset, type BlockRow, buildBlocks, RAIL } from './Blocks';
import blockData from './blocks.json';
import type { WallSpec } from './Physics';
import pitData from './pit.json';
import { buildFence } from './Fences';
import type { Barrier } from './Barriers';
import { buildGuardrails, RAIL_HALF } from './Guardrails';
import { type BarrierTop, buildProps, propBlocksTree } from './Props';
import scenery from './scenery.json';
import { buildStands } from './Stands';
import { applyTerrain, terrainHeight } from './Terrain';
import trackData from './track.json';
import { plantTrees, type TreeSpot } from './Trees';
import { buildWallLogo } from './WallLogo';

// Interruptor de teste: false remove as árvores (usado para investigar as sombras).
const SHOW_TREES = true;
/** Fração das árvores que fica no mapa (1 = todas). As moitas em volta do pé de cada uma somem com ela. */
const TREE_DENSITY = 0.5;

const CELL_RAW = 9.99;
/** Quanto o chão elevado (decoration-plateau) fica abaixo da altura dele, em unidades do modelo. */
const PLATEAU_SINK = 0.03;
const GRID_SCALE = 0.75;
/** Linha de largada: distância do meio da peça `finish`, para a frente (como em tools/make_assets.py). */
const FINISH_LINE = 3.7;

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
 *   walls       barreiras, linhas de pontos (x, z, h) em unidades do modelo (desenhadas por src/blocks.json);
 *               h = altura da grama ao lado (sobe junto com a rampa)
 *   clearCells  células da grade de decoração dentro das áreas de escape: ficam sem árvores
 *   terrain     grama elevada das áreas de escape ao lado das rampas: grade de alturas
 *               (modelo decoration-escape-terrain; aqui vira piso físico)
 *   plateau     chão elevado fora da pista (além dos muros), que acompanha a rampa: mesma grade, só
 *               visual (modelo decoration-plateau); as árvores sobem com ele
 */
const OPEN_SIDES = barriers.open as { side: number; from: number; to: number }[];
const KERBS = (barriers.kerbs ?? []) as { side: number; from: number; to: number; width: number; taperIn: number; taperOut: number }[];

/** Largura da zebra (unidades do modelo) do lado `side` no ponto `s` da pista; 0 sem zebra. Afina nas pontas como o modelo (make_kerbs). */
function kerbWidth(side: number, s: number): number {
  let w = 0;

  for (const k of KERBS) {
    if (k.side !== side || s < k.from || s > k.to) continue;
    const t = Math.min(1, (s - k.from) / k.taperIn, (k.to - s) / k.taperOut);

    w = Math.max(w, k.width * t * t * (3 - 2 * t));
  }

  return w;
}
const ESCAPE_WALLS = [...barriers.walls, ...pitData.walls] as [number, number, number][][];
const ESCAPE_TERRAIN = barriers.terrain as { x0: number; z0: number; step: number; rows: [number, number, number[]][] };

/** Grade de alturas do piso acima do chão: linhas [iz, ix0, alturas]. */
interface HeightGrid {
  x0: number;
  z0: number;
  step: number;
  rows: [number, number, number[]][];
}

/**
 * Boxes, em src/pit.json (gerado por tools/design_pit.py): a pista estreita ao lado da reta da
 * largada (modelo track-pit), o pátio na altura do elevado e a grama em volta. Unidades do modelo.
 */
const PIT = pitData as unknown as {
  /** Vagas do grid da largada; o carro nasce na primeira. */
  grid: [number, number][];
  halfWidth: number;
  reach: number;
  gate: { x: number; z: number; yaw: number };
  skip: [number, number];
  lane: [number, number][];
  yard: [number, number][];
  boxes: {
    yaw: number;
    scale: number;
    height: number;
    /** De cada box: a origem, os modelos empilhados (nome, altura da base) e os retângulos sólidos (x0, x1, z0, z1). */
    row: { at: [number, number]; models: [string, number][]; solid: [number, number, number, number][] }[];
  };
  /** Placas atrás do prédio: x, z e altura do chão. */
  billboards: { yaw: number; scale: number; at: [number, number, number][] };
  clearCells: [number, number][];
  walls: [number, number, number][][];
  terrain: HeightGrid;
};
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

/** Menor altura do chão elevado num quadrado de meio-lado `half` (o modelo fica todo por baixo da grama). */
function plateauMin(x: number, z: number, half: number): number {
  let h = Infinity;

  for (let i = -2; i <= 2; i++) {
    for (let k = -2; k <= 2; k++) h = Math.min(h, plateauHeight(x + (i * half) / 2, z + (k * half) / 2));
  }

  return h;
}

const CLEAR_CELLS = new Set(([...barriers.clearCells, ...pitData.clearCells] as [number, number][]).map(([x, z]) => `${x},${z}`));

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

  // lados sem muro: no chão e nas rampas (a grama ao lado sobe junto); no elevado, só na entrada dos boxes
  let s = 0;

  for (const p of placed) {
    p.s0 = s;
    s += p.length;
    const mid = p.s0 + p.length / 2;
    const isOpen = (side: number): boolean => OPEN_SIDES.some((r) => r.side === side && r.from <= mid && mid < r.to);

    if (p.kind === 'finish') continue;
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
 * Tira do bloco de decoração as moitas e os montinhos (partes soltas da malha) que ficam inteiros
 * numa clareira, e as moitas para as quais `thinned` diz sim. O gramado do bloco, que é plano, fica.
 */
function clearBushes(root: Object3D, inClearing: (x: number, z: number) => boolean, thinned: (x: number, z: number) => boolean): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    const index = mesh.isMesh ? mesh.geometry.index : null;

    if (!index) return;
    const pos = mesh.geometry.attributes.position;
    // cada vértice aponta para outro da mesma parte; os de mesma posição contam como um só
    const parent = new Map<string, string>();
    const keyOf = (i: number): string => [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => Math.round(v * 1000)).join();
    const find = (key: string): string => {
      let k = key;

      while (parent.has(k)) k = parent.get(k)!;

      return k;
    };

    for (let i = 0; i < index.count; i++) {
      const a = find(keyOf(index.getX(i - (i % 3))));
      const b = find(keyOf(index.getX(i)));

      if (a !== b) parent.set(b, a);
    }

    const parts = new Map<string, { box: Box3; triangles: number[] }>();

    for (let i = 0; i < index.count; i++) {
      const v = index.getX(i);
      const key = find(keyOf(v));

      if (!parts.has(key)) parts.set(key, { box: new Box3(), triangles: [] });
      const part = parts.get(key)!;

      part.triangles.push(v);
      part.box.expandByPoint(new Vector3().fromBufferAttribute(pos, v));
    }

    const kept: number[] = [];

    for (const { box, triangles } of parts.values()) {
      const { min, max } = box;
      const cleared =
        max.y > 0.01 &&
        [min.x, max.x].every((x) => [min.z, max.z].every((z) => inClearing(root.position.x + x, root.position.z + z)));

      // os montinhos (mais largos) ficam: há árvores em cima deles
      const bush = max.y > 0.01 && max.x - min.x < 1;

      if (!cleared && !(bush && thinned((min.x + max.x) / 2, (min.z + max.z) / 2))) kept.push(...triangles);
    }

    if (kept.length === index.count) return;
    // os vértices são os mesmos em todos os blocos; só a lista de triângulos muda
    const geo = new BufferGeometry();

    for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) geo.setAttribute(name, attribute);
    geo.setIndex(kept);
    mesh.geometry = geo;
  });
}

/** Sorteio fixo por lugar: diz se a árvore em (x, z) fica no mapa. */
function keepsTree(x: number, z: number): boolean {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;

  return s - Math.floor(s) < TREE_DENSITY;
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
  /** Caixas no lugar de todos os muros, para a câmera não os atravessar. */
  walls: WallSpec[];
  /** Paredes e colunas dos boxes. */
  solids: WallSpec[];
  /** Barreiras e guardrails como são desenhados (mundo): é neles que o carro bate. */
  barriers: Barrier[];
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
  pit: {
    /** Verdadeiro no asfalto da pista dos boxes ou no pátio (mundo), com folga `margin`. */
    onPavement: (x: number, z: number, margin: number) => boolean;
    /** Portão no fim dos boxes (mundo): quem passa por ele pulou os checkpoints em `skipped`. */
    gate: { x: number; z: number; fx: number; fz: number; halfWidth: number };
    skipped: number[];
    /** Até onde a linha de chegada vai para a esquerda, por cima dos boxes (mundo). */
    reach: number;
  };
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

/** Distância de um ponto a uma linha aberta. */
function distToLine(x: number, z: number, line: [number, number][]): number {
  let best = Infinity;

  for (let i = 1; i < line.length; i++) {
    const [xa, za] = line[i - 1];
    const dx = line[i][0] - xa;
    const dz = line[i][1] - za;
    const t = Math.max(0, Math.min(1, ((x - xa) * dx + (z - za) * dz) / (dx * dx + dz * dz || 1)));

    best = Math.min(best, Math.hypot(x - (xa + dx * t), z - (za + dz * t)));
  }

  return best;
}

/** Distância do eixo da pista até o meio do muro dela (unidades do modelo). */
const WALL_CENTER = 4.75;
const WALL_HALF = 0.25;
/** Onde a cerca termina, no alto do mapa (x). */
const FENCE_END_X = 98;

/**
 * Meio das barreiras de fora do circuito, que a cerca acompanha: a barreira de escape da direita e de
 * baixo, o muro da pista na reta da largada e na curva do alto (no sentido contrário ao da corrida)
 * e o começo da barreira de escape de cima.
 */
function fencePath(placed: PlacedPiece[]): [number, number][] {
  const near = (a: number[], x: number, z: number): boolean => Math.hypot(a[0] - x, a[1] - z) < 1;
  const samples = sampleCenterline(placed, 0.5);
  const outer = samples.map((s) => {
    const [lx, lz] = lat(s.yaw);

    return [s.x - lx * WALL_CENTER, s.z - lz * WALL_CENTER] as [number, number];
  });
  // as barreiras de escape começam e terminam encostadas no muro da pista
  const joins = (p: number[]): number => outer.findIndex((q) => near(p, q[0], q[1]));
  const right = ESCAPE_WALLS.find((l) => joins(l[l.length - 1]) >= 0 && l[0][0] > 130);
  const upper = ESCAPE_WALLS.find((l) => l[0][0] > FENCE_END_X && l[l.length - 1][1] < 30 && joins(l[l.length - 1]) >= 0);

  if (!right || !upper) {
    console.warn('Barreiras da cerca não encontradas.');

    return [];
  }

  const path = right.map(([x, z]) => [x, z] as [number, number]);
  // a primeira haste fica fora da barreira colorida em que esta encosta
  const START = 1.3;
  const first = Math.hypot(path[1][0] - path[0][0], path[1][1] - path[0][1]);

  path[0] = [0, 1].map((c) => path[0][c] + ((path[1][c] - path[0][c]) * START) / first) as [number, number];
  const from = joins(right[right.length - 1]);
  const to = joins(upper[upper.length - 1]);

  for (let i = from; i !== to; i = (i - 1 + outer.length) % outer.length) path.push(outer[i]);
  for (const [x, z] of [...upper].reverse()) if (x < FENCE_END_X) path.push([x, z]);

  return path;
}

/** Barreira cujo trecho reto comprido tem pista dos dois lados: ali a colisão tem a espessura dos blocos coloridos. */
const SHARED_WALL = 2;
/** Onde acaba (distância desde a largada) o muro entre a reta e os boxes. */
const PIT_WALL_END = 25;

interface BlockRowData {
  colors: string;
  lines: { wall: number; reverse?: boolean }[];
  from?: [number, number];
  to?: [number, number];
  side: number | [number, number, number][];
  /** Quanto a fileira começa depois do início e pode passar do fim da linha (unidades do modelo). */
  skip?: number;
  extend?: number;
  /** A base de concreto avança por baixo da beira do asfalto (só onde não há grama nem zebra desse lado). */
  lip?: boolean;
  /** Índice da fileira de onde esta se separa num trecho elevado (a grama fecha o vão). */
  fill?: number;
}

/** Trecho do muro da própria pista trocado por barreiras coloridas (distância desde a largada). */
interface HiddenWall {
  side: number;
  from: number;
  to: number;
}

/** Pontos da linha (x, z, h) a cada ~0,25. */
function densify(line: [number, number, number][]): [number, number, number][] {
  return line.flatMap((a, i) => {
    const b = line[Math.min(i + 1, line.length - 1)];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25));

    return Array.from({ length: n }, (_, k) => a.map((v, c) => v + ((b[c] - v) * k) / n) as [number, number, number]);
  });
}

/**
 * Baixa os pontos (x, z, h) até a grama das áreas de escape ao lado deles, quando ela é mais baixa que o pé
 * da barreira: senão a base de concreto apareceria embaixo dos blocos.
 */
function restOnGrass(line: [number, number, number][]): void {
  const AROUND = 0.9;
  const { x0, z0, step, rows } = ESCAPE_TERRAIN;
  const grass = new Map<string, number>();

  for (const [iz, ix0, hs] of rows) hs.forEach((h, j) => grass.set(`${ix0 + j},${iz}`, h));
  const low = line.map(([x, z, h]) => {
    let least = h;

    for (let k = 0; k < 8; k++) {
      const gx = Math.round((x + AROUND * Math.cos((k * Math.PI) / 4) - x0) / step);
      const gz = Math.round((z + AROUND * Math.sin((k * Math.PI) / 4) - z0) / step);

      least = Math.min(least, grass.get(`${gx},${gz}`) ?? h);
    }

    return h - least;
  });

  // alisa, para os blocos não subirem e descerem
  const WINDOW = 8;

  line.forEach((p, i) => {
    const near = low.slice(Math.max(0, i - WINDOW), i + WINDOW + 1);

    p[2] -= near.reduce((a, b) => a + b, 0) / near.length;
  });
}

/**
 * Linhas das barreiras coloridas (src/blocks.json): as barreiras de escape de cada fileira, ligadas
 * pelo muro da própria pista, e os trechos desse muro que deixam de ser desenhados.
 */
function blockRows(placed: PlacedPiece[]): { rows: BlockRow[]; hidden: HiddenWall[] } {
  const samples = sampleCenterline(placed, 0.25);
  const hidden: HiddenWall[] = [];
  type P = [number, number];

  const onWall = (k: number, side: number): P => {
    const [nx, nz] = lat(samples[k].yaw);

    return [samples[k].x + side * nx * WALL_CENTER, samples[k].z + side * nz * WALL_CENTER];
  };

  /** Caminho pelo meio do muro da pista de `a` até `b`, os dois encostados nele. Anota em `heights` a altura da pista. */
  const alongRoad = (a: P, b: P, heights: [number, number, number][]): P[] => {
    const closest = (p: P): number => {
      let best = 0;
      let min = Infinity;

      samples.forEach((s, i) => {
        const d = Math.hypot(s.x - p[0], s.z - p[1]);

        if (d < min) {
          min = d;
          best = i;
        }
      });

      return best;
    };
    const i = closest(a);
    const j = closest(b);
    const [lx, lz] = lat(samples[i].yaw);
    const side = (a[0] - samples[i].x) * lx + (a[1] - samples[i].z) * lz > 0 ? 1 : -1;
    const out: P[] = [];
    // pelo lado mais curto, também passando pela largada
    const n = samples.length;
    const step = (j - i + n) % n < n / 2 ? 1 : -1;
    const count = ((j - i) * step + n) % n;
    const at = (k: number): number => (i + k * step + n) % n;

    for (let k = 2; k < count - 2; k++) out.push(onWall(at(k), side));
    for (let k = 0; k < count; k++) heights.push([...onWall(at(k), side), samples[at(k)].y]);
    const [first, last] = (step > 0 ? [i, j] : [j, i]).map((k) => samples[k].s!);

    if (first <= last) hidden.push({ side, from: first, to: last });
    else hidden.push({ side, from: first, to: Infinity }, { side, from: 0, to: last });

    return out;
  };

  const rows = (blockData.rows as unknown as BlockRowData[]).map(({ colors, lines, from, to, side, skip = 0, extend = 1.2, lip = false }): BlockRow => {
    const line: P[] = from ? [from] : [];
    // altura do pé: a das linhas (o muro acompanha a rampa) e, no muro da pista, a da própria pista
    const heights: [number, number, number][] = [];
    const grassy = new Set<[number, number, number]>();
    const nearest = ([x, z]: P): [number, number, number] => {
      let best = heights[0];

      for (const h of heights) if (Math.hypot(h[0] - x, h[1] - z) < Math.hypot(best[0] - x, best[1] - z)) best = h;

      return best;
    };
    const height = (p: P): number => nearest(p)[2];
    // ao lado das barreiras de escape há grama; ao lado do muro da pista e dos boxes, asfalto
    const grass = (p: P): boolean => grassy.has(nearest(p));

    for (const { wall, reverse } of lines) {
      const foot = densify(ESCAPE_WALLS[wall]);

      restOnGrass(foot);
      heights.push(...foot);
      if (wall < barriers.walls.length) for (const f of foot) grassy.add(f);
      const pts = ESCAPE_WALLS[wall].map(([x, z]): P => [x, z]);

      if (reverse) pts.reverse();
      if (line.length) {
        const end = line[line.length - 1];

        if (Math.hypot(end[0] - pts[0][0], end[1] - pts[0][1]) > 1) line.push(...alongRoad(end, pts[0], heights));
        else pts.shift();
      }
      line.push(...pts);
    }
    if (to) line.push(...alongRoad(line[line.length - 1], to, heights), to);

    // um pouco além do fim, para a última peça inteira não deixar um buraco na emenda
    const [px, pz] = line[line.length - 2];
    const [ex, ez] = line[line.length - 1];
    const d = Math.hypot(ex - px, ez - pz);

    line.push([ex + ((ex - px) / d) * extend, ez + ((ez - pz) / d) * extend]);
    for (let left = skip; left > 0; ) {
      const [ax, az] = line[0];
      const [bx, bz] = line[1];
      const len = Math.hypot(bx - ax, bz - az);

      if (len > left) line[0] = [ax + ((bx - ax) * left) / len, az + ((bz - az) * left) / len];
      else line.shift();
      left -= len;
    }
    if (typeof side === 'number') return { colors, line, height, grass, lip, side: () => side };

    // lado que muda no caminho: passa de um valor ao outro entre os pontos dados
    const lengths = [0];

    for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const where = (p: P): number => {
      let best = Infinity;
      let at = 0;

      for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1];
        const len = lengths[i] - lengths[i - 1] || 1e-9;
        const ux = (line[i][0] - ax) / len;
        const uz = (line[i][1] - az) / len;
        const t = Math.max(0, Math.min(len, (p[0] - ax) * ux + (p[1] - az) * uz));
        const off = Math.hypot(p[0] - ax - ux * t, p[1] - az - uz * t);

        if (off < best) {
          best = off;
          at = lengths[i - 1] + t;
        }
      }

      return at;
    };
    const marks = side.map(([x, z, v]) => ({ at: where([x, z]), v }));

    return {
      colors,
      line,
      height,
      grass,
      lip,
      side: (p) => {
        const s = where(p);
        const n = marks.findIndex((m) => m.at > s);

        if (n === 0) return marks[0].v;
        if (n < 0) return marks[marks.length - 1].v;
        const a = marks[n - 1];
        const b = marks[n];

        return a.v + ((b.v - a.v) * (s - a.at)) / (b.at - a.at);
      },
    };
  });

  (blockData.rows as unknown as BlockRowData[]).forEach(({ fill }, i) => {
    if (fill !== undefined) rows[i].fill = rows[fill].line;
  });

  return { rows, hidden };
}

/** Lados do muro da própria peça que uma fileira de barreiras substitui. A rampa, um modelo só, segue a primeira peça dela. */
function replacedSides(p: PlacedPiece, placed: PlacedPiece[], hidden: HiddenWall[]): number[] {
  const first = p.ramp ? placed.find((q) => q.ramp === p.ramp && q.rampS0 <= 0)! : p;
  const mid = first.s0 + first.length / 2;

  return hidden.filter((h) => h.from <= mid && mid <= h.to).map((h) => h.side);
}

/** Muros que vêm no modelo da própria pista e continuam desenhados: a linha do meio de cada trecho seguido (modelo). */
function ownWalls(placed: PlacedPiece[], hidden: HiddenWall[]): Barrier['line'][] {
  const out: Barrier['line'][] = [];

  for (const side of [1, -1]) {
    let line: Barrier['line'] | null = null;

    for (const p of placed) {
      if ((side > 0 ? p.openL : p.openR) || replacedSides(p, placed, hidden).includes(side)) {
        line = null;
        continue;
      }
      if (!line) out.push((line = []));
      const n = p.kind === 'curve' || p.ramp ? Math.max(1, Math.ceil(p.length / 0.5)) : 1;

      for (let i = line.length ? 1 : 0; i <= n; i++) {
        const s = pointOn(p, i / n);
        const [lx, lz] = lat(s.yaw);

        line.push([s.x + side * lx * WALL_CENTER, s.z + side * lz * WALL_CENTER]);
      }
    }
  }

  return out;
}

/** Tira do desenho o muro de um lado da peça (como strip_walls em tools/make_assets.py); a colisão continua. */
function hideWall(root: Object3D, p: PlacedPiece, side: number, placed: PlacedPiece[]): void {
  const WALL_IN = 4.49;
  // o modelo de uma rampa tem várias peças: a distância até o eixo sai do ponto mais próximo dele
  const axis = p.ramp ? sampleCenterline(placed.filter((q) => q.ramp === p.ramp), 0.25) : [];
  const [fx, fz] = fwd(p.yaw);
  const [lx, lz] = lat(p.yaw);
  /** Distância até o eixo e altura da pista ali. */
  const fromAxis = (x: number, z: number): [number, number] => {
    const wx = p.x + lx * x + fx * z;
    const wz = p.z + lz * x + fz * z;
    let best = axis[0];

    for (const a of axis) if (Math.hypot(a.x - wx, a.z - wz) < Math.hypot(best.x - wx, best.z - wz)) best = a;
    const [ax, az] = lat(best.yaw);

    return [(wx - best.x) * ax + (wz - best.z) * az, best.y];
  };

  root.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh || !mesh.geometry.index) return;
    const geo = mesh.geometry.clone();
    const pos = geo.attributes.position;
    const deck = p.high ? ELEV : 0;
    const place = (i: number): [number, number] => {
      if (p.ramp) return fromAxis(pos.getX(i), pos.getZ(i));
      if (p.kind !== 'curve') return [pos.getX(i), deck];

      return [p.sign * (p.radius - Math.hypot(pos.getX(i) - p.sign * p.radius, pos.getZ(i))), deck];
    };
    const at = Array.from({ length: pos.count }, (_, i) => place(i));
    const old = geo.index!;
    const keep: number[] = [];

    for (let t = 0; t < old.count; t += 3) {
      const tri = [old.getX(t), old.getX(t + 1), old.getX(t + 2)];

      // abaixo do asfalto é a lateral do elevado, que fica
      // na largada, o que fica junto da linha é o pé do arco
      const isArch = p.kind === 'finish' && tri.every((i) => Math.abs(pos.getZ(i) - FINISH_LINE) < 1);
      const isWall = !isArch && tri.every((i) => side * at[i][0] >= WALL_IN) && tri.some((i) => pos.getY(i) > at[i][1] + 0.1);

      if (!isWall) keep.push(...tri);
    }
    geo.setIndex(keep);
    mesh.geometry = geo;
  });
}

/** Altura (unidades do modelo) da grama que fica acima do chão: a das áreas de escape, a dos boxes e o chão elevado. */
function raisedGround(x: number, z: number): number {
  let h = plateauHeight(x, z);

  for (const { x0, z0, step, rows } of [ESCAPE_TERRAIN, PIT.terrain]) {
    const ix = Math.round((x - x0) / step);
    const iz = Math.round((z - z0) / step);

    for (const [k, ix0, hs] of rows) if (k === iz) h = Math.max(h, hs[ix - ix0] ?? 0);
  }

  return h;
}

/** Acha a barreira colorida mais perto de um ponto: o meio dela, a altura do topo e a direção. */
function barrierTop(rows: BlockRow[]): BarrierTop {
  return (x, z) => {
    let best = { x, y: 0, z, dx: 1, dz: 0 };
    let min = Infinity;

    for (const { line, side, height } of rows) {
      for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1];
        const len = Math.hypot(line[i][0] - ax, line[i][1] - az);

        if (!len) continue;
        const dx = (line[i][0] - ax) / len;
        const dz = (line[i][1] - az) / len;
        const t = Math.max(0, Math.min(len, (x - ax) * dx + (z - az) * dz));
        const p: [number, number] = [ax + dx * t, az + dz * t];
        const d = Math.hypot(p[0] - x, p[1] - z);

        if (d >= min) continue;
        min = d;
        const off = blockOffset(side(p));

        // a esquerda de quem anda para (dx, dz) é (dz, -dx)
        best = { x: p[0] + dz * off, y: 0.5 + terrainHeight(p[0], p[1]) + height(p) + BLOCK_TOP, z: p[1] - dx * off, dx, dz };
      }
    }

    return best;
  };
}

/** Barreira entre a reta da largada e os boxes, onde também vai cerca (no meio dela, começando já dentro da ponta): x e z. */
const PIT_FENCE = { from: [46.81, 108.97], to: [61.7, 176.5] };

/** Meio desse muro, percorrido com os boxes à esquerda. */
function pitFencePath(placed: PlacedPiece[]): [number, number][] {
  const line = sampleCenterline(placed, 0.5).map((s): [number, number] => {
    const [lx, lz] = lat(s.yaw);

    return [s.x + lx * WALL_CENTER, s.z + lz * WALL_CENTER];
  });
  const closest = ([x, z]: number[]): number => {
    let best = 0;

    line.forEach((p, i) => {
      if (Math.hypot(p[0] - x, p[1] - z) < Math.hypot(line[best][0] - x, line[best][1] - z)) best = i;
    });

    return best;
  };
  const path: [number, number][] = [];
  const end = closest(PIT_FENCE.to);

  for (let i = closest(PIT_FENCE.from); i !== end; i = (i + 1) % line.length) path.push(line[i]);

  return path;
}

export function buildTrack(parent: Object3D, sources: Record<string, Object3D>, logo: Texture): BuiltTrack {
  const trackGroup = new Group();

  trackGroup.scale.set(GRID_SCALE, GRID_SCALE, GRID_SCALE);
  trackGroup.position.set(0, -0.5, 0);
  parent.add(trackGroup);

  const { placed, end } = layoutPieces();
  const gap = Math.hypot(end.x - TRACK_START.x, end.z - TRACK_START.z);

  if (gap > 0.05) console.warn(`A pista não fecha: sobra ${gap.toFixed(3)} unidades entre o fim e a largada.`);

  const bent = new Map<string, BufferGeometry>();
  const blocks = blockRows(placed);

  const hideReplaced = (m: Object3D, p: PlacedPiece): void => {
    for (const side of replacedSides(p, placed, blocks.hidden)) hideWall(m, p, side, placed);
  };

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
      hideReplaced(m, p);
    } else {
      // reta e largada têm o centro na origem do modelo
      const [fx, fz] = fwd(p.yaw);
      const m = placeModel(source, trackGroup, p.x + (fx * p.length) / 2, 0.5, p.z + (fz * p.length) / 2, p.yaw);

      if (p.kind === 'straight') m.scale.z = p.length / PIECE_LEN;
      hideReplaced(m, p);
    }
  }

  // -- Decoração --

  const samples = sampleCenterline(placed, 1);
  const S = scenery.scale;
  const lakes = Object.values(scenery.lakes).map((poly) => poly.map(([x, z]) => [x * S, z * S] as [number, number]));

  // zebras: um modelo só, em coordenadas absolutas (tools/make_assets.py, a partir de src/barriers.json)
  if (sources['track-kerbs']) placeModel(sources['track-kerbs'], trackGroup, 0, 0.5, 0, 0);
  if (sources['decoration-escape-terrain']) placeModel(sources['decoration-escape-terrain'], trackGroup, 0, 0.5, 0, 0);
  // o chão elevado passa por baixo da beira da pista; onde ele chega à altura do asfalto, ficava
  // rente a ele e, com o relevo, aparecia por cima. PLATEAU_SINK o deixa sempre embaixo.
  if (sources['decoration-plateau']) placeModel(sources['decoration-plateau'], trackGroup, 0, 0.5 - PLATEAU_SINK, 0, 0);

  if (sources['track-pit']) placeModel(sources['track-pit'], trackGroup, 0, 0.5, 0, 0);
  if (sources['track-marks']) placeModel(sources['track-marks'], trackGroup, 0, 0.5, 0, 0);
  if (sources['decoration-pit-terrain']) placeModel(sources['decoration-pit-terrain'], trackGroup, 0, 0.5 - PLATEAU_SINK, 0, 0);
  for (const { at, models } of PIT.boxes.row) {
    for (const [name, base] of models) {
      const source = sources[name];

      if (!source) {
        console.warn(`Modelo dos boxes ausente: ${name}`);
        continue;
      }
      const m = placeModel(source, trackGroup, at[0], 0.51 + PIT.boxes.height + base * PIT.boxes.scale, at[1], PIT.boxes.yaw);

      // o pátio é plano: os boxes ficam na altura do elevado, sem seguir o relevo
      m.scale.setScalar(PIT.boxes.scale);
      m.userData.noTerrain = true;
    }
  }

  for (const [x, z, y] of PIT.billboards.at) {
    if (!sources.billboard) break;
    const m = placeModel(sources.billboard, trackGroup, x, 0.5 - PLATEAU_SINK + y, z, PIT.billboards.yaw);

    m.scale.setScalar(PIT.billboards.scale);
    m.userData.noTerrain = true;
  }

  // Prédios fora do mapa, com a base abaixo do ponto mais fundo dele: parecem mais baixos e distantes.
  // `angle` é o giro visto de cima (eixo y para baixo = +Z); o giro em Y do modelo é o oposto.
  for (const b of scenery.buildings) {
    const source = sources[`decoration-building-${b.model}`];

    if (!source) continue;
    const m = placeModel(source, trackGroup, b.x, 0.5 + scenery.buildingBase, b.z, -b.angle * DEG);

    m.userData.noTerrain = true;
    // ficam fora do mapa de sombra, que só cobre a pista: a sombra sairia cortada
    m.traverse((o) => {
      o.castShadow = false;
      o.receiveShadow = false;
    });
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

  // 1) células livres: o quadrado inteiro fica fora da pista (com folga), e dos lagos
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

      // áreas de escape ficam só com o chão de grama, sem árvores
      if (free && CLEAR_CELLS.has(`${gx},${gz}`)) free = false;
      if (free && lakes.some((poly) => distToPolygon(px, pz, poly) < half * Math.SQRT2)) free = false;
      if (!free) continue;

      const distX = gx < gMinX ? gMinX - gx : gx > gMaxX ? gx - gMaxX : 0;
      const distZ = gz < gMinZ ? gMinZ - gz : gz > gMaxZ ? gz - gMaxZ : 0;

      freeCells.push({ gx, gz, dist: Math.max(distX, distZ) });
    }
  }

  // arquibancadas e placas de publicidade fora da pista; as árvores abrem espaço para elas
  const ground = (x: number, z: number): number => plateauHeight(x, z) + terrainHeight(x, z);
  const stands = buildStands(sources, ground, 0.5 - PLATEAU_SINK);

  trackGroup.add(stands.group);
  if (sources.fenceStraight) trackGroup.add(buildFence(sources.fenceStraight, fencePath(placed), (x, z) => 0.5 - PLATEAU_SINK + ground(x, z), 0.35));
  // entre a reta e os boxes há pista dos dois lados: a cerca sai do meio da barreira
  if (sources.fenceStraight) trackGroup.add(buildFence(sources.fenceStraight, pitFencePath(placed), () => 0.5 + ELEV, 0));
  trackGroup.add(buildBlocks(sources, blocks.rows.filter((r) => r.colors !== RAIL), (x, z) => 0.5 + terrainHeight(x, z)));
  trackGroup.add(buildGuardrails(blocks.rows.filter((r) => r.colors === RAIL), (x, z) => 0.5 + terrainHeight(x, z)));

  // tendas, ambulâncias, tratores, câmeras e as placas em cima das barreiras
  trackGroup.add(buildProps(sources, (x, z) => 0.5 - PLATEAU_SINK + terrainHeight(x, z) + raisedGround(x, z), barrierTop(blocks.rows)));

  // o logo no muro da rampa
  trackGroup.add(
    buildWallLogo(
      logo,
      blocks.rows,
      (row, x, z) => 0.5 + terrainHeight(x, z) + row.height([x, z]),
      (x, z) => 0.5 + terrainHeight(x, z) + raisedGround(x, z),
    ),
  );

  // 2) decoração: floresta longe da pista; perto dela, grama e poucas árvores
  const treeSpots: TreeSpot[] = [];
  const clearings = Object.values(scenery.clearings) as [number, number][][];
  const inClearing = (x: number, z: number): boolean => clearings.some((poly) => distToPolygon(x, z, poly) === 0);

  for (const { gx, gz, dist } of freeCells) {
    const px = (gx + 0.5) * CELL_RAW;
    const pz = (gz + 0.5) * CELL_RAW;
    const key: keyof typeof scenery.trees = dist <= 1 ? 'decoration-empty' : 'decoration-forest';
    const source = sources[key];

    if (!source) continue;

    // no chão elevado a célula fica logo abaixo da grama (as moitas atravessam a malha dele)
    const lift = plateauMin(px, pz, CELL_RAW / 2);

    const cellY = 0.5 + (lift > 0.01 ? lift - 0.03 : 0);
    const cellRoot = placeModel(source, trackGroup, px, cellY, pz, 0);

    // longe do asfalto o relevo pode ser mais grosso (as moitas não precisam ser picadas)
    cellRoot.userData.terrainEdge = 5;
    // cada moita acompanha a árvore mais próxima dela no bloco
    clearBushes(cellRoot, inClearing, (x, z) => {
      const [tx, , tz] = scenery.trees[key].reduce((a, b) => (Math.hypot(b[0] - x, b[2] - z) < Math.hypot(a[0] - x, a[2] - z) ? b : a));

      return !keepsTree(px + tx, pz + tz);
    });

    for (const [x, y, z, height] of scenery.trees[key]) {
      if (stands.blocksTree(px + x, pz + z) || propBlocksTree(px + x, pz + z)) continue;
      treeSpots.push({ x: px + x, y: cellY + y + terrainHeight(px + x, pz + z), z: pz + z, height, skip: !keepsTree(px + x, pz + z) || inClearing(px + x, pz + z) });
    }
  }

  // tudo o que está no chão (pista, grama, moitas, barreiras) segue o relevo da baixada
  applyTerrain(trackGroup);
  // as árvores já nascem na altura do chão, inteiras: entram depois do relevo, que não as entorta
  if (SHOW_TREES) plantTrees(trackGroup, sources, treeSpots);

  // -- Colisões --

  const { walls, solids, decks } = buildColliders(placed);

  // -- Largada e checkpoints --

  const finish = placed.find((p) => p.kind === 'finish')!;
  const [ffx, ffz] = fwd(finish.yaw);
  const finishWorld = {
    x: (finish.x + (ffx * finish.length) / 2) * GRID_SCALE,
    z: (finish.z + (ffz * finish.length) / 2) * GRID_SCALE,
  };
  // a linha fica logo à frente do grid, onde o carro nasce
  const lineAt = FINISH_LINE * GRID_SCALE;
  const finishCenter = new Vector3(finishWorld.x + ffx * lineAt, 0, finishWorld.z + ffz * lineAt);
  const finishForward = new Vector3(ffx, 0, ffz);
  const finishRight = new Vector3(finishForward.z, 0, -finishForward.x);

  // um portão a cada ~15 unidades, menos perto da largada
  const checkpoints: { x: number; z: number; fx: number; fz: number }[] = [];
  const skipped: number[] = [];
  const [skipA, skipB] = PIT.skip;

  for (let i = 15; i < samples.length - 10; i += 15) {
    const [fx, fz] = fwd(samples[i].yaw);

    const s = samples[i].s!;

    // o trecho pulado começa antes da largada e termina depois dela
    if (s < skipB || s > skipA) skipped.push(checkpoints.length);
    checkpoints.push({ x: samples[i].x * GRID_SCALE, z: samples[i].z * GRID_SCALE, fx, fz });
  }

  const spawn: [number, number, number] = [
    PIT.grid[0][0] * GRID_SCALE,
    0.5 + (finish.high ? ELEV * GRID_SCALE : 0),
    PIT.grid[0][1] * GRID_SCALE,
  ];
  const cell = CELL_RAW * GRID_SCALE;

  return {
    walls: [...walls, ...solids],
    solids,
    barriers: [
      ...blocks.rows.map(({ drawn, colors }) => ({ line: drawn ?? [], half: colors === RAIL ? RAIL_HALF : BLOCK_HALF })),
      ...ownWalls(placed, blocks.hidden).map((line) => ({ line, half: WALL_HALF })),
    ].map(({ line, half }) => ({
      line: line.map(([x, z]): [number, number] => [x * GRID_SCALE, z * GRID_SCALE]),
      half: half * GRID_SCALE,
    })),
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
    pit: {
      onPavement: (x, z, margin) => {
        const px = x / GRID_SCALE;
        const pz = z / GRID_SCALE;

        return (
          distToLine(px, pz, PIT.lane) < PIT.halfWidth + margin / GRID_SCALE ||
          distToPolygon(px, pz, PIT.yard) < margin / GRID_SCALE
        );
      },
      gate: {
        x: PIT.gate.x * GRID_SCALE,
        z: PIT.gate.z * GRID_SCALE,
        fx: Math.sin(PIT.gate.yaw),
        fz: Math.cos(PIT.gate.yaw),
        halfWidth: (PIT.halfWidth + 0.5) * GRID_SCALE,
      },
      skipped,
      reach: PIT.reach * GRID_SCALE,
    },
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

  const grids = [ESCAPE_TERRAIN, PIT.terrain].map((t) => {
    const raised = new Set<string>();

    for (const [iz, ix0, hs] of t.rows) hs.forEach((h, j) => h > COVER_MIN && raised.add(`${ix0 + j},${iz}`));

    return { t, raised };
  });

  return (xw: number, zw: number): boolean => {
    const x = xw / S;
    const z = zw / S;

    if (grids.some(({ t, raised }) => raised.has(`${Math.round((x - t.x0) / t.step)},${Math.round((z - t.z0) / t.step)}`))) return true;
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

function yawQuat(yaw: number): [number, number, number, number] {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}

/** Ponto do eixo mais perto de (x, z), em unidades do modelo: a distância até ele e a altura da pista ali. */
function nearestAxis(axis: CenterSample[], x: number, z: number): { d: number; y: number } {
  let best = Infinity;
  let y = 0;

  for (const s of axis) {
    const d2 = (s.x - x) ** 2 + (s.z - z) ** 2;

    if (d2 < best) {
      best = d2;
      y = s.y;
    }
  }

  return { d: Math.sqrt(best), y };
}

/** Grama a menos disto da beira do piso da pista vai para a beira (senão sobravam triângulos finíssimos). */
const SEAM = 0.25;

/**
 * Acrescenta ao piso da pista (`m`) a parte do triângulo de grama `tri` (vértices de `m`) que fica fora
 * dele, a mais de `half` do eixo. Os pontos do corte são os próprios vértices da beira do piso (`edges`,
 * uma fila de cada lado): asfalto e grama viram uma superfície só, sem degrau, fresta nem emenda.
 */
function sewToDeck(m: DeckMesh, tri: [number, number, number], edges: number[][], axis: CenterSample[], half: number): void {
  const S = GRID_SCALE;
  const p = m.positions;
  const out = tri.map((i) => nearestAxis(axis, p[3 * i] / S, p[3 * i + 2] / S).d - half);
  const poly: number[] = [];
  /** Pontos do corte: a fila da beira e a posição nela. */
  const cuts: { edge: number[]; at: number; k: number }[] = [];
  const face = (a: number, b: number, c: number): void => {
    const up = (p[3 * b + 2] - p[3 * a + 2]) * (p[3 * c] - p[3 * a]) - (p[3 * b] - p[3 * a]) * (p[3 * c + 2] - p[3 * a + 2]);

    if (up > 1e-7) m.indices.push(a, b, c);
  };

  for (let k = 0; k < 3; k++) {
    const n = (k + 1) % 3;
    const [i, j] = [tri[k], tri[n]];

    if (out[k] >= SEAM) poly.push(i);
    if (out[k] >= SEAM === out[n] >= SEAM) continue;
    const t = Math.max(0, Math.min(1, out[k] / (out[k] - out[n])));
    // o de dentro pode estar um pouco para fora da beira: aí o corte é nele mesmo
    const u = out[k] < SEAM && out[k] > 0 ? 0 : out[n] < SEAM && out[n] > 0 ? 1 : t;
    const x = p[3 * i] + (p[3 * j] - p[3 * i]) * u;
    const z = p[3 * i + 2] + (p[3 * j + 2] - p[3 * i + 2]) * u;
    let best = Infinity;
    let cut = { edge: edges[0], at: 0, k: 0 };

    for (const edge of edges) {
      edge.forEach((v, at) => {
        const d2 = (p[3 * v] - x) ** 2 + (p[3 * v + 2] - z) ** 2;

        if (d2 < best) {
          best = d2;
          cut = { edge, at, k: poly.length };
        }
      });
    }
    cuts.push(cut);
    poly.push(cut.edge[cut.at]);
  }

  // entre os dois pontos do corte entram os vértices da beira que ficam no meio do caminho
  if (cuts.length === 2 && cuts[0].edge === cuts[1].edge) {
    const [c0, c1] = cuts[1].k === cuts[0].k + 1 ? cuts : [cuts[1], cuts[0]];
    const step = Math.sign(c1.at - c0.at);
    const between: number[] = [];

    for (let at = c0.at + step; step && at !== c1.at; at += step) between.push(c0.edge[at]);
    poly.splice(c0.k + 1, 0, ...between);
  }
  // leque a partir de um vértice da grama, para nenhum triângulo ficar deitado na beira
  const first = Math.max(0, poly.findIndex((v) => tri.includes(v)));

  for (let k = 2; k < poly.length; k++) face(poly[first], poly[(first + k - 1) % poly.length], poly[(first + k) % poly.length]);
}

/**
 * Colisões geradas a partir das peças posicionadas:
 *   muros  (só para a câmera; o carro bate nas barreiras desenhadas, Barriers.ts) caixas dos dois lados de cada peça (nas curvas, uma caixa por trecho de arco);
 *          nas peças elevadas e nas rampas vão do chão até acima do muro. Os lados abertos
 *          (áreas de escape) não têm muro; as barreiras novas viram caixas por trecho reto
 *   decks  piso de cada trecho elevado, da base da rampa de subida até a base da de descida,
 *          numa malha só de triângulos: sem emendas entre os blocos, o carro não pula
 */
function buildColliders(placed: PlacedPiece[]): { walls: WallSpec[]; solids: WallSpec[]; decks: DeckMesh[] } {
  const S = GRID_SCALE;
  const WALL_HALF_THICK = 0.25;
  const WALL_X = 4.75;
  const WALL_HALF_H = 1.5;
  const DECK_HALF_W = 5;
  const OVERLAP = 0.06;

  const groundY = 0.5 * S - 0.5;

  const walls: WallSpec[] = [];
  const solids: WallSpec[] = [];

  /**
   * Muro com o pé no chão; `tall` estica até acima do elevado (ou, se for número, de tanto a mais).
   * Na baixada a caixa inclina junto com o chão (da altura de uma ponta à da outra) e desce o
   * bastante para cobrir a curvinha do chão no meio: uma caixa por trecho, como no chão plano. Com
   * várias caixas curtas, raspar no muro tocava o som de batida a cada caixa.
   */
  const wall = (x: number, z: number, yaw: number, halfLen: number, tall: boolean | number, hThick = WALL_HALF_THICK * S): void => {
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
      // o muro entre a reta e os boxes tem pista dos dois lados: a colisão tem a espessura dos blocos
      const divider = side > 0 && p.high && (p.s0 > PIT.skip[0] || p.s0 < PIT_WALL_END);

      wall(mx + side * WALL_X * lx, mz + side * WALL_X * lz, p.yaw, p.length / 2 + OVERLAP, tall, divider ? BLOCK_HALF * S : undefined);
    }
  }

  // barreiras das áreas de escape: uma caixa por trecho reto de cada linha
  for (const [index, line] of ESCAPE_WALLS.entries()) {
    for (let i = 1; i < line.length; i++) {
      const [ax, az, ah] = line[i - 1];
      const [bx, bz, bh] = line[i];
      const len = Math.hypot(bx - ax, bz - az);

      if (len < 1e-3) continue;
      wall((ax + bx) / 2, (az + bz) / 2, Math.atan2(bx - ax, bz - az), len / 2 + OVERLAP, Math.max(ah, bh), index === SHARED_WALL && len > 40 ? BLOCK_HALF * S : undefined);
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

  // boxes: paredes e colunas das garagens
  const { yaw, scale, height, row } = PIT.boxes;
  const [fx, fz] = fwd(yaw);
  const [lx, lz] = lat(yaw);
  const hBox = 1.5;

  for (const { at, solid } of row) {
    for (const [x0, x1, z0, z1] of solid) {
      const ox = ((x0 + x1) / 2) * scale;
      const oz = ((z0 + z1) / 2) * scale;

      solids.push({
        halfExtents: [((x1 - x0) / 2) * scale * S, hBox, ((z1 - z0) / 2) * scale * S],
        position: [(at[0] + lx * ox + fx * oz) * S, groundY + height * S + hBox, (at[1] + lz * ox + fz * oz) * S],
        quaternion: yawQuat(yaw),
      });
    }
  }

  // Grama elevada das áreas de escape e piso dos boxes: mais dois pisos, em malha de triângulos.
  // A grama das áreas de escape é desenhada também por baixo da beira do asfalto. No piso físico ela
  // é costurada na beira do piso da pista: com uma malha quase encostada na outra, a esfera tocava as
  // duas ao mesmo tempo e o carro pulava ao passar rápido por ali.
  const axis = sampleCenterline(placed.filter((p) => p.ramp || p.high), 0.25);
  for (const t of [ESCAPE_TERRAIN, PIT.terrain]) {
    // a grama entra na malha da pista (o trecho elevado com as rampas é um só)
    const sewn = t === ESCAPE_TERRAIN && decks.length > 0;
    const terrain: DeckMesh = sewn ? decks[0] : { positions: [], indices: [] };
    const rows = sewn ? terrain.positions.length / 3 / (ACROSS + 1) : 0;
    const edges = [0, ACROSS].map((k) => Array.from({ length: rows }, (_, r) => r * (ACROSS + 1) + k));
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
        if (sewn) {
          sewToDeck(terrain, [a, d, c], edges, axis, DECK_HALF_W);
          sewToDeck(terrain, [a, c, b], edges, axis, DECK_HALF_W);
        } else terrain.indices.push(a, d, c, a, c, b);
      }
    }

    if (!sewn && terrain.indices.length) decks.push(terrain);
  }

  return { walls, solids, decks };
}

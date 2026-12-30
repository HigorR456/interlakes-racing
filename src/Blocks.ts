import type { Material, Mesh, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Group, Mesh as ThreeMesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { layoutRow, type Point } from './Rows';

/** Escala das barreiras no comprimento (a mesma dos outros modelos do kit) e na altura e na espessura. */
const SCALE = 0.7;
const CROSS = 0.35;
/**
 * Modelos (tools/make_blocks.py): barrierWall tem 4 blocos e barrierBlock, 1; os dois têm o mesmo perfil.
 * O número no fim do nome é a cor do primeiro bloco no padrão da fileira.
 */
const WALL = 10;
const BLOCK = 2.5;
const THICK = 1.23;
/** Meia espessura no mapa. */
export const BLOCK_HALF = (THICK / 2) * CROSS;
/** Altura do topo dos blocos acima do pé, no mapa. */
export const BLOCK_TOP = 1.312 * CROSS;
/** Meia espessura da barreira cinza que elas substituem: a face do lado da pista fica no mesmo lugar. */
const OLD_HALF = 0.25;
/** Quanto o pé entra no chão. */
const SINK = 0.06;
/** Blocos vizinhos se cruzam um pouco nas curvas: um fio de diferença na altura, para as faces de cima não brigarem. */
const LIFT = 0.012;
/** Nos trechos elevados as barreiras ficam sobre uma base de concreto que desce até o chão: folga nas bordas,
 * quanto ela pode avançar para baixo da beira do asfalto (tapa a fresta nas curvas) e a faixa dela na imagem de cores. */
const BASE_IN = 0.03;
/** Largura da base: mais que a dos blocos, para fora da pista, para cobrir a beira do elevado. Distância do meio da
 * linha até a face de fora dela. */
export const BASE_OUT = 0.35;
const BASE_LIP = 0.3;
const BASE_U = 0.5 / 8;
/** Onde a base não avança, um piso da cor da grama fecha as frestas até a beira da pista ou da zebra. */
const GRASS_LIP = 0.7;
const GRASS_U = 1.5 / 8;
/** Distância do meio da linha até o meio dos blocos, para a esquerda. */
export const blockOffset = (side: number): number => side * (BLOCK_HALF - OLD_HALF);
/** Peças por malha: cada malha fora da tela não é desenhada. */
const CHUNK = 24;

/** Fileiras com este nome são guardrails (Guardrails.ts), não blocos. */
export const RAIL = 'Rail';

export interface BlockRow {
  /** Nome do padrão: Blue (azul, azul-claro e branco), Red (vermelho e amarelo), White (branco) ou RAIL (guardrail). */
  colors: string;
  line: Point[];
  /** Quanto o pé fica acima do chão em cada ponto (nas rampas). */
  height: (p: Point) => number;
  /** Se há grama (e não asfalto) do lado da pista. */
  grass: (p: Point) => boolean;
  /** A base de concreto avança para o lado da pista, por baixo da beira do asfalto. */
  lip: boolean;
  /** Linha de outra fileira de onde esta se separa: a grama fecha o vão entre as duas. */
  fill?: Point[];
  /** Lado de fora em cada ponto: 1 esquerda, -1 direita, 0 os dois lados são pista (a fileira fica no meio). */
  side: (p: Point) => number;
  /** Meio da barreira como foi desenhada (posto por quem a desenha), para a colisão. */
  drawn?: Point[];
}

/** Uma borda da base de concreto numa emenda. */
interface Edge {
  x: number;
  z: number;
  top: number;
  foot: number;
}

/** Base de concreto sob as peças, onde a fileira fica acima do chão; null se ela é toda no chão. */
function concreteBase(ends: Point[], side: BlockRow['side'], height: BlockRow['height'], grass: BlockRow['grass'], lip: number, ground: (x: number, z: number) => number): BufferGeometry | null {
  // seção em cada emenda, com a direção média das duas peças: as duas bordas e a do piso de grama
  const cuts = ends.map((p, i) => {
    const a = ends[Math.max(0, i - 1)];
    const b = ends[Math.min(ends.length - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [lx, lz] = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
    const s = side(p);
    // `ends` é o meio dos blocos: do lado da pista a base acompanha a face deles, do de fora vai até BASE_OUT
    const inside = OLD_HALF - BASE_IN;
    const both = (inside + BASE_OUT) / 2; // com pista dos dois lados ela fica no meio
    const shift = s * (both - inside) - blockOffset(s);
    const left = both + shift + (s < 0 ? lip : 0);
    const right = both - shift + (s > 0 ? lip : 0);
    const h = height(p);
    const inner = s > 0 ? -right - GRASS_LIP : left + GRASS_LIP;
    // cada borda segue o relevo onde ela está
    const edge = (off: number): Edge => {
      const [x, z] = [p[0] + lx * off, p[1] + lz * off];
      const y = ground(x, z);

      return { x, z, top: y + h - 0.065, foot: y - 0.15 };
    };

    return { s, h, l: edge(left), r: edge(-right), g: grass(p) ? edge(inner) : null };
  });
  const P: number[] = [];
  const U: number[] = [];

  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1];
    const b = cuts[i];

    if (Math.max(a.h, b.h) < 0.05) continue;
    const quad = (u: number, ...c: number[][]): void => {
      P.push(...c[0], ...c[2], ...c[1], ...c[0], ...c[3], ...c[2]);
      for (let k = 0; k < 6; k++) U.push(u, 0.5);
    };
    const top = (e: Edge): number[] => [e.x, e.top, e.z];
    const foot = (e: Edge): number[] => [e.x, e.foot, e.z];

    quad(BASE_U, foot(a.l), foot(b.l), top(b.l), top(a.l));
    quad(BASE_U, foot(b.r), foot(a.r), top(a.r), top(b.r));
    quad(BASE_U, top(a.r), top(a.l), top(b.l), top(b.r));
    if (lip || !a.s || !b.s || !a.g || !b.g) continue;
    if (a.s > 0) quad(GRASS_U, top(a.g), top(a.r), top(b.r), top(b.g));
    else quad(GRASS_U, top(a.l), top(a.g), top(b.g), top(b.l));
  }
  if (!P.length) return null;
  const geo = new BufferGeometry();

  geo.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(U), 2));
  geo.computeVertexNormals();

  return geo;
}

/** Largura do vão (entre os meios das fileiras) até onde `wedge` o fecha; depois dela já há a grama do terreno. */
const WEDGE_MAX = 2;

/** Ponto do trecho a-b mais perto de p. */
function closestOn([ax, az]: Point, [bx, bz]: Point, [x, z]: Point): Point {
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

  return [ax + dx * t, az + dz * t];
}

/** Piso da cor da grama no vão estreito onde duas fileiras elevadas se separam. */
function wedge(line: Point[], other: Point[], height: BlockRow['height'], ground: (x: number, z: number) => number): BufferGeometry | null {
  const P: number[] = [];
  const at = ([x, z]: Point, h: number): number[] => [x, ground(x, z) + h - 0.07, z];
  let last: number[][] | null = null;

  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));

    for (let k = 0; k < n; k++) {
      const p: Point = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      let q = other[0];

      for (let j = 1; j < other.length; j++) {
        const c = closestOn(other[j - 1], other[j], p);

        if (Math.hypot(c[0] - p[0], c[1] - p[1]) < Math.hypot(q[0] - p[0], q[1] - p[1])) q = c;
      }
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) > WEDGE_MAX) {
        last = null;
        continue;
      }
      const h = height(p);
      const cut = [at(p, h), at(q, h)];

      if (last) {
        for (const [u, v, w] of [[last[0], cut[0], cut[1]], [last[0], cut[1], last[1]]]) {
          // com a face para cima
          const up = (v[2] - u[2]) * (w[0] - u[0]) - (v[0] - u[0]) * (w[2] - u[2]);

          P.push(...u, ...(up > 0 ? v : w), ...(up > 0 ? w : v));
        }
      }
      last = cut;
    }
  }
  if (!P.length) return null;
  const geo = new BufferGeometry();

  geo.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(P.map((_, i) => (i % 3 === 1 ? 1 : 0))), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array((P.length / 3) * 2).map((_, i) => (i % 2 ? 0.5 : GRASS_U)), 2));

  return geo;
}

/**
 * Fileiras de barreiras coloridas: barrierWall nas retas e blocos soltos, inteiros, nas curvas,
 * sempre crescendo para o lado de fora. `ground` dá a altura do chão no grupo da pista.
 */
export function buildBlocks(sources: Record<string, Object3D>, rows: BlockRow[], ground: (x: number, z: number) => number): Group {
  const group = new Group();

  // já ficam na altura do chão: o relevo não as entorta
  group.userData.noTerrain = true;

  rows.forEach((row, r) => {
    const { colors, line, height, grass, lip, side, fill } = row;
    const ends = layoutRow(line, {
      offset: (p) => blockOffset(side(p)),
      side,
      lengths: [WALL * SCALE, BLOCK * SCALE],
    });

    row.drawn = ends;
    let geos: BufferGeometry[] = [];
    const base = concreteBase(ends, side, height, grass, lip ? BASE_LIP : 0, ground);

    if (base) geos.push(base);
    const floor = fill && wedge(line, fill, height, ground);

    if (floor) geos.push(floor);
    let material: Material | null = null;
    let color = 0; // cor do próximo bloco no padrão
    let count = 0;

    while (sources[`barrierBlock${colors}${count}`]) count++;

    const flush = (): void => {
      if (!geos.length || !material) return;
      const m = new ThreeMesh(mergeGeometries(geos), material);

      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
      geos = [];
    };

    for (let i = 1; i < ends.length; i++) {
      const [ax, az] = ends[i - 1];
      const len = Math.hypot(ends[i][0] - ax, ends[i][1] - az);
      const dx = (ends[i][0] - ax) / len;
      const dz = (ends[i][1] - az) / len;
      const isWall = len > (WALL * SCALE) / 2;
      const source = sources[`${isWall ? 'barrierWall' : 'barrierBlock'}${colors}${color}`];
      const lift = (i % 2) * LIFT + r * 0.003 - SINK;

      if (!source) {
        console.warn(`Modelo de barreira ausente: ${colors}`);
        continue;
      }
      color = (color + (isWall ? WALL / BLOCK : 1)) % count;

      source.traverse((o) => {
        const mesh = o as Mesh;

        if (!mesh.isMesh) return;
        // todas as fileiras usam a mesma imagem de cores
        material ??= mesh.material as Material;
        const flat = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const { position: pos, normal: nor, uv } = flat.attributes;
        const P = new Float32Array(pos.count * 3);
        const N = new Float32Array(pos.count * 3);

        for (let k = 0; k < pos.count; k++) {
          const along = -pos.getX(k) * SCALE;
          const across = (pos.getZ(k) - THICK / 2) * CROSS;
          // a peça é achatada só na altura e na espessura: a normal inclina ao contrário
          const nx = (-nor.getX(k) * CROSS) / SCALE;
          const nl = Math.hypot(nx, nor.getY(k), nor.getZ(k));
          const n = nx / nl;
          const c = nor.getZ(k) / nl;
          // -X do modelo aponta para (dx, dz) e +Z para (dz, -dx); o pé segue o chão no meio da peça
          const x = ax + dx * along;
          const z = az + dz * along;

          P.set([x + dz * across, ground(x, z) + height([x, z]) + lift + pos.getY(k) * CROSS, z - dx * across], k * 3);
          N.set([dx * n + dz * c, nor.getY(k) / nl, dz * n - dx * c], k * 3);
        }
        const geo = new BufferGeometry();

        geo.setAttribute('position', new BufferAttribute(P, 3));
        geo.setAttribute('normal', new BufferAttribute(N, 3));
        geo.setAttribute('uv', uv.clone());
        geos.push(geo);
      });
      if (geos.length >= CHUNK) flush();
    }
    flush();
  });

  return group;
}

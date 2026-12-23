import type { Material, Mesh, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Group, Mesh as ThreeMesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { layoutRow, type Point } from './Rows';

/** Escala das barreiras (a mesma dos outros modelos do kit). */
const SCALE = 0.7;
/**
 * Modelos (tools/make_blocks.py): barrierWall tem 4 blocos e barrierBlock, 1; os dois têm o mesmo perfil.
 * O número no fim do nome é a cor do primeiro bloco no padrão da fileira.
 */
const WALL = 10;
const BLOCK = 2.5;
const THICK = 1.23;
/** Meia espessura no mapa. */
export const BLOCK_HALF = (THICK / 2) * SCALE;
/** Meia espessura da barreira cinza que elas substituem: a face do lado da pista fica no mesmo lugar. */
const OLD_HALF = 0.25;
/** Quanto o pé entra no chão. */
const SINK = 0.06;
/** Blocos vizinhos se cruzam um pouco nas curvas: um fio de diferença na altura, para as faces de cima não brigarem. */
const LIFT = 0.012;
/** Nos trechos elevados as barreiras ficam sobre uma base de concreto que desce até o chão: folga nas bordas,
 * quanto ela avança para o lado da pista (tapa a fresta nas curvas) e a faixa dela na imagem de cores. */
const BASE_IN = 0.03;
const BASE_LIP = 0.3;
const BASE_U = 0.5 / 8;
/** Peças por malha: cada malha fora da tela não é desenhada. */
const CHUNK = 24;

export interface BlockRow {
  /** Nome do padrão: Blue (azul, azul-claro e branco), Red (vermelho e amarelo) ou White (branco). */
  colors: string;
  line: Point[];
  /** Quanto o pé fica acima do chão em cada ponto (nas rampas). */
  height: (p: Point) => number;
  /** Lado de fora em cada ponto: 1 esquerda, -1 direita, 0 os dois lados são pista (a fileira fica no meio). */
  side: (p: Point) => number;
}

/** Base de concreto sob as peças, onde a fileira fica acima do chão; null se ela é toda no chão. */
function concreteBase(ends: Point[], side: BlockRow['side'], height: BlockRow['height'], ground: (x: number, z: number) => number): BufferGeometry | null {
  // seção em cada emenda, com a direção média das duas peças: [x, z] das duas bordas, topo e pé
  const cuts = ends.map((p, i) => {
    const a = ends[Math.max(0, i - 1)];
    const b = ends[Math.min(ends.length - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [lx, lz] = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
    const s = side(p);
    const half = BLOCK_HALF - BASE_IN;
    const left = half + (s < 0 ? BASE_LIP : 0);
    const right = half + (s > 0 ? BASE_LIP : 0);
    const h = height(p);
    const y = ground(p[0], p[1]);

    return { l: [p[0] + lx * left, p[1] + lz * left], r: [p[0] - lx * right, p[1] - lz * right], h, top: y + h - 0.04, foot: y - 0.15 };
  });
  const P: number[] = [];

  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1];
    const b = cuts[i];

    if (Math.max(a.h, b.h) < 0.05) continue;
    const quad = (...c: number[][]): void => void P.push(...c[0], ...c[2], ...c[1], ...c[0], ...c[3], ...c[2]);
    const at = ([x, z]: number[], y: number): number[] => [x, y, z];

    quad(at(a.l, a.foot), at(b.l, b.foot), at(b.l, b.top), at(a.l, a.top));
    quad(at(b.r, b.foot), at(a.r, a.foot), at(a.r, a.top), at(b.r, b.top));
    quad(at(a.r, a.top), at(a.l, a.top), at(b.l, b.top), at(b.r, b.top));
  }
  if (!P.length) return null;
  const geo = new BufferGeometry();

  geo.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array((P.length / 3) * 2).map((_, i) => (i % 2 ? 0.5 : BASE_U)), 2));
  geo.computeVertexNormals();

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

  rows.forEach(({ colors, line, height, side }, r) => {
    const ends = layoutRow(line, {
      offset: (p) => side(p) * (BLOCK_HALF - OLD_HALF),
      lengths: [WALL * SCALE, BLOCK * SCALE],
    });
    let geos: BufferGeometry[] = [];
    const base = concreteBase(ends, side, height, ground);

    if (base) geos.push(base);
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
          const across = (pos.getZ(k) - THICK / 2) * SCALE;
          const n = -nor.getX(k);
          const c = nor.getZ(k);
          // -X do modelo aponta para (dx, dz) e +Z para (dz, -dx); o pé segue o chão no meio da peça
          const x = ax + dx * along;
          const z = az + dz * along;

          P.set([x + dz * across, ground(x, z) + height([x, z]) + lift + pos.getY(k) * SCALE, z - dx * across], k * 3);
          N.set([dx * n + dz * c, nor.getY(k), dz * n - dx * c], k * 3);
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

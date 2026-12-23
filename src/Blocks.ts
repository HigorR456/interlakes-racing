import type { Material, Mesh, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Group, Mesh as ThreeMesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { layoutRow, type Point } from './Rows';

/** Escala das barreiras (a mesma dos outros modelos do kit). */
const SCALE = 0.7;
/** Modelos (tools/make_blocks.py): barrierWall tem 4 blocos e barrierBlock, 1; os dois têm o mesmo perfil. */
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
/** Peças por malha: cada malha fora da tela não é desenhada. */
const CHUNK = 24;

export interface BlockRow {
  /** Final do nome dos modelos: Blue (branco e azul), Gray (cinza) ou White (branco). */
  colors: string;
  line: Point[];
  /** Quanto o pé fica acima do chão em cada ponto (nas rampas). */
  height: (p: Point) => number;
  /** Lado de fora em cada ponto: 1 esquerda, -1 direita, 0 os dois lados são pista (a fileira fica no meio). */
  side: (p: Point) => number;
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
    let material: Material | null = null;
    let color = 0; // cor do próximo bloco: 0 ou 1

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
      const long = isWall ? WALL : BLOCK;
      const source = sources[isWall ? `barrierWall${colors}` : `barrierBlock${colors}${color}`];
      // barrierWall começa pela cor 0; ao contrário, pela 1
      const flip = isWall && color === 1;
      const lift = (i % 2) * LIFT + r * 0.003 - SINK;

      if (!source) {
        console.warn(`Modelo de barreira ausente: ${colors}`);
        continue;
      }
      if (!isWall) color = 1 - color;

      source.traverse((o) => {
        const mesh = o as Mesh;

        if (!mesh.isMesh) return;
        // todas as fileiras usam a mesma imagem de cores
        material ??= mesh.material as Material;
        const flat = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const { position: pos, normal: nor, uv } = flat.attributes;
        const P = new Float32Array(pos.count * 3);
        const N = new Float32Array(pos.count * 3);
        const s = flip ? -1 : 1;

        for (let k = 0; k < pos.count; k++) {
          const along = (flip ? long + pos.getX(k) : -pos.getX(k)) * SCALE;
          const across = (pos.getZ(k) - THICK / 2) * s * SCALE;
          const n = -nor.getX(k) * s;
          const c = nor.getZ(k) * s;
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

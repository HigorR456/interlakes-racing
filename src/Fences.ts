import type { Material, Mesh, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Group, Mesh as ThreeMesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { layoutRow, type Point } from './Rows';

/** Escala da cerca (a mesma das arquibancadas) e comprimento do modelo fenceStraight (LENGTH em tools/make_fence.py): 4,2 m entre hastes. */
const SCALE = 0.7;
const PANEL = 2.5;
/** Comprimento de cada painel no mapa: todos inteiros, também nas curvas. */
const LENGTH = PANEL * SCALE;
/** Quanto o pé da cerca entra no chão. */
const SINK = 0.06;
/** Painéis por malha: cada malha fora da tela não é desenhada. */
const CHUNK = 32;
/**
 * Cerca (fenceStraight) no chão, encostada do lado de fora de uma linha de barreiras. `line` é o
 * meio dela, em unidades do modelo, com o lado de fora à esquerda de quem a percorre; `ground` dá a
 * altura do chão no grupo da pista e `clearance`, a distância mínima do meio da barreira (que tem 0,25
 * de cada lado) até o meio da cerca. Nas curvas os postes se afastam mais, para os painéis inteiros não
 * passarem por cima da barreira. Com `clearance` 0 a cerca sai do meio da barreira (só em retas). Nas ladeiras o painel acompanha o chão, com as hastes em pé.
 */
export function buildFence(source: Object3D, line: Point[], ground: (x: number, z: number) => number, clearance = 0.45): Group {
  const group = new Group();

  // já fica na altura do chão: o relevo não a entorta
  group.userData.noTerrain = true;
  if (line.length < 2) return group;

  const posts = layoutRow(line, { offset: () => clearance, lengths: [LENGTH] }).map(([x, z]) => [x, ground(x, z) - SINK, z]);

  source.updateMatrixWorld(true);
  source.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh) return;
    const src = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const flat = src.index ? src.toNonIndexed() : src;
    const { position: pos, normal: nor, uv } = flat.attributes;
    const material = mesh.material as Material;
    const isNet = material.transparent;

    for (let c = 0; c < posts.length - 1; c += CHUNK) {
      const geos: BufferGeometry[] = [];

      for (let i = c; i < Math.min(c + CHUNK, posts.length - 1); i++) {
        const a = posts[i];
        const b = posts[i + 1];
        const dx = (b[0] - a[0]) / LENGTH;
        const dz = (b[2] - a[2]) / LENGTH;
        const P: number[] = [];
        const N: number[] = [];
        const U: number[] = [];

        for (let t = 0; t < pos.count; t += 3) {
          // a haste da outra ponta é a primeira do painel seguinte: uma só em cada emenda
          const farPost = !isNet && pos.getX(t) < -PANEL / 2;

          if (farPost && i < posts.length - 2) continue;
          for (let k = t; k < t + 3; k++) {
            const along = -pos.getX(k);
            const across = pos.getZ(k);
            // cada haste fica na vertical, com o pé reto; só a rede inclina
            const slope = isNet ? along / PANEL : farPost ? 1 : 0;
            const n = -nor.getX(k);

            // -X do modelo aponta para (dx, dz) e +Z para (dz, -dx)
            P.push(a[0] + (dx * along + dz * across) * SCALE, a[1] + (b[1] - a[1]) * slope + pos.getY(k) * SCALE, a[2] + (dz * along - dx * across) * SCALE);
            N.push(dx * n + dz * nor.getZ(k), nor.getY(k), dz * n - dx * nor.getZ(k));
            U.push(uv.getX(k), uv.getY(k));
          }
        }
        const geo = new BufferGeometry();

        geo.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
        geo.setAttribute('normal', new BufferAttribute(new Float32Array(N), 3));
        geo.setAttribute('uv', new BufferAttribute(new Float32Array(U), 2));
        geos.push(geo);
      }
      const m = new ThreeMesh(mergeGeometries(geos), material);

      // a sombra da rede sairia como uma parede inteira: só as hastes fazem sombra
      m.castShadow = !isNet;
      m.receiveShadow = !isNet;
      group.add(m);
    }
  });

  return group;
}

import type { Material, Mesh, MeshStandardMaterial, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, FrontSide, Group, Mesh as ThreeMesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Escala da cerca (a mesma das arquibancadas) e medidas do modelo fenceStraight. */
const SCALE = 0.7;
const PANEL = 10;
const HALF_THICK = 0.1725;
/** Quanto os painéis (retos) podem se afastar do meio da barreira nas curvas e ladeiras (unidades do modelo). */
const TOLERANCE = 0.12;
/** Quanto o pé da cerca entra no topo da barreira. */
const SINK = 0.05;
/** Painéis por malha: cada malha fora da tela não é desenhada. */
const CHUNK = 10;

export type PathPoint = [x: number, y: number, z: number];

/** Tira os pontos que ficam a menos de TOLERANCE da linha reta entre os vizinhos (Douglas-Peucker). */
function simplify(path: PathPoint[]): PathPoint[] {
  const a = path[0];
  const b = path[path.length - 1];
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
  let worst = 0;
  let at = -1;

  for (let i = 1; i < path.length - 1; i++) {
    const p = path[i];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / len2));
    const off = Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t, p[2] - a[2] - d[2] * t);

    if (off > worst) {
      worst = off;
      at = i;
    }
  }
  if (worst <= TOLERANCE) return [a, b];

  return [...simplify(path.slice(0, at + 1)).slice(0, -1), ...simplify(path.slice(at))];
}

/**
 * Cerca (fenceStraight) em cima de uma linha de barreiras. `path` é o topo dela, em unidades do
 * modelo. Cada painel é encurtado para caber na curva, sem engrossar os postes nem esticar a tela,
 * e acompanha a ladeira com os postes em pé.
 */
export function buildFence(source: Object3D, path: PathPoint[]): Group {
  const group = new Group();
  const corners = simplify(path);
  const panels: [PathPoint, PathPoint][] = [];

  // o caminho já inclui o relevo
  group.userData.noTerrain = true;

  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1];
    const b = corners[i];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / (PANEL * SCALE) - 0.05);
    const at = (t: number): PathPoint => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

    for (let k = 0; k < Math.max(1, n); k++) panels.push([at(k / Math.max(1, n)), at((k + 1) / Math.max(1, n))]);
  }

  source.updateMatrixWorld(true);
  source.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh) return;
    const src = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const flat = src.index ? src.toNonIndexed() : src;
    const { position: pos, normal: nor, uv } = flat.attributes;
    const count = pos.count;
    const isNet = (mesh.material as Material).transparent;
    let material = mesh.material as MeshStandardMaterial;

    if (isNet) {
      // a tela já tem uma face para cada lado: desenhar as duas de cada vez a deixava mais opaca
      material = material.clone();
      material.side = FrontSide;
    }

    for (let c = 0; c < panels.length; c += CHUNK) {
      const geos = panels.slice(c, c + CHUNK).map(([a, b]) => {
        const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const dx = (b[0] - a[0]) / len;
        const dz = (b[2] - a[2]) / len;
        const long = len / SCALE;
        const P = new Float32Array(count * 3);
        const N = new Float32Array(count * 3);
        const U = new Float32Array(count * 2);

        for (let i = 0; i < count; i++) {
          // o painel vai de x = 0 a x = -10; a metade de lá anda para a frente, com o poste inteiro
          const far = pos.getX(i) < -PANEL / 2;
          const along = -pos.getX(i) - (far ? PANEL - long : 0);
          const across = pos.getZ(i) - HALF_THICK;
          const n = -nor.getX(i);

          // -X do modelo aponta para (dx, dz) e +Z para (dz, -dx)
          P[3 * i] = a[0] + (dx * along + dz * across) * SCALE;
          P[3 * i + 1] = a[1] - SINK + ((b[1] - a[1]) * along) / long + pos.getY(i) * SCALE;
          P[3 * i + 2] = a[2] + (dz * along - dx * across) * SCALE;
          N[3 * i] = dx * n + dz * nor.getZ(i);
          N[3 * i + 1] = nor.getY(i);
          N[3 * i + 2] = dz * n - dx * nor.getZ(i);
          if (uv) {
            U[2 * i] = far ? (uv.getX(i) * long) / PANEL : uv.getX(i);
            U[2 * i + 1] = uv.getY(i);
          }
        }
        const geo = new BufferGeometry();

        geo.setAttribute('position', new BufferAttribute(P, 3));
        geo.setAttribute('normal', new BufferAttribute(N, 3));
        geo.setAttribute('uv', new BufferAttribute(U, 2));

        return geo;
      });
      const m = new ThreeMesh(mergeGeometries(geos), material);

      // a sombra da tela sairia como uma parede inteira: só os postes fazem sombra
      m.castShadow = !isNet;
      m.receiveShadow = !isNet;
      group.add(m);
    }
  });

  return group;
}

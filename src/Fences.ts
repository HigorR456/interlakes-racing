import type { Material, Mesh, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Group, Mesh as ThreeMesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Escala da cerca (a mesma das arquibancadas) e comprimento do modelo fenceStraight (tools/make_fence.py). */
const SCALE = 0.7;
const PANEL = 10;
/** Comprimento de cada painel no mapa: todos inteiros, também nas curvas. */
const LENGTH = PANEL * SCALE;
/** Distância mínima do meio da barreira até o meio da cerca (a barreira tem 0,25 de cada lado). */
const CLEARANCE = 0.45;
/** Quanto o pé da cerca entra no chão. */
const SINK = 0.12;
/** Painéis por malha: cada malha fora da tela não é desenhada. */
const CHUNK = 8;
/** Distância entre os pontos da linha da barreira nas contas. */
const STEP = 0.5;

type Point = [x: number, z: number];

/** Pontos da linha a cada STEP, com a direção de fora (à esquerda de quem anda por ela) em cada um. */
function resample(line: Point[]): { at: Point[]; out: Point[] } {
  const at: Point[] = [];
  let left = 0;

  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1];
    const dx = line[i][0] - ax;
    const dz = line[i][1] - az;
    const len = Math.hypot(dx, dz);
    let d = left;

    for (; d < len; d += STEP) at.push([ax + (dx * d) / len, az + (dz * d) / len]);
    left = d - len;
  }

  const out = at.map((_, i): Point => {
    const a = at[Math.max(0, i - 3)];
    const b = at[Math.min(at.length - 1, i + 3)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);

    return [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
  });

  return { at, out };
}

/**
 * Onde ficam os postes: uma fileira de painéis inteiros do lado de fora da barreira. Um painel reto
 * corta a curva por dentro, então ali os postes se afastam da barreira só o bastante para o meio do
 * painel não passar por cima dela.
 */
function layoutPosts(line: Point[]): Point[] {
  const { at, out } = resample(line);
  const offset = new Float64Array(at.length).fill(CLEARANCE);
  /** Ponto da cerca na posição `u` (índice fracionário) da linha. */
  const point = (u: number): Point => {
    const i = Math.min(at.length - 2, Math.floor(u));
    const t = u - i;
    const p = (k: number, c: 0 | 1): number => at[k][c] + out[k][c] * offset[k];

    return [p(i, 0) * (1 - t) + p(i + 1, 0) * t, p(i, 1) * (1 - t) + p(i + 1, 1) * t];
  };
  let posts: Point[] = [];

  for (let round = 0; round < 80; round++) {
    const us = [0];

    posts = [point(0)];
    for (;;) {
      const a = posts[posts.length - 1];
      const far = (u: number): boolean => {
        const p = point(u);

        return Math.hypot(p[0] - a[0], p[1] - a[1]) >= LENGTH;
      };
      let hi = us[us.length - 1] + 1;

      while (hi < at.length - 1 && !far(hi)) hi++;
      if (hi >= at.length - 1) break;
      let lo = hi - 1;

      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;

        if (far(mid)) hi = mid;
        else lo = mid;
      }
      us.push(hi);
      posts.push(point(hi));
    }

    let ok = true;

    for (let i = 1; i < posts.length; i++) {
      const [ax, az] = posts[i - 1];
      const nx = (posts[i][1] - az) / LENGTH;
      const nz = -(posts[i][0] - ax) / LENGTH;
      let lack = 0;

      for (let k = Math.ceil(us[i - 1]); k <= us[i]; k++) lack = Math.max(lack, CLEARANCE + (at[k][0] - ax) * nx + (at[k][1] - az) * nz);
      if (lack < 0.02) continue;
      ok = false;
      // afasta os dois postes do painel, sumindo aos poucos dos lados
      const fade = LENGTH / STEP / 2;

      for (let k = 0; k < at.length; k++) {
        const d = Math.max(us[i - 1] - k, k - us[i], 0);

        if (d < fade) offset[k] += lack * 0.5 * (1 - d / fade);
      }
    }
    if (ok) return posts;
  }
  console.warn('A cerca não coube toda por fora da barreira.');

  return posts;
}

/**
 * Cerca (fenceStraight) no chão, encostada do lado de fora de uma linha de barreiras. `line` é o
 * meio dela, em unidades do modelo, com o lado de fora à esquerda de quem a percorre; `ground` dá a
 * altura do chão no grupo da pista. Nas ladeiras o painel acompanha o chão, com as hastes em pé.
 */
export function buildFence(source: Object3D, line: Point[], ground: (x: number, z: number) => number): Group {
  const group = new Group();

  // já fica na altura do chão: o relevo não a entorta
  group.userData.noTerrain = true;
  if (line.length < 2) return group;

  const posts = layoutPosts(line).map(([x, z]) => [x, ground(x, z) - SINK, z]);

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
  group.userData.posts = posts;

  return group;
}

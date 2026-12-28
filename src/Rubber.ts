import type { Mesh, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';

import type { BuiltTrack } from './Track';

/**
 * Onde a borracha fica no asfalto. A partir do eixo da pista acha o traçado (o caminho de curvatura
 * mais suave), a velocidade ao longo dele e, daí, as freadas e as curvas. Cada vértice da pista
 * recebe isso no atributo `road`; quem desenha é o shader de Surfaces.ts, sem malha nem textura a mais.
 *
 * Tudo em unidades do mundo.
 */

/** Distância entre os pontos do traçado nas contas. */
const STEP = 3;
/** O traçado chega até esta distância da beira do asfalto. */
const EDGE = 0.55;
/** Aceleração de lado, freada e retomada (só a proporção entre elas e a velocidade máxima importa). */
const GRIP = 22;
const BRAKE = 13;
const THROTTLE = 6;
const TOP_SPEED = 15;
/** Comprimento do desenho das marcas (Surfaces.ts): a volta tem um número inteiro deles, para emendar. */
export const SKID_LENGTH = 9;
/** Lado dos quadrados da busca do ponto mais próximo do eixo. */
const CELL = 6;

type Path = BuiltTrack['path'];

interface Line {
  /** Distância do traçado até o eixo (esquerda positiva), força da freada e das curvas (0 a 1), em cada ponto do eixo. */
  offset: Float32Array;
  brake: Float32Array;
  corner: Float32Array;
}

/** Média de cada valor com os `r` vizinhos de cada lado, numa volta fechada. */
function blur(a: Float32Array, r: number): Float32Array {
  const n = a.length;

  return a.map((_, i) => {
    let sum = 0;

    for (let k = -r; k <= r; k++) sum += a[(i + k + n) % n];

    return sum / (2 * r + 1);
  });
}

/** Traçado, freadas e curvas em cada ponto do eixo. */
function racingLine(path: Path, along: Float32Array, length: number, halfWidth: number): Line {
  const n = Math.round(length / STEP);
  const ds = length / n;
  const cx = new Float32Array(n);
  const cz = new Float32Array(n);

  // pontos do eixo a distâncias iguais
  for (let i = 0, j = 0; i < n; i++) {
    while (j < path.length - 1 && along[j + 1] <= i * ds) j++;
    const a = path[j];
    const b = path[(j + 1) % path.length];
    const t = (i * ds - along[j]) / ((j + 1 < path.length ? along[j + 1] : length) - along[j]);

    cx[i] = a.x + (b.x - a.x) * t;
    cz[i] = a.z + (b.z - a.z) * t;
  }

  const lx = new Float32Array(n);
  const lz = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n;
    const b = (i + 1) % n;
    const len = Math.hypot(cx[b] - cx[a], cz[b] - cz[a]) || 1;

    // esquerda de quem dirige
    lx[i] = (cz[b] - cz[a]) / len;
    lz[i] = -(cx[b] - cx[a]) / len;
  }

  // cada ponto escorrega de lado até a soma das curvaturas ficar a menor possível
  const off = new Float32Array(n);
  const ex = new Float32Array(n);
  const ez = new Float32Array(n);
  const limit = halfWidth - EDGE;

  for (let round = 0; round < 2500; round++) {
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n;
      const b = (i + 1) % n;

      ex[i] = cx[a] + lx[a] * off[a] + cx[b] + lx[b] * off[b] - 2 * (cx[i] + lx[i] * off[i]);
      ez[i] = cz[a] + lz[a] * off[a] + cz[b] + lz[b] * off[b] - 2 * (cz[i] + lz[i] * off[i]);
    }
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n;
      const b = (i + 1) % n;
      const push = (ex[a] + ex[b] - 2 * ex[i]) * lx[i] + (ez[a] + ez[b] - 2 * ez[i]) * lz[i];

      off[i] = Math.max(-limit, Math.min(limit, off[i] - 0.1 * push));
    }
  }

  // velocidade: a que a curva deixa, depois limitada pela retomada e, de trás para a frente, pela freada
  const speed = new Float32Array(n);
  const corner = new Float32Array(n);
  const brake = new Float32Array(n);

  for (let i = 0; i < n; i++) speed[i] = Math.min(TOP_SPEED, Math.sqrt((GRIP * ds * ds) / (Math.hypot(ex[i], ez[i]) || 1e-6)));
  for (let i = 0; i < 2 * n; i++) speed[(i + 1) % n] = Math.min(speed[(i + 1) % n], Math.sqrt(speed[i % n] ** 2 + 2 * THROTTLE * ds));
  for (let i = 2 * n; i > 0; i--) speed[(i - 1) % n] = Math.min(speed[(i - 1) % n], Math.sqrt(speed[i % n] ** 2 + 2 * BRAKE * ds));
  for (let i = 0; i < n; i++) {
    const slow = (speed[i] ** 2 - speed[(i + 1) % n] ** 2) / (2 * ds);
    const side = (speed[i] ** 2 * Math.hypot(ex[i], ez[i])) / (ds * ds);

    brake[i] = Math.max(0, Math.min(1, slow / BRAKE));
    corner[i] = Math.max(0, Math.min(1, side / GRIP));
  }

  // de volta aos pontos do eixo
  const at = (a: Float32Array) =>
    Float32Array.from(along, (s) => {
      const u = s / ds;
      const i = Math.floor(u);

      return a[i % n] + (a[(i + 1) % n] - a[i % n]) * (u - i);
    });

  return { offset: at(off), brake: at(blur(brake, 2)), corner: at(blur(corner, 2)) };
}

/**
 * Põe o atributo `road` nas malhas de `root` que `isRoad` aceita: distância até o traçado (esquerda
 * positiva), distância desde a largada, freada e curva. Chame depois do relevo.
 */
export function layRubber(root: Object3D, path: Path, halfWidth: number, isRoad: (mesh: Mesh) => boolean): void {
  const n = path.length;
  const along = new Float32Array(n);
  let length = 0;

  for (let i = 0; i < n; i++) {
    const b = path[(i + 1) % n];

    along[i] = length;
    length += Math.hypot(b.x - path[i].x, b.z - path[i].z);
  }

  const line = racingLine(path, along, length, halfWidth);
  const stretch = (Math.round(length / SKID_LENGTH) * SKID_LENGTH) / length;
  // para cada quadrado do mapa, os trechos do eixo que passam nele ou num vizinho
  const cells = new Map<number, number[]>();
  const cellAt = (x: number, z: number): number => (Math.floor(x / CELL) + 1000) * 4096 + Math.floor(z / CELL) + 1000;

  path.forEach((p, i) => {
    for (let dx = -CELL; dx <= CELL; dx += CELL) {
      for (let dz = -CELL; dz <= CELL; dz += CELL) {
        const key = cellAt(p.x + dx, p.z + dz);

        if (!cells.has(key)) cells.set(key, []);
        cells.get(key)!.push(i);
      }
    }
  });

  const p = new Vector3();

  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh || !isRoad(mesh)) return;
    const pos = mesh.geometry.attributes.position;
    const road = new Float32Array(pos.count * 4);

    mesh.geometry.computeBoundingSphere();
    // a peça que passa pela largada não pode misturar o começo com o fim da volta
    const small = mesh.geometry.boundingSphere!.radius < length / 8;
    let first = -1;
    const known = new Map<string, number>();

    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      // os vértices vêm repetidos, um por triângulo
      const key = `${p.x},${p.z}`;
      const same = known.get(key);

      if (same !== undefined) {
        road.copyWithin(4 * i, 4 * same, 4 * same + 4);
        continue;
      }
      known.set(key, i);
      let best = Infinity;
      let lat = 99;
      let s = 0;
      let j = 0;
      let t = 0;

      for (const k of cells.get(cellAt(p.x, p.z)) ?? []) {
        const a = path[k];
        const b = path[(k + 1) % n];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len2 = dx * dx + dz * dz || 1;
        const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2));
        const ox = p.x - a.x - dx * u;
        const oz = p.z - a.z - dz * u;
        const d = ox * ox + oz * oz;

        if (d >= best) continue;
        best = d;
        lat = Math.sign(ox * dz - oz * dx) * Math.sqrt(d);
        s = along[k] + Math.sqrt(len2) * u;
        j = k;
        t = u;
      }
      const mix = (a: Float32Array): number => a[j] + (a[(j + 1) % n] - a[j]) * t;

      if (small && first < 0) first = s;
      if (small && s - first > length / 2) s -= length;
      else if (small && first - s > length / 2) s += length;
      road.set([lat - mix(line.offset), s * stretch, mix(line.brake), mix(line.corner)], 4 * i);
    }

    // peças iguais dividem a geometria: cada uma ganha a sua, com os outros dados em comum
    const own = new BufferGeometry();

    for (const [name, a] of Object.entries(mesh.geometry.attributes)) own.setAttribute(name, a);
    own.setAttribute('road', new BufferAttribute(road, 4));
    own.setIndex(mesh.geometry.index);
    for (const g of mesh.geometry.groups) own.addGroup(g.start, g.count, g.materialIndex);
    own.boundingSphere = mesh.geometry.boundingSphere;
    mesh.geometry = own;
  });
}

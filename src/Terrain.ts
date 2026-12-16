import type { Mesh, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Matrix4 } from 'three';

import terrainData from './terrain.json';

/**
 * Relevo do chão: a baixada em volta dos lagos, em src/terrain.json (gerado por
 * tools/design_terrain.py). Uma grade de alturas em unidades do modelo, negativas na baixada;
 * fora dela o chão fica na altura 0. O trecho elevado e as rampas ficam fora do relevo.
 *
 * Tudo o que está no chão segue o relevo: as peças da pista, a grama, as árvores e as barreiras
 * são subdivididas e deformadas (`applyTerrain`); os lagos descem inteiros até a altura da água.
 */
const T = terrainData as { x0: number; z0: number; step: number; lakes: Record<string, number>; h: number[][] };

const NX = T.h[0].length;
const NZ = T.h.length;
const H = new Float32Array(NX * NZ);

T.h.forEach((row, iz) => row.forEach((v, ix) => (H[iz * NX + ix] = v)));

/** Escala da pista (modelo -> mundo). Igual a GRID_SCALE em Track.ts. */
const S = 0.75;

/** Retângulo da grade, em unidades do modelo. */
export const TERRAIN_RECT = {
  minX: T.x0,
  minZ: T.z0,
  maxX: T.x0 + (NX - 1) * T.step,
  maxZ: T.z0 + (NZ - 1) * T.step,
};

/** Altura da água de cada lago (unidades do modelo). */
export const LAKE_LEVELS: Record<string, number> = T.lakes;

/** Altura do chão (unidades do modelo) no ponto (x, z) do modelo; 0 fora da grade. */
export function terrainHeight(x: number, z: number): number {
  const fx = (x - T.x0) / T.step;
  const fz = (z - T.z0) / T.step;

  if (fx <= 0 || fz <= 0 || fx >= NX - 1 || fz >= NZ - 1) return 0;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;
  const i = iz * NX + ix;

  return (H[i] * (1 - u) + H[i + 1] * u) * (1 - v) + (H[i + NX] * (1 - u) + H[i + NX + 1] * u) * v;
}

/** Altura do chão em coordenadas do mundo (a mesma grade, na escala da pista). */
export function terrainHeightWorld(x: number, z: number): number {
  return terrainHeight(x / S, z / S) * S;
}

/** Verdadeiro se o retângulo (unidades do modelo) encosta na parte da grade com relevo. */
function touchesTerrain(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
  const ix0 = Math.max(0, Math.floor((minX - T.x0) / T.step));
  const ix1 = Math.min(NX - 1, Math.ceil((maxX - T.x0) / T.step));
  const iz0 = Math.max(0, Math.floor((minZ - T.z0) / T.step));
  const iz1 = Math.min(NZ - 1, Math.ceil((maxZ - T.z0) / T.step));

  for (let iz = iz0; iz <= iz1; iz++) {
    for (let ix = ix0; ix <= ix1; ix++) if (H[iz * NX + ix] !== 0) return true;
  }

  return false;
}

/**
 * Subdivide os triângulos que tocam a baixada até nenhuma aresta passar de `maxEdge` na
 * horizontal (o relevo só muda com x e z, então troncos e muros não precisam ser picados).
 * Sem frestas: cada aresta é cortada em 2^k pedaços iguais, com k tirado só do comprimento dela,
 * e o triângulo é partido ao meio pela aresta que ainda tem mais pedaços até nenhuma ter mais de
 * um. Dois triângulos vizinhos cortam a aresta comum nos mesmos pontos, qualquer que seja a ordem.
 * Todos os atributos (posição, normal, uv, ...) são interpolados.
 */
function subdivide(geo: BufferGeometry, maxEdge: number): BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position;
  const names = Object.keys(g.attributes);
  const attrs = names.map((n) => g.attributes[n] as BufferAttribute);
  const out: number[][] = names.map(() => []);
  const outPos = out[names.indexOf('position')];
  // onde começa a saída de cada triângulo (para refazer os grupos de material)
  const start: number[] = [];

  for (let t = 0; t < pos.count; t += 3) {
    start.push(outPos.length / 3);
    const a = t;
    const b = t + 1;
    const c = t + 2;
    const emit = (w: number[]): void => {
      attrs.forEach((attr, k) => {
        for (let d = 0; d < attr.itemSize; d++) {
          out[k].push(attr.getComponent(a, d) * w[0] + attr.getComponent(b, d) * w[1] + attr.getComponent(c, d) * w[2]);
        }
      });
    };
    const x0 = Math.min(pos.getX(a), pos.getX(b), pos.getX(c));
    const x1 = Math.max(pos.getX(a), pos.getX(b), pos.getX(c));
    const z0 = Math.min(pos.getZ(a), pos.getZ(b), pos.getZ(c));
    const z1 = Math.max(pos.getZ(a), pos.getZ(b), pos.getZ(c));

    // triângulo fora da baixada: fica como está
    if (!touchesTerrain(x0, z0, x1, z1)) {
      emit([1, 0, 0]);
      emit([0, 1, 0]);
      emit([0, 0, 1]);
      continue;
    }

    // posição horizontal de um ponto dado pelos pesos (a, b, c)
    const xz = (w: number[]): [number, number] => [
      pos.getX(a) * w[0] + pos.getX(b) * w[1] + pos.getX(c) * w[2],
      pos.getZ(a) * w[0] + pos.getZ(b) * w[1] + pos.getZ(c) * w[2],
    ];
    const pieces = (p: number[], q: number[]): number => {
      const [px, pz] = xz(p);
      const [qx, qz] = xz(q);
      const l = Math.hypot(px - qx, pz - qz);

      return l <= maxEdge ? 1 : 2 ** Math.ceil(Math.log2(l / maxEdge) - 1e-9);
    };
    const mid = (p: number[], q: number[]): number[] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
    const split = (p: number[], q: number[], r: number[], depth: number): void => {
      const n = [pieces(p, q), pieces(q, r), pieces(r, p)];
      const m = Math.max(...n);

      if (m === 1 || depth > 24) {
        emit(p);
        emit(q);
        emit(r);

        return;
      }
      // parte pela aresta com mais pedaços, mantendo a orientação do triângulo
      if (n[0] === m) {
        const s = mid(p, q);

        split(p, s, r, depth + 1);
        split(s, q, r, depth + 1);
      } else if (n[1] === m) {
        const s = mid(q, r);

        split(p, q, s, depth + 1);
        split(p, s, r, depth + 1);
      } else {
        const s = mid(r, p);

        split(p, q, s, depth + 1);
        split(s, q, r, depth + 1);
      }
    };

    split([1, 0, 0], [0, 1, 0], [0, 0, 1], 0);
  }

  start.push(outPos.length / 3);
  const res = new BufferGeometry();

  names.forEach((n, k) => {
    const src = g.attributes[n] as BufferAttribute;

    res.setAttribute(n, new BufferAttribute(new Float32Array(out[k]), src.itemSize, src.normalized));
  });
  for (const grp of g.groups) {
    const s0 = start[grp.start / 3];
    const s1 = start[Math.min((grp.start + grp.count) / 3, start.length - 1)];

    res.addGroup(s0, s1 - s0, grp.materialIndex);
  }

  return res;
}

/** Sobe ou desce cada vértice pela altura do chão e inclina a normal junto (coordenadas de `root`). */
function displace(geo: BufferGeometry, height: (x: number, z: number) => number): void {
  const pos = geo.attributes.position as BufferAttribute;
  const nor = geo.attributes.normal as BufferAttribute | undefined;
  const e = 0.25;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = height(x, z);
    const dx = (height(x + e, z) - height(x - e, z)) / (2 * e);
    const dz = (height(x, z + e) - height(x, z - e)) / (2 * e);

    if (h === 0 && dx === 0 && dz === 0) continue;
    pos.setY(i, pos.getY(i) + h);
    if (nor) {
      // superfície y + h(x, z): a normal se transforma pela inversa transposta da deformação
      const ny = nor.getY(i);
      const nx = nor.getX(i) - dx * ny;
      const nz = nor.getZ(i) - dz * ny;
      const l = Math.hypot(nx, ny, nz) || 1;

      nor.setXYZ(i, nx / l, ny / l, nz / l);
    }
  }
  pos.needsUpdate = true;
  if (nor) nor.needsUpdate = true;
}

const _m = new Matrix4();
const _inv = new Matrix4();

/**
 * Deforma pelo relevo as malhas dentro de `root` (o grupo da pista, em unidades do modelo). Cada
 * malha que encosta na baixada ganha geometria própria, já no espaço de `root` (subdividida e
 * deformada), e passa a ser filha direta dele. Objetos com `userData.noTerrain` ficam de fora;
 * `userData.terrainEdge` troca o tamanho máximo das arestas (a decoração, longe do asfalto, pode
 * ser mais grossa).
 */
export function applyTerrain(root: Object3D, maxEdge = 1.35): void {
  root.updateMatrixWorld(true);
  _inv.copy(root.matrixWorld).invert();

  const meshes: [Mesh, number][] = [];

  root.traverse((o) => {
    let skip = false;
    let edge = maxEdge;

    for (let p: Object3D | null = o; p && p !== root; p = p.parent) {
      if (p.userData.noTerrain) skip = true;
      if (p.userData.terrainEdge) edge = p.userData.terrainEdge;
    }
    if (!skip && (o as Mesh).isMesh) meshes.push([o as Mesh, edge]);
  });

  for (const [mesh, edge] of meshes) {
    _m.multiplyMatrices(_inv, mesh.matrixWorld);
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!.clone().applyMatrix4(_m);

    if (!touchesTerrain(box.min.x - 1, box.min.z - 1, box.max.x + 1, box.max.z + 1)) continue;

    const geo = mesh.geometry.clone();

    geo.applyMatrix4(_m);
    const fine = subdivide(geo, edge);

    displace(fine, terrainHeight);
    fine.computeBoundingBox();
    fine.computeBoundingSphere();
    mesh.geometry = fine;
    root.add(mesh);
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.set(1, 1, 1);
    mesh.updateMatrix();
  }
}

/** Grade do chão com relevo em coordenadas do mundo, com o topo em `y` (piso físico e grama). */
export function terrainGrid(y: number): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz < NZ; iz++) {
    for (let ix = 0; ix < NX; ix++) {
      positions.push((T.x0 + ix * T.step) * S, y + H[iz * NX + ix] * S, (T.z0 + iz * T.step) * S);
    }
  }
  for (let iz = 0; iz < NZ - 1; iz++) {
    for (let ix = 0; ix < NX - 1; ix++) {
      const a = iz * NX + ix;

      // face para cima (anti-horário visto de cima)
      indices.push(a, a + NX, a + 1, a + 1, a + NX, a + NX + 1);
    }
  }

  return { positions, indices };
}

/** Retângulo da grade em coordenadas do mundo. */
export const TERRAIN_RECT_WORLD = {
  minX: TERRAIN_RECT.minX * S,
  minZ: TERRAIN_RECT.minZ * S,
  maxX: TERRAIN_RECT.maxX * S,
  maxZ: TERRAIN_RECT.maxZ * S,
};

/** Os quatro retângulos (mundo) que, com a grade, cobrem `outer` sem se sobrepor. */
export function aroundTerrain(outer: { minX: number; maxX: number; minZ: number; maxZ: number }) {
  const r = TERRAIN_RECT_WORLD;

  return [
    { minX: outer.minX, maxX: outer.maxX, minZ: outer.minZ, maxZ: r.minZ },
    { minX: outer.minX, maxX: outer.maxX, minZ: r.maxZ, maxZ: outer.maxZ },
    { minX: outer.minX, maxX: r.minX, minZ: r.minZ, maxZ: r.maxZ },
    { minX: r.maxX, maxX: outer.maxX, minZ: r.minZ, maxZ: r.maxZ },
  ].filter((q) => q.maxX > q.minX && q.maxZ > q.minZ);
}

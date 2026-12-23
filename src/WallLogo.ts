import type { Texture } from 'three';
import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial } from 'three';

import { BLOCK_HALF, blockOffset, type BlockRow } from './Blocks';

/**
 * Logo do jogo pintado no muro de concreto da rampa que sobe para a reta principal, do lado do "W".
 * Em unidades do modelo: ponto do muro onde fica o meio do logo, e o comprimento dele (a altura sai da imagem).
 */
const AT: [number, number] = [41.5, 78];
const LENGTH = 12;
/** Quanto o logo fica à frente do concreto. */
const GAP = 0.03;
const STEP = 0.5;

/** Faixa que acompanha o muro. `foot` dá o pé dos blocos (o alto do muro) e `ground`, a grama ao lado dele. */
export function buildWallLogo(
  texture: Texture,
  rows: BlockRow[],
  foot: (row: BlockRow, x: number, z: number) => number,
  ground: (x: number, z: number) => number,
): Mesh {
  // a fileira em cima do muro e o trecho dela mais perto de AT
  let row = rows[0];
  let at = 0;
  let min = Infinity;

  for (const r of rows) {
    r.line.forEach(([x, z], i) => {
      const d = Math.hypot(x - AT[0], z - AT[1]);

      if (d < min) [min, row, at] = [d, r, i];
    });
  }
  const { line } = row;
  /** Ponto da linha a `d` do meio do logo, com a direção dela. */
  const walk = (d: number): { x: number; z: number; dx: number; dz: number } => {
    const way = Math.sign(d) || 1;
    let left = Math.abs(d);

    for (let i = at; line[i + way]; i += way) {
      const len = Math.hypot(line[i + way][0] - line[i][0], line[i + way][1] - line[i][1]) || 1e-9;
      const dx = (line[i + way][0] - line[i][0]) / len;
      const dz = (line[i + way][1] - line[i][1]) / len;

      if (left <= len) return { x: line[i][0] + dx * left, z: line[i][1] + dz * left, dx: dx * way, dz: dz * way };
      left -= len;
    }

    return { x: line[at][0], z: line[at][1], dx: 1, dz: 0 };
  };
  const image = texture.image as { width: number; height: number };
  const height = (LENGTH * image.height) / image.width;
  const off = blockOffset(1) + BLOCK_HALF + GAP;
  const n = Math.round(LENGTH / STEP);
  const cuts = Array.from({ length: n + 1 }, (_, i) => {
    const { x, z, dx, dz } = walk((i / n - 0.5) * LENGTH);
    // a esquerda de quem anda para (dx, dz) é (dz, -dx): o lado da grama
    const [px, pz] = [x + dz * off, z - dx * off];

    return { x: px, z: pz, mid: (foot(row, x, z) + ground(px + dz * 0.3, pz - dx * 0.3)) / 2 };
  });
  // sobe em linha reta, no meio da altura do muro
  const mean = cuts.reduce((a, c) => a + c.mid, 0) / cuts.length;
  let slope = 0;
  let square = 0;

  cuts.forEach((c, i) => {
    const t = i / n - 0.5;

    slope += t * (c.mid - mean);
    square += t * t;
  });
  const P: number[] = [];
  const U: number[] = [];
  const I: number[] = [];

  cuts.forEach((c, i) => {
    const y = mean + (slope / square) * (i / n - 0.5);

    P.push(c.x, y - height / 2, c.z, c.x, y + height / 2, c.z);
    // quem olha da grama vê a linha andar da direita para a esquerda
    U.push(1 - i / n, 0, 1 - i / n, 1);
    if (i) I.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i, 2 * i - 1, 2 * i + 1);
  });
  const geo = new BufferGeometry();

  geo.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(U), 2));
  geo.setIndex(I);
  geo.computeVertexNormals();
  texture.anisotropy = 8;
  const mesh = new Mesh(
    geo,
    new MeshStandardMaterial({ map: texture, transparent: true, depthWrite: false, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }),
  );

  mesh.name = 'wall-logo';
  mesh.receiveShadow = true;
  // já fica na altura certa: o relevo não o entorta
  mesh.userData.noTerrain = true;

  return mesh;
}

import type { Texture } from 'three';
import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial } from 'three';

import { BLOCK_HALF, blockOffset, type BlockRow } from './Blocks';

/**
 * Logo do jogo pintado no muro de concreto da rampa que sobe para a reta principal, do lado do "W".
 * AT: ponto do muro (unidades do modelo) onde fica o meio do logo.
 */
const AT: [number, number] = [42.1, 85];
/**
 * Faixa da imagem (frações da altura, de cima para baixo) que ocupa o muro do alto até a grama: só o bastante
 * para o nome e as listras caberem inteiros; o capacete é cortado em cima e embaixo. Uma faixa menor deixa o logo maior.
 */
const TOP = 0.22;
const BOTTOM = 0.79;
/** Folga até o pé dos blocos, no alto, e quanto a faixa entra na grama. */
const TOP_GAP = 0.08;
const SINK = 0.05;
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
  const off = blockOffset(1) + BLOCK_HALF + GAP;
  /** Seção do muro a `d` do meio do logo: o ponto da face e as alturas do logo ali, embaixo e em cima. */
  const cut = (d: number): { x: number; z: number; low: number; high: number } => {
    const { x, z, dx, dz } = walk(d);
    // a esquerda de quem anda para (dx, dz) é (dz, -dx): o lado da grama
    const [px, pz] = [x + dz * off, z - dx * off];

    return { x: px, z: pz, low: ground(px + dz * 0.3, pz - dx * 0.3) - SINK, high: foot(row, x, z) - TOP_GAP };
  };
  const image = texture.image as { width: number; height: number };
  const middle = cut(0);
  // o comprimento mantém a proporção da imagem na altura do muro
  const length = (((middle.high - middle.low) / (BOTTOM - TOP)) * image.width) / image.height;
  const n = Math.round(length / STEP);
  const cuts = Array.from({ length: n + 1 }, (_, i) => cut((i / n - 0.5) * length));
  const P: number[] = [];
  const U: number[] = [];
  const I: number[] = [];

  cuts.forEach((c, i) => {
    P.push(c.x, c.low, c.z, c.x, c.high, c.z);
    // quem olha da grama vê a linha andar da direita para a esquerda
    U.push(1 - i / n, 1 - BOTTOM, 1 - i / n, 1 - TOP);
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

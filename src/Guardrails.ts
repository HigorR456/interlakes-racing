import type { Material } from 'three';
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial } from 'three';

import type { BlockRow } from './Blocks';
import { type Point, resample } from './Rows';
import { finish } from './Surfaces';

/**
 * Guardrails: duas lâminas em W, uma em cima da outra, presas em postes. São desenhados por código,
 * seguindo a linha da barreira (as peças retas do kit quebrariam nas curvas). Medidas em unidades do
 * modelo (1 m = 0,413). A altura é a dos blocos (BLOCK_TOP), que as placas de Props.ts usam.
 */
const COLOR = '#b9bec6';
/** Altura da beira de baixo de cada lâmina, altura dela e quanto o W avança. */
const BEAMS = [0.13, 0.305];
const BEAM_HEIGHT = 0.14;
const BEAM_DEPTH = 0.045;
/** Seção da lâmina, de cima para baixo: quanto avança para a pista e a altura (frações de BEAM_DEPTH e BEAM_HEIGHT). */
const PROFILE: [number, number][] = [
  [0.1, 1],
  [1, 0.84],
  [1, 0.7],
  [0.05, 0.56],
  [0.05, 0.44],
  [1, 0.3],
  [1, 0.16],
  [0.1, 0],
];
/** Postes: meia largura, altura, distância entre eles (2 m) e quanto entram no chão. */
const POST_HALF = 0.032;
const POST_TOP = 0.455;
const POST_EVERY = 0.83;
const POST_SINK = 0.15;
/** Do meio do poste até o fundo da lâmina (com o calço). */
const SPACER = 0.055;
/** Do meio dos postes até a face das lâminas. */
export const RAIL_HALF = SPACER + BEAM_DEPTH;
/** Do meio da linha até a face do lado da pista: a do muro que segura o carro. */
const FACE = 0.25;
/** Desvio máximo (de lado e na altura) para pular pontos nos trechos retos, e o maior trecho sem ponto. */
const TOLERANCE = 0.006;
const LONGEST = 5;
/** Comprimento de cada malha: as que ficam fora da tela não são desenhadas. */
const CHUNK = 40;

interface Station {
  x: number;
  y: number;
  z: number;
  /** Direção da esquerda de quem anda pela linha. */
  lx: number;
  lz: number;
  side: number;
}

let steel: Material | null = null;

function material(): Material {
  if (!steel) {
    const m = new MeshStandardMaterial({ color: COLOR, side: DoubleSide });

    finish(m, 'metal');
    steel = m;
  }

  return steel;
}

/** Pontos do meio dos postes ao longo da linha. */
function stations({ line, side, height }: BlockRow, ground: (x: number, z: number) => number): Station[] {
  const { at, left } = resample(line);
  const out = at.map((p, i): Station => {
    const s = side(p);
    const off = -s * (FACE - RAIL_HALF);
    const [lx, lz] = left[i];
    const [x, z] = [p[0] + lx * off, p[1] + lz * off];

    return { x, y: ground(x, z) + height(p), z, lx, lz, side: s };
  });
  // alisa a linha e a altura, que vêm em degraus pequenos
  for (let round = 0; round < 2; round++) {
    const old = out.map((s) => ({ ...s }));

    for (let i = 1; i < out.length - 1; i++) {
      for (const k of ['x', 'y', 'z'] as const) out[i][k] = (old[i - 1][k] + 2 * old[i][k] + old[i + 1][k]) / 4;
    }
  }

  return out;
}

/** Índices dos pontos que bastam para desenhar a lâmina. */
function simplify(pts: Station[]): number[] {
  const keep = [0];

  for (let i = 0; i < pts.length - 1; ) {
    let j = i + 1;

    while (j + 1 < pts.length && Math.hypot(pts[j + 1].x - pts[i].x, pts[j + 1].z - pts[i].z) < LONGEST) {
      const [a, b] = [pts[i], pts[j + 1]];
      const fits = pts.slice(i + 1, j + 1).every((p, k) => {
        const t = (k + 1) / (j + 1 - i);

        return Math.hypot(a.x + (b.x - a.x) * t - p.x, a.y + (b.y - a.y) * t - p.y, a.z + (b.z - a.z) * t - p.z) < TOLERANCE;
      });

      if (!fits) break;
      j++;
    }
    keep.push(j);
    i = j;
  }

  return keep;
}

class Builder {
  private readonly _p: number[] = [];
  private readonly _n: number[] = [];

  public get empty(): boolean {
    return !this._p.length;
  }

  /** Quadrilátero com uma normal em cada ponta (a, b com `na`; c, d com `nc`), de frente para elas. */
  public quad(a: number[], b: number[], c: number[], d: number[], na: number[], nc: number[]): void {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const facing = (u[1] * v[2] - u[2] * v[1]) * na[0] + (u[2] * v[0] - u[0] * v[2]) * na[1] + (u[0] * v[1] - u[1] * v[0]) * na[2];

    if (facing >= 0) {
      this._p.push(...a, ...b, ...c, ...a, ...c, ...d);
      this._n.push(...na, ...na, ...nc, ...na, ...nc, ...nc);
    } else {
      this._p.push(...a, ...c, ...b, ...a, ...d, ...c);
      this._n.push(...na, ...nc, ...na, ...na, ...nc, ...nc);
    }
  }

  public build(): BufferGeometry {
    const geo = new BufferGeometry();

    geo.setAttribute('position', new BufferAttribute(new Float32Array(this._p), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(this._n), 3));
    geo.setAttribute('uv', new BufferAttribute(new Float32Array((this._p.length / 3) * 2), 2));

    return geo;
  }
}

/** Trecho das lâminas do lado `dir` (1 esquerda, -1 direita) entre dois pontos. */
function beams(out: Builder, a: Station, b: Station, dir: number): void {
  const at = (s: Station, base: number, [d, t]: [number, number]): number[] => {
    const off = dir * (SPACER + d * BEAM_DEPTH);

    return [s.x + s.lx * off, s.y + base + t * BEAM_HEIGHT, s.z + s.lz * off];
  };

  for (const base of BEAMS) {
    for (let k = 1; k < PROFILE.length; k++) {
      const [p, q] = [PROFILE[k - 1], PROFILE[k]];
      const run = (p[1] - q[1]) * BEAM_HEIGHT;
      const rise = (q[0] - p[0]) * BEAM_DEPTH;
      const len = Math.hypot(run, rise);
      const normal = (s: Station): number[] => [(s.lx * dir * run) / len, rise / len, (s.lz * dir * run) / len];

      out.quad(at(a, base, p), at(a, base, q), at(b, base, q), at(b, base, p), normal(a), normal(b));
    }
  }
}

function box(out: Builder, s: Station, from: number, to: number, y0: number, y1: number): void {
  const [fx, fz] = [-s.lz, s.lx];
  const h = POST_HALF;
  const c = (l: number, f: number, y: number): number[] => [s.x + s.lx * l + fx * f, s.y + y, s.z + s.lz * l + fz * f];
  const face = (a: number[], b: number[], n: number[]): void => out.quad([a[0], s.y + y0, a[2]], [b[0], s.y + y0, b[2]], [b[0], s.y + y1, b[2]], [a[0], s.y + y1, a[2]], n, n);

  face(c(to, -h, 0), c(to, h, 0), [s.lx, 0, s.lz]);
  face(c(from, -h, 0), c(from, h, 0), [-s.lx, 0, -s.lz]);
  face(c(from, h, 0), c(to, h, 0), [fx, 0, fz]);
  face(c(from, -h, 0), c(to, -h, 0), [-fx, 0, -fz]);
  out.quad(c(from, -h, y1), c(to, -h, y1), c(to, h, y1), c(from, h, y1), [0, 1, 0], [0, 1, 0]);
}

/** Lados com lâmina: o da pista ou, onde há pista dos dois lados, os dois. */
const facesOf = (side: number): number[] => [1, -1].filter((dir) => dir * side < 0.5);

/** Guardrail ao longo de cada fileira. `ground` dá a altura do chão no grupo da pista. */
export function buildGuardrails(rows: BlockRow[], ground: (x: number, z: number) => number): Group {
  const group = new Group();

  // já ficam na altura do chão: o relevo não os entorta
  group.userData.noTerrain = true;

  for (const row of rows) {
    const pts = stations(row, ground);
    const keep = simplify(pts);

    row.drawn = keep.map((i): Point => [pts[i].x, pts[i].z]);
    let out = new Builder();
    let length = 0;
    let post = 0; // quanto falta até o próximo poste
    const flush = (): void => {
      if (out.empty) return;
      const mesh = new Mesh(out.build(), material());

      mesh.name = 'guardrail';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      out = new Builder();
      length = 0;
    };
    const stand = (s: Station): void => {
      box(out, s, -POST_HALF, POST_HALF, -POST_SINK, POST_TOP);
      for (const dir of facesOf(s.side)) {
        const [a, b] = [dir * POST_HALF, dir * (SPACER + 0.05 * BEAM_DEPTH)];

        for (const y of BEAMS) box(out, s, Math.min(a, b), Math.max(a, b), y + 0.42 * BEAM_HEIGHT, y + 0.58 * BEAM_HEIGHT);
      }
    };

    for (let i = 1; i < keep.length; i++) {
      const [a, b] = [pts[keep[i - 1]], pts[keep[i]]];
      const len = Math.hypot(b.x - a.x, b.z - a.z);

      for (const dir of facesOf((a.side + b.side) / 2)) beams(out, a, b, dir);
      for (; post < len; post += POST_EVERY) {
        const t = post / len;
        const mix = (k: keyof Station): number => a[k] + (b[k] - a[k]) * t;

        stand({ x: mix('x'), y: mix('y'), z: mix('z'), lx: mix('lx'), lz: mix('lz'), side: mix('side') });
      }
      post -= len;
      length += len;
      if (length > CHUNK) flush();
    }
    flush();
  }

  return group;
}

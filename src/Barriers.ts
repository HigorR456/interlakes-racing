import type { Mesh, Object3D } from 'three';
import { Matrix4, Vector3 } from 'three';

/**
 * Colisão do carro com as barreiras e os guardrails, vista de cima: o contorno de verdade do carro
 * (o de cada modelo) contra as faces desenhadas. A esfera da física, que só serve para o piso, é mais
 * larga e mais curta que os carros: com ela o carro parava longe de lado e entrava de frente.
 */
export type Flat = [x: number, z: number];

/** Barreira em coordenadas do mundo: a linha do meio dela, como é desenhada, e a meia espessura. */
export interface Barrier {
  line: Flat[];
  half: number;
}

/** Contorno convexo do carro visto de cima, no referencial dele (x = esquerda, z = frente). */
export type Outline = Flat[];

/** Só conta o que fica abaixo do topo das barreiras (a asa alta passa por cima). */
const TOP = 0.34;
/** Quanto da velocidade contra a barreira volta. */
const BOUNCE = 0.1;
const ROUNDS = 4;
/** Além disto num passo só, o carro foi reposicionado (largada), e não andou. */
const JUMP = 2;

/** Contorno do modelo `root`, já na escala do jogo, sem a sombra de contato. */
export function carOutline(root: Object3D): Outline {
  const pts: Flat[] = [];
  const v = new Vector3();

  // só a escala do próprio modelo: ele pode estar dentro do carro que já anda na pista
  const visit = (o: Object3D, parent: Matrix4): void => {
    if (o.name === 'contact-shadow') return;
    o.updateMatrix();
    const m = parent.clone().multiply(o.matrix);
    const pos = (o as Mesh).isMesh ? (o as Mesh).geometry.attributes.position : null;

    if (pos) {
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        if (v.y < TOP) pts.push([v.x, v.z]);
      }
    }
    for (const c of o.children) visit(c, m);
  };

  visit(root, new Matrix4());
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const half = (list: Flat[]): Flat[] => {
    const out: Flat[] = [];

    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = out.slice(-2);

        // tira também os pontos que quase não mudam o contorno (3 mm)
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0.001 * Math.hypot(p[0] - a[0], p[1] - a[1])) break;
        out.pop();
      }
      out.push(p);
    }

    return out.slice(0, -1);
  };

  return [...half(pts), ...half(pts.reverse())];
}

interface Segment {
  ax: number;
  az: number;
  ux: number;
  uz: number;
  length: number;
  half: number;
  first: boolean;
  last: boolean;
}

/** Quanto falta para sair da barreira, e para que lado. */
interface Push {
  depth: number;
  nx: number;
  nz: number;
}

export class BarrierContact {
  private readonly _rows: Segment[][];
  private _x = NaN;
  private _z = NaN;

  constructor(barriers: Barrier[]) {
    this._rows = barriers.map(({ line, half }) =>
      line.slice(1).map(([bx, bz], i): Segment => {
        const [ax, az] = line[i];
        const length = Math.hypot(bx - ax, bz - az) || 1e-9;

        return { ax, az, ux: (bx - ax) / length, uz: (bz - az) / length, length, half, first: i === 0, last: i === line.length - 2 };
      }),
    );
  }

  /**
   * Tira o carro de dentro das barreiras. `body` é o centro dele e a velocidade horizontal, corrigidos
   * no lugar. Devolve verdadeiro se encostou em alguma.
   */
  public resolve(outline: Outline, yaw: number, body: { x: number; z: number; vx: number; vz: number }): boolean {
    if (!(Math.hypot(body.x - this._x, body.z - this._z) < JUMP)) {
      this._x = body.x;
      this._z = body.z;
    }

    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    // +X do carro é a esquerda: (cos, -sin); +Z é a frente: (sin, cos)
    const hull = outline.map(([x, z]): Flat => [x * c + z * s, z * c - x * s]);
    const reach = Math.max(...hull.map(([x, z]) => Math.hypot(x, z)));
    let touched = false;

    for (let round = 0; round < ROUNDS; round++) {
      let moved = false;

      for (const row of this._rows) {
        const push = this._push(row, hull, reach, body);

        if (!push) continue;
        moved = touched = true;
        body.x += push.nx * push.depth;
        body.z += push.nz * push.depth;
        const into = body.vx * push.nx + body.vz * push.nz;

        if (into < 0) {
          body.vx -= (1 + BOUNCE) * into * push.nx;
          body.vz -= (1 + BOUNCE) * into * push.nz;
        }
      }
      if (!moved) break;
    }
    this._x = body.x;
    this._z = body.z;

    return touched;
  }

  private _push(row: Segment[], hull: Outline, reach: number, body: { x: number; z: number }): Push | null {
    const far = reach + JUMP;
    let side = 0;
    let nearest = Infinity;

    // de que lado o carro estava no passo anterior: ele nunca atravessa, por mais rápido que venha
    for (const g of row) {
      const t = (this._x - g.ax) * g.ux + (this._z - g.az) * g.uz;
      const across = (this._x - g.ax) * g.uz - (this._z - g.az) * g.ux;

      if (t < -far || t > g.length + far || Math.abs(across) > far) continue;
      const d = Math.hypot(across, Math.max(0, -t, t - g.length));

      // na emenda de dois trechos a distância é a mesma: vale o que tem o carro mais de frente
      if (d < nearest - 1e-6 || (d < nearest + 1e-6 && Math.abs(across) > Math.abs(side))) {
        nearest = Math.min(nearest, d);
        side = across;
      }
    }
    if (nearest === Infinity) return null;
    const dir = side < 0 ? -1 : 1;
    let best: Push | null = null;
    let tip: Push | null = null;

    for (const g of row) {
      const rx = body.x - g.ax;
      const rz = body.z - g.az;
      const t0 = rx * g.ux + rz * g.uz;
      const d0 = (rx * g.uz - rz * g.ux) * dir;

      if (t0 < -reach || t0 > g.length + reach || d0 > reach + g.half) continue;
      // o carro no referencial do trecho: ao longo dele e para fora da face
      const pts = hull.map(([x, z]): Flat => [t0 + x * g.ux + z * g.uz, d0 + (x * g.uz - z * g.ux) * dir]);
      let low = Infinity;
      let high = -Infinity;
      let from = Infinity;
      let to = -Infinity;

      for (let i = 0; i < pts.length; i++) {
        const [t, d] = pts[i];
        const [t2, d2] = pts[(i + 1) % pts.length];

        from = Math.min(from, t);
        to = Math.max(to, t);
        if (t >= 0 && t <= g.length) {
          low = Math.min(low, d);
          high = Math.max(high, d);
        }
        // onde o contorno cruza as pontas do trecho
        for (const e of [0, g.length]) {
          if (t < e === t2 < e) continue;
          const y = d + ((d2 - d) * (e - t)) / (t2 - t);

          low = Math.min(low, y);
          high = Math.max(high, y);
        }
      }
      const depth = g.half - low;

      if (!(depth > 1e-5) || high < -g.half) continue;
      if (!best || depth > best.depth) best = { depth, nx: g.uz * dir, nz: -g.ux * dir };
      // de frente para a ponta solta da barreira: sai para trás, e não de lado
      if (g.first && t0 < 0 && (!tip || to < tip.depth)) tip = { depth: to, nx: -g.ux, nz: -g.uz };
      if (g.last && t0 > g.length && (!tip || g.length - from < tip.depth)) tip = { depth: g.length - from, nx: g.ux, nz: g.uz };
    }

    return best && tip && tip.depth < best.depth ? tip : best;
  }
}

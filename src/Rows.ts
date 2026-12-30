/** Fileiras de peças retas ao longo de uma linha: a cerca (Fences.ts) e as barreiras coloridas (Blocks.ts). */

export type Point = [x: number, z: number];

/** Distância entre os pontos da linha nas contas (unidades do modelo). */
const STEP = 0.5;

/** Pontos da linha a cada STEP, com a direção da esquerda de quem anda por ela em cada um. */
export function resample(line: Point[]): { at: Point[]; left: Point[] } {
  const at: Point[] = [];
  let rest = 0;

  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1];
    const dx = line[i][0] - ax;
    const dz = line[i][1] - az;
    const len = Math.hypot(dx, dz);
    let d = rest;

    for (; d < len; d += STEP) at.push([ax + (dx * d) / len, az + (dz * d) / len]);
    rest = d - len;
  }

  const left = at.map((_, i): Point => {
    const a = at[Math.max(0, i - 3)];
    const b = at[Math.min(at.length - 1, i + 3)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);

    return [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
  });

  return { at, left };
}

export interface RowOptions {
  /** Distância do meio da linha até o meio das peças, para a esquerda (negativa: direita). Do lado de lá fica o "fora". */
  offset: (p: Point) => number;
  /** Lado de fora (positivo: esquerda), quando não é o de `offset`; 0 = nenhum. */
  side?: (p: Point) => number;
  /** Comprimento das peças, da maior para a menor. A maior só entra onde a linha é reta. */
  lengths: number[];
  /** Desvio máximo da linha para ela contar como reta. */
  straight?: number;
}

/**
 * Pontas das peças, em sequência: peças inteiras, uma encostada na outra. Uma peça reta corta a
 * curva por dentro; ali as pontas se afastam para fora só o bastante para o meio da peça não
 * passar da distância `offset` para o lado da pista.
 */
export function layoutRow(line: Point[], { offset, side = offset, lengths, straight = 0.06 }: RowOptions): Point[] {
  const { at, left } = resample(line);
  const base = at.map((p) => offset(p));
  const out = at.map((p) => Math.sign(side(p)));
  const extra = new Float64Array(at.length);
  /** Ponto da fileira na posição `u` (índice fracionário) da linha. */
  const point = (u: number): Point => {
    const i = Math.min(at.length - 2, Math.floor(u));
    const t = u - i;
    const p = (k: number, c: 0 | 1): number => at[k][c] + left[k][c] * (base[k] + out[k] * extra[k]);

    return [p(i, 0) * (1 - t) + p(i + 1, 0) * t, p(i, 1) * (1 - t) + p(i + 1, 1) * t];
  };
  /** Comprimento da peça que começa em `u`. */
  const lengthAt = (u: number): number => {
    const i = Math.floor(u);

    for (const len of lengths.slice(0, -1)) {
      const j = i + Math.ceil(len / STEP);

      if (j >= at.length) continue;
      const dx = at[j][0] - at[i][0];
      const dz = at[j][1] - at[i][1];
      const d = Math.hypot(dx, dz);
      let off = 0;

      for (let k = i; k <= j; k++) off = Math.max(off, Math.abs((at[k][0] - at[i][0]) * dz - (at[k][1] - at[i][1]) * dx) / d);
      if (off <= straight) return len;
    }

    return lengths[lengths.length - 1];
  };
  let ends: Point[] = [];

  for (let round = 0; round < 80; round++) {
    const us = [0];

    ends = [point(0)];
    for (;;) {
      const a = ends[ends.length - 1];
      const from = us[us.length - 1];
      const len = lengthAt(from);
      const far = (u: number): boolean => {
        const p = point(u);

        return Math.hypot(p[0] - a[0], p[1] - a[1]) >= len;
      };
      let hi = from + 1;

      while (hi < at.length - 1 && !far(hi)) hi++;
      if (hi >= at.length - 1) break;
      let lo = hi - 1;

      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;

        if (far(mid)) hi = mid;
        else lo = mid;
      }
      us.push(hi);
      ends.push(point(hi));
    }

    let ok = true;

    for (let i = 1; i < ends.length; i++) {
      const [ax, az] = ends[i - 1];
      const len = Math.hypot(ends[i][0] - ax, ends[i][1] - az);
      const nx = (ends[i][1] - az) / len;
      const nz = -(ends[i][0] - ax) / len;
      let lack = 0;

      for (let k = Math.ceil(us[i - 1]); k <= us[i]; k++) {
        const reach = -((at[k][0] - ax) * nx + (at[k][1] - az) * nz) * out[k];

        lack = Math.max(lack, base[k] * out[k] - reach);
      }
      if (lack < 0.02) continue;
      ok = false;
      // afasta as duas pontas da peça, sumindo aos poucos dos lados
      const fade = len / STEP / 2;

      for (let k = 0; k < at.length; k++) {
        const d = Math.max(us[i - 1] - k, k - us[i], 0);

        if (d < fade) extra[k] += lack * 0.5 * (1 - d / fade);
      }
    }
    if (ok) return ends;
  }
  console.warn('Uma fileira não coube toda por fora da linha dela.');

  return ends;
}

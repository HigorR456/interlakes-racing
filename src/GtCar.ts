/**
 * Carro GT3 low-poly, montado em código (sem arquivo .glb).
 *
 * Tem os mesmos nós do caminhão do Kenney (`body`, `underside`, `wheel-front-left`...), então o
 * `Vehicle` anima carroceria, suspensão e rodas do mesmo jeito. Medidas em unidades do modelo
 * (o `Vehicle` reduz tudo pela metade); `y` é a altura a partir do chão.
 *
 * A carroceria é uma sequência de seções transversais ao longo do carro (de trás para a frente),
 * ligadas por faces planas. A pintura (branco com magenta e ciano, patrocínios genéricos) é
 * desenhada num canvas e projetada em cada face pela direção para onde ela aponta: laterais, teto,
 * frente ou traseira.
 */

import type { Material } from 'three';
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';

// -- Cores da pintura --
const WHITE = '#f4f5f7';
const MAGENTA = '#e6197f';
const CYAN = '#18b8e6';
const NAVY = '#1c2140';

/** Altura do nó `body` (o `Vehicle` mantém a carroceria em 0,3). */
const BODY_Y = 0.3;

// -- Rodas --
const WHEEL_RADIUS = 0.31;
const WHEEL_WIDTH = 0.28;
const WHEEL_X = 0.74;
const WHEEL_FRONT_Z = 1.08;
const WHEEL_BACK_Z = -1.0;
/** Raio do recorte do para-lama em volta da roda. */
const ARCH_RADIUS = 0.37;

// -- Perfil da carroceria: cada parâmetro varia ao longo do carro (z, valor), de trás para a frente --
// Cada seção tem 5 pontos de um lado (o outro é espelhado): soleira (0), lateral mais larga (1),
// ombro/linha de cintura (2), borda do teto ou do capô (3) e o centro do teto (4).
type Keys = [number, number][];

const PROFILE: Record<'w0' | 'y0' | 'w1' | 'y1' | 'w2' | 'y2' | 'w3' | 'y3' | 'y4', Keys> = {
  w0: [[-1.74, 0.74], [-1.55, 0.86], [-1.3, 0.9], [-0.7, 0.9], [-0.5, 0.85], [0.6, 0.85], [0.75, 0.9], [1.35, 0.9], [1.6, 0.84], [1.76, 0.72]],
  y0: [[-1.74, 0.17], [-1.5, 0.13], [1.5, 0.11], [1.76, 0.09]],
  w1: [[-1.74, 0.8], [-1.55, 0.9], [-1.3, 0.93], [-0.7, 0.93], [-0.5, 0.87], [0.6, 0.87], [0.75, 0.93], [1.35, 0.93], [1.6, 0.88], [1.76, 0.78]],
  y1: [[-1.74, 0.4], [-1.5, 0.42], [1.5, 0.37], [1.76, 0.27]],
  w2: [[-1.74, 0.74], [-1.45, 0.84], [-0.8, 0.86], [0.6, 0.84], [1.3, 0.86], [1.55, 0.82], [1.76, 0.72]],
  y2: [[-1.74, 0.7], [-1.45, 0.76], [-1.2, 0.75], [-0.8, 0.7], [0.6, 0.68], [1.2, 0.62], [1.55, 0.55], [1.76, 0.41]],
  w3: [[-1.74, 0.6], [-1.3, 0.66], [-1.18, 0.66], [-0.72, 0.58], [0.12, 0.58], [0.6, 0.72], [1.2, 0.56], [1.55, 0.5], [1.76, 0.5]],
  y3: [[-1.74, 0.71], [-1.3, 0.79], [-1.18, 0.8], [-0.72, 1.0], [0.12, 1.02], [0.6, 0.7], [1.2, 0.65], [1.55, 0.57], [1.76, 0.42]],
  y4: [[-1.74, 0.72], [-1.3, 0.8], [-1.18, 0.81], [-0.72, 1.05], [0.12, 1.07], [0.6, 0.72], [1.2, 0.68], [1.55, 0.59], [1.76, 0.43]],
};

/** Trechos (z) de vidro: janelas laterais, para-brisa e vidro traseiro; e a coluna do meio. */
const SIDE_GLASS: [number, number] = [-0.98, 0.6];
const B_PILLAR: [number, number] = [-0.26, -0.14];
const WINDSHIELD: [number, number] = [0.12, 0.6];
const REAR_WINDOW: [number, number] = [-1.18, -0.72];

function sample(keys: Keys, z: number): number {
  if (z <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [z1, v1] = keys[i];

    if (z <= z1) {
      const [z0, v0] = keys[i - 1];

      return v0 + ((v1 - v0) * (z - z0)) / (z1 - z0);
    }
  }

  return keys[keys.length - 1][1];
}

/** Uma seção transversal: os 5 pontos (meia-largura, altura) do lado esquerdo (+x). */
function section(z: number): [number, number][] {
  const p = (k: keyof typeof PROFILE): number => sample(PROFILE[k], z);
  let w0 = p('w0');
  let y0 = p('y0');
  const w1 = p('w1');

  // Recorte do para-lama: a soleira sobe em arco em volta de cada roda.
  for (const wz of [WHEEL_FRONT_Z, WHEEL_BACK_Z]) {
    const dz = z - wz;

    if (Math.abs(dz) <= ARCH_RADIUS) {
      y0 = Math.max(y0, WHEEL_RADIUS + Math.sqrt(ARCH_RADIUS * ARCH_RADIUS - dz * dz) - 0.01);
      w0 = w1;
    }
  }

  return [
    [w0, y0],
    [w1, p('y1')],
    [p('w2'), p('y2')],
    [p('w3'), p('y3')],
    [0, p('y4')],
  ];
}

/** Posições (z) das seções: todos os pontos dos perfis, os limites dos vidros e o arco das rodas. */
function stationList(): number[] {
  const zs: number[] = [];

  for (const keys of Object.values(PROFILE)) for (const [z] of keys) zs.push(z);
  zs.push(...SIDE_GLASS, ...B_PILLAR, ...WINDSHIELD, ...REAR_WINDOW);
  for (const wz of [WHEEL_FRONT_Z, WHEEL_BACK_Z]) {
    for (let i = 0; i <= 8; i++) zs.push(wz + ARCH_RADIUS * Math.cos((i / 8) * Math.PI) * 0.999);
    zs.push(wz - ARCH_RADIUS - 0.012, wz + ARCH_RADIUS + 0.012);
  }

  zs.sort((a, b) => a - b);

  return zs.filter((z, i) => z >= -1.74 && z <= 1.76 && (i === 0 || z - zs[i - 1] > 0.005));
}

// -- Textura da pintura (atlas) --
// Coordenadas de desenho em "unidades de projeto"; o canvas real tem metade disso.
const TEX_W = 2048;
const SIDE_H = 640; // lateral: z de -1,8 a 1,8 na largura, y de 0 a 1,1 na altura
const TOP_H = 1080; // vista de cima: z na largura, x de 0,95 a -0,95 na altura
const END_H = 594; // frente e traseira: x na largura (meio canvas cada), y de 0 a 1,1
const TEX_H = SIDE_H * 2 + TOP_H + END_H;
const Z_MIN = -1.8;
const Z_LEN = 3.6;
const X_HALF = 0.95;
const Y_TOP = 1.1;

const REGION_SIDE_L = 0;
const REGION_SIDE_R = SIDE_H;
const REGION_TOP = SIDE_H * 2;
const REGION_END = SIDE_H * 2 + TOP_H;

type Ctx = CanvasRenderingContext2D;

function poly(ctx: Ctx, pts: [number, number][], color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fill();
}

/** Texto centrado em (x, y), encolhido para caber em `maxW`. `rot` gira em volta do centro. */
function text(ctx: Ctx, s: string, x: number, y: number, size: number, color: string, maxW: number, opts: { rot?: number; italic?: boolean; weight?: number; spacing?: number } = {}): void {
  ctx.save();
  ctx.translate(x, y);
  if (opts.rot) ctx.rotate(opts.rot);
  ctx.font = `${opts.italic === false ? '' : 'italic '}${opts.weight ?? 900} ${size}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  if (opts.spacing) (ctx as any).letterSpacing = `${opts.spacing}px`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(s).width;

  if (w > maxW) ctx.scale(maxW / w, 1);
  ctx.fillStyle = color;
  ctx.fillText(s, 0, 0);
  ctx.restore();
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Coluna (px) de um z na lateral. `frontLeft`: a frente do carro fica à esquerda da imagem. */
const sideX = (z: number, frontLeft: boolean): number => (frontLeft ? (Z_MIN + Z_LEN - z) : (z - Z_MIN)) / Z_LEN * TEX_W;
const sideY = (y: number): number => ((Y_TOP - y) / Y_TOP) * SIDE_H;

/**
 * Uma lateral. As formas são espelhadas entre os dois lados (a frente troca de lado na imagem),
 * mas o texto nunca: ele é escrito de novo, na posição espelhada.
 */
function drawSide(ctx: Ctx, oy: number, frontLeft: boolean): void {
  ctx.save();
  ctx.translate(0, oy);
  ctx.fillStyle = WHITE;
  ctx.fillRect(0, 0, TEX_W, SIDE_H);

  // Desenhado como se a frente estivesse à esquerda; X() espelha para o outro lado.
  const X = (px: number): number => (frontLeft ? px : TEX_W - px);
  const P = (pts: [number, number][]): [number, number][] => pts.map(([x, y]) => [X(x), y]);

  // Faixas: sobem em diagonal do para-choque dianteiro até a linha de cintura e seguem até a traseira.
  const band = (off: number, width: number, color: string): void => {
    const a = off;
    const b = off + width;

    poly(ctx, P([[0, 470 + a], [0, 470 + b], [470 + b * 0.9, 296 + b], [TEX_W, 296 + b], [TEX_W, 296 + a], [470 + a * 0.9, 296 + a]]), color);
  };

  band(-58, 16, NAVY);
  band(-36, 58, MAGENTA);
  band(28, 36, CYAN);

  // Lascas geométricas na traseira (magenta e ciano), como as das pinturas de GT.
  poly(ctx, P([[1470, 560], [1720, 380], [1990, 380], [2010, 420], [1820, 560]]), CYAN);
  poly(ctx, P([[1560, 560], [1760, 430], [2048, 430], [2048, 470], [1830, 590]]), MAGENTA);
  poly(ctx, P([[1395, 600], [1430, 520], [1470, 520], [1440, 600]]), NAVY);

  // Saia lateral escura com patrocínio.
  poly(ctx, P([[640, 545], [1385, 545], [1385, 640], [640, 640]]), NAVY);
  text(ctx, 'INTERLAKES TIRES', X(1010), 573, 30, WHITE, 520, { spacing: 6 });

  // Número na porta.
  ctx.lineWidth = 10;
  ctx.strokeStyle = NAVY;
  ctx.fillStyle = WHITE;
  roundRect(ctx, X(705) - 62, 360, 124, 140, 18);
  ctx.fill();
  ctx.stroke();
  text(ctx, '26', X(705), 432, 92, NAVY, 104);

  // Nome do projeto em destaque, e patrocínios genéricos.
  text(ctx, 'INTERLAKES', X(1060), 410, 96, NAVY, 540);
  text(ctx, 'RACING', X(1060), 490, 50, MAGENTA, 300, { spacing: 18 });
  text(ctx, 'AUTO+', X(150), 330, 48, NAVY, 200);
  text(ctx, 'CAR', X(1900), 300, 40, NAVY, 140);
  text(ctx, 'TIRES', X(1860), 520, 34, WHITE, 160);
  ctx.restore();
}

/** Vista de cima: frente à direita, lado esquerdo (+x) em cima. */
function drawTop(ctx: Ctx): void {
  const oy = REGION_TOP;
  const zx = (z: number): number => ((z - Z_MIN) / Z_LEN) * TEX_W;
  const xy = (x: number): number => oy + ((X_HALF - x) / (2 * X_HALF)) * TOP_H;

  ctx.fillStyle = WHITE;
  ctx.fillRect(0, oy, TEX_W, TOP_H);

  // Faixas no capô, no teto e na tampa traseira, levemente fora do centro.
  const stripe = (x0: number, x1: number, color: string): void => {
    ctx.fillStyle = color;
    ctx.fillRect(0, xy(x1), TEX_W, xy(x0) - xy(x1));
  };

  stripe(0.12, 0.28, MAGENTA);
  stripe(0.3, 0.34, NAVY);
  stripe(0.36, 0.46, CYAN);

  // Chevrons no capô.
  for (let i = 0; i < 3; i++) {
    const z = 1.05 + i * 0.18;
    const c = [MAGENTA, CYAN, NAVY][i];

    poly(ctx, [[zx(z), xy(0.05)], [zx(z + 0.1), xy(-0.18)], [zx(z + 0.1), xy(-0.26)], [zx(z), xy(-0.03)], [zx(z - 0.1), xy(-0.26)], [zx(z - 0.1), xy(-0.18)]], c);
  }

  // Textos lidos de trás (da câmera de perseguição): a base do texto aponta para a traseira.
  text(ctx, 'INTERLAKES', zx(-0.3), xy(-0.16), 74, NAVY, 330, { rot: Math.PI / 2 });
  text(ctx, 'RACING', zx(-1.48), xy(-0.12), 56, MAGENTA, 300, { rot: Math.PI / 2 });
  text(ctx, '26', zx(0.85), xy(-0.12), 90, NAVY, 300, { rot: Math.PI / 2 });
}

/** Frente (à esquerda) e traseira (à direita) na mesma faixa do atlas. */
function drawEnds(ctx: Ctx): void {
  const oy = REGION_END;
  const half = TEX_W / 2;
  const ex = (x: number): number => ((x + X_HALF) / (2 * X_HALF)) * half; // frente: +x à direita
  const ey = (y: number): number => oy + ((Y_TOP - y) / Y_TOP) * END_H;

  ctx.fillStyle = WHITE;
  ctx.fillRect(0, oy, TEX_W, END_H);

  // Frente: entrada de ar baixa, grade dupla no centro e faixas.
  ctx.fillStyle = NAVY;
  roundRect(ctx, ex(-0.62), ey(0.24), ex(0.62) - ex(-0.62), ey(0.1) - ey(0.24), 20);
  ctx.fill();
  ctx.fillStyle = '#111318';
  roundRect(ctx, ex(-0.2), ey(0.42), ex(-0.02) - ex(-0.2), ey(0.27) - ey(0.42), 22);
  ctx.fill();
  roundRect(ctx, ex(0.02), ey(0.42), ex(0.2) - ex(0.02), ey(0.27) - ey(0.42), 22);
  ctx.fill();
  ctx.fillStyle = MAGENTA;
  ctx.fillRect(ex(-0.8), ey(0.27), ex(-0.3) - ex(-0.8), 14);
  ctx.fillRect(ex(0.3), ey(0.27), ex(0.8) - ex(0.3), 14);
  ctx.fillStyle = CYAN;
  ctx.fillRect(ex(-0.8), ey(0.27) + 18, ex(-0.3) - ex(-0.8), 10);
  ctx.fillRect(ex(0.3), ey(0.27) + 18, ex(0.8) - ex(0.3), 10);

  // Traseira: +x à esquerda da imagem (quem olha de trás vê o lado esquerdo do carro à esquerda).
  const bx = (x: number): number => half + ((X_HALF - x) / (2 * X_HALF)) * half;

  ctx.fillStyle = NAVY;
  ctx.fillRect(half, ey(0.3), half, ey(0) - ey(0.3));
  ctx.fillStyle = MAGENTA;
  ctx.fillRect(half, ey(0.36), half, 18);
  ctx.fillStyle = CYAN;
  ctx.fillRect(half, ey(0.36) + 22, half, 10);
  text(ctx, 'INTERLAKES', bx(0), ey(0.5), 64, NAVY, 360);
  text(ctx, 'AUTO  ·  TIRES  ·  CAR', bx(0), ey(0.2), 26, WHITE, 420, { italic: false, weight: 700 });
}

let liveryCache: CanvasTexture | null = null;

function liveryTexture(): CanvasTexture {
  if (liveryCache) return liveryCache;

  const canvas = document.createElement('canvas');

  canvas.width = TEX_W / 2;
  canvas.height = TEX_H / 2;
  const ctx = canvas.getContext('2d')!;

  ctx.scale(0.5, 0.5);
  drawSide(ctx, REGION_SIDE_L, true);
  drawSide(ctx, REGION_SIDE_R, false);
  drawTop(ctx);
  drawEnds(ctx);

  const tex = new CanvasTexture(canvas);

  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  liveryCache = tex;

  return tex;
}

/** UV (0 a 1) de um ponto do atlas em unidades de projeto. */
const uv = (px: number, py: number): [number, number] => [px / TEX_W, 1 - py / TEX_H];

/** Onde um ponto do carro cai no atlas, conforme a direção da face. */
function projectUV(p: Vector3, n: Vector3): [number, number] {
  const ax = Math.abs(n.x);
  const ay = Math.abs(n.y);
  const az = Math.abs(n.z);

  if (ax >= ay && ax >= az) {
    const left = n.x > 0;

    return uv(sideX(p.z, left), (left ? REGION_SIDE_L : REGION_SIDE_R) + sideY(p.y));
  }

  if (ay >= az) {
    return uv(((p.z - Z_MIN) / Z_LEN) * TEX_W, REGION_TOP + ((X_HALF - p.x) / (2 * X_HALF)) * TOP_H);
  }

  const half = TEX_W / 2;
  const px = n.z > 0 ? ((p.x + X_HALF) / (2 * X_HALF)) * half : half + ((X_HALF - p.x) / (2 * X_HALF)) * half;

  return uv(px, REGION_END + ((Y_TOP - p.y) / Y_TOP) * END_H);
}

// Grupos de material da carroceria.
const MAT_PAINT = 0;
const MAT_GLASS = 1;
const MAT_DARK = 2;

/** Malha da carroceria, com faces planas (low-poly), em coordenadas do nó `body`. */
function buildBodyGeometry(): BufferGeometry {
  const zs = stationList();
  const rings = zs.map((z) => ({ z, pts: section(z) }));
  const tris: { a: Vector3; b: Vector3; c: Vector3; mat: number }[] = [];
  const _e1 = new Vector3();
  const _e2 = new Vector3();
  const _n = new Vector3();
  const _mid = new Vector3();

  /** Adiciona o triângulo com a normal para fora (o carro é quase convexo em volta do eixo). */
  const tri = (a: Vector3, b: Vector3, c: Vector3, mat: number, outward: Vector3): void => {
    _n.crossVectors(_e1.subVectors(b, a), _e2.subVectors(c, a));
    if (_n.lengthSq() < 1e-10) return;
    if (_n.dot(outward) < 0) tris.push({ a, b: c, c: b, mat });
    else tris.push({ a, b, c, mat });
  };

  /** Faixa entre duas seções: de a para b sobe pela seção e de a para d vai para a frente, então a normal
   *  aponta para fora do lado esquerdo; no lado direito (espelhado) a ordem inverte. */
  const quad = (a: Vector3, b: Vector3, c: Vector3, d: Vector3, mat: number, s: number): void => {
    // Produto das duas diagonais: dá a direção da face mesmo quando um lado do quadrilátero some.
    const out = new Vector3().crossVectors(_e1.subVectors(b, d), _e2.subVectors(c, a));

    if (s < 0) out.negate();
    tri(a, b, c, mat, out);
    tri(a, c, d, mat, out);
  };

  const v = (w: number, y: number, z: number): Vector3 => new Vector3(w, y - BODY_Y, z);
  const inside = (z: number, [z0, z1]: [number, number]): boolean => z > z0 && z < z1;

  for (let i = 0; i < rings.length - 1; i++) {
    const A = rings[i];
    const B = rings[i + 1];
    const zm = (A.z + B.z) / 2;

    for (let k = 0; k < 4; k++) {
      let mat = MAT_PAINT;

      if (k === 2 && inside(zm, SIDE_GLASS) && !inside(zm, B_PILLAR)) mat = MAT_GLASS;
      if (k === 3 && (inside(zm, WINDSHIELD) || inside(zm, REAR_WINDOW))) mat = MAT_GLASS;

      for (const s of [1, -1]) {
        const [aw0, ay0] = A.pts[k];
        const [aw1, ay1] = A.pts[k + 1];
        const [bw0, by0] = B.pts[k];
        const [bw1, by1] = B.pts[k + 1];

        quad(v(s * aw0, ay0, A.z), v(s * aw1, ay1, A.z), v(s * bw1, by1, B.z), v(s * bw0, by0, B.z), mat, s);
      }
    }

    // Fundo: liga as duas soleiras.
    const [aw, ay] = A.pts[0];
    const [bw, by] = B.pts[0];

    tri(v(aw, ay, A.z), v(-aw, ay, A.z), v(-bw, by, B.z), MAT_DARK, new Vector3(0, -1, 0));
    tri(v(aw, ay, A.z), v(-bw, by, B.z), v(bw, by, B.z), MAT_DARK, new Vector3(0, -1, 0));
  }

  // Tampas da frente e da traseira (leque a partir do centro da seção).
  for (const [ring, dir] of [[rings[rings.length - 1], 1], [rings[0], -1]] as const) {
    const pts = ring.pts;
    const outline: [number, number][] = [...pts.map(([w, y]) => [w, y] as [number, number]), ...pts.slice(0, 4).reverse().map(([w, y]) => [-w, y] as [number, number])];
    const cy = pts.reduce((s, [, y]) => s + y, 0) / pts.length;
    const center = v(0, cy, ring.z);
    const out = new Vector3(0, 0, dir);

    for (let i = 0; i < outline.length; i++) {
      const [w0, y0] = outline[i];
      const [w1, y1] = outline[(i + 1) % outline.length];

      tri(center, v(w0, y0, ring.z), v(w1, y1, ring.z), MAT_PAINT, out);
    }
  }

  // Monta a geometria não indexada (cada face com sua normal), agrupada por material.
  tris.sort((p, q) => p.mat - q.mat);
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const geo = new BufferGeometry();
  const _w = new Vector3();
  let groupStart = 0;
  let groupMat = tris.length ? tris[0].mat : 0;

  tris.forEach((t, i) => {
    if (t.mat !== groupMat) {
      geo.addGroup(groupStart, i * 3 - groupStart, groupMat);
      groupStart = i * 3;
      groupMat = t.mat;
    }

    _n.crossVectors(_e1.subVectors(t.b, t.a), _e2.subVectors(t.c, t.a)).normalize();
    for (const p of [t.a, t.b, t.c]) {
      pos.push(p.x, p.y, p.z);
      nor.push(_n.x, _n.y, _n.z);
      // A pintura usa a altura a partir do chão.
      _w.set(p.x, p.y + BODY_Y, p.z);
      uvs.push(...projectUV(_w, _n));
    }
  });
  geo.addGroup(groupStart, tris.length * 3 - groupStart, groupMat);

  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));

  return geo;
}

/** Caixa colocada em altura a partir do chão (o nó `body` fica em BODY_Y). */
function box(w: number, h: number, d: number, x: number, y: number, z: number, mat: Material, rotX = 0, rotY = 0): Mesh {
  const m = new Mesh(new BoxGeometry(w, h, d), mat);

  m.position.set(x, y - BODY_Y, z);
  m.rotation.set(rotX, rotY, 0);

  return m;
}

function buildWheel(side: 1 | -1, mats: { tire: Material; rim: Material; spoke: Material; cap: Material }): Group {
  const g = new Group();
  const tire = new Mesh(new CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_WIDTH, 14).rotateZ(Math.PI / 2), mats.tire);

  g.add(tire);

  // Aro e raios do lado de fora (+x na roda esquerda, -x na direita).
  const face = side * (WHEEL_WIDTH / 2 + 0.005);
  const rim = new Mesh(new CylinderGeometry(0.22, 0.22, 0.02, 14).rotateZ(Math.PI / 2), mats.rim);

  rim.position.x = face;
  g.add(rim);

  for (let i = 0; i < 5; i++) {
    const spoke = new Mesh(new BoxGeometry(0.03, 0.2, 0.07), mats.spoke);
    const a = (i / 5) * Math.PI * 2;

    spoke.position.set(face + side * 0.012, Math.cos(a) * 0.1, Math.sin(a) * 0.1);
    spoke.rotation.x = a;
    g.add(spoke);
  }

  const cap = new Mesh(new CylinderGeometry(0.05, 0.05, 0.03, 8).rotateZ(Math.PI / 2), mats.cap);

  cap.position.x = face + side * 0.02;
  g.add(cap);

  return g;
}

/** Cria o carro GT3 (branco, magenta e ciano), pronto para o `Vehicle` clonar. */
export function createGtCar(): Group {
  const root = new Group();

  root.name = 'gt3-interlakes';

  const paint = new MeshStandardMaterial({ map: liveryTexture(), flatShading: true, roughness: 0.45, metalness: 0.05 });
  const glass = new MeshStandardMaterial({ color: 0x1a2230, flatShading: true, roughness: 0.15, metalness: 0.3 });
  const dark = new MeshStandardMaterial({ color: 0x15171c, flatShading: true, roughness: 0.7 });
  const magenta = new MeshStandardMaterial({ color: MAGENTA, flatShading: true, roughness: 0.5 });
  const cyan = new MeshStandardMaterial({ color: CYAN, flatShading: true, roughness: 0.5 });
  const white = new MeshStandardMaterial({ color: WHITE, flatShading: true, roughness: 0.45 });
  const headlight = new MeshStandardMaterial({ color: 0xffe14d, emissive: 0xffc400, emissiveIntensity: 1.1, roughness: 0.3 });
  const taillight = new MeshStandardMaterial({ color: 0xff2a3a, emissive: 0xc00018, emissiveIntensity: 0.8, roughness: 0.3 });

  // -- Carroceria (nó animado pelo Vehicle: inclina nas curvas, agacha e mergulha) --
  const body = new Group();

  body.name = 'body';
  body.position.y = BODY_Y;
  body.add(new Mesh(buildBodyGeometry(), [paint, glass, dark]));

  // Aerodinâmica: splitter, difusor, saias e a asa traseira.
  body.add(box(1.72, 0.035, 0.26, 0, 0.08, 1.72, dark));
  body.add(box(1.4, 0.12, 0.08, 0, 0.2, -1.76, dark));
  for (const s of [1, -1]) {
    body.add(box(0.05, 0.05, 1.3, s * 0.875, 0.12, 0.04, dark));
    // canards
    body.add(box(0.16, 0.02, 0.12, s * 0.8, 0.27, 1.66, dark, 0, s * -0.4));
    // retrovisor
    body.add(box(0.14, 0.08, 0.12, s * 0.86, 0.78, 0.4, white));
    body.add(box(0.06, 0.03, 0.04, s * 0.79, 0.76, 0.42, dark));
    // suportes da asa
    body.add(box(0.04, 0.38, 0.14, s * 0.42, 0.96, -1.5, dark));
    // placas laterais da asa
    body.add(box(0.03, 0.17, 0.4, s * 0.96, 1.13, -1.56, magenta));
    // faróis (o "olho" amarelo) e lanternas
    body.add(box(0.34, 0.05, 0.16, s * 0.55, 0.5, 1.64, headlight, 0.62, s * 0.15));
    body.add(box(0.38, 0.09, 0.04, s * 0.5, 0.62, -1.745, taillight));
    // entrada de ar no para-lama dianteiro (atrás da roda)
    body.add(box(0.02, 0.1, 0.18, s * 0.885, 0.46, 0.62, dark));
  }
  body.add(box(1.94, 0.035, 0.36, 0, 1.15, -1.56, dark, -0.08));
  body.add(box(1.94, 0.012, 0.08, 0, 1.175, -1.42, cyan, -0.08));
  // aberturas do capô
  body.add(box(0.5, 0.01, 0.14, 0, 0.705, 1.18, dark));
  root.add(body);

  // -- Assoalho (não inclina, como no caminhão) --
  const underside = new Mesh(new BoxGeometry(1.2, 0.14, 2.9), dark);

  underside.name = 'underside';
  underside.position.y = 0.2;
  root.add(underside);

  // -- Rodas --
  const wheelMats = {
    tire: new MeshStandardMaterial({ color: 0x1c1d21, flatShading: true, roughness: 0.9 }),
    rim: new MeshStandardMaterial({ color: 0x2a2e38, flatShading: true, roughness: 0.4, metalness: 0.4 }),
    spoke: new MeshStandardMaterial({ color: 0x9aa0ad, flatShading: true, roughness: 0.35, metalness: 0.5 }),
    cap: magenta,
  };
  const wheels: [string, number, number, 1 | -1][] = [
    ['wheel-front-left', WHEEL_X, WHEEL_FRONT_Z, 1],
    ['wheel-front-right', -WHEEL_X, WHEEL_FRONT_Z, -1],
    ['wheel-back-left', WHEEL_X, WHEEL_BACK_Z, 1],
    ['wheel-back-right', -WHEEL_X, WHEEL_BACK_Z, -1],
  ];

  for (const [name, x, z, side] of wheels) {
    const w = buildWheel(side, wheelMats);

    w.name = name;
    w.position.set(x, WHEEL_RADIUS, z);
    root.add(w);
  }

  root.traverse((o) => {
    if ((o as Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  return root;
}

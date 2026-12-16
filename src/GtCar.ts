/**
 * Carro GT3 low-poly, montado em código (sem arquivo .glb).
 *
 * Tem os mesmos nós do caminhão do Kenney (`body`, `underside`, `wheel-front-left`...), então o
 * `Vehicle` anima carroceria, suspensão e rodas do mesmo jeito. Medidas em unidades do modelo
 * (o `Vehicle` reduz tudo pela metade); `y` é a altura a partir do chão, `+z` é a frente e `+x` o
 * lado esquerdo.
 *
 * Carroceria: uma sequência de seções transversais ao longo do carro, ligadas por faces planas.
 * Cada perfil (altura do capô, largura dos para-lamas...) é uma curva suave por pontos-chave.
 *
 * Pintura: as faixas magenta e ciano são calculadas no shader a partir da posição 3D, então
 * continuam sem emenda da lateral para a frente, a traseira e o capô. Só os textos (patrocínios e
 * número) vêm de uma textura, projetada pela direção de cada face.
 *
 * Detalhes (faróis, grades, entradas de ar, lanternas) são peças finas "coladas" na carroceria:
 * um raio acha o ponto da superfície e a peça é alinhada com a face ali.
 */

import type { Material, Object3D } from 'three';
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Raycaster,
  Shape,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from 'three';

// -- Cores da pintura --
const WHITE = '#f4f5f7';
const MAGENTA = '#e6197f';
const CYAN = '#18b8e6';
const NAVY = '#1c2140';

/** Altura do nó `body` (o `Vehicle` mantém a carroceria em 0,3). */
const BODY_Y = 0.3;

// -- Rodas (para fora o bastante para aparecerem de trás) --
const WHEEL_RADIUS = 0.31;
const WHEEL_WIDTH = 0.28;
const WHEEL_X = 0.86;
const WHEEL_FRONT_Z = 1.12;
const WHEEL_BACK_Z = -1.02;
/** Raio do recorte do para-lama em volta da roda (fica acima do pneu inteiro). */
const ARCH_RADIUS = 0.385;

// -- Pontas (frente e traseira) --
// A parte do meio sai das seções retas de `section(z)`. Nas pontas, a forma é dada por laços-chave
// (edge loops) desenhados ponto a ponto, cada vértice com o seu próprio z: assim a frente avança
// no centro (grade) e recua nas quinas até os para-lamas, e a traseira faz o mesmo.
/** Onde as seções retas acabam e começam os laços da frente e da traseira. */
const NOSE_START = 1.3;
const TAIL_START = -1.45;
/** Laços intermediários entre dois laços-chave (mais = curvas mais suaves). */
const END_SUBDIV = 3;

type P3 = [number, number, number];
/** Um laço: os 11 pontos (x, y, z) do lado esquerdo, de baixo para cima (mesma ordem de `section`). */
type Loop = P3[];

/**
 * Laços da frente, do para-lama até o contorno da face dianteira:
 *  N1 fim do para-lama, onde começa o farol;
 *  N2 quinas recolhidas, o capô descendo, o centro avançando;
 *  N3 contorno da face: queixo do para-choque à frente embaixo, quinas recuadas na altura do
 *     farol e o capô terminando sobre a grade.
 */
const NOSE_LOOPS: Loop[] = [
  [[0.86, 0.13, 1.45], [0.9, 0.28, 1.45], [0.91, 0.44, 1.45], [0.89, 0.58, 1.45], [0.83, 0.71, 1.44], [0.76, 0.758, 1.43], [0.68, 0.745, 1.44], [0.6, 0.722, 1.45], [0.46, 0.74, 1.46], [0.2, 0.755, 1.47], [0, 0.76, 1.47]],
  [[0.79, 0.13, 1.67], [0.82, 0.26, 1.645], [0.82, 0.4, 1.62], [0.79, 0.52, 1.6], [0.72, 0.635, 1.585], [0.645, 0.675, 1.59], [0.565, 0.68, 1.605], [0.485, 0.675, 1.625], [0.36, 0.685, 1.645], [0.17, 0.695, 1.655], [0, 0.7, 1.66]],
  [[0.66, 0.14, 1.8], [0.69, 0.24, 1.78], [0.67, 0.36, 1.74], [0.61, 0.46, 1.71], [0.53, 0.545, 1.71], [0.45, 0.59, 1.725], [0.37, 0.615, 1.745], [0.28, 0.63, 1.77], [0.19, 0.64, 1.785], [0.09, 0.645, 1.795], [0, 0.645, 1.8]],
];

/**
 * Laços da traseira, do fim da tampa até o contorno da face traseira:
 *  R1 o para-lama traseiro fechando (ancas), a tampa ainda alta;
 *  R2 a borda da tampa (ducktail) e a altura das lanternas, quinas recolhidas;
 *  R3 contorno do para-choque, com o centro mais para trás que as quinas.
 */
const TAIL_LOOPS: Loop[] = [
  [[0.75, 0.2, -1.58], [0.83, 0.32, -1.58], [0.85, 0.46, -1.58], [0.83, 0.6, -1.58], [0.77, 0.74, -1.57], [0.7, 0.785, -1.57], [0.6, 0.805, -1.572], [0.5, 0.815, -1.576], [0.36, 0.825, -1.58], [0.18, 0.83, -1.582], [0, 0.83, -1.582]],
  [[0.67, 0.22, -1.7], [0.75, 0.32, -1.7], [0.77, 0.45, -1.69], [0.75, 0.58, -1.68], [0.69, 0.7, -1.68], [0.62, 0.765, -1.7], [0.52, 0.795, -1.72], [0.42, 0.805, -1.73], [0.3, 0.81, -1.74], [0.15, 0.815, -1.745], [0, 0.815, -1.75]],
  [[0.57, 0.24, -1.765], [0.63, 0.32, -1.775], [0.65, 0.44, -1.765], [0.63, 0.55, -1.758], [0.58, 0.65, -1.762], [0.51, 0.715, -1.778], [0.43, 0.75, -1.792], [0.34, 0.765, -1.8], [0.23, 0.772, -1.806], [0.115, 0.776, -1.81], [0, 0.777, -1.81]],
];

// -- Perfis: (z, valor) de trás para a frente, interpolados por uma curva suave sem ondulação --
type Keys = [number, number][];

class Profile {
  private readonly xs: number[];
  private readonly ys: number[];
  private readonly ms: number[];

  constructor(keys: Keys) {
    this.xs = keys.map((k) => k[0]);
    this.ys = keys.map((k) => k[1]);
    const n = keys.length;
    const d: number[] = [];

    for (let i = 0; i < n - 1; i++) d.push((this.ys[i + 1] - this.ys[i]) / (this.xs[i + 1] - this.xs[i]));
    // Tangentes de Fritsch-Carlson: a curva passa pelos pontos sem passar do valor entre eles.
    this.ms = keys.map((_, i) => {
      if (i === 0) return d[0];
      if (i === n - 1) return d[n - 2];
      if (d[i - 1] * d[i] <= 0) return 0;
      const h0 = this.xs[i] - this.xs[i - 1];
      const h1 = this.xs[i + 1] - this.xs[i];
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;

      return (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    });
  }

  at(z: number): number {
    const { xs, ys, ms } = this;

    if (z <= xs[0]) return ys[0];
    if (z >= xs[xs.length - 1]) return ys[ys.length - 1];
    let i = 0;

    while (z > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (z - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;

    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * ms[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * ms[i + 1];
  }
}

const P = {
  /** Altura da parte de baixo (soleira). */
  yBottom: new Profile([[-1.78, 0.27], [-1.5, 0.17], [-1.2, 0.14], [1.3, 0.13], [1.78, 0.14]]),
  /** Ponto mais largo da lateral: altura e meia-largura (sem os para-lamas alargados). */
  yWide: new Profile([[-1.78, 0.5], [-1.3, 0.45], [1.3, 0.43], [1.78, 0.38]]),
  wWide: new Profile([[-1.78, 0.72], [-1.55, 0.8], [-0.6, 0.85], [0.6, 0.84], [1.5, 0.82], [1.78, 0.74]]),
  /** Linha de cintura (onde a lateral encontra o capô, a tampa traseira ou as janelas). */
  yBelt: new Profile([[-1.78, 0.69], [-1.55, 0.77], [-1.2, 0.79], [-0.5, 0.75], [0.6, 0.745], [1.15, 0.75], [1.5, 0.69], [1.78, 0.58]]),
  wBelt: new Profile([[-1.78, 0.68], [-1.55, 0.79], [-1.0, 0.82], [0.6, 0.81], [1.2, 0.82], [1.55, 0.77], [1.78, 0.67]]),
  /** Altura no centro de cima: frente, capô, para-brisa, teto, vidro traseiro e tampa traseira. */
  yTop: new Profile([[-1.78, 0.79], [-1.5, 0.85], [-1.2, 0.86], [-0.55, 1.06], [-0.15, 1.1], [0.02, 1.09], [0.72, 0.81], [1.2, 0.8], [1.55, 0.72], [1.78, 0.63]]),
  /** Meia-largura da borda de cima (borda do teto, ou do capô). */
  wTop: new Profile([[-1.78, 0.6], [-1.5, 0.67], [-1.2, 0.66], [-0.55, 0.57], [0.02, 0.57], [0.72, 0.71], [1.2, 0.71], [1.55, 0.64], [1.78, 0.56]]),
};
/** Abaulado do teto e do capô (centro acima da borda). */
const CROWN = 0.045;

/** Alargamento dos para-lamas em volta das rodas (0 a 1). */
function flare(z: number): number {
  let f = 0;

  for (const wz of [WHEEL_FRONT_Z, WHEEL_BACK_Z]) {
    const dz = Math.abs(z - wz) / 0.72;

    if (dz < 1) f = Math.max(f, Math.cos((dz * Math.PI) / 2) ** 2);
  }

  return f;
}

/** Altura do arco do para-lama em z (0 fora dele). */
function archHeight(z: number): number {
  for (const wz of [WHEEL_FRONT_Z, WHEEL_BACK_Z]) {
    const dz = z - wz;

    if (Math.abs(dz) <= ARCH_RADIUS) return WHEEL_RADIUS + Math.sqrt(ARCH_RADIUS * ARCH_RADIUS - dz * dz);
  }

  return 0;
}

// Trechos (z) de vidro e colunas.
const SIDE_GLASS: [number, number] = [-1.1, 0.6];
const B_PILLAR: [number, number] = [-0.32, -0.2];
const WINDSHIELD: [number, number] = [0.02, 0.72];
const REAR_WINDOW: [number, number] = [-1.2, -0.55];

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));

  return t * t * (3 - 2 * t);
};
const inside = (z: number, [z0, z1]: [number, number]): boolean => z > z0 && z < z1;

/**
 * Uma seção transversal: 11 pontos (meia-largura, altura) do lado esquerdo, de baixo para cima.
 *  0 soleira · 1 parte baixa · 2 parte mais larga · 3 vinco lateral · 4 linha de cintura ·
 *  5 friso da janela · 6 topo da janela · 7 borda do teto · 8 coluna · 9 teto · 10 centro
 */
function section(z: number): [number, number][] {
  const f = flare(z);
  const yb = P.yBottom.at(z);
  const yw = P.yWide.at(z);
  const ww = P.wWide.at(z) + 0.09 * f;
  const yB = P.yBelt.at(z);
  const wB = P.wBelt.at(z) + 0.035 * f;
  const yC = P.yTop.at(z);
  const wT = P.wTop.at(z);
  const yT = Math.max(yC - CROWN, yB + 0.015);

  let pts: [number, number][] = [
    [ww - 0.09, yb],
    [ww - 0.02, lerp(yb, yw, 0.5)],
    [ww, yw],
    // o vinco: a lateral sobe quase reta até aqui e então se inclina para dentro
    [ww - 0.006, lerp(yw, yB, 0.45)],
    [wB, yB],
    [lerp(wB, wT, 0.07), lerp(yB, yT, 0.07)],
    [lerp(wB, wT, 0.9), lerp(yB, yT, 0.9)],
    [wT, yT],
    [wT * 0.8, lerp(yT, yC, 0.5)],
    [wT * 0.42, yC - CROWN * 0.12],
    [0, yC],
  ];

  // Capô: os para-lamas sobem numa crista dos dois lados, a junta do capô fica um pouco mais baixa
  // e o centro tem um domo. Entra aos poucos depois do para-brisa.
  const hood = smoothstep(0.62, 0.92, z);

  if (hood > 0) {
    const shape: [number, number][] = [
      pts[0], pts[1], pts[2], pts[3],
      [wB, yB],
      [wB - 0.07, yB + 0.05],
      [wB - 0.15, yB + 0.034],
      [wB - 0.24, yB + 0.002],
      [wB - 0.38, yB + 0.026],
      [0.2, yC - 0.004],
      [0, yC],
    ];

    pts = pts.map((p, i) => [lerp(p[0], shape[i][0], hood), lerp(p[1], shape[i][1], hood)]);
  }

  // Recorte do para-lama: o que fica abaixo do arco sobe até ele, na borda do para-lama.
  const arch = archHeight(z);

  if (arch > 0) {
    for (let k = 0; k <= 4; k++) if (pts[k][1] < arch) pts[k] = [ww, arch];
  }

  return pts;
}

function stationList(): number[] {
  const zs: number[] = [];

  const zMin = TAIL_START;
  const zMax = NOSE_START;

  for (let z = zMin; z <= zMax + 1e-6; z += 0.09) zs.push(z);
  zs.push(zMax, ...SIDE_GLASS, ...B_PILLAR, ...WINDSHIELD, ...REAR_WINDOW);
  for (const wz of [WHEEL_FRONT_Z, WHEEL_BACK_Z]) {
    for (let i = 0; i <= 12; i++) zs.push(wz + ARCH_RADIUS * Math.cos((i / 12) * Math.PI) * 0.999);
    zs.push(wz - ARCH_RADIUS - 0.012, wz + ARCH_RADIUS + 0.012);
  }

  zs.sort((a, b) => a - b);
  const out: number[] = [];

  for (const z of zs) {
    if (z < zMin - 1e-6 || z > zMax + 1e-6) continue;
    // não junta pontos do arco (são próximos de propósito)
    if (out.length && z - out[out.length - 1] < 0.008) continue;
    out.push(z);
  }

  return out;
}

// -- Textura dos textos (atlas transparente) --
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
const sideX = (z: number, frontLeft: boolean): number => ((frontLeft ? Z_MIN + Z_LEN - z : z - Z_MIN) / Z_LEN) * TEX_W;
const sideY = (y: number): number => ((Y_TOP - y) / Y_TOP) * SIDE_H;

/** Textos de uma lateral (o texto nunca sai espelhado: cada lado é escrito de novo). */
function drawSide(ctx: Ctx, oy: number, frontLeft: boolean): void {
  const X = (z: number): number => sideX(z, frontLeft);
  const Y = (y: number): number => oy + sideY(y);

  // Número na porta, num quadro branco com borda.
  ctx.lineWidth = 9;
  ctx.strokeStyle = NAVY;
  ctx.fillStyle = WHITE;
  roundRect(ctx, X(0.5) - 58, Y(0.5), 116, Y(0.25) - Y(0.5), 16);
  ctx.fill();
  ctx.stroke();
  text(ctx, '26', X(0.5), Y(0.375), 86, NAVY, 96);

  text(ctx, 'INTERLAKES', X(-0.07), Y(0.4), 92, NAVY, 470);
  text(ctx, 'RACING', X(-0.07), Y(0.28), 44, MAGENTA, 260, { spacing: 16 });
  // Na saia (faixa escura de baixo).
  text(ctx, 'TIRES  ·  AUTO  ·  CAR', X(0.0), Y(0.175), 22, WHITE, 420, { italic: false, weight: 700, spacing: 3 });
  // Para-choques.
  text(ctx, 'AUTO+', X(1.36), Y(0.55), 34, NAVY, 140);
  text(ctx, 'TIRES', X(-1.5), Y(0.4), 28, NAVY, 120);
}

/** Vista de cima: frente à direita, lado esquerdo (+x) em cima. */
function drawTop(ctx: Ctx): void {
  const zx = (z: number): number => ((z - Z_MIN) / Z_LEN) * TEX_W;
  const xy = (x: number): number => REGION_TOP + ((X_HALF - x) / (2 * X_HALF)) * TOP_H;

  // Número no teto, lido de trás (da câmera de perseguição).
  ctx.lineWidth = 10;
  ctx.strokeStyle = NAVY;
  ctx.fillStyle = WHITE;
  ctx.beginPath();
  ctx.arc(zx(-0.3), xy(-0.28), 78, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  text(ctx, '26', zx(-0.3), xy(-0.28), 84, NAVY, 120, { rot: Math.PI / 2 });
  text(ctx, 'INTERLAKES', zx(1.0), xy(-0.42), 40, NAVY, 300, { rot: Math.PI / 2 });
}

/** Traseira (metade direita da faixa de baixo do atlas). */
function drawEnds(ctx: Ctx): void {
  const half = TEX_W / 2;
  const bx = (x: number): number => half + ((X_HALF - x) / (2 * X_HALF)) * half;
  const ey = (y: number): number => REGION_END + ((Y_TOP - y) / Y_TOP) * END_H;

  text(ctx, 'INTERLAKES', bx(0), ey(0.4), 66, NAVY, 330);
}

let decalCache: CanvasTexture | null = null;

function decalTexture(): CanvasTexture {
  if (decalCache) return decalCache;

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
  tex.premultiplyAlpha = true;
  tex.anisotropy = 8;
  decalCache = tex;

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

// -- Pintura no shader --
const LIVERY_GLSL = /* glsl */ `
  vec3 lp = vLivPos;
  // normal da face no espaço do carro (só a inclinação importa, não o sentido)
  vec3 fn = normalize(cross(dFdx(lp), dFdy(lp)));
  float sideFace = 1.0 - step(0.8, abs(fn.y));
  vec3 paint = uWhite;

  // Faixas laterais: sobem do para-choque dianteiro até a cintura e seguem até a traseira,
  // dando a volta na frente e na traseira.
  float h = mix(0.57, 0.3, clamp((lp.z - 0.4) / 1.4, 0.0, 1.0));
  float d = lp.y - h;
  paint = mix(paint, uCyan, livBand(d, -0.065, -0.02) * sideFace);
  paint = mix(paint, uMagenta, livBand(d, 0.0, 0.075) * sideFace);
  paint = mix(paint, uNavy, livBand(d, 0.09, 0.108) * sideFace);

  // Saia escura embaixo, em volta do carro todo.
  paint = mix(paint, uNavy, (1.0 - smoothstep(0.2, 0.21, lp.y)) * sideFace);

  // Faixas do capô ao para-choque traseiro, passando pelo teto (descem pela frente e por trás).
  float top = smoothstep(0.45, 0.46, lp.y);
  paint = mix(paint, uMagenta, livBand(lp.x, 0.1, 0.26) * top);
  paint = mix(paint, uNavy, livBand(lp.x, 0.285, 0.31) * top);
  paint = mix(paint, uCyan, livBand(lp.x, 0.335, 0.43) * top);

  // Linhas das portas e da tampa do combustível (só nas laterais).
  float sideOnly = step(0.75, abs(fn.x));
  float seams = livBand(lp.z, 0.655, 0.668) + livBand(lp.z, -0.552, -0.54);
  seams *= livBand(lp.y, 0.21, 0.745);
  // linha de baixo da porta
  seams += livBand(lp.y, 0.255, 0.263) * livBand(lp.z, -0.546, 0.661);
  paint = mix(paint, uNavy * 0.55, clamp(seams, 0.0, 1.0) * sideOnly * 0.85);

  // Textos (textura com transparência, pré-multiplicada).
  vec4 decal = texture2D(map, vMapUv);
  paint = paint * (1.0 - decal.a) + decal.rgb;
  diffuseColor.rgb *= paint;
`;

function paintMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ map: decalTexture(), flatShading: true, roughness: 0.42, metalness: 0.05 });
  const uniforms = {
    uWhite: { value: new Color(WHITE) },
    uMagenta: { value: new Color(MAGENTA) },
    uCyan: { value: new Color(CYAN) },
    uNavy: { value: new Color(NAVY) },
  };

  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `varying vec3 vLivPos;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\n  vLivPos = position + vec3(0.0, ${BODY_Y.toFixed(3)}, 0.0);`,
    )}`;
    shader.fragmentShader = `varying vec3 vLivPos;
uniform vec3 uWhite;
uniform vec3 uMagenta;
uniform vec3 uCyan;
uniform vec3 uNavy;
float livBand(float d, float a, float b) {
  float w = fwidth(d) * 0.75 + 1e-4;
  return smoothstep(a - w, a + w, d) * (1.0 - smoothstep(b - w, b + w, d));
}
${shader.fragmentShader.replace('#include <map_fragment>', LIVERY_GLSL)}`;
  };
  m.customProgramCacheKey = () => 'gt3-livery';

  return m;
}

// Grupos de material da carroceria.
const MAT_PAINT = 0;
const MAT_GLASS = 1;
const MAT_DARK = 2;
const MAT_TRIM = 3;

const loopAt = (z: number): Loop => section(z).map(([w, y]) => [w, y, z]);

/**
 * Laços de uma ponta: liga a última seção reta (`start`) aos laços-chave por curvas suaves, com
 * `END_SUBDIV` laços entre cada par. `before` é uma seção reta anterior, só para a curva sair na
 * direção certa. Os pontos baixos que caem no arco da roda sobem até ele.
 */
function endLoops(before: number, start: number, keys: Loop[]): Loop[] {
  const all = [loopAt(before), loopAt(start), ...keys];
  const curves = all[0].map((_, k) => [0, 1, 2].map((c) => new Profile(all.map((L, i) => [i, L[k][c]] as [number, number]))));
  const out: Loop[] = [];

  for (let t = 1 + 1 / END_SUBDIV; t <= all.length - 1 + 1e-6; t += 1 / END_SUBDIV) {
    const loop: Loop = curves.map((xyz) => xyz.map((c) => c.at(t)) as P3);
    const wide = loop[2][0];

    for (let k = 0; k <= 4; k++) {
      const arch = archHeight(loop[k][2]);

      if (arch > 0 && loop[k][1] < arch) loop[k] = [wide, arch, loop[k][2]];
    }

    out.push(loop);
  }

  return out;
}

/**
 * Face da frente ou da traseira, fechando o último laço: laços concêntricos que encolhem até o
 * centro e avançam um pouco (`dir`), então a face é levemente abaulada, não plana.
 * Devolve os laços completos (os dois lados, fechados por baixo), do contorno para dentro.
 */
function faceLoops(outer: Loop, dir: number, bulge: number): { loops: P3[][]; center: P3 } {
  const full: P3[] = [...outer, ...outer.slice(0, outer.length - 1).reverse().map(([x, y, z]) => [-x, y, z] as P3)];
  const cy = full.reduce((s, p) => s + p[1], 0) / full.length;
  const zEdge = dir > 0 ? Math.max(...full.map((p) => p[2])) : Math.min(...full.map((p) => p[2]));
  const center: P3 = [0, cy, zEdge + dir * bulge];
  const loops: P3[][] = [full];

  for (const s of [0.72, 0.45, 0.2]) {
    loops.push(full.map(([x, y, z]) => [x * s, cy + (y - cy) * s, center[2] + (z - center[2]) * s * s] as P3));
  }

  return { loops, center };
}

/** Malha da carroceria, com faces planas (low-poly), em coordenadas do nó `body`. */
function buildBodyGeometry(): BufferGeometry {
  const rings: Loop[] = [
    ...endLoops(TAIL_START + 0.12, TAIL_START, TAIL_LOOPS).reverse(),
    ...stationList().map(loopAt),
    ...endLoops(NOSE_START - 0.12, NOSE_START, NOSE_LOOPS),
  ];

  const tris: { a: Vector3; b: Vector3; c: Vector3; mat: number }[] = [];
  const _e1 = new Vector3();
  const _e2 = new Vector3();
  const _n = new Vector3();

  /** Adiciona o triângulo com a normal para o lado de `outward`. */
  const tri = (a: Vector3, b: Vector3, c: Vector3, mat: number, outward: Vector3): void => {
    _n.crossVectors(_e1.subVectors(b, a), _e2.subVectors(c, a));
    if (_n.lengthSq() < 1e-10) return;
    if (_n.dot(outward) < 0) tris.push({ a, b: c, c: b, mat });
    else tris.push({ a, b, c, mat });
  };

  /**
   * Faixa entre duas seções: de a para b sobe pela seção e de a para d vai para a frente, então a
   * normal aponta para fora do lado esquerdo; no lado direito (espelhado) a ordem inverte.
   */
  const quad = (a: Vector3, b: Vector3, c: Vector3, d: Vector3, mat: number, s: number): void => {
    // Produto das duas diagonais: dá a direção da face mesmo quando um lado do quadrilátero some.
    const out = new Vector3().crossVectors(_e1.subVectors(b, d), _e2.subVectors(c, a));

    if (s < 0) out.negate();
    tri(a, b, c, mat, out);
    tri(a, c, d, mat, out);
  };

  const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y - BODY_Y, z);
  const bands = rings[0].length - 1;

  for (let i = 0; i < rings.length - 1; i++) {
    const A = rings[i];
    const B = rings[i + 1];

    for (let k = 0; k < bands; k++) {
      const zm = (A[k][2] + A[k + 1][2] + B[k][2] + B[k + 1][2]) / 4;
      const sideGlass = inside(zm, SIDE_GLASS);
      let mat = MAT_PAINT;

      if (k === 4 && sideGlass) mat = MAT_TRIM; // friso escuro embaixo da janela
      if (k === 5 && sideGlass) mat = inside(zm, B_PILLAR) ? MAT_DARK : MAT_GLASS;
      if (k >= 8 && (inside(zm, WINDSHIELD) || inside(zm, REAR_WINDOW))) mat = MAT_GLASS;

      for (const s of [1, -1]) {
        const [ax0, ay0, az0] = A[k];
        const [ax1, ay1, az1] = A[k + 1];
        const [bx0, by0, bz0] = B[k];
        const [bx1, by1, bz1] = B[k + 1];

        quad(v(s * ax0, ay0, az0), v(s * ax1, ay1, az1), v(s * bx1, by1, bz1), v(s * bx0, by0, bz0), mat, s);
      }
    }

    // Fundo: liga as duas soleiras.
    const [ax, ay, az] = A[0];
    const [bx, by, bz] = B[0];
    const down = new Vector3(0, -1, 0);

    tri(v(ax, ay, az), v(-ax, ay, az), v(-bx, by, bz), MAT_DARK, down);
    tri(v(ax, ay, az), v(-bx, by, bz), v(bx, by, bz), MAT_DARK, down);
  }

  // Faces da frente e da traseira: laços concêntricos e, no meio, um leque.
  for (const [outer, dir, bulge] of [[rings[rings.length - 1], 1, 0.02], [rings[0], -1, 0.015]] as const) {
    const { loops, center } = faceLoops(outer, dir, bulge);
    const out = new Vector3(0, 0, dir);
    const c = v(...center);

    for (let j = 0; j < loops.length; j++) {
      const L = loops[j];
      const M = loops[j + 1];

      for (let i = 0; i < L.length; i++) {
        const i2 = (i + 1) % L.length;

        if (M) {
          tri(v(...L[i]), v(...L[i2]), v(...M[i2]), MAT_PAINT, out);
          tri(v(...L[i]), v(...M[i2]), v(...M[i]), MAT_PAINT, out);
        } else {
          tri(c, v(...L[i]), v(...L[i2]), MAT_PAINT, out);
        }
      }
    }
  }

  // Geometria não indexada (cada face com sua normal), agrupada por material.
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

// -- Peças coladas na carroceria --

type Pt = [number, number];

/** Placa fina com o contorno dado (no plano XY local), saindo `depth` para +Z. */
function plate(pts: Pt[], depth: number, mat: Material, mirror = false): Mesh {
  // ExtrudeGeometry acerta o sentido do contorno sozinha, então espelhar é só trocar o sinal de x.
  const shape = new Shape(pts.map(([x, y]) => new Vector2(mirror ? -x : x, y)));

  return new Mesh(new ExtrudeGeometry(shape, { depth, bevelEnabled: false }), mat);
}

/** Polígono regular (para os "olhos" dos faróis), como placa. */
function disc(r: number, sides: number, depth: number, mat: Material): Mesh {
  const pts: Pt[] = [];

  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + Math.PI / sides;

    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }

  return plate(pts, depth, mat);
}

class Sticker {
  private readonly ray = new Raycaster();
  private readonly basis = new Matrix4();

  constructor(private readonly body: Mesh, private readonly parent: Group) {
    body.updateMatrixWorld(true);
  }

  /**
   * Faixa colada na superfície (faróis, lanternas): segue a curva da carroceria em vez de ser uma
   * placa reta. `path` é a linha do meio, de uma ponta à outra: [x, y, z aproximado, meia-altura].
   * Cada borda é projetada na carroceria por um raio que sai de fora em direção a `from` (um ponto
   * dentro do carro); meia-altura 0 deixa a ponta em bico.
   */
  ribbon(path: [number, number, number, number][], mat: Material, from: P3, lift: number, yShift = 0, hScale = 1): Mesh {
    const inner = new Vector3(from[0], from[1] - BODY_Y, from[2]);
    const project = (x: number, y: number, z: number): Vector3 => {
      const p = new Vector3(x, y - BODY_Y, z);
      const origin = inner.clone().addScaledVector(p.clone().sub(inner), 4);

      this.ray.set(origin, inner.clone().sub(origin).normalize());
      const hit = this.ray.intersectObject(this.body, false)[0];

      if (!hit || !hit.face) return p;
      const n = hit.face.normal.clone();

      if (n.dot(this.ray.ray.direction) > 0) n.negate();

      return hit.point.addScaledVector(n, lift);
    };
    const top = path.map(([x, y, z, h]) => project(x, y + yShift + h * hScale, z));
    const bottom = path.map(([x, y, z, h]) => project(x, y + yShift - h * hScale, z));
    const pos: number[] = [];
    const push = (a: Vector3, b: Vector3, c: Vector3): void => {
      // normal para fora (para longe de `from`)
      const n = new Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
      const mid = a.clone().add(b).add(c).divideScalar(3).sub(inner);

      if (n.lengthSq() < 1e-12) return;
      if (n.dot(mid) < 0) pos.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
      else pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    };

    for (let i = 0; i < path.length - 1; i++) {
      push(top[i], bottom[i], bottom[i + 1]);
      push(top[i], bottom[i + 1], top[i + 1]);
    }

    const geo = new BufferGeometry();

    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const mesh = new Mesh(geo, mat);

    this.parent.add(mesh);

    return mesh;
  }

  /**
   * Cola `obj` onde o raio (origem em altura a partir do chão) encontra a carroceria. O +Z local
   * da peça aponta para fora da face e o +Y local segue `up` (projetado na face).
   */
  stick(obj: Object3D, origin: [number, number, number], dir: [number, number, number], up: [number, number, number] = [0, 1, 0], lift = 0.002): Vector3 | null {
    const o = new Vector3(origin[0], origin[1] - BODY_Y, origin[2]);
    const d = new Vector3(...dir).normalize();

    this.ray.set(o, d);
    const hit = this.ray.intersectObject(this.body, false)[0];

    if (!hit || !hit.face) return null;
    const n = hit.face.normal.clone();

    if (n.dot(d) > 0) n.negate();
    const upV = new Vector3(...up);
    const y = upV.sub(n.clone().multiplyScalar(upV.dot(n))).normalize();
    const x = new Vector3().crossVectors(y, n);

    this.basis.makeBasis(x, y, n);
    obj.quaternion.setFromRotationMatrix(this.basis);
    obj.position.copy(hit.point).addScaledVector(n, lift);
    this.parent.add(obj);

    return n;
  }
}

/** Caixa colocada em altura a partir do chão (o nó `body` fica em BODY_Y). */
function box(w: number, h: number, d: number, x: number, y: number, z: number, mat: Material, rotX = 0, rotY = 0, rotZ = 0): Mesh {
  const m = new Mesh(new BoxGeometry(w, h, d), mat);

  m.position.set(x, y - BODY_Y, z);
  m.rotation.set(rotX, rotY, rotZ);

  return m;
}

interface Mats {
  dark: Material;
  trim: Material;
  grille: Material;
  chrome: Material;
  headlight: Material;
  headlightHousing: Material;
  taillight: Material;
  magenta: Material;
  white: Material;
}

/** Faróis, grades, entradas de ar, lanternas, retrovisores, escapamentos e aerodinâmica. */
function addDetails(bodyMesh: Mesh, body: Group, m: Mats): void {
  const st = new Sticker(bodyMesh, body);

  for (const s of [1, -1]) {
    const L = s > 0; // lado esquerdo (+x)

    // -- Grade dupla (os "rins"): moldura cromada com o miolo escuro e frisos --
    const kidney: Pt[] = [[-0.095, -0.06], [0.085, -0.068], [0.1, -0.022], [0.095, 0.056], [0.068, 0.072], [-0.078, 0.066], [-0.1, 0.034]];
    const frame = plate(kidney, 0.012, m.chrome, !L);

    st.stick(frame, [s * 0.112, 0.42, 3], [0, 0, -1]);
    const core = plate(kidney.map(([x, y]) => [x * 0.82, y * 0.78] as Pt), 0.02, m.grille, !L);

    st.stick(core, [s * 0.112, 0.42, 3], [0, 0, -1]);
    for (let i = -2; i <= 2; i++) {
      const slat = new Mesh(new BoxGeometry(0.008, 0.095, 0.012), m.chrome);

      slat.position.set(i * 0.026, 0, 0.02);
      core.add(slat);
    }

    // -- Farol: alongado, estreito e inclinado. Começa em bico junto da grade, sobe para fora e
    //    termina em bico na curva do para-lama. Por dentro, uma sobrancelha de LED e dois "olhos". --
    const mx = (path: [number, number, number, number][]): [number, number, number, number][] => path.map(([x, y, z, h]) => [s * x, y, z, h]);
    const lampPath = mx([
      [0.215, 0.49, 1.8, 0.003], [0.28, 0.502, 1.79, 0.028], [0.36, 0.522, 1.76, 0.036], [0.45, 0.546, 1.72, 0.036],
      [0.53, 0.568, 1.68, 0.031], [0.6, 0.588, 1.63, 0.023], [0.66, 0.604, 1.57, 0.012], [0.7, 0.614, 1.52, 0.002],
    ]);
    const noseCenter: P3 = [0, 0.45, 1.0];

    st.ribbon(lampPath, m.headlightHousing, noseCenter, 0.005, 0, 1.25);
    st.ribbon(lampPath, m.headlight, noseCenter, 0.009, 0.026, 0.3);
    for (const [ex, ey, ez, r] of [[0.35, 0.512, 1.765, 0.026], [0.455, 0.537, 1.72, 0.024]] as [number, number, number, number][]) {
      const eye = disc(r, 8, 0.006, m.headlight);
      const ring = disc(r * 0.55, 8, 0.008, m.headlightHousing);

      ring.position.z = 0.001;
      eye.add(ring);
      st.stick(eye, [s * ex * 3, (ey - 0.45) * 3 + 0.45, (ez - 1) * 3 + 1], [-s * ex, 0.45 - ey, 1 - ez], [0, 1, 0], 0.007);
    }

    // -- Entradas de ar da frente (nas pontas do para-choque) --
    const intake = plate([[-0.14, -0.06], [0.12, -0.065], [0.17, 0.05], [0.12, 0.065], [-0.1, 0.04]], 0.01, m.grille, !L);

    st.stick(intake, [s * 0.5, 0.3, 3], [0, 0, -1]);
    // aleta no meio da entrada
    const fin = new Mesh(new BoxGeometry(0.26, 0.012, 0.016), m.dark);

    fin.position.set(0, 0, 0.012);
    fin.rotation.z = L ? 0.08 : -0.08;
    intake.add(fin);

    // -- Saídas de ar do capô: três fendas inclinadas de cada lado --
    for (let i = 0; i < 3; i++) {
      const z = 1.2 + i * 0.1;
      const vent = plate([[-0.11, -0.018], [0.09, -0.018], [0.13, 0.018], [-0.07, 0.018]], 0.008, m.grille, L);

      st.stick(vent, [s * (0.5 - i * 0.02), 3, z], [0, -1, 0], [0, 0, 1]);
    }

    // -- Guelra atrás da roda da frente (lateral): moldura e três fendas --
    const gill = plate([[-0.1, -0.07], [0.1, -0.07], [0.12, 0.07], [-0.08, 0.07]], 0.008, m.trim);

    st.stick(gill, [s * 3, 0.47, 0.6], [-s, 0, 0]);
    for (let i = -1; i <= 1; i++) {
      const slit = new Mesh(new BoxGeometry(0.15, 0.016, 0.01), m.grille);

      slit.position.set(0.01, i * 0.035, 0.008);
      slit.rotation.z = 0.25;
      gill.add(slit);
    }

    // -- Entrada de ar atrás da roda traseira (para-choque) --
    const rearVent = plate([[-0.07, -0.05], [0.07, -0.05], [0.07, 0.04], [-0.04, 0.05]], 0.008, m.grille);

    st.stick(rearVent, [s * 3, 0.36, -1.58], [-s, 0, 0]);

    // -- Lanterna traseira: alongada e inclinada, da tampa até a lateral, contornando a quina --
    const tailPath = mx([
      [0.16, 0.655, -1.81, 0.003], [0.24, 0.66, -1.805, 0.03], [0.34, 0.665, -1.795, 0.04], [0.44, 0.67, -1.78, 0.042],
      [0.54, 0.68, -1.755, 0.04], [0.63, 0.692, -1.71, 0.033], [0.71, 0.704, -1.65, 0.02], [0.77, 0.715, -1.585, 0.003],
    ]);
    const tailCenter: P3 = [0, 0.5, -1.0];

    st.ribbon(tailPath, m.headlightHousing, tailCenter, 0.005);
    st.ribbon(tailPath, m.taillight, tailCenter, 0.009, -0.004, 0.62);
    // refletor vertical na quina do para-choque
    st.ribbon(mx([[0.6, 0.33, -1.74, 0.002], [0.63, 0.36, -1.73, 0.012], [0.66, 0.4, -1.71, 0.012], [0.69, 0.43, -1.69, 0.002]]), m.taillight, tailCenter, 0.006);

    // -- Retrovisor (estilo de corrida: haste escura e capa branca) --
    body.add(box(0.05, 0.03, 0.05, s * 0.86, 0.82, 0.46, m.dark));
    body.add(box(0.15, 0.085, 0.13, s * 0.94, 0.86, 0.45, m.white, 0, s * 0.12));
    body.add(box(0.12, 0.06, 0.01, s * 0.94, 0.86, 0.383, m.chrome, 0, s * 0.12));

    // -- Saias laterais e canards --
    body.add(box(0.05, 0.05, 1.2, s * 0.87, 0.125, -0.0, m.dark));
    for (const [cy, len] of [[0.27, 0.12], [0.35, 0.09]]) {
      // aleta horizontal saindo da quina do para-choque
      const canard = new Mesh(new BoxGeometry(0.15, 0.014, len).translate(0, 0, len / 2 - 0.01), m.dark);

      st.stick(canard, [s * 1.6, cy, 2.4], [-s * 0.85, 0, -0.75]);
    }

    // -- Suportes da asa (pescoço de cisne) e placas laterais --
    body.add(box(0.035, 0.36, 0.12, s * 0.38, 0.99, -1.52, m.dark, -0.18));
    body.add(box(0.025, 0.2, 0.46, s * 0.97, 1.13, -1.57, m.dark));
    body.add(box(0.027, 0.04, 0.46, s * 0.97, 1.235, -1.57, m.magenta));

    // -- Escapamentos (dois, no centro do difusor) --
    const pipe = new Mesh(new CylinderGeometry(0.045, 0.045, 0.1, 10).rotateX(Math.PI / 2), m.chrome);

    pipe.position.set(s * 0.13, 0.25 - BODY_Y, -1.76);
    body.add(pipe);
    const hole = new Mesh(new CircleGeometry(0.032, 10), m.grille);

    hole.position.set(s * 0.13, 0.25 - BODY_Y, -1.812);
    hole.rotation.y = Math.PI;
    body.add(hole);
  }

  // Entrada de ar central de baixo, splitter e difusor.
  const lower = plate([[-0.26, -0.05], [0.26, -0.05], [0.22, 0.045], [-0.22, 0.045]], 0.01, m.grille);

  st.stick(lower, [0, 0.26, 3], [0, 0, -1]);
  // Splitter: lâmina que acompanha o "V" da frente.
  const splitter = plate([[-0.9, -1.56], [0.9, -1.56], [0.87, -1.74], [0.62, -1.83], [0.3, -1.875], [-0.3, -1.875], [-0.62, -1.83], [-0.87, -1.74]], 0.03, m.dark);

  splitter.rotation.x = -Math.PI / 2;
  splitter.position.y = 0.07 - BODY_Y;
  body.add(splitter);
  body.add(box(1.3, 0.1, 0.14, 0, 0.21, -1.72, m.dark));
  for (const x of [-0.42, -0.25, 0.25, 0.42]) body.add(box(0.015, 0.12, 0.16, x, 0.2, -1.78, m.dark));

  // Moldura escura do difusor no para-choque traseiro: dá profundidade à parte de baixo.
  st.ribbon([[-0.6, 0.31, -1.75, 0.0], [-0.5, 0.3, -1.77, 0.04], [-0.25, 0.295, -1.79, 0.05], [0, 0.295, -1.8, 0.05], [0.25, 0.295, -1.79, 0.05], [0.5, 0.3, -1.77, 0.04], [0.6, 0.31, -1.75, 0.0]], m.dark, [0, 0.5, -1.0], 0.004);

  // Antena (barbatana) no teto.
  body.add(box(0.03, 0.05, 0.12, 0, 1.12, -0.5, m.dark, 0.2));
}

/** Asa traseira, com o nome do projeto em cima (lido pela câmera de perseguição). */
function buildWing(dark: Material): Mesh {
  const canvas = document.createElement('canvas');

  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#15171c';
  ctx.fillRect(0, 0, 512, 96);
  ctx.fillStyle = MAGENTA;
  ctx.fillRect(0, 78, 512, 8);
  ctx.fillStyle = CYAN;
  ctx.fillRect(0, 88, 512, 4);
  text(ctx, 'INTERLAKES', 256, 42, 56, '#ffffff', 440);

  const tex = new CanvasTexture(canvas);

  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  // Na face de cima da caixa o texto sairia de ponta-cabeça e espelhado para quem vê de trás.
  tex.center.set(0.5, 0.5);
  tex.rotation = Math.PI;

  const top = new MeshStandardMaterial({ map: tex, roughness: 0.5 });
  const wing = new Mesh(new BoxGeometry(1.96, 0.035, 0.38), [dark, dark, top, dark, dark, dark]);

  wing.position.set(0, 1.17 - BODY_Y, -1.57);
  wing.rotation.x = -0.08;

  return wing;
}

function buildWheel(side: 1 | -1, mats: { tire: Material; rim: Material; spoke: Material; cap: Material }): Group {
  const g = new Group();
  const tire = new Mesh(new CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_WIDTH, 16).rotateZ(Math.PI / 2), mats.tire);

  g.add(tire);
  // Ombro do pneu: um anel um pouco menor dos dois lados, para arredondar o perfil.
  const shoulder = new Mesh(new CylinderGeometry(WHEEL_RADIUS - 0.03, WHEEL_RADIUS - 0.03, WHEEL_WIDTH + 0.03, 16).rotateZ(Math.PI / 2), mats.tire);

  g.add(shoulder);

  // Aro de fora (+x na roda esquerda, -x na direita): borda clara, fundo escuro, 10 raios.
  const face = side * (WHEEL_WIDTH / 2 + 0.016);
  const lip = new Mesh(new CylinderGeometry(0.235, 0.235, 0.012, 16).rotateZ(Math.PI / 2), mats.spoke);

  lip.position.x = face;
  g.add(lip);
  const barrel = new Mesh(new CylinderGeometry(0.215, 0.215, 0.014, 16).rotateZ(Math.PI / 2), mats.rim);

  barrel.position.x = face + side * 0.002;
  g.add(barrel);

  for (let i = 0; i < 10; i++) {
    const spoke = new Mesh(new BoxGeometry(0.018, 0.17, 0.028), mats.spoke);
    const a = (i / 10) * Math.PI * 2;

    spoke.position.set(face + side * 0.01, Math.cos(a) * 0.12, Math.sin(a) * 0.12);
    spoke.rotation.x = a;
    g.add(spoke);
  }

  const cap = new Mesh(new CylinderGeometry(0.05, 0.05, 0.03, 8).rotateZ(Math.PI / 2), mats.cap);

  cap.position.x = face + side * 0.016;
  g.add(cap);

  return g;
}

/** Cria o carro GT3 (branco, magenta e ciano), pronto para o `Vehicle` clonar. */
export function createGtCar(): Group {
  const root = new Group();

  root.name = 'gt3-interlakes';

  const paint = paintMaterial();
  const glass = new MeshStandardMaterial({ color: 0x1b2433, flatShading: true, roughness: 0.12, metalness: 0.4 });
  const dark = new MeshStandardMaterial({ color: 0x15171c, flatShading: true, roughness: 0.7 });
  const trim = new MeshStandardMaterial({ color: 0x2a2f3c, flatShading: true, roughness: 0.35, metalness: 0.3 });
  const mats: Mats = {
    dark,
    trim,
    grille: new MeshStandardMaterial({ color: 0x0b0c10, flatShading: true, roughness: 0.8 }),
    chrome: new MeshStandardMaterial({ color: 0xb8bfcc, flatShading: true, roughness: 0.25, metalness: 0.7 }),
    headlight: new MeshStandardMaterial({ color: 0xffe14d, emissive: 0xffc400, emissiveIntensity: 1.2, roughness: 0.3 }),
    headlightHousing: new MeshStandardMaterial({ color: 0x1a1d26, flatShading: true, roughness: 0.2, metalness: 0.5 }),
    taillight: new MeshStandardMaterial({ color: 0xff2a3a, emissive: 0xd0001c, emissiveIntensity: 0.9, roughness: 0.3 }),
    magenta: new MeshStandardMaterial({ color: MAGENTA, flatShading: true, roughness: 0.5 }),
    white: new MeshStandardMaterial({ color: WHITE, flatShading: true, roughness: 0.45 }),
  };

  // -- Carroceria (nó animado pelo Vehicle: inclina nas curvas, agacha e mergulha) --
  const body = new Group();

  body.name = 'body';
  body.position.y = BODY_Y;
  const shell = new Mesh(buildBodyGeometry(), [paint, glass, dark, trim]);

  body.add(shell);
  addDetails(shell, body, mats);
  body.add(buildWing(dark));
  root.add(body);

  // -- Assoalho (não inclina, como no caminhão): tapa a vista por baixo, entre as rodas --
  const underside = new Mesh(new BoxGeometry(1.26, 0.14, 3.0), dark);

  underside.name = 'underside';
  underside.position.y = 0.21;
  root.add(underside);

  // -- Rodas --
  const wheelMats = {
    tire: new MeshStandardMaterial({ color: 0x1c1d21, flatShading: true, roughness: 0.9 }),
    rim: new MeshStandardMaterial({ color: 0x23262e, flatShading: true, roughness: 0.5, metalness: 0.3 }),
    spoke: new MeshStandardMaterial({ color: 0xc4cad6, flatShading: true, roughness: 0.3, metalness: 0.6 }),
    cap: mats.magenta,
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

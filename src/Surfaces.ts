import type { CubeTexture, Euler, Mesh, Object3D } from 'three';
import { BufferAttribute, CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, NoColorSpace, RepeatWrapping, RGBAFormat } from 'three';

import { LAWN_UNIFORMS, random, tileNoise } from './Lawn';
import { SKID_LENGTH } from './Rubber';

/**
 * O acabamento das superfícies: grão do asfalto e borracha, concreto, pintura, metal, vidro, assentos,
 * lona e folhas. Como o gramado (Lawn.ts), é tudo desenhado no shader dos materiais que já existem, a
 * partir da posição, com uma textura só, feita aqui: nenhuma malha, chamada de desenho ou imagem a mais.
 *
 * `dressModels` diz do que é feito cada material dos modelos (antes de montar a pista) e
 * `paintSurfaces` troca os shaders (depois do gramado).
 */

/** Um metro no mundo (METERS, em Cars.ts). */
const METER = 0.31;

type Surface =
  | 'track' // peças da pista: asfalto, linhas, muro e arco, separados pela cor da paleta
  | 'kerb'
  | 'block' // barreiras coloridas e a base de concreto delas
  | 'concrete' // arquibancadas e boxes: painéis, degraus e cobertura
  | 'seat' // bancos e o toldo
  | 'slat' // porta de enrolar
  | 'sheet' // chapa pintada: testeira e telhado
  | 'glass'
  | 'metal'
  | 'fabric'
  | 'paint' // pintura lisa: placas e veículos parados
  | 'foliage';

interface Finish {
  surface: Surface;
  roughness: number;
  metalness?: number;
  /** Quanto reflete do céu (0 = nada). Só para metal e vidro: nos outros clarearia a sombra. */
  sky?: number;
}

const FINISH: Record<Surface, Finish> = {
  track: { surface: 'track', roughness: 0.92 },
  kerb: { surface: 'kerb', roughness: 0.7 },
  block: { surface: 'block', roughness: 0.72 },
  concrete: { surface: 'concrete', roughness: 0.95 },
  seat: { surface: 'seat', roughness: 0.55 },
  slat: { surface: 'slat', roughness: 0.5 },
  sheet: { surface: 'sheet', roughness: 0.5 },
  glass: { surface: 'glass', roughness: 0.1, metalness: 0.35, sky: 1 },
  metal: { surface: 'metal', roughness: 0.4, metalness: 0.6, sky: 0.9 },
  fabric: { surface: 'fabric', roughness: 1 },
  paint: { surface: 'paint', roughness: 0.6 },
  foliage: { surface: 'foliage', roughness: 1 },
};

/** Do que é feito cada material (pelo nome) nos modelos cujo nome casa com a expressão; vale a primeira. '*' = os outros. */
const MODELS: [RegExp, Record<string, Surface>][] = [
  [/^track-kerbs$/, { '*': 'kerb' }],
  [/^track-/, { '*': 'track' }],
  [/^barrier/, { '*': 'block' }],
  [/^grandStand/, { blue: 'seat', glass: 'glass', road: 'paint', '*': 'concrete' }],
  [/^pitsGarage/, { blue: 'slat', glass: 'glass', road: 'paint', tankco: 'paint', '*': 'concrete' }],
  [/^pitsOffice/, { blue: 'sheet', glass: 'glass', road: 'paint', '*': 'concrete' }],
  [/^fence/, { '*': 'metal' }],
  [/^tent/, { blue: 'fabric', grass: 'fabric', '*': 'metal' }],
  [/^(radar|camera|billboard)/, { tankco: 'paint', road: 'paint', bark: 'paint', '*': 'metal' }],
  [/^(ambulance|tractor-shovel)$/, { '*': 'paint' }],
];

/** Modelos de tools/make_venue.py: metros por unidade deles e raio da frente das quinas, em metros. */
const VENUE = /^(grandStand|pits)/;
const VENUE_UNIT = (0.75 * 0.7) / 0.31;
const CORNER_RADIUS = 6.3662 * VENUE_UNIT;
/** Medidas da arquibancada (m), iguais às de lá: largura do módulo, primeira fileira, fundo das fileiras e altura em que já é cobertura. */
const MODULE = 10 * VENUE_UNIT;
const FIRST = 1.5;
const TREAD = 0.8;
const ROOF = 10.6;
const AWNING = 8.6;

/** Materiais que refletem o céu, para trocar a imagem com ele. */
const reflective = new Set<MeshStandardMaterial>();

/** Escolhe o acabamento dos materiais dos modelos. Chame antes de montar a pista, que junta as malhas. */
export function dressModels(sources: Record<string, Object3D>): void {
  // as peças da pista usam todas a mesma paleta: um material só, para trocar menos de um para o outro
  let trackMaterial: MeshStandardMaterial | null = null;

  for (const [name, source] of Object.entries(sources)) {
    const roles = MODELS.find(([test]) => test.test(name))?.[1];

    if (!roles) continue;
    source.traverse((o) => {
      const mesh = o as Mesh;

      if (!mesh.isMesh) return;
      const material = mesh.material as MeshStandardMaterial;
      const surface = roles[material.name] ?? roles['*'];

      if (surface === 'track' && material.name === 'texture') mesh.material = trackMaterial ??= material;
      finish(material, surface);
      material.userData.venue = name.startsWith('grandStand') ? 'SURF_STAND' : name.startsWith('pitsOffice') ? 'SURF_OFFICE' : '';
      if (VENUE.test(name)) addLocal(mesh, name.endsWith('Round'));
    });
  }
}

/** Dá a um material a aspereza, o metal e o desenho de uma superfície. */
export function finish(material: MeshStandardMaterial, surface: Surface): void {
  const { roughness, metalness = 0, sky } = FINISH[surface];

  Object.assign(material, { roughness, metalness });
  material.userData.surface = surface;
  if (sky) {
    material.envMapIntensity = sky;
    reflective.add(material);
  }
}

/** Troca o céu refletido nos metais e nos vidros. */
export function reflectSky(sky: CubeTexture, rotation: Euler): void {
  for (const m of reflective) {
    m.envMap = sky;
    m.envMapRotation.copy(rotation);
  }
}

/**
 * Atributo `local`: posição no módulo, em metros (ao longo da frente, altura e fundo), que não muda
 * quando ele é girado e juntado aos outros. O quarto número é um sorteio por módulo (Stands.ts).
 */
function addLocal(mesh: Mesh, corner: boolean): void {
  const pos = mesh.geometry.attributes.position;
  const local = new Float32Array(pos.count * 4);

  for (let i = 0; i < pos.count; i++) {
    let x = -pos.getX(i) * VENUE_UNIT;
    let z = pos.getZ(i) * VENUE_UNIT;

    if (corner) {
      const r = Math.hypot(x, z + CORNER_RADIUS);

      x = Math.atan2(x, z + CORNER_RADIUS) * r;
      z = r - CORNER_RADIUS;
    }
    local.set([x, pos.getY(i) * VENUE_UNIT, z, 0], 4 * i);
  }
  mesh.geometry.setAttribute('local', new BufferAttribute(local, 4));
}

/** Leva a média de um desenho para 0,5 e o contraste (desvio padrão) para `spread`. */
function level(a: Float32Array, spread: number): Float32Array {
  const mean = a.reduce((s, v) => s + v, 0) / a.length;
  const dev = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length);

  return a.map((v) => Math.max(0, Math.min(1, 0.5 + ((v - mean) / dev) * spread)));
}

/**
 * Quatro desenhos em tons de cinza que emendam, um por canal: grão do asfalto (r), manchas do concreto (g),
 * riscos na vertical, de escorrido e de metal escovado (b), e raspões soltos na horizontal (a, quase todo 0).
 * De longe os três primeiros viram 0,5, que não muda a cor.
 */
function detailTexture(): DataTexture {
  const N = 512;
  const rnd = random(23);
  const grain = level(tileNoise(N, rnd, [[256, 256, 0.5], [128, 128, 0.35], [40, 40, 0.15]]), 0.2);
  const stain = level(tileNoise(N, rnd, [[6, 6, 0.35], [17, 17, 0.35], [48, 48, 0.2], [150, 150, 0.1]]), 0.2);
  const streak = level(tileNoise(N, rnd, [[30, 2, 0.4], [80, 4, 0.35], [200, 7, 0.25]]), 0.2);
  const scrape = new Float32Array(N * N);

  for (let i = 0; i < 46; i++) {
    const x0 = rnd() * N;
    const y0 = rnd() * N;
    const length = 25 + rnd() * 110;
    const slope = (rnd() - 0.5) * 0.16;
    const half = 0.8 + rnd() * 2.4;
    const tone = 0.4 + rnd() * 0.6;

    for (let x = 0; x < length; x++) {
      // afina nas pontas
      const w = half * Math.sin((Math.PI * x) / length);

      for (let y = Math.floor(-w); y <= w; y++) {
        const at = (Math.floor(y0 + y + slope * x + N) % N) * N + (Math.floor(x0 + x) % N);

        scrape[at] = Math.max(scrape[at], tone * (0.6 + 0.4 * rnd()));
      }
    }
  }

  const data = new Uint8Array(N * N * 4);

  for (let i = 0; i < N * N; i++) data.set([grain[i] * 255, stain[i] * 255, streak[i] * 255, scrape[i] * 255], 4 * i);

  return new DataTexture(data, N, N, RGBAFormat);
}

/** Largura (mundo) do desenho das marcas de pneu, em volta do traçado. */
const SKID_WIDTH = 2.4;

/** Pares de marcas de pneu, de comprimento e lugar sorteados: a pista anda na vertical da imagem, que emenda. */
function skidTexture(): CanvasTexture {
  const W = 256;
  const H = 512;
  const rnd = random(41);
  const canvas = document.createElement('canvas');

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const px = W / SKID_WIDTH;

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighten';
  for (let i = 0; i < 11; i++) {
    const x = W / 2 + (rnd() + rnd() - 1) * 0.75 * px;
    const y = rnd() * H;
    const length = (0.16 + 0.34 * rnd()) * H;
    const bend = (rnd() - 0.5) * 0.3 * px;
    const tone = 110 + rnd() * 120;

    for (const wheel of [-0.21, 0.21]) {
      const a = x + wheel * px;

      for (const oy of [-H, 0, H]) {
        const fade = ctx.createLinearGradient(0, y + oy, 0, y + oy + length);

        fade.addColorStop(0, 'rgb(0,0,0)');
        fade.addColorStop(0.35, `rgb(${tone},${tone},${tone})`);
        fade.addColorStop(0.92, `rgb(${tone},${tone},${tone})`);
        fade.addColorStop(1, 'rgb(0,0,0)');
        ctx.strokeStyle = fade;
        ctx.lineWidth = 0.075 * px;
        ctx.beginPath();
        ctx.moveTo(a, y + oy);
        ctx.quadraticCurveTo(a, y + oy + length / 2, a + bend, y + oy + length);
        ctx.stroke();
      }
    }
  }

  return new CanvasTexture(canvas);
}

const detail = detailTexture();
const skids = skidTexture();

for (const t of [detail, skids]) {
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
}

const UNIFORMS = { surfDetail: { value: detail }, surfSkids: { value: skids }, surfPatches: LAWN_UNIFORMS.lawnPatches };

const f = (n: number): string => n.toFixed(4);

const HELPERS = `
  uniform sampler2D surfDetail;
  uniform sampler2D surfPatches;
  float surfHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  // riscos de largura w a cada "period"; mais finos que um pixel, clareiam em vez de cintilar
  float surfLine(float x, float period, float w, float px) {
    float d = abs(fract(x / period - 0.5) - 0.5) * period;
    px = max(px, 1e-5);
    return (1.0 - smoothstep(0.5 * w, 0.5 * w + px, d)) * min(1.0, w / px) * (1.0 - smoothstep(0.25, 0.6, px / period));
  }
  float surfLine(float x, float period, float w) { return surfLine(x, period, w, fwidth(x)); }
  // -1 a 1, 0 na média
  float surfTone(float v) { return v * 2.0 - 1.0; }`;

/**
 * O desenho de cada superfície. Recebe `c` (a cor), `rough` e `metal` (multiplicam os do material),
 * `p` (mundo), `n` (normal da face, sem sinal), `uv` a face, no mundo, e `d`, o detalhe em `uv` a cada 6 m.
 */
const PAINT: Record<Surface, string> = {
  track: `
    // derivadas fora dos ramos: assim cada pixel só lê as texturas do ramo dele
    vec3 px = dFdx(p);
    vec3 py = dFdy(p);
    vec2 rx = dFdx(vRoad.xy);
    vec2 ry = dFdy(vRoad.xy);
    float light = max(c.r, max(c.g, c.b));
    bool flatTop = n.y > 0.8;
    // tinta apagada do grid (FAINT, em tools/make_assets.py): o asfalto aparece por baixo dela
    bool faint = flatTop && distance(c, vec3(0.352, 0.392, 0.584)) < 0.02;
    if (faint) c = vec3(0.0369, 0.0369, 0.0423);
    bool asphalt = faint || light < 0.06;
    // a borracha: a faixa larga do traçado, os dois sulcos dos pneus e as marcas soltas
    float rubber = 0.0;
    if (flatTop && abs(vRoad.x) < 3.5) {
      float load = max(vRoad.z, vRoad.w);
      vec2 k = vec2(0.42, 0.045);
      float streak = textureGrad(surfDetail, vRoad.xy * k, rx * k, ry * k).b;
      k = vec2(1.0 / ${f(SKID_WIDTH)}, 1.0 / ${f(SKID_LENGTH)});
      float skid = textureGrad(surfSkids, vRoad.xy * k + vec2(0.5, 0.0), rx * k, ry * k).r * step(abs(vRoad.x), ${f(SKID_WIDTH / 2)});
      float groove = abs(abs(vRoad.x) - 0.24) / 0.15;
      rubber = (0.25 + 0.75 * load) * (0.62 * exp(-vRoad.x * vRoad.x * 1.1) * (0.35 + 1.1 * streak) + 0.3 * exp(-groove * groove));
      rubber = clamp(rubber + skid * (0.15 + 0.85 * vRoad.z + 0.3 * vRoad.w), 0.0, 1.0);
    }
    if (asphalt) {
      mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
      vec2 far = turn * p.xz;
      vec2 fx = turn * px.xz;
      vec2 fy = turn * py.xz;
      float grain = 0.6 * surfTone(textureGrad(surfDetail, p.xz / 1.7, px.xz / 1.7, py.xz / 1.7).r) + 0.4 * surfTone(textureGrad(surfDetail, far / 6.1, fx / 6.1, fy / 6.1).r);
      float patches = surfTone(textureGrad(surfPatches, far / 19.0, fx / 19.0, fy / 19.0).r);
      c *= 1.3 * (1.0 + 0.34 * grain + 0.3 * patches);
      c *= 1.0 - 0.66 * rubber;
      rough = 1.0 - 0.3 * rubber + 0.08 * grain;
      if (faint) c = mix(c, vec3(0.5), 0.35);
    } else if (flatTop && min(c.r, c.b) > 0.9) {
      // tinta das linhas: gasta no grão do asfalto, mais ainda onde os carros passam
      float grain = textureGrad(surfDetail, p.xz / 1.7, px.xz / 1.7, py.xz / 1.7).r;
      float worn = smoothstep(0.62, 0.9, grain + 0.3 * rubber);
      c *= 0.93 * (1.0 - 0.45 * worn) * (1.0 - 0.35 * rubber);
    } else if (c.b >= c.g) {
      // concreto: o pátio dos boxes, visto de cima; o muro e a lateral do elevado, ao longo da pista
      vec2 q = flatTop ? p.xz : vec2(vRoad.y, p.y);
      vec2 qx = flatTop ? px.xz : vec2(rx.y, px.y);
      vec2 qy = flatTop ? py.xz : vec2(ry.y, py.y);
      vec2 qw = abs(qx) + abs(qy);
      vec4 w = textureGrad(surfDetail, q / 2.6, qx / 2.6, qy / 2.6);
      c *= 1.0 + 0.16 * surfTone(w.g) + 0.04 * surfTone(w.r);
      if (flatTop) {
        c *= 1.0 - 0.35 * max(surfLine(q.x, 1.9, 0.02, qw.x), surfLine(q.y, 1.9, 0.02, qw.y));
      } else {
        vec2 k = vec2(0.32, 0.45);
        c *= 1.0 + 0.09 * surfTone(textureGrad(surfDetail, q * k, qx * k, qy * k).b);
        c *= 1.0 - 0.4 * surfLine(q.x, 1.875, 0.018, qw.x);
        // raspões de pneu e de lataria
        k = vec2(0.27, 0.77);
        c *= 1.0 - 0.42 * textureGrad(surfDetail, q * k, qx * k, qy * k).a;
      }
    } else {
      // tinta do arco da largada
      c *= 1.0 + 0.05 * surfTone(textureGrad(surfPatches, p.xy / 2.0, px.xy / 2.0, py.xy / 2.0).r);
      rough = 0.65;
    }`,
  kerb: `
    float rub = (0.35 + 0.65 * max(vRoad.z, vRoad.w)) * smoothstep(1.7, 0.5, abs(vRoad.x));
    float streak = texture2D(surfDetail, vec2(vRoad.x * 0.6, vRoad.y * 0.06)).b;
    float grain = texture2D(surfDetail, p.xz / 1.7).r;
    float stain = surfTone(texture2D(surfDetail, p.xz / 3.3).g);
    // dentes atravessados, a tinta gasta mostrando o concreto e a borracha de quem corta a curva
    float tooth = abs(fract(vRoad.y / 0.3) - 0.5) * 2.0;
    float near = 1.0 - smoothstep(0.08, 0.2, fwidth(vRoad.y));
    c *= 1.0 + 0.09 * stain + 0.12 * near * (smoothstep(0.25, 0.75, tooth) - 0.5);
    float worn = smoothstep(0.72, 1.0, grain + 0.16 * stain);
    c = mix(c, vec3(0.3, 0.29, 0.29), 0.38 * worn);
    c *= 1.0 - 0.5 * rub * smoothstep(0.35, 0.8, streak);
    rough = 1.0 + 0.3 * worn;`,
  block: `
    float stain = surfTone(d.g);
    float drip = surfTone(texture2D(surfDetail, uv / vec2(2.3, 1.7)).b);
    bool bare = c.r > 0.07 && c.r < 0.12 && c.b > 0.17 && c.b < 0.22;
    if (bare) {
      c *= 1.0 + 0.2 * stain + 0.16 * drip;
      rough = 1.3;
    } else {
      float worn = smoothstep(0.72, 0.95, texture2D(surfDetail, uv / 0.9).r + 0.12 * stain);
      c *= 1.0 + 0.1 * stain + 0.05 * drip;
      c = mix(c, vec3(0.42, 0.42, 0.44), 0.35 * worn);
      if (n.y < 0.8) c *= 1.0 - 0.45 * texture2D(surfDetail, uv / vec2(2.9, 1.2)).a;
      rough = 1.0 + 0.2 * stain;
    }`,
  concrete: `
    float along = abs(ln.x) > 0.7 ? vLocal.z : vLocal.x;
    float up = abs(ln.y);
    #ifdef SURF_STAND
    if (vLocal.y > ${f(ROOF)} && up > 0.7) {
      // cobertura de chapa: ondas, emendas dos painéis e terças
      float wave = surfLine(vLocal.x, 0.7, 0.16);
      float seam = max(surfLine(vLocal.x, ${f(MODULE / 4)}, 0.08), surfLine(vLocal.z, 2.7, 0.14));
      float sheet = surfHash(vec2(floor(vLocal.x / ${f(MODULE / 4)}) + 7.0 * vLocal.w, floor(vLocal.z / 2.7)));
      c *= vec3(0.93, 0.96, 1.0) * (0.97 + 0.08 * (sheet - 0.5) + 0.05 * surfTone(d.b));
      c *= (1.0 - 0.13 * wave) * (1.0 - 0.3 * seam);
      rough = 0.62;
    } else
    #endif
    {
      float stain = surfTone(d.g);
      if (up > 0.7) {
        c *= 0.93 + 0.12 * stain + 0.05 * surfTone(d.r);
        #ifdef SURF_STAND
          // quina dos degraus
          if (vLocal.z > ${f(FIRST - 0.5)} && vLocal.y < 7.0) c *= 1.0 - 0.22 * surfLine(vLocal.z - ${f(FIRST)} - 0.05, ${f(TREAD / 2)}, 0.06);
        #else
          // laje: manta em faixas
          if (vLocal.y > 2.0) c *= 0.86 - 0.16 * surfLine(vLocal.x, 1.9, 0.06);
        #endif
      } else {
        float drip = surfTone(texture2D(surfDetail, vec2(along / 5.0, vLocal.y / 6.0)).b);
        float panel = surfHash(vec2(floor(along / ${f(MODULE / 4)}) + 13.0 * vLocal.w, floor(vLocal.y / 2.7)));
        float joint = max(surfLine(along, ${f(MODULE / 4)}, 0.05), surfLine(vLocal.y, 2.7, 0.05));
        c *= 1.0 + 0.1 * stain + 0.08 * drip + 0.07 * (panel - 0.5);
        c *= 1.0 - 0.3 * joint;
        // o pé da parede, mais escuro
        c *= 1.0 - 0.2 * (1.0 - smoothstep(0.1, 0.6, vLocal.y));
      }
    }`,
  seat: `
    if (vLocal.y > ${f(AWNING)}) {
      // toldo: panos costurados
      c *= 1.0 + 0.1 * surfTone(d.g) + 0.06 * surfTone(d.b);
      c *= 1.0 - 0.25 * surfLine(vLocal.x, ${f(MODULE / 8)}, 0.06);
      rough = 1.8;
    } else {
      // um assento a cada 55 cm; o tom muda por setor, por fileira e por assento
      float row = floor((vLocal.z - ${f(FIRST + 0.3)}) / ${f(TREAD)});
      float chair = floor(vLocal.x / 0.55);
      float sector = floor(vLocal.x / ${f(MODULE / 2)}) + 31.0 * vLocal.w;
      float seen = 1.0 - smoothstep(0.25, 0.7, fwidth(vLocal.x) / 0.55);
      float one = surfHash(vec2(chair + 57.0 * vLocal.w, row));
      float tone = 0.2 * (surfHash(vec2(sector, 3.0)) - 0.5) + 0.14 * (surfHash(vec2(row, 5.0 + sector)) - 0.5) + 0.22 * seen * (one - 0.5);
      // uns setores e uns assentos mais desbotados pelo sol
      c = mix(c, vec3(0.16, 0.38, 0.72), 0.3 * seen * step(0.92, one) + 0.16 * surfHash(vec2(sector, 9.0)));
      c *= 1.0 + tone;
      c *= 1.0 - 0.55 * surfLine(vLocal.x, 0.55, 0.07);
    }`,
  slat: `
    float dirt = surfTone(texture2D(surfDetail, vec2(vLocal.x / 4.0, vLocal.y / 5.0)).b);
    c *= (1.0 + 0.07 * dirt) * (1.0 - 0.3 * surfLine(vLocal.y, 0.26, 0.05));`,
  sheet: `
    float along = abs(ln.y) > 0.4 ? vLocal.z : (abs(ln.x) > 0.7 ? vLocal.z : vLocal.x);
    float sheet = surfHash(vec2(floor(along / 2.1), 4.0));
    c *= 1.0 + 0.1 * (sheet - 0.5) + 0.07 * surfTone(d.b) + 0.05 * surfTone(d.g);
    c *= 1.0 - 0.28 * surfLine(along, 0.525, 0.05);
    rough = 1.0 + 0.25 * surfTone(d.g);`,
  glass: `
    // cada vidro com um tom, e uma persiana meio fechada aqui e ali
    float along = abs(ln.x) > 0.7 ? vLocal.z : vLocal.x;
    #if defined(SURF_OFFICE)
      // duas janelas de quatro vidros, entre os montantes de tools/make_venue.py
      float first = along < 8.4 ? 0.847 : 8.891;
      float pane = surfHash(vec2(floor((along - first) / 1.799) + (along < 8.4 ? 0.0 : 5.0) + 17.0 * vLocal.w, 2.0));
    #elif defined(SURF_STAND)
      float pane = surfHash(vec2(floor(along / ${f(MODULE / 8)}) + 17.0 * vLocal.w, 2.0));
    #else
      // portas e janelas pequenas: um vidro só
      float pane = 0.5;
    #endif
    c *= 0.75 + 0.6 * pane;
    float blind = step(0.72, pane) * step(1.75 + 0.6 * fract(pane * 37.0), vLocal.y);
    c = mix(c, vec3(0.3, 0.31, 0.3) * (1.0 - 0.3 * surfLine(vLocal.y, 0.12, 0.03)), 0.55 * blind);
    metal = 1.0 - blind;
    rough = 1.0 + 0.6 * d.g + 3.0 * blind;
    #ifdef SURF_STAND
      c *= 1.0 - 0.6 * surfLine(along, ${f(MODULE / 8)}, 0.08);
    #endif`,
  metal: `
    float brushed = surfTone(texture2D(surfDetail, uv / vec2(0.55, 1.4)).b);
    // puxado para o quente: o reflexo do céu já traz o azul
    c *= vec3(1.12, 1.0, 0.8) * (1.0 + 0.12 * brushed + 0.1 * surfTone(d.g));
    rough = 1.0 + 0.3 * surfTone(d.g) + 0.15 * brushed;`,
  fabric: `
    c *= 1.0 + 0.14 * surfTone(d.g) + 0.08 * surfTone(d.b);`,
  paint: `
    c *= 1.0 + 0.09 * surfTone(d.g);
    rough = 1.0 + 0.25 * surfTone(d.g);`,
  foliage: `
    if (c.g > c.r) {
      c *= 1.0 + 0.3 * surfTone(texture2D(surfDetail, uv / 1.9).g) + 0.2 * surfTone(texture2D(surfPatches, p.xz / 27.0).r);
    } else {
      c *= 1.0 + 0.3 * surfTone(texture2D(surfDetail, uv / vec2(0.8, 2.0)).b);
    }`,
};

function paint(material: MeshStandardMaterial, surface: Surface, venue: string): void {
  const road = surface === 'track' || surface === 'kerb';
  const code = PAINT[surface];
  const local = code.includes('vLocal');
  const lawn = material.onBeforeCompile;
  // nas peças da pista não há grama: sem o shader dela
  const isPainted = !road && lawn !== MeshStandardMaterial.prototype.onBeforeCompile;
  const own = [road && 'attribute vec4 road;varying vec4 vRoad;', local && 'attribute vec4 local;varying vec4 vLocal;'].filter(Boolean).join('');
  const varyings = `varying vec3 vSurf;${own}`;

  material.onBeforeCompile = (shader, renderer) => {
    // o gramado primeiro: ele procura os mesmos trechos do shader
    if (isPainted) lawn.call(material, shader, renderer);
    Object.assign(shader.uniforms, UNIFORMS);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${varyings}`).replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 surfPosition = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        surfPosition = instanceMatrix * surfPosition;
      #endif
      vSurf = (modelMatrix * surfPosition).xyz;
      ${road ? 'vRoad = road;' : ''}
      ${local ? 'vLocal = local;' : ''}`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${varyings.replace(/attribute \w+ \w+;/g, '')}\n${road ? 'uniform sampler2D surfSkids;' : ''}${HELPERS}`)
      // a cor antes do gramado diz o que é grama
      .replace('#include <map_fragment>', '#include <map_fragment>\nvec2 surfHue = diffuseColor.rb / max(diffuseColor.g, 0.001);')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float surfRough = 1.0;
        float surfMetal = 1.0;
        bool surfLawn = surfHue.x > 0.105 && surfHue.x < 0.165 && surfHue.y > 0.47 && surfHue.y < 0.55;
        {
          vec3 c = diffuseColor.rgb;
          float rough = 1.0;
          float metal = 1.0;
          vec3 p = vSurf;
          vec3 n = abs(normalize(cross(dFdx(p), dFdy(p))));
          ${local ? 'vec3 ln = normalize(cross(dFdx(vLocal.xyz), dFdy(vLocal.xyz)));' : ''}
          vec2 uv = n.y > 0.7 ? p.xz : (n.x > n.z ? p.zy : p.xy);
          ${/\bd\.[rgba]\b/.test(code) ? `vec4 d = texture2D(surfDetail, uv / ${f(6 * METER)});` : ''}
          ${code}
          if (!surfLawn) {
            diffuseColor.rgb = max(c, vec3(0.0));
            surfRough = rough;
            surfMetal = metal;
          }
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * surfRough, 0.05, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= surfMetal;');
  };
  // o Three.js reaproveita o shader pelo texto da função, que aqui é sempre o mesmo
  material.customProgramCacheKey = () => `${surface},${venue},${isPainted}`;
  if (venue) material.defines = { ...material.defines, [venue]: '' };
  material.needsUpdate = true;
}

/** Desenha as superfícies em `root`. Chame depois de `paintLawn` e com os atributos `road` e `local` já nas malhas. */
export function paintSurfaces(root: Object3D): void {
  const done = new Set<MeshStandardMaterial>();

  root.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh) return;
    for (const m of [mesh.material].flat() as MeshStandardMaterial[]) {
      const surface = m.userData.surface as Surface | undefined;

      if (!surface || done.has(m)) continue;
      done.add(m);
      paint(m, surface, m.userData.venue ?? '');
    }
  });
}

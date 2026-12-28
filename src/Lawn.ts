import type { Object3D } from 'three';
import { CanvasTexture, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, NoColorSpace, RepeatWrapping, RGBAFormat } from 'three';

/**
 * O desenho do gramado no chão: manchas de cor e folhas pintadas, sem imagem nenhuma em assets/.
 *
 * As manchas são as mesmas da grama 3D (Grass.ts usa `LAWN_GLSL` também), no mesmo lugar: onde as
 * folhas de verdade acabam, o chão continua com a cor delas. Tudo sai da posição no mundo, então as
 * peças vizinhas emendam sem costura e não precisam de coordenadas de textura.
 */

/** Cor (sRGB) do chão de grama: a do plano em racing.example.ts e a das peças de decoração. */
export const GRASS_COLOR = 0x328260;
/** Cor das folhas nas manchas claras e nas escuras, em relação à do chão. */
const LIGHT = [2.7, 1.75, 1.05];
const DARK = [0.95, 1.05, 0.98];
/** Tamanho (m) do desenho das manchas pequenas e das grandes, que aparecem de longe. */
const PATCH_SIZE = 36;
const PATCH_SIZE_FAR = 131;
/** Tamanho (m) do desenho das folhas, e de uma segunda cópia maior, que aparece de mais longe. */
const BLADES_SIZE = 1.6;
const BLADES_SIZE_FAR = 8.3;
/** Contraste das folhas pintadas (0 = liso). */
const BLADES_CONTRAST = 1.7;
/** Brilho médio do chão: o de um tufo, entre o pé escuro e a ponta. */
export const LAWN_SHADE = 0.86;

const glsl = (n: number): string => n.toFixed(4);
const vec3 = (c: number[]): string => `vec3(${c.map(glsl).join(', ')})`;

export function random(seed: number): () => number {
  let s = seed;

  return () => {
    s = (s * 16807) % 2147483647;

    return s / 2147483647;
  };
}

/** Soma de ruídos suaves (0 a 1) que se repete sem emenda. `layers`: células na horizontal e na vertical e peso de cada um. */
export function tileNoise(N: number, rnd: () => number, layers: [cellsX: number, cellsY: number, weight: number][]): Float32Array {
  const sum = new Float32Array(N * N);
  const smooth = (t: number): number => t * t * (3 - 2 * t);

  for (const [cx, cy, weight] of layers) {
    const grid = Float32Array.from({ length: cx * cy }, rnd);
    // as colunas são as mesmas em toda linha
    const x0 = Int32Array.from({ length: N }, (_, x) => Math.floor((x / N) * cx));
    const x1 = x0.map((x) => (x + 1) % cx);
    const u = Float64Array.from({ length: N }, (_, x) => smooth((x / N) * cx - x0[x]));

    for (let y = 0; y < N; y++) {
      const fy = (y / N) * cy;
      const y0 = Math.floor(fy);
      const v = smooth(fy - y0);
      const above = y0 * cx;
      const below = ((y0 + 1) % cy) * cx;

      for (let x = 0; x < N; x++) {
        const top = grid[above + x0[x]] * (1 - u[x]) + grid[above + x1[x]] * u[x];
        const bottom = grid[below + x0[x]] * (1 - u[x]) + grid[below + x1[x]] * u[x];

        sum[y * N + x] += (top * (1 - v) + bottom * v) * weight;
      }
    }
  }

  return sum;
}

/** Manchas: ruído suave em várias escalas, que se repete sem emenda. */
function patchTexture(): DataTexture {
  const N = 256;
  const sum = tileNoise(N, random(11), [[8, 8, 0.35], [16, 16, 0.35], [40, 40, 0.18], [80, 80, 0.12]]);
  const data = new Uint8Array(N * N * 4);

  sum.forEach((s, i) => data.fill(Math.round(s * 255), 4 * i, 4 * i + 4));
  const texture = new DataTexture(data, N, N, RGBAFormat);

  texture.magFilter = LinearFilter;

  return texture;
}

/** Folhas vistas de cima, em tons de cinza: pé escuro, ponta clara, umas por cima das outras. `mean` é o tom médio. */
function bladesTexture(): { texture: CanvasTexture; mean: number } {
  const N = 512;
  const rnd = random(5);
  const canvas = document.createElement('canvas');

  canvas.width = canvas.height = N;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  ctx.fillStyle = 'rgb(105,105,105)';
  ctx.fillRect(0, 0, N, N);
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * N;
    const y = rnd() * N;
    const angle = rnd() * Math.PI * 2;
    const length = 14 + rnd() * 14;
    const half = 2 + rnd() * 1.2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const tone = 150 + rnd() * 75;

    // a folha que passa da borda aparece do outro lado, para a textura emendar
    for (const ox of [-N, 0, N]) {
      for (const oy of [-N, 0, N]) {
        const px = x + ox;
        const py = y + oy;

        if (px < -30 || py < -30 || px > N + 30 || py > N + 30) continue;
        const shade = ctx.createLinearGradient(px, py, px + dx * length, py + dy * length);
        const root = tone * 0.6;

        shade.addColorStop(0, `rgb(${root},${root},${root})`);
        shade.addColorStop(1, `rgb(${tone},${tone},${tone})`);
        ctx.fillStyle = shade;
        ctx.beginPath();
        ctx.moveTo(px - dy * half, py + dx * half);
        ctx.lineTo(px + dy * half, py - dx * half);
        ctx.lineTo(px + dx * length, py + dy * length);
        ctx.fill();
      }
    }
  }

  const { data } = ctx.getImageData(0, 0, N, N);
  let total = 0;

  for (let i = 0; i < data.length; i += 4) total += data[i];

  return { texture: new CanvasTexture(canvas), mean: total / (N * N) / 255 };
}

const patches = patchTexture();
const blades = bladesTexture();

for (const t of [patches, blades.texture]) {
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
}
blades.texture.anisotropy = 8;

export const LAWN_UNIFORMS = {
  lawnPatches: { value: patches },
  lawnBlades: { value: blades.texture },
};

/** `lawnTint(p, dx, dy)`: cor das folhas no ponto `p` (x e z do mundo), em relação à do chão; dx e dy são as derivadas de `p`. */
export const LAWN_GLSL = `
  uniform sampler2D lawnPatches;
  vec3 lawnTint(vec2 p, vec2 dx, vec2 dy) {
    // a segunda cópia, maior e girada, esconde a repetição da primeira
    mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
    float a = textureGrad(lawnPatches, p / ${glsl(PATCH_SIZE)}, dx / ${glsl(PATCH_SIZE)}, dy / ${glsl(PATCH_SIZE)}).r;
    float b = textureGrad(lawnPatches, turn * p / ${glsl(PATCH_SIZE_FAR)}, turn * dx / ${glsl(PATCH_SIZE_FAR)}, turn * dy / ${glsl(PATCH_SIZE_FAR)}).r;
    return mix(${vec3(DARK)}, ${vec3(LIGHT)}, smoothstep(0.3, 0.72, 0.55 * a + 0.45 * b));
  }`;

/** Faz o material desenhar o gramado onde a cor dele é a da grama (o resto da peça fica igual). */
function paint(material: MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, LAWN_UNIFORMS);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vLawn;').replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 lawnPosition = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        lawnPosition = instanceMatrix * lawnPosition;
      #endif
      vLawn = (modelMatrix * lawnPosition).xz;`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vLawn;
        uniform sampler2D lawnBlades;
        ${LAWN_GLSL}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // o tom, e não o brilho: as moitas são um pouco mais claras que o chão. O verde das zebras fica de fora
        vec2 lawnHue = diffuseColor.rb / max(diffuseColor.g, 0.001);
        vec2 lawnDx = dFdx(vLawn);
        vec2 lawnDy = dFdy(vLawn);
        if (lawnHue.x > 0.105 && lawnHue.x < 0.165 && lawnHue.y > 0.47 && lawnHue.y < 0.55) {
          mat2 lawnTurn = mat2(0.6, -0.8, 0.8, 0.6);
          float near = textureGrad(lawnBlades, vLawn / ${glsl(BLADES_SIZE)}, lawnDx / ${glsl(BLADES_SIZE)}, lawnDy / ${glsl(BLADES_SIZE)}).r;
          float wide = textureGrad(lawnBlades, lawnTurn * vLawn / ${glsl(BLADES_SIZE_FAR)}, lawnTurn * lawnDx / ${glsl(BLADES_SIZE_FAR)}, lawnTurn * lawnDy / ${glsl(BLADES_SIZE_FAR)}).r;
          float leaf = (0.5 * near + 0.5 * wide) / ${glsl(blades.mean)};
          diffuseColor.rgb *= lawnTint(vLawn, lawnDx, lawnDy) * ${glsl(LAWN_SHADE)} * max(0.2, mix(1.0, leaf, ${glsl(BLADES_CONTRAST)}));
        }`,
      );
  };
  material.needsUpdate = true;
}

/** Pinta o gramado em todas as malhas de `root` que têm chão da cor da grama. */
export function paintLawn(root: Object3D): void {
  const done = new Set<MeshStandardMaterial>();
  const color = new Color(GRASS_COLOR);

  root.traverse((o) => {
    if (!(o as Mesh).isMesh) return;
    for (const m of [(o as Mesh).material].flat() as MeshStandardMaterial[]) {
      // as peças com paleta trazem a cor na textura; as outras, no próprio material
      if (!m.isMeshStandardMaterial || done.has(m) || !(m.map || m.color.equals(color))) continue;
      // não troca o shader de quem já tem um
      if (m.onBeforeCompile !== MeshStandardMaterial.prototype.onBeforeCompile) continue;
      done.add(m);
      paint(m);
    }
  });
}

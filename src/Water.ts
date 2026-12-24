import type { CubeTexture } from 'three';
import { BufferAttribute, BufferGeometry, Color, Matrix3, Matrix4, Mesh, MeshStandardMaterial } from 'three';

import { LAKE_LEVELS, terrainGrid, TERRAIN_SCALE } from './Terrain';

/**
 * Água dos lagos: uma cor só, sem textura, translúcida e com o reflexo do céu.
 *
 * Ela enche o relevo até uma cota (`WATER_LEVEL`): só existe onde o chão fica abaixo dela, no fundo
 * das baixadas, e a margem é a linha em que o chão sai da água. Nada é desenhado à mão, então ela
 * não tem como passar por cima da pista nem dos objetos, que ficam todos em chão mais alto.
 *
 * O reflexo sai direto das imagens do céu (`scene.background`), sem desenhar a cena de novo. O que
 * está em volta do lago não aparece nele: no lugar, uma faixa escura de mata junto do horizonte.
 */

/** Quanto a água fica abaixo da margem plana dos lagos (unidades do modelo). */
const WATER_DROP = 0.3;
/** Altura da água (unidades do modelo). Uma só para os dois lagos. */
export const WATER_LEVEL = Math.min(...Object.values(LAKE_LEVELS)) - WATER_DROP;

/** Cor da água. */
const COLOR = 0x0a63b0;
/** Opacidade no fundo do lago, e a profundidade (m) em que ela chega a ~63% disso. */
const OPACITY = 0.82;
const CLARITY = 0.2;
/** Parte da opacidade que a água já tem na beira, para a margem ficar nítida. */
const SHALLOW = 0.4;
/** Quanto reflete olhando de cima e olhando rente à água. */
const REFLECT_MIN = 0.12;
const REFLECT_MAX = 0.6;
/** Altura das ondinhas (inclinação). */
const RIPPLE = 0.035;
/** Mata refletida: cor, altura (inclinação do raio) mínima e máxima, e quanto ela puxa para a cor da neblina. */
const WOODS_COLOR = 0x1f5a3c;
const WOODS_MIN = 0.05;
const WOODS_MAX = 0.13;
const WOODS_HAZE = 0.3;
/** O cubo do céu é espelhado em X, como o Three.js faz ao desenhar o fundo. */
const CUBE_FLIP = new Matrix3().set(-1, 0, 0, 0, 1, 0, 0, 0, 1);

const glsl = (n: number): string => n.toFixed(4);

/** Triângulos do chão que ficam, ao menos em parte, embaixo da água, e a profundidade em cada vértice. */
function floodedGround(groundY: number, waterY: number): BufferGeometry {
  const { positions, indices } = terrainGrid(groundY);
  const depth = (i: number): number => waterY - positions[3 * i + 1];
  const ids = new Map<number, number>();
  const pos: number[] = [];
  const deep: number[] = [];
  const index: number[] = [];

  for (let t = 0; t < indices.length; t += 3) {
    const tri = [indices[t], indices[t + 1], indices[t + 2]];

    if (!tri.some((i) => depth(i) > 0)) continue;
    const local = tri.map((i) => {
      let id = ids.get(i);

      if (id === undefined) {
        ids.set(i, (id = ids.size));
        // a malha fica no plano XY, que depois é deitado: y local = -z do mundo
        pos.push(positions[3 * i], -positions[3 * i + 2], 0);
        deep.push(depth(i));
      }

      return id;
    });

    index.push(...local);
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(pos.map((_, i) => (i % 3 === 2 ? 1 : 0))), 3));
  geometry.setAttribute('depth', new BufferAttribute(new Float32Array(deep), 1));
  geometry.setIndex(index);

  return geometry;
}

export class Water {
  readonly mesh: Mesh;
  private readonly time = { value: 0 };
  private readonly sky = { value: null as CubeTexture | null };
  /** Leva uma direção do mundo para o cubo do céu, com o giro que o céu tem na cena. */
  private readonly skyRotation = { value: new Matrix3() };

  /** `groundY`: altura (mundo) do chão visual onde não há relevo. */
  constructor(groundY: number) {
    const waterY = groundY + WATER_LEVEL * TERRAIN_SCALE;
    const mesh = new Mesh(floodedGround(groundY, waterY), this.createMaterial());

    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = waterY;
    mesh.receiveShadow = true;
    // antes da fumaça e das marcas de pneu, que também são transparentes
    mesh.renderOrder = -1;
    this.mesh = mesh;

    // o reflexo acompanha o céu que estiver na cena
    const rotation = new Matrix4();

    mesh.onBeforeRender = (_renderer, scene) => {
      this.sky.value = scene.background as CubeTexture;
      this.skyRotation.value
        .setFromMatrix4(rotation.makeRotationFromEuler(scene.backgroundRotation))
        .transpose()
        .premultiply(CUBE_FLIP);
    };
  }

  update(dt: number): void {
    this.time.value += dt;
  }

  private createMaterial(): MeshStandardMaterial {
    const material = new MeshStandardMaterial({ color: COLOR, roughness: 0.2, metalness: 0, transparent: true, depthWrite: false });

    material.onBeforeCompile = (shader) => {
      shader.uniforms.waterTime = this.time;
      shader.uniforms.skyMap = this.sky;
      shader.uniforms.skyRotation = this.skyRotation;
      shader.uniforms.woodsColor = { value: new Color(WOODS_COLOR) };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float depth;
          varying float vDepth;
          varying vec2 vWater;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vDepth = depth;
          vWater = position.xy;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          // depois da neblina, para a mata poder usar a cor dela
          '#include <fog_pars_fragment>',
          `#include <fog_pars_fragment>
          uniform float waterTime;
          uniform samplerCube skyMap;
          uniform mat3 skyRotation;
          uniform vec3 woodsColor;
          varying float vDepth;
          varying vec2 vWater;

          float waterHash(vec2 p) {
            vec3 q = fract(vec3(p.xyx) * 0.1031);
            q += dot(q, q.yzx + 33.33);
            return fract((q.x + q.y) * q.z);
          }
          float waterNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 u = smoothstep(0.0, 1.0, p - i);
            return mix(
              mix(waterHash(i), waterHash(i + vec2(1.0, 0.0)), u.x),
              mix(waterHash(i + vec2(0.0, 1.0)), waterHash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }
          // o que se vê na direção \`ray\` (mundo): o céu e, junto do horizonte, a mata em volta do lago
          vec3 skyAt(vec3 ray) {
            vec3 sky = textureCube(skyMap, skyRotation * ray).rgb;
            vec2 around = normalize(ray.xz);
            float tops = 0.65 * waterNoise(around * 9.0 + 40.0) + 0.35 * waterNoise(around * 27.0 + 80.0);
            float height = mix(${glsl(WOODS_MIN)}, ${glsl(WOODS_MAX)}, tops);
            vec3 woods = woodsColor;
            #ifdef USE_FOG
              woods = mix(woods, fogColor, ${glsl(WOODS_HAZE)});
            #endif
            return mix(woods, sky, smoothstep(height - 0.01, height + 0.01, ray.y));
          }
          // inclinação (x, y) de um ruído suave
          vec2 waterSlope(vec2 p) {
            vec2 i = floor(p);
            vec2 f = p - i;
            vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
            vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
            float a = waterHash(i);
            float b = waterHash(i + vec2(1.0, 0.0));
            float c = waterHash(i + vec2(0.0, 1.0));
            float d = waterHash(i + vec2(1.0, 1.0));
            float k = a - b - c + d;
            return du * vec2(b - a + k * u.y, c - a + k * u.x);
          }`,
        )
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          if (vDepth <= 0.0) discard;`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
          // ondinhas: só entortam o reflexo e o brilho, a cor continua uma só. Somem onde ficariam
          // menores que um pixel, para não cintilar de longe
          vec2 ripple = waterSlope(vWater * 0.7 + vec2(waterTime * 0.22, waterTime * 0.13));
          ripple += waterSlope(mat2(0.8, 0.6, -0.6, 0.8) * vWater * 1.7 - vec2(waterTime * 0.35, waterTime * 0.1)) * 0.6;
          vec2 pixel = fwidth(vWater);
          ripple *= ${glsl(RIPPLE)} / (1.0 + 2.0 * max(pixel.x, pixel.y));
          normal = normalize(normal + (viewMatrix * vec4(-ripple.x, 0.0, ripple.y, 0.0)).xyz);`,
        )
        .replace(
          '#include <opaque_fragment>',
          `// quanto mais rente se olha, mais ela espelha; quanto mais funda, menos se vê o fundo
          float facing = saturate(dot(normal, normalize(vViewPosition)));
          float mirror = mix(${glsl(REFLECT_MIN)}, ${glsl(REFLECT_MAX)}, pow(1.0 - facing, 3.0));
          float shore = smoothstep(0.0, 0.03, vDepth);
          float body = ${glsl(OPACITY)} * shore * (1.0 - ${glsl(1 - SHALLOW)} * exp(-vDepth / ${glsl(CLARITY)}));
          // na beirinha tudo some em poucos centímetros, sem serrilhado na margem
          mirror *= shore;
          vec3 ray = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
          // uma ondinha pode virar o raio para baixo da água: ali vale o horizonte
          vec3 mirrored = skyAt(normalize(vec3(ray.x, max(ray.y, 0.0), ray.z)));
          float cover = mirror + (1.0 - mirror) * body;
          outgoingLight = (mirrored * mirror + outgoingLight * (1.0 - mirror) * body) / max(cover, 1e-4);
          diffuseColor.a = cover;
          #include <opaque_fragment>`,
        );
    };

    return material;
  }
}

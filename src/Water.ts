import type { Camera, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { Box3, BufferAttribute, BufferGeometry, Frustum, Matrix4, MeshStandardMaterial, Vector2 } from 'three';
import type { ShaderMaterial } from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

import { LAKE_LEVELS, terrainGrid, TERRAIN_SCALE } from './Terrain';

/**
 * Água dos lagos: uma cor só, sem textura, translúcida e com o reflexo de verdade da cena.
 *
 * Ela enche o relevo até uma cota (`WATER_LEVEL`): só existe onde o chão fica abaixo dela, no fundo
 * das baixadas, e a margem é a linha em que o chão sai da água. Nada é desenhado à mão, então ela
 * não tem como passar por cima da pista nem dos objetos, que ficam todos em chão mais alto.
 */

/** Quanto a água fica abaixo da margem plana dos lagos (unidades do modelo). */
const WATER_DROP = 0.3;
/** Altura da água (unidades do modelo). Uma só para os dois lagos: um reflexo serve para ambos. */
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
/** Altura das ondinhas (inclinação) e quanto elas entortam o reflexo. */
const RIPPLE = 0.035;
const DISTORTION = 6;
/** Tamanho da imagem do reflexo em relação à tela. */
const REFLECTION_SCALE = 0.25;

const glsl = (n: number): string => n.toFixed(4);

/** Triângulos do chão que ficam, ao menos em parte, embaixo da água, e a profundidade em cada vértice. */
function floodedGround(groundY: number, waterY: number): { geometry: BufferGeometry; lakes: Box3[] } {
  const { positions, indices } = terrainGrid(groundY);
  const depth = (i: number): number => waterY - positions[3 * i + 1];
  const ids = new Map<number, number>();
  const pos: number[] = [];
  const deep: number[] = [];
  const index: number[] = [];
  const parent: number[] = []; // vértices ligados formam um lago
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];

    return i;
  };

  for (let t = 0; t < indices.length; t += 3) {
    const tri = [indices[t], indices[t + 1], indices[t + 2]];

    if (!tri.some((i) => depth(i) > 0)) continue;
    const local = tri.map((i) => {
      let id = ids.get(i);

      if (id === undefined) {
        ids.set(i, (id = ids.size));
        parent.push(id);
        // o Reflector espelha no plano XY dele, que depois é deitado: y local = -z do mundo
        pos.push(positions[3 * i], -positions[3 * i + 2], 0);
        deep.push(depth(i));
      }

      return id;
    });

    index.push(...local);
    parent[root(local[1])] = root(local[0]);
    parent[root(local[2])] = root(local[0]);
  }

  const boxes = new Map<number, Box3>();

  for (let i = 0; i < deep.length; i++) {
    const r = root(i);
    const box = boxes.get(r) ?? new Box3();

    boxes.set(r, box);
    box.expandByPoint({ x: pos[3 * i], y: waterY, z: -pos[3 * i + 1] } as never);
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(pos.map((_, i) => (i % 3 === 2 ? 1 : 0))), 3));
  geometry.setAttribute('depth', new BufferAttribute(new Float32Array(deep), 1));
  geometry.setIndex(index);

  return { geometry, lakes: [...boxes.values()] };
}

export class Water {
  readonly mesh: Reflector;
  private readonly time = { value: 0 };

  /** `groundY`: altura (mundo) do chão visual onde não há relevo. */
  constructor(renderer: WebGLRenderer, groundY: number) {
    const waterY = groundY + WATER_LEVEL * TERRAIN_SCALE;
    const { geometry, lakes } = floodedGround(groundY, waterY);
    const mesh = new Reflector(geometry, { multisample: 0, clipBias: 0.001 });

    // do Reflector fica só a câmera espelhada; o material é o comum da cena (luz, sombra e neblina)
    const mirror = mesh.material as ShaderMaterial;
    const textureMatrix = mirror.uniforms.textureMatrix;

    mirror.dispose();
    mesh.material = this.createMaterial(mesh, textureMatrix);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = waterY;
    mesh.receiveShadow = true;
    // antes da fumaça e das marcas de pneu, que também são transparentes
    mesh.renderOrder = -1;
    this.mesh = mesh;

    // o reflexo desenha a cena de novo: só quando algum lago está na tela e fora da neblina
    const reflect = mesh.onBeforeRender as unknown as (r: WebGLRenderer, s: Scene, c: Camera) => void;
    const frustum = new Frustum();
    const viewProjection = new Matrix4();

    mesh.onBeforeRender = ((r: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) => {
      const far = scene.fog && 'far' in scene.fog ? (scene.fog.far as number) : Infinity;

      frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      if (lakes.some((box) => frustum.intersectsBox(box) && box.distanceToPoint(camera.position) < far)) reflect.call(mesh, r, scene, camera);
    }) as never;

    this.resize(renderer);
  }

  /** Acompanha o tamanho da tela. */
  resize(renderer: WebGLRenderer): void {
    const size = renderer.getDrawingBufferSize(new Vector2()).multiplyScalar(REFLECTION_SCALE).ceil();

    this.mesh.getRenderTarget().setSize(Math.max(1, size.x), Math.max(1, size.y));
  }

  update(dt: number): void {
    this.time.value += dt;
  }

  private createMaterial(mesh: Reflector, textureMatrix: { value: Matrix4 }): MeshStandardMaterial {
    const material = new MeshStandardMaterial({ color: COLOR, roughness: 0.2, metalness: 0, transparent: true, depthWrite: false });

    material.onBeforeCompile = (shader) => {
      shader.uniforms.waterTime = this.time;
      shader.uniforms.reflectionMap = { value: mesh.getRenderTarget().texture };
      shader.uniforms.reflectionMatrix = textureMatrix;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform mat4 reflectionMatrix;
          attribute float depth;
          varying float vDepth;
          varying vec2 vWater;
          varying vec4 vReflection;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vDepth = depth;
          vWater = position.xy;
          vReflection = reflectionMatrix * vec4(position, 1.0);`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float waterTime;
          uniform sampler2D reflectionMap;
          varying float vDepth;
          varying vec2 vWater;
          varying vec4 vReflection;

          float waterHash(vec2 p) {
            vec3 q = fract(vec3(p.xyx) * 0.1031);
            q += dot(q, q.yzx + 33.33);
            return fract((q.x + q.y) * q.z);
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
          // perto da margem o reflexo não entorta: buscaria o que está embaixo do barranco
          vec2 bend = ripple * smoothstep(0.0, 0.45, vDepth) * ${glsl(DISTORTION)} / (6.0 + vReflection.w);
          vec2 mirrorUv = vReflection.xy / vReflection.w + bend;
          vec3 mirrored = texture2D(reflectionMap, clamp(mirrorUv, 0.001, 0.999)).rgb;
          float cover = mirror + (1.0 - mirror) * body;
          outgoingLight = (mirrored * mirror + outgoingLight * (1.0 - mirror) * body) / max(cover, 1e-4);
          diffuseColor.a = cover;
          #include <opaque_fragment>`,
        );
    };

    return material;
  }
}

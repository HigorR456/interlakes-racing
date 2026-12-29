import type { CubeTexture, Euler, Material, Texture, WebGLRenderer } from 'three';
import {
  BackSide,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DataTexture,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  RGFormat,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SrcColorFactor,
  Vector3,
  ZeroFactor,
} from 'three';
import type { Object3D, WebGLRenderTarget } from 'three';

import { patchShader } from './MathUtils';

interface Finish {
  roughness: number;
  metalness?: number;
  /** Força do reflexo do céu. */
  reflection: number;
}

/**
 * Acabamento de cada material dos carros, pelo nome (as cores são as do modelo ou de Cars.ts). Os que não
 * estão aqui ficam como no arquivo, com pouco reflexo.
 */
const PAINT: Finish = { roughness: 0.24, reflection: 1.7 };
const LAMP: Finish = { roughness: 0.15, reflection: 1.6 };
const FINISHES: Record<string, Finish> = {
  paint: PAINT,
  accent: PAINT,
  nose: PAINT,
  detail: PAINT,
  white: PAINT,
  number: { roughness: 0.4, reflection: 1.6 },
  glass: { roughness: 0.1, reflection: 3 },
  gloss: { roughness: 0.2, reflection: 2 },
  headlight: LAMP,
  lamp: LAMP,
  taillight: LAMP,
  tail: LAMP,
  reverse: LAMP,
  amber: LAMP,
  carbon: { roughness: 0.42, reflection: 1.8 },
  plastic: { roughness: 0.68, reflection: 1 },
  black: { roughness: 0.85, reflection: 0.6 },
  tire: { roughness: 0.88, reflection: 0.7 },
  rim: { roughness: 0.28, metalness: 0.35, reflection: 2.2 },
  'rim-dark': { roughness: 0.34, metalness: 0.6, reflection: 1.7 },
  chrome: { roughness: 0.18, metalness: 0.65, reflection: 1.7 },
  steel: { roughness: 0.38, metalness: 0.45, reflection: 1.8 },
  caliper: { roughness: 0.42, metalness: 0.4, reflection: 1.4 },
};
const DEFAULT_REFLECTION = 0.8;

const AO_STRENGTH = 0.9; // quanto a oclusão escurece a luz ambiente
const AO_DIRECT = 0.3; // e a luz do sol, nas frestas
// luz ambiente nas faces viradas para baixo e para cima: a da cena é quase igual dos dois lados, e achata o carro
const AMBIENT_DOWN = 0.6;
const AMBIENT_UP = 1.08;

const TIRE_WALL = new Color(0x26272a); // borracha: lateral escura e banda de rodagem gasta, mais clara
const TIRE_TREAD = new Color(0x3b3937);

const finished = new Set<MeshStandardMaterial>();
let reflections: Texture | null = null;

const glsl = (n: number): string => n.toFixed(3);

/** Põe a oclusão (atributo `_ao`, calculado no build) no material e tira do reflexo a luz difusa, que já vem da cena. */
function shade(material: MeshStandardMaterial, tireRadius: number): void {
  const tire = tireRadius > 0;

  material.onBeforeCompile = (shader) => {
    shader.vertexShader = patchShader(shader.vertexShader, '#include <common>', () => `#include <common>
      attribute float _ao;
      varying float vCarAO;
      varying float vTireRadius;`);
    shader.vertexShader = patchShader(shader.vertexShader, '#include <begin_vertex>', () => `#include <begin_vertex>
      vCarAO = _ao;
      vTireRadius = length(position.yz);`);

    let f = patchShader(shader.fragmentShader, '#include <common>', () => `#include <common>
      varying float vCarAO;
      varying float vTireRadius;
      uniform float tireRadius;
      uniform vec3 tireWall;
      uniform vec3 tireTread;`);

    f = patchShader(f, '#include <lights_fragment_maps>', () => `#include <lights_fragment_maps>
      iblIrradiance = vec3(0.0);`);
    f = patchShader(f, '#include <aomap_fragment>', () => `
      float carAO = mix(1.0, vCarAO, ${glsl(AO_STRENGTH)});
      float skyward = 0.5 + 0.5 * dot(geometryNormal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
      reflectedLight.indirectDiffuse *= carAO * mix(${glsl(AMBIENT_DOWN)}, ${glsl(AMBIENT_UP)}, skyward);
      reflectedLight.indirectSpecular *= carAO * carAO;
      reflectedLight.directDiffuse *= mix(1.0, carAO, ${glsl(AO_DIRECT)});
      reflectedLight.directSpecular *= carAO;`);
    if (tire) {
      f = patchShader(f, '#include <color_fragment>', () => `#include <color_fragment>
        diffuseColor.rgb = mix(tireWall, tireTread, smoothstep(0.955, 0.985, vTireRadius / tireRadius));`);
    }
    shader.fragmentShader = f;
    shader.uniforms.tireRadius = { value: tireRadius };
    shader.uniforms.tireWall = { value: TIRE_WALL };
    shader.uniforms.tireTread = { value: TIRE_TREAD };
  };
  material.customProgramCacheKey = () => (tire ? 'car-tire' : 'car');
}

/** Cópia do carro com o acabamento de cada material e a sombra de contato embaixo. A malha é a mesma. */
export function finishCar(source: Object3D): Object3D {
  // um grupo por fora: a sombra não entra no modelo original
  const car = new Group();
  const copies = new Map<Material, MeshStandardMaterial>();

  car.add(...source.clone().children);
  car.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh) return;

    const original = mesh.material as MeshStandardMaterial;
    let material = copies.get(original);

    if (!material) {
      const finish = FINISHES[original.name];

      material = original.clone();
      if (finish) {
        material.roughness = finish.roughness;
        material.metalness = finish.metalness ?? 0;
      }
      material.envMap = reflections;
      material.envMapIntensity = finish?.reflection ?? DEFAULT_REFLECTION;

      let tireRadius = 0;

      if (original.name === 'tire' && o.parent && (o.name.startsWith('wheel') || o.parent.name.startsWith('wheel'))) {
        mesh.geometry.computeBoundingBox();
        tireRadius = mesh.geometry.boundingBox!.max.z;
      }
      shade(material, tireRadius);
      finished.add(material);
      copies.set(original, material);
    }
    mesh.material = material;
    // depois da sombra de contato, que é pintada em cima do chão
    mesh.renderOrder = 2;
  });
  car.add(contactShadow(car));

  return car;
}

// -- Reflexo do céu --

/** Chão e mata em volta, no reflexo: cor por altura, de baixo para cima (seno do ângulo com o horizonte). */
const SURROUNDINGS: [number, number][] = [
  [-1, 0x35302a],
  [-0.3, 0x3d3830],
  [-0.12, 0x5a6148],
  [0, 0x4c5842],
  [0.14, 0x2c3a30],
];

let pmrem: PMREMGenerator | null = null;
let target: WebGLRenderTarget | null = null;

/**
 * Refaz o mapa de reflexo dos carros a partir do céu da cena, com um chão e uma linha de árvores simples.
 * Só ao trocar de céu: durante a corrida ele não é redesenhado.
 */
export function reflectOnCars(renderer: WebGLRenderer, sky: CubeTexture, rotation: Euler): void {
  const scene = new Scene();
  const geometry = new SphereGeometry(10, 64, 48, 0, Math.PI * 2, Math.PI * 0.455, Math.PI * 0.545);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const from = new Color();
  const to = new Color();

  for (let i = 0; i < position.count; i++) {
    const height = position.getY(i) / 10;
    let k = 1;

    while (k < SURROUNDINGS.length - 1 && SURROUNDINGS[k][0] < height) k++;
    const [low, lowColor] = SURROUNDINGS[k - 1];
    const [high, highColor] = SURROUNDINGS[k];

    from.set(lowColor).lerp(to.set(highColor), Math.max(0, Math.min(1, (height - low) / (high - low)))).toArray(colors, i * 3);

    // copas de alturas diferentes, para o reflexo mudar quando o carro vira
    if (height > 0) {
      const a = Math.atan2(position.getZ(i), position.getX(i));

      position.setY(i, position.getY(i) * (0.75 + 0.3 * Math.sin(a * 5) + 0.25 * Math.sin(a * 11 + 2)));
    }
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));

  const material = new MeshBasicMaterial({ vertexColors: true, side: BackSide });

  scene.background = sky;
  scene.backgroundRotation.copy(rotation);
  scene.add(new Mesh(geometry, material));

  const previous = target;

  pmrem ??= new PMREMGenerator(renderer);
  target = pmrem.fromScene(scene, 0, 0.1, 100, { size: 128 }) as WebGLRenderTarget;
  reflections = target.texture;
  for (const m of finished) m.envMap = reflections;

  previous?.dispose();
  geometry.dispose();
  material.dispose();
}

// -- Sombra de contato --

const CONTACT = 'contact-shadow';
const MAP_W = 112;
const MAP_H = 184;
const MARGIN = 0.9; // sobra em volta do carro, em relação à largura dele
const WIDE = 11; // desfoque da mancha larga, em pixels do mapa
const WIDE_DARK = 0.75; // e o escuro dela, no céu mais fechado (`carShade`, em Skies.ts)
const CHASSIS_DARK = 0.5; // escuro embaixo da carroceria (0 a 1)
const TIRE_DARK = 0.6; // e onde os pneus tocam o chão
const TOUCH = 0.05; // até que altura uma peça conta como encostada no chão, em relação à do carro
const LIFT = 0.07; // quanto a sombra passa por cima do chão que sobe um pouco (rampas), em unidades do mundo

/** Força da mancha larga em volta de todos os carros, de 0 a 1: muda com o céu. */
export const carShade = { value: 0 };

/** Desfoque de caixa, três vezes em cada eixo (quase um gaussiano). */
function blur(map: Float32Array, radius: number): Float32Array {
  let from = map;

  for (let pass = 0; pass < 6; pass++) {
    const step = pass % 2 ? MAP_W : 1;
    const along = pass % 2 ? MAP_H : MAP_W;
    const across = pass % 2 ? MAP_W : MAP_H;
    const out = new Float32Array(from.length);

    for (let line = 0; line < across; line++) {
      const start = pass % 2 ? line : line * MAP_W;

      for (let i = 0; i < along; i++) {
        let sum = 0;

        for (let k = Math.max(0, i - radius); k <= Math.min(along - 1, i + radius); k++) sum += from[start + k * step];
        out[start + i * step] = sum / (radius * 2 + 1);
      }
    }
    from = out;
  }

  return from;
}

/** Contorno do carro visto de cima, de 0 a 1, só com os triângulos que ficam todos abaixo de `top`. */
function footprint(car: Object3D, box: Box3, top: number): Float32Array {
  const out = new Float32Array(MAP_W * MAP_H);
  const v = new Vector3();

  car.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh) return;

    const position = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.getIndex()!;
    const points = new Float32Array(position.count * 3);

    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      points[i * 3] = ((v.x - box.min.x) / (box.max.x - box.min.x)) * MAP_W - 0.5;
      points[i * 3 + 1] = v.y;
      points[i * 3 + 2] = ((v.z - box.min.z) / (box.max.z - box.min.z)) * MAP_H - 0.5;
    }

    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i) * 3;
      const b = index.getX(i + 1) * 3;
      const c = index.getX(i + 2) * 3;

      if (Math.max(points[a + 1], points[b + 1], points[c + 1]) > top) continue;

      const ax = points[a];
      const az = points[a + 2];
      const bx = points[b] - ax;
      const bz = points[b + 2] - az;
      const cx = points[c] - ax;
      const cz = points[c + 2] - az;
      const area = bx * cz - bz * cx;

      if (Math.abs(area) < 1e-6) continue;
      for (let y = Math.ceil(az + Math.min(0, bz, cz)); y <= az + Math.max(0, bz, cz); y++) {
        for (let x = Math.ceil(ax + Math.min(0, bx, cx)); x <= ax + Math.max(0, bx, cx); x++) {
          const wb = ((x - ax) * cz - (y - az) * cx) / area;
          const wc = (bx * (y - az) - bz * (x - ax)) / area;

          if (wb >= 0 && wc >= 0 && wb + wc <= 1) out[y * MAP_W + x] = 1;
        }
      }
    }
  });

  return out;
}

function contactMaterial(map: Texture): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { map: { value: map }, strength: { value: 1 }, wide: carShade },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        // só a profundidade vem um pouco para perto da câmera; o lugar na tela é o mesmo
        vec4 near = projectionMatrix * vec4(view.xyz * (1.0 - ${glsl(LIFT)} / length(view.xyz)), 1.0);
        gl_Position.z = near.z / near.w * gl_Position.w;
      }`,
    fragmentShader: `
      uniform sampler2D map;
      uniform float strength;
      uniform float wide;
      varying vec2 vUv;
      void main() {
        vec2 dark = texture2D(map, vUv).rg * vec2(1.0, wide) * strength;
        gl_FragColor = vec4(vec3((1.0 - dark.r) * (1.0 - dark.g)), 1.0);
      }`,
    // multiplica a cor do chão. Não é "transparente" para o Three.js: assim é desenhada antes do carro
    // (renderOrder), que cobre o que passar por cima dos pneus
    blending: CustomBlending,
    blendSrc: ZeroFactor,
    blendDst: SrcColorFactor,
    depthWrite: false,
  });
}

/** Mapas já feitos: carros do mesmo modelo, em outra cor, têm a mesma sombra. */
const contactMaps = new Map<BufferGeometry, { map: DataTexture; geometry: BufferGeometry }>();

/** Mancha macia no chão, escura embaixo do carro e mais ainda nos pneus, tirada do contorno do próprio modelo. */
function contactShadow(car: Object3D): Mesh {
  const key = (car.getObjectByProperty('isMesh', true) as Mesh).geometry;
  let made = contactMaps.get(key);

  if (!made) {
    car.updateMatrixWorld(true);

    const box = new Box3().setFromObject(car);
    const height = box.max.y;
    const margin = (box.max.x - box.min.x) * MARGIN;

    box.min.x -= margin;
    box.max.x += margin;
    box.min.z -= margin;
    box.max.z += margin;

    const outline = footprint(car, box, Infinity);
    const chassis = blur(outline, 3);
    const wide = blur(outline, WIDE);
    const tires = blur(footprint(car, box, height * TOUCH), 1);
    // vermelho: contato; verde: a mancha larga
    const data = new Uint8Array(MAP_W * MAP_H * 2);

    chassis.forEach((c, i) => {
      data[i * 2] = 255 * (1 - (1 - c * CHASSIS_DARK) * (1 - Math.min(1, tires[i] * 1.6) * TIRE_DARK));
      data[i * 2 + 1] = 255 * wide[i] * WIDE_DARK;
    });
    const map = new DataTexture(data, MAP_W, MAP_H, RGFormat);

    map.minFilter = map.magFilter = LinearFilter;
    map.needsUpdate = true;

    const geometry = new BufferGeometry();
    const { min, max } = box;

    geometry.setAttribute('position', new BufferAttribute(new Float32Array([min.x, 0, min.z, max.x, 0, min.z, max.x, 0, max.z, min.x, 0, max.z]), 3));
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    geometry.setIndex([0, 2, 1, 0, 3, 2]);
    made = { map, geometry };
    contactMaps.set(key, made);
  }

  const mesh = new Mesh(made.geometry, contactMaterial(made.map));

  mesh.name = CONTACT;
  mesh.renderOrder = 1;

  return mesh;
}

/** Dá ao carro da corrida uma sombra de contato só dele (a do menu não some junto) e devolve a força dela, de 0 a 1. */
export function ownContactShadow(car: Object3D): { value: number } {
  const mesh = car.getObjectByName(CONTACT) as Mesh<BufferGeometry, ShaderMaterial>;

  mesh.material = contactMaterial(mesh.material.uniforms.map.value as Texture);

  return mesh.material.uniforms.strength as { value: number };
}

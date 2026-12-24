import type { Object3D, PerspectiveCamera, Scene, Texture, WebGLRenderer } from 'three';
import {
  BufferAttribute,
  Box3,
  Color,
  DoubleSide,
  Frustum,
  Group,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NoBlending,
  OrthographicCamera,
  ShaderMaterial,
  Vector3,
  Vector4,
  WebGLRenderTarget,
} from 'three';

/**
 * Grama rasteira, de gramado aparado. A ideia (tufos instanciados, vento e cor variando por um ruído)
 * tem como referência o FluffyGrass (github.com/thebenezer/FluffyGrass); o código é próprio.
 *
 * - Onde nasce: ao carregar, a pista é desenhada uma vez, vista de cima, numa textura que guarda a
 *   altura e a inclinação do chão e se ali é grama (pela cor `GRASS_COLOR`). Asfalto, zebras, boxes,
 *   barreiras e água ficam de fora sozinhos, e um traçado novo não pede ajuste aqui.
 * - O que é desenhado: só os quadrados (`TILE`) perto da câmera e na tela. Todos usam os mesmos tufos;
 *   a placa de vídeo põe cada um na altura do chão.
 * - De longe os tufos rareiam, encolhem e tomam a cor do chão, até sumir em `RADIUS` sem linha visível.
 */

/** Altura das folhas (m, no mundo). O carro tem uns 0,5 de altura. */
const HEIGHT = 0.07;
/** Largura da folha no pé. */
const WIDTH = 0.017;
/** Tufos por metro quadrado perto da câmera, e a fração deles em telas de toque. */
const DENSITY = 280;
const TOUCH_DENSITY = 0.4;
/** Folhas de cada tufo e o raio dele. */
const BLADES = 6;
const TUFT_RADIUS = 0.06;
/** Até onde há grama, e até onde ela tem a densidade toda. */
const RADIUS = 22;
const FULL_RADIUS = 4;
/** Quanto a ponta da folha balança, em relação à altura dela. */
const WIND = 0.35;

/** Cor (sRGB) do chão de grama: a mesma do chão em racing.example.ts e das peças de decoração. */
export const GRASS_COLOR = 0x328260;
/** Quanto o pé da folha é mais escuro que a ponta. */
const ROOT = 0.6;
/** Cor da ponta nas manchas claras e nas escuras, em relação à do chão. */
const TIP_LIGHT = [2.7, 1.75, 1.05];
const TIP_DARK = [1.0, 1.15, 1.05];

/** Lado dos quadrados (m). */
const TILE = 4;
/** Níveis de densidade: cada quadrado desenha só os tufos que a distância dele pede. */
const LEVELS = 12;
const MAP_SIZE = 2048;
/** Camada só da grama: a câmera do reflexo da água não a vê, e não a desenha de novo. */
const LAYER = 1;

const glsl = (n: number): string => n.toFixed(4);
const vec3 = (c: number[]): string => `vec3(${c.map(glsl).join(', ')})`;

/** Fração dos tufos que existe à distância `d` (a mesma conta do shader). */
const keepAt = (d: number): number => Math.min(1, FULL_RADIUS / Math.max(d, 0.01));

function random(seed: number): () => number {
  let s = seed;

  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Um tufo: folhas de um triângulo só, viradas para todo lado e tombadas para fora. */
function tuftAttributes(rnd: () => number): { position: BufferAttribute; blade: BufferAttribute } {
  const position: number[] = [];
  const blade: number[] = []; // 0 no pé, 1 na ponta

  for (let i = 0; i < BLADES; i++) {
    const out = ((i + rnd() * 0.7) / BLADES) * Math.PI * 2;
    const r = TUFT_RADIUS * Math.sqrt(rnd());
    const x = Math.cos(out) * r;
    const z = Math.sin(out) * r;
    const face = rnd() * Math.PI;
    const wx = (Math.cos(face) * WIDTH) / 2;
    const wz = (Math.sin(face) * WIDTH) / 2;
    const h = HEIGHT * (0.65 + 0.35 * rnd());
    const lean = h * (0.25 + 0.45 * rnd());

    // o pé entra um pouco no chão, para não flutuar nas ladeiras
    position.push(x - wx, -0.01, z - wz, x + wx, -0.01, z + wz, x + Math.cos(out) * lean, h, z + Math.sin(out) * lean);
    blade.push(0, 0, 1);
  }

  return { position: new BufferAttribute(new Float32Array(position), 3), blade: new BufferAttribute(new Float32Array(blade), 1) };
}

/** Os tufos de um quadrado: x, z, giro e tamanho. Em ordem sorteada, então os primeiros N já cobrem tudo por igual. */
function tuftSpots(count: number, rnd: () => number): Float32Array {
  const side = Math.ceil(Math.sqrt(count));
  const cells = Array.from({ length: side * side }, (_, i) => i);

  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));

    [cells[i], cells[j]] = [cells[j], cells[i]];
  }

  const spots = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const c = cells[i];

    spots[4 * i] = (((c % side) + rnd()) / side) * TILE;
    spots[4 * i + 1] = ((Math.floor(c / side) + rnd()) / side) * TILE;
    spots[4 * i + 2] = rnd() * Math.PI * 2;
    spots[4 * i + 3] = 0.75 + 0.4 * rnd();
  }

  return spots;
}

interface Area {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Vista de cima da cena: altura (r), inclinação da normal (g, b) e 1 onde é grama (a). */
function drawGroundMap(renderer: WebGLRenderer, scene: Scene, area: Area, waterY: number, ignore: (o: Object3D) => boolean): WebGLRenderTarget {
  const target = new WebGLRenderTarget(MAP_SIZE, MAP_SIZE, {
    type: HalfFloatType,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
  });
  const top = 40;
  const camera = new OrthographicCamera(area.minX, area.maxX, -area.minZ, -area.maxZ, 0, 80);

  // de cima para baixo: x para a direita e z para baixo na imagem
  camera.position.set(0, top, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  const originals: [Mesh, Mesh['material']][] = [];
  const hidden: Object3D[] = [];
  const made = new Map<unknown, ShaderMaterial>();
  const stamp = (from: MeshStandardMaterial): ShaderMaterial => {
    let m = made.get(from);

    if (m) return m;
    const map: Texture | null = from.map ?? null;

    m = new ShaderMaterial({
      uniforms: {
        map: { value: map },
        color: { value: from.color ?? new Color(0, 0, 0) },
        grass: { value: new Color(GRASS_COLOR) },
        waterY: { value: waterY },
      },
      defines: map ? { HAS_MAP: '' } : {},
      vertexShader: `
        varying vec2 vMapUv;
        varying vec3 vUp;
        varying float vHeight;
        void main() {
          vec4 p = vec4(position, 1.0);
          vec3 n = normal;
          #ifdef USE_INSTANCING
            p = instanceMatrix * p;
            n = mat3(instanceMatrix) * n;
          #endif
          p = modelMatrix * p;
          vMapUv = uv;
          vUp = mat3(modelMatrix) * n;
          vHeight = p.y;
          gl_Position = projectionMatrix * viewMatrix * p;
        }`,
      fragmentShader: `
        uniform sampler2D map;
        uniform vec3 color;
        uniform vec3 grass;
        uniform float waterY;
        varying vec2 vMapUv;
        varying vec3 vUp;
        varying float vHeight;
        void main() {
          vec3 c = color;
          #ifdef HAS_MAP
            c *= texture2D(map, vMapUv).rgb;
          #endif
          vec3 n = normalize(vUp);
          // folga de um tom, só: as moitas têm quase a mesma cor
          bool lawn = all(lessThan(abs(c - grass), vec3(0.004))) && n.y > 0.75 && vHeight > waterY + 0.03;
          gl_FragColor = vec4(vHeight, n.x, n.z, lawn ? 1.0 : 0.0);
        }`,
      blending: NoBlending,
      side: from.side,
      polygonOffset: from.polygonOffset,
      polygonOffsetFactor: from.polygonOffsetFactor,
      polygonOffsetUnits: from.polygonOffsetUnits,
    });
    made.set(from, m);

    return m;
  };

  scene.updateMatrixWorld(true);
  scene.traverseVisible((o) => {
    if (ignore(o)) hidden.push(o);
    else if ((o as Mesh).isMesh) {
      const mesh = o as Mesh;

      originals.push([mesh, mesh.material]);
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => stamp(m as MeshStandardMaterial)) : stamp(mesh.material as MeshStandardMaterial);
    }
  });

  const background = scene.background;
  const shadows = renderer.shadowMap.autoUpdate;
  const clear = renderer.getClearColor(new Color());
  const alpha = renderer.getClearAlpha();

  for (const o of hidden) o.visible = false;
  scene.background = null;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.setClearColor(clear, alpha);
  renderer.shadowMap.autoUpdate = shadows;
  scene.background = background;
  for (const o of hidden) o.visible = true;
  for (const [mesh, material] of originals) mesh.material = material;
  for (const m of made.values()) m.dispose();

  return target;
}

export class Grass {
  readonly group = new Group();
  private readonly levels: InstancedBufferGeometry[] = [];
  private readonly tiles: Mesh[] = [];
  private readonly material: MeshStandardMaterial;
  private readonly time = { value: 0 };
  private readonly eye = { value: new Vector3() };
  private readonly frustum = new Frustum();
  private readonly viewProjection = new Matrix4();
  private readonly box = new Box3();

  /**
   * Chame com a pista já na cena e antes do carro. `area`: onde pode haver grama (mundo);
   * `ignore`: o que não conta na vista de cima (as copas das árvores, a água).
   */
  constructor(renderer: WebGLRenderer, scene: Scene, private readonly area: Area, waterY: number, ignore: (o: Object3D) => boolean) {
    const rnd = random(7);
    const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const count = Math.round(DENSITY * (touch ? TOUCH_DENSITY : 1) * TILE * TILE);
    const { position, blade } = tuftAttributes(rnd);
    // sem este atributo o Three.js usaria uma normal por face; o valor vem do mapa do chão
    const normal = new BufferAttribute(new Float32Array(position.array.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3);
    const spots = new InstancedBufferAttribute(tuftSpots(count, rnd), 4);
    // ordem do tufo, de 0 a 1: os de número alto somem primeiro com a distância
    const rank = new InstancedBufferAttribute(new Float32Array(count).map((_, i) => i / count), 1);

    for (let i = 1; i <= LEVELS; i++) {
      const g = new InstancedBufferGeometry();

      g.setAttribute('position', position);
      g.setAttribute('normal', normal);
      g.setAttribute('blade', blade);
      g.setAttribute('spot', spots);
      g.setAttribute('rank', rank);
      g.instanceCount = Math.ceil((count * i) / LEVELS);
      this.levels.push(g);
    }

    const ground = drawGroundMap(renderer, scene, area, waterY, ignore);

    this.material = this.createMaterial(ground.texture);
    this.group.name = 'grass';
    scene.add(this.group);
  }

  /** Põe os quadrados em volta da câmera. Chame depois de mover a câmera e antes de desenhar. */
  update(dt: number, camera: PerspectiveCamera): void {
    this.time.value += dt;
    camera.layers.enable(LAYER);
    camera.updateMatrixWorld();

    const { x, y, z } = this.eye.value.setFromMatrixPosition(camera.matrixWorld);

    this.frustum.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

    let used = 0;

    for (let iz = Math.floor((z - RADIUS) / TILE); iz * TILE < z + RADIUS; iz++) {
      for (let ix = Math.floor((x - RADIUS) / TILE); ix * TILE < x + RADIUS; ix++) {
        const x0 = ix * TILE;
        const z0 = iz * TILE;

        if (x0 > this.area.maxX || x0 + TILE < this.area.minX || z0 > this.area.maxZ || z0 + TILE < this.area.minZ) continue;
        const near = Math.hypot(Math.max(x0 - x, 0, x - x0 - TILE), Math.max(z0 - z, 0, z - z0 - TILE));

        if (near >= RADIUS) continue;
        // a altura do chão só a placa de vídeo sabe: a caixa cobre do fundo dos lagos ao trecho elevado
        this.box.min.set(x0, Math.min(-5, y - 1), z0);
        this.box.max.set(x0 + TILE, 3, z0 + TILE);
        if (!this.frustum.intersectsBox(this.box)) continue;

        const tile = (this.tiles[used] ??= this.addTile());

        used++;
        tile.visible = true;
        tile.geometry = this.levels[Math.min(LEVELS, Math.ceil(keepAt(near) * LEVELS)) - 1];
        tile.position.set(x0, 0, z0);
      }
    }
    for (let i = used; i < this.tiles.length; i++) this.tiles[i].visible = false;
  }

  private addTile(): Mesh {
    const mesh = new Mesh(this.levels[0], this.material);

    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // já conferido em update
    mesh.layers.set(LAYER);
    this.group.add(mesh);

    return mesh;
  }

  private createMaterial(map: Texture): MeshStandardMaterial {
    const { minX, maxX, minZ, maxZ } = this.area;
    // a mesma cor, o mesmo material e a mesma normal do chão: a luz bate igual nos dois
    const material = new MeshStandardMaterial({ color: GRASS_COLOR, roughness: 0.9, metalness: 0, side: DoubleSide });

    material.onBeforeCompile = (shader) => {
      shader.uniforms.grassTime = this.time;
      shader.uniforms.grassEye = this.eye;
      shader.uniforms.groundMap = { value: map };
      shader.uniforms.groundArea = { value: new Vector4(minX, maxZ, 1 / (maxX - minX), 1 / (maxZ - minZ)) };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float grassTime;
          uniform vec3 grassEye;
          uniform sampler2D groundMap;
          uniform vec4 groundArea;
          attribute float blade;
          attribute vec4 spot;
          attribute float rank;
          varying vec3 vShade;

          float grassHash(vec2 p) {
            vec3 q = fract(vec3(p.xyx) * 0.1031);
            q += dot(q, q.yzx + 33.33);
            return fract((q.x + q.y) * q.z);
          }
          float grassNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = p - i;
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(grassHash(i), grassHash(i + vec2(1.0, 0.0)), f.x),
                       mix(grassHash(i + vec2(0.0, 1.0)), grassHash(i + vec2(1.0, 1.0)), f.x), f.y);
          }`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `vec2 root = modelMatrix[3].xz + spot.xy;
          vec4 ground = textureLod(groundMap, vec2(root.x - groundArea.x, groundArea.y - root.y) * groundArea.zw, 0.0);
          vec3 objectNormal = vec3(ground.y, sqrt(max(0.05, 1.0 - dot(ground.yz, ground.yz))), ground.z);`,
        )
        .replace(
          '#include <begin_vertex>',
          `float away = distance(root, grassEye.xz);
          float far = smoothstep(${glsl(FULL_RADIUS)}, ${glsl(RADIUS)}, away);
          // longe, menos tufos; cada um encolhe antes de sumir, sem pular
          float keep = min(1.0, ${glsl(FULL_RADIUS)} / max(away, 0.01));
          float size = spot.w * smoothstep(0.0, 0.15, keep * 1.15 - rank) * (1.0 - smoothstep(${glsl(RADIUS * 0.7)}, ${glsl(RADIUS)}, away));
          // na beira da grama algum vizinho já não é grama, e a média fica abaixo de 1
          size *= step(0.99, ground.w);

          float c = cos(spot.z);
          float s = sin(spot.z);
          vec3 leaf = vec3(c * position.x + s * position.z, position.y, c * position.z - s * position.x);
          // as que sobram longe são mais largas, para cobrir o mesmo e não cintilar
          leaf.xz *= size * (1.0 + 1.2 * far);
          leaf.y *= size;

          // rajadas que atravessam o gramado, mais um tremor de cada tufo
          float gust = grassNoise(root * 0.35 - vec2(grassTime * 0.9, grassTime * 0.6));
          float sway = (gust - 0.35) + 0.2 * sin(grassTime * 5.0 + spot.z * 3.0);
          leaf.xz += vec2(0.83, 0.55) * sway * ${glsl(WIND * HEIGHT)} * blade * size;

          vec3 transformed = vec3(spot.x, ground.x, spot.y) + leaf;
          // acompanha a ladeira
          transformed.y -= dot(ground.yz, leaf.xz) / objectNormal.y;

          // manchas claras e escuras, como num gramado de verdade; longe tudo vira a cor do chão
          float patch_ = 0.65 * grassNoise(root * 0.45) + 0.35 * grassNoise(root * 1.9 + 17.0);
          vec3 tip = mix(${vec3(TIP_DARK)}, ${vec3(TIP_LIGHT)}, smoothstep(0.2, 0.8, patch_)) * (0.92 + 0.16 * fract(spot.z * 7.0));
          vShade = mix(mix(tip * ${glsl(ROOT)}, tip, blade), vec3(1.0), smoothstep(${glsl(FULL_RADIUS)}, ${glsl(RADIUS * 0.8)}, away));`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vShade;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vShade;')
        // a normal é a do chão dos dois lados da folha
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
    };

    return material;
  }
}

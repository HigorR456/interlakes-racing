import type { InstancedMesh, Material, Object3D, WebGLRenderer } from 'three';
import {
  Box3,
  BufferGeometry,
  CustomBlending,
  DepthTexture,
  DoubleSide,
  LessEqualCompare,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  NoBlending,
  OneFactor,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  Scene,
  ShaderMaterial,
  SrcColorFactor,
  UnsignedByteType,
  UnsignedIntType,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  ZeroFactor,
} from 'three';

/**
 * Luz que chega em cada ponto do chão, vista de cima, num mapa só: quanto do sol (com a borda da sombra macia como
 * a nuvem na frente dele pede) e quanto do céu (a oclusão de ambiente no pé de muros, árvores e arquibancadas).
 *
 * As duas são somas da mesma conta: a sombra dura do cenário, desenhada de muitas direções. São feitas aos poucos,
 * algumas direções por quadro, ao carregar e ao trocar de céu; depois disso, usar é ler uma textura.
 */

const SAMPLES = 51; // direções de cada soma. Divide 255: cada direção vale um passo exato da textura de 8 bits
const LIFT = 0.015; // quanto o ponto medido fica acima do chão, para ele não fazer sombra em si mesmo
const CASTERS = 5; // camadas (layers) do que faz sombra e do que é chão
const GROUND = 6;
const RAISED = 7; // o que está de pé nas malhas de chão
const FLOOR = 0.4; // até que altura, a partir da face deitada mais baixa, uma peça `mixed` ainda é chão
const SKY_OCCLUSION = 0.8; // força da oclusão do céu (0 a 1)

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Ajusta uma câmera sem perspectiva para olhar a caixa toda contra a direção `dir`, com `up` para cima na imagem. */
export function fitCamera(camera: OrthographicCamera, dir: Vector3, box: Box3, up: Vector3): void {
  const center = box.getCenter(new Vector3());
  const radius = box.getSize(new Vector3()).length() / 2;

  camera.up.copy(up);
  camera.position.copy(center).addScaledVector(dir, radius + 10);
  camera.lookAt(center);
  camera.updateMatrixWorld();

  const local = box.clone().applyMatrix4(camera.matrixWorldInverse);

  camera.left = local.min.x;
  camera.right = local.max.x;
  camera.bottom = local.min.y;
  camera.top = local.max.y;
  camera.near = Math.max(0.1, -local.max.z);
  camera.far = -local.min.z;
  camera.updateProjectionMatrix();
}

/** Direções em volta do sol, dentro de um cone de `spread` graus: com o sol baixo ele achata, para não passar do horizonte. */
function aroundSun(dir: Vector3, spread: number): Vector3[] {
  const height = Math.asin(dir.y);
  const angle = Math.atan2(dir.x, dir.z);
  const wide = (spread * Math.PI) / 180;
  const tall = Math.min(wide, height * 0.5);

  return Array.from({ length: SAMPLES }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / SAMPLES);
    const h = height + r * Math.sin(i * GOLDEN) * tall;
    const a = angle + (r * Math.cos(i * GOLDEN) * wide) / Math.cos(height);

    return new Vector3(Math.sin(a) * Math.cos(h), Math.sin(h), Math.cos(a) * Math.cos(h));
  });
}

/** Direções pelo céu todo, mais juntas no alto, de onde o chão recebe mais luz. */
const WHOLE_SKY = Array.from({ length: SAMPLES }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / SAMPLES);

  return new Vector3(Math.cos(i * GOLDEN) * r, Math.sqrt(1 - r * r), Math.sin(i * GOLDEN) * r);
});

const FULLSCREEN = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

interface Job {
  dir: Vector3;
  channel: Vector4;
}

const SUN = new Vector4(1, 0, 0, 0);
const SKY = new Vector4(0, 1, 0, 0);

/** `mixed`: peça de chão com algo por cima, como a largada com o arco. */
export type GroundKind = 'ground' | 'mixed' | null;

/** Só os triângulos baixos de uma malha, visíveis apenas para o mapa do chão. */
function floorOf(mesh: Mesh): Mesh {
  const position = mesh.geometry.getAttribute('position');
  const normal = mesh.geometry.getAttribute('normal');
  const index = mesh.geometry.getIndex();
  const count = index ? index.count : position.count;
  const heights = new Float32Array(position.count);
  const v = new Vector3();
  let lowest = Infinity;

  for (let i = 0; i < position.count; i++) {
    heights[i] = v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).y;
    // a saia do lado da peça desce até o terreno: só conta o que olha para cima
    if (normal.getY(i) > 0.9) lowest = Math.min(lowest, heights[i]);
  }

  const kept: number[] = [];

  for (let i = 0; i < count; i += 3) {
    const corners = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));

    if (corners.every((c) => heights[c] > lowest - 0.01 && heights[c] < lowest + FLOOR)) kept.push(...corners);
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setIndex(kept);

  const floor = new Mesh(geometry, mesh.material);

  floor.matrixAutoUpdate = false;
  floor.matrix.copy(mesh.matrixWorld);
  floor.layers.set(GROUND);

  return floor;
}

export class GroundLight {
  /** Vermelho: sol. Verde: céu. Azul: altura do chão, dentro da caixa. Alfa: 1 onde há chão. */
  private readonly _light: WebGLRenderTarget;
  private readonly _height: WebGLRenderTarget;
  /** Profundidade vista da direção da vez. Só existe enquanto há conta a fazer. */
  private _shadow: WebGLRenderTarget | null = null;
  private readonly _camera = new OrthographicCamera();
  private readonly _toShadow = new Matrix4();
  private readonly _quadScene = new Scene();
  /** Uma só para o retângulo: a outra só enxerga as camadas do cenário. */
  private readonly _quadCamera = new OrthographicCamera();
  private readonly _quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly _depthOnly = new MeshBasicMaterial({ side: DoubleSide, colorWrite: false });
  private readonly _flat: ShaderMaterial;
  private readonly _standing: ShaderMaterial;
  private readonly _start: ShaderMaterial;
  private readonly _forgetSun: ShaderMaterial;
  private readonly _add: ShaderMaterial;
  private readonly _uniforms: Record<string, { value: unknown }>;
  /** x: base da caixa; y: altura dela; z e w: 1 quando o sol e o céu estão prontos. */
  private readonly _state: Vector4;
  private _jobs: Job[] = [];
  private _sun: Vector3[] = [];
  private _started = false;

  /**
   * Chame com o cenário completo e sem o carro, antes do primeiro desenho: os materiais que recebem sombra passam a
   * ler o mapa. `kindOf` diz o que é chão; `size` é o lado do mapa, em pixels.
   */
  constructor(
    private readonly _renderer: WebGLRenderer,
    private readonly _scene: Scene,
    private readonly _box: Box3,
    private readonly _size: number,
    kindOf: (o: Object3D) => GroundKind,
  ) {
    const { min, max } = _box;

    this._light = new WebGLRenderTarget(_size, _size, { depthBuffer: false });
    this._height = new WebGLRenderTarget(_size, _size, { format: RedFormat, type: UnsignedByteType, depthTexture: new DepthTexture(_size, _size, UnsignedIntType) });
    this._height.depthTexture!.minFilter = this._height.depthTexture!.magFilter = NearestFilter;
    this._light.texture.anisotropy = 4;
    this._state = new Vector4(min.y, max.y - min.y, 0, 0);
    this._uniforms = {
      groundLight: { value: this._light.texture },
      groundArea: { value: new Vector4(min.x, min.z, 1 / (max.x - min.x), 1 / (max.z - min.z)) },
      groundState: { value: this._state },
    };

    // só o que é mais ou menos deitado conta como chão: as árvores que vêm na mesma malha do gramado, não
    // no que faz sombra é o contrário: o chão liso faria sombra em si mesmo
    const byTilt = (discarded: string): ShaderMaterial => new ShaderMaterial({
      side: DoubleSide,
      vertexShader: `varying float vUp;
        void main() {
          vUp = normalize(mat3(modelMatrix) * normal).y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `varying float vUp; void main() { if (${discarded}) discard; gl_FragColor = vec4(1.0); }`,
    });

    this._flat = byTilt('vUp < 0.6');
    this._standing = byTilt('vUp >= 0.6');

    const quad = { vertexShader: FULLSCREEN, depthTest: false, depthWrite: false };
    const heightMap = { value: this._height.depthTexture };

    this._start = new ShaderMaterial({
      ...quad,
      blending: NoBlending,
      uniforms: { heightMap },
      fragmentShader: `uniform highp sampler2D heightMap; varying vec2 vUv;
        void main() { float d = texture2D(heightMap, vUv).r; gl_FragColor = vec4(0.0, 0.0, 1.0 - d, d < 1.0 ? 1.0 : 0.0); }`,
    });
    this._forgetSun = new ShaderMaterial({
      ...quad,
      blending: CustomBlending,
      blendSrc: ZeroFactor,
      blendDst: SrcColorFactor,
      fragmentShader: 'void main() { gl_FragColor = vec4(0.0, 1.0, 1.0, 1.0); }',
    });
    this._add = new ShaderMaterial({
      ...quad,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      uniforms: {
        heightMap,
        shadowMap: { value: null },
        toShadow: { value: this._toShadow },
        boxMin: { value: min },
        boxSize: { value: max.clone().sub(min) },
        channel: { value: SUN },
      },
      fragmentShader: `
        uniform highp sampler2D heightMap;
        uniform highp sampler2DShadow shadowMap;
        uniform mat4 toShadow;
        uniform vec3 boxMin;
        uniform vec3 boxSize;
        uniform vec4 channel;
        varying vec2 vUv;
        void main() {
          float d = texture2D(heightMap, vUv).r;
          if (d >= 1.0) discard;
          // o mapa é visto de cima: para baixo na imagem é +Z
          vec3 at = boxMin + boxSize * vec3(vUv.x, 1.0 - d, 1.0 - vUv.y);
          at.y += ${LIFT};
          vec3 p = (toShadow * vec4(at, 1.0)).xyz * 0.5 + 0.5;
          gl_FragColor = channel * texture(shadowMap, p) * ${(1 / SAMPLES).toFixed(8)};
        }`,
    });
    this._quad.frustumCulled = false;
    this._quadScene.add(this._quad);

    const materials = new Set<Material>();
    const floors: Mesh[] = [];

    _scene.updateMatrixWorld(true);
    _scene.traverse((o) => {
      const mesh = o as Mesh;

      if (!mesh.isMesh) return;

      const kind = kindOf(mesh);

      if (kind === 'ground') mesh.layers.enable(GROUND);
      if (kind === 'mixed') floors.push(floorOf(mesh));
      if (mesh.castShadow) mesh.layers.enable(kind ? RAISED : CASTERS);
      if (mesh.receiveShadow) for (const m of [mesh.material].flat()) materials.add(m);
      if ((mesh as InstancedMesh).isInstancedMesh) (mesh as InstancedMesh).computeBoundingSphere();
    });
    if (floors.length > 0) _scene.add(...floors);
    for (const m of materials) this._read(m);
  }

  /** Faz o material ler o mapa. A conta está no trecho das luzes, trocado em CarShadow.ts. */
  private _read(material: Material): void {
    const before = material.onBeforeCompile;
    const key = material.customProgramCacheKey();

    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      Object.assign(shader.uniforms, this._uniforms);
      shader.fragmentShader = `#define GROUND_LIGHT
        #define SKY_OCCLUSION ${SKY_OCCLUSION.toFixed(2)}
        uniform sampler2D groundLight;
        uniform vec4 groundArea;
        uniform vec4 groundState;
        ${shader.fragmentShader}`;
    };
    material.customProgramCacheKey = () => `ground ${key}`;
  }

  /** Refaz a parte do sol, com ele em `dir` e a luz espalhada em `spread` graus. Até ficar pronta vale a sombra comum. */
  public aim(dir: Vector3, spread: number): void {
    this._sun = aroundSun(dir, spread);
    this._state.z = 0;
    // o sol na frente: é o que mais se nota. O céu que faltar continua depois
    this._jobs = [...this._sun.map((d) => ({ dir: d, channel: SUN })), ...this._jobs.filter((j) => j.channel === SKY)];
    if (this._started) this._pass(this._forgetSun);
  }

  /** Refaz tudo (a placa de vídeo reiniciou e as texturas se perderam). */
  public restart(): void {
    this._started = false;
    this._state.z = this._state.w = 0;
    this._jobs = this._sun.map((dir) => ({ dir, channel: SUN }));
  }

  /** Faz mais `count` direções, se ainda faltar alguma. Chame a cada quadro. */
  public step(count: number): void {
    if (this._jobs.length === 0) return;

    const { shadowMap } = this._renderer;
    const { background, overrideMaterial } = this._scene;
    const auto = shadowMap.autoUpdate;

    shadowMap.autoUpdate = false;
    this._scene.background = null;
    if (!this._started) this._begin();
    for (const { dir, channel } of this._jobs.splice(0, count)) this._cast(dir, channel);
    this._scene.background = background;
    this._scene.overrideMaterial = overrideMaterial;
    shadowMap.autoUpdate = auto;
    this._renderer.setRenderTarget(null);

    if (!this._jobs.some((j) => j.channel === SUN)) this._state.z = 1;
    if (this._jobs.length === 0) {
      this._state.w = 1;
      this._shadow?.dispose();
      this._shadow = null;
    }
  }

  /** Mede a altura do chão e zera as somas. */
  private _begin(): void {
    fitCamera(this._camera, new Vector3(0, 1, 0), this._box, new Vector3(0, 0, -1));
    this._draw(GROUND, this._flat, this._height);
    this._pass(this._start);
    this._jobs.push(...WHOLE_SKY.map((dir) => ({ dir, channel: SKY })));
    this._started = true;
  }

  private _cast(dir: Vector3, channel: Vector4): void {
    if (!this._shadow) {
      const depthTexture = new DepthTexture(this._size, this._size, UnsignedIntType);

      depthTexture.compareFunction = LessEqualCompare;
      depthTexture.minFilter = depthTexture.magFilter = LinearFilter;
      this._shadow = new WebGLRenderTarget(this._size, this._size, { format: RedFormat, type: UnsignedByteType, depthTexture });
      this._add.uniforms.shadowMap.value = depthTexture;
    }
    fitCamera(this._camera, dir, this._box, new Vector3(0, 0, 1));
    this._toShadow.multiplyMatrices(this._camera.projectionMatrix, this._camera.matrixWorldInverse);
    this._draw(CASTERS, this._depthOnly, this._shadow);
    this._draw(RAISED, this._standing, this._shadow, false);
    this._add.uniforms.channel.value = channel;
    this._pass(this._add);
  }

  private _draw(layer: number, material: Material, target: WebGLRenderTarget, clear = true): void {
    const { autoClear } = this._renderer;

    this._camera.layers.set(layer);
    this._scene.overrideMaterial = material;
    this._renderer.setRenderTarget(target);
    this._renderer.autoClear = clear;
    this._renderer.render(this._scene, this._camera);
    this._renderer.autoClear = autoClear;
  }

  /** Passa um shader pelo mapa todo, somando ao que já está nele. */
  private _pass(material: ShaderMaterial): void {
    const { autoClear } = this._renderer;

    this._quad.material = material as unknown as typeof this._quad.material;
    this._renderer.autoClear = false;
    this._renderer.setRenderTarget(this._light);
    this._renderer.render(this._quadScene, this._quadCamera);
    this._renderer.setRenderTarget(null);
    this._renderer.autoClear = autoClear;
  }
}

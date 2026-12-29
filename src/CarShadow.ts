import type { DirectionalLight, Object3D, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { DirectionalLight as Light, Matrix4, ShaderChunk, Vector3 } from 'three';

import { patchShader } from './MathUtils';

const MAP_SIZE = 512;
const HALF = 1.25; // metade do lado da área coberta, em unidades do mundo: cabe o maior carro em qualquer giro
const BACK = 4; // distância da luz ao carro
const REACH = 9; // até onde a sombra desce depois do carro (no ar, ou na beira do elevado)
const SOFTNESS = 2.6; // borda da sombra, em pixels do mapa

// O sol é a primeira luz direcional; a segunda, sem brilho, só traz o mapa de sombra do carro. O Three.js
// somaria as duas: aqui a sombra do carro escurece a luz do sol, e a segunda luz não é calculada.
//
// Na sombra a luz do céu também cai um pouco (SHADE_AMBIENT): ela é forte, e sozinha apagaria as sombras do mapa.
const SHADE_AMBIENT = 0.82;

ShaderChunk.lights_fragment_begin = patchShader(
  ShaderChunk.lights_fragment_begin,
  /directLight\.color \*= [^;]*directionalShadowMap\[ i \][^;]*;\s*#endif\s*(RE_Direct\([^;]*;)/,
  (match, direct) => `${match.slice(0, -direct.length)}
		#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1 && UNROLLED_LOOP_INDEX == 0
		directionalLightShadow = directionalLightShadows[ 1 ];
		directLight.color *= receiveShadow ? getShadow( directionalShadowMap[ 1 ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ 1 ] ) : 1.0;
		#endif
		#if UNROLLED_LOOP_INDEX == 0
		sunlit = max( directLight.color.r, 0.0 ) / max( directionalLight.color.r, 1e-4 );
		#endif
		#if ! ( defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1 && UNROLLED_LOOP_INDEX == 1 )
		${direct}
		#endif`,
);
ShaderChunk.lights_fragment_begin = patchShader(ShaderChunk.lights_fragment_begin, 'IncidentLight directLight;', (match) => `${match}\nfloat sunlit = 1.0;`);
ShaderChunk.lights_fragment_begin = patchShader(
  ShaderChunk.lights_fragment_begin,
  /#if defined\( RE_IndirectSpecular \)/,
  (match) => `#if defined( RE_IndirectDiffuse )
	irradiance *= mix( ${SHADE_AMBIENT.toFixed(2)}, 1.0, sunlit );
#endif
${match}`,
);

/**
 * Sombra do carro: um mapa pequeno e nítido que anda com ele, separado do mapa fixo da pista. Como nada
 * mais se mexe, o da pista é desenhado uma vez só por céu (`_bake`), e a cada quadro só o carro é redesenhado.
 */
export class CarShadow {
  private readonly _light = new Light(0xffffff, 0);
  private readonly _right = new Vector3();
  private readonly _up = new Vector3();
  private readonly _at = new Vector3();
  private _scenery: Object3D[] = [];
  /** A sombra da pista precisa ser desenhada de novo. */
  private _stale = true;

  /** `sun` já deve estar na cena, com a sombra ajustada à pista; `dir` aponta para ele. */
  constructor(
    private readonly _scene: Scene,
    private readonly _sun: DirectionalLight,
    private readonly _dir: Vector3,
    private readonly _car: Object3D,
  ) {
    const { shadow, target } = this._light;
    const cam = shadow.camera;

    this._light.castShadow = true;
    shadow.mapSize.set(MAP_SIZE, MAP_SIZE);
    shadow.radius = SOFTNESS;
    shadow.bias = -0.0008;
    shadow.normalBias = 0.008;
    cam.left = cam.bottom = -HALF;
    cam.right = cam.top = HALF;
    cam.near = 0.5;
    cam.far = BACK + REACH;
    cam.updateProjectionMatrix();
    _scene.add(this._light, target);
    this.aim();
  }

  /** Chame quando o sol mudar de lugar: refaz a sombra da pista no próximo quadro. */
  public aim(): void {
    // os mesmos eixos que a câmera da sombra usa
    new Matrix4().lookAt(this._dir, new Vector3(), this._light.shadow.camera.up).extractBasis(this._right, this._up, new Vector3());
    this._stale = true;
  }

  /** Desenha a cena, refazendo antes a sombra da pista se for preciso. */
  public render(renderer: WebGLRenderer, camera: PerspectiveCamera): void {
    if (this._stale) this._bake(renderer, camera);
    renderer.render(this._scene, camera);
  }

  /** Desenha de uma vez a sombra de tudo que é parado. Daí em diante, só o carro faz sombra nova. */
  private _bake(renderer: WebGLRenderer, camera: PerspectiveCamera): void {
    if (this._scenery.length === 0) {
      const moving = new Set<Object3D>();

      this._car.traverse((o) => void moving.add(o));
      this._scene.traverse((o) => {
        if (o.castShadow && !moving.has(o) && o !== this._sun && o !== this._light) this._scenery.push(o);
      });
    }

    for (const o of this._scenery) o.castShadow = true;
    this._car.visible = false;
    this._sun.shadow.autoUpdate = false;
    this._sun.shadow.needsUpdate = true;
    renderer.render(this._scene, camera);
    this._car.visible = true;
    for (const o of this._scenery) o.castShadow = false;
    this._stale = false;
  }

  /** Leva o mapa até o carro, em passos de um pixel dele, para a borda da sombra não tremer. */
  public update(): void {
    const texel = (HALF * 2) / MAP_SIZE;
    const p = this._at.copy(this._car.position);
    const x = p.dot(this._right);
    const y = p.dot(this._up);

    p.addScaledVector(this._right, Math.round(x / texel) * texel - x);
    p.addScaledVector(this._up, Math.round(y / texel) * texel - y);
    this._light.target.position.copy(p);
    this._light.position.copy(p).addScaledVector(this._dir, BACK);
  }
}

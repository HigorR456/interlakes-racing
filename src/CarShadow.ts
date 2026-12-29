import type { DirectionalLight, Object3D, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { DirectionalLight as Light, Matrix4, ShaderChunk, Vector3 } from 'three';

import { patchShader } from './MathUtils';

const MAP_SIZE = 512;
const HALF = 1.25; // metade do lado da área coberta, em unidades do mundo: cabe o maior carro em qualquer giro
const BACK = 4; // distância da luz ao carro
const REACH = 9; // até onde a sombra desce depois do carro (no ar, ou na beira do elevado)
const SOFTNESS = 2.6; // borda da sombra com o sol limpo, em pixels do mapa
const HEIGHT = 0.3; // altura típica do que faz sombra no carro: é dela que a borda abre quando a luz é espalhada

// O sol é a primeira luz direcional; a segunda, sem brilho, só traz o mapa de sombra do carro. O Three.js
// somaria as duas: aqui a sombra do carro escurece a luz do sol, e a segunda luz não é calculada.
//
// Na sombra a luz do céu também cai um pouco (SHADE_AMBIENT): ela é forte, e sozinha apagaria as sombras do mapa.
const SHADE_AMBIENT = 0.82;

// Perto do chão, a sombra e a oclusão do cenário vêm do mapa de GroundLight.ts; subindo, some a oclusão e entra a
// sombra comum. O ponto é procurado um pouco à frente da face: embaixo de um muro o mapa está todo escuro.
ShaderChunk.lights_fragment_begin = patchShader(ShaderChunk.lights_fragment_begin, 'IncidentLight directLight;', (match) => `
#ifdef GROUND_LIGHT
	vec3 groundAt = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
	vec3 groundOut = ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz;
	float groundFlat = smoothstep( 0.4, 0.7, groundOut.y );
	vec2 groundUv = ( groundAt.xz + groundOut.xz * 0.12 - groundArea.xy ) * groundArea.zw;
	vec4 ground = texture2D( groundLight, vec2( groundUv.x, 1.0 - groundUv.y ) );
	float groundAbove = abs( groundAt.y - groundState.x - ground.b * groundState.y );
	float groundIn = groundUv.x > 0.0 && groundUv.x < 1.0 && groundUv.y > 0.0 && groundUv.y < 1.0 ? step( 0.99, ground.a ) : 0.0;
	float groundSun = groundFlat * groundIn * groundState.z * ( 1.0 - smoothstep( 0.1, 0.3, groundAbove ) );
	float groundSky = mix( 1.0, max( ground.g, 0.45 * ( 1.0 - groundFlat ) ), SKY_OCCLUSION * groundIn * groundState.w * ( 1.0 - smoothstep( 0.05, 0.6, groundAbove ) ) );
#endif
${match}`);

ShaderChunk.lights_fragment_begin = patchShader(
  ShaderChunk.lights_fragment_begin,
  /directLight\.color \*= [^;]*directionalShadowMap\[ i \][^;]*;\s*#endif\s*(RE_Direct\([^;]*;)/,
  (match, direct) => `${match.slice(0, -direct.length).replace('directLight.color *=', `#if defined( GROUND_LIGHT ) && UNROLLED_LOOP_INDEX == 0
		directLight.color *= mix( 1.0, ground.r, groundSun );
		if ( groundSun < 1.0 ) directLight.color *= mix( 1.0, getWideShadow( directionalShadowMap[ 0 ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ 0 ] ), 1.0 - groundSun );
		#elif UNROLLED_LOOP_INDEX != 1
		directLight.color *=`).replace(/#endif\s*$/, '#endif\n\t\t#endif\n\t\t')}
		#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1 && UNROLLED_LOOP_INDEX == 0
		directionalLightShadow = directionalLightShadows[ 1 ];
		directLight.color *= receiveShadow ? getWideShadow( directionalShadowMap[ 1 ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ 1 ] ) : 1.0;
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
	#ifdef GROUND_LIGHT
	irradiance *= groundSky;
	#endif
#endif
${match}`,
);

// a do Three.js lê 5 pontos, pouco para a borda larga dos céus nublados: ficaria granulada
ShaderChunk.shadowmap_pars_fragment = patchShader(ShaderChunk.shadowmap_pars_fragment, /#endif\s*$/, () => `
	float getWideShadow( sampler2DShadow shadowMap, vec2 mapSize, float bias, float radius, vec4 coord ) {
		vec3 at = coord.xyz / coord.w + vec3( 0.0, 0.0, bias );
		if ( any( lessThan( at, vec3( 0.0 ) ) ) || any( greaterThan( at, vec3( 1.0 ) ) ) ) return 1.0;
		float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
		float lit = 0.0;
		for ( int i = 0; i < 16; i ++ ) lit += texture( shadowMap, vec3( at.xy + vogelDiskSample( i, 16, phi ) * radius / mapSize, at.z ) );
		return lit / 16.0;
	}
#endif
`);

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
    spread: number,
  ) {
    const { shadow, target } = this._light;
    const cam = shadow.camera;

    this._light.castShadow = true;
    shadow.mapSize.set(MAP_SIZE, MAP_SIZE);
    shadow.bias = -0.0008;
    cam.left = cam.bottom = -HALF;
    cam.right = cam.top = HALF;
    cam.near = 0.5;
    cam.far = BACK + REACH;
    cam.updateProjectionMatrix();
    _scene.add(this._light, target);
    this.aim(spread);
  }

  /** Chame quando o sol mudar: refaz a sombra da pista no próximo quadro. `spread` é quanto a luz se espalha, em graus. */
  public aim(spread: number): void {
    const { shadow } = this._light;
    const soft = (HEIGHT * Math.tan((spread * Math.PI) / 180) * MAP_SIZE) / (HALF * 2);

    shadow.radius = SOFTNESS + soft;
    // com a borda larga, a lataria faria sombra em si mesma
    shadow.normalBias = 0.008 + soft * 0.0012;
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

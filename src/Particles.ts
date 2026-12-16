import type { Object3D, Texture } from 'three';
import {
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Float32BufferAttribute,
  Mesh,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector3,
} from 'three';

import { terrainHeightWorld } from './Terrain';
import type { Vehicle } from './Vehicle';

// Tamanho em unidades do mundo: tan(fov/2) com o fov de 40° do jogo original,
// para manter o mesmo tamanho na tela que a fumaça tinha lá.
const BASE_SIZE = Math.tan((40 * Math.PI) / 180 / 2); // ≈ 0.364

const EMIT_THRESHOLD = 0.7;
const PER_WHEEL = 3;
const Y_OFFSET = 0.05;

const CAPACITY = 1280;
const LIFE = 2.5;
const SPEED: [number, number] = [0.5, 1];
const SIZE: [number, number] = [BASE_SIZE * 0.25, BASE_SIZE * 0.5];
const SIZE_END: [number, number] = [BASE_SIZE * 1.5, BASE_SIZE * 3];
const ALPHA = 0.25;
const ALPHA_END = 0;
// Cinza claro, um pouco frio: parece poeira contra o fundo cinza-quente da cena.
const COLOR = 0xb8bcc4;
const DRAG = 1;
// Cone de saída: abre 25° em volta do "para cima", a partir de um disco de raio 0,09.
const CONE_ANGLE = (25 * Math.PI) / 180;
const CONE_RADIUS = 0.09;

const _wheelPos = new Vector3();
const rand = (r: [number, number]): number => r[0] + Math.random() * (r[1] - r[0]);

const vertexShader = /* glsl */ `
attribute vec3 aOffset;
attribute vec2 aSizeAlpha;
varying vec2 vUv;
varying float vAlpha;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vAlpha = aSizeAlpha.y;
  // quadrado sempre virado para a câmera (billboard)
  vec4 mvPosition = modelViewMatrix * vec4(aOffset, 1.0);
  mvPosition.xy += position.xy * aSizeAlpha.x;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const fragmentShader = /* glsl */ `
uniform sampler2D map;
uniform vec3 color;
varying vec2 vUv;
varying float vAlpha;
#include <fog_pars_fragment>
void main() {
  vec4 tex = texture2D(map, vUv);
  gl_FragColor = vec4(color * tex.rgb, tex.a * vAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/**
 * Fumaça da derrapagem. Um só sistema para as duas rodas de trás (uma chamada de desenho):
 * cada partícula é um quadrado instanciado, virado para a câmera, e fica para trás no mundo
 * enquanto o carro segue. A simulação roda na CPU, no passo do jogo.
 *
 * A emissão é manual: só sai fumaça enquanto o carro escorrega.
 */
export class SmokeTrails {
  private readonly _mesh: Mesh;
  private readonly _offsets: InstancedBufferAttribute;
  private readonly _sizeAlpha: InstancedBufferAttribute;

  // estado de cada partícula (vivas ficam em 0..count-1)
  private readonly _pos = new Float32Array(CAPACITY * 3);
  private readonly _vel = new Float32Array(CAPACITY * 3);
  private readonly _age = new Float32Array(CAPACITY);
  private readonly _size0 = new Float32Array(CAPACITY);
  private readonly _size1 = new Float32Array(CAPACITY);
  private _count = 0;

  constructor(parent: Object3D, smokeTexture: Texture) {
    const geometry = new InstancedBufferGeometry();

    geometry.setAttribute('position', new Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    geometry.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);

    this._offsets = new InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3).setUsage(DynamicDrawUsage);
    this._sizeAlpha = new InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2).setUsage(DynamicDrawUsage);
    geometry.setAttribute('aOffset', this._offsets);
    geometry.setAttribute('aSizeAlpha', this._sizeAlpha);
    geometry.instanceCount = 0;

    const material = new ShaderMaterial({
      uniforms: UniformsUtils.merge([UniformsLib.fog, { map: { value: null }, color: { value: new Color(COLOR) } }]),
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      fog: true,
    });

    material.uniforms.map.value = smokeTexture;

    this._mesh = new Mesh(geometry, material);
    this._mesh.frustumCulled = false;
    this._mesh.renderOrder = 2;
    parent.add(this._mesh);
  }

  private _spawn(n: number, at: Vector3): void {
    for (let k = 0; k < n && this._count < CAPACITY; k++) {
      const i = this._count++;
      // ponto num disco e direção dentro do cone, em volta do eixo Y
      const r = CONE_RADIUS * Math.sqrt(Math.random());
      const a = Math.random() * Math.PI * 2;
      const tilt = Math.random() * CONE_ANGLE;
      const speed = rand(SPEED);
      const dx = Math.cos(a) * Math.sin(tilt);
      const dz = Math.sin(a) * Math.sin(tilt);
      const dy = Math.cos(tilt);

      this._pos[i * 3] = at.x + Math.cos(a) * r;
      this._pos[i * 3 + 1] = at.y;
      this._pos[i * 3 + 2] = at.z + Math.sin(a) * r;
      this._vel[i * 3] = dx * speed;
      this._vel[i * 3 + 1] = dy * speed;
      this._vel[i * 3 + 2] = dz * speed;
      this._age[i] = 0;
      this._size0[i] = rand(SIZE);
      this._size1[i] = rand(SIZE_END);
    }
  }

  public update(dt: number, vehicle: Vehicle): void {
    if (vehicle.driftIntensity > EMIT_THRESHOLD) {
      const c = vehicle.container.position;
      const groundY = c.y + Y_OFFSET - terrainHeightWorld(c.x, c.z);

      for (const wheel of [vehicle.wheelBL, vehicle.wheelBR]) {
        if (!wheel) continue;

        _wheelPos.setFromMatrixPosition(wheel.matrixWorld);
        _wheelPos.y = groundY + terrainHeightWorld(_wheelPos.x, _wheelPos.z);
        this._spawn(PER_WHEEL, _wheelPos);
      }
    }

    const damp = Math.exp(-DRAG * dt);
    const offsets = this._offsets.array as Float32Array;
    const sizeAlpha = this._sizeAlpha.array as Float32Array;
    let i = 0;

    while (i < this._count) {
      this._age[i] += dt;

      if (this._age[i] >= LIFE) {
        // tira a partícula trocando-a pela última viva
        const last = --this._count;

        if (i !== last) {
          this._pos.copyWithin(i * 3, last * 3, last * 3 + 3);
          this._vel.copyWithin(i * 3, last * 3, last * 3 + 3);
          this._age[i] = this._age[last];
          this._size0[i] = this._size0[last];
          this._size1[i] = this._size1[last];
        }
        continue;
      }

      for (let c = 0; c < 3; c++) {
        this._vel[i * 3 + c] *= damp;
        this._pos[i * 3 + c] += this._vel[i * 3 + c] * dt;
        offsets[i * 3 + c] = this._pos[i * 3 + c];
      }

      const t = this._age[i] / LIFE;

      sizeAlpha[i * 2] = this._size0[i] + (this._size1[i] - this._size0[i]) * t;
      sizeAlpha[i * 2 + 1] = ALPHA + (ALPHA_END - ALPHA) * t;
      i++;
    }

    const geometry = this._mesh.geometry as InstancedBufferGeometry;

    geometry.instanceCount = this._count;
    this._mesh.visible = this._count > 0;
    this._offsets.clearUpdateRanges();
    this._offsets.addUpdateRange(0, this._count * 3);
    this._offsets.needsUpdate = true;
    this._sizeAlpha.clearUpdateRanges();
    this._sizeAlpha.addUpdateRange(0, this._count * 2);
    this._sizeAlpha.needsUpdate = true;
  }
}

import type { PerspectiveCamera } from 'three';
import { Vector3 } from 'three';

type PointData3D = { x: number; y: number; z: number };

import { clamp } from './MathUtils';
import type { WallSpec } from './Physics';

// Ajuste aqui a sensação da câmera.
const DISTANCE = 2.9; // distância atrás do carro, parado
const DISTANCE_FAST = 0.5; // quanto ela recua a mais em velocidade máxima
const HEIGHT = 1.45; // altura acima do carro
const LOOK_AHEAD = 2.2; // ponto à frente do carro para onde ela olha
const LOOK_HEIGHT = 0.45;
const FOV = 58; // campo de visão parado
const FOV_FAST = 14; // abertura extra em velocidade máxima
const TURN_RATE = 4.5; // rapidez com que ela gira para trás do carro (menor = mais solta)
const MIN_DISTANCE = 1.7; // o mais perto que ela chega do carro
const WALL_MARGIN = 0.35; // quanto pode passar por cima do muro (menos que a cerca, que fica logo atrás dele)
const TOP_SPEED = 13; // velocidade (unidades/s) em que o efeito é máximo

const _look = new Vector3();

/** Câmera de perseguição: fica atrás do carro e gira com ele, com um leve atraso nas curvas. */
export class ChaseCamera {
  private _yaw = 0;
  private _y = 0;
  private _speed = 0;
  private _ready = false;

  private _dist = DISTANCE;

  /** Quanto o campo de visão abre em velocidade máxima (0 = fixo). */
  public fovBoost = FOV_FAST;

  constructor(
    public readonly camera: PerspectiveCamera,
    private readonly _walls: WallSpec[],
  ) {
    camera.near = 0.1;
    camera.far = 320; // alcança os prédios de fora do mapa de qualquer ponto da pista
    camera.fov = FOV;
    camera.updateProjectionMatrix();
  }

  /** Volta para trás do carro de uma vez, sem deslizar desde onde estava. */
  public reset(): void {
    this._ready = false;
    this._speed = 0;
    this._dist = DISTANCE;
  }

  public update(dt: number, target: PointData3D, yaw: number, velocity: PointData3D): void {
    if (!this._ready) {
      this._yaw = yaw;
      this._y = target.y;
      this._ready = true;
    }

    // Sempre pelo lado mais curto do círculo.
    const diff = Math.atan2(Math.sin(yaw - this._yaw), Math.cos(yaw - this._yaw));

    this._yaw += diff * (1 - Math.exp(-dt * TURN_RATE));
    this._y += (target.y - this._y) * (1 - Math.exp(-dt * 8));

    const speed = clamp(Math.hypot(velocity.x, velocity.z) / TOP_SPEED, 0, 1);

    this._speed += (speed - this._speed) * (1 - Math.exp(-dt * 2.5));

    const s = this._speed;
    const wanted = DISTANCE + DISTANCE_FAST * s;
    const bx = Math.sin(this._yaw);
    const bz = Math.cos(this._yaw);

    // Não deixa a câmera atravessar o muro e parar no meio das árvores.
    const free = clamp(this._distanceToWall(target, -bx, -bz) + WALL_MARGIN, MIN_DISTANCE, wanted);

    this._dist += (free - this._dist) * (1 - Math.exp(-dt * (free < this._dist ? 14 : 3)));

    const dist = this._dist;
    const lift = Math.max(0, wanted - dist) * 0.35;

    this.camera.position.set(target.x - bx * dist, this._y + HEIGHT + lift, target.z - bz * dist);
    _look.set(target.x + bx * LOOK_AHEAD, this._y + LOOK_HEIGHT, target.z + bz * LOOK_AHEAD);
    this.camera.lookAt(_look);

    const fov = FOV + this.fovBoost * s;

    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Distância do carro até o muro mais próximo na direção dada (raio contra caixas, no plano do chão). */
  private _distanceToWall(from: PointData3D, dx: number, dz: number): number {
    let best = Infinity;

    for (const w of this._walls) {
      const px = from.x - w.position[0];
      const pz = from.z - w.position[2];

      if (px * px + pz * pz > 100) continue;

      // Leva o raio para o espaço local da caixa.
      const a = 2 * Math.atan2(w.quaternion[1], w.quaternion[3]);
      const c = Math.cos(a);
      const n = Math.sin(a);
      const ox = px * c - pz * n;
      const oz = px * n + pz * c;
      const rx = dx * c - dz * n;
      const rz = dx * n + dz * c;
      const tx = -ox / (rx || 1e-9);
      const tz = -oz / (rz || 1e-9);
      const hx = w.halfExtents[0] / Math.abs(rx || 1e-9);
      const hz = w.halfExtents[2] / Math.abs(rz || 1e-9);
      const enter = Math.max(tx - hx, tz - hz);

      if (enter >= 0 && enter <= Math.min(tx + hx, tz + hz) && enter < best) best = enter;
    }

    return best;
  }
}

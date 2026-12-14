import type { Scene3DSource } from '@pixi/3d';
import { Container3D, Model3D, Quaternion, Vector3 } from '@pixi/3d';
import { rigidBody } from 'crashcat';

import type { ControlsState } from './Controls';
import { clamp, lerp } from './MathUtils';
import type { PhysicsWorld } from './Physics';

export const MAX_SPEED = 1.5;

// -- Ajuste da física (o "peso" do carro) --
// As velocidades estão na unidade de linearSpeed (0 a MAX_SPEED); os tempos são aproximados.

/** Força do motor parado. Cai conforme a velocidade sobe: do zero a ~95% leva uns 5 s. */
const ENGINE_ACCEL = 0.55;
/** Freio: de MAX_SPEED até parar leva ~2,3 s. */
const BRAKE_DECEL = 0.6;
/** Arrasto quando não está acelerando (com o pé no acelerador ele já está na curva do motor): atrito de rolagem (constante) + ar (cresce com v²). */
const ROLLING_DRAG = 0.06;
const AERO_DRAG = 0.1;
/** Ré: mais fraca e mais lenta. */
const REVERSE_ACCEL = 0.35;
const MAX_REVERSE = 0.5;
/** Abaixo disso o carro é considerado parado (segurar o freio passa a dar ré). */
const STOP_EPSILON = 0.02;

/** Giro máximo (rad/s) em baixa velocidade. */
const STEER_RATE = 3.5;
/** Quanto a direção perde em alta: em MAX_SPEED o giro cai para 1 / (1 + STEER_HIGH_SPEED_FALLOFF). */
const STEER_HIGH_SPEED_FALLOFF = 1.6;
/** Velocidade a partir da qual a direção tem aderência total (parado não vira). */
const STEER_MIN_SPEED = 0.25;
/** Quão rápido o volante chega à posição pedida (por segundo). */
const STEER_INPUT_RATE = 4;
/** Inércia da carroceria ao começar ou parar de girar. */
const YAW_RESPONSE = 3;

const _forward = new Vector3();
const _up = new Vector3(0, 1, 0);
const _xAxis = new Vector3(1, 0, 0);
const _zAxis = new Vector3(0, 0, 1);
const _q = new Quaternion();
const _qSteer = new Quaternion();
const _qSpin = new Quaternion();
const _qPitch = new Quaternion();
const _qRoll = new Quaternion();
const _qBodyTmp = new Quaternion();

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;

  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;

  return a + diff * t;
}

export class Vehicle {
  public readonly container: Container3D;

  public bodyNode: Container3D | null = null;
  public wheels: Container3D[] = [];
  public wheelFL: Container3D | null = null;
  public wheelFR: Container3D | null = null;
  public wheelBL: Container3D | null = null;
  public wheelBR: Container3D | null = null;

  private readonly _wheelSpinAngle: number[] = [0, 0, 0, 0];
  private readonly _wheelSteerAngle = { fl: 0, fr: 0 };
  private _bodyPitch = 0;
  private _bodyRoll = 0;
  private readonly _bodyInitQuat = new Quaternion();

  public linearSpeed = 0;
  public angularSpeed = 0;
  public acceleration = 0;
  public yaw = 0;

  public readonly spherePos = new Vector3();
  public readonly sphereVel = new Vector3();
  public readonly modelVelocity = new Vector3();
  private readonly _prevModelPos = new Vector3();

  public inputX = 0;
  public inputZ = 0;
  /** Volante suavizado (vai até inputX aos poucos). */
  private _steer = 0;
  public driftIntensity = 0;

  public readonly physics: PhysicsWorld;
  /** Onde o carro nasce e volta a nascer ao cair da pista. */
  private readonly _spawn: [number, number, number];
  /** Direção (rad) em que o carro nasce. */
  private readonly _spawnYaw: number;

  constructor(source: Scene3DSource, physics: PhysicsWorld, spawn: [number, number, number], spawnYaw = 0) {
    this.physics = physics;
    this._spawn = spawn;
    this._spawnYaw = spawnYaw;
    this.yaw = spawnYaw;
    this.spherePos.set(spawn[0], spawn[1], spawn[2]);

    this.container = new Container3D();

    const root = new Model3D(source);

    root.scale.set(0.5, 0.5, 0.5);
    this.container.addChild(root);

    this.bodyNode = root.getChildByLabel('body', true);

    if (this.bodyNode) this.bodyNode.quaternion.copyTo(this._bodyInitQuat);

    const wheelFL = root.getChildByLabel('wheel-front-left', true);
    const wheelFR = root.getChildByLabel('wheel-front-right', true);
    const wheelBL = root.getChildByLabel('wheel-back-left', true);
    const wheelBR = root.getChildByLabel('wheel-back-right', true);

    this.wheelFL = wheelFL;
    this.wheelFR = wheelFR;
    this.wheelBL = wheelBL;
    this.wheelBR = wheelBR;

    if (wheelFL) this.wheels.push(wheelFL);
    if (wheelFR) this.wheels.push(wheelFR);
    if (wheelBL) this.wheels.push(wheelBL);
    if (wheelBR) this.wheels.push(wheelBR);

    this.container.position.set(spawn[0], spawn[1] - 0.5, spawn[2]);
    this._prevModelPos.set(spawn[0], 0, spawn[2]);
  }

  public update(dt: number, input: ControlsState): void {
    this.inputX = input.x;
    this.inputZ = input.z;

    if (input.touchActive && (this.inputX !== 0 || this.inputZ !== 0)) {
      const targetAngle = Math.atan2(this.inputX, this.inputZ);
      const slerpT = 1 - Math.exp(-3 * dt);

      this.yaw = lerpAngle(this.yaw, targetAngle, slerpT);

      _forward.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      const cross = _forward.x * this.inputZ - _forward.z * this.inputX;

      this.inputX = clamp(-cross * 2, -1, 1);
      this._updateLongitudinal(dt, 1);
    } else {
      this._updateLongitudinal(dt, this.inputZ);
      this._updateSteering(dt);
    }

    // Drive: spin the rolling sphere about the truck's right vector (world X
    // turned by yaw), as the three.js port does.
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const drive = this.linearSpeed * 100 * dt;
    const body = this.physics.sphereBody;
    const angvel = body.motionProperties.angularVelocity;

    rigidBody.setAngularVelocity(this.physics.world, body, [
      angvel[0] + rightX * drive,
      angvel[1],
      angvel[2] + rightZ * drive,
    ]);

    this.spherePos.set(body.position[0], body.position[1], body.position[2]);

    const linvel = body.motionProperties.linearVelocity;

    this.sphereVel.set(linvel[0], linvel[1], linvel[2]);

    this.acceleration = lerp(
      this.acceleration,
      this.linearSpeed + 0.25 * this.linearSpeed * Math.abs(this.linearSpeed),
      dt,
    );

    if (this.spherePos.y < -10) {
      rigidBody.setPosition(this.physics.world, body, this._spawn, false);
      rigidBody.setLinearVelocity(this.physics.world, body, [0, 0, 0]);
      rigidBody.setAngularVelocity(this.physics.world, body, [0, 0, 0]);
      this.spherePos.set(this._spawn[0], this._spawn[1], this._spawn[2]);
      this.sphereVel.set(0, 0, 0);
      this.linearSpeed = 0;
      this.angularSpeed = 0;
      this._steer = 0;
      this.acceleration = 0;
      this.yaw = this._spawnYaw;
    }

    this.container.position.set(this.spherePos.x, this.spherePos.y - 0.5, this.spherePos.z);

    _q.setFromAxisAngle(_up, this.yaw);
    this.container.quaternion.copyFrom(_q);

    if (dt > 0) {
      this.modelVelocity.set(
        (this.container.position.x - this._prevModelPos.x) / dt,
        (this.container.position.y - this._prevModelPos.y) / dt,
        (this.container.position.z - this._prevModelPos.z) / dt,
      );
      this._prevModelPos.set(this.container.position.x, this.container.position.y, this.container.position.z);
    }

    this._updateBody(dt);
    this._updateWheels(dt);

    this.driftIntensity = Math.abs(this.linearSpeed - this.acceleration) + Math.abs(this._bodyRoll) * 2;
  }

  /**
   * Acelerador, freio e ré com inércia: o motor perde força perto da velocidade máxima,
   * o freio tira velocidade a uma taxa fixa e, solto, o carro desliza até parar pelo arrasto.
   */
  private _updateLongitudinal(dt: number, pedal: number): void {
    const v = this.linearSpeed;
    const throttle = Math.max(0, pedal);
    const brake = Math.max(0, -pedal);
    let accel = 0;
    let driving = false;

    if (v > STOP_EPSILON) {
      // Andando para frente: S freia, W acelera.
      if (brake > 0) accel -= BRAKE_DECEL * brake;
      else {
        accel += ENGINE_ACCEL * throttle * Math.max(0, 1 - (v / MAX_SPEED) ** 2);
        driving = throttle > 0;
      }
    } else if (v < -STOP_EPSILON) {
      // Dando ré: W freia, S acelera para trás.
      if (throttle > 0) accel += BRAKE_DECEL * throttle;
      else {
        accel -= REVERSE_ACCEL * brake * Math.max(0, 1 - (v / MAX_REVERSE) ** 2);
        driving = brake > 0;
      }
    } else {
      // Parado: escolhe o sentido.
      accel += ENGINE_ACCEL * throttle - REVERSE_ACCEL * brake;
    }

    // Arrasto (rolagem + ar), sempre contra o movimento, sem inverter o sentido.
    const drag = driving ? 0 : (ROLLING_DRAG + AERO_DRAG * v * v) * Math.sign(v);
    let next = v + accel * dt;

    if (Math.abs(drag * dt) >= Math.abs(next) && Math.sign(next) === Math.sign(v)) next = 0;
    else next -= drag * dt;

    // Freio não vira ré no mesmo toque: ao chegar a zero, para.
    if ((v > 0 && next < 0 && throttle === 0) || (v < 0 && next > 0 && brake === 0)) next = 0;

    this.linearSpeed = clamp(next, -MAX_REVERSE, MAX_SPEED);
  }

  /** Direção: parado não vira, em velocidade média vira bem, em alta vira cada vez menos. */
  private _updateSteering(dt: number): void {
    const step = STEER_INPUT_RATE * dt;

    this._steer += clamp(this.inputX - this._steer, -step, step);

    const speed = Math.abs(this.linearSpeed);
    const direction = this.linearSpeed >= 0 ? 1 : -1;
    const lowGrip = clamp(speed / STEER_MIN_SPEED, 0, 1);
    const t = speed / MAX_SPEED;
    const highFalloff = 1 / (1 + STEER_HIGH_SPEED_FALLOFF * t * t);
    const targetAngular = -this._steer * STEER_RATE * lowGrip * highFalloff * direction;

    this.angularSpeed = lerp(this.angularSpeed, targetAngular, clamp(dt * YAW_RESPONSE, 0, 1));
    this.yaw += this.angularSpeed * dt;
  }

  private _updateBody(dt: number): void {
    if (!this.bodyNode) return;

    this._bodyPitch = lerpAngle(this._bodyPitch, -(this.linearSpeed - this.acceleration) / 6, dt * 10);
    this._bodyRoll = lerpAngle(this._bodyRoll, -(this._steer / 5) * this.linearSpeed, dt * 5);

    _qPitch.setFromAxisAngle(_xAxis, this._bodyPitch);
    _qRoll.setFromAxisAngle(_zAxis, this._bodyRoll);
    _qBodyTmp.copyFrom(this._bodyInitQuat).multiply(_qPitch).multiply(_qRoll);
    this.bodyNode.quaternion.copyFrom(_qBodyTmp);

    this.bodyNode.position.y = lerp(this.bodyNode.position.y, 0.3, dt * 5);
  }

  private _updateWheels(dt: number): void {
    for (let i = 0; i < this.wheels.length; i++) {
      this._wheelSpinAngle[i] += this.acceleration;
    }

    const targetSteer = -this._steer / 1.5;

    if (this.wheelFL) {
      this._wheelSteerAngle.fl = lerpAngle(this._wheelSteerAngle.fl, targetSteer, dt * 10);
      this._applyWheelTransform(this.wheelFL, this._wheelSpinAngle[0], this._wheelSteerAngle.fl);
    }
    if (this.wheelFR) {
      this._wheelSteerAngle.fr = lerpAngle(this._wheelSteerAngle.fr, targetSteer, dt * 10);
      this._applyWheelTransform(this.wheelFR, this._wheelSpinAngle[1], this._wheelSteerAngle.fr);
    }
    if (this.wheelBL) {
      this._applyWheelTransform(this.wheelBL, this._wheelSpinAngle[2], 0);
    }
    if (this.wheelBR) {
      this._applyWheelTransform(this.wheelBR, this._wheelSpinAngle[3], 0);
    }
  }

  private _applyWheelTransform(wheel: Container3D, spin: number, steer: number): void {
    _qSteer.setFromAxisAngle(_up, steer);
    _qSpin.setFromAxisAngle(_xAxis, spin);
    _qSteer.multiply(_qSpin);
    wheel.quaternion.copyFrom(_qSteer);
  }
}

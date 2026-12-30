import type { Object3D } from 'three';
import { Box3, Group, Quaternion, Vector3 } from 'three';
import { rigidBody } from 'crashcat';

import { carOutline, type Outline } from './Barriers';
import { ownContactShadow } from './CarFinish';
import type { CarSpec } from './Cars';
import type { ControlsState } from './Controls';
import { clamp, lerp } from './MathUtils';
import type { PhysicsWorld } from './Physics';
import { terrainHeightWorld } from './Terrain';

const DEG = Math.PI / 180;

/**
 * Tudo o que define a dirigibilidade fica aqui. São os valores de base: cada carro do menu tem a
 * própria cópia, em Cars.ts.
 *
 * Velocidades e acelerações do motor/freio estão na unidade de `linearSpeed` (0 a MAX_SPEED);
 * `SPEED_SCALE` converte para unidades do mundo por segundo. O resto já está em unidades do mundo.
 */
export const VEHICLE_CONFIG = {
  // -- Motor, freio e resistência --
  /** Velocidade máxima, na unidade de `linearSpeed`. */
  MAX_SPEED: 1.5,
  /** Unidades do mundo por segundo para cada 1 de linearSpeed (1,5 ≈ 14,5 u/s). */
  SPEED_SCALE: 9.7,
  /**
   * Força do motor na arrancada. Como num carro de verdade, ela cai conforme a velocidade sobe:
   * força / (1 + v/ENGINE_FADE_SPEED) · (1 - (v/max)³), ou seja, potência constante menos o ar.
   * Com estes valores o carro vai de 0 a 100 km/h em 10 s numa reta plana; o tempo é inversamente proporcional à força.
   */
  ENGINE_ACCEL: 0.1565,
  /** Velocidade em que a força do motor já caiu pela metade. Menor = arranca forte e perde fôlego mais cedo. */
  ENGINE_FADE_SPEED: 0.48,
  /**
   * Fração da força que ainda sobra na velocidade máxima. Com 0 o carro só se aproxima dela, cada vez
   * mais devagar; acima de 0 ele chega lá e a velocidade é cortada, como num limitador.
   */
  TOP_END_PULL: 0,
  /** Freio: velocidade perdida por segundo com o freio todo. */
  BRAKE_DECEL: 0.4,
  /** Arrasto quando não está acelerando: atrito de rolagem (constante) + ar (cresce com v²). */
  ROLLING_DRAG: 0.06,
  AERO_DRAG: 0.1,
  /** Perda de velocidade em curva, com a aderência toda em uso (pneu esfregando). */
  CORNER_DRAG: 0.05,
  /** Ré: mais fraca e mais lenta. */
  REVERSE_ACCEL: 0.25,
  MAX_REVERSE: 0.5,
  /** Abaixo disso o carro é considerado parado (segurar o freio passa a dar ré). */
  STOP_EPSILON: 0.02,
  /** Fora da pista (na grama), a velocidade máxima cai para esta fração. */
  GRASS_SPEED: 0.45,
  /** Na pista dos boxes também: 15% a mais que na grama. */
  PIT_SPEED: 0.5175,
  /** Quão rápido o carro perde a velocidade a mais ao entrar na grama ou nos boxes (1/s; maior = freia mais forte). */
  GRASS_DRAG: 2.5,

  // -- Direção (modelo de bicicleta) --
  /** Distância entre os eixos, medida no modelo do carro (unidades do mundo). */
  WHEELBASE: 0.76,
  /** Ângulo máximo das rodas da frente parado / em baixa velocidade. */
  MAX_STEER_LOW: 35 * DEG,
  /** Ângulo máximo das rodas da frente em velocidade muito alta (o volante todo vira só isso). */
  MAX_STEER_HIGH: 0.3 * DEG,
  /**
   * Velocidade (u/s) em que o ângulo máximo já caiu pela metade do caminho entre LOW e HIGH.
   * Menor = a direção fica "dura" mais cedo. A transição é suave: 1 / (1 + (v / isto)^POWER).
   * Com 2,6 o volante todo a 100 km/h pede ~0,8 g, o limite de um carro popular: nas curvas
   * fechadas é preciso frear.
   */
  STEER_FALLOFF_SPEED: 2.6,
  /** Quão íngreme é a queda: maior = vira bem até a média e fica bem mais duro em alta. */
  STEER_FALLOFF_POWER: 3,
  /**
   * Velocidade com que as rodas da frente viram ao segurar o botão (rad/s; menor = mais lento). É um
   * ângulo por segundo, igual em qualquer velocidade do carro: 14°/s levam 2,5 s até os 35° com o carro
   * parado, e menos tempo em alta, onde o ângulo máximo é menor.
   */
  STEER_SPEED: 14 * DEG,
  /**
   * Velocidade com que elas voltam ao centro, ao soltar ou ao virar para o outro lado
   * (fração do ângulo máximo do momento, por segundo).
   */
  STEER_RETURN_SPEED: 12,
  /** Inércia de rotação: quão rápido o giro real alcança o giro pedido pela direção (1/s). */
  YAW_RESPONSE: 14,

  // -- Aderência --
  /**
   * Força lateral máxima dos pneus (u/s²). Curvas que pedem menos que isso não escorregam;
   * acima disso a frente escorrega para fora (sai de frente, nunca de traseira).
   * Referência: com a direção toda, a curva pede ~3 em velocidade média e ~2 em alta.
   */
  MAX_LATERAL_ACCEL: 4,
  /**
   * Quanto o giro pode passar do que os pneus aguentam (1 = nada). Acima de 1, no limite a frente
   * escorrega um pouco para fora (sai de frente) em vez de o carro girar no lugar.
   */
  GRIP_YAW_MARGIN: 1.25,
  /** Quão rápido o deslizamento lateral (de uma batida, de um exagero) é corrigido (1/s). */
  LATERAL_GRIP: 8,
  /**
   * Perdas de velocidade menores que isto (por segundo, unidade de linearSpeed) são ruído do
   * contato da esfera com o piso e são ignoradas; maiores (muro, subida) valem.
   */
  CONTACT_LOSS_TOLERANCE: 0.3,

  // -- Visual (não mexe na física) --
  /** Inclinação lateral por unidade de aceleração lateral (rad por u/s²). */
  BODY_ROLL: 0.022,
  /**
   * Inclinação lateral extra pelo volante, proporcional à velocidade (rad com o volante todo na
   * velocidade máxima). Em alta o carro gira pouco, mas a carroceria ainda pende para fora da curva.
   */
  BODY_ROLL_STEER: 0.11,
  /** Inclinação para frente/trás por unidade de aceleração longitudinal (rad por u/s²). */
  BODY_PITCH: 0.03,
  /** Limites da inclinação (rad). */
  MAX_BODY_ROLL: 0.2,
  MAX_BODY_PITCH: 0.14,
  /** Quão rápido as acelerações usadas na inclinação acompanham a física (1/s). */
  BODY_RESPONSE: 8,
  /** Suspensão: frequência da mola (rad/s; menor = mais mole) e amortecimento (1 = sem balanço). */
  SUSPENSION_FREQUENCY: 9,
  SUSPENSION_DAMPING: 0.45,
  /**
   * Exagero do esterçamento das rodas da frente no desenho (em alta o ângulo real é pequeno). Diminui aos
   * poucos, e o desenho só chega a MAX_VISUAL_STEER com as rodas em MAX_STEER_LOW.
   */
  VISUAL_STEER_GAIN: 1.6,
  MAX_VISUAL_STEER: 0.6,
  /** Raio das rodas no desenho (para o giro casar com a velocidade). */
  WHEEL_RADIUS: 0.15,
  /** Deslizamento lateral (u/s) a partir do qual aparecem marca de pneu, fumaça e chiado. */
  SKID_SLIP_START: 0.6,
  SKID_GAIN: 1.2,
};

export type VehicleConfig = typeof VEHICLE_CONFIG;

/** Escala dos modelos no jogo, menos os que têm a própria (`scale`, em Cars.ts). */
export const CAR_SCALE = 0.5;

/** Mola e amortecedor de uma roda: o pé fica parado e o topo acompanha a carroceria. */
interface Spring {
  node: Object3D;
  /** Onde o topo se prende na carroceria. */
  top: Vector3;
  length: number;
}

const SPHERE_RADIUS = 0.5;

const _up = new Vector3(0, 1, 0);
const _xAxis = new Vector3(1, 0, 0);
const _zAxis = new Vector3(0, 0, 1);
const _q = new Quaternion();
const _qSteer = new Quaternion();
const _qSpin = new Quaternion();
const _qPitch = new Quaternion();
const _qRoll = new Quaternion();
const _qBodyTmp = new Quaternion();
const _qGround = new Quaternion();
const _springTop = new Vector3();

/** Fração de suavização exponencial, independente do FPS. */
function smoothing(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

export class Vehicle {
  public readonly container: Group;

  /** Velocidade e dirigibilidade do carro atual. */
  public config: VehicleConfig = VEHICLE_CONFIG;
  /** Contorno do carro visto de cima, para a colisão com as barreiras. */
  public outline: Outline = [];
  private _root: Object3D | null = null;
  /** Altura em que a carroceria repousa (no modelo). */
  private _bodyHeight = 0;

  public bodyNode: Object3D | null = null;
  public wheels: Object3D[] = [];
  public wheelFL: Object3D | null = null;
  public wheelFR: Object3D | null = null;
  public wheelBL: Object3D | null = null;
  public wheelBR: Object3D | null = null;
  private _springs: Spring[] = [];
  /** Força da sombra de contato no chão: some quando o carro sai dele. */
  private _contact = { value: 1 };

  private readonly _wheelSpinAngle: number[] = [0, 0, 0, 0];
  private _bodyPitch = 0;
  private _bodyRoll = 0;
  private _bodyPitchVel = 0;
  private _bodyRollVel = 0;
  private readonly _bodyInitQuat = new Quaternion();

  /** Velocidade para frente (negativa de ré), na unidade de MAX_SPEED. */
  public linearSpeed = 0;
  /** Giro atual do carro (rad/s); positivo vira à esquerda. */
  public angularSpeed = 0;
  /** Direção para onde o carro aponta (rad). */
  public yaw = 0;
  /** Ângulo atual das rodas da frente (rad), positivo à esquerda. */
  public steerAngle = 0;
  /** Velocidade lateral (u/s): o quanto o carro está escorregando de lado. */
  public lateralSpeed = 0;
  /** Acelerações sentidas pelo carro (u/s²), suavizadas; usadas só no visual. */
  public longitudinalAccel = 0;
  public lateralAccel = 0;
  /** O jogo avisa a cada passo se a esfera está tocando o piso. No ar não há tração nem direção. */
  public grounded = true;

  public readonly spherePos = new Vector3();
  public readonly sphereVel = new Vector3();
  public readonly modelVelocity = new Vector3();
  private readonly _prevModelPos = new Vector3();

  public inputX = 0;
  public inputZ = 0;
  /** Ângulo da direção como fração do máximo do momento (-1 a 1, positivo à direita, como inputX). */
  private _steer = 0;
  public driftIntensity = 0;
  /** O carro está na grama, fora do asfalto (definido pelo laço do jogo antes de update). */
  public offTrack = false;
  /** Está na pista dos boxes (ou no pátio deles): anda mais devagar que na pista, mais rápido que na grama. */
  public inPit = false;
  /** Inclinação do chão sob o carro (rad): frente para cima e lado esquerdo para cima. Suavizadas. */
  private _groundPitch = 0;
  private _groundRoll = 0;

  public readonly physics: PhysicsWorld;
  /** Onde o carro nasce e volta a nascer ao cair da pista. */
  private readonly _spawn: [number, number, number];
  /** Direção (rad) em que o carro nasce. */
  private readonly _spawnYaw: number;

  constructor(source: Object3D, car: CarSpec, physics: PhysicsWorld, spawn: [number, number, number], spawnYaw = 0) {
    this.physics = physics;
    this._spawn = spawn;
    this._spawnYaw = spawnYaw;
    this.yaw = spawnYaw;
    this.spherePos.set(spawn[0], spawn[1], spawn[2]);

    this.container = new Group();
    this.setCar(source, car);

    this.container.position.set(spawn[0], spawn[1] - 0.5, spawn[2]);
    this._prevModelPos.set(spawn[0], 0, spawn[2]);
  }

  /** Troca o modelo e a dirigibilidade. */
  public setCar(source: Object3D, car: CarSpec): void {
    this.config = car.config;
    if (this._root) this.container.remove(this._root);

    const root = source.clone();

    // os modelos com suspensão à vista têm nós `spring-*`, com o pivô no pé da mola
    this._springs = root.children
      .filter((node) => node.name.startsWith('spring-'))
      .map((node) => {
        const length = new Box3().setFromObject(node).max.y - node.position.y;

        return { node, length, top: node.position.clone().setY(node.position.y + length) };
      });

    root.scale.setScalar(car.scale ?? CAR_SCALE);
    this.outline = carOutline(root);
    this.container.add(root);
    this._root = root;
    this._contact = ownContactShadow(root);

    this.bodyNode = root.getObjectByName('body') ?? null;

    if (this.bodyNode) {
      this._bodyInitQuat.copy(this.bodyNode.quaternion);
      this._bodyHeight = car.bodyHeight ?? this.bodyNode.position.y;
    }

    this.wheelFL = root.getObjectByName('wheel-front-left') ?? null;
    this.wheelFR = root.getObjectByName('wheel-front-right') ?? null;
    this.wheelBL = root.getObjectByName('wheel-back-left') ?? null;
    this.wheelBR = root.getObjectByName('wheel-back-right') ?? null;
    this.wheels = [this.wheelFL, this.wheelFR, this.wheelBL, this.wheelBR].filter((w) => w !== null);
  }

  /** Chamado depois de `physics.step`: lê a velocidade da esfera e define a do próximo passo. */
  public update(dt: number, input: ControlsState): void {
    const C = this.config;

    this.inputX = input.x;
    this.inputZ = input.z;

    const body = this.physics.sphereBody;
    const linvel = body.motionProperties.linearVelocity;
    const vx = linvel[0];
    const vy = linvel[1];
    const vz = linvel[2];

    // Velocidade da esfera no referencial do carro, antes de girar.
    const prevSpeed = this.linearSpeed;
    let fx = Math.sin(this.yaw);
    let fz = Math.cos(this.yaw);
    const vLongBefore = vx * fx + vz * fz;

    if (input.touchActive && (this.inputX !== 0 || this.inputZ !== 0)) {
      // Toque com direção absoluta (desligado hoje em Controls): aponta o volante para o alvo.
      const targetAngle = Math.atan2(this.inputX, this.inputZ);
      let diff = targetAngle - this.yaw;

      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.inputX = clamp(-diff * 2, -1, 1);
      this.inputZ = 1;
    }

    // -- Direção: botão → ângulo da roda, aos poucos → giro (modelo de bicicleta) --
    const speedAbs = Math.abs(vLongBefore);
    const falloff = 1 / (1 + (speedAbs / C.STEER_FALLOFF_SPEED) ** C.STEER_FALLOFF_POWER);
    const maxSteer = lerp(C.MAX_STEER_HIGH, C.MAX_STEER_LOW, falloff);

    // O ângulo máximo cai com a velocidade: as rodas nunca ficam além dele.
    const angle = clamp(-this.steerAngle, -maxSteer, maxSteer);
    // Pedido para o lado oposto: primeiro volta ao centro, rápido, e só então vira para o outro lado.
    const angleTarget = this.inputX * angle < 0 ? 0 : this.inputX * maxSteer;
    const turning = Math.abs(angleTarget) > Math.abs(angle);
    const steerStep = (turning ? C.STEER_SPEED : C.STEER_RETURN_SPEED * maxSteer) * dt;

    this.steerAngle = -(angle + clamp(angleTarget - angle, -steerStep, steerStep));
    this._steer = -this.steerAngle / maxSteer;

    // Giro pedido: v / L · tan(δ). Com v = 0 o carro não gira; de ré o sentido inverte sozinho.
    // Limitado pela aderência (a·v): em alta, os pneus não deixam girar mais do que aguentam.
    let targetYawRate = this.grounded ? (vLongBefore / C.WHEELBASE) * Math.tan(this.steerAngle) : 0;
    const gripYawLimit = (C.MAX_LATERAL_ACCEL * C.GRIP_YAW_MARGIN) / Math.max(speedAbs, 0.5);

    targetYawRate = clamp(targetYawRate, -gripYawLimit, gripYawLimit);

    this.angularSpeed = lerp(this.angularSpeed, targetYawRate, smoothing(C.YAW_RESPONSE, dt));

    const dYaw = this.angularSpeed * dt;

    this.yaw += dYaw;

    if (this.grounded) {
      // -- Aderência: a velocidade acompanha o giro do carro até o limite dos pneus --
      const needed = Math.abs(vLongBefore * Math.sin(dYaw));
      const available = C.MAX_LATERAL_ACCEL * dt;
      const follow = needed > available ? available / needed : 1;
      const rot = dYaw * follow;
      const cr = Math.cos(rot);
      const sr = Math.sin(rot);
      // Gira o vetor velocidade (horizontal) no mesmo sentido do carro.
      const rvx = vx * cr + vz * sr;
      const rvz = -vx * sr + vz * cr;

      fx = Math.sin(this.yaw);
      fz = Math.cos(this.yaw);

      const lx = fz;
      const lz = -fx;
      let vLong = rvx * fx + rvz * fz;
      let vLat = rvx * lx + rvz * lz;

      // Sobra lateral (curva acima do limite, batida): some aos poucos.
      vLat *= 1 - smoothing(C.LATERAL_GRIP, dt);

      // -- Motor, freio, arrasto --
      // Parte da velocidade real: batidas, subidas e descidas contam; o ruído do contato, não.
      const measured = vLong / C.SPEED_SCALE;
      const diff = measured - this.linearSpeed;
      const tolerance = C.CONTACT_LOSS_TOLERANCE * dt;

      if (Math.abs(diff) > tolerance) this.linearSpeed = measured - Math.sign(diff) * tolerance;
      const cornerLoad = Math.min(1, Math.abs(vLongBefore * this.angularSpeed) / C.MAX_LATERAL_ACCEL);

      this._updateLongitudinal(dt, this.inputZ, cornerLoad);
      vLong = this.linearSpeed * C.SPEED_SCALE;

      const nvx = fx * vLong + lx * vLat;
      const nvz = fz * vLong + lz * vLat;

      rigidBody.setLinearVelocity(this.physics.world, body, [nvx, vy, nvz]);
      // Rolando sem escorregar: ω = (up × v) / r, assim o atrito do piso não briga com o carro.
      rigidBody.setAngularVelocity(this.physics.world, body, [nvz / SPHERE_RADIUS, 0, -nvx / SPHERE_RADIUS]);

      this.lateralSpeed = vLat;
    } else {
      // No ar: só a física (gravidade e o embalo). Mantém linearSpeed coerente com a esfera.
      fx = Math.sin(this.yaw);
      fz = Math.cos(this.yaw);
      this.linearSpeed = (vx * fx + vz * fz) / C.SPEED_SCALE;
      this.lateralSpeed = vx * fz - vz * fx;
    }

    this.spherePos.set(body.position[0], body.position[1], body.position[2]);

    const v = body.motionProperties.linearVelocity;

    this.sphereVel.set(v[0], v[1], v[2]);

    // Acelerações para o visual (suavizadas, independentes de FPS).
    if (dt > 0) {
      const longAccel = ((this.linearSpeed - prevSpeed) * C.SPEED_SCALE) / dt;
      const latAccel = this.angularSpeed * this.linearSpeed * C.SPEED_SCALE;
      const s = smoothing(C.BODY_RESPONSE, dt);

      this.longitudinalAccel = lerp(this.longitudinalAccel, clamp(longAccel, -30, 30), s);
      this.lateralAccel = lerp(this.lateralAccel, latAccel, s);
    }

    if (this.spherePos.y < -10) this.reset();

    this.container.position.set(this.spherePos.x, this.spherePos.y - 0.5, this.spherePos.z);

    _q.setFromAxisAngle(_up, this.yaw);
    this._updateGroundTilt(dt);
    this.container.quaternion.copy(_q).multiply(_qGround);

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
    this._contact.value = lerp(this._contact.value, this.grounded ? 1 : 0, smoothing(12, dt));
    // As marcas de pneu e a fumaça leem a posição das rodas logo depois deste passo.
    this.container.updateMatrixWorld(true);

    this.driftIntensity = this.grounded
      ? Math.max(0, Math.abs(this.lateralSpeed) - C.SKID_SLIP_START) * C.SKID_GAIN
      : 0;
  }

  /** Põe o carro parado na largada. */
  public reset(): void {
    const body = this.physics.sphereBody;

    rigidBody.setPosition(this.physics.world, body, this._spawn, true);
    rigidBody.setLinearVelocity(this.physics.world, body, [0, 0, 0]);
    rigidBody.setAngularVelocity(this.physics.world, body, [0, 0, 0]);
    this.spherePos.set(this._spawn[0], this._spawn[1], this._spawn[2]);
    this.sphereVel.set(0, 0, 0);
    this.linearSpeed = 0;
    this.angularSpeed = 0;
    this.lateralSpeed = 0;
    this.longitudinalAccel = 0;
    this.lateralAccel = 0;
    this._bodyRoll = 0;
    this._bodyPitch = 0;
    this._bodyRollVel = 0;
    this._bodyPitchVel = 0;
    this._steer = 0;
    this.steerAngle = 0;
    this.yaw = this._spawnYaw;
    this._groundPitch = 0;
    this._groundRoll = 0;
    this.driftIntensity = 0;
    // sem isto o salto até a largada contaria como velocidade
    this.modelVelocity.set(0, 0, 0);
    this.container.position.set(this._spawn[0], this._spawn[1] - 0.5, this._spawn[2]);
    this._prevModelPos.copy(this.container.position);
  }

  /**
   * Acelerador, freio e ré com inércia: o motor perde força perto da velocidade máxima,
   * o freio tira velocidade a uma taxa fixa e, solto, o carro desliza até parar pelo arrasto.
   */
  private _updateLongitudinal(dt: number, pedal: number, cornerLoad: number): void {
    const C = this.config;
    const v = this.linearSpeed;
    // Na grama e nos boxes o motor só leva até uma fração da velocidade máxima.
    const slow = this.offTrack || this.inPit;
    const topSpeed = C.MAX_SPEED * (this.offTrack ? C.GRASS_SPEED : this.inPit ? C.PIT_SPEED : 1);
    const throttle = Math.max(0, pedal);
    const brake = Math.max(0, -pedal);
    let accel = 0;
    let driving = false;

    if (v > C.STOP_EPSILON) {
      // Andando para frente: S freia, W acelera.
      if (brake > 0) accel -= C.BRAKE_DECEL * brake;
      else {
        accel += (C.ENGINE_ACCEL / (1 + v / C.ENGINE_FADE_SPEED)) * throttle * Math.max(0, 1 - (1 - C.TOP_END_PULL) * (v / topSpeed) ** 3);
        driving = throttle > 0;
      }
    } else if (v < -C.STOP_EPSILON) {
      // Dando ré: W freia, S acelera para trás.
      if (throttle > 0) accel += C.BRAKE_DECEL * throttle;
      else {
        accel -= C.REVERSE_ACCEL * brake * Math.max(0, 1 - (v / C.MAX_REVERSE) ** 2);
        driving = brake > 0;
      }
    } else {
      // Parado: escolhe o sentido.
      accel += C.ENGINE_ACCEL * throttle - C.REVERSE_ACCEL * brake;
      driving = throttle > 0 || brake > 0;
    }

    // Arrasto (rolagem + ar, e o pneu em curva), sempre contra o movimento, sem inverter o sentido.
    const resistance = (driving ? 0 : C.ROLLING_DRAG + C.AERO_DRAG * v * v) + C.CORNER_DRAG * cornerLoad;
    const drag = resistance * Math.sign(v);
    let next = v + accel * dt;

    if (Math.abs(drag * dt) >= Math.abs(next) && Math.sign(next) === Math.sign(v)) next = 0;
    else next -= drag * dt;

    // Na grama e nos boxes: o que passa da velocidade máxima de lá vai embora depressa.
    if (slow && Math.abs(next) > topSpeed) {
      next = lerp(next, Math.sign(next) * topSpeed, smoothing(C.GRASS_DRAG, dt));
    }

    // Freio não vira ré no mesmo instante: ao chegar a zero, para.
    if ((v > 0 && next < 0 && throttle === 0) || (v < 0 && next > 0 && brake === 0)) next = 0;

    this.linearSpeed = clamp(next, -C.MAX_REVERSE, C.MAX_SPEED);
  }

  /**
   * Na baixada dos lagos o carro inteiro acompanha o chão: inclina para frente e de lado conforme o
   * relevo sob as rodas. No ar fica como estava. Só visual.
   */
  private _updateGroundTilt(dt: number): void {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const p = this.spherePos;
    const d = 0.6;

    if (this.grounded) {
      const pitch = Math.atan2(terrainHeightWorld(p.x + fx * d, p.z + fz * d) - terrainHeightWorld(p.x - fx * d, p.z - fz * d), 2 * d);
      // +X local é a esquerda: (fz, -fx)
      const roll = Math.atan2(terrainHeightWorld(p.x + fz * d, p.z - fx * d) - terrainHeightWorld(p.x - fz * d, p.z + fx * d), 2 * d);
      const s = smoothing(10, dt);

      this._groundPitch = lerp(this._groundPitch, pitch, s);
      this._groundRoll = lerp(this._groundRoll, roll, s);
    }
    // girar em X por um ângulo negativo levanta a frente (+Z); girar em Z por um positivo levanta a esquerda (+X)
    _qPitch.setFromAxisAngle(_xAxis, -this._groundPitch);
    _qRoll.setFromAxisAngle(_zAxis, this._groundRoll);
    _qGround.copy(_qPitch).multiply(_qRoll);
  }

  /** Carroceria: só visual. Inclina para fora nas curvas, agacha ao acelerar e mergulha ao frear. */
  private _updateBody(dt: number): void {
    if (!this.bodyNode) return;

    const C = this.config;

    const speedFrac = clamp(Math.abs(this.linearSpeed) / C.MAX_SPEED, 0, 1);
    const steerRoll = this.grounded ? -this._steer * C.BODY_ROLL_STEER * speedFrac * Math.sign(this.linearSpeed) : 0;
    const targetPitch = clamp(-this.longitudinalAccel * C.BODY_PITCH, -C.MAX_BODY_PITCH, C.MAX_BODY_PITCH);
    const targetRoll = clamp(this.lateralAccel * C.BODY_ROLL + steerRoll, -C.MAX_BODY_ROLL, C.MAX_BODY_ROLL);

    // Mola com amortecimento: a carroceria chega com um pequeno balanço, como se tivesse peso.
    // Passos fixos curtos para o balanço ser igual em qualquer FPS.
    const k = C.SUSPENSION_FREQUENCY * C.SUSPENSION_FREQUENCY;
    const c = 2 * C.SUSPENSION_DAMPING * C.SUSPENSION_FREQUENCY;
    const substeps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / substeps;

    for (let i = 0; i < substeps; i++) {
      this._bodyRollVel += (k * (targetRoll - this._bodyRoll) - c * this._bodyRollVel) * h;
      this._bodyRoll += this._bodyRollVel * h;
      this._bodyPitchVel += (k * (targetPitch - this._bodyPitch) - c * this._bodyPitchVel) * h;
      this._bodyPitch += this._bodyPitchVel * h;
    }

    _qPitch.setFromAxisAngle(_xAxis, this._bodyPitch);
    _qRoll.setFromAxisAngle(_zAxis, this._bodyRoll);
    _qBodyTmp.copy(this._bodyInitQuat).multiply(_qPitch).multiply(_qRoll);
    this.bodyNode.quaternion.copy(_qBodyTmp);

    this.bodyNode.position.y = lerp(this.bodyNode.position.y, this._bodyHeight, smoothing(5, dt));

    for (const { node, top, length } of this._springs) {
      const y = _springTop.copy(top).applyQuaternion(_qBodyTmp).y + this.bodyNode.position.y;

      node.scale.y = Math.max(0.2, (y - node.position.y) / length);
    }
  }

  /** Rodas: giram conforme a velocidade e as da frente mostram o ângulo da direção. */
  private _updateWheels(dt: number): void {
    const C = this.config;
    const spin = ((this.linearSpeed * C.SPEED_SCALE) / C.WHEEL_RADIUS) * dt;

    for (let i = 0; i < this._wheelSpinAngle.length; i++) {
      this._wheelSpinAngle[i] = (this._wheelSpinAngle[i] + spin) % (Math.PI * 2);
    }

    const flatten = C.VISUAL_STEER_GAIN / C.MAX_VISUAL_STEER - 1 / C.MAX_STEER_LOW;
    const steer = (this.steerAngle * C.VISUAL_STEER_GAIN) / (1 + flatten * Math.abs(this.steerAngle));

    if (this.wheelFL) this._applyWheelTransform(this.wheelFL, this._wheelSpinAngle[0], steer);
    if (this.wheelFR) this._applyWheelTransform(this.wheelFR, this._wheelSpinAngle[1], steer);
    if (this.wheelBL) this._applyWheelTransform(this.wheelBL, this._wheelSpinAngle[2], 0);
    if (this.wheelBR) this._applyWheelTransform(this.wheelBR, this._wheelSpinAngle[3], 0);
  }

  private _applyWheelTransform(wheel: Object3D, spin: number, steer: number): void {
    _qSteer.setFromAxisAngle(_up, steer);
    _qSpin.setFromAxisAngle(_xAxis, spin);
    _qSteer.multiply(_qSpin);
    wheel.quaternion.copy(_qSteer);
  }
}

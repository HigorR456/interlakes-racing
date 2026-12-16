import type { Vector3 } from '@pixi/3d';
import type { Listener, RigidBody, World } from 'crashcat';
import {
  addBroadphaseLayer,
  addObjectLayer,
  box,
  createWorld,
  createWorldSettings,
  enableCollision,
  MotionQuality,
  MotionType,
  registerAll,
  rigidBody,
  sphere,
  triangleMesh,
  updateWorld,
} from 'crashcat';

let _registered = false;

export interface WallSpec {
  halfExtents: [number, number, number];
  position: [number, number, number];
  quaternion: [number, number, number, number];
}

export class PhysicsWorld {
  public readonly world: World;
  public readonly sphereBody: RigidBody;
  public readonly OL_STATIC: number;
  public listener: Listener | undefined = undefined;
  /** Corpos que são piso (o chão e a malha do elevado): o carro rola sobre eles o tempo todo. */
  public readonly floors = new Set<RigidBody>();

  constructor(spawn: Vector3) {
    if (!_registered) {
      registerAll();
      _registered = true;
    }

    const settings = createWorldSettings();

    settings.gravity = [0, -9.81, 0];

    const BPL_MOVING = addBroadphaseLayer(settings);
    const BPL_STATIC = addBroadphaseLayer(settings);
    const OL_MOVING = addObjectLayer(settings, BPL_MOVING);
    const OL_STATIC = addObjectLayer(settings, BPL_STATIC);

    enableCollision(settings, OL_MOVING, OL_STATIC);
    enableCollision(settings, OL_MOVING, OL_MOVING);

    this.world = createWorld(settings);
    this.OL_STATIC = OL_STATIC;

    this.sphereBody = rigidBody.create(this.world, {
      shape: sphere.create({ radius: 0.5 }),
      motionType: MotionType.DYNAMIC,
      objectLayer: OL_MOVING,
      position: [spawn.x, spawn.y, spawn.z],
      mass: 1000.0,
      friction: 5.0,
      restitution: 0.1,
      // Sem amortecimento: o arrasto, o freio e a aderência ficam no modelo do carro (Vehicle.ts).
      linearDamping: 0.0,
      angularDamping: 0.0,
      gravityFactor: 1.5,
      motionQuality: MotionQuality.LINEAR_CAST,
      // evita trancos nas arestas entre triângulos e caixas vizinhas
      enhancedInternalEdgeRemoval: true,
    });
  }

  public addStaticGround(position: [number, number, number], halfExtents: [number, number, number]): void {
    const body = rigidBody.create(this.world, {
      shape: box.create({ halfExtents }),
      motionType: MotionType.STATIC,
      objectLayer: this.OL_STATIC,
      position,
      friction: 5.0,
      restitution: 0.0,
    });

    this.floors.add(body);
  }

  /**
   * Piso em malha de triângulos (trecho elevado com as rampas), em coordenadas do mundo.
   * Uma malha só, sem emendas: as arestas internas são lisas e a esfera do carro não tropeça nelas.
   * Tem o mesmo atrito do chão, senão a esfera gira sem sair do lugar.
   */
  public addStaticMesh(positions: number[], indices: number[]): void {
    const body = rigidBody.create(this.world, {
      shape: triangleMesh.create({ positions, indices }),
      motionType: MotionType.STATIC,
      objectLayer: this.OL_STATIC,
      position: [0, 0, 0],
      friction: 5.0,
      restitution: 0.0,
    });

    this.floors.add(body);
  }

  public addStaticBox(spec: WallSpec): void {
    rigidBody.create(this.world, {
      shape: box.create({ halfExtents: spec.halfExtents }),
      motionType: MotionType.STATIC,
      objectLayer: this.OL_STATIC,
      position: spec.position,
      quaternion: spec.quaternion,
      friction: 0.0,
      restitution: 0.1,
    });
  }

  public step(dt: number): void {
    updateWorld(this.world, this.listener, dt);
  }
}

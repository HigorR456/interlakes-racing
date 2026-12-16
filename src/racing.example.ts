declare const __TEST__: boolean;
/**
 * Racing: começou como o exemplo Racing do PixiJS 3D (Kenney's Starter Kit Racing, a partir do
 * port three.js de mrdoob) e agora roda em Three.js.
 *
 * O carro anda sobre uma esfera da física (crashcat) numa pista montada com peças glTF, sob um sol
 * com sombra fixa e tone mapping ACES, com fumaça, marcas de pneu e um cronômetro em HTML por cima.
 *
 * Controles: WASD ou setas, controle (gamepad) ou toque.
 */

import { rigidBody } from 'crashcat';
import type { Object3D, Texture } from 'three';
import {
  ACESFilmicToneMapping,
  Box3,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';

import { GameAudio } from './Audio';
import { ChaseCamera } from './Camera';
import { Controls } from './Controls';
import { DriftMarks } from './DriftMarks';
import { CarPreview } from './CarPreview';
import { createGtCar } from './GtCar';
import { LapTimer } from './LapTimer';
import { loadModel, loadTexture, modelNames } from './manifest';
import { PauseMenu } from './Menu';
import { SmokeTrails } from './Particles';
import { PhysicsWorld } from './Physics';
import { TouchJoystick } from './TouchJoystick';
import { buildTrack } from './Track';
import { MAX_SPEED, Vehicle } from './Vehicle';

const BACKGROUND = 0xadb2ba;
// Intensidades ajustadas para o visual ficar igual ao da versão PixiJS 3D
// (lá eram céu 1 e sol 2, numa escala sem a divisão por π que o Three.js faz).
const SKY_INTENSITY = 3.2;
const SUN_INTENSITY = 2.6;

// stencil pede um buffer de profundidade de 24 bits (sem ele alguns navegadores dão 16, e a pista
// distante briga com o chão)
const renderer = new WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });

renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(BACKGROUND);
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
document.body.appendChild(renderer.domElement);

const [smokeTexture, ...sourceList] = await Promise.all([loadTexture('smoke'), ...modelNames.map((key) => loadModel(key))]);

const sources: Record<string, Object3D> = Object.create(null);

modelNames.forEach((key, i) => {
  const source = sourceList[i];

  // todas as peças fazem e recebem sombra (as cópias herdam isso)
  source.traverse((o) => {
    if ((o as Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  sources[key] = source;
});

// Carros que dá para escolher no menu (Esc). Todos usam a mesma física; só o desenho muda.
const CARS = [
  { id: 'gt3', name: 'GT3 Interlakes', detail: 'Branco, magenta e ciano', model: createGtCar() },
  { id: 'truck-yellow', name: 'Caminhonete amarela', detail: 'O carro original', model: sources['vehicle-truck-yellow'] },
];
const CAR_STORAGE_KEY = 'interlakes-racing.car';

/** O carro escolhido da última vez (o GT3 é o padrão). */
function savedCar(): string {
  try {
    const id = localStorage.getItem(CAR_STORAGE_KEY);

    if (id && CARS.some((c) => c.id === id)) return id;
  } catch {
    // sem localStorage (página isolada): fica o padrão
  }

  return CARS[0].id;
}

const scene = new Scene();

scene.background = new Color(BACKGROUND);
// Pista distante some num fundo da mesma cor.
scene.fog = new Fog(BACKGROUND, 30, 55);

// Luz do céu e do chão: céu nublado frio sobre chão com tom de grama.
scene.add(new HemisphereLight(0xc8d8e8, 0x7a8a5a, SKY_INTENSITY));

const camera = new PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 200);

// -- Track --

const track = buildTrack(scene, sources);

const trackW = track.bounds.maxX - track.bounds.minX;
const trackD = track.bounds.maxZ - track.bounds.minZ;
const trackCX = (track.bounds.minX + track.bounds.maxX) / 2;
const trackCZ = (track.bounds.minZ + track.bounds.maxZ) / 2;

// -- Lights --
//
// Um sol direcional. A luz do céu (HemisphereLight) já foi posta na cena acima.

const sun = new DirectionalLight(0xfff4e0, SUN_INTENSITY);

// SOMBRA SIMPLES: um único mapa fixo sobre a pista inteira. Não segue a câmera, então não há
// grade de sombras se movendo nem divisão entre cascatas, e nada pisca.
const SUN_DIR = new Vector3(11.4, 15, -5.3).normalize();
const shadowBounds = new Box3().setFromCenterAndSize(
  new Vector3(trackCX, 4, trackCZ),
  new Vector3(trackW + 10, 30, trackD + 10),
);

sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.05;
fitShadowToBox(sun, SUN_DIR, shadowBounds);
scene.add(sun, sun.target);

/** Coloca o sol na direção dada e ajusta a câmera ortográfica da sombra para cobrir a caixa toda. */
function fitShadowToBox(light: DirectionalLight, dir: Vector3, box: Box3): void {
  const center = box.getCenter(new Vector3());
  const radius = box.getSize(new Vector3()).length() / 2;

  light.position.copy(center).addScaledVector(dir, radius + 10);
  light.target.position.copy(center);
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  light.shadow.camera.position.copy(light.position);
  light.shadow.camera.lookAt(center);
  light.shadow.camera.updateMatrixWorld();

  // os 8 cantos da caixa, no espaço da luz
  const inv = light.shadow.camera.matrixWorldInverse;
  const local = new Box3();
  const p = new Vector3();

  for (let i = 0; i < 8; i++) {
    p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
    local.expandByPoint(p.applyMatrix4(inv));
  }

  const cam = light.shadow.camera;

  cam.left = local.min.x;
  cam.right = local.max.x;
  cam.bottom = local.min.y;
  cam.top = local.max.y;
  cam.near = Math.max(0.1, -local.max.z);
  cam.far = -local.min.z;
  cam.updateProjectionMatrix();
}

// -- Ground plane (catches shadows) --

const ground = new Mesh(
  new PlaneGeometry(trackW + 200, trackD + 200),
  // mesma grama das peças de decoração: aparece entre a pista (que agora tem curvas e diagonais) e a grade
  // Fica a poucos milímetros do asfalto: o deslocamento de profundidade o empurra para trás,
  // senão de longe ele aparece por cima da pista.
  new MeshStandardMaterial({ color: 0x328260, metalness: 0, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 16 }),
);

ground.receiveShadow = true;
ground.rotation.set(-Math.PI / 2, 0, 0);
ground.position.set(trackCX, -0.13, trackCZ);
scene.add(ground);

// -- Track (já montada acima, junto das luzes) --

const followCamera = new ChaseCamera(camera, track.walls);

// -- Physics --

const physics = new PhysicsWorld(new Vector3(track.spawn[0], track.spawn[1], track.spawn[2]));

physics.addStaticGround([trackCX, -0.125, trackCZ], [trackW / 2 + 20, 0.01, trackD / 2 + 20]);

for (const wall of track.walls) {
  physics.addStaticBox(wall);
}

for (const deck of track.decks) {
  physics.addStaticMesh(deck.positions, deck.indices);
}

// -- Audio --

const audio = new GameAudio();

void audio.load();

const unlockAudio = (): void => {
  audio.unlock();
  window.removeEventListener('keydown', unlockAudio);
  window.removeEventListener('pointerdown', unlockAudio);
};

window.addEventListener('keydown', unlockAudio);
window.addEventListener('pointerdown', unlockAudio);

// -- Vehicle --

let carId = savedCar();
const vehicle = new Vehicle(CARS.find((c) => c.id === carId)!.model, physics, track.spawn, track.spawnYaw);

scene.add(vehicle.container);

// O som de batida toca a cada contato novo. No piso, isso só pode valer quando o carro volta a
// tocá-lo depois de estar no ar: o chão é uma caixa só, mas a malha do elevado tem um triângulo
// novo a cada palmo, e cada um conta como contato novo (era o barulho repetido no elevado).
let onFloor = false; // tocava o piso no passo anterior da física
let onFloorNow = false;

physics.listener = {
  onContactAdded(bodyA, bodyB) {
    if (bodyA !== physics.sphereBody && bodyB !== physics.sphereBody) return;

    const other = bodyA === physics.sphereBody ? bodyB : bodyA;

    if (physics.floors.has(other)) {
      const landed = !onFloor && !onFloorNow;

      onFloorNow = true;
      if (!landed) return;
    }

    const fx = Math.sin(vehicle.yaw);
    const fz = Math.cos(vehicle.yaw);
    const mv = vehicle.modelVelocity;
    const impactVelocity = Math.abs(mv.x * fx + mv.z * fz);

    audio.playImpact(impactVelocity);
  },
  onContactPersisted(bodyA, bodyB) {
    if (bodyA !== physics.sphereBody && bodyB !== physics.sphereBody) return;
    if (physics.floors.has(bodyA === physics.sphereBody ? bodyB : bodyA)) onFloorNow = true;
  },
};

// -- Grama: fora do asfalto o carro anda mais devagar --

const roadPath = track.path;
// o centro do carro pode passar um pouco da beira antes de as rodas saírem do asfalto
const roadLimit2 = (track.roadHalfWidth + 0.15) ** 2;

/** Verdadeiro quando o ponto (mundo) está mais longe do eixo da pista do que a beira do asfalto. */
function isOnGrass(x: number, z: number): boolean {
  let best = Infinity;

  for (let i = 0, j = roadPath.length - 1; i < roadPath.length; j = i++) {
    const a = roadPath[j];
    const b = roadPath[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    const ex = x - (a.x + dx * t);
    const ez = z - (a.z + dz * t);

    best = Math.min(best, ex * ex + ez * ez);
  }

  return best > roadLimit2;
}

// -- HUD (HTML por cima do jogo) --

const lapTimer = new LapTimer(track);

document.body.appendChild(lapTimer.container);

const joystick = new TouchJoystick(renderer.domElement);

const controls = new Controls(joystick);

// -- Menu de pausa (Esc): com ele aberto o jogo para --

let paused = false;

const menu = new PauseMenu(
  CARS,
  carId,
  (open) => {
    paused = open;
    controls.releaseAll();
    audio.setPaused(open);
    preview.setRunning(open);
  },
  (id) => {
    carId = id;
    const model = CARS.find((c) => c.id === id)!.model;

    vehicle.setModel(model);
    preview.show(model);
    try {
      localStorage.setItem(CAR_STORAGE_KEY, id);
    } catch {
      // sem localStorage: vale só até recarregar
    }
  },
);

// Prévia 3D do carro escolhido, girando dentro do menu.
const preview = new CarPreview(menu.previewCanvas);

preview.show(CARS.find((c) => c.id === carId)!.model);

// -- FX --

const driftMarks = new DriftMarks(scene);
const particles = new SmokeTrails(scene, smokeTexture as Texture);

document.getElementById('loading')?.remove();
const hint = document.getElementById('hint');
if (hint) hint.hidden = false;

// -- Tamanho da tela --

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});

// -- Tick --

/** Um quadro do jogo: física, carro, câmera, efeitos, som, cronômetro e desenho. */
function frame(dt: number): void {
  if (paused) {
    renderer.render(scene, camera);

    return;
  }

  const input = controls.update();

  onFloorNow = false;
  physics.step(dt);
  onFloor = onFloorNow;
  vehicle.offTrack = isOnGrass(vehicle.spherePos.x, vehicle.spherePos.z);
  vehicle.grounded = onFloor;
  vehicle.update(dt, input);

  followCamera.update(dt, vehicle.container.position, vehicle.yaw, vehicle.modelVelocity);

  driftMarks.update(dt, vehicle);
  particles.update(dt, vehicle);
  audio.update(dt, vehicle.linearSpeed / MAX_SPEED, input.z, vehicle.driftIntensity);

  const hasInput = input.touchActive || Math.abs(input.x) > 0.05 || Math.abs(input.z) > 0.05;

  if (hasInput) hint?.classList.add('off');

  lapTimer.update(dt, vehicle.container.position, hasInput);

  renderer.render(scene, camera);
}

let lastTime = performance.now();

renderer.setAnimationLoop((now) => {
  const dt = Math.min((now - lastTime) / 1000, 1 / 30);

  lastTime = now;
  frame(dt);
});

// Testes automáticos (só no test.html): `__g.frame(dt)` avança o jogo um quadro, sem depender do relógio.
if (typeof __TEST__ !== 'undefined') (window as any).__g = { renderer, scene, driftMarks, particles, vehicle, controls, track, sun, camera, followCamera, physics, rigidBody, lapTimer, audio, isOnGrass, frame, menu, CARS };

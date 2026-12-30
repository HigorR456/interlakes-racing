declare const __TEST__: boolean;
/**
 * Racing: começou como o exemplo Racing do PixiJS 3D (Kenney's Starter Kit Racing, a partir do
 * port three.js de mrdoob) e agora roda em Three.js.
 *
 * O carro anda sobre uma esfera da física (crashcat) numa pista montada com peças glTF, sob um sol
 * com sombra fixa e tone mapping ACES, com fumaça, marcas de pneu e um cronômetro em HTML por cima.
 *
 * Antes da corrida, um menu escolhe o carro e o céu (CarMenu.ts); Esc ou o botão no canto o abre de novo.
 *
 * Controles: WASD ou setas, controle (gamepad) ou toque.
 */

import { rigidBody } from 'crashcat';
import type { CubeTexture, Object3D, Texture } from 'three';
import {
  ACESFilmicToneMapping,
  Box3,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  LightProbe,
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
import { BarrierContact } from './Barriers';
import { carShade, finishCar, reflectOnCars } from './CarFinish';
import { CarMenu } from './CarMenu';
import { ChaseCamera } from './Camera';
import { CARS } from './Cars';
import { CarShadow } from './CarShadow';
import { Controls } from './Controls';
import { DriftMarks } from './DriftMarks';
import { fitCamera, GroundLight } from './GroundLight';
import { Grass } from './Grass';
import { LapTimer } from './LapTimer';
import { GRASS_COLOR, paintLawn } from './Lawn';
import { loadModel, loadTexture, modelNames } from './manifest';
import { paintCar } from './Paint';
import { SmokeTrails } from './Particles';
import { PhysicsWorld } from './Physics';
import { layRubber } from './Rubber';
import type { SkySpec } from './Skies';
import { applySky, loadSky, raiseSun, SKIES } from './Skies';
import { Speedometer } from './Speedometer';
import { dressModels, paintSurfaces, reflectSky } from './Surfaces';
import { TouchButtons } from './TouchButtons';
import { aroundTerrain, floorMesh, terrainGrid } from './Terrain';
import { buildTrack } from './Track';
import { Vehicle } from './Vehicle';
import { Water } from './Water';

// Intensidades ajustadas para o visual ficar igual ao da versão PixiJS 3D
// (lá eram céu 1 e sol 2, numa escala sem a divisão por π que o Three.js faz).
const SKY_INTENSITY = 3.2;
const SUN_INTENSITY = 2.6;

// stencil pede um buffer de profundidade de 24 bits (sem ele alguns navegadores dão 16, e a pista
// distante briga com o chão)
const renderer = new WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });

renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
document.body.appendChild(renderer.domElement);

const [smokeTexture, logoTexture, skyTexture, ...sourceList] = await Promise.all([loadTexture('smoke'), loadTexture('wall-logo', 'webp'), loadSky(SKIES[0]), ...modelNames.map((key) => loadModel(key))]);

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

// do que é feito cada material (concreto, metal, vidro...), antes de a pista juntar as malhas
dressModels(sources);

const scene = new Scene();

// Luz do céu e do chão, tirada da imagem do céu escolhido (applySky, em Skies.ts).
const ambient = new LightProbe(undefined, SKY_INTENSITY);

scene.add(ambient);

const camera = new PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 200);

// -- Track --

const track = buildTrack(scene, sources, logoTexture);

const trackW = track.bounds.maxX - track.bounds.minX;
const trackD = track.bounds.maxZ - track.bounds.minZ;
const trackCX = (track.bounds.minX + track.bounds.maxX) / 2;
const trackCZ = (track.bounds.minZ + track.bounds.maxZ) / 2;

// -- Lights --
//
// Um sol direcional. A luz do céu (LightProbe) já foi posta na cena acima.

const sun = new DirectionalLight(0xffffff, SUN_INTENSITY);

// SOMBRA SIMPLES: um único mapa fixo sobre a pista inteira. Não segue a câmera, então não há
// grade de sombras se movendo nem divisão entre cascatas, e nada pisca. O carro tem o dele (CarShadow.ts).
// Direção do sol: o lado é sempre este, a altura é a de cada céu (sunHeight, em Skies.ts).
const sunDir = new Vector3(11.4, 15, -5.3);

// Céu e neblina (ver Skies.ts), com o sol da imagem do mesmo lado que a luz.
raiseSun(sunDir, SKIES[0]);
applySky(scene, SKIES[0], skyTexture, sunDir, sun, ambient);
sun.intensity = SUN_INTENSITY * SKIES[0].sunPower;
reflectSky(skyTexture, scene.backgroundRotation);
reflectOnCars(renderer, skyTexture, scene.backgroundRotation);

let wantedSky = SKIES[0];

/** Troca o céu assim que as imagens dele carregarem (vale o último pedido) e libera o anterior. */
async function changeSky(sky: SkySpec): Promise<void> {
  wantedSky = sky;

  const texture = await loadSky(sky);

  if (wantedSky !== sky) {
    texture.dispose();
    return;
  }

  const previous = scene.background as CubeTexture;

  raiseSun(sunDir, sky);
  applySky(scene, sky, texture, sunDir, sun, ambient);
  sun.intensity = SUN_INTENSITY * sky.sunPower;
  fitShadowToBox(sun, sunDir, shadowBounds, sky.sunSpread);
  carShadow.aim(sky.sunSpread);
  groundLight.aim(sunDir, sky.sunSpread);
  carShade.value = sky.carShade;
  reflectSky(texture, scene.backgroundRotation);
  reflectOnCars(renderer, texture, scene.backgroundRotation);
  previous.dispose();
}

const shadowBounds = new Box3().setFromCenterAndSize(
  new Vector3(trackCX, 3, trackCZ),
  new Vector3(trackW + 10, 14, trackD + 10),
);

sun.castShadow = true;
// desenhado uma vez só (CarShadow.ts), o tamanho pesa na memória e não no quadro: no celular fica menor
const SHADOW_SIZE = window.matchMedia('(pointer: coarse)').matches ? 2048 : 4096;

sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
// folga pequena, para a sombra das barreiras e dos postes nascer no pé deles
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.025;
fitShadowToBox(sun, sunDir, shadowBounds, SKIES[0].sunSpread);
scene.add(sun, sun.target);

/** Coloca o sol na direção dada e ajusta a câmera ortográfica da sombra para cobrir a caixa toda. */
function fitShadowToBox(light: DirectionalLight, dir: Vector3, box: Box3, spread: number): void {
  const cam = light.shadow.camera;

  // de lado para o eixo da pista, e não na diagonal: a caixa enche melhor o mapa
  fitCamera(cam, dir, box, new Vector3(0, 0, 1));
  light.position.copy(cam.position);
  box.getCenter(light.target.position);
  // com nuvem na frente do sol, borda mais larga; com ele baixo a sombra já é esticada, e a folga não daria conta
  light.shadow.radius = 1 + (spread * dir.y * SHADOW_SIZE) / 8192;
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
}

// -- Ground plane (catches shadows) --

// mesma grama das peças de decoração: aparece entre a pista (que agora tem curvas e diagonais) e a grade
// Fica a poucos milímetros do asfalto: o deslocamento de profundidade o empurra para trás,
// senão de longe ele aparece por cima da pista.
const groundMaterial = new MeshStandardMaterial({
  color: GRASS_COLOR,
  metalness: 0,
  roughness: 0.9,
  polygonOffset: true,
  polygonOffsetFactor: 4,
  polygonOffsetUnits: 16,
});
// 2,5 cm abaixo do asfalto (-0,115): com o relevo, 1,5 cm não bastava e o chão aparecia na beira da pista
const GROUND_Y = -0.14;
const groundOuter = {
  minX: trackCX - trackW / 2 - 100,
  maxX: trackCX + trackW / 2 + 100,
  minZ: trackCZ - trackD / 2 - 100,
  maxZ: trackCZ + trackD / 2 + 100,
};

// a baixada dos lagos é uma grade com relevo; o resto do chão, quatro retângulos planos em volta dela
{
  const grid = terrainGrid(GROUND_Y);
  const geo = new BufferGeometry();

  geo.setAttribute('position', new BufferAttribute(new Float32Array(grid.positions), 3));
  geo.setIndex(grid.indices);
  geo.computeVertexNormals();
  const relief = new Mesh(geo, groundMaterial);

  relief.receiveShadow = true;
  scene.add(relief);

  for (const r of aroundTerrain(groundOuter)) {
    const plane = new Mesh(new PlaneGeometry(r.maxX - r.minX, r.maxZ - r.minZ), groundMaterial);

    plane.receiveShadow = true;
    plane.rotation.set(-Math.PI / 2, 0, 0);
    plane.position.set((r.minX + r.maxX) / 2, GROUND_Y, (r.minZ + r.maxZ) / 2);
    scene.add(plane);
  }
}

// -- Água dos lagos --

const water = new Water(GROUND_Y);

scene.add(water.mesh);

// -- Grama --

// o gramado pintado no chão, que se vê de longe; as folhas de verdade ficam só perto da câmera
paintLawn(scene);

// -- Superfícies --

// o traçado e as freadas, nos vértices do asfalto, das linhas e das zebras; depois, o acabamento de tudo
layRubber(scene, track.path, track.roadHalfWidth, (mesh) => ['track', 'kerb'].includes((mesh.material as MeshStandardMaterial).userData.surface));
paintSurfaces(scene);

// sombras macias e oclusão do céu no chão. A baixada, o chão liso e o que é pista ou gramado contam como chão
const groundLight = new GroundLight(renderer, scene, shadowBounds, SHADOW_SIZE, (o) => {
  if (o.name.startsWith('track-finish')) return 'mixed';

  return (o as Mesh).material === groundMaterial || /^(track|decoration-(empty|forest|plateau|.*-terrain))/.test(o.name) ? 'ground' : null;
});

groundLight.aim(sunDir, SKIES[0].sunSpread);

// antes do carro entrar na cena: a grama olha a pista de cima para saber onde nascer (as copas das árvores não contam)
const grass = new Grass(renderer, scene, track.bounds, water.mesh.position.y, (o) => o === water.mesh || o.name.startsWith('CommonTree'));

// -- Track (já montada acima, junto das luzes) --

const followCamera = new ChaseCamera(camera, track.walls);

// -- Physics --

const physics = new PhysicsWorld(new Vector3(track.spawn[0], track.spawn[1], track.spawn[2]));

// piso: uma malha só, a grade com relevo da baixada e o chão plano em volta (topo em -0,115, como o asfalto)
{
  const floor = floorMesh(
    { minX: trackCX - trackW / 2 - 20, maxX: trackCX + trackW / 2 + 20, minZ: trackCZ - trackD / 2 - 20, maxZ: trackCZ + trackD / 2 + 20 },
    -0.115,
  );

  // embaixo da pista elevada, das rampas e da grama elevada o chão desce um pouco (ver coveredFloor)
  for (let i = 0; i < floor.positions.length; i += 3) {
    if (track.coveredFloor(floor.positions[i], floor.positions[i + 2])) floor.positions[i + 1] -= 0.25;
  }

  physics.addStaticMesh(floor.positions, floor.indices);
}

for (const wall of track.solids) {
  physics.addStaticBox(wall);
}

for (const deck of track.decks) {
  physics.addStaticMesh(deck.positions, deck.indices);
}

// as barreiras não estão no mundo da física: o carro bate no desenho delas (Barriers.ts)
const barrierContact = new BarrierContact(track.barriers);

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

// um modelo por carro da lista, com o acabamento da lataria; os que têm cor própria são cópias pintadas
const carModels = CARS.map((car) => finishCar(car.paint || car.accent || car.detail ? paintCar(sources[car.model], car) : sources[car.model]));
const vehicle = new Vehicle(carModels[0], CARS[0], physics, track.spawn, track.spawnYaw);

scene.add(vehicle.container);

const carShadow = new CarShadow(scene, sun, sunDir, vehicle.container, SKIES[0].sunSpread);

carShade.value = SKIES[0].carShade;

// O som de batida toca a cada contato novo com um muro. No piso, só quando o carro volta a tocá-lo
// depois de um pulo de verdade: a malha do piso tem um triângulo novo a cada palmo (cada um conta
// como contato novo), e no relevo a esfera desgruda por um ou dois passos sem pular. O volume da
// aterrissagem vem da velocidade de queda, não da velocidade para frente.
const LANDING_AIR = 0.2; // segundos no ar antes que a volta ao piso conte como pouso
const LANDING_FALL = 2.5; // velocidade de queda mínima (m/s) para tocar o som
let onFloor = false; // tocava o piso no passo anterior da física
let onFloorNow = false;
let airTime = Infinity; // segundos desde o último contato com o piso (o carro nasce no ar)
let fallSpeed = 0; // maior velocidade de queda desde o último contato

/** Som de batida num muro, pela velocidade do carro. */
function playCrash(): void {
  const fx = Math.sin(vehicle.yaw);
  const fz = Math.cos(vehicle.yaw);
  const mv = vehicle.modelVelocity;

  audio.playImpact(Math.abs(mv.x * fx + mv.z * fz));
}

/** Raspando numa barreira o carro desencosta por instantes: só depois disto (s) um toque é outra batida. */
const CRASH_GAP = 0.3;
let sinceBarrier = Infinity;

/** Colisão com as barreiras e os guardrails, depois do passo da física. */
function hitBarriers(dt: number): void {
  const body = physics.sphereBody;
  const [vx, vy, vz] = body.motionProperties.linearVelocity;
  const state = { x: body.position[0], z: body.position[2], vx, vz };

  sinceBarrier += dt;
  if (!barrierContact.resolve(vehicle.outline, vehicle.yaw, state)) return;
  rigidBody.setPosition(physics.world, body, [state.x, body.position[1], state.z], true);
  rigidBody.setLinearVelocity(physics.world, body, [state.vx, vy, state.vz]);
  if (sinceBarrier > CRASH_GAP) playCrash();
  sinceBarrier = 0;
}

physics.listener = {
  onContactAdded(bodyA, bodyB) {
    if (bodyA !== physics.sphereBody && bodyB !== physics.sphereBody) return;

    const other = bodyA === physics.sphereBody ? bodyB : bodyA;

    if (physics.floors.has(other)) {
      const landed = !onFloor && !onFloorNow && airTime >= LANDING_AIR && fallSpeed >= LANDING_FALL;

      onFloorNow = true;
      if (landed) audio.playImpact(fallSpeed);
      return;
    }

    playCrash();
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
/** Piso embaixo do ponto (mundo). Onde a pista dos boxes sai e volta, vale o asfalto da principal. */
function surfaceAt(x: number, z: number): 'track' | 'pit' | 'grass' {
  let best = Infinity;
  let limit2 = roadLimit2;

  for (let i = 0, j = roadPath.length - 1; i < roadPath.length; j = i++) {
    const a = roadPath[j];
    const b = roadPath[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    const ex = x - (a.x + dx * t);
    const ez = z - (a.z + dz * t);
    const d2 = ex * ex + ez * ez;

    if (d2 < best) {
      best = d2;
      // zebra do lado em que o carro está (esquerda de quem dirige: (dz, -dx)) conta como asfalto
      const kerb = ex * dz - ez * dx > 0 ? Math.max(a.kerbL, b.kerbL) : Math.max(a.kerbR, b.kerbR);

      limit2 = (track.roadHalfWidth + kerb + 0.15) ** 2;
    }
  }

  if (best <= limit2) return 'track';

  return track.pit.onPavement(x, z, 0.15) ? 'pit' : 'grass';
}

// -- HUD (HTML por cima do jogo) --

const lapTimer = new LapTimer(track);

document.body.appendChild(lapTimer.container);

const speedometer = new Speedometer();

document.body.appendChild(speedometer.container);

const controls = new Controls(new TouchButtons(renderer.domElement));

// -- FX --

const driftMarks = new DriftMarks(scene);
const particles = new SmokeTrails(scene, smokeTexture as Texture);

// -- Menu de carros e céus --

const menu = new CarMenu(CARS, carModels, SKIES);

menu.onToggle = (open) => audio.setPaused(open);
menu.onSky = (sky) => void changeSky(sky);
menu.onStart = (car) => {
  vehicle.setCar(carModels[CARS.indexOf(car)], car);
  vehicle.reset();
  onFloor = false;
  airTime = Infinity;
  fallSpeed = 0;
  followCamera.reset();
  lapTimer.reset();
};

// Desenha a pista uma vez antes do menu, para o START não engasgar preparando as peças na placa de vídeo.
followCamera.update(1 / 60, vehicle.container.position, vehicle.yaw, vehicle.modelVelocity);
grass.update(0, camera);
carShadow.update();
carShadow.render(renderer, camera);

// se a placa de vídeo reiniciar, os mapas desenhados uma vez só se perdem
renderer.domElement.addEventListener('webglcontextrestored', () => {
  reflectOnCars(renderer, scene.background as CubeTexture, scene.backgroundRotation);
  carShadow.aim(wantedSky.sunSpread);
  groundLight.restart();
});

menu.toggle();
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
  const input = controls.update();

  onFloorNow = false;
  physics.step(dt);
  hitBarriers(dt);
  onFloor = onFloorNow;
  if (onFloor) {
    airTime = 0;
    fallSpeed = 0;
  } else {
    airTime += dt;
    fallSpeed = Math.max(fallSpeed, -physics.sphereBody.motionProperties.linearVelocity[1]);
  }
  const surface = surfaceAt(vehicle.spherePos.x, vehicle.spherePos.z);

  vehicle.offTrack = surface === 'grass';
  vehicle.inPit = surface === 'pit';
  // desgrudar por um instante no relevo não conta como estar no ar (não corta a direção)
  vehicle.grounded = onFloor || airTime < 0.1;
  vehicle.update(dt, input);

  followCamera.update(dt, vehicle.container.position, vehicle.yaw, vehicle.modelVelocity);

  carShadow.update();
  driftMarks.update(dt, vehicle);
  particles.update(dt, vehicle);
  water.update(dt);
  grass.update(dt, camera);
  audio.update(dt, vehicle.linearSpeed / vehicle.config.MAX_SPEED, input.z, vehicle.driftIntensity);

  const hasInput = input.touchActive || Math.abs(input.x) > 0.05 || Math.abs(input.z) > 0.05;

  if (hasInput) hint?.classList.add('off');

  lapTimer.update(dt, vehicle.container.position, hasInput);
  speedometer.update(vehicle);

  carShadow.render(renderer, camera);
}

// direções da sombra macia feitas por quadro: poucas, para o jogo não engasgar enquanto ela não fica pronta
const BAKE_STEP = 2;
let lastTime = performance.now();

renderer.setAnimationLoop((now) => {
  // o primeiro quadro pode vir com horário anterior ao do início (dt negativo dava NaN no carro)
  const dt = Math.min((now - lastTime) / 1000, 1 / 30);

  lastTime = now;
  groundLight.step(BAKE_STEP);
  if (menu.isOpen) menu.render(renderer, Math.max(dt, 0));
  else if (dt > 0) frame(dt);
});

// Testes automáticos (só no test.html): `__g.frame(dt)` avança o jogo um quadro, sem depender do relógio.
if (typeof __TEST__ !== 'undefined') (window as any).__g = { renderer, scene, driftMarks, particles, vehicle, controls, track, sun, camera, followCamera, physics, rigidBody, lapTimer, audio, menu, surfaceAt, frame, water, grass, groundLight };

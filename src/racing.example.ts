declare const __TEST__: boolean;
/**
 * Racing: Kenney's Starter Kit Racing, ported to Pixi 3D from mrdoob's three.js port.
 *
 * A truck rides a crashcat physics sphere round a grid of glTF track pieces,
 * under a sun with cascaded shadows and ACES tone mapping, with particle smoke,
 * streamed skid marks and a PixiJS 2D lap timer over the view.
 *
 * Controls: WASD or arrow keys, gamepad, or touch joystick.
 */

import type { Scene3DSource } from '@pixi/3d';
import { Box, DirectionalLight, Material3D, Mesh3D, PlaneGeometry, Vector3, View3D } from '@pixi/3d';
import type { Texture } from 'pixi.js';
import { rigidBody } from 'crashcat';
import { Application, Assets, Container } from 'pixi.js';

import { model, models, texture } from './manifest';
import { GameAudio } from './Audio';
import { ChaseCamera } from './Camera';
import { Controls } from './Controls';
import { DriftMarks } from './DriftMarks';
import { LapTimer } from './LapTimer';
import { SmokeTrails } from './Particles';
import { PhysicsWorld } from './Physics';
import { TouchJoystick } from './TouchJoystick';
import { buildTrack } from './Track';
import { MAX_SPEED, Vehicle } from './Vehicle';

try {
  new Function('');
} catch {
  await import('pixi.js/unsafe-eval');
}

await Assets.init({ preferences: { preferWorkers: false } });

const app = new Application();

await app.init({
  resizeTo: window,
  preference: 'webgl',
  backgroundColor: 0xadb2ba,
  resolution: Math.min(window.devicePixelRatio || 1, 2),
  antialias: true,
  autoDensity: true,
});

document.body.appendChild(app.canvas);

const MODEL_KEYS = Object.keys(models.racing) as (keyof typeof models.racing)[];

const [smokeTexture, ...sourceList] = await Promise.all([
  Assets.load<Texture>(texture('racing.smoke')),
  ...MODEL_KEYS.map((key) => Assets.load<Scene3DSource>(model(`racing.${key}`))),
]);

const sources: Record<string, Scene3DSource> = Object.create(null);

MODEL_KEYS.forEach((key, i) => {
  sources[key] = sourceList[i];
});

const view3d = new View3D({
  autoResize: true,
  shadowQuality: 'high',
  toneMapping: 'aces',
  exposure: 1.0,
  // Sky/ground fill — cool overcast sky over warm grass-toned ground.
  environment: { skyColor: 0xc8d8e8, groundColor: 0x7a8a5a, intensity: 1 },
  // Distant track geometry fades into a background of the same colour.
  background: 0xadb2ba,
  fog: { type: 'linear', color: 0xadb2ba, near: 30, far: 55 },
});

app.stage.addChild(view3d);


const camera = view3d.camera;

// -- Track --

const track = buildTrack(view3d.root, sources);

const trackW = track.bounds.maxX - track.bounds.minX;
const trackD = track.bounds.maxZ - track.bounds.minZ;
const trackCX = (track.bounds.minX + track.bounds.maxX) / 2;
const trackCZ = (track.bounds.minZ + track.bounds.maxZ) / 2;

// -- Lights --
//
// One directional sun. Hemisphere fill lives on `view3d.environment` above.

const sun = new DirectionalLight({
  color: 0xfff4e0,
  intensity: 2,
  castShadow: true,
  // SOMBRA SIMPLES (padrão atual): um único mapa fixo sobre a pista inteira. Não segue a câmera,
  // então não há grade de sombras se movendo nem divisão entre cascatas, e o piscar some.
  // Só árvores a mais de ~35 unidades do centro da pista deixam de projetar sombra (ficam na névoa).
  shadow: {
    bias: 0.0008,
    normalBias: 0.05,
    bounds: Box.fromCenterSize({ x: trackCX, y: 4, z: trackCZ }, { x: trackW + 10, y: 30, z: trackD + 10 }),
  },

  // SOMBRA ORIGINAL (cascatas que seguem a câmera): é a que piscava nas sombras distantes.
  // Para voltar, apague o bloco "shadow" acima e descomente este:
  // shadow: {
  //   bias: 0.0008,
  //   normalBias: 0.05,
  //   maxDistance: 80,
  //   cascades: 3,
  //   lambda: 0.6,
  // },
});

sun.position.set(11.4, 15, -5.3);
sun.lookAt({ x: 0, y: 0, z: 0 });
view3d.root.addChild(sun);

// -- Ground plane (catches shadows) --

const ground = new Mesh3D({
  geometry: new PlaneGeometry({ width: trackW + 200, height: trackD + 200 }),
  material: new Material3D({
    // mesma grama das peças de decoração: aparece entre a pista (que agora tem curvas e diagonais) e a grade
    baseColor: 0x328260,
    metallic: 0.0,
    roughness: 0.9,
  }),
  castShadow: false,
  receiveShadow: true,
});

ground.rotation.set(-Math.PI / 2, 0, 0);
ground.position.set(trackCX, -0.13, trackCZ);
view3d.root.addChild(ground);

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

const vehicle = new Vehicle(sources['vehicle-truck-yellow'], physics, track.spawn, track.spawnYaw);

view3d.root.addChild(vehicle.container);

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

// -- HUD (PixiJS 2D over the 3D view) --

const hudLayer = new Container();

app.stage.addChild(hudLayer);

const lapTimer = new LapTimer(track);

hudLayer.addChild(lapTimer.container);

const joystick = new TouchJoystick(app.screen.width, app.screen.height);

hudLayer.addChild(joystick);

const controls = new Controls(joystick);

// -- FX --

const driftMarks = new DriftMarks(view3d.root);
const particles = new SmokeTrails(view3d.root, smokeTexture);

document.getElementById('loading')?.remove();
const hint = document.getElementById('hint');
if (hint) hint.hidden = false;
if (typeof __TEST__ !== 'undefined') (window as any).__g = { app, vehicle, controls, view3d, track, sun, camera, followCamera, physics, rigidBody, lapTimer, audio, isOnGrass };

// -- Painel de teste das sombras (teclas 1 a 9, H esconde) --
//
// Desligado por padrão. Mude SHOW_SHADOW_TEST_PANEL para true para voltar a testar.
const SHOW_SHADOW_TEST_PANEL = false;
//
// Cada tecla liga ou desliga um ajuste na hora, para achar qual para o piscar.

const SHADOW_TESTS: { key: string; label: string; apply: (on: boolean) => void }[] = [
  { key: 'Digit1', label: 'Sombras desligadas', apply: (on) => void (sun.castShadow = !on) },
  { key: 'Digit2', label: 'Qualidade ultra (4096)', apply: (on) => void (view3d.shadowQuality = on ? 'ultra' : 'high') },
  { key: 'Digit3', label: 'Alcance 56 (era 80)', apply: (on) => void (sun.shadow.maxDistance = on ? 56 : 80) },
  { key: 'Digit4', label: '4 cascatas (eram 3)', apply: (on) => void (sun.shadow.cascades = on ? 4 : 3) },
  { key: 'Digit5', label: 'normalBias 0.15 (era 0.05)', apply: (on) => void (sun.shadow.normalBias = on ? 0.15 : 0.05) },
  { key: 'Digit6', label: 'bias 0.003 (era 0.0008)', apply: (on) => void (sun.shadow.bias = on ? 0.003 : 0.0008) },
  { key: 'Digit7', label: 'Campo de visão fixo', apply: (on) => void (followCamera.fovBoost = on ? 0 : 14) },
  { key: 'Digit8', label: 'Resolução 1x (era até 2x)', apply: (on) => void app.renderer.resize(app.screen.width, app.screen.height, on ? 1 : Math.min(window.devicePixelRatio || 1, 2)) },
  {
    key: 'Digit9',
    label: 'Sombra antiga com cascatas (a que piscava)',
    apply: (on) => {
      // Ligado: volta às cascatas que seguem a câmera. Desligado: sombra fixa sobre a pista (padrão).
      sun.shadow.bounds = on ? undefined : Box.fromCenterSize({ x: trackCX, y: 4, z: trackCZ }, { x: trackW + 10, y: 30, z: trackD + 10 });
      sun.shadow.cascades = on ? 3 : undefined;
    },
  },
];
const testState = SHADOW_TESTS.map(() => false);
const panel = document.createElement('div');

panel.style.cssText =
  'position:fixed;top:12px;right:12px;background:#000a;color:#fff;font:12px/1.6 system-ui,sans-serif;padding:8px 12px;border-radius:10px;pointer-events:none;white-space:pre';
panel.style.display = SHOW_SHADOW_TEST_PANEL ? '' : 'none';
document.body.appendChild(panel);

const drawPanel = (): void => {
  panel.textContent =
    'TESTE DE SOMBRAS (H esconde)\n' +
    SHADOW_TESTS.map((t, i) => `${testState[i] ? '[x]' : '[ ]'} ${i + 1}  ${t.label}`).join('\n') +
    '\n0  volta tudo ao original';
};

drawPanel();

window.addEventListener('keydown', (e) => {
  if (!SHOW_SHADOW_TEST_PANEL || e.repeat) return;

  if (e.code === 'KeyH') {
    panel.style.display = panel.style.display === 'none' ? '' : 'none';

    return;
  }

  if (e.code === 'Digit0') {
    SHADOW_TESTS.forEach((t, i) => {
      testState[i] = false;
      t.apply(false);
    });
    drawPanel();

    return;
  }

  const i = SHADOW_TESTS.findIndex((t) => t.key === e.code);

  if (i < 0) return;

  testState[i] = !testState[i];
  SHADOW_TESTS[i].apply(testState[i]);
  drawPanel();
});

// -- Tick --

app.ticker.add(() => {
  joystick.resize(app.screen.width, app.screen.height);

  const dt = Math.min(app.ticker.deltaMS / 1000, 1 / 30);

  const input = controls.update();

  onFloorNow = false;
  physics.step(dt);
  onFloor = onFloorNow;
  vehicle.offTrack = isOnGrass(vehicle.spherePos.x, vehicle.spherePos.z);
  vehicle.grounded = onFloor;
  vehicle.update(dt, input);

  sun.position.set(vehicle.spherePos.x + 11.4, 15, vehicle.spherePos.z - 5.3);
  sun.lookAt({ x: vehicle.spherePos.x, y: 0, z: vehicle.spherePos.z });

  followCamera.update(dt, vehicle.container.position, vehicle.yaw, vehicle.modelVelocity);

  driftMarks.update(dt, vehicle);
  particles.update(app.ticker, vehicle);
  audio.update(dt, vehicle.linearSpeed / MAX_SPEED, input.z, vehicle.driftIntensity);

  const hasInput = input.touchActive || Math.abs(input.x) > 0.05 || Math.abs(input.z) > 0.05;

  if (hasInput) hint?.classList.add('off');

  lapTimer.update(dt, vehicle.container.position, hasInput);
});

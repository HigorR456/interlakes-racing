import type { CubeTexture, DirectionalLight, LightProbe, Scene, Vector3 } from 'three';
import { Color, Fog } from 'three';

import type { CubeFace } from './manifest';
import { loadSkybox } from './manifest';
import { lightFromSky } from './SkyLight';

/** Quanto a luz ambiente puxa para a cor do sol de cada céu (0 = neutra, 1 = toda na cor do sol). */
const AMBIENT_TINT = 0.8;

const SUN_COLOR = new Color(0xfff4e0); // só dá o brilho do sol; a cor é a `lightColor` de cada céu
// Cores neutras da luz ambiente, antes de puxar para a do sol.
const SKY_COLOR = new Color(0xc8d8e8);
const GROUND_COLOR = new Color(0x7a8a5a); // tom de grama

export interface SkySpec {
  /** Pasta em `assets/skyboxes/`, com as seis faces: px, nx, py, ny, pz e nz. */
  folder: string;
  /** Nome mostrado no menu. */
  name: string;
  /** Face mostrada como miniatura no menu. */
  thumb: CubeFace;
  /** Cor em que a pista distante some. Fica melhor a cor da imagem logo abaixo da linha do horizonte. */
  fogColor: number;
  /** Distância em que a neblina começa e em que ela cobre tudo. */
  fogNear: number;
  fogFar: number;
  /** Cor da luz do sol. A luz ambiente acompanha; o brilho é o mesmo em todos os céus. */
  lightColor: number;
  /**
   * Altura do sol acima do horizonte, em graus: quanto mais baixo, mais compridas as sombras. Nos céus de pôr
   * do sol fica acima do que a imagem mostra (rente ao horizonte), senão a sombra cobriria a pista toda.
   */
  sunHeight: number;
  /** Força do sol, em relação à de `SUN_INTENSITY`. Baixo, ele ilumina menos o chão: isto compensa uma parte. */
  sunPower: number;
  /**
   * Quanto a luz do sol se espalha, em graus: perto de 1 com o sol limpo, mais com nuvem na frente. Abre a borda
   * das sombras, tanto mais quanto mais longe do pé do objeto.
   */
  sunSpread: number;
  /** Força da mancha larga e macia em volta do carro (0 a 1): a sombra que resta quando a luz vem do céu todo. */
  carShade: number;
  /**
   * Onde está o sol na imagem: a face lateral e a posição horizontal nela (0 = borda esquerda,
   * 1 = direita); sem sol visível, a nuvem mais clara. O céu gira para esse ponto ficar do lado de onde vem a luz (e as sombras) do jogo.
   */
  sun: { face: 'px' | 'nx' | 'pz' | 'nz'; x: number };
}

/**
 * Céus do menu, na ordem em que aparecem; o jogo começa com o primeiro. Para pôr mais um, crie a
 * pasta com as seis imagens e acrescente uma entrada aqui.
 */
export const SKIES: SkySpec[] = [
  { folder: 'sky_37', name: 'Sol entre nuvens', thumb: 'pz', fogColor: 0x66959e, fogNear: 30, fogFar: 130, lightColor: 0xffeab2, sunHeight: 23, sunPower: 1.35, sunSpread: 1.2, carShade: 0.35, sun: { face: 'pz', x: 0.775 } },
  { folder: 'sky_112', name: 'Crepúsculo', thumb: 'nz', fogColor: 0xdf9936, fogNear: 30, fogFar: 130, lightColor: 0xff8a58, sunHeight: 8, sunPower: 1.45, sunSpread: 9, carShade: 0.7, sun: { face: 'nz', x: 0.67 } },
  { folder: 'sky_122', name: 'Fim de tarde', thumb: 'nx', fogColor: 0xcd7229, fogNear: 30, fogFar: 130, lightColor: 0xffb765, sunHeight: 10, sunPower: 1.4, sunSpread: 5, carShade: 0.6, sun: { face: 'nx', x: 0.68 } },
  { folder: 'sky_125', name: 'Nuvens rosadas', thumb: 'pz', fogColor: 0xa8665d, fogNear: 30, fogFar: 130, lightColor: 0xffae86, sunHeight: 50, sunPower: 0.4, sunSpread: 16, carShade: 1, sun: { face: 'pz', x: 0.81 } },
];

/** Ângulo (em torno de Y, a partir de +Z) do centro de cada face. O Three.js mostra a face px em -X. */
const FACE_ANGLE: Partial<Record<CubeFace, number>> = { pz: 0, px: -Math.PI / 2, nz: Math.PI, nx: Math.PI / 2 };

/** Carrega as imagens do céu. */
export const loadSky = (sky: SkySpec): Promise<CubeTexture> => loadSkybox(sky.folder);

/** Quanto a cor clareia a cena, para o olho (0 a 1). */
const luminance = (c: Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** Puxa a cor de uma luz para outra sem mudar o brilho dela. */
function tint(light: Color, base: Color, target: Color, amount: number): void {
  light.copy(target).multiplyScalar(luminance(base) / luminance(target));
  light.lerpColors(base, light, amount);
}

/** Vira `dir` para a altura do sol do céu, sem mudar o lado de onde ele vem. */
export function raiseSun(dir: Vector3, sky: SkySpec): void {
  const height = (sky.sunHeight * Math.PI) / 180;
  const flat = Math.cos(height) / Math.hypot(dir.x, dir.z);

  dir.set(dir.x * flat, Math.sin(height), dir.z * flat);
}

/** Põe o céu e a neblina dele na cena, com o sol da imagem do lado de `sunDir`, e tinge as luzes. */
export function applySky(
  scene: Scene,
  sky: SkySpec,
  texture: CubeTexture,
  sunDir: Vector3,
  sun: DirectionalLight,
  ambient: LightProbe,
): void {
  const lightColor = new Color(sky.lightColor);

  tint(sun.color, SUN_COLOR, lightColor, 1);

  scene.background = texture;
  scene.fog = new Fog(new Color(sky.fogColor), sky.fogNear, sky.fogFar);

  const imageAngle = FACE_ANGLE[sky.sun.face]! - Math.atan(sky.sun.x * 2 - 1);

  scene.backgroundRotation.y = Math.atan2(sunDir.x, sunDir.z) - imageAngle;

  const up = new Color();
  const down = new Color();

  tint(up, SKY_COLOR, lightColor, AMBIENT_TINT);
  tint(down, GROUND_COLOR, lightColor, AMBIENT_TINT);
  lightFromSky(ambient, texture, scene.backgroundRotation.y, up, down);
}

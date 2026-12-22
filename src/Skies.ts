import type { CubeTexture, Scene, Vector3 } from 'three';
import { Color, Fog } from 'three';

import type { CubeFace } from './manifest';
import { loadSkybox } from './manifest';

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
  /**
   * Onde está o sol na imagem: a face lateral e a posição horizontal nela (0 = borda esquerda,
   * 1 = direita). O céu gira para esse ponto ficar do lado de onde vem a luz (e as sombras) do jogo.
   * Sem sol visível, deixe de fora.
   */
  sun?: { face: 'px' | 'nx' | 'pz' | 'nz'; x: number };
}

/**
 * Céus do menu, na ordem em que aparecem; o jogo começa com o primeiro. Para pôr mais um, crie a
 * pasta com as seis imagens e acrescente uma entrada aqui.
 */
export const SKIES: SkySpec[] = [
  { folder: 'sky_37', name: 'Sol entre nuvens', thumb: 'pz', fogColor: 0x24789a, fogNear: 30, fogFar: 130, sun: { face: 'pz', x: 0.775 } },
  { folder: 'sky_110', name: 'Amanhecer', thumb: 'px', fogColor: 0x819da1, fogNear: 30, fogFar: 130, sun: { face: 'px', x: 0.443 } },
  { folder: 'sky_112', name: 'Crepúsculo', thumb: 'nz', fogColor: 0xb4b17e, fogNear: 30, fogFar: 130, sun: { face: 'nz', x: 0.67 } },
  { folder: 'sky_122', name: 'Fim de tarde', thumb: 'nx', fogColor: 0xc5a962, fogNear: 30, fogFar: 130, sun: { face: 'nx', x: 0.68 } },
  { folder: 'sky_125', name: 'Nuvens rosadas', thumb: 'pz', fogColor: 0xc97c39, fogNear: 30, fogFar: 130 },
];

/** Ângulo (em torno de Y, a partir de +Z) do centro de cada face. O Three.js mostra a face px em -X. */
const FACE_ANGLE: Partial<Record<CubeFace, number>> = { pz: 0, px: -Math.PI / 2, nz: Math.PI, nx: Math.PI / 2 };

/** Carrega as imagens do céu. */
export const loadSky = (sky: SkySpec): Promise<CubeTexture> => loadSkybox(sky.folder);

/** Põe o céu e a neblina dele na cena, com o sol da imagem do lado de `sunDir`. */
export function applySky(scene: Scene, sky: SkySpec, texture: CubeTexture, sunDir: Vector3): void {
  scene.background = texture;
  scene.fog = new Fog(new Color(sky.fogColor), sky.fogNear, sky.fogFar);

  const imageAngle = sky.sun ? FACE_ANGLE[sky.sun.face]! - Math.atan(sky.sun.x * 2 - 1) : 0;

  scene.backgroundRotation.y = sky.sun ? Math.atan2(sunDir.x, sunDir.z) - imageAngle : 0;
}

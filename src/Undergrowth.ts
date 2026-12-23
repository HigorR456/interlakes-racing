import type { Object3D } from 'three';

import { available, plant, type Plant, random, type TreeSpot } from './Trees';

/** Modelos sorteados (assets/models/nature/) e o tamanho médio de cada um. */
const GRASSES: Record<string, number> = { Grass: 0.55, Grass_2: 0.5, Grass_Short: 0.95 };
const BUSHES: Record<string, number> = { Bush_1: 0.75, Bush_2: 0.8 };
/** Variação sorteada do tamanho, para mais e para menos. */
const SIZE_VARIATION = 0.25;
/** Quanto a planta entra no chão (unidades do modelo). */
const SINK = 0.04;
/** Só as árvores até esta distância do eixo da pista ganham plantas no pé (as outras somem na neblina). */
const TREE_REACH = 50;
/** Gramas no pé de cada árvore, e a chance de um arbusto. */
const TREE_GRASS = 2;
const TREE_BUSH = 0.35;
/** Na grama junto da pista: um tufo a cada quadrado deste lado (unidades do modelo), com a chance PATCH_CHANCE. */
const PATCH_STEP = 4.5;
const PATCH_CHANCE = 0.7;
/** Gramas de cada tufo, de 2 a 2 + PATCH_GRASS, e a chance de um arbusto no meio dele. */
const PATCH_GRASS = 3;
const PATCH_BUSH = 0.45;
/** Onde o carro passa só há arbusto encostado na barreira, até esta distância dela. */
const BUSH_WALL = 2;
/** ... e só a mais que isto do eixo da pista, para não atrapalhar quem escapa um pouco. */
const BUSH_ROAD = 9;
/** Lado dos lotes (unidades do modelo): cada lote fora da tela não é desenhado. */
const CHUNK = 45;
/** Semente do sorteio, como em Trees.ts. */
const SEED = 7;

/** Um ponto de grama: altura do chão, distâncias ao eixo da pista e ao muro, e onde ele fica. */
export interface GroundPoint {
  y: number;
  road: number;
  wall: number;
  /** O carro chega ali (nenhum muro entre o ponto e a pista). */
  reachable: boolean;
  /** Dentro do laço da pista. */
  inside: boolean;
}

/** Chão no ponto (x, z), em unidades do modelo; null onde não cabe planta (asfalto, zebra, água, muro, boxes). */
export type Ground = (x: number, z: number) => GroundPoint | null;

/**
 * Espalha gramas e arbustos no pé das árvores e na grama junto da pista: o miolo do circuito e as
 * áreas de escape. São só visuais, sem colisão; por isso, onde o carro passa, só há grama, e os
 * arbustos ficam encostados nas barreiras.
 */
export function plantUndergrowth(parent: Object3D, sources: Record<string, Object3D>, trees: TreeSpot[], ground: Ground): void {
  const grasses = available(Object.keys(GRASSES), sources);
  const bushes = available(Object.keys(BUSHES), sources);
  const rnd = random(SEED);
  const plants: Plant[] = [];
  const add = (models: string[], sizes: Record<string, number>, x: number, y: number, z: number): void => {
    if (!models.length) return;
    const model = models[Math.floor(rnd() * models.length)];

    plants.push({ model, x, y: y - SINK, z, turn: rnd() * Math.PI * 2, scale: sizes[model] * (1 + (rnd() * 2 - 1) * SIZE_VARIATION) });
  };
  /** Ponto sorteado em volta de (x, z), entre os raios r0 e r1. */
  const around = (x: number, z: number, r0: number, r1: number): [number, number] => {
    const a = rnd() * Math.PI * 2;
    const r = r0 + rnd() * (r1 - r0);

    return [x + Math.cos(a) * r, z + Math.sin(a) * r];
  };
  const bushFits = (g: GroundPoint): boolean => g.wall > 1.1 && (!g.reachable || (g.wall < BUSH_WALL && g.road > BUSH_ROAD));

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const t of trees) {
    minX = Math.min(minX, t.x);
    maxX = Math.max(maxX, t.x);
    minZ = Math.min(minZ, t.z);
    maxZ = Math.max(maxZ, t.z);

    const base = ground(t.x, t.z);

    if (!base || base.road > TREE_REACH) continue;
    // a altura do pé da árvore conta o montinho em que ela está, que o chão não conhece
    const mound = Math.max(t.y - base.y, 0);

    for (let i = 0; i < TREE_GRASS; i++) {
      const [x, z] = around(t.x, t.z, 0.5, 1.6);
      const g = ground(x, z);

      if (g) add(grasses, GRASSES, x, g.y + mound, z);
    }
    if (rnd() < TREE_BUSH) {
      const [x, z] = around(t.x, t.z, 1, 1.8);
      const g = ground(x, z);

      if (g && bushFits(g)) add(bushes, BUSHES, x, g.y + mound, z);
    }
  }

  for (let cz = minZ; cz < maxZ; cz += PATCH_STEP) {
    for (let cx = minX; cx < maxX; cx += PATCH_STEP) {
      const x = cx + rnd() * PATCH_STEP;
      const z = cz + rnd() * PATCH_STEP;

      if (rnd() > PATCH_CHANCE) continue;
      const center = ground(x, z);

      if (!center || !(center.inside || center.reachable)) continue;
      if (rnd() < PATCH_BUSH && bushFits(center)) add(bushes, BUSHES, x, center.y, z);
      for (let n = 2 + Math.floor(rnd() * (PATCH_GRASS + 1)); n > 0; n--) {
        const [gx, gz] = around(x, z, 0.6, 1.8);
        const g = ground(gx, gz);

        if (g) add(grasses, GRASSES, gx, g.y, gz);
      }
    }
  }

  // a sombra de um tufo de grama não aparece no mapa de sombra: só os arbustos fazem
  plant(parent, sources, plants, CHUNK, (model) => model in BUSHES);
}

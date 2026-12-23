import type { Mesh, Object3D } from 'three';
import { BufferAttribute, Color, DoubleSide, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Modelos sorteados para cada árvore (assets/models/nature/). */
const TREE_MODELS = ['CommonTree_1', 'CommonTree_2', 'CommonTree_3', 'CommonTree_4', 'CommonTree_5'];
/** Altura do modelo mais alto (CommonTree_3): ele fica com a altura do ponto, e os outros, na proporção. */
const TALLEST = 3.4;
/** Variação sorteada do tamanho: de 1 - SIZE_VARIATION a 1 + SIZE_VARIATION. */
const SIZE_VARIATION = 0.12;
/** Quanto a árvore entra no chão (unidades do modelo), para a raiz não flutuar nas ladeiras. */
const SINK = 0.05;
/** Lado dos lotes de árvores (unidades do modelo): cada lote fora da tela não é desenhado. */
const CHUNK = 60;
/** Semente do sorteio: o mapa é o mesmo em toda partida. Troque para sortear outra floresta. */
const SEED = 20;

/** Cor de cada material dos modelos: as mesmas dos pinheiros antigos do mapa (paleta colormap.png). */
const COLORS: Record<string, string> = { Wood: '#cb7753', Green: '#37966d', DarkGreen: '#338562' };

/** Onde fica uma árvore, em unidades do modelo (y = chão). */
export interface TreeSpot {
  x: number;
  y: number;
  z: number;
  height: number;
}

/** Gerador pseudoaleatório mulberry32: números em [0, 1), sempre os mesmos para a mesma semente. */
export function random(seed: number): () => number {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Junta as partes do modelo (tronco e folhas, ou só folhas) numa malha só, com a cor de cada material (COLORS) nos vértices. */
function plantGeometry(source: Object3D) {
  const parts: Mesh['geometry'][] = [];

  source.updateMatrixWorld(true);
  source.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh) return;
    const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const original = mesh.material as MeshStandardMaterial;
    const { r, g, b } = COLORS[original.name] ? new Color(COLORS[original.name]) : original.color;
    const colors = new Float32Array(geo.attributes.position.count * 3);

    for (let i = 0; i < colors.length; i += 3) colors.set([r, g, b], i);
    geo.setAttribute('color', new BufferAttribute(colors, 3));
    parts.push(geo);
  });

  return mergeGeometries(parts);
}

/** Uma planta já sorteada, em unidades do modelo (y = chão). */
export interface Plant {
  model: string;
  x: number;
  y: number;
  z: number;
  turn: number;
  scale: number;
}

/** Os modelos de `names` que existem em `sources`, com aviso dos que faltam. */
export function available(names: string[], sources: Record<string, Object3D>): string[] {
  return names.filter((name) => {
    if (!sources[name]) console.warn(`Modelo de planta ausente: ${name}`);

    return sources[name];
  });
}

/** Desenha as plantas em lotes de lado `chunk`, uma malha instanciada por modelo e lote. */
export function plant(
  parent: Object3D,
  sources: Record<string, Object3D>,
  plants: Plant[],
  chunk: number,
  castShadow: (model: string) => boolean = () => true,
): void {
  const up = new Vector3(0, 1, 0);
  const groups = new Map<string, Plant[]>();

  for (const p of plants) {
    const key = `${p.model},${Math.floor(p.x / chunk)},${Math.floor(p.z / chunk)}`;

    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p);
  }

  // os materiais dos arquivos vêm com transparência total (alpha 0), que esconderia a planta: este os substitui
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: DoubleSide });
  const geometries = new Map([...new Set(plants.map((p) => p.model))].map((name) => [name, plantGeometry(sources[name])]));
  const matrix = new Matrix4();

  for (const group of groups.values()) {
    const { model } = group[0];
    const mesh = new InstancedMesh(geometries.get(model)!, material, group.length);

    group.forEach((p, i) => {
      matrix.compose(new Vector3(p.x, p.y, p.z), new Quaternion().setFromAxisAngle(up, p.turn), new Vector3(p.scale, p.scale, p.scale));
      mesh.setMatrixAt(i, matrix);
    });
    mesh.name = model;
    mesh.castShadow = castShadow(model);
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    parent.add(mesh);
  }
}

/** Planta uma árvore em cada ponto, com modelo, giro e tamanho sorteados. */
export function plantTrees(parent: Object3D, sources: Record<string, Object3D>, spots: TreeSpot[]): void {
  const models = available(TREE_MODELS, sources);

  if (!models.length) return;

  const rnd = random(SEED);

  plant(
    parent,
    sources,
    spots.map(({ x, y, z, height }) => ({
      model: models[Math.floor(rnd() * models.length)],
      x,
      y: y - SINK,
      z,
      turn: rnd() * Math.PI * 2,
      scale: (height / TALLEST) * (1 + (rnd() * 2 - 1) * SIZE_VARIATION),
    })),
    CHUNK,
  );
}

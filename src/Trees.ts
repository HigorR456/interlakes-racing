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
  /** Numa clareira: entra no sorteio, para não mudar as outras árvores, mas não é plantada. */
  skip?: boolean;
}

/** Gerador pseudoaleatório mulberry32: números em [0, 1), sempre os mesmos para a mesma semente. */
function random(seed: number): () => number {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Junta as partes do modelo (tronco e folhas) numa malha só, com a cor de cada material (COLORS) nos vértices. */
function treeGeometry(source: Object3D) {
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

/** Planta uma árvore em cada ponto, com modelo, giro e tamanho sorteados. */
export function plantTrees(parent: Object3D, sources: Record<string, Object3D>, spots: TreeSpot[]): void {
  const models = TREE_MODELS.filter((name) => {
    if (!sources[name]) console.warn(`Modelo de árvore ausente: ${name}`);

    return sources[name];
  });

  if (!models.length) return;

  const rnd = random(SEED);
  const up = new Vector3(0, 1, 0);
  // lote e modelo -> posição de cada árvore
  const groups = new Map<string, { model: string; matrices: Matrix4[] }>();

  for (const s of spots) {
    const model = models[Math.floor(rnd() * models.length)];
    const turn = new Quaternion().setFromAxisAngle(up, rnd() * Math.PI * 2);
    const scale = (s.height / TALLEST) * (1 + (rnd() * 2 - 1) * SIZE_VARIATION);

    if (s.skip) continue;
    const key = `${model},${Math.floor(s.x / CHUNK)},${Math.floor(s.z / CHUNK)}`;

    if (!groups.has(key)) groups.set(key, { model, matrices: [] });
    groups.get(key)!.matrices.push(new Matrix4().compose(new Vector3(s.x, s.y - SINK, s.z), turn, new Vector3(scale, scale, scale)));
  }

  // os materiais dos arquivos vêm com transparência total (alpha 0), que esconderia a árvore: este os substitui
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: DoubleSide });
  const geometries = new Map(models.map((name) => [name, treeGeometry(sources[name])]));

  for (const { model, matrices } of groups.values()) {
    const trees = new InstancedMesh(geometries.get(model)!, material, matrices.length);

    matrices.forEach((m, i) => trees.setMatrixAt(i, m));
    trees.name = model;
    trees.castShadow = true;
    trees.receiveShadow = true;
    trees.computeBoundingSphere();
    parent.add(trees);
  }
}

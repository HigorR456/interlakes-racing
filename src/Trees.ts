import type { Mesh, Object3D } from 'three';
import { BufferAttribute, Color, DoubleSide, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Modelos sorteados para cada árvore (assets/models/nature/): altura do modelo e altura típica dela, em metros. */
const TREE_MODELS: Record<string, { model: number; meters: number }> = {
  CommonTree_1: { model: 2.44, meters: 9 },
  CommonTree_2: { model: 3.07, meters: 12 },
  CommonTree_3: { model: 3.38, meters: 15 },
  CommonTree_4: { model: 2.68, meters: 10 },
  CommonTree_5: { model: 2.48, meters: 11 },
};
/** Um metro em unidades do modelo da pista, no tamanho dos carros (METERS, em Cars.ts, / GRID_SCALE, em Track.ts). */
const METER = 0.31 / 0.75;
/** Altura média dos pontos em src/scenery.json: os mais altos que ela dão árvores maiores que a típica. */
const MEAN_HEIGHT = 4.4;
/** Variação sorteada do tamanho e da largura da copa: de 1 - variação a 1 + variação. */
const SIZE_VARIATION = 0.18;
const WIDTH_VARIATION = 0.1;
/** Quanto o tronco afina (unidades do modelo da árvore), até a altura em que abrem os galhos. */
const TRUNK_TRIM = 0.032;
const TRUNK_TOP = 1.3;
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

    // o tronco dos modelos é grosso demais para a altura: recolhe a casca, cada vez menos até os galhos
    if (original.name === 'Wood') {
      const { position: pos, normal: nor } = geo.attributes;

      for (let i = 0; i < pos.count; i++) {
        const trim = TRUNK_TRIM * Math.min(1, Math.max(0, (TRUNK_TOP - pos.getY(i)) / 0.6));

        pos.setXYZ(i, pos.getX(i) - nor.getX(i) * trim, pos.getY(i), pos.getZ(i) - nor.getZ(i) * trim);
      }
    }
    const colors = new Float32Array(geo.attributes.position.count * 3);

    for (let i = 0; i < colors.length; i += 3) colors.set([r, g, b], i);
    geo.setAttribute('color', new BufferAttribute(colors, 3));
    parts.push(geo);
  });

  return mergeGeometries(parts);
}

/** Planta uma árvore em cada ponto, com modelo, giro e tamanho sorteados. */
export function plantTrees(parent: Object3D, sources: Record<string, Object3D>, spots: TreeSpot[]): void {
  const models = Object.keys(TREE_MODELS).filter((name) => {
    if (!sources[name]) console.warn(`Modelo de árvore ausente: ${name}`);

    return sources[name];
  });

  if (!models.length) return;

  const rnd = random(SEED);
  // sorteio à parte, para não mudar o modelo e o giro das árvores
  const rndWidth = random(SEED + 1);
  const up = new Vector3(0, 1, 0);
  // lote e modelo -> posição de cada árvore
  const groups = new Map<string, { model: string; matrices: Matrix4[] }>();

  for (const s of spots) {
    const model = models[Math.floor(rnd() * models.length)];
    const turn = new Quaternion().setFromAxisAngle(up, rnd() * Math.PI * 2);
    const { model: tall, meters } = TREE_MODELS[model];
    const scale = ((meters * METER) / tall) * (s.height / MEAN_HEIGHT) * (1 + (rnd() * 2 - 1) * SIZE_VARIATION);
    const wide = scale * (1 + (rndWidth() * 2 - 1) * WIDTH_VARIATION);

    if (s.skip) continue;
    const key = `${model},${Math.floor(s.x / CHUNK)},${Math.floor(s.z / CHUNK)}`;

    if (!groups.has(key)) groups.set(key, { model, matrices: [] });
    groups.get(key)!.matrices.push(new Matrix4().compose(new Vector3(s.x, s.y - SINK, s.z), turn, new Vector3(wide, scale, wide)));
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

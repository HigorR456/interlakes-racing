import type { Material, Mesh, Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh as ThreeMesh, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Tendas, ambulâncias, tratores, câmeras de TV e placas em cima das barreiras, em unidades do modelo.
 * As posições vêm do print anotado. Ficam todos atrás das barreiras, onde o carro não chega: sem colisão.
 *
 * `spots`: x e z do meio do objeto, para onde a frente dele olha (graus: 0 = +Z, 90 = +X) e, onde o
 * espaço é apertado, um `clear` só dele. As escalas seguem o tamanho dos carros (METERS, em Cars.ts).
 */
interface PropKind {
  model: string;
  /** Meio do modelo e metade do tamanho dele no chão (x e z). */
  center: [number, number];
  half: [number, number];
  scale: number;
  /** Área sem árvores em volta dele: a do modelo nesta escala, com folga (TREE_MARGIN e TREE_FRONT). */
  clear: number;
  /** Modelos do racing-kit têm a frente em -Z; os outros, em +Z. */
  frontBack?: boolean;
  /** Veículos inclinam com o chão; os outros ficam retos, com os pés esticados até ele. */
  tilt?: boolean;
  spots: [x: number, z: number, yaw: number, clear?: number][];
}

const PROPS: PropKind[] = [
  {
    model: 'tentClosedLong',
    center: [-10, 5],
    half: [10, 5],
    scale: 0.34,
    clear: 0.7,
    frontBack: true,
    spots: [
      [157.2, 45.4, -17],
      [80.6, 88.7, 26, 0.5],
      [83.1, 119.0, 182],
    ],
  },
  {
    model: 'tentLong',
    center: [-10, 5],
    half: [10, 5],
    scale: 0.34,
    clear: 0.7,
    frontBack: true,
    spots: [
      [121.3, 13.9, -3],
      [62.1, 67.1, 207, 0.5],
      [69.0, 94.2, 16, 0.5],
      [146.7, 140.9, 65, 0.6],
    ],
  },
  {
    model: 'tent',
    center: [-5, 5],
    half: [5, 5],
    scale: 0.34,
    clear: 0.7,
    frontBack: true,
    spots: [
      [168.5, 48.1, -17],
      [103.9, 93.0, -4, 0.5],
      [94.6, 117.7, 180],
      [69.1, 188.2, -54, 0.5],
    ],
  },
  {
    model: 'ambulance',
    center: [0, 0],
    half: [0.75, 1.62],
    scale: 0.68,
    clear: 0.99,
    tilt: true,
    spots: [
      [131.0, 14.4, 87],
      [176.3, 53.3, 75],
      [27.3, 58.3, -6],
      [99.1, 69.0, 90],
      [101.1, 117.7, 180],
      [141.6, 149.4, 143],
    ],
  },
  {
    model: 'tractor-shovel',
    center: [0, 0],
    half: [0.73, 1.3],
    scale: 0.7,
    clear: 1.08,
    tilt: true,
    spots: [
      [136.7, 14.1, -10],
      [29.2, 50.4, 70],
      [183.8, 54.0, -20],
      [104.8, 64.7, 50],
      [72.4, 119.3, 185],
      [151.2, 130.9, 71],
    ],
  },
  {
    model: 'camera_exclusive',
    center: [-0.53, 0.65],
    half: [0.6, 0.9],
    scale: 0.2,
    clear: 0.35,
    spots: [
      [57.8, 20.1, 30],
      [125.6, 37.9, 167],
      [163.6, 51.6, -16],
      [26.2, 65.6, 84],
      [154.8, 125.1, 71],
      [65.0, 184.1, -75],
      [153.9, 185.9, 241],
      [74.1, 186.6, 38],
      [61.5, 219.7, 166],
    ],
  },
];

/** Fileiras de billboardLower em cima das barreiras: meio da fileira, quantas placas e o lado (x, z) para onde olham. */
const BARRIER_SIGNS: { at: [number, number]; count: number; face: [number, number] }[] = [
  // entre a pista de cima e a do lago da direita: viradas para a direita do mapa
  { at: [134.2, 58.7], count: 6, face: [1, 0] },
  { at: [127.0, 68.3], count: 6, face: [1, 0] },
  { at: [118.5, 77.8], count: 6, face: [1, 0] },
  // entre a saída dos boxes e a curva de baixo: viradas para baixo
  { at: [126.9, 168.4], count: 8, face: [0, 1] },
  { at: [113.1, 173.0], count: 8, face: [0, 1] },
  { at: [97.0, 177.9], count: 8, face: [0, 1] },
];
/** Placas de 3 x 1,5 m, do tamanho das de autódromo. */
const SIGN_SCALE = 0.25;
/** Comprimento da placa no modelo. */
const SIGN_LENGTH = 5;
/** Fundo da placa no modelo, com as hastes. */
const SIGN_DEPTH = 0.72;

/** Quanto o pé entra no chão. */
const SINK = 0.05;
/** Folga sem árvores em volta e na frente de cada objeto. */
const TREE_MARGIN = 2;
const TREE_FRONT = 6;

const DEG = Math.PI / 180;

/** Ponto em cima de uma barreira: o meio dela e a altura do topo. */
export type BarrierTop = (x: number, z: number) => { x: number; y: number; z: number; dx: number; dz: number };

/** Verdadeiro onde uma árvore atravessaria ou taparia um destes objetos. */
export function propBlocksTree(x: number, z: number): boolean {
  return PROPS.some(({ half, clear, spots }) =>
    spots.some(([px, pz, yaw, own = clear]) => {
      const s = Math.sin(yaw * DEG);
      const c = Math.cos(yaw * DEG);
      const ahead = (x - px) * s + (z - pz) * c;
      const across = Math.abs((x - px) * c - (z - pz) * s);

      return across < half[0] * own + TREE_MARGIN && ahead > -half[1] * own - TREE_MARGIN && ahead < half[1] * own + TREE_FRONT;
    }),
  );
}

/** Monta tudo (filho do grupo da pista), numa malha por material. `ground` dá a altura do chão no grupo. */
export function buildProps(sources: Record<string, Object3D>, ground: (x: number, z: number) => number, barrierTop: BarrierTop): Group {
  const group = new Group();
  const parts = new Map<Material, BufferGeometry[]>();

  // já ficam na altura do chão: o relevo não os entorta
  group.userData.noTerrain = true;

  /** Junta uma cópia do modelo, posicionada por `place`; com `feet`, os vértices do pé descem até o chão. */
  const add = (name: string, place: Matrix4, feet: boolean): void => {
    const source = sources[name];

    if (!source) {
      console.warn(`Modelo ausente: ${name}`);

      return;
    }
    source.updateMatrixWorld(true);
    source.traverse((o) => {
      const mesh = o as Mesh;

      if (!mesh.isMesh) return;
      const flat = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
      const { position, normal, uv } = flat.attributes;
      const geo = new BufferGeometry();
      const n = position.count;
      const P = new Float32Array(n * 3);
      const N = new Float32Array(n * 3);
      const U = new Float32Array(n * 2);

      for (let i = 0; i < n; i++) {
        P.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3);
        N.set([normal.getX(i), normal.getY(i), normal.getZ(i)], i * 3);
        if (uv) U.set([uv.getX(i), uv.getY(i)], i * 2);
      }
      geo.setAttribute('position', new BufferAttribute(P, 3));
      geo.setAttribute('normal', new BufferAttribute(N, 3));
      geo.setAttribute('uv', new BufferAttribute(U, 2));
      geo.applyMatrix4(mesh.matrixWorld);
      const foot = Array.from({ length: n }, (_, i) => feet && geo.attributes.position.getY(i) < 0.01);

      geo.applyMatrix4(place);
      const pos = geo.attributes.position;

      foot.forEach((isFoot, i) => {
        if (isFoot) pos.setY(i, ground(pos.getX(i), pos.getZ(i)) - SINK);
      });
      const material = mesh.material as Material;

      if (!parts.has(material)) parts.set(material, []);
      parts.get(material)!.push(geo);
    });
  };

  for (const { model, center, half, scale, frontBack, tilt, spots } of PROPS) {
    for (const [x, z, yaw] of spots) {
      const s = Math.sin(yaw * DEG);
      const c = Math.cos(yaw * DEG);
      const w = half[0] * scale;
      const d = half[1] * scale;
      /** Altura do chão num ponto do objeto: `a` para o lado e `b` para a frente. */
      const at = (a: number, b: number): number => ground(x + a * c + b * s, z - a * s + b * c);
      let y: number;
      let side = new Vector3(c, 0, -s);
      let front = new Vector3(s, 0, c);

      if (tilt) {
        side = new Vector3(c, (at(w, 0) - at(-w, 0)) / (2 * w), -s).normalize();
        front = new Vector3(s, (at(0, d) - at(0, -d)) / (2 * d), c);
        y = (at(w, 0) + at(-w, 0) + at(0, d) + at(0, -d)) / 4;
      } else {
        y = -Infinity;
        // reto, na altura do ponto mais alto do chão embaixo dele
        for (let i = -4; i <= 4; i++) for (let k = -4; k <= 4; k++) y = Math.max(y, at((w * i) / 4, (d * k) / 4));
      }
      const up = new Vector3().crossVectors(front, side).normalize();

      front.crossVectors(side, up);
      if (frontBack) {
        side.negate();
        front.negate();
      }
      const place = new Matrix4()
        .makeBasis(side, up, front)
        .setPosition(x, y, z)
        .multiply(new Matrix4().makeScale(scale, scale, scale))
        .multiply(new Matrix4().makeTranslation(-center[0], 0, -center[1]));

      add(model, place, !tilt);
    }
  }

  // as hastes, vistas de quina, vazavam em riscos por cima do anúncio: empurra essas faces para trás
  sources.billboardLower?.traverse((o) => {
    const material = (o as Mesh).material as Material | undefined;

    if (material && ['grey', '_defaultMat'].includes(material.name)) {
      material.polygonOffset = true;
      material.polygonOffsetFactor = 2;
    }
  });

  for (const { at, count, face } of BARRIER_SIGNS) {
    const mid = barrierTop(at[0], at[1]);
    const L = SIGN_LENGTH * SIGN_SCALE;
    // emendas das placas, cada uma no meio da barreira
    const ends = Array.from({ length: count + 1 }, (_, i) => {
      const d = (i - count / 2) * L;
      const p = barrierTop(mid.x + mid.dx * d, mid.z + mid.dz * d);

      return new Vector3(p.x, p.y, p.z);
    });

    // a frente (-Z do modelo) fica à direita de quem vai do começo ao fim da fileira
    if (mid.dz * face[0] - mid.dx * face[1] > 0) ends.reverse();
    for (let i = 0; i < count; i++) {
      const along = new Vector3().subVectors(ends[i], ends[i + 1]).divideScalar(SIGN_LENGTH);
      const out = new Vector3(-along.z, 0, along.x).setLength(SIGN_SCALE);
      // o modelo vai de x = 0 a -5, com a frente em z = 0; fica centrado na barreira
      const place = new Matrix4()
        .makeBasis(along, new Vector3(0, SIGN_SCALE, 0), out)
        .setPosition(ends[i].clone().addScaledVector(out, -SIGN_DEPTH / 2));

      add('billboardLower', place, false);
    }
  }

  for (const [material, geos] of parts) {
    const mesh = new ThreeMesh(mergeGeometries(geos), material);

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  return group;
}

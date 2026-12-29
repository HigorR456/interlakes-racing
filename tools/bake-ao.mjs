// Oclusão de ambiente dos carros: quanto do céu e do chão cada vértice enxerga (0 a 1), calculada no build
// e guardada no .glb embutido como o atributo `_AO`. Os arquivos de assets/ e a forma dos carros não mudam.
//
// Para cada direção da esfera, desenha a profundidade do carro visto de lá e confere que pontos ficam atrás.

import { createHash } from 'crypto';
import fs from 'fs';

const DIRECTIONS = 96;
const SIZE = 192; // lado do mapa de profundidade
const INSET = 0.3; // mede um pouco para dentro do triângulo: um vértice enfiado em outra peça não escurece a face toda

const COUNT = { SCALAR: 1, VEC3: 3 };
const TYPES = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

const directions = Array.from({ length: DIRECTIONS }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / DIRECTIONS;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.399963229728653;

  return [Math.cos(a) * r, y, Math.sin(a) * r];
});

/** Matriz 3x4 (por linhas) de um nó do glTF. */
function nodeMatrix({ matrix: m, translation: t = [0, 0, 0], rotation: q = [0, 0, 0, 1], scale: s = [1, 1, 1] }) {
  if (m) return [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]];
  const [x, y, z, w] = q;

  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y - z * w) * s[1], 2 * (x * z + y * w) * s[2], t[0],
    2 * (x * y + z * w) * s[0], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z - x * w) * s[2], t[1],
    2 * (x * z - y * w) * s[0], 2 * (y * z + x * w) * s[1], (1 - 2 * (x * x + y * y)) * s[2], t[2],
  ];
}

function multiply(a, b) {
  const out = [];

  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) out.push(a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0));
  }

  return out;
}

function transform(m, v, w) {
  const out = new Float32Array(v.length);

  for (let i = 0; i < v.length; i += 3) {
    for (let r = 0; r < 3; r++) out[i + r] = m[r * 4] * v[i] + m[r * 4 + 1] * v[i + 1] + m[r * 4 + 2] * v[i + 2] + m[r * 4 + 3] * w;
  }

  return out;
}

/** Oclusão nos vértices de `parts`, com `blockers` tapando a luz. `ground` é a sombra do carro no chão (y = 0), se contar. */
function occlusion(parts, blockers, ground) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  for (const { P } of blockers) for (let i = 0; i < P.length; i++) {
    min[i % 3] = Math.min(min[i % 3], P[i]);
    max[i % 3] = Math.max(max[i % 3], P[i]);
  }
  const center = min.map((v, i) => (v + max[i]) / 2);
  const radius = Math.hypot(...max.map((v, i) => v - min[i])) / 2;
  const toPixel = (SIZE / 2 - 1) / radius;
  const bias = 2.5 / toPixel;
  const depth = new Float32Array(SIZE * SIZE);

  // um ponto por canto de triângulo, puxado para o centro dele
  for (const part of parts) {
    const { P, I } = part;

    part.points = new Float32Array(I.length * 3);
    for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) {
      const c = (P[I[t] * 3 + k] + P[I[t + 1] * 3 + k] + P[I[t + 2] * 3 + k]) / 3;

      for (let e = 0; e < 3; e++) part.points[(t + e) * 3 + k] = P[I[t + e] * 3 + k] * (1 - INSET) + c * INSET;
    }
    part.seen = new Float32Array(P.length / 3);
    part.total = new Float32Array(P.length / 3);
  }

  // pontos de cada peça que tapa, já projetados na direção da vez: x e y no mapa, e a profundidade
  for (const b of blockers) b.projected = new Float32Array(b.P.length);

  for (const [dx, dy, dz] of directions) {
    const l = Math.hypot(dx, dz) || 1;
    const ux = dz / l;
    const uz = -dx / l;
    const vx = dy * uz;
    const vy = dz * ux - dx * uz;
    const vz = -dy * ux;
    // deslocamentos que levam o centro do carro ao meio do mapa
    const u0 = SIZE / 2 - (center[0] * ux + center[2] * uz) * toPixel;
    const v0 = SIZE / 2 - (center[0] * vx + center[1] * vy + center[2] * vz) * toPixel;

    depth.fill(-Infinity);
    for (const { P, I, projected: Q } of blockers) {
      for (let i = 0; i < P.length; i += 3) {
        const x = P[i];
        const y = P[i + 1];
        const z = P[i + 2];

        Q[i] = (x * ux + z * uz) * toPixel + u0;
        Q[i + 1] = (x * vx + y * vy + z * vz) * toPixel + v0;
        Q[i + 2] = x * dx + y * dy + z * dz;
      }
      for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * 3;
        const b = I[t + 1] * 3;
        const c = I[t + 2] * 3;
        const ax = Q[a];
        const ay = Q[a + 1];
        const ad = Q[a + 2];
        const abx = Q[b] - ax;
        const aby = Q[b + 1] - ay;
        const acx = Q[c] - ax;
        const acy = Q[c + 1] - ay;
        const area = abx * acy - aby * acx;

        if (Math.abs(area) < 1e-9) continue;
        const abd = (Q[b + 2] - ad) / area;
        const acd = (Q[c + 2] - ad) / area;
        const sign = Math.sign(area);
        const x0 = Math.ceil(ax + Math.min(0, abx, acx) - 0.5);
        const x1 = Math.floor(ax + Math.max(0, abx, acx) - 0.5);
        const y0 = Math.ceil(ay + Math.min(0, aby, acy) - 0.5);
        const y1 = Math.floor(ay + Math.max(0, aby, acy) - 0.5);

        for (let y = y0; y <= y1; y++) {
          const py = y + 0.5 - ay;

          for (let x = x0; x <= x1; x++) {
            const px = x + 0.5 - ax;
            const wb = px * acy - py * acx;
            const wc = abx * py - aby * px;

            if (wb * sign < 0 || wc * sign < 0 || (area - wb - wc) * sign < 0) continue;
            const d = ad + wb * abd + wc * acd;
            const at = y * SIZE + x;

            if (d > depth[at]) depth[at] = d;
          }
        }
      }
    }

    for (const { N, I, points, seen, total } of parts) {
      for (let i = 0; i < I.length; i++) {
        const v = I[i];
        const facing = N[v * 3] * dx + N[v * 3 + 1] * dy + N[v * 3 + 2] * dz;

        if (facing <= 0.02) continue;
        const x = points[i * 3];
        const y = points[i * 3 + 1];
        const z = points[i * 3 + 2];

        total[v] += facing;
        if (ground && dy < 0) {
          // o raio que bate no chão embaixo do carro acha sombra; fora dali, chão iluminado
          const k = Math.max(y, 0) / -dy;
          const gx = x + dx * k;
          const gz = z + dz * k;

          if (gx > ground.min[0] && gx < ground.max[0] && gz > ground.min[2] && gz < ground.max[2]) continue;
        }
        const px = Math.floor((x * ux + z * uz) * toPixel + u0);
        const py = Math.floor((x * vx + y * vy + z * vz) * toPixel + v0);

        if (depth[py * SIZE + px] <= x * dx + y * dy + z * dz + bias) seen[v] += facing;
      }
    }
  }
}

function bake(glb) {
  const jsonLength = glb.readUInt32LE(12);
  const j = JSON.parse(glb.subarray(20, 20 + jsonLength));
  const bin = glb.subarray(28 + jsonLength, 28 + jsonLength + glb.readUInt32LE(20 + jsonLength));
  const read = (index) => {
    const a = j.accessors[index];
    const view = j.bufferViews[a.bufferView];
    const n = a.count * COUNT[a.type];
    const Type = TYPES[a.componentType];
    const offset = (view.byteOffset || 0) + (a.byteOffset || 0);

    if (view.byteStride && view.byteStride !== COUNT[a.type] * Type.BYTES_PER_ELEMENT) throw new Error('carro com atributos intercalados');

    return new Type(Uint8Array.from(bin.subarray(offset, offset + n * Type.BYTES_PER_ELEMENT)).buffer);
  };
  const parts = [];

  const visit = (index, parent, wheel) => {
    const node = j.nodes[index];
    const m = multiply(parent, nodeMatrix(node));
    const isWheel = wheel || node.name.startsWith('wheel');

    for (const primitive of node.mesh === undefined ? [] : j.meshes[node.mesh].primitives) {
      parts.push({
        primitive,
        node: index,
        wheel: isWheel,
        P: transform(m, read(primitive.attributes.POSITION), 1),
        N: transform(m, read(primitive.attributes.NORMAL), 0),
        I: read(primitive.indices),
      });
    }
    for (const child of node.children || []) visit(child, m, isWheel);
  };

  for (const root of j.scenes[j.scene || 0].nodes) visit(root, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], false);

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  for (const { P } of parts) for (let i = 0; i < P.length; i++) {
    min[i % 3] = Math.min(min[i % 3], P[i]);
    max[i % 3] = Math.max(max[i % 3], P[i]);
  }
  occlusion(parts.filter((p) => !p.wheel), parts, { min, max });
  // as rodas giram: nelas só conta o que elas mesmas tapam (o fundo do aro), que gira junto
  for (const node of new Set(parts.filter((p) => p.wheel).map((p) => p.node))) {
    const own = parts.filter((p) => p.node === node);

    occlusion(own, own, null);
  }

  // a mesma malha pode estar em mais de um nó: vale a média
  const merged = new Map();

  for (const { primitive, seen, total } of parts) {
    const sum = merged.get(primitive);

    if (!sum) merged.set(primitive, { seen, total });
    else for (let i = 0; i < seen.length; i++) {
      sum.seen[i] += seen[i];
      sum.total[i] += total[i];
    }
  }

  const chunks = [bin, Buffer.alloc((4 - (bin.length % 4)) % 4)];
  let size = bin.length + chunks[1].length;

  for (const [primitive, { seen, total }] of merged) {
    const ao = Buffer.from(Array.from(seen, (s, i) => (total[i] ? Math.round((255 * s) / total[i]) : 255)));
    const padding = Buffer.alloc((4 - (ao.length % 4)) % 4);

    j.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: ao.length });
    j.accessors.push({ bufferView: j.bufferViews.length - 1, componentType: 5121, normalized: true, count: ao.length, type: 'SCALAR' });
    primitive.attributes._AO = j.accessors.length - 1;
    chunks.push(ao, padding);
    size += ao.length + padding.length;
  }
  j.buffers[0].byteLength = size;

  let json = Buffer.from(JSON.stringify(j));

  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const words = (...a) => Buffer.from(Uint32Array.from(a).buffer);

  return Buffer.concat([words(0x46546c67, 2, 28 + json.length + size, json.length, 0x4e4f534a), json, words(size, 0x004e4942), ...chunks]);
}

/** Leva cerca de 1 s por carro: o resultado fica guardado até o modelo ou este script mudar. */
const CACHE = new URL('../node_modules/.cache/car-ao/', import.meta.url);
const VERSION = fs.readFileSync(new URL(import.meta.url));

/** Devolve o .glb do carro com o atributo `_AO` em cada vértice. */
export function bakeAO(glb) {
  const file = new URL(`${createHash('sha256').update(VERSION).update(glb).digest('hex')}.glb`, CACHE);

  if (fs.existsSync(file)) return fs.readFileSync(file);
  const baked = bake(glb);

  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, baked);

  return baked;
}

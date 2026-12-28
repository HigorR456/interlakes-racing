"""Peças comuns dos carros feitos por código (make_gt.py, make_sedan.py, make_sport.py, make_truck.py, make_street.py, make_formula.py): vetores, malha e escrita do .glb.

Os carros são desenhados em metros, com a frente em +Z e o chão em y = 0, só com a biblioteca padrão.
"""
import json
import math
import struct

SMOOTH = math.cos(math.radians(27))  # quinas mais fechadas que isto ficam vivas

# ---------------------------------------------------------------- vetores

add = lambda a, b: (a[0] + b[0], a[1] + b[1], a[2] + b[2])  # noqa: E731
sub = lambda a, b: (a[0] - b[0], a[1] - b[1], a[2] - b[2])  # noqa: E731
mul = lambda a, k: (a[0] * k, a[1] * k, a[2] * k)  # noqa: E731
dot = lambda a, b: a[0] * b[0] + a[1] * b[1] + a[2] * b[2]  # noqa: E731
cross = lambda a, b: (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])  # noqa: E731
mix = lambda a, b, t: add(mul(a, 1 - t), mul(b, t))  # noqa: E731


def unit(a):
    n = math.sqrt(dot(a, a))
    return mul(a, 1 / n) if n > 1e-12 else (0, 0, 0)


def normal(poly):
    n = (0, 0, 0)
    for i in range(1, len(poly) - 1):
        n = add(n, cross(sub(poly[i], poly[0]), sub(poly[i + 1], poly[0])))
    return unit(n)


def curve(keys, s):
    """Curva suave (cúbica monótona) pelos pontos (s, valor), sem passar do ponto entre eles."""
    keys = sorted(keys)
    if s <= keys[0][0]:
        return keys[0][1]
    if s >= keys[-1][0]:
        return keys[-1][1]
    d = [(b[1] - a[1]) / (b[0] - a[0]) for a, b in zip(keys, keys[1:])]
    m = [d[0]] + [0 if a * b <= 0 else 2 * a * b / (a + b) for a, b in zip(d, d[1:])] + [d[-1]]
    i = next(i for i in range(len(d)) if s <= keys[i + 1][0])
    h = keys[i + 1][0] - keys[i][0]
    t = (s - keys[i][0]) / h
    return ((2 * t**3 - 3 * t**2 + 1) * keys[i][1] + (t**3 - 2 * t**2 + t) * h * m[i]
            + (3 * t**2 - 2 * t**3) * keys[i + 1][1] + (t**3 - t**2) * h * m[i + 1])


# ---------------------------------------------------------------- malha

class Mesh:
    def __init__(self):
        self.tris = []  # (material, a, b, c), no sentido anti-horário visto de fora

    def poly(self, mat, *pts):
        for i in range(1, len(pts) - 1):
            t = (pts[0], pts[i], pts[i + 1])
            c = cross(sub(t[1], t[0]), sub(t[2], t[0]))
            if dot(c, c) > 1e-12:
                self.tris.append((mat, *t))

    def loft(self, mat, a, b, caps=True, cap_mat=None):
        """Sólido convexo entre dois contornos de mesmo número de pontos; acerta sozinho o lado de fora."""
        pts = a + b
        mid = mul(tuple(sum(p[k] for p in pts) for k in range(3)), 1 / len(pts))
        faces = [(mat, [a[i], a[(i + 1) % len(a)], b[(i + 1) % len(a)], b[i]]) for i in range(len(a))]
        if caps:
            faces += [(cap_mat or mat, list(a)), (cap_mat or mat, list(b))]
        for m, f in faces:
            c = mul(tuple(sum(p[k] for p in f) for k in range(3)), 1 / len(f))
            self.poly(m, *(f if dot(normal(f), sub(c, mid)) >= 0 else f[::-1]))

    def box(self, mat, lo, hi):
        ring = lambda z: [(lo[0], lo[1], z), (hi[0], lo[1], z), (hi[0], hi[1], z), (lo[0], hi[1], z)]  # noqa: E731
        self.loft(mat, ring(lo[2]), ring(hi[2]))

    def bar(self, mat, a, b, u, v):
        """Barra de a até b, com a seção dada pelos vetores u e v (a partir da linha a-b)."""
        ring = lambda p: [p, add(p, u), add(add(p, u), v), add(p, v)]  # noqa: E731
        self.loft(mat, ring(a), ring(b))

    def recess(self, pts, depth, wall, floor, skip=(), inward=None):
        """Abertura funda: paredes para dentro e o fundo. `skip`: lados sem parede (no meio do carro)."""
        back = inward or mul(normal(pts), -depth)
        deep = [add(p, back) for p in pts]
        n = len(pts)
        for i in range(n):
            if i not in skip:
                self.poly(wall, pts[i], pts[(i + 1) % n], deep[(i + 1) % n], deep[i])
        self.poly(floor, *deep)
        return deep

    def framed(self, frame, inner, pts, edge, sink=0.008):
        """Painel com moldura; `edge`: largura dela em cada lado (0-1, 1-2, 2-3, 3-0), em metros."""
        n = normal(pts)
        lines = []
        for i, w in enumerate(edge):
            a, b = pts[i], pts[(i + 1) % 4]
            side = unit(cross(n, sub(b, a)))
            lines.append((add(a, mul(side, w)), unit(sub(b, a)), side))
        inside = []
        for i in range(4):  # cruza a linha de cada lado com a do lado anterior
            (p, d, _), (q, _, s) = lines[i], lines[i - 1]
            inside.append(sub(add(p, mul(d, dot(sub(q, p), s) / dot(d, s))), mul(n, sink)))
        for i in range(4):
            if edge[i] > 0:
                self.poly(frame, pts[i], pts[(i + 1) % 4], inside[(i + 1) % 4], inside[i])
        self.poly(inner, *inside)
        return inside

    def lathe(self, mat, prof, seg, phase=0.0):
        """Gira o perfil (x, raio) em volta do eixo X. O perfil corre de dentro (-x) para fora (+x)."""
        ring = [(math.cos(phase + 2 * math.pi * i / seg), math.sin(phase + 2 * math.pi * i / seg)) for i in range(seg + 1)]
        for (xa, ra), (xb, rb) in zip(prof, prof[1:]):
            for (c0, s0), (c1, s1) in zip(ring, ring[1:]):
                self.poly(mat, (xa, ra * c0, ra * s0), (xa, ra * c1, ra * s1), (xb, rb * c1, rb * s1), (xb, rb * c0, rb * s0))

    def mirrored(self):
        flip = lambda p: (-p[0], p[1], p[2])  # noqa: E731
        return [(m, flip(a), flip(c), flip(b)) for m, a, b, c in self.tris]


def facing(m, mat, center, *q):
    """Face virada para longe de `center`."""
    c = mul(tuple(sum(p[k] for p in q) for k in range(3)), 1 / len(q))
    m.poly(mat, *(q if dot(normal(q), sub(c, center)) >= 0 else q[::-1]))


def tube(m, mat, path, r, seg=8, caps=True):
    """Cano pelos pontos de `path`; `r`: o raio, ou um por ponto."""
    radii = r if isinstance(r, (list, tuple)) else [r] * len(path)
    u, rings = None, []
    for i, (p, rad) in enumerate(zip(path, radii)):
        d = unit(sub(path[min(i + 1, len(path) - 1)], path[max(i - 1, 0)]))
        u = u or ((0, 1, 0) if abs(d[1]) < .8 else (1, 0, 0))
        u = unit(sub(u, mul(d, dot(u, d))))
        v = cross(d, u)
        rings.append([add(p, add(mul(u, rad * math.cos(2 * math.pi * k / seg)), mul(v, rad * math.sin(2 * math.pi * k / seg)))) for k in range(seg)])
    for i, (a, b) in enumerate(zip(rings, rings[1:])):
        m.loft(mat, a, b, caps=False)
    if caps:
        for ring, other in ((rings[0], path[1]), (rings[-1], path[-2])):
            facing(m, mat, other, *ring)
    return rings


# ---------------------------------------------------------------- números

SEGMENTS = {'0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg'}


def digits(text, w, h, k, patch):
    """Escreve o número com barras: `patch(u0, u1, v0, v1)` desenha cada uma, com u a partir do meio e v da base."""
    half, gap = h / 2, .28 * w
    boxes = {'a': (0, w, h - k, h), 'd': (0, w, 0, k), 'g': (0, w, half - k / 2, half + k / 2),
             'f': (0, k, half, h), 'b': (w - k, w, half, h), 'e': (0, k, 0, half), 'c': (w - k, w, 0, half)}
    for n, ch in enumerate(text):
        x = (n - len(text) / 2) * (w + gap) + gap / 2
        for s in SEGMENTS[ch]:
            a, b, c, d = boxes[s]
            patch(x + a, x + b, c, d)


# ---------------------------------------------------------------- arquivo

def shaded(tris, scale):
    """Normais suaves entre faces de ângulo parecido e do mesmo material; quinas vivas no resto."""
    key = lambda p: tuple(round(c, 4) for c in p)  # noqa: E731
    faces, near = [], {}
    for mat, *t in tris:
        area = cross(sub(t[1], t[0]), sub(t[2], t[0]))
        faces.append((mat, t, area, unit(area)))
        for p in t:
            near.setdefault((mat, key(p)), []).append(len(faces) - 1)
    out = {}
    for mat, t, _, n in faces:
        pos, nor, idx, seen = out.setdefault(mat, ([], [], [], {}))
        for p in t:
            total = (0, 0, 0)
            for f in near[mat, key(p)]:
                if dot(faces[f][3], n) > SMOOTH:
                    total = add(total, faces[f][2])
            v = unit(total)
            k = key(p) + tuple(round(c, 3) for c in v)
            if k not in seen:
                seen[k] = len(pos)
                pos.append(mul(p, scale))
                nor.append(v)
            idx.append(seen[k])
    return {k: v[:3] for k, v in out.items()}


def write(path, nodes, palette, scale, generator):
    """`nodes`: (nome, posição, triângulos e, se quiser, o nome do nó de que é filho); `palette`: material -> (cor sRGB, aspereza, brilho próprio e, se quiser, quanto é metálico)."""
    title = path.split('/')[-1][:-4]
    chunks, views, accs, meshes, used = [], [], [], [], []
    off = 0

    def view(data, target):
        nonlocal off
        views.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data), 'target': target})
        chunks.append(data + b'\0' * (-len(data) % 4))
        off += len(chunks[-1])
        return len(views) - 1

    for name, _, tris, *_ in nodes:
        prims = []
        for mat, (pos, nor, idx) in shaded(tris, scale).items():
            if mat not in used:
                used.append(mat)
            at = {}
            for sem, vals in (('POSITION', pos), ('NORMAL', nor)):
                data = b''.join(struct.pack('<3f', *p) for p in vals)
                a = {'bufferView': view(data, 34962), 'componentType': 5126, 'count': len(vals), 'type': 'VEC3'}
                if sem == 'POSITION':
                    flat = [struct.unpack('<3f', struct.pack('<3f', *p)) for p in vals]
                    a['min'], a['max'] = ([f(p[k] for p in flat) for k in range(3)] for f in (min, max))
                accs.append(a)
                at[sem] = len(accs) - 1
            accs.append({'bufferView': view(struct.pack(f'<{len(idx)}H', *idx), 34963), 'componentType': 5123, 'count': len(idx), 'type': 'SCALAR'})
            prims.append({'attributes': at, 'indices': len(accs) - 1, 'material': used.index(mat)})
        meshes.append({'name': name, 'primitives': prims})

    linear = lambda c: c / 12.92 if c <= .04045 else ((c + .055) / 1.055)**2.4  # noqa: E731
    materials = []
    for name in used:
        color, rough, glow, *metal = palette[name]
        rgb = [round(linear(int(color[i:i + 2], 16) / 255), 5) for i in (1, 3, 5)]
        mat = {'name': name, 'pbrMetallicRoughness': {'baseColorFactor': rgb + [1], 'metallicFactor': metal[0] if metal else 0, 'roughnessFactor': rough}}
        if glow:
            mat['emissiveFactor'] = [round(c * glow, 5) for c in rgb]
        materials.append(mat)
    names = [n[0] for n in nodes]
    children = {n: [i for i, k in enumerate(nodes) if k[3:] == (n,)] for n in names}
    j = {
        'asset': {'version': '2.0', 'generator': generator},
        'scene': 0, 'scenes': [{'name': title, 'nodes': [i for i, n in enumerate(nodes) if len(n) < 4]}],
        'nodes': [{'name': n, 'mesh': i, 'translation': [round(c * scale, 5) for c in t],
                   **({'children': children[n]} if children[n] else {})} for i, (n, t, *_) in enumerate(nodes)],
        'meshes': meshes, 'materials': materials, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': off}],
    }
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + off) + struct.pack('<II', len(js), 0x4E4F534A) + js
                + struct.pack('<II', off, 0x004E4942) + b''.join(chunks))
    print(path, {n[0]: len(n[2]) for n in nodes}, 'total', sum(len(n[2]) for n in nodes), 'triângulos')

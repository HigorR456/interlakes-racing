#!/usr/bin/env python3
"""Gera os modelos e texturas novos da pista (rode da raiz do projeto: python3 tools/make_assets.py).

Saídas em assets/ (models/track, models/decoration, textures):
  textures/colormap-track.png   paleta das peças de pista (zebra, linha lateral, arco da largada)
  textures/lake.png             água do lago
  textures/building-{cor}.png   parede, telhado, janelas e porta de sacada de cada prédio
  track-ramp-up.glb, track-ramp-down.glb   rampas arredondadas, montadas sobre as peças com
                                "slope" em src/track.json (podem incluir curvas)
  track-straight-high.glb       reta elevada
  track-finish-high.glb         largada elevada
  track-curve-r{R}-{l|r}.glb    módulo de curva de 7,5° com raio R (l = esquerda, r = direita)
  track-curve-r{R}-{l|r}-high.glb   o mesmo módulo, elevado
  track-straight-open-{l|r|lr}.glb, track-curve-r{R}-{l|r}-open-{l|r|lr}.glb
                                peças sem o muro da esquerda (l), da direita (r) ou dos dois (lr),
                                para as áreas de escape de src/barriers.json (só as que a pista usa)
  track-barriers.glb            barreiras das áreas de escape (src/barriers.json)
  track-kerbs.glb               zebras (src/barriers.json)
  track-marks.glb               grid da largada e linhas de entrada e saída dos boxes
  track-pit.glb                 pista dos boxes e pátio (src/pit.json); as barreiras deles vão em track-barriers.glb
  decoration-pit-terrain.glb    chão elevado em volta dos boxes
  decoration-escape-terrain.glb grama das áreas de escape que sobe junto com a rampa
  decoration-lake-top.glb       lago de cima (contorno tirado do esboço)
  decoration-lake-right.glb     lago da direita
  decoration-building-{cor}.glb   prédios em volta do mapa (tamanho e cor em src/scenery.json)

ELEV, CURVE_RADII e CURVE_STEP precisam bater com src/Track.ts e tools/design_track.py.
Requer Pillow.
"""
import io
import json
import math
import struct

from PIL import Image

A = 'assets/'
ELEV = 3.0  # altura da parte elevada, em unidades do modelo (a célula tem 10)
CURVE_RADII = [8, 12, 18, 26, 36]  # raios do eixo da pista, em unidades do modelo
CURVE_STEP = 7.5  # graus de cada módulo de curva
# Lagos: contornos em pixels do esboço, em src/scenery.json (o mesmo arquivo que src/Track.ts lê).
SCENERY = json.load(open('src/scenery.json'))
LAKE_SCALE = SCENERY['scale']
LAKES = SCENERY['lakes']


# --------------------------------------------------------------------------- texturas

def recolor_track_palette():
    """Copia a paleta original e troca o vermelho por verde e o branco em degradê por amarelo."""
    im = Image.open(A + 'textures/colormap.png').convert('RGBA')
    # Os blocos da paleta são colunas de 32 px (cor lisa + degradê): o verde em degradê da coluna
    # 160..191 e o amarelo da 224..255 vão para a 352..383, usada pelo arco da largada (verde e
    # amarelo) e pelo verde da zebra. O branco liso (320..351) e o amarelo liso (192..223) ficam.
    im.paste(im.crop((160, 256, 192, 384)), (352, 256))
    im.paste(im.crop((224, 256, 256, 384)), (352, 384))
    im.save(A + 'textures/colormap-track.png')
    return png_bytes(im)


def png_bytes(im):
    buf = io.BytesIO()
    im.save(buf, 'PNG')
    return buf.getvalue()


def make_lake_texture():
    n = 128
    im = Image.new('RGBA', (n, n))
    px = im.load()
    for y in range(n):
        for x in range(n):
            # padrão periódico: as ondas emendam entre blocos vizinhos
            w = math.sin(2 * math.pi * (x / n * 2 + math.sin(2 * math.pi * y / n * 2) * 0.15))
            w2 = math.sin(2 * math.pi * (y / n * 3 + x / n))
            t = 0.5 + 0.25 * w + 0.15 * w2
            r = int(34 + 40 * t)
            g = int(100 + 55 * t)
            b = int(205 + 35 * t)
            px[x, y] = (r, g, min(b, 255), 255)
    im.save(A + 'textures/lake.png')
    return png_bytes(im)


# Peças da textura dos prédios (512x512): x, y, largura e altura, em pixels.
BUILDING_TILES = {
    'three': (8, 8, 240, 112),      # janela larga de três folhas
    'two': (264, 8, 180, 112),      # janela de duas folhas
    'small': (8, 136, 96, 104),     # janela pequena
    'door': (120, 136, 200, 176),   # porta de vidro da sacada
}
BUILDING_SOLIDS = {'wall': (64, 448), 'band': (192, 448), 'roof': (320, 448), 'dark': (448, 448)}


def make_building_texture(name, color, frame='#ecece8'):
    """512x512. Em cima, as janelas (BUILDING_TILES); embaixo, amostras lisas (BUILDING_SOLIDS)."""
    wall, frame = (tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in (color, frame))
    im = Image.new('RGB', (512, 512), frame)
    solids = {'wall': wall, 'band': tuple(int(c * 0.8) for c in wall), 'roof': (150, 150, 148), 'dark': (92, 94, 100)}
    for key, (cx, cy) in BUILDING_SOLIDS.items():
        im.paste(solids[key], (cx - 64, cy - 64, cx + 64, cy + 64))

    def glass(x0, y0, x1, y1):
        # vidro escuro, mais claro em cima (reflexo do céu)
        for y in range(y0, y1):
            t = (y - y0) / (y1 - y0)
            im.paste(tuple(int(a + (b - a) * t) for a, b in zip((92, 118, 138), (38, 50, 64))), (x0, y, x1, y + 1))

    for key, panes in (('three', 3), ('two', 2), ('small', 1), ('door', 3)):
        x, y, w, h = BUILDING_TILES[key]
        edge, bar = 8, 6
        pane = (w - 2 * edge - (panes - 1) * bar) / panes
        for i in range(panes):
            x0 = x + edge + i * (pane + bar)
            glass(round(x0), y + edge, round(x0 + pane), y + h - edge)
    im.save(A + f'textures/building-{name}.png')
    return png_bytes(im)


# --------------------------------------------------------------------------- GLB

def read_glb(path):
    b = open(path, 'rb').read()
    jl = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jl])
    binb = b[28 + jl:]

    def acc(i):
        a = j['accessors'][i]
        bv = j['bufferViews'][a['bufferView']]
        off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        n = {'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'SCALAR': 1}[a['type']]
        f = {5126: 'f', 5121: 'B', 5123: 'H', 5125: 'I'}[a['componentType']]
        cnt = a['count'] * n
        vals = struct.unpack('<' + f * cnt, binb[off:off + struct.calcsize('<' + f * cnt)])
        if n == 1:
            return list(vals)
        return [tuple(vals[i * n:(i + 1) * n]) for i in range(a['count'])]

    at = j['meshes'][0]['primitives'][0]
    return {
        'pos': acc(at['attributes']['POSITION']),
        'nor': acc(at['attributes']['NORMAL']),
        'uv': acc(at['attributes']['TEXCOORD_0']),
        'idx': acc(at['indices']),
        'sampler': (j.get('samplers') or [None])[0],
    }


class Mesh:
    def __init__(self):
        self.pos, self.nor, self.uv, self.idx = [], [], [], []

    def add_mesh(self, m, fn):
        base = len(self.pos)
        for p, n, t in zip(m['pos'], m['nor'], m['uv']):
            pp, nn = fn(p, n)
            self.pos.append(pp)
            self.nor.append(nn)
            self.uv.append(t)
        self.idx += [i + base for i in m['idx']]

    def quad(self, p0, p1, p2, p3, n, uv):
        """Quadrilátero p0..p3 (anti-horário visto de fora), todos os vértices com a mesma uv (ou lista de 4)."""
        base = len(self.pos)
        uvs = uv if isinstance(uv[0], tuple) else [uv] * 4
        for p, t in zip((p0, p1, p2, p3), uvs):
            self.pos.append(p)
            self.nor.append(n)
            self.uv.append(t)
        self.idx += [base, base + 1, base + 2, base, base + 2, base + 3]

    def box(self, x0, y0, z0, x1, y1, z1, uv_for_face, top=True, bottom=True):
        """Caixa alinhada aos eixos. uv_for_face(nome) devolve a uv (ou 4 uvs) de cada face."""
        faces = {
            '+x': ((x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (1, 0, 0)),
            '-x': ((x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0), (-1, 0, 0)),
            '+z': ((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), (0, 0, 1)),
            '-z': ((x1, y0, z0), (x0, y0, z0), (x0, y1, z0), (x1, y1, z0), (0, 0, -1)),
            '+y': ((x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0), (0, 1, 0)),
            '-y': ((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), (0, -1, 0)),
        }
        for name, (a, b, c, d, n) in faces.items():
            if (name == '+y' and not top) or (name == '-y' and not bottom):
                continue
            self.quad(a, b, c, d, n, uv_for_face(name))


def write_glb(path, mesh, texture_png, rough=0.9, sampler=None, glow=0.0):
    pos, nor, uv, idx = mesh.pos, mesh.nor, mesh.uv, mesh.idx
    pb = b''.join(struct.pack('<3f', *p) for p in pos)
    nb = b''.join(struct.pack('<3f', *n) for n in nor)
    ub = b''.join(struct.pack('<2f', *t) for t in uv)
    wide = len(pos) > 65535
    ib = b''.join(struct.pack('<I' if wide else '<H', i) for i in idx)
    chunks = []
    views = []
    off = 0

    def add(data, target=None):
        nonlocal off
        pad = (4 - len(data) % 4) % 4
        v = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target:
            v['target'] = target
        views.append(v)
        chunks.append(data + b'\0' * pad)
        off += len(data) + pad
        return len(views) - 1

    vp, vn, vu = add(pb, 34962), add(nb, 34962), add(ub, 34962)
    vi = add(ib, 34963)
    vimg = add(texture_png)
    mn = [min(p[k] for p in pos) for k in range(3)]
    mx = [max(p[k] for p in pos) for k in range(3)]
    j = {
        'asset': {'version': '2.0', 'generator': 'tools/make_assets.py'},
        'scene': 0,
        'scenes': [{'nodes': [0]}],
        'nodes': [{'mesh': 0, 'name': path.split('/')[-1][:-4]}],
        'meshes': [{'name': path.split('/')[-1][:-4], 'primitives': [{
            'attributes': {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2}, 'indices': 3, 'material': 0}]}],
        'materials': [{'name': 'texture', 'doubleSided': True, 'pbrMetallicRoughness': {
            'baseColorTexture': {'index': 0}, 'metallicFactor': 0.0, 'roughnessFactor': rough}}],
        'textures': [{'sampler': 0, 'source': 0}],
        'samplers': [sampler or {'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}],
        'images': [{'mimeType': 'image/png', 'bufferView': vimg}],
        'accessors': [
            {'bufferView': vp, 'componentType': 5126, 'count': len(pos), 'type': 'VEC3', 'min': mn, 'max': mx},
            {'bufferView': vn, 'componentType': 5126, 'count': len(nor), 'type': 'VEC3'},
            {'bufferView': vu, 'componentType': 5126, 'count': len(uv), 'type': 'VEC2'},
            {'bufferView': vi, 'componentType': 5125 if wide else 5123, 'count': len(idx), 'type': 'SCALAR'},
        ],
        'bufferViews': views,
        'buffers': [{'byteLength': off}],
    }
    if glow:  # luz própria, com a cor da textura: clareia as faces na sombra
        j['materials'][0]['emissiveTexture'] = {'index': 0}
        j['materials'][0]['emissiveFactor'] = [glow] * 3
    jb = json.dumps(j, separators=(',', ':')).encode()
    jb += b' ' * ((4 - len(jb) % 4) % 4)
    binb = b''.join(chunks)
    total = 12 + 8 + len(jb) + 8 + len(binb)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(jb), b'JSON') + jb)
        f.write(struct.pack('<I4s', len(binb), b'BIN\0') + binb)
    print(f'{path}: {len(pos)} vértices, {total} bytes')


# --------------------------------------------------------------------------- peças de pista

def repave(path, track_png):
    """Refaz o piso de uma peça original (reta, largada) com as faixas de PROFILE.

    Saem todos os triângulos no nível do asfalto até 4,5 do eixo (asfalto, zebra e linhas antigas) e
    entra uma faixa por face de PROFILE, sem nada embaixo: a linha lateral não disputa a
    profundidade com o asfalto. O muro, as marcas do grid e o
    arco da largada ficam. Rodar de novo dá o mesmo resultado."""
    m = read_glb(path)
    out = Mesh()
    zs = [p[2] for p in m['pos'] if abs(p[1]) < 0.001 and abs(p[0]) <= ROAD_EDGE + 0.001]
    z0, z1 = min(zs), max(zs)
    remap = {}
    for t in range(0, len(m['idx']), 3):
        tri = m['idx'][t:t + 3]
        v = [m['pos'][i] for i in tri]
        flat = all(abs(p[1]) < 0.001 and abs(p[0]) <= ROAD_EDGE + 0.001 for p in v)
        old_line = all(0 <= p[1] < 0.15 and 2.95 <= abs(p[0]) <= ROAD_EDGE + 0.001 for p in v)
        if flat or old_line:
            continue
        for i in tri:
            if i not in remap:
                remap[i] = len(out.pos)
                out.pos.append(m['pos'][i])
                out.nor.append(m['nor'][i])
                out.uv.append(m['uv'][i])
            out.idx.append(remap[i])
    for x0, y0, x1, y1, uv, _, _ in PROFILE:
        if y0 or y1:
            continue
        for a, b in ((x0, x1), (-x1, -x0)):
            out.quad((a, 0.0, z1), (b, 0.0, z1), (b, 0.0, z0), (a, 0.0, z0), (0.0, 1.0, 0.0),
                     (uv[0] / 512, uv[1] / 512))
    write_glb(path, out, track_png, sampler=m['sampler'])


def lift(dy):
    return lambda p, n: ((p[0], p[1] + dy, p[2]), n)


def make_finish(m):
    """Peça da largada: a linha de largada e o arco (redondo, fino, apoiado
    no topo dos muros) em cima dela. Do modelo original ficam o piso e o muro; o grid vai em track-marks.glb."""
    out = Mesh()
    white = (WHITE[0] / 512, WHITE[1] / 512)
    keep = Mesh()
    keep.pos, keep.nor, keep.uv = m['pos'], m['nor'], m['uv']
    for t in range(0, len(m['idx']), 3):
        tri = m['idx'][t:t + 3]
        v = [m['pos'][i] for i in tri]
        arch = any(p[1] > 0.8 or abs(p[0]) > 5.01 for p in v) or \
            (max(p[1] for p in v) > 0.8 and min(abs(p[0]) for p in v) > 4)
        marks = all(0.005 < p[1] < 0.05 and abs(p[0]) < 3 for p in v)
        if not arch and not marks:
            keep.idx += tri
    out.add_mesh(vars(keep), lift(0))
    y, (a, b) = 0.012, FINISH_LINE
    out.quad((-4.1, y, b), (4.1, y, b), (4.1, y, a), (-4.1, y, a), (0.0, 1.0, 0.0), white)

    # arco: meio círculo com o centro na altura do topo do muro, da mesma espessura que ele (4,6 a 4,9)
    r0, r1, base, z = 4.6, 4.9, 0.74, (a + b) / 2
    n, w, e = 48, ARCH_DEPTH / 2, 0.07
    section = [(r0, -w), (r0, w), (r1 - e, w), (r1, w - e), (r1, e - w), (r1 - e, -w)]  # (raio, z)

    def color(t):
        """Verde nos pés e no topo, amarelo no meio de cada lado, como no modelo original."""
        t = min(t, 1 - t) * 180
        return 371 - 1.6 * t if t < 30 else 490 - 2.9 * (t - 30) if t < 60 else 289 - 0.6 * (t - 60)

    for i in range(n):
        ta, tb = math.pi * i / n, math.pi * (i + 1) / n
        uv = (368 / 512, color((i + 0.5) / n) / 512)
        for (ra, za), (rb, zb) in zip(section, section[1:] + section[:1]):
            nr, nz = zb - za, ra - rb  # normal da face no plano (raio, z), para fora
            k = math.hypot(nr, nz)
            nr, nz = -nr / k, -nz / k
            if (ra + rb) / 2 > r0 + 0.01:
                mr, mz = (ra + rb) / 2 - (r0 + r1) / 2, (za + zb) / 2
                if nr * mr + nz * mz < 0:
                    nr, nz = -nr, -nz
            else:
                nr, nz = -1.0, 0.0
            start = len(out.pos)
            for t, r, zz in ((ta, ra, za), (tb, ra, za), (tb, rb, zb), (ta, rb, zb)):
                out.pos.append((r * math.cos(t), base + r * math.sin(t), z + zz))
                out.nor.append((nr * math.cos(t), nr * math.sin(t), nz))
                out.uv.append(uv)
            # sentido do triângulo conforme a normal
            p, q, s = (out.pos[start + j] for j in range(3))
            u, v = [q[j] - p[j] for j in range(3)], [s[j] - p[j] for j in range(3)]
            c = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
            f = sum(x * y_ for x, y_ in zip(c, out.nor[start])) > 0
            out.idx += [start, start + 1, start + 2, start, start + 2, start + 3] if f else \
                [start, start + 2, start + 1, start, start + 3, start + 2]
    return vars(out)


def make_track_pieces(track_png):
    gray = (140 / 512, 450 / 512)  # cinza liso da paleta (concreto)
    half = 4.995
    sampler = read_glb(A + 'models/track/' + 'track-straight.glb')['sampler']

    def concrete(_name):
        return gray

    for name, src in (('straight', 'track-straight'), ('finish', 'track-finish')):
        m = read_glb(A + 'models/track/' + src + '.glb')
        out = Mesh()
        out.add_mesh(make_finish(m) if name == 'finish' else m, lift(ELEV))
        # bloco de apoio sob a peça elevada
        out.box(-half, -0.4, -half, half, ELEV - 0.03, half, concrete, top=False, bottom=False)
        write_glb(A + 'models/track/' + f'track-{name}-high.glb', out, track_png, sampler=sampler)


# --------------------------------------------------------------------------- curvas

# Perfil da pista, tirado de track-straight.glb (metade de x >= 0; a outra metade é espelhada).
# Cada face: (x0, y0, x1, y1, uv0, uv1, normal 2D (nx, ny)); uv em pixels da paleta 512x512.
ASPHALT = (112, 499)
WHITE = (336, 448)  # branco liso da paleta (255, 255, 255, opaco)
ROAD_EDGE = 4.5  # beira do asfalto
PROFILE = [
    (0.0, 0.0, 3.0, 0.0, ASPHALT, ASPHALT, (0, 1)),
    (3.0, 0.0, 4.1, 0.0, ASPHALT, ASPHALT, (0, 1)),
    (4.1, 0.0, 4.4, 0.0, WHITE, WHITE, (0, 1)),                         # linha lateral, junto da beira
    (4.4, 0.0, 4.5, 0.0, ASPHALT, ASPHALT, (0, 1)),
    (4.5, 0.0, 4.6, 0.75, (304, 499), (304, 397), (-0.85, 0.5)),      # muro
    (4.6, 0.75, 4.9, 0.75, (304, 397), (304, 397), (0, 1)),
    (4.9, 0.75, 5.0, 0.0, (304, 397), (304, 499), (0.99, 0.13)),
]
GRAY = (140, 450)
FINISH_LINE = (3.5, 3.9)  # linha de largada na peça, logo à frente do grid (FINISH_LINE em src/Track.ts é o meio dela)
PIT_LINE = 8.0  # quanto as linhas de entrada e saída dos boxes seguem pela pista principal
ARCH_DEPTH = 1.4  # comprimento do arco da largada ao longo da pista
# Zebras (make_kerbs): as listras se repetem nesta ordem (branca, amarela, verde)
KERB_COLORS = [WHITE, (208, 320), (368, 371)]
KERB_STRIPE = 1.25  # comprimento de cada listra, medido no meio da zebra (quase: cabe um número inteiro)
KERB_STEP = 0.25  # passo ao longo da pista (curvas e afinamento redondos)
KERB_LIFT = 0.025  # um fio acima do piso (e da base das barreiras ao lado das rampas)
KERB_UNDER = 0.06  # entra um pouco sobre a beira do asfalto (sem fresta)
KERB_SKIRT = 0.08  # saia na beira de fora, até abaixo do chão


def curve_module(R, high):
    """Módulo de curva para a esquerda (centro em +X): entra na origem rumo a +Z e gira CURVE_STEP."""
    a = math.radians(CURVE_STEP)
    dy = ELEV if high else 0.0
    out = Mesh()

    def at(t, x, y):
        phi = a * t
        return (R - (R - x) * math.cos(phi), y + dy, (R - x) * math.sin(phi))

    def nrm(t, nx, ny):
        phi = a * t
        return (nx * math.cos(phi), ny, -nx * math.sin(phi))

    for side in (1, -1):
        for x0, y0, x1, y1, uv0, uv1, (nx, ny) in PROFILE:
            if x0 == 0.0 and side < 0:
                x0s, x1s = 0.0, -x1
            else:
                x0s, x1s = side * x0, side * x1
            nxs = side * nx
            r_out = R + max(abs(x0s), abs(x1s))
            # subdivisões: passos de no máximo 0,6 no lado de fora
            steps = max(2, int(math.ceil(r_out * a / 0.6)))
            ts = [j / steps for j in range(steps + 1)]
            for j in range(len(ts) - 1):
                t0, t1 = ts[j], ts[j + 1]
                u0, u1 = (uv0[0] / 512, uv0[1] / 512), (uv1[0] / 512, uv1[1] / 512)
                p = [at(t0, x0s, y0), at(t0, x1s, y1), at(t1, x1s, y1), at(t1, x0s, y0)]
                uvs = [u0, u1, u1, u0]
                base = len(out.pos)
                for q, (tt, uu) in zip(p, ((t0, u0), (t0, u1), (t1, u1), (t1, u0))):
                    out.pos.append(q)
                    out.nor.append(nrm(tt, nxs, ny))
                    out.uv.append(uu)
                if side > 0:
                    out.idx += [base, base + 2, base + 1, base, base + 3, base + 2]
                else:
                    out.idx += [base, base + 1, base + 2, base, base + 2, base + 3]
        if high:
            # parede de concreto embaixo do muro, do chão até o tabuleiro
            xs = side * 5.0
            steps = max(2, int(math.ceil((R + 5) * a / 1.0)))
            for j in range(steps):
                t0, t1 = j / steps, (j + 1) / steps
                p = [at(t0, xs, -0.4 - dy), at(t1, xs, -0.4 - dy), at(t1, xs, -0.03), at(t0, xs, -0.03)]
                base = len(out.pos)
                for q, tt in zip(p, (t0, t1, t1, t0)):
                    out.pos.append(q)
                    out.nor.append(nrm(tt, side, 0))
                    out.uv.append((GRAY[0] / 512, GRAY[1] / 512))
                out.idx += [base, base + 1, base + 2, base, base + 2, base + 3]
    return out


def mirror(m):
    out = Mesh()
    out.pos = [(-p[0], p[1], p[2]) for p in m.pos]
    out.nor = [(-n[0], n[1], n[2]) for n in m.nor]
    out.uv = list(m.uv)
    for t in range(0, len(m.idx), 3):
        a, b, c = m.idx[t:t + 3]
        out.idx += [a, c, b]
    return out


def make_curves(track_png):
    sampler = read_glb(A + 'models/track/' + 'track-straight.glb')['sampler']
    for R in CURVE_RADII:
        for high in (False, True):
            left = curve_module(R, high)
            suffix = '-high' if high else ''
            write_glb(A + 'models/track/' + f'track-curve-r{R}-l{suffix}.glb', left, track_png, sampler=sampler)
            write_glb(A + 'models/track/' + f'track-curve-r{R}-r{suffix}.glb', mirror(left), track_png, sampler=sampler)


# --------------------------------------------------------------------------- rampas

def ramp_height(t, up):
    """Altura arredondada (cosseno): começa e termina na horizontal."""
    k = (1 - math.cos(math.pi * t)) / 2
    return ELEV * (k if up else 1 - k)


def ramp_slope(t, up, length):
    d = ELEV * math.pi * math.sin(math.pi * t) / (2 * length)
    return d if up else -d


def path_at(parts, s):
    """Posição (x, z) e direção (rad) a uma distância s da entrada, para retas e curvas encadeadas."""
    x = z = yaw = 0.0
    for p in parts:
        if p['piece'] == 'curve':
            sign = 1 if p['turn'] > 0 else -1
            R = p['radius']
            length = R * math.radians(abs(p['turn']))
        else:
            length = p['length']
        u = min(s, length)
        if p['piece'] == 'curve':
            cx, cz = x + sign * R * math.cos(yaw), z - sign * R * math.sin(yaw)
            ny = yaw + sign * u / R
            px, pz = cx - sign * R * math.cos(ny), cz + sign * R * math.sin(ny)
        else:
            ny = yaw
            px, pz = x + math.sin(yaw) * u, z + math.cos(yaw) * u
        if s <= length + 1e-9:
            return px, pz, ny
        s -= length
        x, z, yaw = px, pz, ny
    return x, z, yaw


def ramp_run(parts, up, open_at=None, s_start=0.0):
    """Rampa sobre um trecho de retas e curvas, com o perfil da pista e base de concreto.

    open_at(lado, s): sem muro naquele lado e ponto (s = distância desde a largada, como em
    src/barriers.json); a grama da área de escape sobe junto e cobre a base de concreto."""
    total = sum(p['length'] if p['piece'] == 'straight' else p['radius'] * math.radians(abs(p['turn']))
                for p in parts)
    cuts = [0.0]
    acc = 0.0
    for p in parts:
        acc += p['length'] if p['piece'] == 'straight' else p['radius'] * math.radians(abs(p['turn']))
        cuts.append(acc / total)
    # subdivisões: nas retas basta um passo longo (a altura muda devagar); nas curvas, ~0,8 do lado de fora
    grid = []
    for p, c0, c1 in zip(parts, cuts, cuts[1:]):
        if p['piece'] == 'curve':
            n = int(math.ceil((p['radius'] + 5) * math.radians(abs(p['turn'])) / 0.8))
        else:
            n = int(math.ceil(p['length'] / 2.0))
        grid += [c0 + (c1 - c0) * j / max(1, n) for j in range(max(1, n) + 1)]
    ts = sorted(set(round(e, 9) for e in grid + cuts))

    def frame(t):
        x, z, yaw = path_at(parts, t * total)
        h = ramp_height(t, up)
        dh = ramp_slope(t, up, total)
        T = (math.sin(yaw), dh, math.cos(yaw))
        L = (math.cos(yaw), 0.0, -math.sin(yaw))
        U = (T[1] * L[2] - T[2] * L[1], T[2] * L[0] - T[0] * L[2], T[0] * L[1] - T[1] * L[0])
        lu = math.sqrt(sum(c * c for c in U))
        return x, z, h, L, (U[0] / lu, U[1] / lu, U[2] / lu)

    frames = {t: frame(t) for t in ts}
    out = Mesh()

    def at(t, lx, ly):
        x, z, h, L, _ = frames[t]
        return (x + lx * L[0], ly + h, z + lx * L[2])

    def nrm(t, nx, ny):
        _, _, _, L, U = frames[t]
        return tuple(nx * L[i] + ny * U[i] for i in range(3))

    for side in (1, -1):
        for x0, y0, x1, y1, uv0, uv1, (nx, ny) in PROFILE:
            x0s, x1s = (0.0, -x1) if (x0 == 0.0 and side < 0) else (side * x0, side * x1)
            for j in range(len(ts) - 1):
                t0, t1 = ts[j], ts[j + 1]
                if open_at and x0 >= 4.5 and open_at(side, s_start + (t0 + t1) / 2 * total):
                    continue  # muro tirado (área de escape)
                u0, u1 = (uv0[0] / 512, uv0[1] / 512), (uv1[0] / 512, uv1[1] / 512)
                p = [at(t0, x0s, y0), at(t0, x1s, y1), at(t1, x1s, y1), at(t1, x0s, y0)]
                base = len(out.pos)
                for q, (tt, uu) in zip(p, ((t0, u0), (t0, u1), (t1, u1), (t1, u0))):
                    out.pos.append(q)
                    out.nor.append(nrm(tt, side * nx, ny))
                    out.uv.append(uu)
                out.idx += [base, base + 2, base + 1, base, base + 3, base + 2] if side > 0 else \
                    [base, base + 1, base + 2, base, base + 2, base + 3]
        # parede de concreto do chão até o tabuleiro
        for j in range(len(ts) - 1):
            t0, t1 = ts[j], ts[j + 1]
            x0_, z0_, h0, L0, _ = frames[t0]
            x1_, z1_, h1, L1, _ = frames[t1]
            if max(h0, h1) < 0.05:
                continue
            xs = side * 5.0
            p = [(x0_ + xs * L0[0], -0.4, z0_ + xs * L0[2]), (x1_ + xs * L1[0], -0.4, z1_ + xs * L1[2]),
                 (x1_ + xs * L1[0], h1 - 0.03, z1_ + xs * L1[2]), (x0_ + xs * L0[0], h0 - 0.03, z0_ + xs * L0[2])]
            base = len(out.pos)
            for q, L in zip(p, (L0, L1, L1, L0)):
                out.pos.append(q)
                out.nor.append((side * L[0], 0.0, side * L[2]))
                out.uv.append((GRAY[0] / 512, GRAY[1] / 512))
            out.idx += [base, base + 1, base + 2, base, base + 2, base + 3]
    return out


def ramp_runs(pieces):
    """Trechos seguidos de peças com "slope" (o laço pode dar a volta no fim da lista), com a
    distância da largada até o começo de cada um."""
    n = len(pieces)
    starts = []
    acc = 0.0
    for p in pieces:
        starts.append(acc)
        acc += p['length'] if p['piece'] == 'straight' else (
            p['radius'] * math.radians(abs(p['turn'])) if p['piece'] == 'curve' else 10.0)
    first = next(i for i in range(n) if not pieces[i].get('slope'))
    runs = []
    cur = None
    for k in range(n):
        i = (first + k) % n
        p = pieces[i]
        if p.get('slope') and cur and cur[0] == p['slope']:
            cur[1].append(p)
        elif p.get('slope'):
            cur = (p['slope'], [p], starts[i])
            runs.append(cur)
        else:
            cur = None
    return runs


def make_ramps(track_png):
    sampler = read_glb(A + 'models/track/' + 'track-straight.glb')['sampler']
    track = json.load(open('src/track.json'))
    runs = json.load(open('src/barriers.json'))['open']

    def open_at(side, s):
        return any(r['side'] == side and r['from'] <= s < r['to'] for r in runs)

    count = {}
    for slope, parts, s_start in ramp_runs(track['pieces']):
        count[slope] = count.get(slope, 0) + 1
        name = f'track-ramp-{slope}' + (f'-{count[slope]}' if count[slope] > 1 else '')
        write_glb(A + 'models/track/' + name + '.glb', ramp_run(parts, slope == 'up', open_at, s_start), track_png, sampler=sampler)


# --------------------------------------------------------------------------- áreas de escape

WALL_IN = 4.49  # o muro ocupa de 4,5 a 5,0 do eixo


def strip_walls(m, lateral, sides):
    """Tira os triângulos do muro dos lados pedidos (+1 = esquerda de quem dirige = +X local)."""
    out = Mesh()
    out.pos, out.nor, out.uv = list(m.pos), list(m.nor), list(m.uv)
    lat = [lateral(p) for p in m.pos]
    for t in range(0, len(m.idx), 3):
        tri = m.idx[t:t + 3]
        if any(all(side * lat[i] >= WALL_IN for i in tri) for side in sides):
            continue
        out.idx += tri
    return out


def open_variants_needed():
    """Modelos sem muro que a pista usa, como em src/Track.ts: {chave base: {sufixos}}."""
    import sys
    sys.path.insert(0, 'tools')
    from design_barriers import layout
    track = json.load(open('src/track.json'))
    runs = json.load(open('src/barriers.json'))['open']
    need = {}
    for p in layout(track):
        mid = p['s0'] + p['length'] / 2
        left = any(r['side'] == 1 and r['from'] <= mid < r['to'] for r in runs)
        right = any(r['side'] == -1 and r['from'] <= mid < r['to'] for r in runs)
        if p['slope'] or p['kind'] == 'finish' or not (left or right):
            continue
        key = 'track-straight' + '-high' * p['high'] if p['kind'] == 'straight' else \
            f"track-curve-r{p['radius']}-{'l' if p['sign'] > 0 else 'r'}"
        need.setdefault(key, set()).add('l' * left + 'r' * right)
    return need


def make_open_pieces(track_png):
    sampler = read_glb(A + 'models/track/' + 'track-straight.glb')['sampler']
    for key, variants in sorted(open_variants_needed().items()):
        if key.startswith('track-straight'):
            src = Mesh()
            src.add_mesh(read_glb(A + 'models/track/' + 'track-straight.glb'), lambda p, n: (p, n))
            lateral = lambda p: p[0]  # noqa: E731
        else:
            R = int(key.split('-r')[1].split('-')[0])
            left = curve_module(R, False)
            if key.endswith('-l'):
                src = left
                lateral = lambda p, R=R: R - math.hypot(p[0] - R, p[2])  # noqa: E731
            else:
                src = mirror(left)
                lateral = lambda p, R=R: math.hypot(p[0] + R, p[2]) - R  # noqa: E731
        for v in sorted(variants):
            sides = [s for c, s in (('l', 1), ('r', -1)) if c in v]
            out = strip_walls(src, lateral, sides)
            if key.endswith('-high'):  # entrada dos boxes: a mesma peça, elevada
                low, out = out, Mesh()
                out.add_mesh(vars(low), lift(ELEV))
                gray = (GRAY[0] / 512, GRAY[1] / 512)
                # do lado aberto o asfalto dos boxes passa por cima: a saia fica recuada, senão a borda dela vaza
                out.box(-4.995, -0.4, -4.995, 4.0, ELEV - 0.3, 4.995, lambda _n: gray, top=False, bottom=False)
            write_glb(A + 'models/track/' + f'{key}-open-{v}.glb', out, track_png, sampler=sampler)


def make_barriers(track_png):
    """Barreiras das áreas de escape: o perfil do muro da pista (meia largura 0,25, altura 0,75) ao
    longo de cada linha. Onde a grama ao lado sobe com a rampa (altura h), o muro fica sobre uma
    base de concreto que desce até o chão."""
    sampler = read_glb(A + 'models/track/' + 'track-straight.glb')['sampler']
    walls = json.load(open('src/barriers.json'))['walls'] + json.load(open('src/pit.json'))['walls']
    # perfil: (deslocamento lateral, altura acima da grama, uv em pixels); a base fica um pouco abaixo
    prof = [(-0.25, -0.1, (304, 499)), (-0.15, 0.75, (304, 397)), (0.15, 0.75, (304, 397)), (0.25, -0.1, (304, 499))]
    gray = (GRAY[0] / 512, GRAY[1] / 512)
    out = Mesh()
    for line in walls:
        pts = [(p[0], p[1]) for p in line]
        hs = [p[2] if len(p) > 2 else 0.0 for p in line]
        n = len(pts)
        dirs = []
        for a, b in zip(pts, pts[1:]):
            dx, dz = b[0] - a[0], b[1] - a[1]
            d = math.hypot(dx, dz) or 1e-9
            dirs.append((dx / d, dz / d))
        # lado (+X local da linha) em cada vértice, com esquadria nas dobras
        sides = []
        for i in range(n):
            d0 = dirs[max(0, i - 1)]
            d1 = dirs[min(len(dirs) - 1, i)]
            l0, l1 = (d0[1], -d0[0]), (d1[1], -d1[0])
            mx, mz = l0[0] + l1[0], l0[1] + l1[1]
            ml = math.hypot(mx, mz) or 1e-9
            mx, mz = mx / ml, mz / ml
            k = 1 / max(0.5, mx * l1[0] + mz * l1[1])
            sides.append((mx * k, mz * k))
        for i in range(n - 1):
            (ax, az), (bx, bz) = pts[i], pts[i + 1]
            ha, hb = hs[i], hs[i + 1]
            sa, sb = sides[i], sides[i + 1]
            lx, lz = dirs[i][1], -dirs[i][0]
            for (o0, y0, u0), (o1, y1, u1) in zip(prof, prof[1:]):
                # normal da face: perpendicular ao trecho do perfil
                ny, nl = o1 - o0, -(y1 - y0)
                nn = math.hypot(ny, nl)
                nrm = (lx * nl / nn, ny / nn, lz * nl / nn)
                p = [(ax + sa[0] * o0, y0 + ha, az + sa[1] * o0), (bx + sb[0] * o0, y0 + hb, bz + sb[1] * o0),
                     (bx + sb[0] * o1, y1 + hb, bz + sb[1] * o1), (ax + sa[0] * o1, y1 + ha, az + sa[1] * o1)]
                uv = [(u0[0] / 512, u0[1] / 512), (u0[0] / 512, u0[1] / 512),
                      (u1[0] / 512, u1[1] / 512), (u1[0] / 512, u1[1] / 512)]
                out.quad(*p, nrm, uv)
            if max(ha, hb) > 0.02:
                # base de concreto dos dois lados, do chão até o pé do muro, um pouco mais larga que
                # ele: esconde a borda da grama, que vai até o meio da barreira
                for o in (-0.5, 0.5):
                    sg = 1 if o > 0 else -1
                    out.quad((ax + sa[0] * o, -0.1, az + sa[1] * o), (bx + sb[0] * o, -0.1, bz + sb[1] * o),
                             (bx + sb[0] * o, hb - 0.1, bz + sb[1] * o), (ax + sa[0] * o, ha - 0.1, az + sa[1] * o),
                             (lx * sg, 0.0, lz * sg), gray)
                    o2 = 0.25 * sg
                    out.quad((ax + sa[0] * o, ha - 0.1, az + sa[1] * o), (bx + sb[0] * o, hb - 0.1, bz + sb[1] * o),
                             (bx + sb[0] * o2, hb - 0.1, bz + sb[1] * o2), (ax + sa[0] * o2, ha - 0.1, az + sa[1] * o2),
                             (0.0, 1.0, 0.0), gray)
        # tampas nas pontas
        for i, sgn in ((0, -1), (n - 1, 1)):
            (x, z), (sx, sz), h = pts[i], sides[i], hs[i]
            d = dirs[0] if i == 0 else dirs[-1]
            nrm = (d[0] * sgn, 0.0, d[1] * sgn)
            ring = [(x + sx * o, y + h, z + sz * o) for o, y, _ in prof]
            quads = [ring]
            if h > 0.02:
                quads.append([(x - sx * 0.5, -0.1, z - sz * 0.5), (x - sx * 0.5, h - 0.1, z - sz * 0.5),
                              (x + sx * 0.5, h - 0.1, z + sz * 0.5), (x + sx * 0.5, -0.1, z + sz * 0.5)])
            for q in quads:
                if sgn < 0:
                    q = q[::-1]
                out.quad(q[0], q[1], q[2], q[3], nrm, gray)
    write_glb(A + 'models/track/' + 'track-barriers.glb', out, track_png, sampler=sampler)


def make_kerbs(track_png):
    """Zebras de src/barriers.json ('kerbs'): faixas listradas (branco, amarelo e verde) do lado de fora da
    beira do asfalto, num modelo só em coordenadas absolutas (como as barreiras).

    Cada zebra vai de 'from' a 'to' (distância desde a largada) e tem 'width' de largura a partir de
    'edge' (a beira do asfalto). No começo ela cresce ao longo de 'taperIn' e no fim diminui ao longo
    de 'taperOut', na mesma curva suave (smoothstep) com que a barreira se afasta dela. Fica na altura do piso da pista (ou da grama elevada ao lado, se for
    mais alta), um fio acima dele, com uma saia na beira de fora até um pouco abaixo do chão.
    """
    import sys
    sys.path.insert(0, 'tools')
    from design_barriers import layout, point_on, deck_heights, height_at
    data = json.load(open('src/barriers.json'))
    kerbs = data.get('kerbs') or []
    out = Mesh()
    if kerbs:
        placed = layout(json.load(open('src/track.json')))
        deck_heights(placed)
        total = sum(p['length'] for p in placed)
        grass = terrain_grid('terrain')

        def grass_h(x, z):
            if not grass:
                return 0.0
            nodes, x0, z0, step = grass
            fx, fz = (x - x0) / step, (z - z0) / step
            ix, iz = math.floor(fx), math.floor(fz)
            u, v = fx - ix, fz - iz
            h = [[nodes.get((ix + a, iz + b), 0.0) for a in (0, 1)] for b in (0, 1)]
            return (h[0][0] * (1 - u) + h[0][1] * u) * (1 - v) + (h[1][0] * (1 - u) + h[1][1] * u) * v

        def at(s):
            s %= total
            p = next((q for q in placed if q['s0'] <= s < q['s0'] + q['length']), placed[-1])
            u = s - p['s0']
            x, z, yaw = point_on(p, u)
            return x, z, yaw, height_at(p, u)

        def oriented(p, n):
            """Põe os 4 pontos no sentido anti-horário visto do lado da normal."""
            a = [p[1][i] - p[0][i] for i in range(3)]
            b = [p[2][i] - p[0][i] for i in range(3)]
            c = (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
            return p if c[0] * n[0] + c[1] * n[1] + c[2] * n[2] >= 0 else p[::-1]

        for kb in kerbs:
            side, a, b = kb['side'], kb['from'], kb['to']
            width, edge = kb['width'], kb['edge']
            t_in, t_out = kb.get('taperIn', kb.get('taper', 3.0)), kb.get('taperOut', kb.get('taper', 3.0))
            n = max(2, math.ceil((b - a) / KERB_STEP))
            def section(s):
                t = max(0.0, min(1.0, (s - a) / t_in, (b - s) / t_out))
                w = width * t * t * (3 - 2 * t)
                x, z, yaw, h = at(s)
                lx, lz = math.cos(yaw) * side, -math.sin(yaw) * side
                xi, zi = x + lx * (edge - KERB_UNDER), z + lz * (edge - KERB_UNDER)
                xo, zo = x + lx * (edge + w), z + lz * (edge + w)
                y = max(h, grass_h(xi, zi), grass_h(xo, zo)) + KERB_LIFT
                return (xi, y, zi), (xo, y, zo), (lx, 0.0, lz), w

            # as listras são medidas no meio da zebra, não no eixo da pista: por dentro de uma curva o
            # caminho dela é bem mais curto (e por fora, mais longo), e as listras sairiam desiguais
            grid = [a + (b - a) * j / n for j in range(n + 1)]
            mids = [((i[0] + o[0]) / 2, (i[2] + o[2]) / 2) for i, o, _, _ in map(section, grid)]
            along = [0.0]
            for m0, m1 in zip(mids, mids[1:]):
                along.append(along[-1] + math.dist(m0, m1))
            # número inteiro de listras, para a última não sair cortada
            count = max(1, round(along[-1] / KERB_STRIPE))
            stripe = along[-1] / count
            cuts = []  # (s, listra que começa ou continua ali)
            k = 0
            for j in range(n):
                cuts.append((grid[j], k))
                while k + 1 < count and (k + 1) * stripe < along[j + 1]:
                    k += 1
                    t = (k * stripe - along[j]) / (along[j + 1] - along[j])
                    cuts.append((grid[j] + (grid[j + 1] - grid[j]) * t, k))
            cuts.append((b, k))

            for (s0, k0), (s1, _) in zip(cuts, cuts[1:]):
                if s1 - s0 < 1e-6:
                    continue
                color = KERB_COLORS[k0 % len(KERB_COLORS)]
                uv = (color[0] / 512, color[1] / 512)
                i0, o0, l0, w0 = section(s0)
                i1, o1, l1, w1 = section(s1)
                out.quad(*oriented([i0, i1, o1, o0], (0, 1, 0)), (0.0, 1.0, 0.0), uv)
                if max(w0, w1) > 1e-3:
                    d0 = (o0[0], o0[1] - KERB_SKIRT, o0[2])
                    d1 = (o1[0], o1[1] - KERB_SKIRT, o1[2])
                    nl = ((l0[0] + l1[0]) / 2, 0.0, (l0[2] + l1[2]) / 2)
                    out.quad(*oriented([o0, o1, d1, d0], nl), nl, uv)
    sampler = read_glb(A + 'models/track/' + 'track-straight.glb')['sampler']
    write_glb(A + 'models/track/' + 'track-kerbs.glb', out, track_png, sampler=sampler)
    print(f'track-kerbs.glb: {len(kerbs)} zebras, {len(out.pos)} vértices')


def make_pit(track_png):
    """Asfalto da pista dos boxes, com as linhas laterais, e o piso de concreto do pátio (src/pit.json).

    Vértices na altura do piso acima do chão: o jogo soma o relevo (applyTerrain)."""
    import sys
    sys.path.insert(0, 'tools')
    import numpy as np
    from design_pit import HALF, Pit, terrain_fn, drop
    pit = Pit(json.load(open('src/track.json')))
    terr = terrain_fn()
    out = Mesh()

    def uv(c):
        return (c[0] / 512, c[1] / 512)

    def strip(rows, color):
        """Faixa entre fileiras de pontos (x, z, s), da direita para a esquerda."""
        base = len(out.pos)
        flat = np.array([p for r in rows for p in r])
        h = (ELEV - terr(flat[:, 0], flat[:, 1])) * (1 - drop(flat[:, 2], pit.bend0))
        for (x, z, _), y in zip(flat, h):
            out.pos.append((float(x), float(y), float(z)))
            out.nor.append((0.0, 1.0, 0.0))
            out.uv.append(uv(color))
        n = len(rows[0])
        for i in range(len(rows) - 1):
            for j in range(n - 1):
                a, b = base + i * n + j, base + (i + 1) * n + j
                out.idx += [a, b, a + 1, a + 1, b, b + 1]

    steps = np.linspace(0, pit.length, math.ceil(pit.length / 0.5) + 1)
    # nas bocas, a pista dos boxes começa na beira do asfalto da principal
    cut = []
    for s in steps:
        lats = np.linspace(-HALF, HALF, 61)
        inside = [v for v in lats if (s < 60 or s > pit.gore - 12) and abs(pit.main_lat(np.array(pit.side(s, v)))[0]) < 4.49]
        cut.append(max(inside, default=-HALF))

    def band(a, b, color, cols, part=slice(None)):
        rows = []
        for s, c in zip(steps[part], cut[part]):
            lo, hi = max(a, c), max(b, c)
            rows.append([(*pit.side(s, lo + (hi - lo) * j / cols), s) for j in range(cols + 1)])
        strip(rows, color)

    # na entrada, o asfalto também fecha a fresta até a pista principal, até o muro separar as duas
    gap = [abs(pit.main_lat(np.array(pit.side(s, -HALF)))[0]) - 4.49 if s < 45 else 0 for s in steps]
    strip([[(*pit.side(s, -HALF - max(0.0, g)), s), (*pit.side(s, -HALF), s)] for s, g in zip(steps, gap) if s < 45], ASPHALT)
    band(-HALF, -HALF + 0.1, ASPHALT, 1)
    # perto das bocas quem pinta as linhas é make_marks: ali estas faixas ficam da cor do asfalto
    lone = [abs(pit.main_lat(np.array(pit.side(s, -HALF + 0.1)))[0]) >= 4.6 for s in steps]
    first, last = lone.index(True), len(lone) - 1 - lone[::-1].index(True)

    def line(a, b):
        for i, j, color in ((0, first, ASPHALT), (first, last, WHITE), (last, len(steps) - 1, ASPHALT)):
            band(a, b, color, 1, slice(i, j + 1))

    line(-HALF + 0.1, -HALF + 0.35)
    band(-HALF + 0.35, HALF - 0.35, ASPHALT, 6)
    line(HALF - 0.35, HALF - 0.1)
    band(HALF - 0.1, HALF, ASPHALT, 1)
    # pátio: do asfalto até a barreira, com as bocas arredondadas como ela
    d0, d1, near, back = pit.yard
    lats = [pit.lat + HALF + 0.0] + [near + 3.0 * j / 8 for j in range(9)] + [back]
    rows = []
    for v in lats:
        u = min(3.0, max(0.0, v - near))
        e = 3.0 - math.sqrt(max(0.0, 9.0 - (3.0 - u) ** 2))
        ends = d0 - e, d1 + e
        rows.append([(*pit.at(ends[0] + (ends[1] - ends[0]) * j / 40, v), 0.0) for j in range(40, -1, -1)])
    strip(rows, GRAY)
    sampler = read_glb(A + 'models/track/' + 'track-straight.glb')['sampler']
    write_glb(A + 'models/track/track-pit.glb', out, track_png, sampler=sampler)


def make_marks(track_png):
    """Pintura por cima do asfalto: as vagas do grid e as linhas de entrada e saída dos boxes.

    Nas bocas, um remendo de asfalto cobre a linha lateral da principal: quem separa as duas pistas ali
    é a linha nova. Essas linhas continuam a linha direita da pista dos boxes, de onde ela encontra a principal até
    PIT_LINE unidades além de onde as duas ficam paralelas."""
    import sys
    sys.path.insert(0, 'tools')
    import numpy as np
    from design_pit import GRID_SLOT, HALF, MAIN_EDGE, Pit, left
    pit = Pit(json.load(open('src/track.json')))
    out = Mesh()
    white = (WHITE[0] / 512, WHITE[1] / 512)

    def on_main(p):
        """Altura do asfalto da pista principal (acima do chão) no ponto."""
        k = ((pit.main[:, :2] - p) ** 2).sum(1).argmin()
        return float(pit.main[k, 4])

    def paint(a, b, c, d, y=0.014, uv=white):
        out.quad(*((float(p[0]), on_main(p) + y, float(p[1])) for p in (a, b, c, d)), (0.0, 1.0, 0.0), uv)

    w, n, t = GRID_SLOT[0] / 2, GRID_SLOT[1] / 2, 0.3
    for c in pit.grid():
        for l0, l1, d0, d1 in ((-w, w, n - t, n), (-w, t - w, -n, n - t), (w - t, w, -n, n - t)):
            paint(*(c + pit.l * lat + pit.f * d for lat, d in ((l0, d0), (l0, d1), (l1, d1), (l1, d0))))

    inner, outer = -HALF + 0.1, -HALF + 0.35  # como em make_pit
    lat = MAIN_EDGE - HALF

    def beside(s, off, lat=lat):
        """Ponto ao lado da pista principal, na distância s."""
        m = pit.main
        q = [np.interp(s, m[:, 3], m[:, j]) for j in range(3)]
        return np.array(q[:2]) + left(q[2]) * (lat + off)

    def across(s, v0, v1, lo, hi):
        """Trecho da largura [v0, v1] da pista dos boxes que cai entre lo e hi do eixo da principal."""
        a, b = (abs(pit.main_lat(np.array(pit.side(s, v)))[0]) for v in (v0, v1))
        cut = [min(1.0, max(0.0, (h - a) / (b - a))) for h in (lo, hi)]
        return [v0 + (v1 - v0) * c for c in cut]

    def strip(rows, **kw):
        """Faixa entre pares de pontos (direita, esquerda), no sentido da pista."""
        for (a0, a1), (b0, b1) in zip(rows, rows[1:]):
            if max(np.hypot(*(a1 - a0)), np.hypot(*(b1 - b0))) > 1e-4:
                paint(b0, b1, a1, a0, **kw)

    def sides(s, v0, v1):
        return np.array(pit.side(s, v0)), np.array(pit.side(s, v1))

    ds, ext = 0.2, np.arange(0, PIT_LINE + 0.01, 0.5)
    near = [s for s in np.linspace(0, pit.length, math.ceil(pit.length / ds) + 1)
            if abs(pit.main_lat(np.array(pit.side(s, inner)))[0]) < 5.0]
    asphalt = (ASPHALT[0] / 512, ASPHALT[1] / 512)
    for ss in ([s for s in near if s < pit.length / 2], [s for s in near if s > pit.length / 2]):
        # a linha da principal some só entre as duas linhas dos boxes, e termina rente a elas
        # (o remendo passa da beira da principal e cobre também a emenda dos dois asfaltos)
        # a linha esquerda dos boxes vai até se fundir com a da principal, que é um pouco mais larga
        far = ss[-1] if ss[0] < pit.length / 2 else ss[0]
        end = ss[0] if ss[0] < pit.length / 2 else ss[-1]
        edge = [-outer - 0.05 * (far - s) / (far - end) for s in ss]
        strip([sides(s, *across(s, outer, e, 4.05, 5.1)) for s, e in zip(ss, edge)], y=0.007, uv=asphalt)
        strip([sides(s, e, -inner) for s, e in zip(ss, edge)])
        right = [sides(s, inner, outer) for s in ss]
        if ss[0] < pit.length / 2:
            right = [(beside(pit.in0 - e, inner), beside(pit.in0 - e, outer)) for e in ext[:0:-1]] + right
        else:
            right += [(beside(pit.out1 + e, inner), beside(pit.out1 + e, outer)) for e in ext[1:]]
        strip(right)
    sampler = read_glb(A + 'models/track/' + 'track-straight.glb')['sampler']
    write_glb(A + 'models/track/track-marks.glb', out, track_png, sampler=sampler)


def pit_grid():
    """Grade do chão dos boxes para o modelo: embaixo do asfalto e do pátio, um pouco mais baixa (os
    triângulos da grama não batem com os deles e apareceriam por cima)."""
    import numpy as np
    from design_pit import line_dist, signed
    pit = json.load(open('src/pit.json'))
    nodes, x0, z0, step = terrain_grid('terrain', 'src/pit.json')
    for ix, iz in pit['hidden']:
        nodes.pop((ix, iz), None)
    keys = list(nodes)
    X = x0 + np.array([k[0] for k in keys]) * step
    Z = z0 + np.array([k[1] for k in keys]) * step
    under = (line_dist(X, Z, pit['lane'])[0] < pit['halfWidth'] + 0.5) | (signed(X, Z, pit['yard']) < 0.2)
    return {k: nodes[k] - 0.08 * bool(u) for k, u in zip(keys, under)}, x0, z0, step


def terrain_grid(key='terrain', path='src/barriers.json'):
    """Grade de alturas de src/barriers.json ('terrain': grama das áreas de escape; 'plateau': chão
    elevado fora da pista): {(ix, iz): altura}, x0, z0, passo."""
    t = json.load(open(path)).get(key)
    if not t or not t['rows']:
        return None
    nodes = {}
    for iz, ix0, hs in t['rows']:
        for j, h in enumerate(hs):
            nodes[(ix0 + j, iz)] = h
    return nodes, t['x0'], t['z0'], t['step']


def nearest_on_lines(x, z, lines):
    """Ponto mais perto (e a distância) nas linhas [(x, z), ...]."""
    best = (math.inf, None)
    for line in lines:
        for a, b in zip(line, line[1:]):
            dx, dz = b[0] - a[0], b[1] - a[1]
            t = max(0.0, min(1.0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz or 1e-9)))
            q = (a[0] + dx * t, a[1] + dz * t)
            d = math.hypot(q[0] - x, q[1] - z)
            if d < best[0]:
                best = (d, q)
    return best


def height_mesh(g, skirt=False, snap=None, inner=True):
    """Malha sobre a grade de alturas, com a mesma cor do chão (0x328260 em src/racing.example.ts).
    skirt: nas beiras, uma parede da altura da grama até o chão (a beira do mapa não fica oca).
    snap: linhas das barreiras; os nós da beira da malha perto delas vão para o eixo da barreira, e a
    grama termina reta embaixo dela (sem degraus da grade aparecendo dos lados). inner=False: só os da
    beira."""
    nodes, x0, z0, step = g
    out = Mesh()
    index = {}

    def h(ix, iz):
        return nodes[(ix, iz)]

    quads = set()
    for (ix, iz) in nodes:
        quad = [(ix, iz), (ix + 1, iz), (ix + 1, iz + 1), (ix, iz + 1)]
        if all(q in nodes for q in quad) and max(h(*q) for q in quad) >= 0.005:
            quads.add((ix, iz))
    used = {}
    for (ix, iz) in quads:
        for q in ((ix, iz), (ix + 1, iz), (ix + 1, iz + 1), (ix, iz + 1)):
            used[q] = used.get(q, 0) + 1
    # só para escolher os nós que encostam numa barreira: perto de alguma linha
    near_lines = []
    if snap:
        xs_ = [x0 + ix * step for ix, _ in used]
        zs_ = [z0 + iz * step for _, iz in used]
        box = (min(xs_) - 2, min(zs_) - 2, max(xs_) + 2, max(zs_) + 2)
        near_lines = [ln for ln in snap if any(box[0] <= x <= box[2] and box[1] <= z <= box[3] for x, z in ln)]

    for (ix, iz) in used:
        hv = nodes[(ix, iz)]
        # normal pelas diferenças com os vizinhos
        hx0 = nodes.get((ix - 1, iz), hv)
        hx1 = nodes.get((ix + 1, iz), hv)
        hz0 = nodes.get((ix, iz - 1), hv)
        hz1 = nodes.get((ix, iz + 1), hv)
        nx, nz = -(hx1 - hx0) / (2 * step), -(hz1 - hz0) / (2 * step)
        nl = math.sqrt(nx * nx + 1 + nz * nz)
        px, pz = x0 + ix * step, z0 + iz * step
        if near_lines and (inner or used[(ix, iz)] < 4):
            # nós da beira e os que caem embaixo da barreira (mesmo os do meio da malha) vão para o eixo
            d, q = nearest_on_lines(px, pz, near_lines)
            if d < (max(1.6 * step, 1.15) if used[(ix, iz)] < 4 else 1.15):
                px, pz = q
        index[(ix, iz)] = len(out.pos)
        out.pos.append((px, hv, pz))
        out.nor.append((nx / nl, 1 / nl, nz / nl))
        out.uv.append((0.5, 0.5))
    for (ix, iz) in quads:
        a, b, c, d = (index[q] for q in ((ix, iz), (ix + 1, iz), (ix + 1, iz + 1), (ix, iz + 1)))
        # face para cima (x para a direita, z para baixo visto de cima)
        out.idx += [a, d, c, a, c, b]
    if skirt:
        # cada lado de quadrado sem vizinho do outro lado vira parede até o chão, virada para fora
        for (ix, iz) in quads:
            for (dx, dz), (p0, p1), nrm in (((0, -1), ((ix, iz), (ix + 1, iz)), (0, -1)),
                                            ((1, 0), ((ix + 1, iz), (ix + 1, iz + 1)), (1, 0)),
                                            ((0, 1), ((ix + 1, iz + 1), (ix, iz + 1)), (0, 1)),
                                            ((-1, 0), ((ix, iz + 1), (ix, iz)), (-1, 0))):
                if (ix + dx, iz + dz) in quads or max(h(*p0), h(*p1)) < 0.02:
                    continue
                base = len(out.pos)
                for q, top in ((p0, True), (p1, True), (p1, False), (p0, False)):
                    px, hv, pz = out.pos[index[q]]
                    out.pos.append((px, hv if top else -0.2, pz))
                    out.nor.append((nrm[0], 0.0, nrm[1]))
                    out.uv.append((0.5, 0.5))
                out.idx += [base, base + 1, base + 2, base, base + 2, base + 3]
    return out


def write_grass(name, mesh):
    im = Image.new('RGBA', (4, 4), (0x32, 0x82, 0x60, 255))
    write_glb(A + 'models/decoration/' + name + '.glb', mesh, png_bytes(im), rough=0.9,
              sampler={'magFilter': 9729, 'minFilter': 9729, 'wrapS': 33071, 'wrapT': 33071})


def make_terrain():
    """Grama das áreas de escape que sobe junto com a rampa, e o chão elevado fora da pista."""
    snap = [[(p[0], p[1]) for p in w] for w in json.load(open('src/barriers.json'))['walls']]
    snap += [[(p[0], p[1]) for p in w] for w in json.load(open('src/pit.json'))['walls']]
    g = terrain_grid('terrain')
    if g:
        write_grass('decoration-escape-terrain', height_mesh(g, snap=snap))
    g = terrain_grid('plateau')
    if g:
        write_grass('decoration-plateau', height_mesh(g, skirt=True, snap=snap))
    write_grass('decoration-pit-terrain', height_mesh(pit_grid(), snap=snap, inner=False))


# --------------------------------------------------------------------------- lago e prédio

def chaikin(pts, rounds=3):
    """Arredonda um polígono fechado."""
    for _ in range(rounds):
        out = []
        for i in range(len(pts)):
            (x0, z0), (x1, z1) = pts[i], pts[(i + 1) % len(pts)]
            out += [(0.75 * x0 + 0.25 * x1, 0.75 * z0 + 0.25 * z1), (0.25 * x0 + 0.75 * x1, 0.25 * z0 + 0.75 * z1)]
        pts = out
    return pts


def make_lake(name, outline, tex):
    """Lago em coordenadas absolutas (unidades do modelo): água lisa até o contorno, com borda."""
    pts = chaikin([(x * LAKE_SCALE, z * LAKE_SCALE) for x, z in outline])
    cx = sum(p[0] for p in pts) / len(pts)
    cz = sum(p[1] for p in pts) / len(pts)
    out = Mesh()
    water_y = 0.05
    tile = 6.0  # a textura da água repete a cada 6 unidades

    def wuv(x, z):
        return (x / tile, z / tile)

    # água (leque a partir do centro: os contornos são convexos o bastante)
    base = len(out.pos)
    out.pos.append((cx, water_y, cz))
    out.nor.append((0, 1, 0))
    out.uv.append(wuv(cx, cz))
    for x, z in pts:
        out.pos.append((x, water_y, z))
        out.nor.append((0, 1, 0))
        out.uv.append(wuv(x, z))
    n = len(pts)
    for i in range(n):
        out.idx += [base, base + 1 + (i + 1) % n, base + 1 + i]
    # borda até abaixo do chão, para não aparecer fresta
    for i in range(n):
        b0, b1 = pts[i], pts[(i + 1) % n]
        out.quad((b0[0], water_y, b0[1]), (b1[0], water_y, b1[1]), (b1[0], -0.4, b1[1]), (b0[0], -0.4, b0[1]),
                 (0, 1, 0), [wuv(*b0), wuv(*b1), wuv(*b1), wuv(*b0)])
    write_glb(A + 'models/decoration/' + f'decoration-lake-{name}.glb', out, tex, rough=0.25)


def make_building(name, spec, tex):
    """Prédio de src/scenery.json, com a frente em +z e a base em y = 0.

    A frente é uma fila de seções, cada uma saliente ou recuada; todas as medidas em unidades do
    modelo, com um andar (~3 m) de `floorHeight`.
    tower:      torre de concreto: corpo central mais alto, com o topo cego e um vão vertical escuro
                na frente, e uma ala recuada e mais baixa de cada lado.
    hotel:      cinco seções simétricas, a do meio recuada, com sacadas.
    """
    out = Mesh()
    w, d, fh = spec['width'], spec['depth'], spec['floorHeight']
    floors = spec['floors']
    h = floors * fh
    m = fh / 3  # um metro

    def solid(key):
        cx, cy = BUILDING_SOLIDS[key]
        return lambda _n: (cx / 512, cy / 512)

    def tile(key):
        x, y, tw, th = BUILDING_TILES[key]
        u0, u1, v0, v1 = x / 512, (x + tw) / 512, y / 512, (y + th) / 512
        return [(u0, v1), (u1, v1), (u1, v0), (u0, v0)]

    # largura, altura e peitoril de cada janela, em metros
    sizes = {'three': (3.2, 1.5, 0.85), 'two': (2.2, 1.5, 0.85), 'small': (1.0, 1.2, 1.1), 'door': (2.6, 2.25, 0.1)}

    def facade(ax, az, bx, bz, windows, floors=floors, slabs=True):
        """Detalhes da face que vai de a até b (da esquerda para a direita, vista de fora):
        a linha da laje (com `slabs`; sem, um peitoril sob cada janela) e, em cada andar, as
        janelas (tipo, posição de 0 a 1)."""
        length = math.hypot(bx - ax, bz - az)
        ux, uz = (bx - ax) / length, (bz - az) / length
        n = (-uz, 0, ux)

        def panel(s0, s1, y0, y1, off, uv):
            p = [(ax + ux * s + n[0] * off, y, az + uz * s + n[2] * off)
                 for s, y in ((s0, y0), (s1, y0), (s1, y1), (s0, y1))]
            out.quad(*p, n, uv)

        for k in range(floors):
            if k and slabs:
                panel(0, length, k * fh - 0.1 * m, k * fh + 0.1 * m, 0.05, solid('band')(''))
            for kind, at in windows:
                ww, wh, sill = (v * m for v in sizes[kind])
                y = k * fh + sill
                panel(at * length - ww / 2, at * length + ww / 2, y, y + wh, 0.08, tile(kind))
                if not slabs:
                    panel(at * length - ww / 2, at * length + ww / 2, y - 0.45 * m, y, 0.08, solid('band')(''))

    def save():
        write_glb(A + f'models/decoration/decoration-building-{name}.glb', out, tex, rough=0.8, glow=spec.get('glow', 0))

    if spec['style'] == 'tower':
        front, back = d / 2, -d / 2
        core, slot0, slot1 = 0.3 * w, -0.265 * w, -0.16 * w  # meia largura do corpo e os lados do vão
        deep = front - 2.4 * m  # fundo do vão
        wing0, wing1, wing_floors = back + 0.08 * d, back + 0.62 * d, floors - 1
        top, slot_top, wing_top = h + 3.2 * m, h + 0.6 * m, wing_floors * fh + 0.9 * m

        def block(x0, z0, x1, z1, y1, y0=0, key='wall', bottom=False):
            out.box(x0, y0, z0, x1, y1, z1, solid(key), top=False, bottom=bottom)

        def roof(x0, z0, x1, z1, y):
            """Platibanda (o alto das paredes) e o piso do telhado, um pouco abaixo dela."""
            e, low = 0.3 * m, y - 0.7 * m
            out.quad((x0, low, z1), (x1, low, z1), (x1, low, z0), (x0, low, z0), (0, 1, 0), solid('roof')(''))
            for a in ((x0, z0, x1, z0 + e), (x0, z1 - e, x1, z1), (x0, z0 + e, x0 + e, z1 - e), (x1 - e, z0 + e, x1, z1 - e)):
                out.box(a[0], low, a[1], a[2], y, a[3], solid('wall'), bottom=False)

        # corpo: atrás do vão, à direita dele, o pilar da quina e o topo cego por cima de tudo
        block(-core, back, slot1, deep, slot_top)
        block(slot1, back, core, front, slot_top)
        block(-core, deep, slot0, front, slot_top)
        block(-core, back, core, front, top, slot_top, bottom=True)
        roof(-core, back, core, front, top)
        # vão: forrado de escuro (os prédios não recebem sombra), com a laje de cada andar
        t = 0.04
        out.quad((slot0, 0, deep + t), (slot1, 0, deep + t), (slot1, slot_top, deep + t), (slot0, slot_top, deep + t),
                 (0, 0, 1), solid('dark')(''))
        for x, n in ((slot0 + t, 1), (slot1 - t, -1)):
            out.quad(*[(x, y, z) for y, z in ((0, front), (0, deep), (slot_top, deep), (slot_top, front))][::n],
                     (n, 0, 0), solid('dark')(''))
        for k in range(1, floors + 1):
            out.box(slot0, k * fh - 0.15 * m, deep, slot1, k * fh + 0.15 * m, front - 0.9 * m, solid('band'))
        facade(slot0, deep, slot1, deep, [('small', 0.5)], slabs=False)
        facade(slot1, front, core, front, [('small', 0.24), ('two', 0.7)], slabs=False)
        facade(core, back, -core, back, [('two', 0.2), ('small', 0.5), ('two', 0.8)], slabs=False)
        # laterais do corpo, à frente das alas
        for side, a, b in ((1, front, wing1), (-1, wing1, front)):
            facade(side * core, a, side * core, b, [('small', 0.3), ('small', 0.7)], slabs=False)

        for x0, x1 in ((-w / 2, -core), (core, w / 2)):
            block(x0, wing0, x1, wing1, wing_top)
            roof(x0, wing0, x1, wing1, wing_top)
            facade(x0, wing1, x1, wing1, [('small', 0.27), ('small', 0.73)], wing_floors, False)
            facade(x1, wing0, x0, wing0, [('small', 0.5)], wing_floors, False)
        side = [('small', 0.18), ('two', 0.5), ('small', 0.82)]
        facade(w / 2, wing1, w / 2, wing0, side, wing_floors, False)
        facade(-w / 2, wing0, -w / 2, wing1, side, wing_floors, False)

        # casa de máquinas e antenas
        y = top - 0.7 * m
        out.box(-3.5 * m, y, back + 3 * m, 2.5 * m, y + 2.6 * m, back + 8 * m, solid('band'), bottom=False)
        for x, z, tall in ((-1.5, 5, 6.5), (1.2, 6.5, 4.8)):
            out.box((x - 0.08) * m, y, back + (z - 0.08) * m, (x + 0.08) * m, y + tall * m, back + (z + 0.08) * m, solid('dark'))
        save()
        return

    # (largura relativa, saliência em metros, janela)
    sections = [(0.21, 0, 'three'), (0.18, 0.6, 'two'), (0.22, -1.3, 'door'), (0.18, 0.6, 'two'), (0.21, 0, 'three')]
    side = [('three', 0.28), ('small', 0.74)]

    x = -w / 2
    for k, (part, jut, window) in enumerate(sections):
        x0, x1, z1 = x, x + w * part, d / 2 + jut * m
        x = x1
        out.box(x0, 0, -d / 2, x1, h, z1, solid('wall'), bottom=False)
        facade(x0, z1, x1, z1, [(window, 0.5)])
        facade(x1, -d / 2, x0, -d / 2, [('two', 0.5)])
        # platibanda, com o piso do telhado dentro dela
        o, e = 0.2 * m, 0.25 * m
        left, right = (o if k == 0 else 0), (o if k == len(sections) - 1 else 0)
        out.box(x0 - left, h, -d / 2 - o, x1 + right, h + 0.6 * m, z1 + o, solid('wall'))
        rl, rr = x0 + (e if k == 0 else 0), x1 - (e if k == len(sections) - 1 else 0)
        y = h + 0.6 * m + 0.05
        out.quad((rl, y, z1 - e), (rr, y, z1 - e), (rr, y, -d / 2 + e), (rl, y, -d / 2 + e), (0, 1, 0), solid('roof')(''))

        if window == 'door':  # sacadas no recuo: laje, guarda-corpo e montantes
            zf = d / 2 + 0.15 * m
            for f in range(floors):
                y = f * fh
                out.box(x0, y - 0.1 * m, z1, x1, y + 0.1 * m, zf, solid('band'))
                out.box(x0, y + 1.0 * m, zf - 0.1 * m, x1, y + 1.1 * m, zf, solid('dark'))
                for i in range(9):
                    px_ = x0 + 0.05 * m + (x1 - x0 - 0.1 * m) * i / 8
                    out.box(px_ - 0.03 * m, y + 0.1 * m, zf - 0.08 * m, px_ + 0.03 * m, y + 1.0 * m, zf - 0.02 * m,
                            solid('dark'), top=False, bottom=False)

    facade(w / 2, d / 2, w / 2, -d / 2, [(t, 1 - a) for t, a in side])
    facade(-w / 2, -d / 2, -w / 2, d / 2, side)

    # casa de máquinas no telhado, no meio, como as sacadas
    cx, cz, y = 0, -d * 0.18, h + 0.6 * m
    out.box(cx - 2 * m, y, cz - 1.5 * m, cx + 2 * m, y + 2.2 * m, cz + 1.5 * m, solid('wall'), bottom=False)
    out.box(cx - 2.2 * m, y + 2.2 * m, cz - 1.7 * m, cx + 2.2 * m, y + 2.5 * m, cz + 1.7 * m, solid('band'))
    save()


if __name__ == '__main__':
    track_png = recolor_track_palette()
    for name in ('track-straight', 'track-finish'):
        repave(A + 'models/track/' + name + '.glb', track_png)
    make_track_pieces(track_png)
    make_curves(track_png)
    make_ramps(track_png)
    make_open_pieces(track_png)
    make_barriers(track_png)
    make_kerbs(track_png)
    make_pit(track_png)
    make_marks(track_png)
    make_terrain()
    lake_png = make_lake_texture()
    for name, outline in LAKES.items():
        make_lake(name, outline, lake_png)
    for name, spec in SCENERY['buildingModels'].items():
        make_building(name, spec, make_building_texture(name, spec['color'], *([spec['frame']] if 'frame' in spec else [])))

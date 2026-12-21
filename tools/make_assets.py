#!/usr/bin/env python3
"""Gera os modelos e texturas novos da pista (rode da raiz do projeto: python3 tools/make_assets.py).

Saídas em assets/:
  Textures/colormap-track.png   paleta das peças de pista (zebra verde/amarela, linha lateral azul clara)
  Textures/lake.png             água do lago
  Textures/building.png         fachada branca com janelas pretas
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
  decoration-escape-terrain.glb grama das áreas de escape que sobe junto com a rampa
  decoration-lake-top.glb       lago de cima (contorno tirado do esboço)
  decoration-lake-right.glb     lago da direita
  decoration-building.glb       prédio branco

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
    """Copia a paleta original e troca só os blocos usados pela zebra e pela linha lateral."""
    im = Image.open(A + 'Textures/colormap.png').convert('RGBA')
    src = im.copy()

    def paste(sx, sy, w, h, dx, dy):
        im.paste(src.crop((sx, sy, sx + w, sy + h)), (dx, dy))

    # Os blocos da paleta são colunas de 32 px (cor lisa + degradê). A coluna 352..383 guarda
    # o vermelho (y 256..383) e o branco (y 384..511) da zebra; a coluna 224..255 guarda o
    # amarelo da linha lateral.
    paste(160, 256, 32, 128, 352, 256)   # vermelho -> verde (degradê)
    paste(224, 256, 32, 128, 352, 384)   # branco   -> amarelo (degradê)
    paste(480, 256, 32, 128, 224, 256)   # amarelo  -> azul claro (degradê)
    im.save(A + 'Textures/colormap-track.png')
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
    im.save(A + 'Textures/lake.png')
    return png_bytes(im)


def make_building_texture():
    """256x256. Esquerda (128x256): fachada. Direita: amostras lisas (branco, grama, cinza, cinza escuro)."""
    im = Image.new('RGBA', (256, 256), (245, 245, 245, 255))
    px = im.load()
    white = (245, 245, 245, 255)
    black = (18, 18, 22, 255)

    def rect(x0, y0, x1, y1, c):
        for y in range(y0, y1):
            for x in range(x0, x1):
                px[x, y] = c

    cols, rows = 3, 7
    cw, rh = 128 // cols, 256 // rows
    for r in range(rows):
        for c in range(cols):
            x0 = c * cw + 8
            y0 = r * rh + 8
            rect(x0, y0, x0 + cw - 16, y0 + rh - 18, black)
    # janela de baixo do meio vira porta (mais alta)
    # amostras lisas
    rect(128, 0, 192, 128, white)
    rect(192, 0, 256, 128, (96, 170, 78, 255))    # grama
    rect(128, 128, 192, 256, (150, 154, 168, 255))  # cinza claro
    rect(192, 128, 256, 256, (70, 72, 82, 255))   # cinza escuro
    im.save(A + 'Textures/building.png')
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


def write_glb(path, mesh, texture_png, rough=0.9, sampler=None):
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

def remove_zebra(path):
    """Troca a zebra de uma peça original (reta, largada) por asfalto, mexendo só nas uv do arquivo.

    Zebra: vértices no nível do asfalto, entre 3,95 e 4,55 do eixo, com a cor na coluna 352..383
    da paleta. O arco da largada usa a mesma coluna, mas fica no alto e não muda.
    """
    b = bytearray(open(path, 'rb').read())
    jl = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jl])
    start = 28 + jl
    at = j['meshes'][0]['primitives'][0]['attributes']

    def view(i):
        a = j['accessors'][i]
        bv = j['bufferViews'][a['bufferView']]
        return start + bv.get('byteOffset', 0) + a.get('byteOffset', 0), bv.get('byteStride'), a['count']

    p_off, p_stride, n = view(at['POSITION'])
    t_off, t_stride, _ = view(at['TEXCOORD_0'])
    changed = 0
    for i in range(n):
        x, y, _ = struct.unpack_from('<3f', b, p_off + i * (p_stride or 12))
        u, v = struct.unpack_from('<2f', b, t_off + i * (t_stride or 8))
        if y < 0.05 and 3.95 <= abs(x) <= 4.55 and 352 <= u * 512 < 384:
            struct.pack_into('<2f', b, t_off + i * (t_stride or 8), ASPHALT[0] / 512, ASPHALT[1] / 512)
            changed += 1
    open(path, 'wb').write(bytes(b))
    return changed


def single_line(path):
    """Deixa uma linha lateral só em uma peça original (reta, largada), mexendo no arquivo.

    A peça tinha duas: uma faixa no chão (3,0 a 3,25 do eixo, cor LINE) e, mais para fora, uma
    faixa clara elevada (3,5 a 4,0, altura 0,1). A do chão vira asfalto; a elevada desce ao nível
    do asfalto, com o topo (3,6 a 3,9) na cor LINE, e as laterais somem. Embaixo dela a peça
    tem uma face de asfalto (3,25 a 4,0): a faixa fica LINE_LIFT acima, para as duas não brigarem.
    """
    b = bytearray(open(path, 'rb').read())
    jl = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jl])
    start = 28 + jl
    at = j['meshes'][0]['primitives'][0]['attributes']

    def view(i):
        a = j['accessors'][i]
        bv = j['bufferViews'][a['bufferView']]
        return start + bv.get('byteOffset', 0) + a.get('byteOffset', 0), bv.get('byteStride'), a['count']

    p_off, p_stride, n = view(at['POSITION'])
    n_off, n_stride, _ = view(at['NORMAL'])
    t_off, t_stride, _ = view(at['TEXCOORD_0'])
    changed = 0
    for i in range(n):
        pp, np_, tp = p_off + i * (p_stride or 12), n_off + i * (n_stride or 12), t_off + i * (t_stride or 8)
        x, y, z = struct.unpack_from('<3f', b, pp)
        ny = struct.unpack_from('<3f', b, np_)[1]
        u, v = struct.unpack_from('<2f', b, tp)
        px = (round(u * 512), round(v * 512))
        if y < 0.05 and 2.95 <= abs(x) <= 3.3 and px == LINE:
            uv = ASPHALT
        elif y < 0.15 and 3.45 <= abs(x) <= 4.05 and px[0] == 240:
            # o topo (3,6 a 3,9) desce; o pé das laterais (3,5 e 4,0) vai para a beira do topo, e as
            # laterais somem (largura zero): o asfalto de baixo cobre o resto
            uv = LINE
            if y < 0.05:
                x = math.copysign(3.6 if abs(x) < 3.75 else 3.9, x)
            struct.pack_into('<3f', b, pp, x, LINE_LIFT, z)
            struct.pack_into('<3f', b, np_, 0.0, 1.0, 0.0)
        else:
            continue
        struct.pack_into('<2f', b, tp, uv[0] / 512, uv[1] / 512)
        changed += 1
    open(path, 'wb').write(bytes(b))
    return changed


def lift(dy):
    return lambda p, n: ((p[0], p[1] + dy, p[2]), n)


def make_track_pieces(track_png):
    gray = (140 / 512, 450 / 512)  # cinza liso da paleta (concreto)
    half = 4.995
    sampler = read_glb(A + 'track-straight.glb')['sampler']

    def concrete(_name):
        return gray

    for name, src in (('straight', 'track-straight'), ('finish', 'track-finish')):
        m = read_glb(A + src + '.glb')
        out = Mesh()
        out.add_mesh(m, lift(ELEV))
        # bloco de apoio sob a peça elevada
        out.box(-half, -0.4, -half, half, ELEV - 0.03, half, concrete, top=False, bottom=False)
        write_glb(A + f'track-{name}-high.glb', out, track_png, sampler=sampler)


# --------------------------------------------------------------------------- curvas

# Perfil da pista, tirado de track-straight.glb (metade de x >= 0; a outra metade é espelhada).
# Cada face: (x0, y0, x1, y1, uv0, uv1, normal 2D (nx, ny)); uv em pixels da paleta 512x512.
# 'Z' marca a zebra: a cor alterna ao longo da pista.
ASPHALT = (112, 499)
LINE_LIFT = 0.01  # altura da linha sobre o asfalto nas peças originais (ver single_line)
LINE = (304, 499)  # cor da linha lateral (a que ficava mais para dentro, no chão)
PROFILE = [
    (0.0, 0.0, 3.0, 0.0, ASPHALT, ASPHALT, (0, 1)),
    (3.0, 0.0, 3.5, 0.0, ASPHALT, ASPHALT, (0, 1)),
    (3.5, 0.0, 3.6, 0.0, ASPHALT, ASPHALT, (0, 1)),
    (3.6, 0.0, 3.9, 0.0, LINE, LINE, (0, 1)),                           # linha lateral (uma só, rente)
    (3.9, 0.0, 4.0, 0.0, ASPHALT, ASPHALT, (0, 1)),
    (4.0, 0.0, 4.5, 0.0, 'Z', 'Z', (0, 1)),                             # zebra verde e amarela
    (4.5, 0.0, 4.6, 0.75, (304, 499), (304, 397), (-0.85, 0.5)),      # muro
    (4.6, 0.75, 4.9, 0.75, (304, 397), (304, 397), (0, 1)),
    (4.9, 0.75, 5.0, 0.0, (304, 397), (304, 499), (0.99, 0.13)),
]
# A zebra saiu: a faixa dela é asfalto, como o resto da pista (as duas listras usam a mesma cor).
ZEBRA = [ASPHALT, ASPHALT]
STRIPE = 10.0 / 6.0  # comprimento de uma listra da zebra na reta original
GRAY = (140, 450)
# Zebras (make_kerbs): cores da antiga zebra da pista (verde, amarela)
KERB_COLORS = [(368, 371), (368, 499)]
KERB_STRIPE = 1.25  # comprimento de cada listra
KERB_STEP = 0.25  # passo ao longo da pista (curvas e afinamento redondos)
KERB_LIFT = 0.025  # um fio acima do piso (e da base das barreiras ao lado das rampas)
KERB_UNDER = 0.06  # entra um pouco sobre a beira do asfalto (sem fresta)
KERB_SKIRT = 0.08  # saia na beira de fora, até abaixo do chão


def curve_module(R, high):
    """Módulo de curva para a esquerda (centro em +X): entra na origem rumo a +Z e gira CURVE_STEP."""
    a = math.radians(CURVE_STEP)
    dy = ELEV if high else 0.0
    # listras: meia listra verde em cada ponta e um número ímpar de listras inteiras no meio,
    # como na reta original, para as peças emendarem sem quebrar a alternância
    k = max(1, int(round(R * a / STRIPE - 1)))
    if k % 2 == 0:
        k += 1
    edges = [0.0, 0.5 / (k + 1)] + [(1.5 + j) / (k + 1) for j in range(k)] + [1.0]
    edges = sorted(set(round(e, 9) for e in edges))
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
            # subdivisões: bordas das listras mais passos de no máximo 0,6 no lado de fora
            steps = max(2, int(math.ceil(r_out * a / 0.6)))
            ts = sorted(set([round(j / steps, 9) for j in range(steps + 1)] + edges))
            for j in range(len(ts) - 1):
                t0, t1 = ts[j], ts[j + 1]
                if uv0 == 'Z':
                    mid = (t0 + t1) / 2
                    stripe = next(i for i in range(len(edges) - 1) if edges[i] <= mid <= edges[i + 1])
                    c = ZEBRA[0] if (stripe % 2 == 0) else ZEBRA[1]
                    u0 = u1 = (c[0] / 512, c[1] / 512)
                else:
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
    sampler = read_glb(A + 'track-straight.glb')['sampler']
    for R in CURVE_RADII:
        for high in (False, True):
            left = curve_module(R, high)
            suffix = '-high' if high else ''
            write_glb(A + f'track-curve-r{R}-l{suffix}.glb', left, track_png, sampler=sampler)
            write_glb(A + f'track-curve-r{R}-r{suffix}.glb', mirror(left), track_png, sampler=sampler)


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
    k = max(1, int(round(total / STRIPE - 1)))
    if k % 2 == 0:
        k += 1
    edges = [0.0, 0.5 / (k + 1)] + [(1.5 + j) / (k + 1) for j in range(k)] + [1.0]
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
    ts_plain = sorted(set(round(e, 9) for e in grid + cuts))
    ts = sorted(set(ts_plain + [round(e, 9) for e in edges]))  # a zebra corta também nas listras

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
            tf = ts if uv0 == 'Z' else ts_plain
            for j in range(len(tf) - 1):
                t0, t1 = tf[j], tf[j + 1]
                if open_at and x0 >= 4.5 and open_at(side, s_start + (t0 + t1) / 2 * total):
                    continue  # muro tirado (área de escape)
                if uv0 == 'Z':
                    mid = (t0 + t1) / 2
                    stripe = next(i for i in range(len(edges) - 1) if edges[i] <= mid <= edges[i + 1])
                    c = ZEBRA[stripe % 2]
                    u0 = u1 = (c[0] / 512, c[1] / 512)
                else:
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
        for j in range(len(ts_plain) - 1):
            t0, t1 = ts_plain[j], ts_plain[j + 1]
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
    sampler = read_glb(A + 'track-straight.glb')['sampler']
    track = json.load(open('src/track.json'))
    runs = json.load(open('src/barriers.json'))['open']

    def open_at(side, s):
        return any(r['side'] == side and r['from'] <= s < r['to'] for r in runs)

    count = {}
    for slope, parts, s_start in ramp_runs(track['pieces']):
        count[slope] = count.get(slope, 0) + 1
        name = f'track-ramp-{slope}' + (f'-{count[slope]}' if count[slope] > 1 else '')
        write_glb(A + name + '.glb', ramp_run(parts, slope == 'up', open_at, s_start), track_png, sampler=sampler)


# --------------------------------------------------------------------------- áreas de escape

WALL_IN = 4.49  # o muro ocupa de 4,5 a 5,0 do eixo; a zebra termina em 4,5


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
        if p['raised'] or p['kind'] == 'finish' or not (left or right):
            continue
        key = 'track-straight' if p['kind'] == 'straight' else \
            f"track-curve-r{p['radius']}-{'l' if p['sign'] > 0 else 'r'}"
        need.setdefault(key, set()).add('l' * left + 'r' * right)
    return need


def make_open_pieces(track_png):
    sampler = read_glb(A + 'track-straight.glb')['sampler']
    for key, variants in sorted(open_variants_needed().items()):
        if key == 'track-straight':
            src = Mesh()
            src.add_mesh(read_glb(A + 'track-straight.glb'), lambda p, n: (p, n))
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
            write_glb(A + f'{key}-open-{v}.glb', strip_walls(src, lateral, sides), track_png, sampler=sampler)


def make_barriers(track_png):
    """Barreiras das áreas de escape: o perfil do muro da pista (meia largura 0,25, altura 0,75) ao
    longo de cada linha. Onde a grama ao lado sobe com a rampa (altura h), o muro fica sobre uma
    base de concreto que desce até o chão."""
    sampler = read_glb(A + 'track-straight.glb')['sampler']
    walls = json.load(open('src/barriers.json'))['walls']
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
    write_glb(A + 'track-barriers.glb', out, track_png, sampler=sampler)


def make_kerbs(track_png):
    """Zebras de src/barriers.json ('kerbs'): faixas listradas (verde e amarela) do lado de fora da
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
            cuts = {a + (b - a) * j / n for j in range(n + 1)}
            cuts |= {a + KERB_STRIPE * j for j in range(1, int((b - a) / KERB_STRIPE) + 1)}
            cuts = sorted(c for c in cuts if a <= c <= b)

            def section(s):
                t = max(0.0, min(1.0, (s - a) / t_in, (b - s) / t_out))
                w = width * t * t * (3 - 2 * t)
                x, z, yaw, h = at(s)
                lx, lz = math.cos(yaw) * side, -math.sin(yaw) * side
                xi, zi = x + lx * (edge - KERB_UNDER), z + lz * (edge - KERB_UNDER)
                xo, zo = x + lx * (edge + w), z + lz * (edge + w)
                y = max(h, grass_h(xi, zi), grass_h(xo, zo)) + KERB_LIFT
                return (xi, y, zi), (xo, y, zo), (lx, 0.0, lz), w

            for j in range(len(cuts) - 1):
                s0, s1 = cuts[j], cuts[j + 1]
                color = KERB_COLORS[int(((s0 + s1) / 2 - a) // KERB_STRIPE) % 2]
                uv = (color[0] / 512, color[1] / 512)
                i0, o0, l0, w0 = section(s0)
                i1, o1, l1, w1 = section(s1)
                out.quad(*oriented([i0, i1, o1, o0], (0, 1, 0)), (0.0, 1.0, 0.0), uv)
                if max(w0, w1) > 1e-3:
                    d0 = (o0[0], o0[1] - KERB_SKIRT, o0[2])
                    d1 = (o1[0], o1[1] - KERB_SKIRT, o1[2])
                    nl = ((l0[0] + l1[0]) / 2, 0.0, (l0[2] + l1[2]) / 2)
                    out.quad(*oriented([o0, o1, d1, d0], nl), nl, uv)
    sampler = read_glb(A + 'track-straight.glb')['sampler']
    write_glb(A + 'track-kerbs.glb', out, track_png, sampler=sampler)
    print(f'track-kerbs.glb: {len(kerbs)} zebras, {len(out.pos)} vértices')


def terrain_grid(key='terrain'):
    """Grade de alturas de src/barriers.json ('terrain': grama das áreas de escape; 'plateau': chão
    elevado fora da pista): {(ix, iz): altura}, x0, z0, passo."""
    t = json.load(open('src/barriers.json')).get(key)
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


def height_mesh(g, skirt=False, snap=None):
    """Malha sobre a grade de alturas, com a mesma cor do chão (0x328260 em src/racing.example.ts).
    skirt: nas beiras, uma parede da altura da grama até o chão (a beira do mapa não fica oca).
    snap: linhas das barreiras; os nós da beira da malha perto delas vão para o eixo da barreira, e a
    grama termina reta embaixo dela (sem degraus da grade aparecendo dos lados)."""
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
        if near_lines:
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
    write_glb(A + name + '.glb', mesh, png_bytes(im), rough=0.9,
              sampler={'magFilter': 9729, 'minFilter': 9729, 'wrapS': 33071, 'wrapT': 33071})


def make_terrain():
    """Grama das áreas de escape que sobe junto com a rampa, e o chão elevado fora da pista."""
    snap = [[(p[0], p[1]) for p in w] for w in json.load(open('src/barriers.json'))['walls']]
    g = terrain_grid('terrain')
    if g:
        write_grass('decoration-escape-terrain', height_mesh(g, snap=snap))
    g = terrain_grid('plateau')
    if g:
        write_grass('decoration-plateau', height_mesh(g, skirt=True, snap=snap))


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
    write_glb(A + f'decoration-lake-{name}.glb', out, tex, rough=0.25)


def make_building(tex):
    out = Mesh()
    W, H = 4.2, 16.0  # meia largura e altura do corpo
    pad = 0.004

    def facade(name):
        u0, u1 = pad, 0.5 - pad
        return [(u0, 1 - pad), (u1, 1 - pad), (u1, pad), (u0, pad)]

    def solid(cx, cy):
        return lambda _n: (cx, cy)

    white = (160 / 256, 64 / 256)
    grass = (224 / 256, 64 / 256)
    dark = (224 / 256, 192 / 256)

    # base de grama (preenche a célula)
    out.box(-4.995, -0.4, -4.995, 4.995, 0.0, 4.995, solid(*grass), bottom=False)
    # corpo
    def body(name):
        return white if name in ('+y', '-y') else facade(name)
    out.box(-W, 0.0, -W, W, H, W, body, bottom=False)
    # platibanda e caixa de máquinas no telhado
    out.box(-W - 0.2, H, -W - 0.2, W + 0.2, H + 0.5, W + 0.2, solid(*white), bottom=False)
    out.box(-1.5, H + 0.5, -1.5, 1.5, H + 1.8, 1.5, solid(*dark), bottom=False)
    write_glb(A + 'decoration-building.glb', out, tex, rough=0.8,
              sampler={'magFilter': 9729, 'minFilter': 9729, 'wrapS': 33071, 'wrapT': 33071})


if __name__ == '__main__':
    track_png = recolor_track_palette()
    for name in ('track-straight', 'track-finish'):
        remove_zebra(A + name + '.glb')
        print(name, 'linha lateral:', single_line(A + name + '.glb'), 'vértices')
    make_track_pieces(track_png)
    make_curves(track_png)
    make_ramps(track_png)
    make_open_pieces(track_png)
    make_barriers(track_png)
    make_kerbs(track_png)
    make_terrain()
    lake_png = make_lake_texture()
    for name, outline in LAKES.items():
        make_lake(name, outline, lake_png)
    make_building(make_building_texture())

#!/usr/bin/env python3
"""Gera os modelos e texturas novos da pista (rode da raiz do projeto: python3 tools/make_assets.py).

Saídas em assets/:
  Textures/colormap-track.png   paleta das peças de pista (zebra verde/amarela, linha lateral azul clara)
  Textures/lake.png             água do lago
  Textures/building.png         fachada branca com janelas pretas
  track-ramp.glb                reta em rampa (sobe em direção a +Z local)
  track-straight-high.glb       reta elevada
  track-corner-high.glb         curva elevada
  track-finish-high.glb         largada elevada
  decoration-lake.glb           um bloco de água (a célula inteira)
  decoration-building.glb       prédio branco

ELEV precisa ser igual a ELEV em src/Track.ts.
Requer Pillow.
"""
import io
import json
import math
import struct

from PIL import Image

A = 'assets/'
ELEV = 3.0  # altura da parte elevada, em unidades do modelo (a célula tem 10)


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

def lift(dy):
    return lambda p, n: ((p[0], p[1] + dy, p[2]), n)


def ramp(k):
    # cisalhamento y' = y + k*z ; normais pela inversa transposta
    def f(p, n):
        pp = (p[0], p[1] + k * (p[2] + 5.0), p[2])
        nn = (n[0], n[1], n[2] - k * n[1])
        l = math.sqrt(nn[0] ** 2 + nn[1] ** 2 + nn[2] ** 2) or 1
        return pp, (nn[0] / l, nn[1] / l, nn[2] / l)
    return f


def make_track_pieces(track_png):
    gray = (140 / 512, 450 / 512)  # cinza liso da paleta (concreto)
    half = 4.995
    sampler = read_glb(A + 'track-straight.glb')['sampler']

    def concrete(_name):
        return gray

    for name, src in (('straight', 'track-straight'), ('corner', 'track-corner'), ('finish', 'track-finish')):
        m = read_glb(A + src + '.glb')
        out = Mesh()
        out.add_mesh(m, lift(ELEV))
        # bloco de apoio sob a peça elevada
        out.box(-half, -0.4, -half, half, ELEV - 0.03, half, concrete, top=False, bottom=False)
        write_glb(A + f'track-{name}-high.glb', out, track_png, sampler=sampler)

    m = read_glb(A + 'track-straight.glb')
    out = Mesh()
    out.add_mesh(m, ramp(ELEV / 10.0))
    # cunha de apoio (laterais e extremidades)
    for sx in (-half, half):
        n = (1 if sx > 0 else -1, 0, 0)
        a, b, c, d = (sx, -0.4, -5.0), (sx, -0.4, 5.0), (sx, ELEV - 0.03, 5.0), (sx, -0.03, -5.0)
        if sx > 0:
            out.quad(b, a, d, c, n, gray)
        else:
            out.quad(a, b, c, d, n, gray)
    out.quad((half, -0.4, 5.0), (-half, -0.4, 5.0), (-half, ELEV - 0.03, 5.0), (half, ELEV - 0.03, 5.0), (0, 0, 1), gray)
    out.quad((-half, -0.4, -5.0), (half, -0.4, -5.0), (half, -0.03, -5.0), (-half, -0.03, -5.0), (0, 0, -1), gray)
    write_glb(A + 'track-ramp.glb', out, track_png, sampler=sampler)


# --------------------------------------------------------------------------- lago e prédio

def make_lake(tex):
    out = Mesh()
    h = 4.995

    def uv(name):
        if name == '+y':
            return [(0, 1), (1, 1), (1, 0), (0, 0)]
        return (0.05, 0.05)

    out.box(-h, -0.4, -h, h, 0.06, h, uv, bottom=False)
    write_glb(A + 'decoration-lake.glb', out, tex, rough=0.25)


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
    make_track_pieces(track_png)
    make_lake(make_lake_texture())
    make_building(make_building_texture())

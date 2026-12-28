"""Refaz assets/models/racing-kit/fenceStraight.glb: hastes quadradas, mais finas que as originais, com o
gradiente de cinza das barreiras, e a rede no meio delas. A imagem da rede é a do próprio arquivo.

As medidas são de uma cerca de autódromo, em metros, e saem em unidades do kit. O painel vai de x = 0 a
x = -LENGTH (centro de uma haste ao centro da outra), com z = 0 no meio.
Uso: python3 tools/make_fence.py (precisa do Pillow)
"""
import io
import json
import struct

from PIL import Image

PATH = 'assets/models/racing-kit/fenceStraight.glb'
METER = 0.31 / (0.75 * 0.7)  # um metro em unidades do kit (ver UNIT em tools/make_venue.py)
LENGTH = 2.5  # painel de 4,2 m: igual a PANEL em src/Fences.ts
HEIGHT = 4.0 * METER
POST = 0.14 * METER  # lado da haste
# a imagem da rede tem 4 malhas de lado, cada uma com 0,3 m
NET_U = NET_V = 1 / (4 * 0.3 * METER)
# gradiente do muro em colormap-track.png (o do muro da pista)
GRAD_X, GRAD_TOP, GRAD_BOTTOM = 304, 397, 499


def net_png():
    b = open(PATH, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    mat = next(m for m in j['materials'] if m['name'] == 'net')
    tex = j['textures'][mat['pbrMetallicRoughness']['baseColorTexture']['index']]
    v = j['bufferViews'][j['images'][tex['source']]['bufferView']]
    o = 28 + n + v.get('byteOffset', 0)
    return b[o:o + v['byteLength']]


def gradient_png():
    strip = Image.open('assets/textures/colormap-track.png').convert('RGB').crop((GRAD_X, GRAD_TOP, GRAD_X + 1, GRAD_BOTTOM + 1))
    out = io.BytesIO()
    strip.resize((4, 64), Image.BILINEAR).save(out, 'PNG')
    return out.getvalue()


def quad(m, pts, nor, uvs):
    i = len(m['pos'])
    m['pos'] += pts
    m['nor'] += [nor] * 4
    m['uv'] += uvs
    m['idx'] += [i, i + 1, i + 2, i, i + 2, i + 3]


def build():
    new = lambda: {'pos': [], 'nor': [], 'uv': [], 'idx': []}  # noqa: E731
    posts, net = new(), new()
    r = POST / 2
    side = [(0.5, 0.99), (0.5, 0.99), (0.5, 0.01), (0.5, 0.01)]
    for x in (0.0, -LENGTH):
        ring = [(x - r, r), (x + r, r), (x + r, -r), (x - r, -r)]
        for k, nor in enumerate([(0, 0, 1), (1, 0, 0), (0, 0, -1), (-1, 0, 0)]):
            (ax, az), (bx, bz) = ring[k], ring[(k + 1) % 4]
            quad(posts, [(ax, 0, az), (bx, 0, bz), (bx, HEIGHT, bz), (ax, HEIGHT, az)], nor, side)
        quad(posts, [(px, HEIGHT, pz) for px, pz in ring], (0, 1, 0), [(0.5, 0.01)] * 4)
    # a rede tem uma face para cada lado
    u, v = NET_U * LENGTH, NET_V * HEIGHT
    a, b, c, d = (-LENGTH, 0, 0), (0, 0, 0), (0, HEIGHT, 0), (-LENGTH, HEIGHT, 0)
    ua, ub, uc, ud = (u, -1), (0, -1), (0, -1 - v), (u, -1 - v)
    quad(net, [a, b, c, d], (0, 0, 1), [ua, ub, uc, ud])
    quad(net, [b, a, d, c], (0, 0, -1), [ub, ua, ud, uc])
    return posts, net


def write(posts, net, grad, mesh_png):
    chunks, views, accs, prims = [], [], [], []
    off = 0

    def view(data):
        nonlocal off
        pad = -len(data) % 4
        views.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data)})
        chunks.append(data + b'\0' * pad)
        off += len(data) + pad
        return len(views) - 1

    def acc(vals, n):
        a = {'bufferView': view(b''.join(struct.pack(f'<{n}f', *p) for p in vals)), 'componentType': 5126,
             'count': len(vals), 'type': f'VEC{n}'}
        a['min'], a['max'] = ([float(f(p[k] for p in vals)) for k in range(n)] for f in (min, max))
        accs.append(a)
        return len(accs) - 1

    for i, m in enumerate((posts, net)):
        at = {'POSITION': acc(m['pos'], 3), 'NORMAL': acc(m['nor'], 3), 'TEXCOORD_0': acc(m['uv'], 2)}
        accs.append({'bufferView': view(struct.pack(f"<{len(m['idx'])}H", *m['idx'])), 'componentType': 5123,
                     'count': len(m['idx']), 'type': 'SCALAR'})
        prims.append({'attributes': at, 'indices': len(accs) - 1, 'material': i})
    images = [{'mimeType': 'image/png', 'bufferView': view(p)} for p in (grad, mesh_png)]
    j = {
        'asset': {'version': '2.0', 'generator': 'tools/make_fence.py'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': 'fenceStraight'}],
        'meshes': [{'name': 'fenceStraight', 'primitives': prims}],
        'materials': [
            {'name': 'post', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0, 'roughnessFactor': 0.9}},
            {'name': 'net', 'alphaMode': 'BLEND', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 1}, 'metallicFactor': 0}},
        ],
        'textures': [{'sampler': 0, 'source': 0}, {'sampler': 1, 'source': 1}],
        'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 33071, 'wrapT': 33071}, {'magFilter': 9729, 'minFilter': 9987}],
        'images': images, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': off}],
    }
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    body = b''.join(chunks)
    with open(PATH, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(body)) + struct.pack('<II', len(js), 0x4E4F534A) + js
                + struct.pack('<II', len(body), 0x004E4942) + body)


if __name__ == '__main__':
    image = net_png()
    write(*build(), gradient_png(), image)

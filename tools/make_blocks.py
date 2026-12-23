"""Gera as barreiras coloridas a partir de barrierWall.glb (4 blocos) e barrierWhite.glb (1 bloco): a mesma
geometria, com os gradientes de COLORS (claro em cima, escuro embaixo).

  barrierWall{Blue,Red,White}{n}    4 blocos seguidos do padrão de cores, a partir da cor n
  barrierBlock{Blue,Red,White}{n}   um bloco da cor n, para as curvas

Uso: python3 tools/make_blocks.py (precisa do Pillow)
"""
import json
import struct

from PIL import Image

from make_assets import A, Mesh, png_bytes, write_glb

KIT = A + 'models/racing-kit/'
# cada cor: a faixa de uma paleta (paleta, x, y de cima, y de baixo) ou, quando nenhuma tem o tom, as cores
# (de cima, de baixo)
COLORS = {
    'concrete': ((84, 96, 122), (84, 96, 122)),  # base dos trechos elevados: a primeira faixa (BASE_U em src/Blocks.ts)
    'grass': ((50, 130, 96), (50, 130, 96)),  # o piso que fecha as frestas ao lado dela (GRASS_U)
    'white': ('colormap', 368, 386, 510),
    'blue': ((26, 80, 172), (6, 26, 80)),
    'lightblue': ((112, 184, 244), (44, 112, 190)),
    'red': ('colormap-cars', 160, 386, 510),
    'yellow': ('colormap', 240, 258, 382),
    'snow': ((240, 248, 255), (140, 156, 192)),  # branco das barreiras de uma cor só, com mais degradê
}
PATTERNS = {'Blue': ('blue', 'lightblue', 'white'), 'Red': ('red', 'yellow'), 'White': ('snow',)}
BLOCK = 2.5  # comprimento de um bloco
CELL = 8


def atlas():
    im = Image.new('RGB', (CELL * 8, 64))
    for i, color in enumerate(COLORS.values()):
        if len(color) == 2:
            top, bottom = color
            for y in range(64):
                im.paste(tuple(round(a + (b - a) * y / 63) for a, b in zip(top, bottom)), (i * CELL, y, (i + 1) * CELL, y + 1))
            continue
        pal, x, y0, y1 = color
        src = Image.open(f'{A}textures/{pal}.png').convert('RGB').crop((x, y0, x + 1, y1))
        im.paste(src.resize((CELL, 64), Image.BILINEAR), (i * CELL, 0))
    return png_bytes(im)


def primitives(path):
    """(material, posições, normais, índices) de cada parte do modelo."""
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    data = b[28 + n:]

    def acc(i):
        a = j['accessors'][i]
        v = j['bufferViews'][a['bufferView']]
        k = {'VEC3': 3, 'SCALAR': 1}[a['type']]
        f = '<' + {5126: 'f', 5123: 'H', 5125: 'I'}[a['componentType']] * k
        step = v.get('byteStride') or struct.calcsize(f)
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        return [struct.unpack_from(f, data, o + r * step) for r in range(a['count'])]

    for p in j['meshes'][0]['primitives']:
        yield (j['materials'][p['material']]['name'], acc(p['attributes']['POSITION']), acc(p['attributes']['NORMAL']),
               [i[0] for i in acc(p['indices'])])


def paint(src, colors, name, png):
    """`colors`: a cor de cada bloco, de x = 0 para -X."""
    out = Mesh()
    parts = list(primitives(KIT + src))
    top = max(p[1] for _, pos, _, _ in parts for p in pos)
    for _, pos, nor, idx in parts:
        for t in range(0, len(idx), 3):
            tri = idx[t:t + 3]
            block = min(len(colors) - 1, int(-sum(pos[i][0] for i in tri) / 3 / BLOCK))
            u = (list(COLORS).index(colors[block]) + 0.5) / 8
            base = len(out.pos)
            out.pos += [pos[i] for i in tri]
            out.nor += [nor[i] for i in tri]
            out.uv += [(u, 0.99 - 0.98 * pos[i][1] / top) for i in tri]
            out.idx += [base, base + 1, base + 2]
    write_glb(KIT + name + '.glb', out, png, sampler={'magFilter': 9729, 'minFilter': 9729, 'wrapS': 33071, 'wrapT': 33071})


if __name__ == '__main__':
    image = atlas()
    for key, colors in PATTERNS.items():
        for i in range(len(colors)):
            paint('barrierWall.glb', [colors[(i + k) % len(colors)] for k in range(4)], f'barrierWall{key}{i}', image)
            paint('barrierWhite.glb', [colors[i]], f'barrierBlock{key}{i}', image)

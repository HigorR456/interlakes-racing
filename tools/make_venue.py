"""Gera as arquibancadas e o prédio dos boxes com medidas de verdade, em metros, nas cores e no estilo do racing-kit:
grandStand, grandStandCovered, grandStandAwning, grandStandTower (com um prédio em cima), grandStandRound, grandStandCoveredRound, pitsGarage,
pitsGarageClosed, pitsGarageCorner, pitsOffice e pitsOfficeRoof. Também acerta o tamanho do radarEquipment.

O módulo ocupa o mesmo lugar do original: x de 0 a -10, z de 0 (frente) a 10, em unidades do kit. A referência é
o tamanho dos carros: METERS, em src/Cars.ts, diz quanto vale um metro no jogo.

Uso: python3 tools/make_venue.py (precisa do NumPy). Se mudar STAND_TOP, GARAGE_TOP ou OFFICE_ROOF, mude também em
src/Stands.ts e em tools/design_pit.py.
"""
import json
import math
import struct

import numpy as np

KIT = 'assets/models/racing-kit/'
# metros por unidade do kit: escala da pista (GRID_SCALE) x a dos módulos / metro dos carros (METERS)
UNIT = 0.75 * 0.7 / 0.31
W = D = 10 * UNIT  # largura e fundo do módulo: 16,9 m
CORNER_R = 6.3662 * UNIT  # raio da frente da quina

COLORS = {
    'grey': (0.87962, 0.88792, 0.92158), '_defaultMat': (1, 1, 1), 'blue': (0.0865, 0.30521, 0.80695),
    'road': (0.0578, 0.0578, 0.0578), 'glass': (0.07227, 0.11697, 0.18448),
}

# -- medidas da arquibancada (m)
ROWS, TREAD, RISE = 14, 0.8, 0.42  # fileiras, fundo e subida de cada uma
WALK, FIRST = 1.3, 1.5  # altura do corredor da frente e onde começa a primeira fileira
SEAT, BACK = 0.40, 0.78  # altura do assento e do encosto acima do piso da fileira
FRONT = 2.3  # mureta da frente
AISLE = 1.2  # largura das escadas
SIDE = 0.3  # espessura das paredes laterais
ZT, YT = FIRST + ROWS * TREAD, WALK + ROWS * RISE  # começo e altura do corredor de cima
STAND_TOP = 9.9
ROOF_BACK, ROOF_FRONT = 11.3, 11.9  # altura de baixo da cobertura, atrás e na frente

# -- medidas do prédio dos boxes (m)
GARAGE_TOP, DOOR = 5.4, 4.0
FLOOR = 0.2 * UNIT  # o piso da garagem fica um fio acima do pátio (SINK em tools/design_pit.py)
OFFICE_ROOF, OFFICE_TOP = 3.5, 4.1  # laje e alto da platibanda
RADAR = 3.6


class Model:
    """Faces planas por material. Um ponto é (s, z, y): z e y em metros e s = (fração, metros) ao longo da frente.
    Com `corner`, a fração vira ângulo (0 a 90 graus) e os metros continuam metros em qualquer raio."""

    def __init__(self, corner=False):
        self.corner = corner
        self.parts = {}

    def at(self, s, z, y):
        f, off = s
        if not self.corner:
            return np.array([-(f * W + off), y, z])
        r = CORNER_R + z
        a = f * math.pi / 2 + off / r
        return np.array([-r * math.sin(a), y, r * math.cos(a) - CORNER_R])

    def face(self, mat, pts, uvs=None):
        """Polígono convexo (ou estrelado a partir do primeiro ponto), anti-horário visto de fora."""
        pos, nor, uv = self.parts.setdefault(mat, ([], [], []))
        for i in range(1, len(pts) - 1):
            tri = (pts[0], pts[i], pts[i + 1])
            n = np.cross(tri[1] - tri[0], tri[2] - tri[0])
            size = np.linalg.norm(n)
            if size < 1e-9:
                continue
            pos += [p / UNIT for p in tri]
            nor += [n / size] * 3
            if uvs:
                uv += [uvs[0], uvs[i], uvs[i + 1]]

    def spans(self, a, b):
        n = max(1, math.ceil((b[0] - a[0]) * 14)) if self.corner else 1
        cut = [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n + 1)]
        return list(zip(cut, cut[1:]))

    def strip(self, mat, a, b, line):
        """Faixa entre a e b que acompanha a linha (z, y); a frente fica à esquerda de quem a percorre de z = 0 para trás."""
        for p, q in self.spans(a, b):
            for (z0, y0), (z1, y1) in zip(line, line[1:]):
                self.face(mat, [self.at(q, z0, y0), self.at(q, z1, y1), self.at(p, z1, y1), self.at(p, z0, y0)])

    def block(self, mat, a, b, profile, caps=True):
        """Sólido de perfil (z, y) entre a e b. O perfil é estrelado a partir do primeiro ponto."""
        area = sum(z0 * y1 - z1 * y0 for (z0, y0), (z1, y1) in zip(profile, profile[1:] + profile[:1]))
        if area > 0:
            profile = profile[:1] + profile[:0:-1]
        # sem a face de baixo no chão, que ninguém vê
        ring = [(p, q) for p, q in zip(profile, profile[1:] + profile[:1]) if p[1] > 0 or q[1] > 0]
        for p, q in ring:
            self.strip(mat, a, b, [p, q])
        if caps:
            self.face(mat, [self.at(a, z, y) for z, y in profile])
            self.face(mat, [self.at(b, z, y) for z, y in profile[:1] + profile[:0:-1]])

    def box(self, mat, a, b, z0, z1, y0, y1):
        self.block(mat, a, b, [(z0, y0), (z0, y1), (z1, y1), (z1, y0)])

    def prism(self, mat, pts, y0, y1):
        """Sólido em pé: contorno (s, z) em metros, em qualquer sentido, de y0 a y1."""
        if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1])) > 0:
            pts = pts[::-1]
        up = lambda p, y: self.at((0, p[0]), p[1], y)  # noqa: E731
        for a, b in zip(pts, pts[1:] + pts[:1]):
            self.face(mat, [up(b, y0), up(a, y0), up(a, y1), up(b, y1)])
        self.face(mat, [up(p, y1) for p in pts[::-1]])
        self.face(mat, [up(p, y0) for p in pts])

    def save(self, name, texture=None):
        chunks, views, accs, prims, mats, size = [], [], [], [], [], 0

        def view(data):
            nonlocal size
            views.append({'buffer': 0, 'byteOffset': size, 'byteLength': len(data)})
            data += b'\0' * (-len(data) % 4)
            chunks.append(data)
            size += len(data)
            return len(views) - 1

        def acc(vals, n):
            v = np.array(vals, dtype='<f4')
            accs.append({'bufferView': view(v.tobytes()), 'componentType': 5126, 'count': len(v), 'type': f'VEC{n}',
                         'min': v.min(0).tolist(), 'max': v.max(0).tolist()})
            return len(accs) - 1

        for mat, (pos, nor, uv) in self.parts.items():
            # vértices iguais viram um só
            rows = np.hstack([np.array(v, dtype='<f4') for v in (pos, nor, uv) if v]).round(5)
            rows, idx = np.unique(rows, axis=0, return_inverse=True)
            pos, nor, uv = rows[:, :3], rows[:, 3:6], rows[:, 6:]
            at = {'POSITION': acc(pos, 3), 'NORMAL': acc(nor, 3)}
            pbr = {'metallicFactor': 0}
            if uv.size:
                at['TEXCOORD_0'] = acc(uv, 2)
                pbr['baseColorTexture'] = {'index': 0}
            else:
                pbr['baseColorFactor'] = [*COLORS[mat], 1]
            accs.append({'bufferView': view(idx.astype('<u2').tobytes()), 'componentType': 5123, 'count': idx.size, 'type': 'SCALAR'})
            prims.append({'attributes': at, 'indices': len(accs) - 1, 'material': len(mats)})
            mats.append({'name': mat, 'pbrMetallicRoughness': pbr})
        j = {'asset': {'version': '2.0', 'generator': 'tools/make_venue.py'}, 'scene': 0, 'scenes': [{'nodes': [0]}],
             'nodes': [{'mesh': 0, 'name': name}], 'meshes': [{'name': name, 'primitives': prims}], 'materials': mats}
        if texture:
            j |= {'textures': [{'source': 0, 'sampler': 0}], 'samplers': [{'magFilter': 9729, 'minFilter': 9987}],
                  'images': [{'mimeType': 'image/png', 'bufferView': view(texture)}]}
        write(KIT + name + '.glb', j | {'accessors': accs, 'bufferViews': views}, b''.join(chunks))
        print(f'{name}: {sum(len(p[0]) for p in self.parts.values()) // 3} triângulos')


def write(path, j, data):
    j['buffers'] = [{'byteLength': len(data)}]
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(data)) + struct.pack('<II', len(js), 0x4E4F534A) + js
                + struct.pack('<II', len(data), 0x004E4942) + data)


def read(path):
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    return json.loads(b[20:20 + n]), bytearray(b[28 + n:])


def stand(name, top='open', corner=False):
    m = Model(corner)
    aisles = [1 / 3, 2 / 3] if corner else [0.5]
    a0, a1 = (0, 0), (1, 0)
    # trechos de assentos entre as paredes e as escadas
    edges = [(0, SIDE)] + [(f, d * AISLE / 2) for f in aisles for d in (-1, 1)] + [(1, -SIDE)]
    blocks = list(zip(edges[::2], edges[1::2]))
    mids = [((a[0] + b[0]) / 2) for a, b in blocks]
    ribs = [(0, 0, SIDE)] + [(f, -SIDE / 2, SIDE / 2) for f in aisles] + [(1, -SIDE, 0)]

    # frente: base, vão escuro e mureta
    m.box('grey', a0, a1, 0, 0.3, 0, 0.5)
    m.strip('road', a0, a1, [(0.25, 0.5), (0.25, 1.5)])
    m.box('grey', a0, a1, 0, 0.3, 1.5, FRONT)
    for f, p, q in ribs:
        m.box('grey', (f, p), (f, q), 0, 0.3, 0.5, 1.5)

    # corredor da frente, degraus e corredor de cima
    steps = [(0.3, WALK), (FIRST, WALK)]
    for i in range(ROWS):
        steps += [(FIRST + i * TREAD, WALK + (i + 1) * RISE), (FIRST + (i + 1) * TREAD, WALK + (i + 1) * RISE)]
    m.strip('grey', a0, a1, steps + [(D - 0.5, YT)])
    for i in range(ROWS):
        z, y = FIRST + i * TREAD, WALK + (i + 1) * RISE
        for a, b in blocks:
            # assento e encosto, um banco só por fileira
            m.block('blue', a, b, [(z + 0.8, y), (z + 0.36, y), (z + 0.36, y + SEAT), (z + 0.73, y + SEAT), (z + 0.73, y + BACK), (z + 0.8, y + BACK)])
        for f in aisles:  # meio degrau: a escada sobe duas vezes por fileira
            m.box('_defaultMat', (f, -AISLE / 2), (f, AISLE / 2), z - TREAD / 2, z, y - RISE, y - RISE / 2)

    # paredes laterais, com o alto inclinado como os degraus
    side = [(D, 0), (0, 0), (0, FRONT), (FIRST, FRONT), (ZT, YT + 0.9), (ZT, STAND_TOP), (D, STAND_TOP)]
    m.block('grey', (0, 0), (0, SIDE), side)
    m.block('grey', (1, -SIDE), (1, 0), side)

    # fundo: parede, pilares, cinta, portões no térreo e saídas no corredor de cima
    back = STAND_TOP if top != 'covered' else ROOF_BACK
    m.box('grey', a0, a1, D - 0.5, D - 0.3, 0, back)
    for f in aisles:
        m.box('grey', (f, -SIDE), (f, SIDE), D - 0.3, D, 0, back)
    m.box('grey', a0, a1, D - 0.3, D - 0.1, YT - 0.4, YT)
    for f in mids:
        m.box('road', (f, -1.5), (f, 1.5), D - 0.3, D - 0.24, 0, 2.6)
        m.box('road', (f, -2.4), (f, 2.4), D - 0.3, D - 0.24, YT + 0.9, YT + 1.9)
        m.box('road', (f, -1.8), (f, 1.8), D - 0.56, D - 0.5, YT, YT + 2.1)
    # laje sobre o corredor de cima, nos pilares
    m.box('grey', a0, a1, ZT + 1, D - 0.5, STAND_TOP - 0.35, STAND_TOP)
    for f in aisles:
        m.box('grey', (f, -SIDE / 2), (f, SIDE / 2), ZT + 1, ZT + 1.3, YT, STAND_TOP - 0.35)

    if top == 'covered':
        under = lambda z: ROOF_FRONT + (ROOF_BACK - ROOF_FRONT) * (z + 0.3) / (D + 0.3)  # noqa: E731
        # cabines envidraçadas
        m.strip('glass', a0, a1, [(ZT + 1.5, STAND_TOP), (ZT + 1.5, under(ZT + 1.5))])
        for f, p, q in ribs:
            # mão-francesa que segura o balanço da cobertura
            m.block('grey', (f, p), (f, q), [(D - 0.5, STAND_TOP), (ZT, STAND_TOP), (2.5, under(2.5)), (D - 0.5, under(D - 0.5))])
        m.block('grey', a0, a1, [(D, ROOF_BACK), (D, ROOF_BACK + 0.8), (0.2, ROOF_FRONT + 0.3), (-0.3, ROOF_FRONT)])
        m.block('road', a0, a1, [(-0.36, ROOF_FRONT), (-0.36, ROOF_FRONT + 0.32), (0.2, ROOF_FRONT + 0.34), (0.2, ROOF_FRONT)])
    elif top == 'awning':
        (z0, y0), (z1, y1) = (D - 0.6, STAND_TOP), (2.5, 13.2)  # mastros, de trás para a frente
        slope = (y1 - y0) / (z1 - z0)
        for f, p, q in ribs:
            m.block('road', (f, p), (f, q), [(z0, y0), (z1, y1), (z1, y1 + 0.25), (z0, y0 + 0.25)])
            z = ZT + 0.2
            m.box('road', (f, p), (f, q), z, z + 0.25, YT, y0 + slope * (z - z0))
        n = 4
        for f0, f1 in ((0, 0.5), (0.5, 1)):
            for i in range(n):
                p, q = (f0 + (f1 - f0) * k / n for k in (i, i + 1))
                dp, dq = (0.5 * (1 - (2 * k / n - 1) ** 2) for k in (i, i + 1))  # barriga do toldo
                c = [m.at((p, 0), z0, y0 + 0.2 - dp * 0.4), m.at((q, 0), z0, y0 + 0.2 - dq * 0.4),
                     m.at((q, 0), z1, y1 + 0.2 - dq), m.at((p, 0), z1, y1 + 0.2 - dp)]
                m.face('blue', c)
                m.face('blue', c[::-1])
    elif top == 'tower':  # colunas e vigas que seguram o prédio em cima
        for f, p, q in ribs:
            m.box('grey', (f, p), (f, q), 0, 0.4, FRONT, STAND_TOP - 0.4)
            m.box('grey', (f, p), (f, q), 0, ZT + 1, STAND_TOP - 0.4, STAND_TOP)
    m.save(name)


def tank_png():
    j, data = read(KIT + 'pitsGarage.glb')
    v = j['bufferViews'][j['images'][0]['bufferView']]
    return bytes(data[v.get('byteOffset', 0):][:v['byteLength']])


def s(x):
    """Ponto do módulo a x unidades do kit da ponta (as colisões, SOLID em tools/design_pit.py, usam as mesmas)."""
    return 0, x * UNIT


def garage(name, png, closed=False):
    m = Model()
    a0, a1 = s(0), s(10)
    m.box('_defaultMat', s(0.85), s(9.15), 0, 9.1 * UNIT, 0, FLOOR)
    for x0, x1 in ((0, 0.85), (9.15, 10)):
        m.box('grey', s(x0), s(x1), 0, D, 0, GARAGE_TOP)
    m.box('grey', s(0.85), s(9.15), 9.1 * UNIT, D, 0, GARAGE_TOP)
    m.box('grey', s(0.85), s(9.15), 0, 9.1 * UNIT, DOOR, GARAGE_TOP)
    m.box('grey', s(4.57), s(5.43), 0, 0.85 * UNIT, FLOOR, DOOR)
    # proteção azul no pé das colunas
    for x0, x1 in ((0, 0.85), (4.57, 5.43), (9.15, 10)):
        m.box('blue', s(x0 + 0.02), s(x1 - 0.02), -0.05, 0.3, FLOOR, 1.2)
    if closed:
        z = 0.424 * UNIT
        for x0, x1 in ((0.85, 4.57), (5.43, 9.15)):
            m.box('blue', s(x0), s(x1), z, z + 0.1, FLOOR, DOOR)
            m.box('glass', s(x0 + 0.25), s(x1 - 0.25), z - 0.04, z, 2.3, 2.9)
            mid = (x0 + x1) / 2
            m.box('grey', s(mid - 0.12), s(mid + 0.12), z - 0.06, z, FLOOR + 0.5, FLOOR + 0.62)
            for y in (1.2, 3.3):  # emendas dos painéis da porta
                m.box('road', s(x0), s(x1), z - 0.02, z, y, y + 0.04)
    # letreiro, com o mesmo recorte da imagem do modelo original
    z, y0, y1 = -0.6, DOOR + 0.3, GARAGE_TOP
    m.box('grey', a0, a1, z + 0.02, 0, y0, y1)
    n = 5  # quantas vezes o logo se repete
    m.face('tankco', [m.at(a, z, y) for a, y in ((a1, y0), (a0, y0), (a0, y1), (a1, y1))][::-1],
           [(n, -0.806), (0, -0.806), (0, -0.181), (n, -0.181)])
    m.save(name, png)


def garage_corner():
    m = Model()
    cut = 3.6  # altura do recorte da esquina
    u = UNIT
    m.prism('grey', [(0, 0), (6.31 * u, 0), (W, 3.69 * u), (W, D), (0, D)], 0, cut)
    m.prism('grey', [(0, 0), (W, 0), (W, D), (0, D)], cut, GARAGE_TOP)
    m.box('grey', s(9.58), s(10), 0, 0.42 * u, 1.2, cut)
    m.box('blue', s(9.58), s(10), 0, 0.42 * u, 0, 1.2)
    # porta de serviço e janela na frente
    c = 1.97 * u
    m.box('road', (0, c - 0.6), (0, c + 0.6), -0.05, 0, 0, 2.25)
    m.box('glass', (0, c - 0.4), (0, c + 0.4), -0.08, 0, 0.3, 2.05)
    m.box('road', (0, c + 1.6), (0, c + 3.8), -0.05, 0, 0.95, 2.25)
    m.box('glass', (0, c + 1.7), (0, c + 3.7), -0.08, 0, 1.05, 2.15)
    # entrada de vidro de duas folhas ao lado, com marquise
    c = 6.34 * u
    m.box('road', (0, W), (0, W + 0.05), c - 1.3, c + 1.3, 0, 2.5)
    for d in (-1.18, 0.05):
        m.box('glass', (0, W), (0, W + 0.08), c + d, c + d + 1.13, 0.15, 2.38)
    m.box('grey', (0, W), (0, W + 0.85), c - 1.7, c + 1.7, 2.65, 2.9)
    m.save('pitsGarageCorner')


def office(m):
    """Um andar de escritórios: peitoril, janelas em fita com montantes, testeira azul e laje com platibanda."""
    a0, a1 = s(0), s(10)
    rec = 0.35  # recuo do vidro
    sill, head = 0.95, 2.55
    m.box('grey', a0, a1, rec, D, 0, OFFICE_ROOF)
    m.box('grey', a0, a1, 0, rec, 0, sill)
    m.box('grey', a0, a1, 0, rec, head, OFFICE_ROOF)
    for x in (0, 4.75, 9.5):
        m.box('grey', s(x), s(x + 0.5), 0, rec, sill, head)
    m.strip('glass', s(0.5), s(9.5), [(rec - 0.04, sill), (rec - 0.04, head)])
    for x0 in (0.5, 5.25):
        for k in (1, 2, 3):
            x = x0 + 4.25 * k / 4
            m.box('grey', s(x - 0.03), s(x + 0.03), rec - 0.15, rec, sill, head)
    # testeira e platibanda
    y0, y1, t = 2.95, OFFICE_TOP, 0.4
    m.box('blue', a0, a1, -0.5, -0.02, y0, y1 - 0.08)
    m.box('grey', a0, a1, -0.5, t, y1 - 0.08, y1)
    m.box('grey', a0, a1, -0.02, t, OFFICE_ROOF, y1 - 0.08)
    m.box('grey', a0, a1, D - t, D, OFFICE_ROOF, y1)
    for x0, x1, out in ((0, 0.4 / UNIT, -0.03), (10 - 0.4 / UNIT, 10, 0.03)):
        m.box('grey', s(x0), s(x1), t, D - t, OFFICE_ROOF, y1)
        e = 0 if out < 0 else W
        m.box('blue', (0, min(e, e + out)), (0, max(e, e + out)), -0.5, D, y0, y1 - 0.08)


def office_roof():
    """O mesmo andar com outro em cima, recuado, de telhado de duas águas com a empena para a frente."""
    m = Model()
    office(m)
    e, y0, y1, y2 = 1.2, OFFICE_ROOF, 6.0, 7.6  # recuo, laje, beiral e cumeeira
    mid = W / 2
    gable = [(e, y0), (e, y1), (mid, y2), (W - e, y1), (W - e, y0)]
    up = lambda z, pts: [m.at((0, x), z, y) for x, y in pts]  # noqa: E731
    m.face('grey', up(e, gable)[::-1])
    m.face('grey', up(D - e, gable))
    for x, out in ((e, 1), (W - e, -1)):
        c = [m.at((0, x), z, y) for z, y in ((e, y0), (e, y1), (D - e, y1), (D - e, y0))]
        m.face('grey', c[::out])
    # janela da empena, com o alto inclinado como o telhado
    k = (y2 - y1) / (mid - e)
    x0 = e + 1.5
    win = [(x0, 4.6), (x0, y1 - 0.35 + 1.5 * k), (mid, y2 - 0.35), (W - x0, y1 - 0.35 + 1.5 * k), (W - x0, 4.6)]
    m.face('glass', up(e - 0.05, win)[::-1])
    for x in (x0 + (mid - x0) / 2, mid, mid + (mid - x0) / 2):
        m.box('grey', (0, x - 0.06), (0, x + 0.06), e - 0.12, e, 4.6, y2 - 0.35 - abs(x - mid) * k)
    # telhado
    over, t = 0.6, 0.22
    for d in (-1, 1):
        eave = (mid + d * (mid - e + over), y1 - over * k)
        slab = [(mid, y2), eave, (eave[0], eave[1] + t), (mid, y2 + t)]
        z0, z1 = e - over, D - e + over
        f, b = up(z0, slab), up(z1, slab)
        m.face('blue', f[::d])
        m.face('blue', b[::-d])
        for i in range(4):
            q = (i + 1) % 4
            m.face('blue', [f[i], b[i], b[q], f[q]][::d])
    m.save('pitsOfficeRoof')


def radar():
    """Leva o radar à altura RADAR, em volta do meio da base dele (pode rodar de novo)."""
    path = KIT + 'radarEquipment.glb'
    j, data = read(path)
    accs = [j['accessors'][i] for i in {p['attributes']['POSITION'] for p in j['meshes'][0]['primitives']}]
    lo = np.min([a['min'] for a in accs], 0)
    hi = np.max([a['max'] for a in accs], 0)
    mid = np.array([(lo[0] + hi[0]) / 2, 0, (lo[2] + hi[2]) / 2])
    k = RADAR / UNIT / hi[1]
    for a in accs:
        v = j['bufferViews'][a['bufferView']]
        o, step = v.get('byteOffset', 0) + a.get('byteOffset', 0), v.get('byteStride', 12)
        pts = []
        for i in range(a['count']):
            p = (np.array(struct.unpack_from('<3f', data, o + i * step)) - mid) * k + mid
            struct.pack_into('<3f', data, o + i * step, *p)
            pts.append(struct.unpack_from('<3f', data, o + i * step))
        a['min'], a['max'] = np.min(pts, 0).tolist(), np.max(pts, 0).tolist()
    write(path, j, bytes(data))


if __name__ == '__main__':
    stand('grandStand')
    stand('grandStandCovered', 'covered')
    stand('grandStandAwning', 'awning')
    stand('grandStandTower', 'tower')
    stand('grandStandRound', corner=True)
    stand('grandStandCoveredRound', 'covered', corner=True)
    image = tank_png()
    garage('pitsGarage', image)
    garage('pitsGarageClosed', image, closed=True)
    garage_corner()
    floor = Model()
    office(floor)
    floor.save('pitsOffice')
    office_roof()
    radar()
    print(f'// em unidades do kit: STAND_TOP {STAND_TOP / UNIT:.3f}, GARAGE_TOP {GARAGE_TOP / UNIT:.3f}, '
          f'OFFICE_ROOF {OFFICE_ROOF / UNIT:.3f}')

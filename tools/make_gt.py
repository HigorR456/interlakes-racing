"""Gera assets/models/vehicles/gt-coupe.glb: um cupê GT de endurance, low-poly, de desenho próprio.

As medidas abaixo são em metros de um carro de verdade (4,5 x 2,1 x 1,3, entre-eixos 2,65); no fim tudo é
multiplicado por SCALE, o tamanho dos outros carros. Frente em +Z, rodas no chão em y = 0. Só a metade x > 0
é desenhada: a outra é o espelho (menos os números das portas).

A lataria é uma malha de linhas (ROWS, da soleira até o meio do capô) por estações ao longo do carro. Cada
linha tem a largura e a altura dadas em alguns pontos; nas caixas de roda a borda de baixo segue o arco.
As cores são materiais lisos, sem textura; o de nome `paint` é o que `paint`, em src/Cars.ts, troca.

Uso: python3 tools/make_gt.py (só a biblioteca padrão)
"""
import json
import math
import struct

PATH = 'assets/models/vehicles/gt-coupe.glb'
SCALE = 0.62
SMOOTH = math.cos(math.radians(27))  # quinas mais fechadas que isto ficam vivas
NUMBER = '27'
STRIPE = .42  # largura da faixa central, na parte do capô entre as saídas de ar

# cor sRGB, aspereza, brilho próprio
MATERIALS = {
    'paint': ('#0b8a96', 0.32, 0),
    'accent': ('#ffae00', 0.4, 0),
    'white': ('#f4f5f7', 0.45, 0),
    'carbon': ('#1d2025', 0.5, 0),
    'black': ('#0a0b0d', 0.9, 0),
    'glass': ('#10202c', 0.08, 0),
    'tire': ('#17181a', 0.95, 0),
    'rim': ('#c3c8d0', 0.3, 0),
    'steel': ('#6d727a', 0.45, 0),
    'lamp': ('#f4faff', 0.2, 0.9),
    'tail': ('#ff1a1a', 0.3, 0.8),
}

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


# ---------------------------------------------------------------- lataria

FRONT_AXLE, REAR_AXLE = 1.35, -1.30
WHEEL_R = 0.36
ARCH_F, ARCH_R = 0.415, 0.425  # raio das caixas de roda
NOSE, TAIL = 2.28, -2.20
FLOOR = 0.16  # borda de baixo da lataria; splitter, saias e difusor ficam abaixo dela
F0, F1 = FRONT_AXLE + ARCH_F, FRONT_AXLE - ARCH_F
R0, R1 = REAR_AXLE + ARCH_R, REAR_AXLE - ARCH_R

# Linhas da lataria: (z, largura, altura). As cinco primeiras são a lateral; as outras, a parte de cima.
SILL, LOW, WAIST, HIGH, SHOULDER, CREST, H1, H2, H3, MID = range(10)
ROWS = [
    # soleira
    [(NOSE, .93, FLOOR), (F0, .965, FLOOR), (FRONT_AXLE, .995, FLOOR), (F1, .965, FLOOR), (.55, .90, FLOOR), (-.3, .895, FLOOR),
     (R0, 1.0, FLOOR), (REAR_AXLE, 1.05, FLOOR), (R1, 1.02, .22), (TAIL, .95, .30)],
    [(NOSE, .935, .21), (F0, .97, .24), (FRONT_AXLE, .995, .26), (F1, .965, .27), (.55, .885, .28), (-.3, .88, .28),
     (R0, 1.0, .29), (REAR_AXLE, 1.05, .30), (R1, 1.025, .34), (TAIL, .955, .39)],
    [(NOSE, .935, .45), (F0, .97, .46), (FRONT_AXLE, .99, .47), (F1, .95, .48), (.55, .855, .50), (-.3, .86, .52),
     (R0, 1.005, .55), (REAR_AXLE, 1.055, .57), (R1, 1.03, .60), (TAIL, .96, .63)],
    [(NOSE, .925, .55), (F0, .965, .60), (FRONT_AXLE, .98, .65), (F1, .935, .64), (.55, .87, .66), (-.3, .885, .69),
     (R0, 1.0, .74), (REAR_AXLE, 1.045, .77), (R1, 1.02, .77), (TAIL, .95, .77)],
    # quina de cima dos para-lamas
    [(NOSE, .90, .665), (F0, .925, .765), (FRONT_AXLE, .93, .845), (F1, .895, .81), (.55, .85, .785), (-.3, .86, .82),
     (R0, .955, .90), (REAR_AXLE, .995, .945), (R1, .975, .935), (TAIL, .92, .895)],
    [(NOSE, .83, .69), (F0, .82, .81), (FRONT_AXLE, .80, .89), (F1, .775, .855), (.55, .77, .825), (-.3, .765, .845),
     (R0, .81, .94), (REAR_AXLE, .85, .985), (R1, .84, .965), (TAIL, .81, .915)],
    # vale entre o para-lama e o capô
    [(NOSE, .56, .665), (F0, .60, .745), (FRONT_AXLE, .62, .775), (F1, .64, .80), (.55, .66, .82), (-.3, .66, .82),
     (R0, .66, .88), (REAR_AXLE, .66, .895), (R1, .63, .90), (TAIL, .56, .90)],
    [(NOSE, .48, .67), (F0, .49, .77), (FRONT_AXLE, .50, .82), (F1, .53, .85), (.55, .56, .87), (-.3, .56, .87),
     (R0, .56, .89), (REAR_AXLE, .56, .90), (R1, .53, .905), (TAIL, .48, .905)],
    [(NOSE, .24, .675), (F0, .20, .785), (FRONT_AXLE, .20, .835), (F1, .23, .865), (.55, .28, .885), (-.3, .28, .885),
     (R0, .28, .89), (REAR_AXLE, .28, .905), (R1, .27, .91), (TAIL, .24, .91)],
    [(NOSE, 0, .675), (F0, 0, .775), (FRONT_AXLE, 0, .82), (F1, 0, .85), (.55, 0, .885), (-.3, 0, .885),
     (R0, 0, .89), (REAR_AXLE, 0, .905), (R1, 0, .91), (TAIL, 0, .91)],
]
row_x = lambda r, z: curve([(k[0], k[1]) for k in ROWS[r]], z)  # noqa: E731
row_y = lambda r, z: curve([(k[0], k[2]) for k in ROWS[r]], z)  # noqa: E731


def nose_z(x, y):
    """Para-choque dianteiro visto de cima: arredondado, e mais deitado no meio acima das entradas de ar."""
    t = x / .93
    return NOSE - .30 * t**2.3 - max(0, y - .45) * (.62 - .42 * t) - max(0, .30 - y) * .15


def tail_z(x, y):
    t = x / .95
    return TAIL + .17 * t**2.5 + max(0, .80 - y) * .16 - max(0, y - .84) * .35


def stations():
    """(z, arco): `arco` é a altura da borda da caixa de roda, ou None fora dela."""
    out = [(NOSE, None), ((NOSE + F0) / 2, None), (F0, None)]
    for axle, r, steps in ((FRONT_AXLE, ARCH_F, 10), (REAR_AXLE, ARCH_R, 10)):
        for i in range(steps + 1):
            a = math.pi * i / steps
            out.append((axle + r * math.cos(a), WHEEL_R + r * math.sin(a)))
        if axle == FRONT_AXLE:
            out += [(z, None) for z in (F1, .88, .68, .30, -.12, -.50, -.79, R0)]
    return out + [(R1, None), ((R1 + TAIL) / 2, None), (TAIL, None)]


ST = stations()


def body_point(r, i):
    z, arch = ST[i]
    x, y = row_x(r, z), row_y(r, z)
    if arch is not None and r < SHOULDER:
        top = row_y(SHOULDER, z)
        y = max(y, arch + (top - arch) * (0, .16, .42, .72)[r]) if r else arch
    if z > F0:  # daqui até o bico as estações se curvam com o para-choque
        z = F0 + (nose_z(row_x(r, NOSE), row_y(r, NOSE)) - F0) * (z - F0) / (NOSE - F0)
    elif z < R1:
        z = R1 + (tail_z(row_x(r, TAIL), row_y(r, TAIL)) - R1) * (z - R1) / (TAIL - R1)
    return x, y, z


def side_x(y, z):
    """Largura da lateral na altura y (para as portas)."""
    pts = [(row_y(r, z), row_x(r, z)) for r in range(SILL, SHOULDER + 1)]
    for (ya, xa), (yb, xb) in zip(pts, pts[1:]):
        if y <= yb:
            return xa + (xb - xa) * (y - ya) / (yb - ya)
    return pts[-1][1]


def top_y(x, z):
    """Altura do capô e da tampa traseira na largura x."""
    pts = [(row_x(r, z), row_y(r, z)) for r in range(MID, SHOULDER - 1, -1)]
    for (xa, ya), (xb, yb) in zip(pts, pts[1:]):
        if x <= xb:
            return ya + (yb - ya) * (x - xa) / (xb - xa)
    return pts[-1][1]


def shell(m):
    P = [[body_point(r, i) for i in range(len(ST))] for r in range(10)]
    at = lambda z: next(i for i, s in enumerate(ST) if abs(s[0] - z) < 1e-6 and s[1] is None)  # noqa: E731
    cell = lambda r0, r1, i0, i1: [P[r0][i0], P[r0][i1], P[r1][i1], P[r1][i0]]  # noqa: E731
    for z, low, high in ((.88, .03, -.02), (.68, .08, -.05), (-.50, -.12, .08), (-.79, -.03, .0)):  # inclina as aberturas da lateral
        for r, dz in ((LOW, low), (WAIST, (low + high) / 2), (HIGH, high)):
            P[r][at(z)] = add(P[r][at(z)], (0, 0, dz))
    holes = set()

    def opening(r0, r1, i0, i1, inward):
        holes.update((r, i) for r in range(r0, r1) for i in range(i0, i1))
        ring = ([P[r0][i] for i in range(i0, i1 + 1)] + [P[r][i1] for r in range(r0 + 1, r1)]
                + [P[r1][i] for i in range(i1, i0 - 1, -1)] + [P[r][i0] for r in range(r1 - 1, r0, -1)])
        m.recess(ring, 0, 'carbon', 'black', inward=inward)
        return cell(r0, r1, i0, i1)

    # saída de ar atrás da roda dianteira, com três aletas
    a, b, c, d = opening(LOW, HIGH, at(.88), at(.68), (-.09, 0, 0))
    for t in (.25, .5, .75):
        p, q = mix(a, d, t), mix(b, c, t)
        m.bar('paint', add(p, (-.02, 0, 0)), add(q, (-.002, .02, 0)), (-.05, -.01, 0), (0, .016, 0))
    # tomada de ar na frente da roda traseira
    a, b, c, d = opening(LOW, HIGH, at(-.50), at(-.79), (-.12, 0, -.05))
    for t in (.33, .66):
        m.bar('paint', add(mix(a, d, t), (-.012, 0, 0)), add(mix(b, c, t), (-.012, 0, 0)), (-.07, 0, 0), (0, .018, 0))

    # saídas de ar do capô: a primeira grande, do radiador; a segunda na base do para-brisa
    front = [i for i, s in enumerate(ST) if F1 - 1e-6 < s[0] < F0 + 1e-6 and s[1] is not None]
    for i0, i1, slats in ((front[2], front[6], 4), (front[8], at(.68), 2)):
        a, b, c, d = opening(H2, H3, i0, i1, (0, -.07, 0))
        for k in range(slats):
            t = (k + .55) / slats
            p, q = mix(a, b, t), mix(d, c, t)
            p, q = mix(p, q, .03), mix(p, q, .97)
            m.bar('paint', add(p, (0, .008, .02)), add(q, (0, .008, .02)), (0, -.024, -.036), (0, -.012, .004))
    # persianas em cima da roda dianteira
    i0 = front[4]
    a, b, c, d = opening(CREST, H1, i0, front[7], (0, -.05, 0))
    for k in range(3):
        t = (k + .6) / 3
        m.bar('carbon', add(mix(a, b, t), (0, .003, 0)), add(mix(d, c, t), (0, .003, 0)), (0, -.03, .035), (0, -.01, 0))

    for r in range(9):
        for i in range(len(ST) - 1):
            z0, z1 = ST[i][0], ST[i + 1][0]
            hidden = r >= H1 and z0 < .31 and z1 > R0 - .1  # debaixo da cabine
            if (r, i) in holes or hidden:
                continue
            m.poly('accent' if r == SILL and F1 >= z0 and z1 >= R0 else 'paint', *cell(r, r + 1, i, i + 1))

    # caixas de roda: borda alargada, teto e parede de dentro
    for axle, rad, lip in ((FRONT_AXLE, ARCH_F, .022), (REAR_AXLE, ARCH_R, .05)):
        idx = [i for i, s in enumerate(ST) if s[1] is not None and abs(s[0] - axle) < rad + 1e-6]
        edge = [P[SILL][i] for i in idx]
        edge = [(edge[0][0], FLOOR, edge[0][2])] + edge + [(edge[-1][0], P[SILL][idx[-1] + 1][1], edge[-1][2])]
        grow = [(0, 0, 1)] + [(0, math.sin(math.pi * k / (len(idx) - 1)), math.cos(math.pi * k / (len(idx) - 1))) for k in range(len(idx))] + [(0, 0, -1)]
        outer = [add(add(p, mul(g, .042)), (-.012, 0, 0)) for p, g in zip(edge, grow)]
        rim = [add(add(p, mul(g, .012)), (lip, 0, 0)) for p, g in zip(edge, grow)]
        deep = [(.56, p[1], p[2]) for p in edge]
        for k in range(len(edge) - 1):
            m.poly('paint', outer[k], rim[k], rim[k + 1], outer[k + 1])
            m.poly('carbon', rim[k], edge[k], edge[k + 1], rim[k + 1])
            m.poly('black', edge[k], deep[k], deep[k + 1], edge[k + 1])
        m.poly('black', *deep[::-1])

    # faixa no meio do capô e da tampa traseira
    for i in range(len(ST) - 1):
        if ST[i][0] < .6 and ST[i + 1][0] > R0 - .1:
            continue
        up = (0, .004, 0)
        a, b, c, d = P[MID][i], mix(P[MID][i], P[H3][i], STRIPE), mix(P[MID][i + 1], P[H3][i + 1], STRIPE), P[MID][i + 1]
        m.poly('accent', *[add(p, up) for p in (a, b, c, d)])

    return P


def front_end(m, P):
    cols = [SHOULDER, CREST, H1, H2, H3, MID]
    xs = [P[r][0][0] for r in cols]
    # alturas das divisões do para-choque em cada coluna, de baixo para cima
    lv = {SHOULDER: [P[r][0][1] for r in range(5)], CREST: [FLOOR, .22, .45, .545], H1: [FLOOR, .23, .45, .575],
          H2: [FLOOR, .20, .47, .53], H3: [FLOOR, .20, .49, .55], MID: [FLOOR, .20, .49, .55]}
    G = []
    for r, x in zip(cols, xs):
        if r == SHOULDER:
            G.append([P[k][0] for k in range(5)])
        else:
            G.append([(x, y, nose_z(x, y)) for y in lv[r]] + [P[r][0]])
    quad = lambda c0, c1, k0, k1: [G[c1][k0], G[c0][k0], G[c0][k1], G[c1][k1]]  # noqa: E731
    for c in range(5):
        for k in range(4):
            if (c in (3, 4) and k == 1) or (c == 1 and k in (1, 3)):
                continue
            m.poly('carbon' if k == 0 else 'paint', *quad(c, c + 1, k, k + 1))

    # grade central: grande e funda, com duas lâminas e a argola de reboque
    ring = [G[5][1], G[4][1], G[3][1], G[3][2], G[4][2], G[5][2]]
    m.recess(ring, 0, 'carbon', 'black', skip=(5,), inward=(0, 0, -.16))
    for t in (.32, .66):
        for c0, c1 in ((5, 4), (4, 3)):
            p, q = mix(G[c0][1], G[c0][2], t), mix(G[c1][1], G[c1][2], t)
            m.bar('carbon', add(p, (0, 0, -.04)), add(q, (0, 0, -.04)), (0, .014, 0), (0, .01, -.06))
    p, q = mix(G[4][1], G[5][1], -.05), mix(G[4][2], G[5][2], -.05)
    m.bar('carbon', add(p, (0, 0, -.03)), add(q, (0, 0, -.03)), (.018, 0, 0), (0, 0, -.08))

    a, b = [add(mix(G[5][k], G[4][k], STRIPE), (0, .002, .004)) for k in (2, 4)]  # a faixa desce até a grade
    c, d = [add(mix(G[5][k], G[4][k], STRIPE), (0, .002, .004)) for k in (3, 4)]
    m.poly('accent', add(G[5][2], (0, 0, .004)), a, c, add(G[5][3], (0, .002, .004)))
    m.poly('accent', add(G[5][3], (0, .002, .004)), c, d, add(G[5][4], (0, .004, .002)))

    # entradas laterais (freios), com duas lâminas inclinadas
    a, b, c, d = quad(1, 2, 1, 2)
    m.recess([a, b, c, d], 0, 'carbon', 'black', inward=(0, 0, -.14))
    for t in (.36, .68):
        m.bar('paint', add(mix(a, d, t), (0, 0, -.015)), add(mix(b, c, t), (0, .01, -.015)), (0, .02, 0), (0, .01, -.07))

    # faróis: nicho escuro, dois projetores e a assinatura de LED embaixo e na ponta
    a, b, c, d = quad(1, 2, 3, 4)
    n = normal([a, b, c, d])
    fa, fb, fc, fd = m.recess([a, b, c, d], .055, 'carbon', 'black')
    at = lambda u, v: mix(mix(fa, fb, u), mix(fd, fc, u), v)  # noqa: E731
    ux, uy = unit(sub(fb, fa)), unit(cross(n, sub(fb, fa)))
    for u, r in ((.34, .031), (.68, .037)):
        o = at(u, .58)
        disc = lambda rad, h: [add(add(o, mul(n, h)), add(mul(ux, rad * math.cos(k * math.pi / 4)), mul(uy, rad * math.sin(k * math.pi / 4)))) for k in range(8)]  # noqa: E731,B023
        m.loft('steel', disc(r + .012, 0), disc(r + .008, .022), caps=False)
        m.loft('lamp', disc(r, .002), disc(r * .75, .03))
    m.bar('lamp', at(.04, .05), at(.96, .05), mul(n, .042), mul(uy, .016))
    m.bar('lamp', at(.95, .08), at(.95, .86), mul(n, .042), mul(ux, -.016))
    m.bar('accent', add(b, mul(n, .002)), add(c, mul(n, .002)), mul(ux, .012), mul(n, .004))

    # splitter: acompanha o para-choque, sobra na frente e fecha nas pontas com uma aba
    outline = [(x, nose_z(min(x, .93), .2) + .10 - .02 * x) for x in (0, .24, .48, .72, .90)] + [(1.01, 1.93), (1.02, F0 + .01)]
    inner = [(x, F0 + .01) for x, _ in outline]
    for (xa, za), (xb, zb), (ia, ja), (ib, jb) in zip(outline, outline[1:], inner, inner[1:]):
        lo, hi = .085, .115
        m.poly('carbon', (xa, hi, za), (xb, hi, zb), (ib, hi, jb), (ia, hi, ja))
        m.poly('black', (ia, lo, ja), (ib, lo, jb), (xb, lo, zb - .02), (xa, lo, za - .02))
        m.poly('accent', (xa, lo, za - .02), (xb, lo, zb - .02), (xb, hi, zb), (xa, hi, za))
    m.poly('black', *[(x, .115, z - .07) for x, z in outline[4::-1]], *[(x, FLOOR + .01, z - .12) for x, z in outline[:5]])
    m.loft('carbon', [(1.0, .09, 1.79), (1.0, .09, 1.97), (1.0, .20, 1.91), (1.0, .23, 1.79)],
           [(1.02, .09, 1.79), (1.02, .09, 1.97), (1.02, .20, 1.91), (1.02, .23, 1.79)])
    # aletas (canards) nas quinas do para-choque
    for y, w in ((.30, .10), (.45, .085)):
        z0, z1 = nose_z(.90, y) - .005, F0 + .035
        lower = [(.90, y - .012, z0), (.955, y + .085, z1), (.965 + w, y + .10, z1), (.95 + w * .75, y + .015, z0 - .06)]
        m.loft('carbon', lower, [add(p, (0, .012, 0)) for p in lower])


def rear_end(m, P):
    cols = [SHOULDER, CREST, H1, H2, H3, MID]
    last = len(ST) - 1
    lv = [.30, .39, .63, .77]
    G = [[P[k][last] for k in range(5)] if r == SHOULDER else
         [(P[r][last][0], y, tail_z(P[r][last][0], y)) for y in lv] + [P[r][last]] for r in cols]
    quad = lambda c0, c1, k0, k1: [G[c0][k0], G[c1][k0], G[c1][k1], G[c0][k1]]  # noqa: E731
    for c in range(5):
        for k in range(4):
            if (k == 2) or (c == 1 and k == 1):
                continue
            m.poly('carbon' if k == 0 else 'paint', *quad(c, c + 1, k, k + 1))
    # saída de ar atrás de cada roda
    a, b, c, d = quad(1, 2, 1, 2)
    m.recess([a, b, c, d], 0, 'carbon', 'black', inward=(0, 0, .10))
    for t in (.3, .6):
        m.bar('paint', add(mix(a, d, t), (0, 0, .01)), add(mix(b, c, t), (0, 0, .01)), (0, .018, 0), (0, 0, .05))
    # faixa escura de ponta a ponta com as lanternas
    ring = [G[c][2] for c in range(6)] + [G[c][3] for c in range(5, -1, -1)]
    m.recess(ring, 0, 'carbon', 'black', skip=(5,), inward=(0, 0, .05))
    on = lambda c, t, v: add(mix(mix(G[c][2], G[c][3], v), mix(G[c + 1][2], G[c + 1][3], v), t), (0, 0, .006))  # noqa: E731
    for v in (.16, .68):
        m.bar('tail', on(0, .3, v), on(1, .0, v), (0, .022, 0), (0, 0, .04))
        m.bar('tail', on(1, .0, v), on(1, .92, v), (0, .022, 0), (0, 0, .04))
    m.bar('tail', on(1, .84, .16), on(1, .92, .68), (.022, 0, 0), (0, 0, .04))
    for c in (2, 3, 4):
        m.bar('tail', on(c, 0, .44), on(c, 1, .44), (0, .012, 0), (0, 0, .04))
    # borda da tampa, virada para cima
    lip = [P[r][last] for r in cols[1:]]
    for a, b in zip(lip, lip[1:]):
        m.loft('carbon', [add(a, (0, -.012, .10)), add(a, (0, -.012, 0)), add(a, (0, .04, -.035))],
               [add(b, (0, -.012, .10)), add(b, (0, -.012, 0)), add(b, (0, .04, -.035))])
    # escapamentos no meio
    for x in (.085,):
        o = (x, .50, tail_z(0, .5))
        ring = lambda r, z: [(o[0] + r * math.cos(k * math.pi / 5), o[1] + r * math.sin(k * math.pi / 5), o[2] + z) for k in range(10)]  # noqa: E731
        out, inn = ring(.062, -.05), ring(.048, -.05)
        m.loft('steel', ring(.062, .02), out, caps=False)
        for k in range(10):
            m.poly('steel', inn[k], inn[(k + 1) % 10], out[(k + 1) % 10], out[k])
        m.poly('black', *[(x_, y_, z_ + .02) for x_, y_, z_ in inn[::-1]])

    # difusor: rampa, laterais e lâminas verticais
    y0, z0, y1 = .10, -1.70, .315
    end = lambda x: tail_z(x, y1) - .07  # noqa: E731
    xs = (0, .34, .62, .90)
    for xa, xb in zip(xs, xs[1:]):
        sec = lambda x: [(x, y0, z0), (x, y0 + .02, z0), (x, y1 + .02, end(x)), (x, y1, end(x))]  # noqa: E731
        m.loft('black', sec(xa), sec(xb), caps=xb == .90)
        m.bar('accent', (xa, y1, end(xa) - .004), (xb, y1, end(xb) - .004), (0, .022, 0), (0, 0, .012))
    for x, h in ((.14, 0), (.34, 0), (.54, 0), (.74, 0), (.90, .02)):
        z1 = end(x)
        fin = [(x, .095, z0 - .02), (x, .095, z1 + .10), (x, .15, z1 - .035 - h), (x, y1 + h, z1 - .035 - h), (x, y1 + h, z1 + .02), (x, y0 + .02, z0 - .02)]
        m.loft('carbon', fin, [add(p, (.016, 0, 0)) for p in fin])
    m.box('tail', (0, .345, tail_z(0, .35) - .012), (.035, .385, tail_z(0, .35) + .03))  # luz de chuva


def cabin(m):
    # base do para-brisa e das janelas (b), teto (t, r) e base do vidro de trás (g)
    b = [(0, .865, .84), (.38, .86, .765), (.655, .83, .50), (.735, .815, .33), (.765, .835, -.30), (.765, .885, -.80), (.665, .90, -1.32)]
    t = [(0, 1.215, .00), (.33, 1.203, -.035), (.515, 1.165, -.13), (.555, 1.14, -.20), (.575, 1.142, -.44), (.55, 1.12, -.84), (.47, 1.045, -1.22)]
    r = [(0, 1.20, -.80), (.31, 1.19, -.80), (.485, 1.16, -.80)]
    g = [(0, .945, -1.64), (.27, .945, -1.62), (.47, .935, -1.55)]

    # para-brisa em dois panos por lado, com faixa escura em cima
    m.framed('carbon', 'glass', [b[0], b[1], t[1], t[0]], (.03, 0, .07, 0), 0)
    m.framed('carbon', 'glass', [b[1], b[2], t[2], t[1]], (.03, .02, .07, 0), 0)
    m.poly('paint', b[2], b[3], t[3], t[2])  # coluna A
    m.framed('carbon', 'glass', [b[3], b[4], t[4], t[3]], (.035, .022, .018, .02))
    m.framed('carbon', 'glass', [b[4], b[5], t[5], t[4]], (.035, .05, .018, .022))
    # coluna C, com a tomada de ar do motor
    ring = [mix(mix(b[5], b[6], u), mix(t[5], t[6], u), v) for u, v in ((.12, .30), (.72, .30), (.60, .80), (.12, .80))]
    quad = [b[5], b[6], t[6], t[5]]
    for i in range(4):
        m.poly('paint', quad[i], quad[(i + 1) % 4], ring[(i + 1) % 4], ring[i])
    m.recess(ring, .03, 'carbon', 'black')
    for k in (.33, .66):
        m.bar('paint', mix(ring[0], ring[1], k), mix(ring[3], ring[2], k), (-.03, 0, 0), (0, 0, -.018))
    m.poly('paint', b[6], g[2], t[6])
    m.poly('paint', t[6], g[2], r[2], t[5])
    # teto
    m.poly('paint', t[0], t[1], r[1], r[0])
    m.poly('paint', t[1], t[2], r[2], r[1])
    m.poly('accent', *[add(p, (0, .004, 0)) for p in (t[0], mix(t[0], t[1], .27), mix(r[0], r[1], .285), r[0])])
    m.poly('paint', t[2], t[3], t[4], r[2])
    m.poly('paint', r[2], t[4], t[5])
    # vidro de trás, com persianas
    a = m.framed('carbon', 'glass', [r[0], r[1], g[1], g[0]], (.03, 0, .04, 0), 0)
    c = m.framed('carbon', 'glass', [r[1], r[2], g[2], g[1]], (.03, .035, .04, 0), 0)
    for k in (.30, .50, .70, .90):
        for q in (a, c):
            m.bar('carbon', mix(q[0], q[3], k), mix(q[1], q[2], k), (0, .03, -.012), (0, .006, .03))
    # saia escondida na lataria, para não sobrar fresta na base
    base = b + [g[2], g[1], g[0]]
    for p, q in zip(base, base[1:]):
        m.poly('carbon', add(p, (0, -.09, 0)), add(q, (0, -.09, 0)), q, p)
    # tomada de ar do teto
    m.loft('carbon', [(0, 1.205, -.20), (.13, 1.20, -.20), (.11, 1.255, -.22), (0, 1.262, -.22)],
           [(0, 1.19, -.62), (.09, 1.19, -.62), (.08, 1.205, -.62), (0, 1.207, -.62)], cap_mat='black')
    # antenas
    m.loft('black', [(.20, 1.19, -.66), (.21, 1.19, -.66), (.21, 1.19, -.74), (.20, 1.19, -.74)],
           [(.20, 1.27, -.71), (.21, 1.27, -.71), (.21, 1.27, -.74), (.20, 1.27, -.74)])


def aero(m):
    # assoalho
    m.box('black', (0, .10, REAR_AXLE - .45), (.56, .17, F0 + .02))
    m.box('black', (.5, .10, R0 + .005), (.86, .165, F1 - .005))
    # saias largas, com a ponta de trás virada para cima
    prof = [(F1 - .005, 1.02), (.68, 1.02), (.30, 1.03), (-.12, 1.045), (-.50, 1.06), (R0 + .005, 1.085)]
    sec = lambda z, o: [(row_x(SILL, z) - .06, .085, z), (o, .085, z), (o, .112, z), (row_x(SILL, z) - .015, .168, z)]  # noqa: E731
    for (za, oa), (zb, ob) in zip(prof, prof[1:]):
        m.loft('carbon', sec(za, oa), sec(zb, ob), caps=za == prof[0][0] or zb == prof[-1][0])
        m.bar('accent', (oa, .088, za), (ob, .088, zb), (.006, 0, 0), (0, .02, 0))
    fin = [(1.06, .10, R0 + .30), (1.085, .10, R0 + .01), (1.085, .27, R0 + .01), (1.08, .27, R0 + .07)]
    m.loft('carbon', fin, [add(p, (-.016, 0, 0)) for p in fin])

    # asa traseira: perfil principal, flap, placas laterais e suportes "pescoço de cisne" por cima
    foil = lambda x, z, y, c, tilt, droop=0: [  # noqa: E731
        (x, y - droop + c * (v * math.cos(tilt) + u * math.sin(tilt)), z - c * (u * math.cos(tilt) - v * math.sin(tilt)))
        for u, v in ((0, 0), (.10, .05), (.45, .055), (1, .02), (1, 0), (.55, -.055), (.15, -.045))]
    for xa, xb, da, db in ((0, .45, 0, 0), (.45, .94, 0, .035)):
        m.loft('carbon', foil(xa, -1.93, 1.285, .30, .10, da), foil(xb, -1.93, 1.285, .30, .10, db), caps=False)
        m.loft('accent', foil(xa, -2.215, 1.335, .12, .42, da), foil(xb, -2.215, 1.335, .12, .42, db), caps=False)
    plate = [(.94, 1.30, -1.89), (.94, 1.385, -2.02), (.94, 1.41, -2.36), (.94, 1.17, -2.36), (.94, 1.13, -2.24), (.94, 1.17, -1.92)]
    m.loft('paint', plate, [add(p, (.018, 0, 0)) for p in plate])
    m.bar('accent', (.958, 1.215, -1.96), (.958, 1.205, -2.34), (.003, 0, 0), (0, .03, 0))
    neck = [(1.72, .89), (1.70, 1.10), (1.80, 1.32), (1.93, 1.375), (2.05, 1.36), (2.05, 1.315), (1.95, 1.325), (1.86, 1.27), (1.80, 1.10), (1.90, .89)]
    left = [(.40, y, -z) for z, y in neck]
    right = [add(p, (.022, 0, 0)) for p in left]
    n = len(neck)
    for i in range(n // 2 - 1 + 1):  # a chapa é côncava: vai em quadriláteros entre a borda da frente e a de trás
        j = n - 1 - i
        if i + 1 < j:
            for side, flip in ((left, False), (right, True)):
                q = [side[i], side[i + 1], side[j - 1], side[j]]
                m.poly('carbon', *(q if normal(q)[0] * (1 if flip else -1) > 0 else q[::-1]))
    for i in range(n):
        q = [left[i], left[(i + 1) % n], right[(i + 1) % n], right[i]]
        m.poly('carbon', *q[::-1])

    # retrovisores
    m.bar('carbon', (.70, .86, .28), (.94, .925, .25), (0, .018, 0), (0, .004, -.05))
    ring = lambda x, s: [(x, .945 + s * a, .235 + s * c) for a, c in ((-.045, .02), (.0, .075), (.045, .03), (.045, -.05), (-.045, -.05))]  # noqa: E731
    m.loft('accent', ring(.90, 1), ring(1.04, .8))
    m.poly('glass', *[(x, y, .182) for x, y in ((1.02, .915), (.91, .908), (.91, .982), (1.02, .975))])
    # pinos do capô e bocal de abastecimento
    for x, z in ((.38, 1.93), (.12, .72)):
        y = top_y(x, z) if z < F0 else .738
        m.loft('steel', [(x + .02 * math.cos(k * math.pi / 3), y - .02, z + .02 * math.sin(k * math.pi / 3)) for k in range(6)],
               [(x + .014 * math.cos(k * math.pi / 3), y + .010, z + .014 * math.sin(k * math.pi / 3)) for k in range(6)])


# ---------------------------------------------------------------- números das portas

SEGMENTS = {'0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg'}


def door_number(m, side):
    """Placa branca com o número, colada na porta; `side` 1 ou -1. Cada pedaço segue a lateral."""
    zc, y0, y1, w = .09, .335, .635, .225

    def patch(mat, u0, u1, v0, v1, lift):
        """u: da esquerda para a direita de quem olha; v: de baixo para cima (em metros, a partir do meio e da base)."""
        cuts = sorted({v0, v1} | {k - y0 for k in (row_y(WAIST, zc),) if v0 < k - y0 < v1})
        us = [u0 + (u1 - u0) * i / 2 for i in range(3)] if u1 - u0 > .2 else [u0, u1]
        point = lambda u, v: (side * (side_x(y0 + v, zc - side * u) + lift), y0 + v, zc - side * u)  # noqa: E731
        for ua, ub in zip(us, us[1:]):
            for va, vb in zip(cuts, cuts[1:]):
                m.poly(mat, point(ua, va), point(ub, va), point(ub, vb), point(ua, vb))

    patch('white', -w, w, 0, y1 - y0, .007)
    h, dw, k = .22, .125, .034
    base = (y1 - y0 - h) / 2
    for n, ch in enumerate(NUMBER):
        x = (n - len(NUMBER) / 2) * (dw + .035) + .0175
        half = h / 2
        boxes = {'a': (0, dw, h - k, h), 'd': (0, dw, 0, k), 'g': (0, dw, half - k / 2, half + k / 2),
                 'f': (0, k, half, h), 'b': (dw - k, dw, half, h), 'e': (0, k, 0, half), 'c': (dw - k, dw, 0, half)}
        for s in SEGMENTS[ch]:
            a, b, c, d = boxes[s]
            patch('black', x + a, x + b, base + c, base + d, .012)


# ---------------------------------------------------------------- rodas

def wheel(width):
    """Roda do lado x > 0, com o centro na origem: pneu, aro de dez raios em Y, disco e porca central."""
    m = Mesh()
    h, R, seg = width / 2, WHEEL_R, 24
    m.lathe('tire', [(-h, .27), (-h, R - .035), (-h + .03, R), (h - .03, R), (h, R - .035), (h - .004, .272)], seg)
    m.lathe('accent', [(h - .001, .305), (h - .001, .296)], seg)  # risca colorida do pneu, na lateral
    m.lathe('rim', [(h - .004, .272), (h + .004, .262), (h - .012, .246)], seg)
    m.lathe('carbon', [(h - .012, .246), (h - .15, .225)], seg)
    m.lathe('black', [(h - .15, .225), (h - .15, 0)], seg)
    m.lathe('steel', [(h - .125, .185), (h - .118, .180), (h - .118, .085)], seg)  # disco de freio
    # pinça
    arc = lambda x, r0, r1: [(x, r * math.cos(a), r * math.sin(a)) for r, a in ((r0, -.38), (r1, -.38), (r1, .38), (r0, .38))]  # noqa: E731
    m.loft('accent', arc(h - .13, .13, .205), arc(h - .085, .13, .205))

    def spoke(a0, r0, w0, x0, a1, r1, w1, x1, deep):
        def sec(a, r, w, x):
            d, s = (math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))
            p = lambda t, k: (x - k, r * d[0] + t * s[0], r * d[1] + t * s[1])  # noqa: E731
            return [p(-w, deep), p(-w * .7, 0), p(w * .7, 0), p(w, deep)]
        A, B = sec(a0, r0, w0, x0), sec(a1, r1, w1, x1)
        for i in range(3):
            q = [A[i], A[i + 1], B[i + 1], B[i]]
            m.poly('rim', *(q if normal(q)[0] >= 0 and i == 1 or dot(normal(q), sub(A[i], A[3 - i])) > 0 and i != 1 else q[::-1]))

    for k in range(5):
        a = 2 * math.pi * k / 5 + math.pi / 2
        spoke(a, .045, .034, h - .045, a, .125, .026, h - .032, .03)
        for s in (-1, 1):
            spoke(a + s * .06, .118, .015, h - .032, a + s * .33, .25, .013, h - .010, .03)
    m.lathe('rim', [(h - .06, .068), (h - .040, .062), (h - .036, .036)], 10)
    m.lathe('accent', [(h - .036, .036), (h - .012, .030), (h - .012, 0)], 6)
    return m


# ---------------------------------------------------------------- arquivo

def shaded(tris):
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
                pos.append(mul(p, SCALE))
                nor.append(v)
            idx.append(seen[k])
    return {k: v[:3] for k, v in out.items()}


def write(nodes):
    chunks, views, accs, meshes, used = [], [], [], [], []
    off = 0

    def view(data, target):
        nonlocal off
        views.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data), 'target': target})
        chunks.append(data + b'\0' * (-len(data) % 4))
        off += len(chunks[-1])
        return len(views) - 1

    for name, _, tris in nodes:
        prims = []
        for mat, (pos, nor, idx) in shaded(tris).items():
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
        color, rough, glow = MATERIALS[name]
        rgb = [round(linear(int(color[i:i + 2], 16) / 255), 5) for i in (1, 3, 5)]
        mat = {'name': name, 'pbrMetallicRoughness': {'baseColorFactor': rgb + [1], 'metallicFactor': 0, 'roughnessFactor': rough}}
        if glow:
            mat['emissiveFactor'] = [round(c * glow, 5) for c in rgb]
        materials.append(mat)
    j = {
        'asset': {'version': '2.0', 'generator': 'tools/make_gt.py'},
        'scene': 0, 'scenes': [{'name': 'gt-coupe', 'nodes': list(range(len(nodes)))}],
        'nodes': [{'name': n, 'mesh': i, 'translation': [round(c * SCALE, 5) for c in t]} for i, (n, t, _) in enumerate(nodes)],
        'meshes': meshes, 'materials': materials, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': off}],
    }
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    with open(PATH, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + off) + struct.pack('<II', len(js), 0x4E4F534A) + js
                + struct.pack('<II', off, 0x004E4942) + b''.join(chunks))
    print(PATH, {n: len(t) for n, _, t in nodes}, 'total', sum(len(t) for *_, t in nodes), 'triângulos')


if __name__ == '__main__':
    body = Mesh()
    points = shell(body)
    front_end(body, points)
    rear_end(body, points)
    cabin(body)
    aero(body)
    tris = body.tris + body.mirrored()
    for s in (1, -1):
        door = Mesh()
        door_number(door, s)
        tris += door.tris
    extra = Mesh()  # peças de um lado só: limpador e argola de reboque
    extra.bar('black', (.05, .872, .835), (-.03, 1.09, .315), (.018, 0, 0), (0, .014, .006))
    extra.loft('accent', [(-.36, .13, 2.24), (-.33, .13, 2.24), (-.33, .19, 2.24), (-.36, .19, 2.24)],
               [(-.36, .135, 2.33), (-.33, .135, 2.33), (-.33, .175, 2.33), (-.36, .175, 2.33)])
    tris += extra.tris
    parts = [('body', (0, 0, 0), tris)]
    for end, axle, width, out in (('front', FRONT_AXLE, .29, .985), ('back', REAR_AXLE, .33, 1.04)):
        w = wheel(width)
        x = out - width / 2
        parts.append((f'wheel-{end}-left', (x, WHEEL_R, axle), w.tris))
        parts.append((f'wheel-{end}-right', (-x, WHEEL_R, axle), w.mirrored()))
    write(parts)

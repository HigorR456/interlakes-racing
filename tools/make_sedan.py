"""Gera assets/models/vehicles/touring-sedan.glb: um sedã de turismo (quatro portas) de corrida, low-poly, de desenho próprio.

As medidas abaixo são em metros de um carro de verdade (4,7 x 2,0 x 1,4, entre-eixos 2,75); no fim tudo é
multiplicado por SCALE, o tamanho dos outros carros. Frente em +Z, rodas no chão em y = 0. Só a metade x > 0
é desenhada: a outra é o espelho (menos os números das portas).

A lataria é feita como a do GT (make_gt.py): linhas (ROWS, da soleira até o meio do capô) por estações ao longo do
carro. As cores são materiais lisos, sem textura; `paint`, `accent` e `detail` são os que as opções de mesmo nome,
em src/Cars.ts, trocam.

Uso: python3 tools/make_sedan.py (só a biblioteca padrão)
"""
import math

from carmesh import Mesh, add, cross, curve, digits, dot, mix, mul, normal, sub, unit, write

PATH = 'assets/models/vehicles/touring-sedan.glb'
SCALE = 0.62
NUMBER = '36'
# faixas do capô, do teto e da tampa: frações da largura até a linha H3 (a branca vai do meio até a primeira)
STRIPE, LINE = .56, (.68, .84)

# cor sRGB, aspereza, brilho próprio
MATERIALS = {
    'paint': ('#0a8f3c', 0.32, 0),
    'accent': ('#ffd21a', 0.4, 0),
    'detail': ('#f4f5f7', 0.4, 0),
    'white': ('#f4f5f7', 0.45, 0),
    'carbon': ('#1b1d21', 0.5, 0),
    'black': ('#0a0b0d', 0.9, 0),
    'glass': ('#10202c', 0.08, 0),
    'tire': ('#17181a', 0.95, 0),
    'rim': ('#e4e7eb', 0.3, 0),
    'steel': ('#6d727a', 0.45, 0),
    'lamp': ('#f4faff', 0.2, 0.9),
    'tail': ('#ff1a1a', 0.3, 0.8),
}

# ---------------------------------------------------------------- lataria

FRONT_AXLE, REAR_AXLE = 1.42, -1.33
WHEEL_R = 0.35
ARCH = 0.40  # raio das caixas de roda
NOSE, TAIL = 2.32, -2.34
FLOOR = 0.15  # borda de baixo da lataria; splitter, saias e difusor ficam abaixo dela
F0, F1 = FRONT_AXLE + ARCH, FRONT_AXLE - ARCH
R0, R1 = REAR_AXLE + ARCH, REAR_AXLE - ARCH
DOORS = (.65, -.22)  # começo da porta da frente e divisa entre as duas
SLASH = (-.36, -.58, -.64, -.72)  # faixas inclinadas da porta de trás: a clara e a de destaque

# Linhas da lataria: (z, largura, altura). As cinco primeiras são a lateral; as outras, a parte de cima.
SILL, LOW, WAIST, HIGH, SHOULDER, CREST, H1, H2, H3, MID = range(10)
ZS = (NOSE, F0, FRONT_AXLE, F1, .42, -.55, R0, REAR_AXLE, R1, TAIL)
ROWS = [[(z, *p) for z, p in zip(ZS, row)] for row in (
    # soleira
    [(.90, FLOOR), (.925, FLOOR), (.93, FLOOR), (.925, FLOOR), (.875, FLOOR), (.875, FLOOR), (.93, FLOOR), (.95, FLOOR), (.94, .22), (.90, .30)],
    [(.905, .22), (.93, .25), (.93, .26), (.925, .27), (.868, .28), (.868, .28), (.93, .29), (.95, .30), (.945, .34), (.90, .42)],
    [(.905, .42), (.925, .48), (.925, .50), (.92, .50), (.86, .50), (.865, .52), (.925, .55), (.945, .57), (.94, .62), (.905, .66)],
    # vinco da lateral
    [(.895, .60), (.915, .69), (.915, .73), (.912, .735), (.892, .745), (.892, .77), (.918, .80), (.93, .82), (.925, .83), (.90, .84)],
    # quina de cima dos para-lamas e linha de cintura
    [(.87, .715), (.885, .815), (.89, .87), (.885, .875), (.868, .885), (.868, .92), (.888, .95), (.90, .97), (.895, .975), (.87, .95)],
    [(.82, .745), (.82, .86), (.815, .915), (.81, .915), (.805, .925), (.805, .95), (.81, .985), (.815, 1.01), (.81, 1.015), (.79, .995)],
    # vale entre o para-lama e o capô
    [(.54, .725), (.60, .83), (.635, .88), (.665, .90), (.72, .92), (.73, .945), (.73, .98), (.72, 1.005), (.70, 1.015), (.66, 1.0)],
    [(.48, .72), (.50, .85), (.51, .91), (.53, .94), (.56, .955), (.60, .955), (.60, .98), (.60, 1.01), (.58, 1.02), (.54, 1.005)],
    # bolha do capô
    [(.25, .74), (.26, .885), (.28, .95), (.31, .975), (.34, .985), (.34, .985), (.32, .985), (.30, 1.015), (.28, 1.03), (.26, 1.015)],
    [(0, .745), (0, .88), (0, .94), (0, .965), (0, .98), (0, .98), (0, .985), (0, 1.015), (0, 1.03), (0, 1.015)],
)]
row_x = lambda r, z: curve([(k[0], k[1]) for k in ROWS[r]], z)  # noqa: E731
row_y = lambda r, z: curve([(k[0], k[2]) for k in ROWS[r]], z)  # noqa: E731


def nose_z(x, y):
    """Para-choque dianteiro visto de cima: quase reto no meio, com as quinas puxadas para trás; a grade é deitada."""
    t = x / .90
    return NOSE - .06 * t - .20 * t**4 - max(0, y - .50) * .34 - max(0, .22 - y) * .2


def tail_z(x, y):
    t = x / .90
    bumper = max(0, min(1, (.66 - y) / .12)) * .07  # o para-choque sobra para trás, embaixo da tampa
    return TAIL - bumper + .04 * t + .09 * t**4 + max(0, .84 - y) * .06 + max(0, .42 - y) * .25 - max(0, y - .84) * .25


def stations():
    """(z, arco): `arco` é a altura da borda da caixa de roda, ou None fora dela."""
    out = [(NOSE, None), ((NOSE + F0) / 2, None), (F0, None)]
    for axle in (FRONT_AXLE, REAR_AXLE):
        for i in range(11):
            a = math.pi * i / 10
            out.append((axle + ARCH * math.cos(a), WHEEL_R + ARCH * math.sin(a)))
        if axle == FRONT_AXLE:
            out += [(z, None) for z in (F1, .92, .77, DOORS[0], .42, .10, DOORS[1], *SLASH, R0)]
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
    elif z in SLASH and r <= SHOULDER:
        z -= (y - .52) * .35
    return x, y, z


def side_x(y, z):
    """Largura da lateral na altura y (para as portas)."""
    pts = [(row_y(r, z), row_x(r, z)) for r in range(SILL, SHOULDER + 1)]
    for (ya, xa), (yb, xb) in zip(pts, pts[1:]):
        if y <= yb:
            return xa + (xb - xa) * (y - ya) / (yb - ya)
    return pts[-1][1]


def shell(m):
    P = [[body_point(r, i) for i in range(len(ST))] for r in range(10)]
    at = lambda z: next(i for i, s in enumerate(ST) if abs(s[0] - z) < 1e-6 and s[1] is None)  # noqa: E731
    cell = lambda r0, r1, i0, i1: [P[r0][i0], P[r0][i1], P[r1][i1], P[r1][i0]]  # noqa: E731
    for r, dz in ((LOW, .03), (HIGH, -.03)):  # inclina a saída de ar da lateral
        for z in (.92, .77):
            P[r][at(z)] = add(P[r][at(z)], (0, 0, dz))
    holes = set()

    def opening(r0, r1, i0, i1, inward):
        holes.update((r, i) for r in range(r0, r1) for i in range(i0, i1))
        ring = ([P[r0][i] for i in range(i0, i1 + 1)] + [P[r][i1] for r in range(r0 + 1, r1)]
                + [P[r1][i] for i in range(i1, i0 - 1, -1)] + [P[r][i0] for r in range(r1 - 1, r0, -1)])
        m.recess(ring, 0, 'carbon', 'black', inward=inward)
        return cell(r0, r1, i0, i1)

    # saída de ar atrás da roda dianteira
    a, b, c, d = opening(LOW, HIGH, at(.92), at(.77), (-.08, 0, 0))
    for t in (.2, .4, .6, .8):
        m.bar('carbon', add(mix(a, d, t), (-.012, 0, 0)), add(mix(b, c, t), (-.002, .02, 0)), (-.05, -.01, 0), (0, .014, 0))
    # saídas de ar do capô, dos lados da bolha
    arch = [i for i, s in enumerate(ST) if F1 - 1e-6 < s[0] < F0 + 1e-6 and s[1] is not None]
    a, b, c, d = opening(H2, H3, arch[3], arch[7], (0, -.07, 0))
    for k in range(4):
        t = (k + .55) / 4
        p, q = mix(a, b, t), mix(d, c, t)
        p, q = mix(p, q, .03), mix(p, q, .97)
        m.bar('carbon', add(p, (0, .006, .02)), add(q, (0, .006, .02)), (0, -.026, -.04), (0, -.012, .004))

    slash = {at(SLASH[0]): 'detail', at(SLASH[2]): 'accent'}
    for r in range(9):
        for i in range(len(ST) - 1):
            z0, z1 = ST[i][0], ST[i + 1][0]
            hidden = r >= H1 and z0 < .5 and z1 > REAR_AXLE - .01  # debaixo da cabine
            if (r, i) in holes or hidden:
                continue
            m.poly(slash.get(i, 'paint') if r < SHOULDER else 'paint', *cell(r, r + 1, i, i + 1))

    # para-lamas alargados: moldura saltada em volta das caixas de roda, teto e parede de dentro
    for axle, lip in ((FRONT_AXLE, .062), (REAR_AXLE, .062)):
        idx = [i for i, s in enumerate(ST) if s[1] is not None and abs(s[0] - axle) < ARCH + 1e-6]
        edge = [P[SILL][i] for i in idx]
        edge = [(edge[0][0], FLOOR, edge[0][2])] + edge + [(edge[-1][0], P[SILL][idx[-1] + 1][1], edge[-1][2])]
        n = len(idx) - 1
        grow = [(0, 0, 1)] + [(0, math.sin(math.pi * k / n), math.cos(math.pi * k / n)) for k in range(n + 1)] + [(0, 0, -1)]
        ring = lambda g, x: [add(add(p, mul(q, g)), (x, 0, 0)) for p, q in zip(edge, grow)]  # noqa: E731,B023
        outer, top, rim = ring(.095, -.016), ring(.05, lip - .008), ring(.006, lip)
        deep = [(.56, p[1], p[2]) for p in edge]
        for k in range(len(edge) - 1):
            m.poly('paint', outer[k], top[k], top[k + 1], outer[k + 1])
            m.poly('paint', top[k], rim[k], rim[k + 1], top[k + 1])
            m.poly('carbon', rim[k], edge[k], edge[k + 1], rim[k + 1])
            m.poly('black', edge[k], deep[k], deep[k + 1], edge[k + 1])
        m.poly('black', *deep[::-1])
        for k, s in ((0, 1), (len(edge) - 1, -1)):  # fecha as pontas de baixo da moldura
            q = [outer[k], edge[k], rim[k], top[k]]
            m.poly('paint', *(q if normal(q)[1] < 0 else q[::-1]))

    # faixas no meio do capô e da tampa traseira
    up = (0, .004, 0)
    for i in range(len(ST) - 1):
        if ST[i][0] < .7 and ST[i + 1][0] > REAR_AXLE - .01:
            continue
        for mat, u0, u1 in (('detail', 0, STRIPE), ('accent', *LINE)):
            q = [mix(P[MID][j], P[H3][j], u) for j, u in ((i, u0), (i, u1), (i + 1, u1), (i + 1, u0))]
            m.poly(mat, *[add(p, up) for p in q])
    return P


def doors(m):
    """Recortes das quatro portas e as maçanetas."""
    def ribbon(path, w=.011, lift=.005):
        fine = []
        for a, b in zip(path, path[1:]):
            n = max(1, math.ceil(abs(b[0] - a[0]) / .07))
            fine += [(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n) for k in range(n)]
        fine.append(path[-1])
        p = lambda y, z: (side_x(y, z) + lift, y, z)  # noqa: E731
        for (ya, za), (yb, zb) in zip(fine, fine[1:]):
            m.poly('black', p(ya, za + w / 2), p(ya, za - w / 2), p(yb, zb - w / 2), p(yb, zb + w / 2))

    top = lambda z: row_y(SHOULDER, z) - .002  # noqa: E731
    for z in DOORS:
        ribbon([(.19, z), (top(z), z)])
    ribbon([(.19, -.80), (.55, -.80), (.80, -.90), (top(-1.0), -.97)], lift=.008)
    for z in (-.06, -.74):  # maçanetas: nicho escuro e a barra
        y = .80
        x = side_x(y, z)
        m.box('carbon', (x - .02, y - .022, z - .085), (x + .004, y + .022, z + .085))
        m.box('paint', (x, y - .010, z - .075), (x + .018, y + .012, z + .065))


def front_end(m, P):
    cols = [SHOULDER, CREST, H1, H2, H3, MID]
    xs = [P[r][0][0] for r in cols]
    # alturas das divisões do para-choque em cada coluna, de baixo para cima
    lv = {CREST: [FLOOR, .22, .43, .605], H1: [FLOOR, .23, .40, .575], H2: [FLOOR, .20, .40, .49],
          H3: [FLOOR, .195, .405, .475], MID: [FLOOR, .195, .405, .475]}
    G = [[P[k][0] for k in range(5)] if r == SHOULDER else
         [(x, y, nose_z(x, y)) for y in lv[r]] + [P[r][0]] for r, x in zip(cols, xs)]
    quad = lambda c0, c1, k0, k1: [G[c1][k0], G[c0][k0], G[c0][k1], G[c1][k1]]  # noqa: E731
    for c in range(5):
        for k in range(4):
            if (c in (3, 4) and k in (1, 3)) or (c == 1 and k in (1, 3)):
                continue
            m.poly('carbon' if k == 0 else 'paint', *quad(c, c + 1, k, k + 1))

    # grade larga de farol a farol (k = 3) e tomada de ar embaixo dela (k = 1)
    for k, bars, depth in ((3, (.20, .40, .60, .80), .10), (1, (.33, .66), .16)):
        ring = [G[5][k], G[4][k], G[3][k], G[3][k + 1], G[4][k + 1], G[5][k + 1]]
        m.recess(ring, 0, 'carbon', 'black', skip=(5,), inward=(0, 0, -depth))
        for t in bars:
            for c0, c1 in ((5, 4), (4, 3)):
                p, q = mix(G[c0][k], G[c0][k + 1], t), mix(G[c1][k], G[c1][k + 1], t)
                m.bar('carbon', add(p, (0, -.006, -.02)), add(q, (0, -.006, -.02)), (0, .012, 0), (0, .006, -.05))
        for x in ((.0, .12, .24, .36) if k == 3 else (.16, .34)):  # montantes
            c0, c1, t = (5, 4, x / xs[4]) if x < xs[4] else (4, 3, (x - xs[4]) / (xs[3] - xs[4]))
            p, q = mix(G[c0][k], G[c1][k], t), mix(G[c0][k + 1], G[c1][k + 1], t)
            m.bar('carbon', add(p, (-.005, 0, -.03)), add(q, (-.005, 0, -.03)), (.01, 0, 0), (0, 0, -.05))
    # moldura da grade, que engrossa na ponta de fora, e o emblema (um losango)
    out = (0, .0, .012)
    for a, b, w in ((G[5][3], G[4][3], .016), (G[4][3], G[3][3], .016)):
        m.bar('accent', add(a, out), add(b, out), (0, w, 0), (0, 0, -.03))
    m.bar('carbon', add(G[3][3], (.004, 0, .008)), add(G[3][4], (.004, 0, .008)), (-.028, 0, 0), (0, 0, -.04))
    o = mix(G[5][3], G[5][4], .5)
    gem = lambda s, dz: [(0, o[1] - .05 * s, o[2] + dz + .012 * s), (.055 * s, o[1], o[2] + dz), (0, o[1] + .05 * s, o[2] + dz - .012 * s)]  # noqa: E731
    m.loft('accent', gem(1, .0), gem(.75, .016))

    # tomadas de ar das pontas (freios), com lâminas
    a, b, c, d = quad(1, 2, 1, 2)
    m.recess([a, b, c, d], 0, 'carbon', 'black', inward=(0, 0, -.14))
    for t in (.3, .62):
        m.bar('carbon', add(mix(a, d, t), (0, 0, -.012)), add(mix(b, c, t), (0, .012, -.012)), (0, .02, 0), (0, .01, -.07))
    m.bar('accent', add(a, (0, 0, .002)), add(d, (0, 0, .002)), (.016, 0, 0), (0, 0, .012))

    # faróis: nicho escuro, três projetores retangulares e a assinatura de LED em gancho
    a, b, c, d = quad(1, 2, 3, 4)
    n = normal([a, b, c, d])
    fa, fb, fc, fd = m.recess([a, b, c, d], .045, 'carbon', 'black')
    on = lambda u, v: mix(mix(fa, fb, u), mix(fd, fc, u), v)  # noqa: E731
    ux = unit(sub(fb, fa))
    uy = unit(cross(n, ux))
    for u in (.20, .44, .68):
        w, h = .19, .36
        p = [on(u - w / 2, .60 - h / 2), on(u + w / 2, .60 - h / 2), on(u + w / 2, .60 + h / 2), on(u - w / 2, .60 + h / 2)]
        mid = mix(p[0], p[2], .5)
        m.loft('steel', p, [add(q, mul(n, .018)) for q in p], caps=False)
        m.loft('lamp', [mix(mid, q, .82) for q in p], [add(mix(mid, q, .6), mul(n, .024)) for q in p])
    m.bar('lamp', on(.03, .06), on(.97, .06), mul(n, .036), mul(uy, .018))
    m.bar('lamp', on(.97, .06), on(.97, .92), mul(n, .036), mul(ux, -.02))

    # splitter: largo, com friso, abas nas pontas e dois tirantes
    outline = [(x, nose_z(x, .22) + .115) for x in (0, .28, .56, .78)] + [(.93, 2.10), (.985, 1.98), (.985, F0 + .01)]
    inner = [(x, F0 + .01) for x, _ in outline]
    lo, hi = .08, .108
    for (xa, za), (xb, zb), (ia, ja), (ib, jb) in zip(outline, outline[1:], inner, inner[1:]):
        m.poly('carbon', (xa, hi, za), (xb, hi, zb), (ib, hi, jb), (ia, hi, ja))
        m.poly('black', (ia, lo, ja), (ib, lo, jb), (xb, lo, zb - .02), (xa, lo, za - .02))
        m.poly('accent', (xa, lo, za - .02), (xb, lo, zb - .02), (xb, hi, zb), (xa, hi, za))
    base = [(x, nose_z(x, FLOOR)) for x in (0, .28, .56, .78, .90)]
    for (xa, za), (xb, zb) in zip(base, base[1:]):
        m.poly('black', (xa, hi, za + .01), (xb, hi, zb + .01), (xb, FLOOR + .01, zb + .003), (xa, FLOOR + .01, za + .003))
    fence = [(.985, .085, F0 + .02), (.985, .085, 2.0), (.985, .19, 1.96), (.985, .27, F0 + .02)]
    m.loft('carbon', fence, [add(p, (-.018, 0, 0)) for p in fence])
    m.bar('steel', (.40, .10, nose_z(.4, .2) + .085), (.40, .30, nose_z(.4, .3) - .03), (.012, 0, 0), (0, .004, -.012))
    # aletas nas quinas do para-choque
    for y, w in ((.33, .085), (.49, .065)):
        z0, z1 = nose_z(.86, y) - .02, F0 + .10
        lower = [(.87, y - .01, z0), (.915, y + .075, z1), (.92 + w, y + .09, z1), (.905 + w * .7, y + .01, z0 - .06)]
        m.loft('carbon', lower, [add(p, (0, .012, 0)) for p in lower])


def rear_end(m, P):
    cols = [SHOULDER, CREST, H1, H2, H3, MID]
    last = len(ST) - 1
    lv = {CREST: [.30, .42, .67, .845], H1: [.30, .42, .67, .83], H2: [.30, .42, .66, .83], H3: [.30, .42, .66, .83], MID: [.30, .42, .66, .83]}
    G = [[P[k][last] for k in range(5)] if r == SHOULDER else
         [(P[r][last][0], y, tail_z(P[r][last][0], y)) for y in lv[r]] + [P[r][last]] for r in cols]
    # as lanternas ocupam as duas colunas de fora, entre 0,66 e a borda da tampa
    quad = lambda c0, c1, k0, k1: [G[c0][k0], G[c1][k0], G[c1][k1], G[c0][k1]]  # noqa: E731
    for c in range(5):
        for k in range(4):
            if (k == 2 and c < 3) or (c == 1 and k == 1):
                continue
            m.poly('carbon' if k == 0 else 'paint', *quad(c, c + 1, k, k + 1))
    # saída de ar atrás das rodas, com uma aleta
    a, b, c, d = quad(1, 2, 1, 2)
    ring = [mix(a, b, .1), mix(a, b, .8), mix(d, c, .6), mix(d, c, .1)]
    for i in range(4):
        m.poly('paint', (a, b, c, d)[i], (a, b, c, d)[(i + 1) % 4], ring[(i + 1) % 4], ring[i])
    m.recess(ring, 0, 'carbon', 'black', inward=(0, 0, .09))
    for t in (.33, .66):
        m.bar('carbon', add(mix(ring[0], ring[3], t), (0, 0, .008)), add(mix(ring[1], ring[2], t), (0, 0, .008)), (0, .016, 0), (0, 0, .05))
    # lanternas: nicho escuro que dá a volta na quina, contorno aceso e três blocos dentro
    ring = [G[c][2] for c in range(4)] + [G[c][3] for c in range(3, -1, -1)]
    m.recess(ring, 0, 'carbon', 'black', inward=(0, 0, .04))
    on = lambda c, t, v: add(mix(mix(G[c][2], G[c][3], v), mix(G[c + 1][2], G[c + 1][3], v), t), (0, 0, .004))  # noqa: E731
    for v in (.10, .80):
        m.bar('tail', on(0, .25, v), on(1, 0, v), (0, .018, 0), (0, 0, .04))
        m.bar('tail', on(1, 0, v), on(1, 1, v), (0, .018, 0), (0, 0, .04))
        m.bar('tail', on(2, 0, v), on(2, .85, v), (0, .018, 0), (0, 0, .04))
    m.bar('tail', on(2, .72, .10), on(2, .85, .86), (.018, 0, 0), (0, 0, .04))
    for c, t, w in ((1, .02, .40), (1, .54, .40), (2, .10, .46)):
        q = [on(c, t, .34), on(c, t + w, .34), on(c, t + w, .68), on(c, t, .68)]
        m.loft('tail', q, [add(p, (0, 0, .035)) for p in q])
    # placa no meio da tampa e filete aceso em cima dela
    z = tail_z(0, .74)
    m.box('carbon', (0, .69, z - .008), (.30, .80, z + .03))
    m.box('white', (0, .705, z - .012), (.17, .785, z))
    m.bar('tail', add(G[5][3], (0, .012, -.006)), add(G[4][3], (0, .012, -.006)), (0, .018, 0), (0, .004, .03))
    m.bar('tail', add(G[4][3], (0, .012, -.006)), add(G[3][3], (0, .012, -.006)), (0, .018, 0), (0, .004, .03))
    # borda da tampa, virada para cima (o "rabo de pato" embaixo da asa)
    lip = [P[r][last] for r in cols[1:]]
    for a, b in zip(lip, lip[1:]):
        m.loft('carbon', [add(a, (0, -.012, .12)), add(a, (0, -.012, 0)), add(a, (0, .045, -.04))],
               [add(b, (0, -.012, .12)), add(b, (0, -.012, 0)), add(b, (0, .045, -.04))])
    # escapamentos, um de cada lado
    o = (.42, .365, tail_z(.42, .365))
    ring = lambda r, z: [(o[0] + 1.35 * r * math.cos(k * math.pi / 5), o[1] + r * math.sin(k * math.pi / 5), o[2] + z) for k in range(10)]  # noqa: E731
    front, inn = ring(.052, -.05), ring(.040, -.05)
    m.loft('steel', ring(.052, .02), front, caps=False)
    for k in range(10):
        m.poly('steel', inn[k], inn[(k + 1) % 10], front[(k + 1) % 10], front[k])
    m.poly('black', *[(x, y, z + .02) for x, y, z in inn[::-1]])

    # difusor: rampa, friso e lâminas verticais
    y0, z0, y1 = .10, -1.74, .29
    end = lambda x: tail_z(x, y1) - .10  # noqa: E731
    for xa, xb in ((0, .32), (.32, .62), (.62, .86)):
        sec = lambda x: [(x, y0, z0), (x, y0 + .02, z0), (x, y1 + .02, end(x)), (x, y1, end(x))]  # noqa: E731
        m.loft('black', sec(xa), sec(xb), caps=xb == .86)
        m.bar('accent', (xa, y1, end(xa) - .004), (xb, y1, end(xb) - .004), (0, .02, 0), (0, 0, .012))
    for x in (.10, .29, .48, .67, .86):
        z1 = end(x)
        fin = [(x, .09, z0 - .02), (x, .09, z1 + .12), (x, .15, z1 - .03), (x, y1 + .01, z1 - .03), (x, y1 + .01, z1 + .02), (x, y0 + .02, z0 - .02)]
        m.loft('carbon', fin, [add(p, (.016, 0, 0)) for p in fin])
    m.box('tail', (0, .33, tail_z(0, .35) - .012), (.04, .375, tail_z(0, .35) + .03))  # luz de chuva


def cabin(m):
    # base do para-brisa e das janelas (b), teto (t, r) e base do vidro de trás (g)
    b = [(0, .955, 1.00), (.40, .95, .92), (.70, .925, .66), (.755, .905, .50), (.775, .925, -.22), (.775, .945, -.90), (.755, .965, -1.24)]
    t = [(0, 1.395, .24), (.34, 1.385, .21), (.545, 1.352, .12), (.592, 1.322, .05), (.607, 1.335, -.24), (.592, 1.308, -.86), (.565, 1.25, -1.10)]
    r = [(0, 1.372, -.96), (.32, 1.362, -.96), (.525, 1.33, -.96)]
    g = [(0, 1.005, -1.66), (.34, 1.005, -1.64), (.62, .99, -1.54)]

    m.framed('carbon', 'glass', [b[0], b[1], t[1], t[0]], (.03, 0, .08, 0), 0)
    m.framed('carbon', 'glass', [b[1], b[2], t[2], t[1]], (.03, .02, .08, 0), 0)
    m.poly('paint', b[2], b[3], t[3], t[2])  # coluna A
    m.framed('carbon', 'glass', [b[3], b[4], t[4], t[3]], (.03, .028, .018, .022))  # porta da frente
    m.framed('carbon', 'glass', [b[4], b[5], t[5], t[4]], (.03, .024, .018, .028))  # porta de trás
    m.framed('paint', 'glass', [b[5], b[6], t[6], t[5]], (.035, .15, .035, .035), .01)  # vigia na coluna C
    m.poly('paint', b[6], g[2], t[6])
    m.poly('paint', t[6], g[2], r[2], t[5])
    # teto
    m.poly('paint', t[0], t[1], r[1], r[0])
    m.poly('paint', t[1], t[2], r[2], r[1])
    m.poly('paint', t[2], t[3], t[4], r[2])
    m.poly('paint', r[2], t[4], t[5])
    for mat, u0, u1 in (('detail', 0, STRIPE), ('accent', *LINE)):
        m.poly(mat, *[add(mix(p, q, u), (0, .004, 0)) for p, q, u in ((t[0], t[1], u0), (t[0], t[1], u1), (r[0], r[1], u1), (r[0], r[1], u0))])
    # vidro de trás
    m.framed('carbon', 'glass', [r[0], r[1], g[1], g[0]], (.05, 0, .04, 0), 0)
    m.framed('carbon', 'glass', [r[1], r[2], g[2], g[1]], (.05, .03, .04, 0), 0)
    for q in ([b[0], b[1], t[1], t[0]], [b[1], b[2], t[2], t[1]], [r[0], r[1], g[1], g[0]], [r[1], r[2], g[2], g[1]]):
        m.poly('glass', *[add(p, mul(normal(q), -.012)) for p in q])  # por trás, tapa os fios de luz nas emendas
    # saia escondida na lataria, para não sobrar fresta na base
    base = b + [g[2], g[1], g[0]]
    for p, q in zip(base, base[1:]):
        m.poly('carbon', add(p, (0, -.09, 0)), add(q, (0, -.09, 0)), q, p)
    # friso escuro na base das janelas
    for p, q in zip(b[3:6], b[4:7]):
        m.bar('carbon', add(p, (.002, -.012, 0)), add(q, (.002, -.012, 0)), (.014, 0, 0), (0, .022, 0))


def aero(m):
    # assoalho
    m.box('black', (0, .095, REAR_AXLE - .45), (.56, .17, F0 + .02))
    m.box('black', (.5, .095, R0 + .005), (.84, .16, F1 - .005))
    # saias largas: degrau alto junto da porta, prancha para fora e uma aba em cada ponta
    prof = [(F1 - .075, .985), (.60, .985), (.10, .99), (-.40, .995), (R0 + .075, 1.0)]
    sec = lambda z, o: [(row_x(SILL, z) - .06, .08, z), (o, .08, z), (o, .112, z), (row_x(SILL, z) - .06, .125, z)]  # noqa: E731
    step = lambda z: [(row_x(SILL, z) - .06, .11, z), (row_x(SILL, z) + .045, .11, z), (row_x(SILL, z) + .03, .20, z), (row_x(LOW, z) - .01, .235, z)]  # noqa: E731
    for (za, oa), (zb, ob) in zip(prof, prof[1:]):
        m.loft('carbon', sec(za, oa), sec(zb, ob), caps=za == prof[0][0] or zb == prof[-1][0])
        m.loft('carbon', step(za), step(zb), caps=za == prof[0][0] or zb == prof[-1][0])
        m.bar('accent', (oa, .084, za), (ob, .084, zb), (.006, 0, 0), (0, .022, 0))
    for x, z0, z1, h in ((1.0, R0 + .30, R0 + .08, .26), (.985, F1 - .30, F1 - .08, .20)):
        fin = [(x, .10, z0), (x, .10, z1), (x, h, z1), (x, h, z1 + (z0 - z1) * .3)]
        m.loft('carbon', fin, [add(p, (-.016, 0, 0)) for p in fin])

    # asa traseira: perfil principal, flap, placas laterais e dois apoios na tampa do porta-malas
    foil = lambda x, z, y, c, tilt: [  # noqa: E731
        (x, y + c * (v * math.cos(tilt) + u * math.sin(tilt)), z - c * (u * math.cos(tilt) - v * math.sin(tilt)))
        for u, v in ((0, 0), (.10, .05), (.45, .055), (1, .02), (1, 0), (.55, -.055), (.15, -.045))]
    m.loft('carbon', foil(0, -2.02, 1.37, .31, .10), foil(.86, -2.02, 1.37, .31, .10), caps=False)
    m.loft('accent', foil(0, -2.315, 1.425, .13, .45), foil(.86, -2.315, 1.425, .13, .45), caps=False)
    plate = [(.86, 1.40, -1.96), (.86, 1.49, -2.12), (.86, 1.51, -2.46), (.86, 1.27, -2.46), (.86, 1.23, -2.34), (.86, 1.27, -1.99)]
    m.loft('paint', plate, [add(p, (.02, 0, 0)) for p in plate])
    m.bar('detail', (.88, 1.315, -2.02), (.88, 1.305, -2.44), (.003, 0, 0), (0, .035, 0))
    leg = [(.46, .99, -1.90), (.46, .99, -2.16), (.46, 1.365, -2.26), (.46, 1.365, -2.08)]
    m.loft('carbon', leg, [add(p, (.024, 0, 0)) for p in leg])
    m.box('carbon', (.43, 1.0, -2.18), (.514, 1.035, -1.88))  # pé do apoio

    # retrovisores
    m.bar('carbon', (.74, .915, .46), (.90, .955, .43), (0, .02, 0), (0, .004, -.05))
    ring = lambda x, s: [(x, .985 + s * a, .41 + s * c) for a, c in ((-.05, .02), (.0, .08), (.05, .03), (.05, -.05), (-.05, -.05))]  # noqa: E731
    m.loft('accent', ring(.86, 1), ring(1.01, .8))
    m.poly('glass', *[(x, y, .357) for x, y in ((.99, .952), (.87, .945), (.87, 1.025), (.99, 1.018))])
    # pinos do capô
    x, z = .40, 1.98
    y = .795
    m.loft('steel', [(x + .02 * math.cos(k * math.pi / 3), y - .02, z + .02 * math.sin(k * math.pi / 3)) for k in range(6)],
           [(x + .014 * math.cos(k * math.pi / 3), y + .016, z + .014 * math.sin(k * math.pi / 3)) for k in range(6)])


# ---------------------------------------------------------------- números das portas

def door_number(m, side):
    """Placa branca com o número, na porta da frente; `side` 1 ou -1. Cada pedaço segue a lateral."""
    zc, y0, y1, w = .25, .33, .67, .235

    def patch(mat, u0, u1, v0, v1, lift):
        """u: da esquerda para a direita de quem olha; v: de baixo para cima (em metros, a partir do meio e da base)."""
        cuts = sorted({v0, v1} | {k - y0 for k in (row_y(WAIST, zc),) if v0 < k - y0 < v1})
        us = [u0 + (u1 - u0) * i / 2 for i in range(3)] if u1 - u0 > .2 else [u0, u1]
        point = lambda u, v: (side * (side_x(y0 + v, zc - side * u) + lift), y0 + v, zc - side * u)  # noqa: E731
        for ua, ub in zip(us, us[1:]):
            for va, vb in zip(cuts, cuts[1:]):
                m.poly(mat, point(ua, va), point(ub, va), point(ub, vb), point(ua, vb))

    patch('white', -w, w, 0, y1 - y0, .007)
    h, dw, k = .24, .135, .036
    base = (y1 - y0 - h) / 2
    digits(NUMBER, dw, h, k, lambda u0, u1, v0, v1: patch('black', u0, u1, base + v0, base + v1, .012))


# ---------------------------------------------------------------- rodas

def wheel(width):
    """Roda do lado x > 0, com o centro na origem: pneu largo, aro fundo de dez raios retos, disco e porca central."""
    m = Mesh()
    h, R, seg = width / 2, WHEEL_R, 24
    m.lathe('tire', [(-h, .26), (-h, R - .035), (-h + .03, R), (h - .03, R), (h, R - .035), (h - .004, .262)], seg)
    m.lathe('accent', [(h - .001, .300), (h - .001, .288)], seg)  # risca colorida do pneu, na lateral
    m.lathe('rim', [(h - .004, .262), (h + .004, .254), (h - .014, .238)], seg)
    m.lathe('carbon', [(h - .014, .238), (h - .15, .215)], seg)
    m.lathe('black', [(h - .15, .215), (h - .15, 0)], seg)
    m.lathe('steel', [(h - .125, .178), (h - .118, .173), (h - .118, .085)], 20)  # disco de freio
    arc = lambda x, r0, r1: [(x, r * math.cos(a), r * math.sin(a)) for r, a in ((r0, -.38), (r1, -.38), (r1, .38), (r0, .38))]  # noqa: E731
    m.loft('accent', arc(h - .13, .125, .198), arc(h - .085, .125, .198))  # pinça
    for k in range(10):
        a = 2 * math.pi * k / 10 + math.pi / 2
        d, s = (0, math.cos(a), math.sin(a)), (0, -math.sin(a), math.cos(a))
        sec = lambda r, w, x, deep: [add(add(mul(d, r), mul(s, u)), (x - e, 0, 0)) for u, e in ((-w, deep), (-w * .55, 0), (w * .55, 0), (w, deep))]  # noqa: E731,B023
        A, B = sec(.045, .013, h - .055, .03), sec(.243, .021, h - .012, .035)
        for i in range(3):
            q = [A[i], A[i + 1], B[i + 1], B[i]]
            out = normal(q)[0] if i == 1 else dot(normal(q), sub(A[i], A[3 - i]))
            m.poly('rim', *(q if out > 0 else q[::-1]))
    m.lathe('rim', [(h - .07, .070), (h - .048, .064), (h - .044, .036)], 10)
    m.lathe('accent', [(h - .044, .036), (h - .018, .030), (h - .018, 0)], 6)
    return m


if __name__ == '__main__':
    body = Mesh()
    points = shell(body)
    doors(body)
    front_end(body, points)
    rear_end(body, points)
    cabin(body)
    aero(body)
    tris = body.tris + body.mirrored()
    for s in (1, -1):
        door = Mesh()
        door_number(door, s)
        tris += door.tris
    extra = Mesh()  # peças de um lado só: limpador, antena e argola de reboque
    extra.bar('black', (.06, .965, .985), (-.04, 1.20, .575), (.018, 0, 0), (0, .014, .006))
    extra.loft('black', [(.20, 1.36, -.72), (.212, 1.36, -.72), (.212, 1.36, -.80), (.20, 1.36, -.80)],
               [(.20, 1.45, -.78), (.212, 1.45, -.78), (.212, 1.45, -.80), (.20, 1.45, -.80)])
    extra.loft('accent', [(-.26, .22, 2.24), (-.23, .22, 2.24), (-.23, .28, 2.24), (-.26, .28, 2.24)],
               [(-.26, .225, 2.36), (-.23, .225, 2.36), (-.23, .265, 2.36), (-.26, .265, 2.36)])
    tris += extra.tris
    parts = [('body', (0, 0, 0), tris)]
    for end, axle, width, out in (('front', FRONT_AXLE, .29, .975), ('back', REAR_AXLE, .31, .995)):
        w = wheel(width)
        x = out - width / 2
        parts.append((f'wheel-{end}-left', (x, WHEEL_R, axle), w.tris))
        parts.append((f'wheel-{end}-right', (-x, WHEEL_R, axle), w.mirrored()))
    write(PATH, parts, MATERIALS, SCALE, 'tools/make_sedan.py')

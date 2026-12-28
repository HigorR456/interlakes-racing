"""Gera assets/models/vehicles/light-sport.glb: um esportivo leve de corrida, de duas portas e motor central, low-poly, de desenho próprio.

As medidas abaixo são em metros de um carro de verdade (4,0 x 1,9 x 1,1, entre-eixos 2,42); no fim tudo é
multiplicado por SCALE, o tamanho dos outros carros. Frente em +Z, rodas no chão em y = 0. Só a metade x > 0
é desenhada: a outra é o espelho (menos os números das portas).

A lataria é feita como a do GT (make_gt.py): linhas (ROWS, da soleira até o meio do capô) por estações ao longo do
carro. A cabine é uma bolha curva (`canopy`). As cores são materiais lisos, sem textura; `paint`, `accent` e
`detail` são os que as opções de mesmo nome, em src/Cars.ts, trocam.

Uso: python3 tools/make_sport.py (só a biblioteca padrão)
"""
import math

from carmesh import Mesh, add, cross, curve, digits, dot, mix, mul, normal, sub, unit, write

PATH = 'assets/models/vehicles/light-sport.glb'
SCALE = 0.62
NUMBER = '05'
STRIPE, LINE = .62, (.76, 1)  # faixas do meio: frações da largura até a linha H3

# cor sRGB, aspereza, brilho próprio e, nas peças de metal, quanto têm de metálico
MATERIALS = {
    'paint': ('#4f555e', 0.3, 0),
    'accent': ('#d81224', 0.4, 0),
    'detail': ('#6d0c26', 0.35, 0),
    'white': ('#f4f5f7', 0.45, 0),
    'carbon': ('#17191c', 0.5, 0),
    'black': ('#08090a', 0.9, 0),
    'glass': ('#0e1a24', 0.08, 0),
    'tire': ('#17181a', 0.95, 0),
    'rim': ('#d3d8df', 0.22, 0, 0.45),
    'steel': ('#7b8088', 0.35, 0, 0.4),
    'lamp': ('#f4faff', 0.2, 0.9),
    'tail': ('#ff1a1a', 0.3, 0.8),
}

# ---------------------------------------------------------------- lataria

FRONT_AXLE, REAR_AXLE = 1.20, -1.22
WHEEL_R = 0.335
ARCH = 0.385  # raio das caixas de roda
NOSE, TAIL = 1.98, -1.93
FLOOR = 0.13  # borda de baixo da lataria; splitter, saias e difusor ficam abaixo dela
F0, F1 = FRONT_AXLE + ARCH, FRONT_AXLE - ARCH
R0, R1 = REAR_AXLE + ARCH, REAR_AXLE - ARCH
DOOR = (.50, -.27)
INTAKE = -.37  # começo da tomada de ar lateral

# Linhas da lataria: (z, largura, altura). As cinco primeiras são a lateral; as outras, a parte de cima.
SILL, LOW, WAIST, HIGH, SHOULDER, CREST, H1, H2, H3, MID = range(10)
ZS = (NOSE, F0, FRONT_AXLE, F1, .35, -.35, R0, REAR_AXLE, R1, TAIL)
ROWS = [[(z, *p) for z, p in zip(ZS, row)] for row in (
    [(.82, FLOOR), (.88, FLOOR), (.89, FLOOR), (.87, FLOOR), (.80, FLOOR), (.80, FLOOR), (.90, FLOOR), (.93, FLOOR), (.92, .20), (.86, .30)],
    [(.825, .19), (.885, .23), (.89, .24), (.87, .24), (.775, .26), (.775, .27), (.90, .28), (.93, .29), (.925, .32), (.865, .40)],
    # a cintura é côncava entre as rodas
    [(.82, .32), (.88, .42), (.885, .46), (.86, .44), (.745, .45), (.75, .47), (.905, .51), (.93, .54), (.925, .56), (.87, .57)],
    [(.80, .41), (.865, .58), (.875, .645), (.85, .60), (.765, .60), (.785, .64), (.89, .71), (.915, .745), (.91, .74), (.86, .70)],
    # para-lamas: bem mais altos que o capô e que a tampa do motor
    [(.76, .49), (.81, .70), (.82, .79), (.80, .745), (.775, .70), (.80, .755), (.845, .85), (.865, .89), (.86, .875), (.82, .81)],
    [(.68, .51), (.69, .73), (.69, .82), (.70, .775), (.72, .735), (.745, .79), (.745, .885), (.75, .925), (.745, .905), (.72, .83)],
    [(.50, .495), (.54, .61), (.56, .66), (.60, .70), (.64, .745), (.66, .80), (.62, .83), (.60, .84), (.58, .83), (.54, .79)],
    [(.42, .49), (.44, .60), (.46, .655), (.50, .705), (.54, .75), (.54, .80), (.50, .82), (.48, .835), (.46, .825), (.44, .79)],
    [(.20, .50), (.20, .615), (.22, .675), (.26, .73), (.28, .77), (.28, .80), (.20, .83), (.18, .85), (.18, .84), (.18, .80)],
    [(0, .50), (0, .62), (0, .68), (0, .735), (0, .77), (0, .80), (0, .835), (0, .855), (0, .845), (0, .80)],
)]
row_x = lambda r, z: curve([(k[0], k[1]) for k in ROWS[r]], z)  # noqa: E731
row_y = lambda r, z: curve([(k[0], k[2]) for k in ROWS[r]], z)  # noqa: E731


def nose_z(x, y):
    """Bico visto de cima: arredondado e em cunha, com a parte de cima deitada para trás."""
    t = x / .82
    return NOSE - .34 * t**2.4 - max(0, y - .33) * .75 - max(0, .20 - y) * .3


def tail_z(x, y):
    """Traseira cortada reta, com o para-choque um pouco para dentro embaixo."""
    t = x / .86
    return TAIL + .15 * t**3 + max(0, .57 - y) * .22 - max(0, y - .70) * .3


def stations():
    """(z, arco): `arco` é a altura da borda da caixa de roda, ou None fora dela."""
    out = [(NOSE, None), ((NOSE + F0) / 2, None), (F0, None)]
    for axle in (FRONT_AXLE, REAR_AXLE):
        for i in range(11):
            a = math.pi * i / 10
            out.append((axle + ARCH * math.cos(a), WHEEL_R + ARCH * math.sin(a)))
        if axle == FRONT_AXLE:
            out += [(z, None) for z in (F1, .66, DOOR[0], .31, .12, -.07, DOOR[1], INTAKE, -.62, R0)]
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


def across(rows, pick, v, z):
    """Interpola, na estação z, entre as linhas `rows`; `pick` 0 procura pela largura, 1 pela altura."""
    pts = [(row_x(r, z), row_y(r, z)) for r in rows]
    for p, q in zip(pts, pts[1:]):
        if v <= q[pick]:
            return p[1 - pick] + (q[1 - pick] - p[1 - pick]) * (v - p[pick]) / (q[pick] - p[pick])
    return pts[-1][1 - pick]


side_x = lambda y, z: across(range(SILL, SHOULDER + 1), 1, y, z)  # noqa: E731
top_y = lambda x, z: across(range(MID, SHOULDER - 1, -1), 0, x, z)  # noqa: E731


def shell(m):
    P = [[body_point(r, i) for i in range(len(ST))] for r in range(10)]
    at = lambda z: next(i for i, s in enumerate(ST) if abs(s[0] - z) < 1e-6 and s[1] is None)  # noqa: E731
    cell = lambda r0, r1, i0, i1: [P[r0][i0], P[r0][i1], P[r1][i1], P[r1][i0]]  # noqa: E731
    for z, k in ((.66, .25), (INTAKE, -.42), (-.62, -.30)):  # inclina as aberturas da lateral
        for r in (LOW, WAIST, HIGH):
            P[r][at(z)] = add(P[r][at(z)], (0, 0, (P[r][at(z)][1] - .45) * k))
    holes = set()

    def opening(r0, r1, i0, i1, inward):
        holes.update((r, i) for r in range(r0, r1) for i in range(i0, i1))
        ring = ([P[r0][i] for i in range(i0, i1 + 1)] + [P[r][i1] for r in range(r0 + 1, r1)]
                + [P[r1][i] for i in range(i1, i0 - 1, -1)] + [P[r][i0] for r in range(r1 - 1, r0, -1)])
        m.recess(ring, 0, 'carbon', 'black', inward=inward)
        return cell(r0, r1, i0, i1)

    def slats(quad, n, mat, lean):
        a, b, c, d = quad
        for k in range(n):
            t = (k + .55) / n
            p, q = mix(a, b, t), mix(d, c, t)
            p, q = mix(p, q, .03), mix(p, q, .97)
            m.bar(mat, add(p, (0, .006, .02 * lean)), add(q, (0, .006, .02 * lean)), (0, -.026, -.04 * lean), (0, -.012, .004))

    # tomada de ar grande na frente da roda traseira, funda, com uma lâmina na cor de destaque
    a, b, c, d = opening(LOW, HIGH, at(INTAKE), at(-.62), (-.17, 0, -.05))
    m.bar('accent', add(mix(a, d, .5), (-.02, 0, 0)), add(mix(b, c, .5), (-.01, 0, 0)), (-.10, 0, 0), (0, .022, 0))
    # saída de ar atrás da roda dianteira
    a, b, c, d = opening(LOW, HIGH, at(F1), at(.66), (-.07, 0, 0))
    for t in (.33, .66):
        m.bar('carbon', add(mix(a, d, t), (-.012, 0, 0)), add(mix(b, c, t), (-.004, .02, 0)), (-.05, -.01, 0), (0, .014, 0))
    arch = lambda axle: [i for i, s in enumerate(ST) if s[1] is not None and abs(s[0] - axle) < ARCH + 1e-6]  # noqa: E731
    f, r = arch(FRONT_AXLE), arch(REAR_AXLE)
    slats(opening(H2, H3, f[1], f[5], (0, -.06, 0)), 3, 'carbon', 1)  # saída do radiador
    slats(opening(H2, H3, r[1], r[8], (0, -.06, 0)), 5, 'carbon', -1)  # persianas do motor
    lamps = opening(CREST, H1, 0, 2, (0, -.05, -.02))

    for r in range(9):
        for i in range(len(ST) - 1):
            z0, z1 = ST[i][0], ST[i + 1][0]
            if (r, i) in holes or (r >= H1 and z0 <= DOOR[0] and z1 >= INTAKE):  # debaixo da cabine
                continue
            m.poly('detail' if r == SILL and F1 >= z0 and z1 >= R0 else 'paint', *cell(r, r + 1, i, i + 1))

    # para-lamas alargados: moldura saltada em volta das caixas de roda, teto e parede de dentro
    for axle, lip in ((FRONT_AXLE, .045), (REAR_AXLE, .05)):
        idx = arch(axle)
        edge = [P[SILL][i] for i in idx]
        edge = [(edge[0][0], FLOOR, edge[0][2])] + edge + [(edge[-1][0], P[SILL][idx[-1] + 1][1], edge[-1][2])]
        n = len(idx) - 1
        grow = [(0, 0, 1)] + [(0, math.sin(math.pi * k / n), math.cos(math.pi * k / n)) for k in range(n + 1)] + [(0, 0, -1)]
        ring = lambda g, x: [add(add(p, mul(q, g)), (x, 0, 0)) for p, q in zip(edge, grow)]  # noqa: E731,B023
        outer, rim = ring(.085, -.016), ring(.008, lip)
        deep = [(.63 if axle > 0 else .56, p[1], p[2]) for p in edge]  # na frente o capô é baixo: a caixa não pode passar dele
        for k in range(len(edge) - 1):
            m.poly('paint', outer[k], rim[k], rim[k + 1], outer[k + 1])
            m.poly('carbon', rim[k], edge[k], edge[k + 1], rim[k + 1])
            m.poly('black', edge[k], deep[k], deep[k + 1], edge[k + 1])
        m.poly('black', *deep[::-1])
        for k in (0, len(edge) - 1):  # fecha as pontas de baixo da moldura
            q = [outer[k], edge[k], rim[k]]
            m.poly('paint', *(q if normal(q)[1] < 0 else q[::-1]))

    # faixas no meio do capô e da tampa do motor
    for i in range(len(ST) - 1):
        if ST[i][0] <= DOOR[0] and ST[i + 1][0] >= INTAKE:
            continue
        for mat, u0, u1 in (('detail', 0, STRIPE), ('accent', *LINE)):
            q = [mix(P[MID][j], P[H3][j], u) for j, u in ((i, u0), (i, u1), (i + 1, u1), (i + 1, u0))]
            m.poly(mat, *[add(p, (0, .004, .001)) for p in q])
    headlights(m, P, lamps)
    return P


def headlights(m, P, quad):
    """Faróis deitados na frente dos para-lamas: dois projetores redondos em pé e a assinatura de LED em volta."""
    n = normal([quad[0], quad[1], quad[2], quad[3]])
    if n[1] < 0:
        n = mul(n, -1)

    def on(u, v, h=-.022):  # u: do bico para trás; v: de fora para dentro
        i, t = (0, u * 2) if u < .5 else (1, u * 2 - 1)
        return add(mix(mix(P[CREST][i], P[CREST][i + 1], t), mix(P[H1][i], P[H1][i + 1], t), v), mul(n, h))

    for u, rad in ((.30, .027), (.61, .034)):
        o = on(u, .56, -.045)
        ux = unit(sub(on(u + .1, .5), on(u, .5)))
        uy = unit(cross(n, ux))
        disc = lambda r, h: [add(add(o, mul(n, h)), add(mul(ux, r * math.cos(k * math.pi / 5)), mul(uy, r * math.sin(k * math.pi / 5)))) for k in range(10)]  # noqa: E731,B023
        m.loft('steel', disc(rad + .010, 0), disc(rad + .006, .022), caps=False)
        m.loft('lamp', disc(rad, .004), disc(rad * .72, .026))
    path = [on(.88, .16), on(.5, .10), on(.07, .12), on(.07, .88)]
    for p, q in zip(path, path[1:]):
        side = unit(cross(n, sub(q, p)))
        m.bar('lamp', p, q, mul(side, -.012), mul(n, .014))


def doors(m):
    """Recortes das duas portas e as maçanetas."""
    def ribbon(z, w=.010, lift=.005):
        ys = sorted([.17, row_y(SHOULDER, z) - .002] + [row_y(r, z) for r in (LOW, WAIST, HIGH)])
        p = lambda y, dz: (side_x(y, z) + lift, y, z + dz)  # noqa: E731
        for a, b in zip(ys, ys[1:]):
            m.poly('black', p(a, w / 2), p(a, -w / 2), p(b, -w / 2), p(b, w / 2))

    for z in DOOR:
        ribbon(z)
    y, z = .655, -.17
    m.box('carbon', (side_x(y, z) - .03, y - .016, z - .065), (side_x(y, z) + .008, y + .016, z + .065))


def front_end(m, P):
    cols = [SHOULDER, CREST, H1, H2, H3, MID]
    xs = [P[r][0][0] for r in cols]
    lv = [FLOOR, .185, .335, .40]  # divisões do para-choque, de baixo para cima
    G = [[P[k][0] for k in range(5)] if r == SHOULDER else
         [(x, y, nose_z(x, y)) for y in lv] + [P[r][0]] for r, x in zip(cols, xs)]
    G[1][2], G[2][2] = [(x, y, nose_z(x, y)) for x, y in ((xs[1], .36), (xs[2], .30))]  # entradas laterais em cunha
    quad = lambda c0, c1, k0, k1: [G[c1][k0], G[c0][k0], G[c0][k1], G[c1][k1]]  # noqa: E731
    for c in range(5):
        for k in range(4):
            if k == 1 and c in (1, 3, 4):
                continue
            m.poly('carbon' if k == 0 else 'paint', *quad(c, c + 1, k, k + 1))

    # entrada do radiador: baixa e larga, com uma lâmina e montantes
    ring = [G[5][1], G[4][1], G[3][1], G[3][2], G[4][2], G[5][2]]
    m.recess(ring, 0, 'carbon', 'black', skip=(5,), inward=(0, 0, -.18))
    for c0, c1 in ((5, 4), (4, 3)):
        p, q = mix(G[c0][1], G[c0][2], .5), mix(G[c1][1], G[c1][2], .5)
        m.bar('carbon', add(p, (0, 0, -.03)), add(q, (0, 0, -.03)), (0, .014, 0), (0, .008, -.07))
    for t in (0, .9):
        p, q = mix(G[5][1], G[4][1], t), mix(G[5][2], G[4][2], t)
        m.bar('carbon', add(p, (-.006, 0, -.02)), add(q, (-.006, 0, -.02)), (.012, 0, 0), (0, 0, -.07))
    # entradas das pontas, com uma aleta na cor de destaque
    a, b, c, d = quad(1, 2, 1, 2)
    m.recess([a, b, c, d], 0, 'carbon', 'black', inward=(0, 0, -.14))
    m.bar('accent', add(mix(a, b, .42), (0, 0, -.01)), add(mix(d, c, .30), (0, 0, -.01)), (.018, 0, 0), (0, 0, -.07))
    # a faixa do capô desce pelo bico até a entrada
    for k in (2, 3):
        for mat, u0, u1 in (('detail', 0, STRIPE), ('accent', *LINE)):
            q = [mix(G[5][j], G[4][j], u) for j, u in ((k, u0), (k, u1), (k + 1, u1), (k + 1, u0))]
            m.poly(mat, *[add(p, (0, .002, .004)) for p in q])

    # splitter: acompanha o bico arredondado, com friso e abas nas pontas
    outline = [(x, nose_z(x, .2) + .10) for x in (0, .22, .44, .64)] + [(.82, 1.72), (.915, F0 + .01)]
    lo, hi = .072, .098
    for (xa, za), (xb, zb) in zip(outline, outline[1:]):
        ja, jb = F0 + .01, F0 + .01
        m.poly('carbon', (xa, hi, za), (xb, hi, zb), (xb, hi, jb), (xa, hi, ja))
        m.poly('black', (xa, lo, ja), (xb, lo, jb), (xb, lo, zb - .02), (xa, lo, za - .02))
        m.poly('accent', (xa, lo, za - .02), (xb, lo, zb - .02), (xb, hi, zb), (xa, hi, za))
    base = [(x, nose_z(x, FLOOR)) for x in (0, .22, .44, .64, .82)]
    for (xa, za), (xb, zb) in zip(base, base[1:]):
        m.poly('black', (xa, hi, za + .01), (xb, hi, zb + .01), (xb, FLOOR + .01, zb + .003), (xa, FLOOR + .01, za + .003))
    fence = [(.91, .08, F0 + .02), (.90, .08, 1.70), (.895, .20, 1.67), (.90, .27, F0 + .02)]
    m.loft('carbon', fence, [add(p, (-.018, 0, 0)) for p in fence])
    # aleta na quina do para-choque
    z0, z1 = nose_z(.80, .32) - .01, F0 + .07
    lower = [(.80, .29, z0), (.865, .40, z1), (.95, .41, z1), (.905, .31, z0 - .05)]
    m.loft('carbon', lower, [add(p, (0, .012, 0)) for p in lower])


def rear_end(m, P):
    cols = [SHOULDER, CREST, H1, H2, H3, MID]
    last = len(ST) - 1
    lv = [.30, .40, .57, .70]
    G = [[P[k][last] for k in range(5)] if r == SHOULDER else
         [(P[r][last][0], y, tail_z(P[r][last][0], y)) for y in lv] + [P[r][last]] for r in cols]
    quad = lambda c0, c1, k0, k1: [G[c0][k0], G[c1][k0], G[c1][k1], G[c0][k1]]  # noqa: E731
    for c in range(5):
        for k in range(4):
            if k == 2 or (k == 1 and c in (1, 2)):
                continue
            m.poly('carbon' if k == 0 or (k == 1 and c > 2) else 'paint', *quad(c, c + 1, k, k + 1))
    # saídas de ar atrás das rodas
    ring = [G[1][1], G[2][1], G[3][1], G[3][2], G[2][2], G[1][2]]
    m.recess(ring, 0, 'carbon', 'black', inward=(0, 0, .10))
    for t in (.33, .66):
        m.bar('paint', add(mix(G[1][1], G[1][2], t), (0, 0, .01)), add(mix(G[3][1], G[3][2], t), (0, 0, .01)), (0, .014, 0), (0, 0, .05))
    # faixa escura de ponta a ponta; as lanternas são três lâminas inclinadas de cada lado e um filete no meio
    ring = [G[c][2] for c in range(6)] + [G[c][3] for c in range(5, -1, -1)]
    m.recess(ring, 0, 'carbon', 'black', skip=(5,), inward=(0, 0, .05))
    on = lambda c, t, v: add(mix(mix(G[c][2], G[c][3], v), mix(G[c + 1][2], G[c + 1][3], v), t), (0, 0, .005))  # noqa: E731
    for c, t in ((0, .75), (1, .32), (1, .80)):
        lean = .22 if c else .3
        m.bar('tail', on(c, t, .12), on(c, max(0, t - lean), .86), (-.034, 0, 0), (0, 0, .045))
    for c in (2, 3, 4):
        m.bar('tail', on(c, 0, .44), on(c, 1, .44), (0, .015, 0), (0, 0, .045))
    # escapamentos altos, no meio
    o = (.075, .485, tail_z(0, .485))
    ring = lambda r, z: [(o[0] + r * math.cos(k * math.pi / 5), o[1] + r * math.sin(k * math.pi / 5), o[2] + z) for k in range(10)]  # noqa: E731
    front, inn = ring(.058, -.05), ring(.045, -.05)
    m.loft('steel', ring(.058, .02), front, caps=False)
    for k in range(10):
        m.poly('steel', inn[k], inn[(k + 1) % 10], front[(k + 1) % 10], front[k])
    m.poly('black', *[(x, y, z + .02) for x, y, z in inn[::-1]])

    # difusor: rampa alta, friso e lâminas verticais
    y0, z0, y1 = .095, -1.50, .30
    end = lambda x: tail_z(x, y1) - .10  # noqa: E731
    for xa, xb in ((0, .28), (.28, .56), (.56, .80)):
        sec = lambda x: [(x, y0, z0), (x, y0 + .02, z0), (x, y1 + .02, end(x)), (x, y1, end(x))]  # noqa: E731
        m.loft('black', sec(xa), sec(xb), caps=xb == .80)
        m.bar('accent', (xa, y1, end(xa) - .004), (xb, y1, end(xb) - .004), (0, .02, 0), (0, 0, .012))
    for x in (.12, .34, .56, .80):
        z1 = end(x)
        fin = [(x, .085, z0 - .02), (x, .085, z1 + .12), (x, .15, z1 - .035), (x, y1 + .01, z1 - .035), (x, y1 + .01, z1 + .02), (x, y0 + .02, z0 - .02)]
        m.loft('carbon', fin, [add(p, (.016, 0, 0)) for p in fin])
    m.box('tail', (0, .335, tail_z(0, .35) - .012), (.035, .375, tail_z(0, .35) + .03))  # luz de chuva


def canopy(m):
    """Cabine em bolha: para-brisa curvo, janelas, teto e os arcos que descem do teto até os para-lamas de trás."""
    def face(mat, *q):
        """Face virada para fora da cabine."""
        c = mul(tuple(sum(p[k] for p in q) for k in range(3)), 1 / len(q))
        m.poly(mat, *(q if dot(normal(q), sub(c, (0, .70, -.25))) >= 0 else q[::-1]))

    ground = lambda x, z, d=.006: (x, top_y(x, z) - d, z)  # noqa: E731
    base = [ground(x, z) for x, z in ((0, 1.03), (.25, .99), (.45, .87), (.60, .69), (.68, .50))]
    top = [(0, 1.085, .17), (.19, 1.08, .145), (.34, 1.062, .07), (.435, 1.035, -.02), (.485, 1.005, -.10)]
    out = [(0, .7, .7), (.2, .7, .65), (.5, .65, .5), (.75, .6, .25), (.85, .5, 0)]
    bulge = lambda n, v, h: mul(unit(n), 4 * v * (1 - v) * h)  # noqa: E731
    screen = lambda j, v: add(mix(base[j], top[j], v), bulge(out[j], v, .045))  # noqa: E731
    vs = (0, .06, .34, .62, .88, 1)
    for j in range(4):
        for k in range(5):
            mat = 'glass' if j < 3 and 0 < k < 4 else 'carbon'
            face(mat, screen(j, vs[k]), screen(j + 1, vs[k]), screen(j + 1, vs[k + 1]), screen(j, vs[k + 1]))
    # janela da porta, curva como o para-brisa
    back = lambda v: add(mix(ground(.725, -.36), (.51, 1.0, -.46), v), bulge(out[4], v, .03))  # noqa: E731
    window = lambda u, v: add(mix(screen(4, v), back(v), u), bulge((1, .3, 0), u, .012 * (1 - v)))  # noqa: E731
    us, ws = (0, .03, .5, .93, 1), (0, .09, .5, .90, 1)
    for i in range(4):
        for k in range(4):
            mat = 'glass' if 0 < k < 3 and 0 < i < 3 else 'carbon'
            face(mat, window(us[i], ws[k]), window(us[i + 1], ws[k]), window(us[i + 1], ws[k + 1]), window(us[i], ws[k + 1]))
    # teto preto, com as faixas do capô
    r = [(0, 1.095, -.46), (.19, 1.09, -.46), (.34, 1.07, -.46), (.44, 1.04, -.46), back(1)]
    ridge = [add(mix(a, b, .45), (0, .016, 0)) for a, b in zip(top, r)]
    ridge[4] = window(.5, 1)
    for a, b in ((top, ridge), (ridge, r)):
        for j in range(4):
            face('carbon', a[j], a[j + 1], b[j + 1], b[j])
        for mat, u0, u1 in (('detail', 0, STRIPE), ('accent', *LINE)):
            face(mat, *[add(mix(p, q, u), (0, .004, 0)) for p, q, u in ((a[0], a[1], u0), (a[0], a[1], u1), (b[0], b[1], u1), (b[0], b[1], u0))])
    # tomada de ar do motor, no teto
    m.loft('carbon', [(0, 1.09, -.16), (.115, 1.085, -.16), (.095, 1.155, -.19), (0, 1.165, -.19)],
           [(0, 1.08, -.56), (.10, 1.07, -.56), (.07, 1.10, -.56), (0, 1.105, -.56)], cap_mat='black')
    m.bar('accent', (0, 1.163, -.186), (.095, 1.153, -.186), (0, .010, 0), (0, 0, -.03))
    # vidro de trás, quase em pé, entre os arcos
    low = [ground(x, -.76, .01) for x in (0, .19, .34, .44)]
    for j in range(3):
        face('glass', r[j], r[j + 1], low[j + 1], low[j])
    # arcos: descem do teto até a tampa do motor, por cima dos para-lamas
    foot, tip = ground(.70, -.93, .01), ground(.52, -1.36, -.004)
    inner = add(tip, (-.07, .004, .02))
    v4 = (0, .33, .66, 1)
    for a, b in zip(v4, v4[1:]):
        face('paint', back(a), mix(foot, tip, a), mix(foot, tip, b), back(b))
    face('detail', r[3], r[4], tip, inner)
    q = [r[3], inner, (inner[0], inner[1] - .06, inner[2]), (.44, .78, -.76), (.44, .78, -.46)]
    m.poly('carbon', *(q if normal(q)[0] < 0 else q[::-1]))
    # saia escondida na lataria, para não sobrar fresta na base
    rim = base + [window(u, 0) for u in us[1:]] + [foot, tip]
    for p, q in zip(rim, rim[1:]):
        m.poly('carbon', add(p, (0, -.08, 0)), add(q, (0, -.08, 0)), q, p)


def aero(m):
    # assoalho
    m.box('black', (0, .088, REAR_AXLE - .30), (.54, .16, F0 + .02))
    m.box('black', (.48, .088, R0 + .005), (.77, .15, F1 - .005))
    # saias: degrau junto da porta e prancha para fora, que levanta antes da roda de trás
    prof = [(F1 - .06, .90), (.45, .885), (.05, .885), (-.40, .915), (R0 + .06, .955)]
    for (za, oa), (zb, ob) in zip(prof, prof[1:]):
        caps = za == prof[0][0] or zb == prof[-1][0]
        sec = lambda z, o: [(row_x(SILL, z) - .06, .072, z), (o, .072, z), (o, .10, z), (row_x(SILL, z) - .06, .115, z)]  # noqa: E731
        step = lambda z: [(row_x(SILL, z) - .06, .10, z), (row_x(SILL, z) + .035, .10, z), (row_x(SILL, z) + .02, .165, z), (row_x(SILL, z) - .02, .18, z)]  # noqa: E731
        m.loft('carbon', sec(za, oa), sec(zb, ob), caps=caps)
        m.loft('carbon', step(za), step(zb), caps=caps)
        m.bar('accent', (oa, .076, za), (ob, .076, zb), (.006, 0, 0), (0, .02, 0))
    fin = [(.955, .09, R0 + .26), (.955, .09, R0 + .065), (.955, .30, R0 + .065), (.955, .30, R0 + .11)]
    m.loft('carbon', fin, [add(p, (-.016, 0, 0)) for p in fin])

    # asa: o perfil é mais baixo no meio e as placas laterais nascem dos para-lamas de trás
    foil = lambda x, z, y, c, tilt: [  # noqa: E731
        (x, y + c * (v * math.cos(tilt) + u * math.sin(tilt)), z - c * (u * math.cos(tilt) - v * math.sin(tilt)))
        for u, v in ((0, 0), (.10, .05), (.45, .055), (1, .02), (1, 0), (.55, -.055), (.15, -.045))]
    spans = ((0, 1.105), (.36, 1.115), (.62, 1.15), (.80, 1.185))
    for (xa, ya), (xb, yb) in zip(spans, spans[1:]):
        m.loft('carbon', foil(xa, -1.70, ya, .30, .16), foil(xb, -1.70, yb, .30, .16), caps=False)
        m.loft('accent', foil(xa, -1.985, ya + .07, .12, .50), foil(xb, -1.985, yb + .07, .12, .50), caps=False)
    for q in ([(.80, .86, -1.42), (.80, .84, -1.80), (.80, 1.06, -2.02), (.80, 1.12, -1.66)],
              [(.80, 1.12, -1.66), (.80, 1.06, -2.02), (.80, 1.30, -2.13), (.80, 1.29, -1.88)]):
        m.loft('detail', q, [add(p, (.022, 0, 0)) for p in q])
    m.bar('accent', (.822, 1.225, -1.80), (.822, 1.235, -2.085), (.003, 0, 0), (0, .03, 0))
    leg = [(.20, .82, -1.62), (.20, .80, -1.84), (.20, 1.10, -1.94), (.20, 1.10, -1.80)]
    m.loft('carbon', leg, [add(p, (.018, 0, 0)) for p in leg])

    # retrovisores finos, em cima dos para-lamas da frente
    m.bar('carbon', (.70, .745, .60), (.82, .865, .57), (.016, 0, 0), (0, 0, -.05))
    ring = lambda x, s: [(x, .895 + s * a, .55 + s * c) for a, c in ((-.035, .03), (.005, .085), (.04, .03), (.04, -.04), (-.035, -.04))]  # noqa: E731
    m.loft('accent', ring(.76, 1), ring(.92, .75))
    m.poly('glass', *[(x, y, .507) for x, y in ((.905, .873), (.77, .866), (.77, .928), (.905, .920))])


# ---------------------------------------------------------------- números das portas

def door_number(m, side):
    """Placa preta com o número claro, colada na porta; `side` 1 ou -1. Cada pedaço segue a lateral, que é côncava."""
    zc, y0, y1, w = .13, .30, .58, .19

    def patch(mat, u0, u1, v0, v1, lift):
        """u: da esquerda para a direita de quem olha; v: de baixo para cima (em metros, a partir do meio e da base)."""
        cuts = sorted({v0, v1} | {k - y0 for k in (row_y(WAIST, zc),) if v0 < k - y0 < v1})
        us = [u0 + (u1 - u0) * i / 4 for i in range(5)] if u1 - u0 > .2 else [u0, u1]
        point = lambda u, v: (side * (side_x(y0 + v, zc - side * u) + lift), y0 + v, zc - side * u)  # noqa: E731
        for ua, ub in zip(us, us[1:]):
            for va, vb in zip(cuts, cuts[1:]):
                m.poly(mat, point(ua, va), point(ub, va), point(ub, vb), point(ua, vb))

    patch('black', -w, w, 0, y1 - y0, .007)
    h, dw, k = .20, .115, .030
    base = (y1 - y0 - h) / 2
    digits(NUMBER, dw, h, k, lambda u0, u1, v0, v1: patch('white', u0, u1, base + v0, base + v1, .013))


# ---------------------------------------------------------------- rodas

def wheel(width):
    """Roda do lado x > 0, com o centro na origem: pneu largo, aro de metal com sete raios em hélice, disco e porca central."""
    m = Mesh()
    h, R, seg = width / 2, WHEEL_R, 24
    m.lathe('tire', [(-h, .25), (-h, R - .032), (-h + .03, R), (h - .03, R), (h, R - .032), (h - .004, .256)], seg)
    m.lathe('accent', [(h - .001, .291), (h - .001, .281)], seg)  # risca colorida do pneu, na lateral
    m.lathe('rim', [(h - .004, .256), (h + .005, .247), (h - .014, .229)], seg)
    m.lathe('carbon', [(h - .014, .229), (h - .15, .205)], seg)
    m.lathe('black', [(h - .15, .205), (h - .15, 0)], seg)
    m.lathe('steel', [(h - .125, .172), (h - .118, .167), (h - .118, .08)], 20)  # disco de freio
    arc = lambda x, r0, r1: [(x, r * math.cos(a), r * math.sin(a)) for r, a in ((r0, -.38), (r1, -.38), (r1, .38), (r0, .38))]  # noqa: E731
    m.loft('accent', arc(h - .13, .118, .19), arc(h - .085, .118, .19))  # pinça
    for k in range(7):
        a0 = 2 * math.pi * k / 7 + math.pi / 2
        rows = []
        for r, turn, w, x in ((.045, 0, .017, h - .050), (.14, .10, .019, h - .030), (.234, .30, .030, h - .010)):
            d, s = (0, math.cos(a0 + turn), math.sin(a0 + turn)), (0, -math.sin(a0 + turn), math.cos(a0 + turn))
            rows.append([add(add(mul(d, r), mul(s, u)), (x - e, 0, 0)) for u, e in ((-w, .035), (-w * .5, 0), (w * .5, 0), (w, .035))])
        for A, B in zip(rows, rows[1:]):
            for i in range(3):
                q = [A[i], A[i + 1], B[i + 1], B[i]]
                out = normal(q)[0] if i == 1 else dot(normal(q), sub(A[i], A[3 - i]))
                m.poly('rim', *(q if out > 0 else q[::-1]))
    m.lathe('rim', [(h - .065, .066), (h - .043, .060), (h - .040, .034)], 10)
    m.lathe('accent', [(h - .040, .034), (h - .014, .028), (h - .014, 0)], 6)
    return m


if __name__ == '__main__':
    body = Mesh()
    points = shell(body)
    doors(body)
    front_end(body, points)
    rear_end(body, points)
    canopy(body)
    aero(body)
    tris = body.tris + body.mirrored()
    for s in (1, -1):
        door = Mesh()
        door_number(door, s)
        tris += door.tris
    extra = Mesh()  # peças de um lado só: argola de reboque e antena
    extra.loft('accent', [(-.31, .115, 1.86), (-.28, .115, 1.86), (-.28, .165, 1.86), (-.31, .165, 1.86)],
               [(-.31, .12, 2.02), (-.28, .12, 2.02), (-.28, .155, 2.02), (-.31, .155, 2.02)])
    extra.loft('black', [(-.25, 1.07, -.36), (-.238, 1.07, -.36), (-.238, 1.07, -.43), (-.25, 1.07, -.43)],
               [(-.25, 1.15, -.41), (-.238, 1.15, -.41), (-.238, 1.15, -.43), (-.25, 1.15, -.43)])
    tris += extra.tris
    parts = [('body', (0, 0, 0), tris)]
    for end, axle, width, out in (('front', FRONT_AXLE, .28, .925), ('back', REAR_AXLE, .34, .97)):
        w = wheel(width)
        x = out - width / 2
        parts.append((f'wheel-{end}-left', (x, WHEEL_R, axle), w.tris))
        parts.append((f'wheel-{end}-right', (-x, WHEEL_R, axle), w.mirrored()))
    write(PATH, parts, MATERIALS, SCALE, 'tools/make_sport.py')

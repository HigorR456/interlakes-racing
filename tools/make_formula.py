"""Gera assets/models/vehicles/formula.glb: um monoposto de fórmula moderno, low-poly, de desenho próprio.

As medidas são em metros de um carro de verdade (5 x 1,9 x 0,97, entre-eixos 3,13); no fim tudo é multiplicado
por SCALE. Frente em +Z, rodas no chão em y = 0. Só a metade x > 0 é desenhada: a outra é o espelho.

O casco e os sidepods são seções ao longo do carro (HULL e PODS), ligadas umas às outras por `skin`. As asas
usam o mesmo perfil, `foil`. As cores são materiais lisos, que `paint`, `accent` e `detail` trocam em src/Cars.ts (ver src/Paint.ts).

Uso: python3 tools/make_formula.py (só a biblioteca padrão)
"""
import math

from carmesh import Mesh, add, cross, digits, dot, mix, mul, normal, sub, unit, write

PATH = 'assets/models/vehicles/formula.glb'
SCALE = 0.6
NUMBER = '58'

# cor sRGB, aspereza, brilho próprio
MATERIALS = {
    'paint': ('#5a1fa0', 0.32, 0),
    'accent': ('#b8ee12', 0.4, 0),
    'nose': ('#b8ee12', 0.4, 0),  # ponta do bico
    'detail': ('#f4f5f7', 0.4, 0),  # segundo detalhe: faixa do bico, um flap, filetes
    'number': ('#f4f5f7', 0.4, 0),
    'white': ('#f4f5f7', 0.4, 0),  # piloto
    'carbon': ('#1f2227', 0.5, 0),
    'black': ('#0a0b0d', 0.9, 0),
    'glass': ('#10202c', 0.08, 0),
    'tire': ('#17181a', 0.95, 0),
    'rim': ('#b9bec7', 0.3, 0),
    'steel': ('#70757d', 0.4, 0),
    'tail': ('#ff1a1a', 0.3, 0.8),
}

FRONT_AXLE, REAR_AXLE = 1.58, -1.55
WHEEL_R, RIM_R = 0.36, 0.238
HALF_TRACK = 0.95  # do meio do carro à face de fora dos pneus
FRONT_TIRE, REAR_TIRE = 0.28, 0.375
FLOOR_Y = 0.055


# ---------------------------------------------------------------- formas

def skin(m, mat, sections, skip=lambda i, r: False):
    """Pele entre seções da frente para trás; cada uma vai de baixo para cima, por fora, no lado x > 0."""
    for i, (a, b) in enumerate(zip(sections, sections[1:])):
        for r in range(len(a) - 1):
            if not skip(i, r):
                m.poly(mat(i, r) if callable(mat) else mat, a[r], b[r], b[r + 1], a[r + 1])


def foil(x, z, y, chord, tilt, thick=.10):
    """Seção de asa (de carro: a barriga embaixo) com o bordo de ataque em (z, y) e o de fuga atrás, levantado."""
    c, s = math.cos(tilt), math.sin(tilt)
    return [(x, y + chord * (v * c + u * s), z - chord * (u * c - v * s))
            for u, v in ((0, 0), (.12, thick * .5), (1, .01), (1, -.01), (.5, -thick * .7), (.12, -thick * .5))]


def wing(m, mat, sections):
    for i, (a, b) in enumerate(zip(sections, sections[1:])):
        m.loft(mat, a, b, caps=i == len(sections) - 2)


def plate(m, mat, pts, off):
    """Chapa: o contorno convexo `pts` com a espessura `off`."""
    m.loft(mat, pts, [add(p, off) for p in pts])


def tube(m, mat, path, radius, sides=6, squash=1.0):
    """Tubo pelos pontos; `squash` achata a seção na vertical."""
    rings = []
    for i, p in enumerate(path):
        d = unit(sub(path[min(i + 1, len(path) - 1)], path[max(i - 1, 0)]))
        side = unit(cross(d, (0, 1, 0) if abs(d[1]) < .85 else (0, 0, 1)))
        up = cross(side, d)
        rings.append([add(p, add(mul(side, radius * math.cos(a)), mul(up, radius * squash * math.sin(a))))
                      for a in (2 * math.pi * (k + .5) / sides for k in range(sides))])
    for i, (a, b) in enumerate(zip(rings, rings[1:])):
        m.loft(mat, a, b, caps=False)


def arm(m, mat, a, b, chord=.062, thick=.02):
    """Braço de suspensão: seção de losango, comprida no sentido do vento."""
    ring = lambda p: [add(p, o) for o in ((0, 0, chord * .4), (0, thick / 2, 0), (0, 0, -chord * .6), (0, -thick / 2, 0))]  # noqa: E731
    m.loft(mat, ring(a), ring(b), caps=False)


# ---------------------------------------------------------------- casco

def tub(w, yb, yt, z):
    """Seção do bico e do chassi: fundo chato, lados em quina e topo arredondado."""
    h = yt - yb
    return [(w * .72, yb, z), (w, yb + h * .38, z), (w * .97, yb + h * .74, z), (w * .68, yt - h * .05, z), (w * .34, yt, z), (0, yt + h * .02, z)]


COCKPIT = (.60, .22, -.20)  # começo, meio e fim da abertura
HULL = [
    tub(.055, .160, .220, 2.58), tub(.095, .150, .262, 2.47), tub(.125, .165, .350, 2.20), tub(.155, .205, .445, 1.88),
    tub(.185, .205, .520, 1.50), tub(.220, .185, .580, 1.12), tub(.262, .150, .630, .82),
    # cockpit: o quarto ponto é a borda da abertura
    [(.23, .10, .60), (.305, .30, .60), (.300, .53, .60), (.205, .655, .60), (.10, .665, .60), (0, .67, .60)],
    [(.25, .09, .22), (.335, .33, .22), (.325, .59, .22), (.228, .690, .22), (.10, .69, .22), (0, .69, .22)],
    [(.25, .09, -.20), (.335, .36, -.20), (.305, .64, -.20), (.215, .740, -.20), (.125, .925, -.20), (0, .965, -.20)],
    # tampa do motor
    [(.25, .09, -.55), (.32, .34, -.55), (.265, .62, -.55), (.150, .735, -.55), (.085, .920, -.55), (0, .950, -.55)],
    [(.23, .09, -1.0), (.26, .32, -1.0), (.190, .55, -1.0), (.090, .665, -1.0), (.045, .835, -1.0), (0, .860, -1.0)],
    [(.16, .12, -1.45), (.17, .30, -1.45), (.125, .45, -1.45), (.060, .540, -1.45), (.026, .665, -1.45), (0, .680, -1.45)],
    [(.09, .20, -1.90), (.10, .31, -1.90), (.080, .39, -1.90), (.045, .430, -1.90), (.020, .465, -1.90), (0, .470, -1.90)],
]
OPEN = 7  # índice da primeira seção do cockpit


def hull(m):
    def color(i, r):
        if i < 2:
            return 'nose'
        if r == 4 and i < OPEN:
            return 'detail'  # faixa no topo do bico
        return 'carbon' if r == 0 and i >= 5 else 'paint'

    # a abertura do cockpit e a boca da tomada de ar ficam sem pele
    skin(m, color, HULL, skip=lambda i, r: i in (OPEN, OPEN + 1) and r >= 3)
    for a, b in zip(HULL, HULL[1:]):  # fundo
        m.poly('black', a[0], (0, a[0][1], a[0][2]), (0, b[0][1], b[0][2]), b[0])
    tip = HULL[0]
    m.poly('nose', (0, tip[0][1], tip[0][2]), *tip)

    # parte de dentro do cockpit, estreita, com a borda acolchoada
    rim = [HULL[OPEN + k][3] for k in range(3)]
    inner = [add(p, (-.035, .012, 0)) for p in rim]
    deep = [(.17, .42, p[2]) for p in rim]
    for k in range(2):
        m.poly('black', rim[k + 1], inner[k + 1], inner[k], rim[k])
        m.poly('black', inner[k + 1], deep[k + 1], deep[k], inner[k])
        m.poly('black', deep[k + 1], (0, .42, deep[k + 1][2]), (0, .42, deep[k][2]), deep[k])
    a, b, c = HULL[OPEN][3:]
    m.poly('black', deep[0], (0, .42, .60), c, b, a)
    # painel deitado na frente do volante, defletor de vento
    m.loft('carbon', [(0, .672, .62), (.10, .667, .62), (.19, .65, .62)], [(0, .715, .575), (.09, .705, .575), (.175, .665, .575)])
    m.loft('steel', [(0, .575, .42), (.12, .575, .42), (.13, .64, .43), (.08, .665, .43), (0, .655, .43)],
           [(0, .575, .40), (.12, .575, .40), (.13, .64, .41), (.08, .665, .41), (0, .655, .41)])

    # encosto e tomada de ar em cima da cabeça do piloto
    _, _, _, d, e, f = HULL[OPEN + 2]
    base = (0, .755, -.20)
    m.poly('black', (0, .42, -.20), (.17, .42, -.20), d, base)
    m.loft('accent', [(0, .60, -.20), (.15, .60, -.20), (.17, .745, -.20), (0, .765, -.20)],
           [(0, .62, -.13), (.13, .62, -.13), (.15, .735, -.13), (0, .75, -.13)])
    ring = [(0, .785, -.20), (.150, .785, -.20), (.100, .908, -.20), (0, .938, -.20)]
    for p, q, u, v in ((base, d, ring[1], ring[0]), (d, e, ring[2], ring[1]), (e, f, ring[3], ring[2])):
        m.poly('paint', p, q, u, v)
    m.recess(ring, 0, 'carbon', 'black', skip=(3,), inward=(0, -.01, -.16))
    m.bar('carbon', (0, .785, -.205), (0, .938, -.205), (.008, 0, 0), (0, 0, -.12))
    # barbatana
    plate(m, 'paint', [(0, .93, -.72), (0, .895, -1.55), (0, .60, -1.66), (0, .55, -1.40), (0, .80, -.95)], (.010, 0, 0))
    m.bar('detail', (0, .93, -.72), (0, .895, -1.55), (.014, 0, 0), (0, -.022, 0))
    # câmera em cima da tomada de ar
    m.loft('accent', [(0, .985, -.30), (.05, .99, -.30), (.05, 1.012, -.31), (0, 1.018, -.31)],
           [(0, .985, -.44), (.04, .99, -.44), (.04, 1.0, -.44), (0, 1.004, -.44)])
    m.bar('carbon', (0, .945, -.34), (0, .99, -.34), (.012, 0, 0), (0, 0, -.07))


def halo(m):
    """Arco de proteção: um pilar na frente e o aro que passa por cima do cockpit e prende atrás da cabeça."""
    top = [(0, .868, .475), (.085, .876, .455), (.175, .884, .35), (.232, .882, .17), (.247, .862, -.02), (.232, .80, -.17), (.205, .735, -.27)]
    tube(m, 'carbon', top, .030, 6, .8)
    m.loft('carbon', [(0, .655, .70), (.020, .655, .665), (.016, .655, .60), (0, .655, .59)],
           [(0, .872, .505), (.024, .872, .485), (.020, .872, .445), (0, .872, .44)], caps=False)
    for a, b in zip(top[1:4], top[2:5]):  # risca colorida por cima
        side = unit(cross((0, 1, 0), sub(b, a)))
        m.loft('detail', [add(a, add((0, .022, 0), mul(side, k))) for k in (-.011, .011)] + [add(a, (0, .028, 0))],
               [add(b, add((0, .022, 0), mul(side, k))) for k in (-.011, .011)] + [add(b, (0, .028, 0))], caps=False)


def driver(m):
    # capacete: anéis de oito lados, com viseira escura na frente
    o, n = (0, .715, .05), 8
    prof = [(-.125, .070), (-.075, .108), (.000, .122), (.070, .098), (.118, .045)]
    rings = [[(r * math.sin(math.pi * k / (n / 2)), o[1] + y, o[2] + r * 1.12 * math.cos(math.pi * k / (n / 2))) for k in range(5)] for y, r in prof]
    for i, (a, b) in enumerate(zip(rings, rings[1:])):
        for k in range(4):
            mat = 'glass' if i in (1, 2) and k == 0 or i == 2 and k == 1 else 'accent' if i == 3 else 'white'
            m.poly(mat, a[k], a[k + 1], b[k + 1], b[k])
    m.poly('accent', *rings[-1])
    # ombros e luvas
    m.loft('white', [(0, .45, .14), (.165, .45, .14), (.165, .56, .10), (.06, .61, .09), (0, .61, .09)],
           [(0, .45, -.13), (.165, .45, -.13), (.165, .585, -.13), (.06, .63, -.13), (0, .63, -.13)])
    m.loft('white', [(.15, .50, .10), (.16, .56, .10), (.10, .56, .10)], [(.12, .58, .38), (.13, .63, .38), (.08, .63, .38)])


# ---------------------------------------------------------------- sidepods, assoalho e difusor

# de baixo (rebaixo, por onde o ar passa para trás) para cima
PODS = [
    [(.29, .37, .36), (.60, .40, .33), (.675, .50, .31), (.62, .595, .30), (.28, .605, .30)],
    [(.34, .22, .10), (.62, .33, .08), (.735, .49, .07), (.65, .610, .06), (.27, .635, .05)],
    [(.38, .12, -.35), (.63, .24, -.35), (.745, .43, -.35), (.65, .560, -.35), (.25, .630, -.35)],
    [(.36, .08, -.80), (.57, .17, -.80), (.665, .32, -.80), (.565, .445, -.80), (.20, .600, -.80)],
    [(.27, .07, -1.18), (.42, .12, -1.18), (.480, .23, -1.18), (.390, .325, -1.18), (.14, .530, -1.18)],
    [(.17, .07, -1.55), (.24, .11, -1.55), (.260, .19, -1.55), (.210, .260, -1.55), (.08, .430, -1.55)],
]


def sidepods(m):
    skin(m, lambda i, r: 'carbon' if r == 0 else 'accent' if r == 2 and i in (1, 2, 3) else 'paint', PODS, skip=lambda i, r: (i, r) == (2, 3))
    # boca: moldura e fundo
    mouth = PODS[0]
    mid = mul(tuple(sum(p[k] for p in mouth) for k in range(3)), 1 / 5)
    ring = [mix(p, mid, .10) for p in mouth]
    for k in range(5):
        m.poly('carbon', mouth[k], mouth[(k + 1) % 5], ring[(k + 1) % 5], ring[k])
    m.recess(ring, 0, 'carbon', 'black', inward=(0, -.01, -.16))
    m.bar('carbon', mix(ring[0], ring[4], .5), mix(ring[1], ring[2], .55), (0, .012, 0), (0, 0, -.08))
    # guelras de refrigeração em cima
    a, b, c, d = PODS[2][3], PODS[3][3], PODS[3][4], PODS[2][4]
    ring = m.framed('paint', 'black', [a, b, c, d], (.04, .05, .06, .05), .03)
    up = normal(ring)
    for k in range(5):
        t = (k + .35) / 5
        p, q = mix(ring[0], ring[1], t), mix(ring[3], ring[2], t)
        m.bar('paint', add(p, mul(up, .036)), add(q, mul(up, .036)), (0, -.024, -.036), mul(up, -.008))
    # retrovisor, com o suporte em asa
    m.loft('paint', [(.50, .745, .40), (.66, .75, .39), (.66, .80, .39), (.50, .795, .40)], [(.52, .752, .47), (.63, .757, .46), (.63, .785, .46), (.52, .782, .47)])
    m.poly('glass', (.65, .757, .386), (.51, .753, .396), (.51, .788, .396), (.65, .793, .386))
    arm(m, 'carbon', (.29, .62, .40), (.53, .75, .43), .05, .014)
    arm(m, 'carbon', (.63, .60, .27), (.63, .755, .42), .05, .014)


def floor(m):
    y, t = FLOOR_Y, .022
    edge = [(.80, .36), (.62, .55), (.10, .76), (-.35, .79), (-.80, .79), (-1.08, .74), (-1.16, .55), (-1.60, .53)]  # (z, x)
    for (za, xa), (zb, xb) in zip(edge, edge[1:]):
        m.poly('carbon', (xa, y + t, za), (xb, y + t, zb), (0, y + t, zb), (0, y + t, za))
        m.poly('black', (0, y, za), (0, y, zb), (xb, y, zb), (xa, y, za))
        m.poly('carbon', (xa, y, za), (xb, y, zb), (xb, y + t, zb), (xa, y + t, za))
    m.poly('carbon', (0, y, .80), (.36, y, .80), (.36, y + t, .80), (0, y + t, .80))
    m.box('black', (0, .035, -1.4), (.14, y, .75))  # prancha
    # quatro lâminas curvas na entrada do assoalho
    for k in range(4):
        x, z, h = .30 + .085 * k, .80 - .075 * k, .27 - .035 * k
        path = [(x, z + .10), (x + .035, z - .04), (x + .10, z - .19)]
        for (xa, za), (xb, zb) in zip(path, path[1:]):
            m.loft('carbon', [(xa, y, za), (xa + .008, y, za), (xa + .008, y + h, za - .05), (xa, y + h, za - .05)],
                   [(xb, y, zb), (xb + .008, y, zb), (xb + .008, y + h * .8, zb - .03), (xb, y + h * .8, zb - .03)])
    # borda do assoalho: aletas viradas para cima, com fendas entre elas, e a asa solta por fora
    cuts = [(.04, -.17), (-.21, -.42), (-.46, -.67), (-.71, -.92)]
    side = lambda z: next(xa + (xb - xa) * (za - z) / (za - zb) for (za, xa), (zb, xb) in zip(edge, edge[1:]) if za >= z >= zb)  # noqa: E731
    for za, zb in cuts:
        sec = lambda z, h: [(side(z) - .06, y + t, z), (side(z) + .012, y + t + h, z), (side(z) + .022, y + t + h - .006, z), (side(z) - .04, y, z)]  # noqa: E731
        m.loft('carbon', sec(za, .02), sec(zb, .062))
    wingz = [(.0, .815), (-.45, .845), (-.95, .835)]
    for (za, xa), (zb, xb) in zip(wingz, wingz[1:]):
        m.loft('accent', [(xa - .03, y - .004, za), (xa, y - .004, za), (xa + .006, y + .028, za)],
               [(xb - .03, y - .004, zb), (xb, y - .004, zb), (xb + .006, y + .028, zb)])
    for z in (-.02, -.48, -.93):
        m.box('carbon', (.755, y, z - .012), (.82, y + .012, z + .012))
    # aleta vertical na frente da roda traseira
    m.loft('carbon', [(.70, y + t, -.86), (.708, y + t, -.86), (.708, .20, -.92), (.70, .20, -.92)],
           [(.60, y + t, -1.10), (.608, y + t, -1.10), (.608, .26, -1.13), (.60, .26, -1.13)])

    # difusor: a rampa sobe em curva, com lâminas verticais
    ramp = [(-1.30, y), (-1.62, .10), (-1.90, .20), (-2.12, .335)]
    for (za, ya), (zb, yb) in zip(ramp, ramp[1:]):
        m.loft('carbon', [(0, ya, za), (.52, ya, za), (.52, ya + .016, za), (0, ya + .016, za)],
               [(0, yb, zb), (.52, yb, zb), (.52, yb + .016, zb), (0, yb + .016, zb)], caps=False)
    m.bar('accent', (0, .335, -2.12), (.52, .335, -2.12), (0, .022, 0), (0, 0, -.012))
    for x in (.12, .25, .38, .51):
        low = y if x < .5 else .045
        for (za, ya), (zb, yb) in zip(ramp, ramp[1:]):
            la, lb = (min(low + max(0, -1.62 - z) * .16, yy) for z, yy in ((za, ya), (zb, yb)))
            m.loft('carbon', [(x, la, za), (x + .012, la, za), (x + .012, ya + .01, za), (x, ya + .01, za)],
                   [(x, lb, zb), (x + .012, lb, zb), (x + .012, yb + .01, zb), (x, yb + .01, zb)])


# ---------------------------------------------------------------- asas

def front_wing(m):
    span = (0, .15, .42, .70, .915)
    lead = lambda x: 2.66 - .19 * (x / .915)**1.7  # noqa: E731
    rise = lambda x: .150 if x < .1 else .135 if x < .2 else .088 if x < .5 else .082 if x < .8 else .098  # noqa: E731
    size = lambda x: 1 - .16 * x  # noqa: E731
    lift = lambda x: .35 if x < .2 else 1.0 if x < .5 else .92 if x < .8 else .60  # noqa: E731
    # (recuo, altura, corda, inclinação) de cada elemento, a partir do bordo de ataque do primeiro
    parts = [(0, 0, .235, .05, 'carbon'), (.205, .026, .150, .26, 'paint'), (.325, .074, .130, .44, 'detail'), (.422, .138, .115, .60, 'accent')]
    for n, (back, up, chord, tilt, mat) in enumerate(parts):
        xs = span if n < 2 else span[1:]
        wing(m, mat, [foil(x, lead(x) - back * size(x), rise(x) + up * lift(x), chord * size(x), tilt * lift(x), .13) for x in xs])
    # placa lateral, com a ponta virada para fora e a base alargada
    z = lead(.915)
    out = lambda pts, w: [(.915 + w + d, y, zz) for d, y, zz in pts]  # noqa: E731
    shape = [(0, .080, z + .03), (0, .125, z + .02), (.012, .270, z - .24), (.022, .285, z - .44), (.022, .080, z - .45)]
    m.loft('paint', out(shape, 0), out(shape, .012))
    m.loft('carbon', [(.90, .080, z + .02), (.945, .080, z - .04), (.945, .090, z - .04), (.90, .090, z + .02)],
           [(.90, .080, z - .45), (.965, .080, z - .45), (.965, .092, z - .45), (.90, .092, z - .45)])
    m.loft('accent', [(.927, .165, z - .10), (.975, .175, z - .20), (.975, .181, z - .20), (.927, .171, z - .10)],
           [(.935, .205, z - .42), (.985, .225, z - .42), (.985, .231, z - .42), (.935, .211, z - .42)])
    # guias que ligam os elementos
    for x in (.36, .66):
        plate(m, 'carbon', [(x, .075, lead(x) - .10), (x, .115, lead(x) - .14), (x, .215, lead(x) - .42), (x, .17, lead(x) - .42)], (.008, 0, 0))


def rear_wing(m):
    half = .56
    droop = lambda x: 0 if x < .3 else -.012  # noqa: E731
    # plano principal e flap; embaixo, a asa auxiliar de dois elementos
    for (z, y, chord, tilt, mat) in ((-1.93, .800, .255, .20, 'carbon'), (-2.165, .872, .165, .62, 'accent')):
        wing(m, mat, [foil(x, z, y + droop(x), chord, tilt, .15) for x in (0, .32, half)])
    for (z, y, chord, tilt) in ((-1.98, .455, .15, .22), (-2.115, .498, .115, .60)):
        wing(m, 'carbon', [foil(x, z, y + (.02 if x > .3 else 0), chord, tilt, .15) for x in (0, .32, half - .05)])
    # placas laterais: a parte de cima, larga, e a de baixo, que estreita até o difusor
    upper = [(half, .72, -1.88), (half, .90, -1.88), (half, .965, -1.98), (half, .985, -2.35), (half, .70, -2.35), (half, .62, -2.24), (half, .64, -1.98)]
    lower = [(half, .64, -1.98), (half, .62, -2.24), (half - .045, .335, -2.17), (half - .045, .335, -2.02)]
    plate(m, 'paint', upper, (.014, 0, 0))
    plate(m, 'carbon', lower, (.012, 0, 0))
    m.bar('detail', (half, .965, -1.98), (half, .985, -2.35), (.018, 0, 0), (0, .014, 0))
    for k in range(3):  # fendas na placa
        m.bar('black', (half + .0145, .70 + .028 * k, -1.92), (half + .0145, .69 + .028 * k, -2.05), (.002, 0, 0), (0, .010, 0))
    # suportes em pescoço de cisne e atuador do flap
    neck = [(-1.80, .43), (-1.80, .66), (-1.88, .865), (-2.00, .905), (-2.00, .865), (-1.94, .83), (-1.88, .66), (-1.90, .43)]
    for i in range(3):
        q = [(.075, neck[k][1], neck[k][0]) for k in (i, i + 1, 6 - i, 7 - i)]
        plate(m, 'carbon', q, (.014, 0, 0))
    m.loft('carbon', [(0, .885, -1.98), (.018, .885, -1.98), (.018, .915, -2.0), (0, .92, -2.0)], [(0, .95, -2.24), (.014, .95, -2.24), (.014, .975, -2.24), (0, .98, -2.24)])
    # estrutura de impacto, escapamento e luz de chuva
    m.loft('carbon', [(0, .20, -1.88), (.075, .20, -1.88), (.075, .36, -1.88), (0, .38, -1.88)], [(0, .265, -2.26), (.045, .265, -2.26), (.045, .36, -2.26), (0, .36, -2.26)])
    m.box('tail', (0, .272, -2.275), (.034, .353, -2.255))
    m.box('tail', (half - .004, .74, -2.362), (half + .016, .93, -2.348))
    ring = lambda r, z: [(r * math.sin(math.pi * k / 4), .435 + r * math.cos(math.pi * k / 4), z) for k in range(5)]  # noqa: E731
    a, b, c = ring(.055, -1.80), ring(.055, -2.03), ring(.043, -2.03)
    for k in range(4):
        m.poly('steel', a[k + 1], b[k + 1], b[k], a[k])
        m.poly('steel', b[k + 1], c[k + 1], c[k], b[k])
    m.poly('black', *[add(p, (0, 0, .01)) for p in c])


def plate_number(m, side):
    """Número na placa lateral da asa traseira."""
    x = side * .5755
    point = lambda u, v: (x, .755 + v, -2.165 - side * u)  # noqa: E731
    digits(NUMBER, .085, .145, .024, lambda u0, u1, v0, v1: m.poly('number', point(u0, v0), point(u1, v0), point(u1, v1), point(u0, v1)))


# ---------------------------------------------------------------- suspensão

def suspension(m):
    f, r = FRONT_AXLE, REAR_AXLE
    hub_f, hub_r = HALF_TRACK - FRONT_TIRE + .03, HALF_TRACK - REAR_TIRE + .03
    # frente: triângulos de cima e de baixo, barra de direção e haste (push-rod)
    for a, b in (((hub_f, .515, f), (.155, .455, f + .27)), ((hub_f, .515, f), (.170, .475, f - .27)),
                 ((hub_f, .215, f), (.130, .265, f + .30)), ((hub_f, .215, f), (.165, .235, f - .33)),
                 ((hub_f, .420, f + .11), (.150, .395, f + .17))):
        arm(m, 'carbon', a, b)
    arm(m, 'steel', (hub_f - .03, .245, f - .01), (.150, .500, f - .05), .045, .026)
    # trás: triângulos, haste (pull-rod), convergência e semieixo
    for a, b in (((hub_r, .520, r), (.110, .440, r + .36)), ((hub_r, .520, r), (.075, .400, r - .28)),
                 ((hub_r, .205, r), (.180, .200, r + .40)), ((hub_r, .205, r), (.085, .240, r - .30)),
                 ((hub_r, .300, r - .12), (.080, .300, r - .24))):
        arm(m, 'carbon', a, b)
    arm(m, 'steel', (hub_r - .03, .490, r + .01), (.150, .220, r + .14), .045, .026)
    tube(m, 'steel', [(hub_r, WHEEL_R, r), (.09, .335, r)], .024, 6)
    # mangas de eixo e dutos de freio, que entram na roda
    for hub, z, w in ((hub_f, f, .10), (hub_r, r, .12)):
        ring = lambda x, rad: [(x, WHEEL_R + rad * math.cos(math.pi * k / 4), z + rad * math.sin(math.pi * k / 4)) for k in range(8)]  # noqa: E731,B023
        m.loft('carbon', ring(hub - .045, .165), ring(hub + w, .190))
        m.loft('carbon', [(hub - .10, .27, z + .19), (hub - .035, .27, z + .19), (hub - .035, .45, z + .17), (hub - .10, .45, z + .17)],
               [(hub - .05, .30, z + .02), (hub - .03, .30, z + .02), (hub - .03, .44, z + .02), (hub - .05, .44, z + .02)], caps=False)
        m.poly('black', (hub - .10, .27, z + .188), (hub - .035, .27, z + .188), (hub - .035, .45, z + .168), (hub - .10, .45, z + .168))
        for y in (.22, .16):  # aletas do duto, perto do chão
            m.loft('carbon', [(hub - .10, y, z + .10), (hub - .01, y + .02, z + .10), (hub - .01, y + .028, z + .10), (hub - .10, y + .008, z + .10)],
                   [(hub - .12, y + .02, z - .12), (hub - .01, y + .04, z - .12), (hub - .01, y + .048, z - .12), (hub - .12, y + .028, z - .12)])


# ---------------------------------------------------------------- rodas

def wheel(width):
    """Roda do lado x > 0, com o centro na origem: pneu liso largo, aro fino e calota de lâminas."""
    m = Mesh()
    h, R, seg = width / 2, WHEEL_R, 20
    m.lathe('tire', [(-h, RIM_R), (-h, R - .055), (-h + .045, R), (h - .045, R), (h, R - .055), (h - .004, RIM_R)], seg)
    m.lathe('accent', [(h + .001, .292), (h + .001, .276)], seg)  # marca do composto do pneu
    m.lathe('rim', [(h - .004, RIM_R), (h + .003, RIM_R - .008), (h - .010, RIM_R - .022)], seg)
    m.lathe('black', [(h - .010, RIM_R - .022), (h - .055, .06)], seg)
    m.lathe('black', [(-h + .10, 0), (-h + .10, RIM_R - .015), (-h, RIM_R)], seg)  # lado de dentro, oco até o duto
    # dez lâminas torcidas, do cubo ao aro
    for k in range(10):
        a = 2 * math.pi * k / 10
        p = lambda r, t, x: (x, r * math.cos(t), r * math.sin(t))  # noqa: E731
        q = [p(.062, a - .24, h - .034), p(.062, a + .16, h - .034), p(RIM_R - .020, a + .16, h - .006), p(RIM_R - .020, a + .035, h - .006)]
        m.poly('rim' if k % 5 else 'accent', *(q if normal(q)[0] > 0 else q[::-1]))
        s = [q[1], q[2], add(q[2], (-.022, 0, 0)), add(q[1], (-.022, 0, 0))]
        m.poly('carbon', *(s if dot(normal(s), sub(q[1], q[0])) > 0 else s[::-1]))
    m.lathe('rim', [(h - .055, .072), (h - .030, .066), (h - .026, .034)], 10)
    m.lathe('accent', [(h - .026, .034), (h - .004, .027), (h - .004, 0)], 6)
    return m


if __name__ == '__main__':
    body = Mesh()
    for part in (hull, halo, driver, sidepods, floor, front_wing, rear_wing, suspension):
        n = len(body.tris)
        part(body)
        print(f'  {part.__name__}: {2 * (len(body.tris) - n)}')
    tris = body.tris + body.mirrored()
    for s in (1, -1):
        number = Mesh()
        plate_number(number, s)
        tris += number.tris
    parts = [('body', (0, 0, 0), tris)]
    for end, axle, width in (('front', FRONT_AXLE, FRONT_TIRE), ('back', REAR_AXLE, REAR_TIRE)):
        w = wheel(width)
        x = HALF_TRACK - width / 2
        parts.append((f'wheel-{end}-left', (x, WHEEL_R, axle), w.tris))
        parts.append((f'wheel-{end}-right', (-x, WHEEL_R, axle), w.mirrored()))
    write(PATH, parts, MATERIALS, SCALE, 'tools/make_formula.py')

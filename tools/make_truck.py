"""Gera assets/models/vehicles/race-truck.glb: um caminhão de corrida de frente longa (bicudo), low-poly, de desenho próprio.

As medidas abaixo são em metros de um caminhão de verdade (6,1 x 2,5 x 2,9, entre-eixos 3,93); no fim tudo é
multiplicado por SCALE, o tamanho dos outros pesados. Frente em +Z, rodas no chão em y = 0. Só a metade x > 0
é desenhada: a outra é o espelho (menos os números das portas).

Cada conjunto mecânico é um nó separado, filho de `body` (que é a cabine): capô, grade, para-choque, faróis,
para-lamas, escapamentos, saias, carenagens de trás e chassi. Assim eles acompanham a suspensão e dá para
esconder ou trocar um só. As cores são materiais lisos, sem textura; `paint`, `accent` e `detail` são os que as
opções de mesmo nome, em src/Cars.ts, trocam.

Uso: python3 tools/make_truck.py (só a biblioteca padrão)
"""
import math

from carmesh import Mesh, add, cross, curve, digits, dot, mix, mul, normal, sub, unit, write

PATH = 'assets/models/vehicles/race-truck.glb'
SCALE = 0.51
NUMBER = '72'

# cor sRGB, aspereza, brilho próprio e, nas peças de metal, quanto têm de metálico
MATERIALS = {
    'paint': ('#1b7fd2', 0.32, 0),
    'accent': ('#ff6f0f', 0.4, 0),
    'detail': ('#f2f4f7', 0.4, 0),
    'white': ('#f4f5f7', 0.45, 0),
    'carbon': ('#1b1d21', 0.5, 0),
    'black': ('#08090a', 0.9, 0),
    'glass': ('#0e1a24', 0.08, 0),
    'tire': ('#17181a', 0.95, 0),
    'rim': ('#d3d8df', 0.25, 0, 0.4),
    'steel': ('#a3a9b1', 0.3, 0, 0.4),
    'heat': ('#8a7566', 0.4, 0, 0.35),
    'lamp': ('#f4faff', 0.2, 0.9),
    'amber': ('#ffa21a', 0.3, 0.8),
    'tail': ('#ff1a1a', 0.3, 0.8),
}

FRONT_AXLE, REAR_AXLE = 1.95, -1.98
WHEEL_R = 0.50
ARCH = 0.60  # raio das caixas de roda


def facing(m, mat, center, *q):
    """Face virada para longe de `center`."""
    c = mul(tuple(sum(p[k] for p in q) for k in range(3)), 1 / len(q))
    m.poly(mat, *(q if dot(normal(q), sub(c, center)) >= 0 else q[::-1]))


def tube(m, mat, path, r, seg=8, caps=True):
    """Cano pelos pontos de `path`; `r`: o raio, ou um por ponto."""
    radii = r if isinstance(r, (list, tuple)) else [r] * len(path)
    u, rings = None, []
    for i, (p, rad) in enumerate(zip(path, radii)):
        d = unit(sub(path[min(i + 1, len(path) - 1)], path[max(i - 1, 0)]))
        u = u or ((0, 1, 0) if abs(d[1]) < .8 else (1, 0, 0))
        u = unit(sub(u, mul(d, dot(u, d))))
        v = cross(d, u)
        rings.append([add(p, add(mul(u, rad * math.cos(2 * math.pi * k / seg)), mul(v, rad * math.sin(2 * math.pi * k / seg)))) for k in range(seg)])
    for i, (a, b) in enumerate(zip(rings, rings[1:])):
        m.loft(mat, a, b, caps=False)
    if caps:
        for ring, other in ((rings[0], path[1]), (rings[-1], path[-2])):
            facing(m, mat, other, *ring)
    return rings


def outlet(m, a, b, r):
    """Ponta de escapamento de a para b: aro de aço grosso e o buraco preto dentro."""
    d = unit(sub(b, a))
    tube(m, 'steel', [a, b], r, 10, caps=False)
    rings = tube(Mesh(), 'steel', [sub(b, mul(d, .06)), b], r * .78, 10)
    outer = tube(Mesh(), 'steel', [a, b], r, 10)[1]
    for k in range(10):
        n = (k + 1) % 10
        facing(m, 'steel', a, outer[k], outer[n], rings[1][n], rings[1][k])
        facing(m, 'black', add(mix(rings[1][k], rings[1][n], .5), mul(sub(rings[1][k], b), 9)), rings[1][k], rings[1][n], rings[0][n], rings[0][k])
    facing(m, 'black', a, *rings[0])


# ---------------------------------------------------------------- capô e grade

slope = lambda y: 3.02 - (y - .55) * .46  # noqa: E731  a frente é inclinada: quanto mais alto, mais para trás
HOOD_Z = (None, 2.35, 1.90, 1.30, .72, .10)  # a primeira estação é a frente inclinada
HOOD_W = (.60, .635, .665, .71, .755, .81)
HOOD_Y = (1.52, 1.585, 1.64, 1.72, 1.785, 1.84)


def hood_point(r, i):
    w, t = HOOD_W[i], HOOD_Y[i]
    k = .34 + .02 * i  # meia largura do ressalto do meio
    x, y = ((w - .02, .58), (w, t - .27), (w - .09, t - .05), (k + .05, t), (k, t + .055), (0, t + .075))[r]
    return x, y, slope(y) if i == 0 else HOOD_Z[i]


def hood(m):
    P = [[hood_point(r, i) for i in range(6)] for r in range(6)]
    for r in range(5):
        for i in range(5):
            q = [P[r][i], P[r][i + 1], P[r + 1][i + 1], P[r + 1][i]]
            if r == 2 and i == 3:  # saída de ar quente, com persianas
                m.recess(q, 0, 'carbon', 'black', inward=(0, -.07, 0))
                for t in (.12, .36, .60, .84):
                    a, b = mix(q[0], q[1], t), mix(q[3], q[2], t)
                    m.bar('carbon', add(mix(a, b, .02), (0, .012, 0)), add(mix(a, b, .98), (0, .012, 0)), (0, -.045, -.07), (0, -.014, .004))
                continue
            m.poly(('paint', 'paint', 'paint', 'accent', 'detail')[r], *q)
    m.poly('paint', *[P[r][0] for r in range(6)], (0, .58, slope(.58)))
    # tomada de ar em cunha em cima do ressalto
    y = lambda z: curve(list(zip((2.6, 2.35, 1.90, 1.30, .72, .10), HOOD_Y)), z) + .06  # noqa: E731
    mouth = [(0, y(1.62), 1.62), (.23, y(1.62), 1.62), (.20, y(1.58) + .10, 1.56), (0, y(1.58) + .115, 1.56)]
    back = [(0, y(.86), .86), (.26, y(.86), .86), (.24, y(.86) + .025, .86), (0, y(.86) + .035, .86)]
    m.loft('carbon', mouth, back, cap_mat='black')
    m.bar('accent', add(mouth[3], (0, 0, .004)), add(mouth[2], (0, 0, .004)), (0, .014, 0), (0, 0, -.05))
    # friso e presilhas do capô
    for z in (2.05, 1.12):
        x = curve(list(zip((2.6, 2.35, 1.90, 1.30, .72, .10), HOOD_W)), z)
        t = y(z) - .06
        m.box('steel', (x - .02, t - .19, z - .05), (x + .018, t - .155, z + .05))


GRILLE = [(0, 1.475), (.46, 1.455), (.545, 1.20), (.44, .66), (0, .62)]  # escudo de seis lados


def grille(m):
    on = lambda x, y, d=0.0: (x, y + d * .42, slope(y) + d * .91)  # noqa: E731
    inner = lambda p, k: (p[0] * (1 - k / .55), 1.05 + (p[1] - 1.05) * (1 - k / .42))  # noqa: E731
    m.poly('black', *[on(*p, .012) for p in GRILLE[::-1]])
    for p, q in zip(GRILLE, GRILLE[1:]):  # moldura
        a, b = inner(p, .045), inner(q, .045)
        m.loft('steel', [on(*p, 0), on(*q, 0), on(*b, 0), on(*a, 0)], [on(*p, .055), on(*q, .055), on(*b, .04), on(*a, .04)])
    # lâminas em V, que sobem do meio para fora
    half = lambda y: curve([(.66, .40), (1.20, .50), (1.455, .42)], y)  # noqa: E731
    for k in range(8):
        y = .665 + k * .088
        x = half(min(y + .10, 1.38))
        x = min(x, (1.425 - y) / .21)
        a, b = on(0, y, .035), on(x, y + .21 * x, .035)
        m.bar('steel', a, b, (0, .030, -.012), (0, -.02, -.035))
    m.loft('accent', [on(0, .66, .02), on(.035, .66, .02), on(.05, 1.44, .02), on(0, 1.44, .02)],
           [on(0, .66, .065), on(.022, .66, .065), on(.035, 1.44, .065), on(0, 1.44, .065)])


# ---------------------------------------------------------------- para-choque e faróis

def bumper(m):
    plan = [(0, 3.17), (.52, 3.14), (.96, 2.99), (1.17, 2.74)]
    for i, ((xa, za), (xb, zb)) in enumerate(zip(plan, plan[1:])):
        caps = i == 2
        up = lambda x, z: [(x, .43, z - .02), (x, .52, z), (x, .60, z - .05), (x, .62, z - .20), (x, .43, z - .20)]  # noqa: E731
        low = lambda x, z: [(x, .20, z - .03), (x, .29, z - .01), (x, .29, z - .18), (x, .20, z - .18)]  # noqa: E731
        split = lambda x, z: [(x + (.05 if x else 0), .165, z + .05), (x + (.05 if x else 0), .195, z + .05), (x, .195, z - .25), (x, .165, z - .25)]  # noqa: E731
        m.loft('paint', up(xa, za), up(xb, zb), caps=caps)
        m.loft('carbon', low(xa, za), low(xb, zb), caps=caps)
        m.loft('carbon', split(xa, za), split(xb, zb), caps=caps)
        m.bar('accent', (xa + (.05 if xa else 0), .17, za + .05), (xb + .05, .17, zb + .05), (0, .02, 0), (0, 0, .008))
        m.poly('black', (xa, .28, za - .15), (xb, .28, zb - .15), (xb, .45, zb - .15), (xa, .45, za - .15))
        m.poly('black', (xa, .17, 2.4), (xb, .17, 2.4), (xb, .17, zb - .2), (xa, .17, za - .2))
    for x in (.18, .50, .86):  # reforços verticais
        z = curve(plan, x)
        m.loft('steel', [(x - .025, .27, z - .02), (x + .025, .27, z - .03), (x + .025, .27, z - .12), (x - .025, .27, z - .12)],
               [(x - .025, .46, z - .025), (x + .025, .46, z - .035), (x + .025, .46, z - .12), (x - .025, .46, z - .12)])
    # barra tubular de proteção, com os suportes
    tube(m, 'steel', [(0, .50, 3.27), (.50, .50, 3.245), (.74, .47, 3.15), (.84, .40, 3.03), (.86, .30, 2.97)], .032)
    for x, z in ((.16, 3.26), (.52, 3.235)):
        tube(m, 'steel', [(x, .50, z), (x, .50, z - .14)], .026, 6)
    # gancho de reboque
    m.loft('accent', [(.33, .335, 3.02), (.37, .335, 3.02), (.37, .405, 3.02), (.33, .405, 3.02)],
           [(.33, .345, 3.22), (.37, .345, 3.22), (.37, .395, 3.22), (.33, .395, 3.22)])
    # aletas das pontas
    fin = [(1.19, .20, 2.98), (1.20, .20, 2.60), (1.20, .52, 2.62), (1.19, .44, 2.80)]
    m.loft('carbon', fin, [add(p, (.022, 0, 0)) for p in fin])


def lights(m):
    """Assinatura da frente: em cada para-lama, três lâminas inclinadas em escada e dois projetores; luzes também no para-choque e no teto."""
    face = [FRONT[k] for k in (1, 2, 3)]

    def on(u, v, h=0.0):  # u: 0 por dentro, 1 por fora; v: 0 embaixo, 1 em cima
        i, t = (0, v * 2) if v < .5 else (1, v * 2 - 1)
        (za, ya, xa), (zb, yb, xb) = face[i], face[i + 1]
        n = unit((0, za - zb, yb - ya))
        x1 = xa + (xb - xa) * t
        return add((.72 + (x1 - .76) * u, ya + (yb - ya) * t, za + (zb - za) * t), mul(n, h + .022))

    for v0, v1 in ((.03, .5), (.5, .93)):  # fundo preto
        m.loft('black', [on(0, v0, -.01), on(1, v0, -.01), on(1, v1, -.01), on(0, v1, -.01)],
               [on(.01, v0, .012), on(.99, v0, .012), on(.99, v1, .012), on(.01, v1, .012)])
    for k in range(3):
        v = .13 + k * .27
        m.bar('lamp', on(.56 - k * .06, v, .012), on(.94, v + .16, .012), sub(on(.5, v + .07), on(.5, v)), mul(sub(on(.5, .2, 1), on(.5, .2, 0)), .022))
    for v, r in ((.25, .058), (.68, .050)):
        o, f = on(.25, v, .008), on(.25, v, .05)
        tube(m, 'steel', [o, f], [r + .016, r + .010], 10)
        tube(m, 'lamp', [o, on(.25, v, .062)], [r, r * .8], 10)
    m.bar('lamp', (.56, .345, 3.0), (.80, .345, 2.945), (0, .035, 0), (0, 0, -.05))  # faixa de LED no para-choque
    for x in (0, .24, .48):  # luzes do teto
        z = -.17 - x * x * .22
        y = 2.66 - x * x * .08
        ring = lambda e, h, dz: [(max(x - e, 0), y + h, z - dz), (x + e, y + h, z - dz), (x + e, y + h, z - .13), (max(x - e, 0), y + h, z - .13)]  # noqa: E731,B023
        m.loft('amber', ring(.055, 0, 0), ring(.045, .065, .04))
    m.box('amber', (1.225, .80, 1.13), (1.25, .84, 1.24))  # seta lateral


# ---------------------------------------------------------------- para-lamas

# contorno de cima dos para-lamas, da frente para trás: (z, y, meia largura), um ponto a cada 15 graus da roda
FRONT = [(2.80, .50, 1.10), (2.82, .68, 1.10), (2.80, .88, 1.115), (2.69, 1.07, 1.14), (2.49, 1.18, 1.17), (2.22, 1.235, 1.19), (1.95, 1.25, 1.20),
         (1.68, 1.23, 1.20), (1.46, 1.17, 1.20), (1.28, 1.05, 1.19), (1.16, .88, 1.18), (1.08, .68, 1.17), (1.03, .50, 1.16)]
REAR = [(-1.27, .50, 1.10), (-1.25, .72, 1.11), (-1.25, .95, 1.13), (-1.30, 1.17, 1.16), (-1.50, 1.24, 1.18), (-1.74, 1.265, 1.19), (-1.98, 1.27, 1.20),
        (-2.24, 1.265, 1.20), (-2.50, 1.25, 1.19), (-2.78, 1.22, 1.17), (-2.95, 1.10, 1.15), (-2.93, .82, 1.14), (-2.86, .50, 1.13)]


def arch(m, axle, outline, x0, join):
    """Para-lama inteiro em volta de uma roda: lateral em dois planos, teto, caixa de roda e as pontas de baixo.

    `x0`: a parede de dentro da caixa de roda; `join`: até onde vai o teto, para dentro do capô ou da capa de trás.
    """
    n = len(outline)
    top = [(x, y, z) for z, y, x in outline]
    hole = [(outline[k][2] + .055, WHEEL_R + ARCH * math.sin(math.pi * k / (n - 1)), axle + ARCH * math.cos(math.pi * k / (n - 1))) for k in range(n)]
    bead = [add(mix(h, t, .30), (h[0] + .005 - mix(h, t, .30)[0], 0, 0)) for h, t in zip(hole, top)]
    crown = [(t[0] - .07, t[1] + (.03 if 2 < k < n - 3 else 0), t[2] + (.02 if k < 3 else -.02 if k > n - 4 else 0)) for k, t in enumerate(top)]
    flat = lambda ring, x: [(x, p[1], p[2]) for p in ring]  # noqa: E731
    c = (.3, WHEEL_R, axle)
    for a, b, mat in ((bead, top, 'paint'), (top, crown, 'paint'), (crown, flat(crown, join), 'paint'), (hole, bead, 'carbon')):
        for k in range(n - 1):
            facing(m, mat, c, a[k], a[k + 1], b[k + 1], b[k])
    deep = flat(hole, x0)
    for k in range(n - 1):
        m.poly('black', hole[k], deep[k], deep[k + 1], hole[k + 1])
    m.poly('black', *deep[::-1])
    for k in (0, n - 1):  # pontas de baixo e o lado de dentro
        facing(m, 'black', (.8, 2, top[k][2]), hole[k], bead[k], top[k], crown[k], (x0, *crown[k][1:]), deep[k])


def front_fenders(m):
    arch(m, FRONT_AXLE, FRONT, .70, .56)
    # guelras de saída de ar atrás da roda, na lateral
    for k in range(3):
        z = 1.20 - k * .045
        m.bar('carbon', (1.235 - k * .012, .60 + k * .02, z), (1.23 - k * .014, .76 + k * .02, z + .01), (.014, 0, 0), (0, 0, -.022))


# ---------------------------------------------------------------- cabine

CAB_Z = (.34, .06, -.30, -.86, -1.26)
CAB_X = (.83, 1.00, 1.075, 1.08, 1.03)
CAB_ROWS = ((.44, -.05), (.84, 0), (1.30, .025), (1.71, -.005), (1.815, -.07))  # (altura, quanto alarga)


def cab_x(y, z):
    w = curve(list(zip(CAB_Z, CAB_X)), z)
    for (ya, a), (yb, b) in zip(CAB_ROWS, CAB_ROWS[1:]):
        if y <= yb:
            return w + a + (b - a) * (y - ya) / (yb - ya)
    return w + CAB_ROWS[-1][1]


def cabin(m):
    zs = (.34, .20, .06, -.12, -.30, -.58, -.86, -1.06, -1.26)
    P = [[(cab_x(y, z), y, z) for z in zs] for y, _ in CAB_ROWS]
    for r in range(4):
        for i in range(len(zs) - 1):
            m.poly('detail' if r == 0 else 'paint', P[r][i], P[r][i + 1], P[r + 1][i + 1], P[r + 1][i])
    m.poly('carbon', *[(0, .44, .34), *[P[r][0] for r in range(5)], (0, 1.815, .34)])  # parede corta-fogo
    m.poly('carbon', *[(0, 1.815, -1.26), *[P[r][-1] for r in range(4, -1, -1)], (0, .44, -1.26)])
    # friso na cor de destaque, na linha da cintura
    for i in range(len(zs) - 1):
        a, b = (cab_x(.84, zs[i]) + .003, .84, zs[i]), (cab_x(.84, zs[i + 1]) + .003, .84, zs[i + 1])
        m.bar('accent', a, b, (.006, 0, 0), (0, .03, 0))

    # vidros: para-brisa grande e curvo, em cinco panos, e janela da porta
    base = [(0, 1.905, .55), (.34, 1.895, .51), (.64, 1.86, .38), (.85, 1.81, .12)]
    top = [(0, 2.66, .02), (.32, 2.655, -.01), (.58, 2.63, -.10), (.76, 2.59, -.27)]
    rear = [(.945, 1.81, -.93), (.80, 2.58, -.95)]
    end = [(.90, 1.81, -1.26), (.755, 2.56, -1.22)]
    c = (0, 2.0, -.5)
    inset = lambda q, ua, ub, va, vb: [mix(mix(q[0], q[1], u), mix(q[3], q[2], u), v) for u, v in ((ua, va), (ub, va), (ub, vb), (ua, vb))]  # noqa: E731

    def pane(q, ua, ub, va, vb, frame):
        """Um pano de vidro com a moldura em volta, no mesmo plano."""
        g = inset(q, ua, ub, va, vb)
        for k in range(4):
            if (ua, ub, va, vb)[(2, 1, 3, 0)[k]] not in (0, 1):
                facing(m, frame, c, q[k], q[(k + 1) % 4], g[(k + 1) % 4], g[k])
        facing(m, 'glass', c, *g)

    # sem emendas: o vidro encosta no do pano vizinho
    for j in range(3):
        facing(m, 'black', c, *[add(q, (0, -.02, -.025)) for q in (base[j], base[j + 1], top[j + 1], top[j])])  # fundo, para as emendas
        pane([base[j], base[j + 1], top[j + 1], top[j]], 0, 1 if j < 2 else .90, .07, .93, 'carbon')
    pane([base[3], rear[0], rear[1], top[3]], .10, .93, .08, .92, 'paint')
    facing(m, 'paint', c, rear[0], end[0], end[1], rear[1])
    skirt = base + [rear[0], end[0]]
    for a, b in zip(skirt, skirt[1:]):
        facing(m, 'carbon', c, a, b, add(b, (.0, -.12, 0)), add(a, (0, -.12, 0)))
    deck = [P[4][i] for i in range(len(zs))]  # beirada entre a lateral e os vidros
    for a, b in zip(deck, deck[1:]):
        m.poly('paint', a, b, (.60, 1.83, b[2]), (.60, 1.83, a[2]))
    m.poly('glass', (0, 2.09, -1.262), (0, 2.43, -1.245), (.42, 2.43, -1.245), (.48, 2.09, -1.262))

    # teto, com a pala do para-brisa e a faixa do meio
    back = [(0, 2.69, -1.22), (.32, 2.68, -1.22), (.58, 2.64, -1.22), end[1]]
    for a, b in zip(back, back[1:]):  # parede de trás
        facing(m, 'carbon', c, (a[0] * 1.19, 1.77, -1.26), (b[0] * 1.19, 1.77, -1.26), b, a)
    for j in range(3):
        facing(m, 'detail' if j == 0 else 'paint', (0, 2, -.6), top[j], top[j + 1], back[j + 1], back[j])
        lip = lambda p: [add(p, (0, .012, -.06)), add(p, (0, -.035, .015)), add(p, (0, -.03, .11)), add(p, (0, .005, .11))]  # noqa: E731
        m.loft('carbon', lip(top[j]), lip(top[j + 1]), caps=j == 2)
    facing(m, 'paint', (0, 2, -.6), top[3], rear[1], end[1])

    # recortes da porta, maçaneta e estribo
    for z in (.02, -.93):
        ys = [.46, .84, 1.30, 1.71, 1.81]
        p = lambda y, dz: (cab_x(y, z + dz) + .004, y, z + dz)  # noqa: E731,B023
        for a, b in zip(ys, ys[1:]):
            m.poly('black', p(a, .008), p(a, -.008), p(b, -.008), p(b, .008))
    x = cab_x(1.60, -.80)
    m.box('carbon', (x - .02, 1.58, -.88), (x + .02, 1.615, -.72))

    # retrovisores: braço duplo e espelho alto
    for y in (1.87, 2.15):
        tube(m, 'carbon', [(.86, y, .02), (1.17, y + .04, .10)], .015, 5)
    ring = lambda x, s: [(x, 2.04 + a * s, .10 + d) for a, d in ((-.21, .0), (-.17, .06), (.17, .06), (.21, .0), (.21, -.05), (-.21, -.05))]  # noqa: E731
    m.loft('accent', ring(1.13, 1), ring(1.28, .88))
    m.poly('glass', (1.265, 1.87, .046), (1.145, 1.85, .046), (1.145, 2.23, .046), (1.265, 2.21, .046))


def roof_fairing(m):
    """Defletor do teto: cunha com boca na frente e a borda de trás levantada."""
    a = [(0, 2.67, -.42), (.40, 2.655, -.46), (.38, 2.705, -.48), (0, 2.725, -.44)]
    b = [(0, 2.66, -.86), (.60, 2.62, -.86), (.55, 2.79, -.88), (0, 2.83, -.86)]
    d = [(0, 2.66, -1.27), (.68, 2.59, -1.27), (.62, 2.85, -1.36), (0, 2.9, -1.36)]
    m.loft('paint', a, b, caps=False)
    m.loft('paint', b, d, caps=False)
    facing(m, 'black', b[0], *a)
    facing(m, 'carbon', b[0], *d)
    m.bar('accent', add(d[3], (0, 0, 0)), d[2], (0, .02, 0), (0, 0, -.05))
    # buzinas
    for z, x in ((-.55, .52),):
        tube(m, 'steel', [(x, 2.715, z - .22), (x, 2.72, z), (x, 2.725, z + .10)], [.014, .018, .042], 8)


# ---------------------------------------------------------------- escapamentos, saias e carenagens de trás

def exhaust(m):
    """Escapamento lateral: quatro coletores saem do capô, juntam-se num cano duplo sob a porta e terminam em duas pontas para fora."""
    w = lambda z: .74 + (1.0 - z) * .05  # noqa: E731
    m.loft('black', [(w(1.02), .92, 1.02), (w(1.02), 1.36, 1.02), (w(.40), 1.40, .40), (w(.40), .92, .40)],
           [(w(1.02) + .035, .94, 1.0), (w(1.02) + .03, 1.34, 1.0), (w(.40) + .03, 1.38, .42), (w(.40) + .035, .94, .42)])
    for k in range(4):
        z, up = .93 - k * .145, k % 2
        y = .57 + .15 * up
        tube(m, 'heat', [(w(z), 1.22, z), (w(z) + .12, 1.20, z - .01), (1.03, 1.08, z - .05), (1.13, .88, z - .10), (1.15, y + .06, z - .18), (1.15, y, z - .30)], .043, 7)
    for y, z1 in ((.57, -.98), (.72, -.80)):
        tube(m, 'steel', [(1.15, y, .62), (1.155, y, .1), (1.17, y, z1 + .14)], [.058, .062, .062], 8)
        outlet(m, (1.17, y, z1 + .15), (1.285, y - .01, z1 - .08), .074)
    # protetor de calor com furos, e as braçadeiras
    for y in (.57, .72):
        m.loft('carbon', [(1.205, y - .045, .02), (1.225, y - .02, .02), (1.225, y + .02, .02), (1.205, y + .045, .02)],
               [(1.215, y - .045, -.58), (1.24, y - .02, -.58), (1.24, y + .02, -.58), (1.215, y + .045, -.58)])
        for k in range(5):
            z = -.05 - k * .115
            m.box('steel', (1.225, y - .010, z - .035), (1.243, y + .010, z + .035))
    for z in (.30, -.62):
        m.box('carbon', (1.00, .48, z - .02), (1.235, .81, z + .02))


def skirts(m):
    """Saias laterais: painel inclinado, prancha para fora e aleta antes da roda de trás."""
    prof = [(1.04, 1.13), (.55, 1.15), (0, 1.17), (-.60, 1.19), (-1.24, 1.21)]
    for i, ((za, oa), (zb, ob)) in enumerate(zip(prof, prof[1:])):
        caps = i in (0, 3)
        panel = lambda z, o: [(.85, .20, z), (o, .20, z), (o - .02, .40, z), (o - .09, .47, z), (.85, .47, z)]  # noqa: E731
        plank = lambda z, o: [(.85, .165, z), (o + .06, .165, z), (o + .06, .195, z), (.85, .205, z)]  # noqa: E731
        m.loft('paint', panel(za, oa), panel(zb, ob), caps=caps)
        m.loft('carbon', plank(za, oa), plank(zb, ob), caps=caps)
        m.bar('accent', (oa + .06, .17, za), (ob + .06, .17, zb), (.007, 0, 0), (0, .022, 0))
        m.bar('detail', (oa - .012, .30, za), (ob - .012, .30, zb), (.010, 0, 0), (-.004, .045, 0))
    fin = [(1.25, .19, -.92), (1.25, .19, -1.24), (1.25, .46, -1.24), (1.25, .40, -1.12)]
    m.loft('carbon', fin, [add(p, (.02, 0, 0)) for p in fin])


SAIL = [(-1.20, 2.53, .775), (-1.48, 2.24, .80), (-1.80, 1.90, .85), (-2.14, 1.60, .91), (-2.50, 1.36, .97), (-2.80, 1.245, 1.01)]


def rear_fairings(m):
    """Carenagens de trás: painéis que descem do teto até os para-lamas, capa do quadro, aerofólio baixo, lanternas e difusor."""
    arch(m, REAR_AXLE, REAR, .50, .50)
    foot = lambda z: 1.03  # noqa: E731
    for i, ((za, ya, xa), (zb, yb, xb)) in enumerate(zip(SAIL, SAIL[1:])):
        cut = lambda y, x, z, t: (foot(z) + (x - foot(z)) * t, 1.22 + (y - 1.22) * t, z)  # noqa: E731
        for t0, t1, mat in ((0, .62, 'paint'), (.62, .80, 'accent'), (.80, 1, 'detail')):
            a, b, c, d = cut(ya, xa, za, t0), cut(yb, xb, zb, t0), cut(yb, xb, zb, t1), cut(ya, xa, za, t1)
            m.poly(mat, a, b, c, d)
            m.poly('carbon', *[add(p, (-.05, 0, 0)) for p in (d, c, b, a)])
        a, b = (xa, ya, za), (xb, yb, zb)
        m.poly('detail', a, b, add(b, (-.05, 0, 0)), add(a, (-.05, 0, 0)))
    # capa entre os para-lamas, com persianas
    m.loft('carbon', [(0, .90, -1.27), (.95, .90, -1.27), (.95, 1.20, -1.27), (0, 1.24, -1.27)],
           [(0, .90, -2.90), (.95, .90, -2.90), (.95, 1.16, -2.90), (0, 1.18, -2.90)])
    for k in range(4):
        z = -1.42 - k * .13
        m.bar('black', (.12, 1.245 - k * .005, z), (.62, 1.225 - k * .005, z), (0, .035, -.05), (0, 0, -.035))
    disc = lambda r, y: [(r * math.sin(math.pi * k / 8), y, -2.32 + r * math.cos(math.pi * k / 8)) for k in range(9)]  # noqa: E731
    m.loft('steel', disc(.36, 1.18), disc(.33, 1.255))  # quinta roda
    m.box('black', (0, 1.25, -2.70), (.06, 1.262, -2.32))
    # aerofólio
    foil = lambda x, z, y, k, tilt: [(x, y + k * (v * math.cos(tilt) + u * math.sin(tilt)), z - k * (u * math.cos(tilt) - v * math.sin(tilt)))  # noqa: E731
                                     for u, v in ((0, 0), (.1, .06), (.45, .07), (1, .02), (1, 0), (.55, -.05), (.15, -.045))]
    m.loft('carbon', foil(0, -2.62, 1.50, .34, .2), foil(1.10, -2.62, 1.50, .34, .2), caps=False)
    m.loft('accent', foil(0, -2.93, 1.60, .14, .55), foil(1.10, -2.93, 1.60, .14, .55), caps=False)
    plate = [(1.10, 1.24, -2.52), (1.10, 1.22, -2.86), (1.10, 1.74, -3.10), (1.10, 1.66, -2.66)]
    m.loft('paint', plate, [add(p, (.03, 0, 0)) for p in plate])
    leg = [(.34, 1.18, -2.66), (.34, 1.17, -2.84), (.34, 1.54, -2.88), (.34, 1.49, -2.70)]
    m.loft('carbon', leg, [add(p, (.03, 0, 0)) for p in leg])
    # painel de trás, lanternas em três lâminas, como os faróis, e filete no meio
    m.loft('paint', [(0, .62, -2.88), (1.08, .62, -2.88), (1.08, 1.16, -2.88), (0, 1.17, -2.88)],
           [(0, .66, -2.96), (1.06, .66, -2.955), (1.06, 1.12, -2.985), (0, 1.13, -2.99)])
    m.loft('black', [(.0, .82, -2.94), (1.04, .82, -2.94), (1.04, 1.09, -2.94), (0, 1.09, -2.94)],
           [(0, .83, -3.0), (1.03, .83, -2.99), (1.03, 1.08, -3.0), (0, 1.08, -3.005)])
    for k in range(3):
        y = .85 + k * .075
        m.bar('tail', (.62 + k * .05, y, -2.99), (1.0, y + .035, -2.99), (0, .038, 0), (0, 0, -.03))
    m.bar('tail', (0, .955, -2.99), (.56, .955, -2.99), (0, .018, 0), (0, 0, -.025))
    # difusor
    for xa, xb in ((0, .5), (.5, 1.0)):
        sec = lambda x: [(x, .20, -2.62), (x, .23, -2.62), (x, .56, -3.02), (x, .52, -3.04)]  # noqa: E731
        m.loft('black', sec(xa), sec(xb), caps=xb == 1.0)
        m.bar('accent', (xa, .53, -3.035), (xb, .53, -3.035), (0, .028, 0), (0, 0, -.012))
    for x in (.16, .44, .72, .98):
        fin = [(x, .19, -2.60), (x, .19, -2.94), (x, .30, -3.06), (x, .54, -3.06), (x, .26, -2.62)]
        m.loft('carbon', fin, [add(p, (.02, 0, 0)) for p in fin])
    m.loft('carbon', [(0, .55, -2.80), (1.08, .55, -2.80), (1.08, .66, -2.80), (0, .66, -2.80)],
           [(0, .55, -3.0), (1.06, .55, -2.98), (1.06, .66, -2.96), (0, .66, -2.97)])


def chassis(m):
    """Longarinas, eixos, diferencial, braços e o tanque: o que se vê por baixo e entre as rodas."""
    m.box('black', (0, .20, -2.60), (.42, .62, 2.60))
    m.box('black', (.42, .20, -1.30), (.95, .50, 1.05))
    for axle, r in ((FRONT_AXLE, .06), (REAR_AXLE, .085)):
        tube(m, 'steel', [(0, WHEEL_R, axle), (.86, WHEEL_R, axle)], r)
        for dz in (.22, -.22):
            tube(m, 'steel', [(.40, .40, axle + dz * 1.6), (.84, .46, axle + dz * .3)], .028, 6)
        tube(m, 'accent', [(.50, .98, axle - .10), (.62, .52, axle - .06)], .055, 8)  # amortecedor
    tube(m, 'steel', [(0, WHEEL_R, REAR_AXLE + .24), (0, WHEEL_R, REAR_AXLE - .24)], .2, 8)


# ---------------------------------------------------------------- números das portas

def door_number(m, side):
    """Placa preta com o número claro, colada na porta; `side` 1 ou -1."""
    zc, y0, y1, w = -.45, .99, 1.50, .35

    def patch(mat, u0, u1, v0, v1, lift):
        cuts = sorted({v0, v1} | {k - y0 for k in (1.30,) if v0 < k - y0 < v1})
        us = [u0 + (u1 - u0) * i / 6 for i in range(7)] if u1 - u0 > .3 else [u0, u1]
        point = lambda u, v: (side * (cab_x(y0 + v, zc - side * u) + lift), y0 + v, zc - side * u)  # noqa: E731
        for ua, ub in zip(us, us[1:]):
            for va, vb in zip(cuts, cuts[1:]):
                m.poly(mat, point(ua, va), point(ub, va), point(ub, vb), point(ua, vb))

    patch('black', -w, w, 0, y1 - y0, .006)
    h, dw, k = .38, .22, .06
    base = (y1 - y0 - h) / 2
    digits(NUMBER, dw, h, k, lambda u0, u1, v0, v1: patch('white', u0, u1, base + v0, base + v1, .014))


# ---------------------------------------------------------------- rodas

def wheel(width, dish):
    """Roda do lado x > 0, com o centro na origem: pneu largo, aro fundo de aço com dez furos, cubo e porcas. `dish`: fundura do aro."""
    m = Mesh()
    h, R, seg = width / 2, WHEEL_R, 24
    m.lathe('tire', [(-h, .31), (-h, R - .05), (-h + .04, R), (h - .04, R), (h, R - .05), (h - .006, .335)], seg)
    m.lathe('detail', [(h + .001, .415), (h + .001, .395)], seg)  # risca do pneu
    m.lathe('rim', [(h - .006, .335), (h + .010, .322), (h - .015, .298)], seg)
    m.lathe('rim', [(h - .015, .298), (h - dish, .275)], seg)
    x = h - dish
    m.lathe('rim', [(x, .275), (x + .02, .25)], 20)
    m.lathe('black', [(x + .003, .252), (x + .003, .15)], 20)
    for k in range(10):  # raios curtos entre os furos
        a = 2 * math.pi * k / 10
        d, s = (0, math.cos(a), math.sin(a)), (0, -math.sin(a), math.cos(a))
        at = lambda r, u, e: add(add(mul(d, r), mul(s, u)), (x + e, 0, 0))  # noqa: E731,B023
        m.loft('rim', [at(.14, -.026, 0), at(.14, .026, 0), at(.14, .020, .035), at(.14, -.020, .035)],
               [at(.255, -.040, 0), at(.255, .040, 0), at(.255, .032, .022), at(.255, -.032, .022)], caps=False)
    m.lathe('rim', [(x + .02, .165), (x + .04, .15), (x + .045, .09)], 20)
    m.lathe('accent', [(x + .045, .09), (x + .11, .075), (x + .12, .04), (x + .12, 0)], 10)
    for k in range(8):
        a = 2 * math.pi * (k + .5) / 8
        o = (x + .04, .12 * math.cos(a), .12 * math.sin(a))
        tube(m, 'steel', [o, add(o, (.022, 0, 0))], .013, 6)
    return m


def both(*parts):
    """As duas metades de um conjunto."""
    m = Mesh()
    for part in parts:
        part(m)
    return m.tris + m.mirrored()


if __name__ == '__main__':
    cab = both(cabin)
    for s in (1, -1):
        door = Mesh()
        door_number(door, s)
        cab += door.tris
    nodes = [('body', (0, 0, 0), cab)] + [(name, (0, 0, 0), both(part), 'body') for name, part in (
        ('hood', hood), ('grille', grille), ('bumper', bumper), ('lights', lights), ('front-fenders', front_fenders),
        ('roof-fairing', roof_fairing), ('exhaust', exhaust), ('side-skirts', skirts), ('rear-fairings', rear_fairings), ('chassis', chassis))]
    for end, axle, width, dish, out in (('front', FRONT_AXLE, .38, .05, 1.20), ('back', REAR_AXLE, .56, .17, 1.215)):
        w = wheel(width, dish)
        x = out - width / 2
        nodes.append((f'wheel-{end}-left', (x, WHEEL_R, axle), w.tris))
        nodes.append((f'wheel-{end}-right', (-x, WHEEL_R, axle), w.mirrored()))
    write(PATH, nodes, MATERIALS, SCALE, 'tools/make_truck.py')

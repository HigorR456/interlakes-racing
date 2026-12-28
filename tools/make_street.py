"""Gera os cinco carros de rua dos pesados, low-poly e de desenho próprio, em assets/models/vehicles/:

    city-hatch.glb     hatch compacto de cinco portas
    family-sedan.glb   sedã médio de quatro portas
    double-cab.glb     picape de cabine dupla
    trail-jeep.glb     jipe quadrado, de trilha
    urban-suv.glb      SUV urbano

Os modelos ficam em METROS, no tamanho de verdade (o jogo aplica a escala: `scale`, em src/Cars.ts). Frente em +Z, origem no
chão, no meio do carro. Só a metade x > 0 é desenhada: a outra é o espelho.

Nós de cada arquivo:
    body                                 carroceria; o jogo inclina e balança só ela
    wheel-{front,back}-{left,right}      rodas, com o pivô no centro do cubo
    suspension-{front,back}-{left,right} braços, manga e freio: ficam com a roda, não com a carroceria
    spring-{front,back}-{left,right}     mola e amortecedor, com o pivô na base: o jogo estica e encolhe em Y

A forma de cada carro está em SPECS: curvas ao longo do comprimento (largura, ombro, capô, teto) e o perfil da frente e da
traseira. `Car` monta com elas a lataria, os vidros e as rodas; as funções `hatch`, `sedan`, `pickup`, `jeep` e `suv` põem
o que é só de cada um. As peças coladas (faróis, grade, frisos) usam superfícies: `front(l, y)` e `back(l, y)`, em que l é a
distância do meio do carro medida pela própria lataria, dando a volta na quina, e `side(z, y)`.

Uso: python3 tools/make_street.py [modelo...] (só a biblioteca padrão)
"""
import math
import sys

from carmesh import Mesh, add, cross, curve, dot, facing, mix, mul, normal, sub, tube, unit, write

# cor sRGB, aspereza, brilho próprio e, nas peças de metal, quanto têm de metálico
MATERIALS = {
    'paint': ('#c0c4ca', 0.28, 0, 0.12),
    'gloss': ('#0d0f12', 0.18, 0),       # preto brilhante: teto, colunas, fundo dos faróis
    'plastic': ('#24272b', 0.75, 0),     # molduras e para-choques sem pintura
    'black': ('#08090a', 0.9, 0),
    'glass': ('#16232d', 0.06, 0, 0.1),
    'chrome': ('#c9ced5', 0.2, 0, 0.5),
    'steel': ('#7e848c', 0.4, 0, 0.4),
    'tire': ('#18191b', 0.95, 0),
    'rim': ('#c4c9d0', 0.25, 0, 0.45),
    'rim-dark': ('#3a3e44', 0.35, 0, 0.4),
    'caliper': ('#5c6168', 0.4, 0, 0.3),
    'spring': ('#c8961e', 0.45, 0),
    'headlight': ('#f4faff', 0.15, 0.9),
    'taillight': ('#e0141c', 0.25, 0.65),
    'reverse': ('#e8ebee', 0.25, 0.2),
    'amber': ('#ff9a1a', 0.3, 0.6),
    'plate': ('#e6e8ea', 0.6, 0),
}

SILL, SHOULDER, CREST, H1, H2, H3, MID = 0, 5, 6, 7, 8, 9, 10
TOP_X = (1, None, .74, .50, .25, 0)  # onde passam as linhas de cima, em frações da largura no ombro (CREST fica a 4 cm dele)

SPECS = {
    'city-hatch': dict(
        color='#e0a010', wheel=(.318, .215), axles=(1.265, -1.285), arch=.375, track=.852,
        nose=2.02, tail=-2.03,
        width=[(2.02, .67), (1.86, .775), (1.64, .835), (1.265, .868), (.6, .852), (-.5, .86), (-1.285, .888), (-1.7, .862), (-2.03, .76)],
        sill=[(2.02, .19), (1.5, .19), (.8, .20), (-.8, .20), (-1.7, .23), (-2.03, .27)],
        shoulder=[(2.02, .70), (1.62, .80), (1.265, .855), (.7, .905), (0, .935), (-1, .985), (-2.03, .985)],
        center=[(2.02, .745), (1.7, .865), (1.265, .965), (1.0, 1.0), (0, .99), (-2.03, 1.02)],
        ridge=.012, section=[(0, -.055), (.17, -.012), (.42, -.024), (.68, 0), (.90, -.016), (1, -.05)],
        nose_plan=(.23, 2.5), nose_side=[(.18, .07), (.30, 0), (.50, .005), (.64, .04), (.70, .075), (.76, .13)],
        tail_plan=(.15, 3), tail_side=[(.25, .10), (.40, 0), (.60, .01), (.85, .055), (1.02, .11)],
        screen=(1.20, .83, .34, .16), rear=(-1.90, -1.70, -1.60, -1.50),
        roof=[(.34, 1.44), (-.35, 1.50), (-1.1, 1.465), (-1.6, 1.40)], drop=.075, rail=[(.1, .585), (-.6, .60), (-1.55, .555)],
        doors=(.38, .44, .70, .75), quarter=.84, roof_mat='gloss'),
    'family-sedan': dict(
        color='#858e98', wheel=(.336, .225), axles=(1.43, -1.39), arch=.395, track=.895,
        nose=2.36, tail=-2.40,
        width=[(2.36, .70), (2.16, .82), (1.86, .885), (1.43, .91), (.8, .895), (-.5, .905), (-1.39, .925), (-1.95, .89), (-2.40, .77)],
        sill=[(2.36, .18), (1.7, .18), (.9, .19), (-.9, .19), (-1.9, .22), (-2.40, .27)],
        shoulder=[(2.36, .655), (1.9, .775), (1.43, .835), (.8, .885), (0, .915), (-1.0, .96), (-1.8, .975), (-2.40, .93)],
        center=[(2.36, .70), (1.95, .835), (1.43, .915), (1.08, .955), (0, .97), (-1.5, 1.0), (-1.9, 1.035), (-2.40, 1.03)],
        ridge=.014, section=[(0, -.06), (.17, -.014), (.42, -.028), (.70, 0), (.90, -.014), (1, -.05)],
        nose_plan=(.25, 2.4), nose_side=[(.17, .07), (.28, 0), (.46, 0), (.60, .035), (.66, .07), (.72, .13)],
        tail_plan=(.17, 2.8), tail_side=[(.25, .13), (.42, .02), (.62, .02), (.86, 0), (.95, .015), (1.04, .05)],
        screen=(1.12, .72, .22, .05), rear=(-1.76, -1.52, -1.02, -.92),
        roof=[(.22, 1.375), (-.25, 1.43), (-.7, 1.405), (-1.02, 1.35)], drop=.07, rail=[(.1, .60), (-.4, .61), (-1.0, .555)],
        doors=(.385, .435, .74, .775), quarter=.835, roof_mat='paint'),
    'double-cab': dict(
        color='#9c1c22', wheel=(.392, .265), axles=(1.63, -1.53), arch=.475, track=.925,
        nose=2.62, tail=-2.68,
        width=[(2.62, .80), (2.44, .90), (2.12, .945), (1.63, .955), (.9, .925), (-.8, .925), (-1.53, .955), (-2.1, .94), (-2.68, .90)],
        sill=[(2.62, .42), (2.1, .40), (1.1, .39), (-.9, .39), (-2.0, .42), (-2.68, .50)],
        shoulder=[(2.62, 1.00), (2.15, 1.075), (1.63, 1.10), (.8, 1.13), (-.8, 1.155), (-2.68, 1.175)],
        center=[(2.62, 1.05), (2.25, 1.165), (1.63, 1.215), (1.2, 1.235), (0, 1.22), (-2.68, 1.21)],
        ridge=.030, section=[(0, -.045), (.17, -.008), (.42, -.028), (.68, 0), (.92, -.010), (1, -.04)],
        nose_plan=(.16, 3), nose_side=[(.40, .07), (.52, 0), (.70, 0), (.92, .02), (1.00, .05), (1.08, .12)],
        tail_plan=(.06, 4), tail_side=[(.48, .05), (.60, .02), (.9, 0), (1.21, .02)],
        screen=(1.24, .94, .52, .38), rear=(-.80, -.76, -.66, -.60),
        roof=[(.52, 1.765), (.05, 1.82), (-.66, 1.79)], drop=.06, rail=[(.4, .655), (0, .665), (-.6, .645)],
        doors=(.47, .52, .93, .96), quarter=1, roof_mat='paint', bed=(-.90, -2.58)),
    'trail-jeep': dict(
        color='#66803f', wheel=(.425, .285), axles=(1.23, -1.21), arch=.51, track=.93,
        nose=1.90, tail=-1.86,
        width=[(1.90, .745), (1.72, .775), (1.23, .785), (-1.21, .79), (-1.70, .785), (-1.86, .765)],
        sill=[(1.90, .60), (1.75, .56), (.7, .50), (-.7, .50), (-1.7, .56), (-1.86, .60)],
        shoulder=[(1.90, 1.135), (1.2, 1.15), (.6, 1.165), (-1.86, 1.18)],
        center=[(1.90, 1.165), (1.2, 1.20), (.75, 1.215), (-1.86, 1.20)],
        ridge=.012, section=[(0, -.018), (.17, 0), (.45, 0), (.72, 0), (.94, -.002), (1, -.022)],
        nose_plan=(.05, 5), nose_side=[(.55, .02), (.70, 0), (1.05, 0), (1.12, .015), (1.17, .05)],
        tail_plan=(.03, 6), tail_side=[(.55, .02), (.65, 0), (1.2, 0)],
        screen=(.71, .63, .47, .43), rear=(-1.82, -1.80, -1.775, -1.76),
        roof=[(.47, 1.845), (-.4, 1.875), (-1.78, 1.86)], drop=.05, rail=[(.45, .685), (-.6, .69), (-1.78, .68)],
        doors=(.385, .435, .69, .735), quarter=.95, roof_mat='plastic'),
    'urban-suv': dict(
        color='#1f5a78', wheel=(.368, .245), axles=(1.365, -1.355), arch=.435, track=.915,
        nose=2.27, tail=-2.33,
        width=[(2.27, .73), (2.10, .84), (1.82, .90), (1.365, .925), (.8, .905), (-.5, .912), (-1.355, .94), (-1.9, .912), (-2.33, .80)],
        sill=[(2.27, .29), (1.7, .28), (.9, .28), (-.9, .28), (-1.8, .31), (-2.33, .37)],
        shoulder=[(2.27, .87), (1.85, .965), (1.365, 1.005), (.8, 1.04), (0, 1.07), (-1.2, 1.12), (-2.33, 1.115)],
        center=[(2.27, .915), (1.95, 1.035), (1.365, 1.105), (1.1, 1.13), (0, 1.13), (-2.33, 1.15)],
        ridge=.018, section=[(0, -.055), (.17, -.010), (.42, -.026), (.68, 0), (.90, -.016), (1, -.05)],
        nose_plan=(.24, 2.5), nose_side=[(.28, .08), (.42, 0), (.66, 0), (.80, .03), (.87, .065), (.94, .13)],
        tail_plan=(.17, 2.8), tail_side=[(.35, .10), (.50, 0), (.75, .005), (1.0, .045), (1.15, .10)],
        screen=(1.14, .74, .26, .08), rear=(-2.16, -1.92, -1.66, -1.53),
        roof=[(.26, 1.605), (-.4, 1.665), (-1.1, 1.62), (-1.66, 1.535)], drop=.075, rail=[(.1, .635), (-.5, .645), (-1.6, .575)],
        doors=(.375, .425, .69, .735), quarter=.86, roof_mat='paint'),
}


class Car:
    def __init__(self, name):
        self.name, self.m = name, Mesh()
        for k, v in SPECS[name].items():
            setattr(self, k, v)
        self.R = self.wheel[0]
        self.stations()
        self.P = [[self.point(r, i) for i in range(len(self.st))] for r in range(MID + 1)]
        self.fascia()

    # ------------------------------------------------------------ forma da lataria

    def row(self, r, z):
        """Largura e altura da linha r na posição z, sem as caixas de roda."""
        w, lo, hi = curve(self.width, z), curve(self.sill, z), curve(self.shoulder, z)
        if r <= SHOULDER:
            t, dx = self.section[r]
            return w + dx, lo + (hi - lo) * t
        xs = w + self.section[SHOULDER][1]
        x = xs - .04 if r == CREST else xs * TOP_X[r - SHOULDER]
        c = curve(self.center, z)
        y = hi + (c - hi) * (1 - (x / xs)**2.4)
        fade = max(0, min(1, (self.nose - z) / .5)) * (1 if z > 0 else 0)
        return x, y + (self.ridge * fade if r == H1 else self.ridge * .35 * fade if r == H2 else 0)

    def nose_z(self, x, y):
        a, p = self.nose_plan
        return self.nose - a * (x / self.width[0][1])**p - curve(self.nose_side, y)

    def tail_z(self, x, y):
        a, p = self.tail_plan
        return self.tail + a * (x / self.width[-1][1])**p + curve(self.tail_side, y)

    def stations(self):
        f, b, a = *self.axles, self.arch
        self.F0, self.F1, self.R0, self.R1 = f + a, f - a, b + a, b - a
        even = lambda p, q, n: [(p + (q - p) * i / n, None) for i in range(1, n)]  # noqa: E731
        ring = lambda c: [(c + a * math.cos(math.pi * i / 10), self.R + a * math.sin(math.pi * i / 10)) for i in range(11)]  # noqa: E731
        st = [(self.nose, None)] + even(self.nose, self.F0, 3) + [(self.F0, None)] + ring(f) + [(self.F1, None)]
        if hasattr(self, 'bed'):
            st += even(self.F1, self.bed[0], 5) + [(self.bed[0], None), (self.R0, None)] + ring(b) + [(self.R1, None)]
            st += even(self.R1, self.bed[1], 2) + [(self.bed[1], None), (self.tail, None)]
        else:
            st += even(self.F1, self.R0, 6) + [(self.R0, None)] + ring(b) + [(self.R1, None)] + even(self.R1, self.tail, 3) + [(self.tail, None)]
        self.st = st

    def point(self, r, i):
        z, arch = self.st[i]
        x, y = self.row(r, z)
        if arch is not None and r < SHOULDER:
            top = self.row(SHOULDER, z)[1]
            y = max(y, arch + (top - arch) * (0, .14, .36, .60, .84)[r]) if r else arch
            x = self.near_x(y, z)  # a lataria continua lisa em volta da roda
        if z > self.F0:  # daqui até o bico as estações se curvam com o para-choque
            z = self.F0 + (self.nose_z(*self.row(r, self.nose)) - self.F0) * (z - self.F0) / (self.nose - self.F0)
        elif z < self.R1:
            z = self.R1 + (self.tail_z(*self.row(r, self.tail)) - self.R1) * (z - self.R1) / (self.tail - self.R1)
        return x, y, z

    def fascia(self):
        """Colunas da frente e da traseira, do meio (0) até a quina, e as da lateral que vêm depois dela."""
        self.cols = []
        for end, f in ((0, self.nose_z), (-1, self.tail_z)):
            ys = [self.P[r][end][1] for r in range(SHOULDER)]
            grid = []
            for r in range(MID, SHOULDER, -1):
                x = self.P[r][end][0]
                grid.append([(x, y, f(x, y)) for y in ys] + [self.P[r][end]])
            grid.append([self.P[r][end] for r in range(SHOULDER + 1)])
            n = len(self.st)
            near = range(1, 5) if end == 0 else range(n - 2, n - 6, -1)
            self.cols.append((grid, [[self.P[r][i] for r in range(SHOULDER + 1)] for i in near]))

    # ------------------------------------------------------------ superfícies

    @staticmethod
    def at_height(col, y):
        for a, b in zip(col, col[1:]):
            if y <= b[1]:
                return mix(a, b, max(-.3, (y - a[1]) / max(b[1] - a[1], 1e-6)))
        return col[-1]

    def around(self, end, l, y, h=0.0):
        """Ponto da frente (end 0) ou da traseira (1) a l metros do meio, medidos pela lataria, na altura y; h: para fora dela."""
        grid, more = self.cols[end]

        def flat(l, y):
            line = [self.at_height(c, y) for c in grid + more]
            for a, b in zip(line, line[1:]):
                d = math.dist(a, b)
                if l <= d or b is line[-1]:
                    return mix(a, b, l / d)
                l -= d

        p = flat(l, y)
        n = unit(cross(sub(flat(l + .02, y), flat(max(l - .02, 0), y)), sub(flat(l, y + .02), flat(l, y - .02))))
        if dot(n, (p[0], 0, 1 if end == 0 else -1)) < 0:
            n = mul(n, -1)
        if l == 0:  # no meio do carro, sem desvio, para as duas metades se encontrarem
            n = unit((0, n[1], n[2]))
        return add(p, mul(n, h))

    def front(self, l, y, h=0.0):
        return self.around(0, l, y, h)

    def back(self, l, y, h=0.0):
        return self.around(1, l, y, h)

    def side(self, z, y, h=0.0):
        """Ponto da lateral, na própria malha; h: para fora."""
        i = next(i for i in range(4, len(self.st) - 2) if self.st[i + 1][0] <= z and self.st[i][0] > self.st[i + 1][0])
        a, b = (self.at_height([self.P[r][k] for r in range(SHOULDER + 1)], y) for k in (i, i + 1))
        t = (self.st[i][0] - z) / (self.st[i][0] - self.st[i + 1][0])
        return a[0] + (b[0] - a[0]) * t + h, y, z

    def top(self, x, z, h=0.0):
        """Ponto do capô ou da tampa de trás."""
        rows = [self.row(r, z) for r in range(MID, SHOULDER - 1, -1)]
        for a, b in zip(rows, rows[1:]):
            if x <= b[0]:
                return x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]) + h, z
        return x, rows[-1][1] + h, z

    # ------------------------------------------------------------ peças coladas

    def pad(self, on, l0, l1, lo, hi, h, mat, n=None, rows=1, base=-.006):
        """Peça que acompanha a superfície `on`, saltada h; `lo` e `hi`: alturas (número, par nas pontas ou função de l)."""
        fn = lambda v: v if callable(v) else (lambda l: v[0] + (v[1] - v[0]) * (l - l0) / (l1 - l0)) if isinstance(v, tuple) else (lambda l: v)  # noqa: E731
        lo, hi = fn(lo), fn(hi)
        n = n or max(1, round(abs(l1 - l0) / .085))
        ls = [l0 + (l1 - l0) * i / n for i in range(n + 1)]
        for end, f in enumerate((self.front, self.back)):
            if on == f:  # dobra nas quinas da malha, para não afundar nela
                line = [self.at_height(c, (lo(l0) + hi(l1)) / 2) for c in sum(self.cols[end], [])]
                total = 0
                for a, b in zip(line, line[1:]):
                    total += math.dist(a, b)
                    if l0 + .012 < total < l1 - .012:
                        ls = [l for l in ls if l in (l0, l1) or l == ls[0] or l == ls[-1] or abs(l - total) > .025] + [total]
        ls = sorted(ls)
        n = len(ls) - 1
        at = lambda i, j, k: on(ls[i], lo(ls[i]) + (hi(ls[i]) - lo(ls[i])) * j / rows, k)  # noqa: E731
        for i in range(n):
            for j in range(rows):
                q = [at(i, j, h), at(i + 1, j, h), at(i + 1, j + 1, h), at(i, j + 1, h)]
                facing(self.m, mat, at(i, j, h - .5), *q)
            for j, k in ((0, rows), (rows, 0)):
                facing(self.m, mat, at(i, k, h), at(i, j, h), at(i + 1, j, h), at(i + 1, j, base), at(i, j, base))
        for i, k in ((0, n), (n, 0)):
            if i == 0 and l0 == 0 and on != self.side:  # emenda com a outra metade
                continue
            for j in range(rows):
                facing(self.m, mat, at(k, j, h), at(i, j, h), at(i, j + 1, h), at(i, j + 1, base), at(i, j, base))

    def disc(self, on, l, y, r, h, mat, seg=10, ring=None):
        """Projetor redondo, com aro."""
        o, n = on(l, y, 0), unit(sub(on(l, y, 1), on(l, y, 0)))
        if ring:
            tube(self.m, ring, [o, add(o, mul(n, h * .8))], r * 1.28, seg)
        tube(self.m, mat, [o, add(o, mul(n, h))], [r, r * .86], seg)

    def line(self, on, path, w=.009, h=.0045, mat='black', step=.09):
        """Recorte (portas, capô, tampa): fita fina pela superfície."""
        pts = [path[0]]
        for a, b in zip(path, path[1:]):
            n = max(1, round(math.dist(a, b) / step))
            pts += [(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n) for k in range(1, n + 1)]
        off = []
        for i in range(len(pts)):
            a, b = pts[max(i - 1, 0)], pts[min(i + 1, len(pts) - 1)]
            d = math.dist(a, b)
            off.append((-(b[1] - a[1]) / d * w / 2, (b[0] - a[0]) / d * w / 2))
        for p, q, a, b in zip(pts, pts[1:], off, off[1:]):
            c = on(*p, -.5) if on != self.top else add(on(*p), (0, -.5, 0))
            facing(self.m, mat, c, on(p[0] - a[0], p[1] - a[1], h), on(q[0] - b[0], q[1] - b[1], h),
                   on(q[0] + b[0], q[1] + b[1], h), on(p[0] + a[0], p[1] + a[1], h))

    # ------------------------------------------------------------ lataria

    def shell(self, lip=.022, grow=.045, flare='paint', square=2.0, lower='plastic'):
        """`lip` e `grow`: quanto a moldura da roda salta e a largura dela; `square`: 2 é redonda, mais é quadrada."""
        m, P, st = self.m, self.P, self.st
        bed = getattr(self, 'bed', None)
        for r in range(MID):
            for i in range(len(st) - 1):
                if bed and r >= CREST and st[i][0] <= bed[0] and st[i + 1][0] >= bed[1]:
                    continue
                m.poly(lower if r == 0 else 'paint', P[r][i], P[r][i + 1], P[r + 1][i + 1], P[r + 1][i])
        for end, (grid, _) in enumerate(self.cols):
            for c0, c1 in zip(grid, grid[1:]):
                for k in range(SHOULDER):
                    q = [c0[k], c1[k], c1[k + 1], c0[k + 1]]
                    m.poly(lower if k == 0 else 'paint', *(q if end == 0 else q[::-1]))
        for axle in self.axles:
            idx = [i for i, s in enumerate(st) if s[1] is not None and abs(s[0] - axle) < self.arch + 1e-6]
            edge = [P[SILL][i] for i in idx]
            edge = [(edge[0][0], P[SILL][idx[0] - 1][1], edge[0][2])] + edge + [(edge[-1][0], P[SILL][idx[-1] + 1][1], edge[-1][2])]
            n = len(idx) - 1
            grown = []
            for k, p in enumerate(edge):
                a = math.pi * min(max(k - 1, 0), n) / n
                c, s = math.cos(a), math.sin(a)
                e = (abs(c)**square + abs(s)**square)**(-1 / square)
                y = self.R + (self.arch + grow) * e * s if 0 < k < n + 2 else p[1]
                grown.append((p[0], y, axle + (self.arch + grow) * e * c))
            wide = [(self.near_x(p[1], p[2]) + .001, p[1], p[2]) for p in grown]  # onde a moldura encontra a lataria
            far = max(p[0] for p in edge)
            out = [p[0] + (far - p[0]) * .4 + lip + .008 for p in edge]  # acompanha a lataria, que fecha embaixo
            mid = [(max(x, w[0] + .004), *mix(a, b, .62)[1:]) for x, a, b, w in zip(out, edge, grown, wide)]
            rim = [(x - .006, p[1], p[2]) for x, p in zip(out, edge)]
            deep = [(self.track - self.wheel[1] - .17, p[1], p[2]) for p in edge]
            for k in range(len(edge) - 1):
                m.poly(flare, wide[k], mid[k], mid[k + 1], wide[k + 1])
                m.poly(flare, mid[k], rim[k], rim[k + 1], mid[k + 1])
                m.poly('black', rim[k], deep[k], deep[k + 1], rim[k + 1])
            m.poly('black', *deep[::-1])
            for k in (0, len(edge) - 1):
                facing(m, flare, (.5, 9, edge[k][2]), wide[k], mid[k], rim[k], edge[k])
        # assoalho, entre as caixas de roda, e as partes de baixo da frente e de trás
        inner = self.track - self.wheel[1] - .17
        z = lambda i: P[SILL][i][2]  # noqa: E731
        low = lambda i: P[SILL][i][1] + .012  # noqa: E731
        m.poly('black', (0, low(0), self.nose_z(0, low(0))), (0, low(-1), self.tail_z(0, low(-1))), (inner, low(-1), z(-1)), (inner, low(0), z(0)))
        for k, (i, j) in enumerate(self.spans()):
            for a in range(i, j):
                m.poly('black', (inner, low(a), z(a)), (inner, low(a + 1), z(a + 1)), P[SILL][a + 1], P[SILL][a])

    def spans(self):
        """Trechos da soleira fora das caixas de roda."""
        flat = [i for i, s in enumerate(self.st) if s[1] is None]
        out, start = [], flat[0]
        for a, b in zip(flat, flat[1:]):
            if b != a + 1:
                out.append((start, a))
                start = b
        return out + [(start, flat[-1])]

    def near_x(self, y, z):
        """Largura da lataria lisa (sem caixa de roda) na altura y."""
        pts = [self.row(r, z) for r in range(SHOULDER + 1)]
        for (xa, ya), (xb, yb) in zip(pts, pts[1:]):
            if y <= yb:
                return xa + (xb - xa) * max(0, (y - ya) / (yb - ya))
        return pts[-1][0]

    # ------------------------------------------------------------ cabine

    def cabin(self, bulge=.03, sill_trim='gloss', post='gloss'):
        """Vidros, colunas e teto numa malha só: para-brisa, lateral, teto e vidro de trás dividem as mesmas bordas."""
        m = self.m
        zc, zk, tc, tk = self.screen
        bc, bk, uc, uk = self.rear
        us = (0, .3, .6, .82, .955, 1)
        d1, d2, q1, q2 = self.doors
        cuts = [0, .035, (d1 + .035) / 2, d1, d2, (d2 + q1) / 2, q1, q2]
        if self.quarter > q2 + .02:
            cuts += [self.quarter]
        cuts += [(cuts[-1] + 1) / 2, 1] if cuts[-1] < .9 else [1]
        glass_s = [(.035, d1), (d2, q1)] + ([(q2, self.quarter)] if self.quarter > q2 + .02 and self.quarter < 1 else [])
        vs = (0, .05, .28, .62, .93, 1)

        def roof(s, u):
            z0, z1 = tc + (uc - tc) * s, tk + (uk - tk) * s
            z = z0 + (z1 - z0) * u**2
            return u * curve(self.rail, z1), curve(self.roof, z) - self.drop * u**2.6, z

        def belt(s):
            z = zk + (bk - zk) * s
            x, y = self.row(CREST, z)
            return x + .008, y - .004, z

        def screen_base(u, c, k, s):
            edge = belt(s)
            z = c + (k - c) * u**2
            x = edge[0] * u
            y = self.top(x, z)[1] - .006
            return (x, y + (edge[1] - y) * u**8, z)

        def swell(p, q, v, d):
            return add(mix(p, q, v), mul(d, 4 * v * (1 - v)))

        wind = lambda u, v: swell(screen_base(u, zc, zk, 0), roof(0, u), v, (bulge * u, .02 * (1 - u * u), .03 * (1 - u * u)))  # noqa: E731
        back = lambda u, v: swell(screen_base(u, bc, bk, 1), roof(1, u), v, (bulge * u, .012 * (1 - u * u), -.025 * (1 - u * u)))  # noqa: E731
        flank = lambda s, v: swell(belt(s), roof(s, 1), v, (bulge, 0, 0))  # noqa: E731
        self.wind, self.pane, self.flank, self.roofing = wind, back, flank, roof
        c = (0, (self.row(CREST, 0)[1] + curve(self.roof, 0)) / 2, (tc + uc) / 2)
        for f, name in ((wind, 'front'), (back, 'back')):
            for u0, u1 in zip(us, us[1:]):
                for v0, v1 in zip(vs, vs[1:]):
                    edge = u1 == 1 or v0 == 0 or v1 == 1
                    mat = ('paint' if u1 == 1 and name == 'front' and post == 'paint' else 'gloss') if edge else 'glass'
                    facing(m, mat, c, f(u0, v0), f(u1, v0), f(u1, v1), f(u0, v1))
        for s0, s1 in zip(cuts, cuts[1:]):
            pane = any(a - 1e-6 <= s0 and s1 <= b + 1e-6 for a, b in glass_s)
            pillar = 'paint' if s0 >= self.quarter - 1e-6 or (s0 == 0 and post == 'paint') else 'gloss'
            for v0, v1 in zip(vs, vs[1:]):
                mat = 'paint' if v1 == 1 and self.roof_mat == 'paint' else 'gloss' if v1 == 1 and pillar != 'paint' else pillar if not pane else sill_trim if v0 == 0 else 'glass'
                facing(m, mat, c, flank(s0, v0), flank(s1, v0), flank(s1, v1), flank(s0, v1))
            for u0, u1 in zip(us, us[1:]):
                facing(m, self.roof_mat, (0, 0, 0), roof(s0, u0), roof(s1, u0), roof(s1, u1), roof(s0, u1))
        # saia para dentro da lataria
        skirt = [wind(u, 0) for u in us] + [flank(s, 0) for s in cuts[1:]] + [back(u, 0) for u in us[-2::-1]]
        for a, b in zip(skirt, skirt[1:]):
            facing(m, 'black', c, a, b, add(b, (0, -.09, 0)), add(a, (0, -.09, 0)))

    def belt_z(self, s):
        return self.flank(s, 0)[2]

    def doors_and_trim(self, handles='paint', rear=None, low=.055):
        """Recortes das portas (duas de cada lado), maçanetas, repetidor e tampa do tanque."""
        d1, d2, q1, q2 = self.doors
        base = lambda z: self.row(SILL, z)[1] + low  # noqa: E731
        up = lambda z: self.row(SHOULDER, z)[1] - .004  # noqa: E731
        a, b, c = self.belt_z(.02) - .02, self.belt_z((d1 + d2) / 2), self.belt_z((q1 + q2) / 2)
        a = min(a, self.F1 - .05)
        foot = max(c, self.R0 + .06)
        tail = [(c, up(c)), (c + (foot - c) * .25, .30 * base(c) + .70 * up(c))]
        if foot > c + .02:  # a porta de trás contorna a caixa de roda
            tail += [(foot - .02, .62 * base(foot) + .38 * up(foot))]
        tail += [(foot, base(foot))]
        front = [(a, up(a)), (a + .01, (base(a) + up(a)) / 2), (a - .02, base(a))]
        self.line(self.side, front)
        self.line(self.side, [(b, up(b)), (b, base(b))])
        self.line(self.side, tail)
        self.line(self.side, [front[-1], (b, base(b)), tail[-1]])
        for z in (b + .10, c + .12):
            y = up(z) - .10
            self.pad(self.side, z - .05, z + .11, y - .022, y + .020, .003, 'black', n=1)
            self.pad(lambda l, v, h: self.side(l, v, h + (.012 if h > 0 else 0)), z - .06, z + .12, (y - .010, y - .006), (y + .012, y + .014), .016, handles, n=2)
        self.door_z = (a, b, c)

    def mirrors(self, z=None, size=1.0, mat='paint'):
        m = self.m
        z = z if z is not None else self.belt_z(.06)
        x, y, _ = self.flank(.06, .05)
        y += .02
        tube(m, 'gloss', [(x - .03, y, z), (x + .10 * size, y + .035, z + .01)], [.030, .022], 6)
        k = size
        ring = lambda dx, s: [(x + dx, y + .085 * k + s * p * k, z + .02 + s * q * k) for p, q in ((-.065, .0), (-.045, .075), (.03, .085), (.062, .03), (.065, -.045), (-.06, -.045))]  # noqa: E731
        m.loft(mat, ring(.055 * k, .92), ring(.14 * k, 1))
        m.loft(mat, ring(.14 * k, 1), ring(.225 * k, .78))
        w = z + .02 - .047 * k
        m.poly('glass', (x + .205 * k, y + .05 * k, w), (x + .07 * k, y + .04 * k, w), (x + .07 * k, y + .135 * k, w), (x + .205 * k, y + .125 * k, w))

    def hood_lines(self, x0, x1, z0, z1):
        """Recorte do capô: lados e a borda da frente."""
        self.line(self.top, [(x1, z1), ((x0 + x1) / 2 + .01, (z0 + z1) / 2), (x0, z0)])

    def wipers(self):
        for u0, u1, v in ((.10, .55, .10), (.66, .86, .11)):
            a, b = self.wind(u0, .02), self.wind(u1, v)
            self.m.bar('black', add(a, (0, .012, .012)), add(b, (0, .012, .012)), (0, .010, 0), (0, 0, .010))

    def plate(self, on, y, w=.26, h=.058):
        self.pad(on, 0, w, y - h - .008, y + h + .008, .012, 'black', n=2)
        self.pad(on, 0, w - .01, y - h, y + h, .017, 'plate', n=2)

    def fin(self, s=.93):
        """Antena curta, no fim do teto."""
        x, y, z = self.roofing(s, 0)
        self.m.loft('gloss', [(0, y - .01, z + .09), (.022, y - .01, z + .02), (.018, y - .01, z - .07), (0, y - .01, z - .07)],
                    [(0, y + .012, z + .05), (.006, y + .055, z - .04), (.005, y + .055, z - .07), (0, y + .055, z - .07)])

    # ------------------------------------------------------------ rodas e suspensão

    def make_wheel(self, spokes, rim_r, twist=0.0, fork=0.0, hub=.18, wide=(.022, .030), mat='rim', pocket='rim-dark', dish=.035, lugs=False):
        """Roda do lado x > 0, com o centro na origem: pneu, aro, raios (dois por braço se `fork` > 0), porcas e disco de freio."""
        m = Mesh()
        R, w = self.wheel
        h, seg, r = w / 2, 24, R * rim_r
        sh = .022 if not lugs else .035
        m.lathe('tire', [(-h, r - .004), (-h - .008, (r + R) / 2), (-h + .012, R - sh * .55), (-h + sh, R), (h - sh, R), (h - .012, R - sh * .55), (h + .008, (r + R) / 2), (h - .002, r + .006)], seg)
        m.lathe('black', [(-h + .035, 0), (-h + .030, r * .8), (-h, r - .004)], seg)  # fecha o lado de dentro
        if lugs:  # cravos do pneu de trilha
            for k in range(seg):
                a = 2 * math.pi * (k + .5) / seg
                d, s = (0, math.cos(a), math.sin(a)), (0, -math.sin(a), math.cos(a))
                for x0, x1 in ((h - .062, h + .004), (-h - .004, -h + .062), (-.045, .045)):
                    q = lambda rr, t: [add(add(mul(d, rr), mul(s, u)), (x, 0, 0)) for x, u in ((x0, -t), (x1, -t), (x1, t), (x0, t))]  # noqa: E731,B023
                    m.loft('tire', q(R - .035, .030), q(R + .010, .024), caps=False)
                    top = q(R + .010, .024)
                    facing(m, 'tire', (0, 0, 0), *top)
        m.lathe(mat, [(h - .002, r + .006), (h + .004, r - .004), (h - .010, r - .018)], seg)
        m.lathe(pocket, [(h - .010, r - .018), (h - .10, r - .035)], seg)
        m.lathe('black', [(h - .10, r - .035), (h - .10, 0)], seg)
        m.lathe('steel', [(h - .085, r * .74), (h - .078, r * .72), (h - .078, r * .3)], 20)
        arc = lambda x, r0, r1: [(x, q * math.cos(a), q * math.sin(a)) for q, a in ((r0, -.36), (r1, -.36), (r1, .36), (r0, .36))]  # noqa: E731
        m.loft('caliper', arc(h - .09, r * .52, r * .80), arc(h - .058, r * .52, r * .80))
        face = h - dish
        end = r - .012
        for k in range(spokes):
            a0 = 2 * math.pi * k / spokes + math.pi / 2
            for side in ((-1, 1) if fork else (0,)):
                rows = []
                for t in (0, .5, 1):
                    q = hub * r + (end - hub * r) * t
                    a = a0 + twist * t * t + side * fork * t
                    d, s = (0, math.cos(a), math.sin(a)), (0, -math.sin(a), math.cos(a))
                    g = wide[0] + (wide[1] - wide[0]) * t
                    x = face + (dish - .012) * t * t
                    rows.append([add(add(mul(d, q), mul(s, u)), (x - e, 0, 0)) for u, e in ((-g, .035), (-g * .62, 0), (g * .62, 0), (g, .035))])
                for A, B in zip(rows, rows[1:]):
                    for i in range(3):
                        q = [A[i], A[i + 1], B[i + 1], B[i]]
                        o = normal(q)[0] if i == 1 else dot(normal(q), sub(A[i], A[3 - i]))
                        m.poly(mat if i == 1 else pocket, *(q if o > 0 else q[::-1]))
        q = hub * r
        m.lathe(mat, [(face - .03, q + .022), (face + .002, q + .016), (face + .002, q * .62)], 12)
        m.lathe('gloss', [(face + .002, q * .62), (face + .010, q * .5), (face + .010, 0)], 10)
        return m

    def suspension(self, end):
        """Braços e mola do lado x > 0. Devolve a parte que fica com a roda e, à parte, mola e amortecedor (base na origem)."""
        solid = self.name == 'trail-jeep' or (self.name == 'double-cab' and end == 1)
        z, R = self.axles[end], self.R
        hub = self.track - self.wheel[1] + .02
        m, s = Mesh(), Mesh()
        inner = hub - .42
        if solid:  # eixo rígido, com o diferencial no meio
            tube(m, 'steel', [(0, R, z), (hub, R, z)], .045)
            tube(m, 'steel', [(0, R, z + .13), (0, R, z - .13)], [.12, .12], 8)
            tube(m, 'plastic', [(hub - .16, R - .06, z), (hub - .20, R + .02, z + (-.62 if end == 0 else .62))], .024, 6)
            if self.name == 'double-cab':  # feixe de molas
                for k in range(3):
                    L = .52 - k * .13
                    y = R - .07 - k * .018
                    for a, b in ((-L, 0), (0, L)):
                        m.bar('steel', (hub - .15, y + .10 * (a / .52)**2, z + a), (hub - .15, y + .10 * (b / .52)**2, z + b), (.06, 0, 0), (0, .014, 0))
            foot = (hub - .13, R + .02, z + (-.10 if self.name == 'trail-jeep' else -.13))
        else:  # braços em A, em cima e embaixo, manga e semieixo
            for y, t in ((R - .105, .024), (R + .12, .017)):
                for dz in (.17, -.17):
                    tube(m, 'plastic', [(inner, y + .015, z + dz), (hub - .01, y, z)], t, 6)
            tube(m, 'steel', [(hub, R - .13, z), (hub, R + .15, z)], .030, 6)
            tube(m, 'steel', [(inner - .1, R, z), (hub + .03, R, z)], .020, 6)
            foot = (hub - .10, R - .09, z + .035)
        top = R + self.arch - .045
        H = top - foot[1]
        lean = -.045
        at = lambda t, r=0, a=0: (lean * t + r * math.cos(a), H * t, r * math.sin(a))  # noqa: E731
        tube(s, 'steel', [at(0), at(.55)], .024, 6)  # amortecedor: corpo e haste
        tube(s, 'chrome', [at(.55), at(1)], .012, 6)
        turns, n = 4.5, 36
        coil = [at(.24 + .72 * k / n, .055, 2 * math.pi * turns * k / n) for k in range(n + 1)]
        tube(s, 'spring', coil, .0095, 4)
        tube(s, 'plastic', [at(.19), at(.24)], .064, 8)
        tube(s, 'plastic', [at(.96), at(1)], .062, 8)
        return m, s, foot

    def write(self, wheel):
        body = self.m.tris + self.m.mirrored() + getattr(self, 'single', Mesh()).tris
        nodes = [('body', (0, 0, 0), body)]
        for e, end in enumerate(('front', 'back')):
            x = self.track - self.wheel[1] / 2
            nodes += [(f'wheel-{end}-left', (x, self.R, self.axles[e]), wheel.tris), (f'wheel-{end}-right', (-x, self.R, self.axles[e]), wheel.mirrored())]
            arms, spring, foot = self.suspension(e)
            nodes += [(f'suspension-{end}-left', (0, 0, 0), arms.tris), (f'suspension-{end}-right', (0, 0, 0), arms.mirrored())]
            nodes += [(f'spring-{end}-left', foot, spring.tris), (f'spring-{end}-right', (-foot[0], *foot[1:]), spring.mirrored())]
        colors = dict(MATERIALS, paint=(self.color, *MATERIALS['paint'][1:]))
        write(f'assets/models/vehicles/{self.name}.glb', nodes, colors, 1, 'tools/make_street.py')


# ---------------------------------------------------------------- o que é só de cada carro

def hatch(c):
    c.shell(lip=.016, grow=.05)
    c.cabin()
    c.doors_and_trim()
    c.mirrors(mat='gloss')
    c.wipers()
    c.fin(.90)
    F, B = c.front, c.back
    c.hood_lines(.60, .70, 1.80, .90)
    # faróis em gota, que dobram a quina, com assinatura em L
    lo, hi = (lambda l: .575 + (l - .40) * .10), (lambda l: .640 + (l - .40) * .155)
    c.pad(F, .40, .86, lo, hi, .008, 'gloss')
    c.pad(F, .42, .83, lambda l: lo(l) + .008, lambda l: lo(l) + .024, .014, 'headlight')
    c.pad(F, .42, .447, lambda l: lo(l) + .008, lambda l: hi(l) - .010, .0145, 'headlight', n=1)
    for l in (.53, .64):
        c.disc(F, l, lo(l) + .056, .027, .020, 'headlight', ring='chrome')
    # filete fino entre os faróis e a grade baixa, em sorriso, com colmeia
    c.pad(F, 0, .40, .600, .612, .010, 'chrome')
    c.pad(F, 0, .56, lambda l: .285 + .02 * (l / .5)**2, lambda l: .455 - .05 * (l / .5)**2, .006, 'black', rows=2)
    for k in range(4):
        y = .315 + k * .036
        c.pad(F, 0, min(.54, .5 * math.sqrt((.440 - y) / .05)), y, y + .011, .013, 'gloss')
    for l in (.12, .24, .36, .48):
        c.pad(F, l - .005, l + .005, .30, .43 - .05 * (l / .5)**2, .012, 'gloss', n=1)
    c.pad(F, 0, .58, lambda l: .455 - .05 * (l / .5)**2, lambda l: .470 - .05 * (l / .5)**2, .016, 'paint')
    # entradas verticais das pontas, com luz de neblina
    c.pad(F, .655, .80, (.30, .33), (.47, .50), .007, 'black', rows=2)
    c.pad(F, .69, .77, .355, .372, .014, 'headlight', n=1)
    c.pad(F, 0, .62, .195, .235, .022, 'plastic')
    c.plate(F, .515, .25, .045)
    # traseira: lanternas em C que dobram a quina, ligadas por uma faixa preta
    c.pad(B, 0, .52, .800, .845, .007, 'gloss')
    c.pad(B, .46, .92, (.745, .80), (.915, .925), .009, 'gloss', rows=2)
    c.pad(B, .48, .90, (.878, .888), (.902, .912), .015, 'taillight')
    c.pad(B, .48, .88, (.760, .812), (.784, .834), .015, 'taillight')
    c.pad(B, .48, .506, .784, .880, .015, 'taillight', n=1)
    c.pad(B, .54, .66, (.822, .826), (.846, .850), .013, 'reverse', n=2)
    c.line(B, [(.60, .99), (.60, .93)])
    c.line(B, [(0, .555), (.56, .555), (.60, .60), (.60, .745)])
    c.pad(B, 0, .60, .28, .41, .010, 'plastic', rows=2)
    c.pad(B, .62, .76, .44, .468, .010, 'taillight', n=2)
    c.plate(B, .665)
    tube(c.m, 'chrome', [(.47, .30, c.tail_z(.47, .30) + .06), (.47, .30, c.tail_z(.47, .30) - .035)], .034, 10)
    lip(c, .16, .02, 'gloss')
    c.pad(c.side, c.R0 + .10, c.F1 - .08, .225, .262, .012, 'plastic')
    return c.make_wheel(5, .70, fork=.21, wide=(.018, .020), dish=.03)


def lip(c, long, up, mat):
    """Aerofólio curto, continuação do teto por cima do vidro de trás, com a luz de freio."""
    us = (0, .3, .6, .85, .98)
    a = [c.roofing(.97, u) for u in us]
    z = lambda u: c.roofing(1, u)[2] - long * (1 - .35 * u**3)  # noqa: E731
    b = [(p[0] * .97, c.roofing(1, u)[1] - .022 + up, z(u)) for p, u in zip(a, us)]
    for k in range(len(us) - 1):
        s0 = [add(a[k], (0, .004, 0)), add(a[k], (0, -.05, 0)), add(b[k], (0, -.022, 0)), b[k]]
        s1 = [add(a[k + 1], (0, .004, 0)), add(a[k + 1], (0, -.05, 0)), add(b[k + 1], (0, -.022, 0)), b[k + 1]]
        c.m.loft(mat, s0, s1, caps=k == len(us) - 2)
    p, q = b[0], mix(b[0], b[1], .7)
    c.m.bar('taillight', add(p, (0, -.018, .002)), add(q, (0, -.018, .002)), (0, .012, 0), (0, 0, -.008))


def sedan(c):
    c.shell(lip=.012, grow=.05, lower='paint')
    c.cabin(post='paint', sill_trim='chrome')
    c.doors_and_trim(handles='chrome')
    c.mirrors()
    c.wipers()
    c.fin(.96)
    F, B = c.front, c.back
    c.hood_lines(.62, .74, 2.10, .82)
    # grade larga em trapézio, com lâminas cromadas, e a moldura
    lo, hi = (lambda l: .375 + .05 * (l / .5)**2), (lambda l: .600 - .012 * (l / .5)**2)
    c.pad(F, 0, .47, lo, hi, .006, 'black', rows=3)
    for k in range(5):
        y = .412 + k * .037
        c.pad(F, 0, .45, y, y + .012, .015, 'chrome')
    c.pad(F, 0, .48, lambda l: hi(l) - .004, lambda l: hi(l) + .013, .018, 'chrome')
    c.pad(F, 0, .48, lambda l: lo(l) - .013, lo, .018, 'chrome')
    c.pad(F, .462, .482, (.41, .42), (.60, .60), .018, 'chrome', n=1, rows=2)
    # faróis finos e compridos, com dois blocos e a linha de LED por cima
    a, b = (lambda l: .530 + (l - .5) * .09), (lambda l: .605 + (l - .5) * .10)
    c.pad(F, .50, .98, a, b, .008, 'gloss')
    c.pad(F, .51, .97, lambda l: b(l) - .018, lambda l: b(l) - .005, .014, 'headlight')
    for l in (.55, .655, .76):
        c.pad(F, l, l + .078, lambda q: a(q) + .010, lambda q: a(q) + .044, .016, 'headlight', n=1)
    # para-choque: entrada baixa, tomadas em cunha nas pontas e friso
    c.pad(F, 0, .60, .225, .300, .006, 'black', rows=2)
    c.pad(F, 0, .58, .256, .266, .013, 'gloss')
    c.pad(F, .67, .93, (.27, .33), (.42, .385), .006, 'black', rows=2)
    c.pad(F, .67, .93, (.262, .322), (.274, .334), .014, 'chrome')
    c.pad(F, 0, .70, .178, .208, .020, 'plastic')
    c.plate(F, .335, .25, .042)
    # traseira: lanternas largas e finas, ligadas por uma linha, tampa com quebra-vento
    c.pad(B, 0, .55, .800, .828, .008, 'gloss')
    c.pad(B, 0, .55, .809, .819, .013, 'taillight')
    a, b = (lambda l: .755 + max(0, l - .5) * .07), (lambda l: .868 + max(0, l - .5) * .03)
    c.pad(B, .46, .99, a, b, .008, 'gloss', rows=2)
    c.pad(B, .47, .98, lambda l: b(l) - .026, lambda l: b(l) - .010, .015, 'taillight')
    c.pad(B, .47, .98, lambda l: a(l) + .008, lambda l: a(l) + .024, .015, 'taillight')
    for l in (.50, .60, .70, .80, .90):
        c.pad(B, l, l + .055, lambda q: a(q) + .032, lambda q: b(q) - .034, .014, 'taillight' if l != .50 else 'reverse', n=1)
    c.line(B, [(0, .545), (.52, .545), (.56, .60), (.58, .755)])
    c.line(B, [(.60, .872), (.62, .93)])
    c.line(c.top, [(.63, c.tail + .22), (.65, -1.80)])
    c.plate(B, .665)
    c.pad(B, 0, .66, .28, .385, .008, 'plastic', rows=2)
    for l0, l1 in ((.44, .62),):
        c.pad(B, l0, l1, .305, .365, .022, 'chrome', n=2)
        c.pad(B, l0 + .012, l1 - .012, .317, .353, .024, 'black', n=2)
    c.pad(B, .70, .90, .445, .465, .010, 'taillight', n=2)
    ys = [c.P[r][-1] for r in range(MID, SHOULDER, -1)]  # quebra-vento na borda da tampa
    for p, q in zip(ys, ys[1:]):
        s = lambda v: [add(v, (0, -.02, .10)), add(v, (0, .001, .10)), add(v, (0, .026, -.018)), add(v, (0, -.02, 0))]  # noqa: E731
        c.m.loft('paint', s(p), s(q), caps=q is ys[-1])
    # friso cromado embaixo das portas
    c.pad(c.side, c.R0 + .08, c.F1 - .08, .245, .262, .010, 'chrome')
    return c.make_wheel(10, .70, wide=(.013, .019), dish=.035)


def pickup(c):
    m = c.m
    c.shell(lip=.045, grow=.085, flare='plastic', square=2.6)
    c.cabin(post='paint')
    c.doors_and_trim(handles='chrome', low=.07)
    c.mirrors(size=1.25, mat='chrome')
    c.wipers()
    c.fin(.85)
    F, B = c.front, c.back
    c.hood_lines(.70, .79, 2.35, 1.02)
    # grade alta, com barra central larga
    c.pad(F, 0, .56, .66, .965, .012, 'black', rows=3)
    for k in range(5):
        y = .690 + k * .055
        c.pad(F, 0, .55, y, y + .020, .020, 'plastic')
    c.pad(F, 0, .56, .795, .850, .030, 'chrome')
    for y in (.648, .953):
        c.pad(F, 0, .575, y, y + .024, .024, 'chrome')
    c.pad(F, .55, .575, .66, .965, .024, 'chrome', n=1, rows=2)
    # faróis altos, com o LED em colchete
    c.pad(F, .59, .98, (.76, .80), (.965, .985), .010, 'gloss', rows=2)
    c.pad(F, .60, .97, (.945, .965), (.960, .980), .018, 'headlight')
    c.pad(F, .60, .618, .772, .945, .018, 'headlight', n=1, rows=2)
    c.pad(F, .60, .80, .772, .787, .018, 'headlight')
    for l in (.70, .80):
        c.disc(F, l, .868, .038, .026, 'headlight', ring='chrome')
    c.pad(F, .89, .96, .84, .93, .016, 'amber', n=1)
    # para-choque robusto, protetor de cárter e ganchos
    c.pad(F, 0, .98, .555, .640, .030, 'chrome')
    c.pad(F, 0, .60, .455, .545, .010, 'black', rows=2)
    for k in range(2):
        c.pad(F, 0, .58, .475 + k * .032, .487 + k * .032, .017, 'plastic')
    c.pad(F, .66, .90, .455, .540, .020, 'plastic')
    c.disc(F, .76, .497, .034, .034, 'headlight', ring='gloss')
    c.pad(F, 0, .50, .405, .450, .024, 'steel')
    c.pad(F, .42, .47, .425, .475, .055, 'caliper', n=1)
    c.plate(F, .60, .25, .042)
    # ressalto do capô: a crista de H1 e uma entrada falsa
    for k in range(3):
        z = 1.52 - k * .06
        a, b = c.top(.42, z, .001), c.top(.56, z, .001)
        m.bar('gloss', a, b, (0, .008, -.01), (0, 0, -.03))
    # caçamba: forro, frisos do fundo, caixas de roda, proteção das bordas e ganchos
    z0, z1 = c.bed
    idx = [i for i, s in enumerate(c.st) if z0 >= s[0] >= z1]
    ring = [c.P[CREST][i] for i in idx]
    floor = .80
    for p, q in zip(ring, ring[1:]):
        if p[2] - q[2] > 1e-4:
            facing(m, 'plastic', (9, 1, p[2]), q, p, (p[0] - .015, floor, p[2]), (q[0] - .015, floor, q[2]))
            m.bar('plastic', add(p, (-.012, -.004, 0)), add(q, (-.012, -.004, 0)), (.055, .004, 0), (0, .016, 0))
    for z, s in ((z0, -1), (z1, 1)):
        top = [c.row(r, z) for r in range(MID, SHOULDER, -1)]
        for (xa, ya), (xb, yb) in zip(top, top[1:]):
            facing(m, 'plastic', (0, 1, z - s), (xa, ya, z), (xb, yb, z), (min(xb, .83), floor, z), (min(xa, .83), floor, z))
    m.poly('plastic', (0, floor, z0), (.86, floor, z0), (.86, floor, z1), (0, floor, z1))
    for k in range(5):
        x = .06 + k * .15
        m.loft('black', [(x, floor, z0 - .04), (x + .07, floor, z0 - .04), (x + .06, floor + .012, z0 - .04), (x + .01, floor + .012, z0 - .04)],
               [(x, floor, z1 + .04), (x + .07, floor, z1 + .04), (x + .06, floor + .012, z1 + .04), (x + .01, floor + .012, z1 + .04)])
    ax, a = c.axles[1], c.arch + .03
    sec = lambda x: [(x, floor - .02, ax + a), (x, c.R + a * .86, ax + a * .52), (x, c.R + a + .01, ax), (x, c.R + a * .86, ax - a * .52), (x, floor - .02, ax - a)]  # noqa: E731
    m.loft('plastic', sec(.60), sec(.87))
    for z in (-1.02, -2.46):
        tube(m, 'steel', [(.835, 1.04, z - .04), (.80, 1.04, z - .03), (.80, 1.04, z + .03), (.835, 1.04, z + .04)], .010, 5)
    # arco esportivo atrás da cabine
    tube(m, 'gloss', [(.76, 1.17, -1.62), (.735, 1.42, -1.28), (.70, 1.60, -1.04), (.60, 1.655, -1.0), (0, 1.67, -1.0)], .036, 8)
    tube(m, 'gloss', [(.77, 1.17, -1.02), (.72, 1.56, -1.06)], .030, 6)
    # fresta entre a cabine e a caçamba, tampa e puxador
    zs = c.belt_z(1) - .055
    c.line(c.side, [(zs, c.row(SHOULDER, zs)[1] - .004), (zs, c.row(SILL, zs)[1] + .06)], w=.022)
    c.line(B, [(0, .665), (.72, .665), (.72, 1.16)], w=.012)
    c.pad(B, 0, .15, 1.03, 1.085, .006, 'black', n=1)
    c.pad(B, 0, .13, 1.058, 1.075, .018, 'chrome', n=1)
    c.pad(B, 0, .60, .895, .925, .010, 'paint')
    c.pad(B, .745, .99, .80, 1.135, .012, 'gloss', rows=2)
    c.pad(B, .757, .775, .815, 1.12, .020, 'taillight', n=1, rows=2)
    for y0, y1, mat in ((1.075, 1.12, 'taillight'), (1.00, 1.045, 'taillight'), (.91, .97, 'reverse'), (.815, .875, 'taillight')):
        c.pad(B, .79, .975, y0, y1, .020, mat)
    c.pad(B, 0, 1.02, .52, .635, .050, 'chrome')
    c.pad(B, 0, .62, .625, .637, .075, 'plastic')
    c.plate(lambda l, y, h=0: c.back(l, y, h + .05), .575, .25, .044)
    tube(m, 'steel', [(0, .49, c.tail + .05), (0, .49, c.tail - .09)], .030, 6)
    # estribos
    z0, z1 = c.F1 - .12, c.R0 + .12
    m.loft('plastic', [(.80, .36, z0), (1.0, .37, z0 - .03), (1.0, .405, z0 - .03), (.80, .42, z0)], [(.80, .36, z1), (1.0, .37, z1 + .03), (1.0, .405, z1 + .03), (.80, .42, z1)])
    m.bar('chrome', (.90, .406, z0 - .06), (.90, .406, z1 + .06), (.085, 0, 0), (0, .004, 0))
    return c.make_wheel(6, .66, fork=.17, wide=(.024, .026), hub=.24, dish=.03)


def jeep(c):
    m = c.m
    c.shell(lip=.115, grow=.105, flare='plastic', square=4.2)
    c.cabin(bulge=.006, post='paint')
    c.doors_and_trim(handles='plastic', low=.05)
    c.mirrors(size=1.15, mat='plastic')
    c.wipers()
    F, B, D = c.front, c.back, c.side
    c.hood_lines(.68, .70, 1.76, .82)
    # grade: painel escuro de ponta a ponta com três barras partidas e faróis quadrados embutidos
    c.pad(F, 0, .72, .815, 1.075, .010, 'plastic', rows=2)
    for k in range(3):
        y = .845 + k * .070
        c.pad(F, .025, .40, y, y + .042, .024, 'gloss')
        c.pad(F, .035, .39, y + .012, y + .030, .030, 'steel')
    c.pad(F, .455, .695, .835, 1.055, .024, 'gloss', n=2)
    c.disc(F, .575, .945, .082, .044, 'headlight', 8, ring='steel')
    for l0, l1, y0, y1 in ((.470, .52, .848, .864), (.470, .486, .864, .90), (.63, .68, 1.026, 1.042), (.664, .68, .99, 1.026)):
        c.pad(F, l0, l1, y0, y1, .032, 'headlight', n=1)
    # fechos do capô, dobradiças e grade de ar
    for z in (1.55, .98):
        x, y, _ = c.top(.69, z)
        m.box('plastic', (x - .03, y - .06, z - .03), (x + .055, y + .022, z + .03))
    for k in range(4):
        z = 1.36 - k * .055
        m.bar('black', c.top(.16, z, .001), c.top(.46, z, .001), (0, .012, -.008), (0, 0, -.026))
    # para-choque da frente, de aço: viga, guincho, protetor e barra tubular
    zf = c.nose
    beam = lambda x, z, k: [(x, .60 - .05 * k, z), (x, .78, z), (x, .80, z - .05), (x, .80, z - .20), (x, .56, z - .20)]  # noqa: E731
    m.loft('plastic', beam(0, zf + .17, 0), beam(.52, zf + .17, 0))
    m.loft('plastic', beam(.52, zf + .17, 0), beam(.88, zf + .05, -1.2))
    m.poly('steel', (0, .40, zf - .30), (0, .60, zf + .155), (.40, .60, zf + .155), (.34, .40, zf - .30))
    m.poly('steel', (0, .40, zf - .30), (.34, .40, zf - .30), (.34, .46, zf - .30), (0, .46, zf - .30))
    m.box('black', (0, .655, zf + .165), (.19, .745, zf + .176))
    tube(m, 'steel', [(0, .70, zf + .185), (.15, .70, zf + .185)], .024, 8)
    tube(m, 'plastic', [(0, .985, zf + .165), (.27, .985, zf + .165), (.37, .92, zf + .165), (.40, .78, zf + .12)], .026, 8)
    for x in (.27, .66):
        z = zf + (.17 if x < .5 else .115)
        m.box('amber' if x < .5 else 'headlight', (x - .035, .665, z - .03), (x + .035, .735, z + .012))
    tube(m, 'caliper', [(.45, .64, zf + .16), (.45, .635, zf + .235), (.45, .70, zf + .235), (.45, .705, zf + .16)], .016, 6)
    # lateral: dobradiças aparentes, chapa de proteção e estribo tubular
    for z in c.door_z[:2]:
        for y in (.80, 1.03):
            c.pad(D, z - .075, z + .035, y - .020, y + .020, .020, 'plastic', n=1)
    c.pad(D, c.R0 + .13, c.F1 - .13, .53, .665, .008, 'plastic')
    tube(m, 'plastic', [(.70, .50, .62), (.90, .465, .55), (.90, .465, -.52), (.70, .50, -.58)], .036, 8)
    c.pad(D, 1.02 - .33, .80 - .02, .985, 1.055, .008, 'black', n=1)
    # traseira: estepe na porta, com suporte, lanternas em pé e dobradiças
    w = SPARE
    w = [(mat, *[(p[2], p[1] + .985, c.tail - .155 - p[0]) for p in t]) for mat, *t in w.tris]
    c.single = Mesh()
    c.single.tris = w  # rotação de 90 graus: as faces continuam viradas para fora
    m.box('plastic', (0, .82, c.tail - .06), (.17, 1.15, c.tail + .01))
    c.line(B, [(0, .665), (.60, .665), (.60, 1.17)], w=.012)
    for y in (.80, 1.06):
        c.pad(B, .54, .66, y - .02, y + .02, .022, 'plastic', n=1)
    c.pad(B, .665, .755, .80, 1.10, .016, 'gloss', n=1)
    for y0, y1, mat in ((1.02, 1.085, 'taillight'), (.935, 1.00, 'amber'), (.815, .915, 'taillight')):
        c.pad(B, .675, .745, y0, y1, .028, mat, n=1)
    zt = c.tail
    m.loft('plastic', [(0, .56, zt + .05), (0, .56, zt - .17), (0, .73, zt - .17), (0, .75, zt - .13), (0, .75, zt + .05)],
           [(.60, .56, zt + .05), (.60, .56, zt - .17), (.60, .73, zt - .17), (.60, .75, zt - .13), (.60, .75, zt + .05)])
    m.loft('plastic', [(.60, .56, zt + .05), (.60, .56, zt - .17), (.60, .73, zt - .17), (.60, .75, zt - .13), (.60, .75, zt + .05)],
           [(.88, .64, zt + .10), (.88, .64, zt - .06), (.88, .73, zt - .06), (.88, .75, zt - .03), (.88, .75, zt + .10)])
    m.box('taillight', (.50, .625, zt - .178), (.58, .675, zt - .16))
    for x in (.36,):
        tube(m, 'caliper', [(x, .64, zt - .16), (x, .635, zt - .235), (x, .695, zt - .235), (x, .70, zt - .16)], .015, 6)
    # bagageiro: pés, armação de dois andares e travessas, com barra de luz na frente
    x1, za, zb, y0, y1 = .635, .30, -1.62, 1.925, 2.015
    for y, r in ((y0, .016), (y1, .018)):
        tube(m, 'plastic', [(0, y, za), (x1 - .06, y, za), (x1, y, za - .06), (x1, y, zb + .06), (x1 - .06, y, zb), (0, y, zb)], r, 6)
    for k in range(5):
        z = za - .06 + (zb - za + .12) * k / 4
        tube(m, 'plastic', [(x1, y0, z), (x1, y1, z)], .012, 5)
        if k % 2 == 0:
            tube(m, 'plastic', [(x1 + .035, curve(c.roof, z) - c.drop - .02, z), (x1, y0, z)], .018, 5)
    for k in range(8):
        z = za - .10 + (zb - za + .20) * k / 7
        m.box('plastic', (0, y0 - .008, z - .03), (x1, y0 + .010, z + .03))
    for x in (.02, .20, .38):
        m.box('gloss', (x, y0 + .012, za + .015), (x + .15, y0 + .085, za + .07))
        m.box('headlight', (x + .012, y0 + .022, za + .068), (x + .138, y0 + .075, za + .078))
    extra = Mesh()  # carga: caixa e galão, de um lado só
    extra.loft('plastic', [(-.50, y0 + .01, -.55), (-.02, y0 + .01, -.55), (-.02, y0 + .01, -1.15), (-.50, y0 + .01, -1.15)],
               [(-.47, y0 + .20, -.58), (-.05, y0 + .20, -.58), (-.05, y0 + .20, -1.12), (-.47, y0 + .20, -1.12)])
    extra.loft('caliper', [(.16, y0 + .01, -.62), (.32, y0 + .01, -.62), (.32, y0 + .01, -1.02), (.16, y0 + .01, -1.02)],
               [(.17, y0 + .24, -.66), (.31, y0 + .24, -.66), (.31, y0 + .24, -1.00), (.17, y0 + .24, -1.00)])
    for z in (-.70, -1.0):
        extra.bar('black', (-.49, y0 + .203, z), (-.03, y0 + .203, z), (0, .006, 0), (0, 0, -.035))
    c.single.tris += extra.tris
    # tomada de ar elevada, só do lado direito
    snork = Mesh()
    tube(snork, 'plastic', [(-.79, 1.06, .78), (-.835, 1.10, .74), (-.825, 1.22, .66), (-.755, 1.80, .47), (-.75, 1.93, .45)], .034, 8)
    snork.box('plastic', (-.795, 1.90, .40), (-.705, 2.0, .53))
    c.single.tris += snork.tris
    return SPARE


SPARE = None


def suv(c):
    m = c.m
    c.shell(lip=.030, grow=.062, flare='gloss')
    c.cabin(bulge=.035, sill_trim='chrome')
    c.doors_and_trim(low=.075)
    c.mirrors(size=1.08)
    c.wipers()
    c.fin(.88)
    F, B = c.front, c.back
    c.hood_lines(.64, .75, 2.02, .86)
    # luz diurna fina no alto e farol separado, embaixo, dentro do para-choque
    a = lambda l: .775 + (l - .45) * .10  # noqa: E731
    c.pad(F, .42, .98, a, lambda l: a(l) + .048, .009, 'gloss')
    c.pad(F, .43, .97, lambda l: a(l) + .012, lambda l: a(l) + .034, .016, 'headlight')
    c.pad(F, .60, .87, (.565, .595), (.700, .715), .009, 'gloss', rows=2)
    for l in (.665, .765):
        c.pad(F, l - .038, l + .038, .602, .672, .019, 'headlight', n=1)
    c.pad(F, .60, .87, (.560, .590), (.571, .601), .017, 'chrome')
    # grade hexagonal grande, com pontos cromados que somem para as pontas
    hi, lo = (lambda l: .790 - .035 * (l / .5)**2), (lambda l: .500 + .10 * max(0, l - .22) / .3)
    c.pad(F, 0, .52, lo, hi, .006, 'black', rows=3)
    for k in range(6):
        y = .528 + k * .043
        for j in range(6):
            l = .045 + j * .085 - (.0425 if k % 2 else 0)
            w = .030 - j * .0032
            if l - w > 0 and lo(l) + .012 < y and y + .02 < hi(l):
                c.pad(F, l - w, l + w, y, y + .012, .015, 'chrome', n=1)
    c.pad(F, 0, .53, hi, lambda l: hi(l) + .014, .018, 'chrome')
    c.pad(F, 0, .56, .345, .425, .007, 'black', rows=2)
    for k in range(2):
        c.pad(F, 0, .55, .365 + k * .027, .374 + k * .027, .014, 'gloss')
    c.pad(F, 0, .60, .290, .330, .020, 'chrome')
    c.plate(F, .465, .25, .040)
    # traseira: barra de luz de ponta a ponta, com as pontas em bumerangue
    c.pad(B, 0, .60, .925, .985, .009, 'gloss')
    c.pad(B, 0, .60, .944, .964, .016, 'taillight')
    c.pad(B, .58, 1.02, (.80, .93), (.985, 1.02), .010, 'gloss', rows=2)
    c.pad(B, .59, 1.01, (.944, .985), (.966, 1.007), .018, 'taillight')
    c.pad(B, .59, .92, (.812, .925), (.836, .945), .018, 'taillight')
    c.pad(B, .62, .78, (.862, .905), (.90, .935), .015, 'reverse', n=2)
    c.line(B, [(0, .655), (.58, .655), (.64, .70), (.65, .82)])
    c.line(B, [(.68, 1.0), (.68, 1.10)])
    c.plate(B, .79)
    c.pad(B, 0, .74, .38, .53, .012, 'plastic', rows=2)
    c.pad(B, 0, .50, .385, .425, .022, 'chrome')
    c.pad(B, .56, .72, .425, .475, .022, 'chrome', n=2)
    c.pad(B, .57, .71, .435, .465, .025, 'black', n=2)
    c.pad(B, .76, .92, .575, .600, .012, 'taillight', n=2)
    lip(c, .20, .012, 'paint')
    # barras do teto
    ss = [.10 + .80 * k / 8 for k in range(9)]
    pts = [add(c.roofing(s, .93), (0, .052 if 0 < k < 8 else .004, 0)) for k, s in enumerate(ss)]
    tube(m, 'chrome', pts, .015, 6)
    for k in (2, 6):
        p = c.roofing(ss[k], .93)
        m.box('gloss', (p[0] - .013, p[1] - .01, p[2] - .05), (p[0] + .013, p[1] + .05, p[2] + .05))
    c.pad(c.side, c.R0 + .10, c.F1 - .10, .315, .405, .014, 'plastic')
    c.pad(c.side, c.R0 + .10, c.F1 - .10, .392, .406, .020, 'chrome')
    return c.make_wheel(5, .715, twist=.10, fork=.15, wide=(.020, .022), hub=.21, dish=.028)


BUILD = {'city-hatch': hatch, 'family-sedan': sedan, 'double-cab': pickup, 'trail-jeep': jeep, 'urban-suv': suv}

if __name__ == '__main__':
    for name in sys.argv[1:] or BUILD:
        car = Car(name)
        if name == 'trail-jeep':  # o estepe é a mesma roda
            SPARE = car.make_wheel(8, .56, wide=(.034, .040), hub=.30, dish=.045, mat='rim-dark', pocket='black', lugs=True)
        car.write(BUILD[name](car))

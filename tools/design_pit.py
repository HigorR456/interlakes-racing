#!/usr/bin/env python3
"""Boxes: a pista estreita ao lado da reta da largada, com as barreiras, o piso e os boxes. Grava src/pit.json.

Rode da raiz do projeto, depois do design_terrain.py e antes do make_assets.py:
    python3 tools/design_pit.py

A geometria (Pit) sai só de src/track.json e das constantes abaixo; o design_track.py e o
design_barriers.py também a usam (para cortar as peças onde a pista dos boxes entra e sai e para
desviar as barreiras). Medidas em unidades do modelo; `d` é a distância desde o começo da reta
elevada e `lat` a distância do eixo da pista principal para a esquerda (o lado de dentro).

  1. Entrada: um S de raio R_IN leva a pista dos boxes de dentro do asfalto (beira esquerda junto da
     beira da pista) até correr colada ao muro da reta.
  2. Reta dos boxes, na altura do elevado, até d = BEND_AT; ali vira (R_BEND) para uma reta que
     passa rente ao bico do meio, e um arco (R_OUT) a encosta na reta da direita, tangente a ela.
  3. Altura: ELEV até a primeira curva; dali em diante, a da pista principal no ponto mais perto (a grama
     entre as duas fica no nível delas), seguindo o relevo.
  4. Barreiras dos dois lados. A da esquerda contorna o pátio dos boxes, que fica aberto para a
     pista. A que fecha a área de escape do W (`divider`) sai dela e termina no muro da pista.
  5. Em volta, a grama desce do nível dos boxes até o chão (ou até a pista e as barreiras vizinhas).
"""
import json
import math
import sys

import numpy as np

sys.path.insert(0, 'tools')
import design_barriers as db  # noqa: E402
import design_track as dt  # noqa: E402

HALF = 2.0  # meia largura do asfalto (a pista principal tem 4,5)
WALL = HALF + 0.25  # eixo das barreiras
MAIN_EDGE, MAIN_WALL = 4.5, 4.75  # beira do asfalto e eixo do muro da pista principal
R_IN = 33.0
BEND_AT, R_BEND = 87.7, 10.0
BUMP_CLEAR = 8.0  # distância do eixo da pista principal ao dos boxes no bico do meio
R_OUT = 40.0
FALL_FROM, FALL_TO = 2.0, 18.0  # depois do começo da curva: onde deixa a altura do elevado e onde alcança a da pista
# Pátio: 7 boxes (módulos do racing-kit, de 10 x 10, em escala CELL / 10)
BOXES, CELL, BOX_AT, APRON = 7, 7.0, 34.0, 3.0
YARD_GAP, YARD_R = 0.7, 3.0  # folga até a barreira em volta e raio das bocas do pátio
# Prédio dos boxes, na ordem em que o carro passa por eles: (modelo, altura da base) de baixo para cima,
# em unidades do kit. A garagem tem 5,4 m de altura e a laje do escritório fica a 3,5 m da base dele
# (GARAGE_TOP e OFFICE_ROOF em tools/make_venue.py).
OFFICE_Y, ROOF_Y = 3.189, 5.255
FIRST = [('pitsGarageClosed', 0.0), ('pitsOfficeRoof', OFFICE_Y)]
MIDDLE = [('pitsGarage', 0.0), ('pitsOffice', OFFICE_Y)]
LAST = [('pitsGarageCorner', 0.0), ('pitsOffice', OFFICE_Y), ('radarEquipment', ROOF_Y)]
# Placas (modelo billboard) na grama atrás do prédio, viradas para fora: atrás de quais boxes (1 é o
# primeiro) e a distância da parede de trás até a armação
BILLBOARDS, BILLBOARD_GAP = (2, 4, 6), 1.4
BILLBOARD_SCALE = 0.42  # a mesma de src/Stands.ts: placa de 10 x 5 m
SINK = 0.15  # quanto o prédio desce: o piso da garagem (a 0,2 da base) fica só um fio acima do pátio, sem brigar com ele
# O que o carro não atravessa em cada garagem: retângulos (x0, x1, z0, z1), no modelo. Na aberta dá para entrar.
SOLID = {
    'pitsGarageClosed': [(-10, 0, 0, 10)],
    'pitsGarage': [(-10, -9.15, 0, 10), (-0.85, 0, 0, 10), (-5.43, -4.57, 0, 0.85), (-10, 0, 9.1, 10)],
    # a esquina é chanfrada, com uma coluna solta na ponta
    'pitsGarageCorner': [(-10, 0, 3.5, 10), (-8.1, 0, 1.8, 3.5), (-6.4, 0, 0, 1.8), (-10, -9.58, 0, 0.42)],
}
HILL = 14.0  # em quanto a grama desce até o chão, onde há espaço
# Grid da largada: vagas alternadas dos dois lados da reta, a primeira do lado oposto aos boxes
GRID, GRID_FRONT, GRID_STEP, GRID_LAT = 8, 2.8, 5.6, 2.0  # quantas, frente da 1ª (do meio da peça da largada), passo e lado
GRID_CAR = 2.4  # espaço do carro na vaga, a partir da linha da frente: o maior (double-cab, 0,93 x 2,24) com uma folga
GRID_SLOT = (1.2, 1.3)  # largura e comprimento da pintura, por fora das linhas: 2/3 de um carro médio (1,95), que sobra para trás
GRID_LINE = 0.08  # espessura das linhas da vaga
GRID_SOLID = 1 / 4  # parte do comprimento com as laterais brancas; o resto é uma linha apagada, com metade da espessura
DIVIDER_Z = (114.3, 112.3)  # altura (z) da reta do divisor nas pontas esquerda e direita
G = 0.5


def direction(yaw):
    return np.array([math.sin(yaw), math.cos(yaw)])


def left(yaw):
    return np.array([math.cos(yaw), -math.sin(yaw)])


class Pit:
    def __init__(self, track):
        self.placed = db.layout(track)
        db.deck_heights(self.placed)
        self.total = sum(p['length'] for p in self.placed)
        finish = next(p for p in self.placed if p['kind'] == 'finish')
        self.yaw = finish['yaw']
        k = len(self.placed)
        while self.placed[k - 1]['high']:
            k -= 1
        first = self.placed[k]
        self.in0 = first['s0']  # começo da reta elevada (distância na pista principal)
        self.finish = (finish['s0'] + finish['length'] / 2 - self.in0) % self.total  # meio da peça da largada
        self.O, self.f, self.l = np.array([first['x'], first['z']]), direction(self.yaw), left(self.yaw)

        # S da entrada: a beira esquerda sai alinhada com a da pista; no fim, a direita encosta no muro
        lat0, lat1 = MAIN_EDGE - HALF, 5.0 + HALF
        self.lat = lat1
        a = math.acos(1 - (lat1 - lat0) / 2 / R_IN)
        s_len = 2 * R_IN * math.sin(a)
        self.in1 = self.in0 + s_len - 4.0  # o muro da reta recomeça aqui

        # depois da curva: reta tangente ao círculo em volta do bico do meio
        bump = [p for p in self.placed if p['kind'] == 'curve' and p['sign'] < 0][0]
        c = np.array([bump['x'], bump['z']]) - left(bump['yaw']) * bump['radius']
        clear = bump['radius'] + BUMP_CLEAR
        start = self.at(BEND_AT, lat1)
        centre = start + self.l * R_BEND

        def miss(yaw):
            q = centre - left(yaw) * R_BEND
            return (c - q) @ -left(yaw) - clear

        lo, hi = self.yaw + math.radians(60), self.yaw + math.radians(120)
        for _ in range(60):
            mid = (lo + hi) / 2
            if miss(mid) > 0:
                hi = mid
            else:
                lo = mid
        yaw_b = (lo + hi) / 2
        q = centre - left(yaw_b) * R_BEND

        # saída: arco tangente a essa reta e à paralela da reta da direita
        out = max((p for p in self.placed if p['kind'] == 'straight' and 90 < math.degrees(p['yaw']) < 180),
                  key=lambda p: p['x'])
        m = np.array([out['x'], out['z']]) + left(out['yaw']) * lat0
        fb, fo = direction(yaw_b), direction(out['yaw'])
        u, v = np.linalg.solve(np.stack([fb, -fo], 1), m - q)
        turn = out['yaw'] - yaw_b
        t = R_OUT * math.tan(turn / 2)
        self.segs = [('arc', R_IN, a), ('arc', R_IN, -a), ('line', BEND_AT - s_len), ('arc', R_BEND, yaw_b - self.yaw),
                     ('line', u - t), ('arc', R_OUT, turn)]
        self.out1 = out['s0'] + v + t  # fim da pista dos boxes, na pista principal
        assert u > t, 'a saída dos boxes não cabe'

        self.samples = self._walk(self.at(0, lat0))
        self.length = self.samples[-1][3]
        lens = np.cumsum([0] + [s[1] * abs(s[2]) if s[0] == 'arc' else s[1] for s in self.segs])
        self.bend0, self.bend1 = lens[3], lens[4]
        main = [(*db.point_on(p, w), p['s0'] + w, db.height_at(p, w)) for p in self.placed
                for w in np.arange(0, p['length'], 0.25)]
        self.main = np.array(main)
        # a barreira da direita termina onde encontra a beira da pista principal
        self.out0, self.gore = None, None
        for x, z, yaw, s in self.samples:
            if s < self.length - 60:
                continue
            p = np.array([x, z]) - left(yaw) * WALL
            lat, sm = self.main_lat(p)
            if lat < 5.1:
                self.out0, self.gore = sm, s
                break
        self.right = [self.side(s, -WALL) for s in self._steps(self.bend0, self.gore)]
        self.left_line = self._left_line()
        self.divider = self._divider()
        self._heights()

    def at(self, d, lat):
        return self.O + self.f * d + self.l * lat

    def _heights(self):
        """Altura da pista dos boxes a cada 0,5, alisada para a descida não ter quinas."""
        S = np.arange(-20, self.length + 20, 0.5)
        near = []
        for s in np.clip(S, 0, self.length):
            p = np.array(self.side(s, -WALL))
            near.append(self.main[((self.main[:, :2] - p) ** 2).sum(1).argmin(), 4])
        a, b = self.bend0 + FALL_FROM, self.bend0 + FALL_TO
        h = np.where(S < a, db.ELEV, np.array(near))
        mid = (S >= a) & (S < b)
        h[mid] = np.interp(S[mid], [a, b], [db.ELEV, float(np.interp(b, S, near))])
        h = np.minimum.accumulate(h)
        k = np.exp(-(np.arange(-24, 25) * 0.5 / 4.0) ** 2 / 2)
        self.s_h, self.h = S, np.convolve(np.pad(h, 24, 'edge'), k / k.sum(), 'valid')

    def height(self, s):
        """Altura do piso acima do chão na distância s da pista dos boxes, onde não há relevo."""
        return np.interp(s, self.s_h, self.h)

    def level(self, s):
        """Quanto o piso ignora o relevo (1 a 0): plano no elevado, em cima do relevo depois da curva."""
        t = np.clip((np.asarray(s) - self.bend0 - FALL_FROM) / (FALL_TO - FALL_FROM), 0, 1)
        return (1 + np.cos(math.pi * t)) / 2

    def grid(self):
        """Centro do carro em cada vaga do grid, da primeira para a última."""
        d = self.finish + GRID_FRONT - GRID_CAR / 2
        return [self.at(d - GRID_STEP * i, GRID_LAT * (1 if i % 2 else -1)) for i in range(GRID)]

    def _walk(self, p):
        out, yaw, s = [], self.yaw, 0.0
        for seg in self.segs:
            length = seg[1] * abs(seg[2]) if seg[0] == 'arc' else seg[1]
            n = max(1, math.ceil(length / 0.25))
            p0, yaw0 = p, yaw
            for j in range(n + 1):
                u = length * j / n
                if seg[0] == 'arc':
                    sg = 1 if seg[2] > 0 else -1
                    yaw = yaw0 + sg * u / seg[1]
                    p = p0 + (left(yaw0) - left(yaw)) * sg * seg[1]
                else:
                    p = p0 + direction(yaw0) * u
                if j or not out:
                    out.append((float(p[0]), float(p[1]), yaw, s + u))
            s += length
        return out

    @staticmethod
    def _steps(a, b, ds=0.5):
        return np.linspace(a, b, max(2, math.ceil((b - a) / ds) + 1))

    def point(self, s):
        A = np.array(self.samples)
        return tuple(float(np.interp(s, A[:, 3], A[:, k])) for k in range(3))

    def side(self, s, lat):
        x, z, yaw = self.point(s)
        p = np.array([x, z]) + left(yaw) * lat
        return float(p[0]), float(p[1])

    def main_lat(self, p):
        k = ((self.main[:, :2] - p) ** 2).sum(1).argmin()
        x, z, yaw, s, _ = self.main[k]
        return float((p - (x, z)) @ left(yaw)), float(s)

    def _left_line(self):
        """Barreira da esquerda: acompanha a pista e contorna o pátio dos boxes."""
        near, back = self.lat + WALL, self.lat + HALF + APRON + CELL + YARD_GAP
        self.yard = (BOX_AT - YARD_GAP, BOX_AT + BOXES * CELL + YARD_GAP, near, back)
        d0, d1 = self.yard[:2]
        corners = [self.at(d0 - 8, near), self.at(d0, near), self.at(d0, back), self.at(d1, back), self.at(d1, near),
                   self.at(d1 + 8, near)]
        yard = db.fillet_polyline([tuple(c) for c in corners], [0, YARD_R, 1.5, 1.5, YARD_R, 0])[1:-1]
        s_of = self.bend0 - BEND_AT  # na reta dos boxes, s = d + s_of
        line = [self.side(s, WALL) for s in self._steps(0, d0 - YARD_R + s_of)]
        line += yard[1:-1] if len(yard) > 2 else yard
        return line + [self.side(s, WALL) for s in self._steps(d1 + YARD_R + s_of, self.length)]

    def _divider(self):
        """Barreira entre a área de escape do W e os boxes: sai da barreira da esquerda e segue até o muro da pista."""
        W = [p for p in self.placed if p['s0'] > self.out1 and p['kind'] == 'curve' and p['sign'] < 0][0]
        J = np.array([W['x'], W['z']]) + left(W['yaw']) * MAIN_WALL
        back = -direction(W['yaw'])
        # o começo: onde a barreira da esquerda passa ~8 acima da reta do divisor, na direção dela
        zl, zr = DIVIDER_Z
        s0 = next(s for _, _, _, s in self.samples if self.side(s, WALL)[1] > zl - 9.0)
        A, yaw = np.array(self.side(s0, WALL)), self.point(s0)[2]
        slope = (zr - zl) / 50.0
        line_z = lambda x: zl + slope * (x - 60.0)  # noqa: E731

        def hit(p, d):
            t = (line_z(p[0]) - p[1]) / (d[1] - slope * d[0])
            return p + d * t
        V1 = hit(A, direction(yaw))
        V2 = hit(J, -back)
        self.J_s = W['s0']
        self.div0 = s0
        t1 = 0.97 * float(np.hypot(*(V1 - A)))
        t2 = 0.97 * float(np.hypot(*(V2 - J)))
        return db.fillet_polyline([tuple(A), tuple(V1), tuple(V2), tuple(J)], [0, t1, t2, 0], math.radians(4))

    def lines(self):
        return [self.left_line, self.right, self.divider]

    def main_side(self, a, b, lat):
        """Pontos ao lado da pista principal, de s = a até b (o laço pode dar a volta)."""
        n = math.ceil(((b - a) % self.total) / 1.0)
        out = []
        for s in [a + ((b - a) % self.total) * j / n for j in range(n + 1)]:
            k = np.abs(self.main[:, 3] - s % self.total).argmin()
            x, z, yaw = self.main[k, :3]
            out.append(tuple((np.array([x, z]) + left(yaw) * lat).tolist()))
        return out

    def infield(self, lat):
        """Polígono de tudo o que fica entre as barreiras novas e a pista (a pista dos boxes inclusive)."""
        cut = min(range(len(self.left_line)), key=lambda i: math.dist(self.left_line[i], self.divider[0]))
        bend = self.in0 + BEND_AT
        return (self.main_side(self.in0, bend, lat) + self.right + self.main_side(self.out0, self.J_s, lat)
                + self.divider[::-1] + self.left_line[:cut + 1][::-1])

    def drop(self, line):
        """Tira de uma barreira antiga o que cai dentro da área dos boxes."""
        P = np.array(line)
        d = signed(P[:, 0], P[:, 1], self.infield(MAIN_WALL))
        # um pedaço que só corre rente à barreira nova é sobra: ela já faz o papel dele
        return [pc for pc in db.split_where(line, list(d < 1.2))
                if signed(*np.array(pc).T, self.infield(MAIN_WALL)).max() > 4.0]


def signed(X, Z, poly):
    from design_terrain import signed_dist
    return signed_dist(X, Z, poly)


def line_dist(X, Z, line):
    """Distância à linha e o índice (fracionário arredondado) do ponto mais perto."""
    P = np.array(line)
    best, at = np.full(X.shape, np.inf), np.zeros(X.shape, int)
    for i in range(len(P)):
        d = np.hypot(X - P[i, 0], Z - P[i, 1])
        m = d < best
        best[m], at[m] = d[m], i
    return best, at


def terrain_fn():
    t = json.load(open('src/terrain.json'))
    H = np.array(t['h'])

    def at(X, Z):
        fx, fz = (np.asarray(X, float) - t['x0']) / t['step'], (np.asarray(Z, float) - t['z0']) / t['step']
        ok = (fx > 0) & (fz > 0) & (fx < H.shape[1] - 1) & (fz < H.shape[0] - 1)
        fx, fz = np.clip(fx, 0, H.shape[1] - 1.001), np.clip(fz, 0, H.shape[0] - 1.001)
        ix, iz = fx.astype(int), fz.astype(int)
        u, v = fx - ix, fz - iz
        h = (H[iz, ix] * (1 - u) + H[iz, ix + 1] * u) * (1 - v) + (H[iz + 1, ix] * (1 - u) + H[iz + 1, ix + 1] * u) * v
        return np.where(ok, h, 0.0)
    return at


def main():
    track = json.load(open('src/track.json'))
    pit = Pit(track)
    terr = terrain_fn()
    B = json.load(open('src/barriers.json'))
    walls = [[(p[0], p[1], p[2]) for p in w] for w in B['walls']]
    A = np.array(pit.samples)

    def deck(X, Z, s):
        """Altura do piso acima do chão (o relevo é somado depois): plano na altura do elevado, e o
        relevo aparece aos poucos na descida."""
        return pit.height(s) - terr(X, Z) * pit.level(s)

    # barreira do bico de baixo: sai do muro da pista e termina na da direita dos boxes
    R = np.array(pit.right)
    corner = None
    for w in walls:
        for v in (w, w[::-1]):
            d = np.hypot(R[:, 0] - v[-1][0], R[:, 1] - v[-1][1])
            lat, s = pit.main_lat(np.array(v[0][:2]))
            if d.min() < 0.6 and abs(lat - MAIN_WALL) < 0.4 and s < pit.out0 and 5 < d.argmin():
                corner, hit, s_c = v, int(d.argmin()), s
    assert corner, 'falta a barreira entre o bico de baixo e a pista dos boxes'
    pocket = (pit.right[:hit + 1] + [p[:2] for p in corner[::-1]]
              + pit.main_side(pit.in0 + BEND_AT, s_c, MAIN_WALL)[::-1])

    # ---------------------------------------------------------------- piso e grama
    inner = pit.infield(3.4)
    lo = np.min(inner + pocket, 0) - 3
    hi = np.max(inner + pocket, 0) + 3
    xs, zs = np.arange(math.floor(lo[0]), hi[0], G), np.arange(math.floor(lo[1]), hi[1], G)
    X, Z = np.meshgrid(xs, zs)
    mask = (signed(X, Z, inner) < 0.3) | (signed(X, Z, pocket) < 0.3)
    lane_d, k = line_dist(X, Z, [p[:2] for p in pit.samples])
    s = A[k, 3]
    d0, d1, near, back = pit.yard
    yard = [tuple(pit.at(d, lat)) for d, lat in ((d0, pit.lat), (d1, pit.lat), (d1, back), (d0, back))]
    yard_d = signed(X, Z, yard)
    shoulder = np.where(signed(X, Z, pocket) < 0, 1.0, 0.5)  # quanto a grama segue plana depois da barreira
    on = np.maximum(0, np.minimum(lane_d - WALL - shoulder, yard_d - 0.5))
    # fora do asfalto, a altura é a média das partes da pista dos boxes e do pátio, as mais perto valendo mais
    den = 1 / np.maximum(yard_d, 0.05) ** 3 * 8
    num, flat = den * db.ELEV, den
    for x, z, _, si in pit.samples[::4]:
        w = 1 / np.maximum(np.hypot(X - x, Z - z) - WALL, 0.05) ** 3
        num, flat, den = num + w * pit.height(si), flat + w * pit.level(si), den + w
    inside = num / den - terr(X, Z) * flat / den
    h_pit = np.where(on <= 0, deck(X, Z, np.where(yard_d < lane_d - WALL, 0.0, s)), inside)
    M = pit.main
    md, mk = line_dist(X, Z, M[:, :2])
    w_pit = 1 / np.maximum(on, 0.05) ** 2
    num, den = w_pit * h_pit, w_pit
    for dist, h in ((np.maximum(md - 5.0, 0), M[mk, 4]), (np.maximum(HILL - on, 0), 0.0),
                    (line_dist(X, Z, db.dense(pit.divider, 0.5))[0], 0.0)):
        w = 1 / np.maximum(dist, 0.05) ** 2
        num, den = num + w * h, den + w
    cp = [(a[0] + (b[0] - a[0]) * j / 8, a[1] + (b[1] - a[1]) * j / 8, a[2] + (b[2] - a[2]) * j / 8)
          for a, b in zip(corner, corner[1:]) for j in range(8)]
    cd, ck = line_dist(X, Z, [p[:2] for p in cp])
    w = 1 / np.maximum(cd, 0.05) ** 2
    num, den = num + w * np.array(cp)[ck, 2], den + w
    H = np.where(on <= 0, h_pit, num / den)
    H = np.where((on > 0) & (on >= HILL), 0.0, H)
    # no canto estreito onde o divisor sai da barreira da esquerda, a grama fica no chão e sobe aos poucos
    t = np.clip((np.hypot(X - pit.divider[0][0], Z - pit.divider[0][1]) - 3.0) / 13.0, 0, 1)
    to_left = (X - A[k, 0]) * np.cos(A[k, 2]) - (Z - A[k, 1]) * np.sin(A[k, 2])
    H = np.where((to_left > HALF) & (yard_d > 0), H * t * t * (3 - 2 * t), H)
    # embaixo da beira da pista principal o piso entra um pouco abaixo do dela
    under = md < 5.0
    H = np.where(under, M[mk, 4] - np.where(md < 4.3, 0.04, 0.01), H)
    H = np.where(H < 0.004, 0.0, H)
    mask &= db.dilate(mask & (H > 0), 3)
    rows = []
    for iz in range(len(zs)):
        cols = np.nonzero(mask[iz])[0]
        run = []
        for c in list(cols) + [None]:
            if run and (c is None or c != run[-1] + 1):
                rows.append([iz, int(run[0]), [round(float(H[iz, j]), 3) for j in run]])
                run = []
            if c is not None:
                run.append(int(c))

    # ---------------------------------------------------------------- barreiras, com a altura do piso
    def on_lane(pts):
        P = np.array(pts)
        _, i = line_dist(P[:, 0], P[:, 1], [p[:2] for p in pit.samples])
        yd = signed(P[:, 0], P[:, 1], yard)
        ld = line_dist(P[:, 0], P[:, 1], [p[:2] for p in pit.samples])[0]
        return deck(P[:, 0], P[:, 1], np.where(yd < ld - WALL, 0.0, A[i, 3]))

    out_walls = []
    for line in (pit.left_line, pit.right):
        pts = db.dense(line, 0.5)
        out_walls.append([[round(x, 3), round(z, 3), round(max(0.0, float(h)), 3)] for (x, z), h in zip(pts, on_lane(pts))])
    out_walls.append([[round(x, 3), round(z, 3), 0.0] for x, z in db.dense(pit.divider, 0.5)])
    # ponta arredondada do muro da reta, onde a entrada dos boxes se separa dela
    tip = pit.in1 - pit.in0
    out_walls.append([[*(round(float(v), 3) for v in pit.at(tip - e, MAIN_WALL)), db.ELEV] for e in (0.8, -0.05)])

    # ---------------------------------------------------------------- boxes, portão e células sem árvores
    # a frente do modelo é -z e ele vai de x = 0 a -10: virado para a pista, x negativo é para a frente do carro
    front = pit.lat + HALF + APRON
    stacks = [FIRST] + [MIDDLE] * (BOXES - 2) + [LAST]
    row = [{'at': [round(float(v), 3) for v in pit.at(BOX_AT + CELL * i, front)], 'models': stack,
            'solid': SOLID[stack[0][0]]} for i, stack in enumerate(stacks)]
    # a armação da placa vai de x = -8,724 a 0 e de z = 0 (a placa, do lado de fora) a 4,362, em unidades do kit
    k_b, boards = BILLBOARD_SCALE, []
    for n in BILLBOARDS:
        mid, lat_b = BOX_AT + CELL * (n - 0.5), front + CELL + BILLBOARD_GAP + 4.362 * k_b
        feet = np.array([pit.at(mid + d * 4.362 * k_b, lat_b - z * k_b) for d in (-1, 1) for z in (0, 4.362)])
        ground = min(float(H[round((z - zs[0]) / G), round((x - xs[0]) / G)] + terr(x, z)) for x, z in feet)
        boards.append([round(float(v), 3) for v in (*pit.at(mid + 4.362 * k_b, lat_b), ground)])
    clear = set()
    for iz, ix0, hs in rows:
        for j, h in enumerate(hs):
            if h > 0.05 or lane_d[iz, ix0 + j] < 5:
                clear.add((int(math.floor(xs[ix0 + j] / db.CELL)), int(math.floor(zs[iz] / db.CELL))))
    gx, gz, gyaw = pit.point(pit.bend1 + 12)
    grass = np.minimum(signed(X, Z, inner), signed(X, Z, pocket)) < 0.05
    data = {
        'comment': 'Gerado por tools/design_pit.py. Lido por src/Track.ts e tools/make_assets.py. lane: eixo da pista dos '
                   'boxes (x, z). grid: centro do carro em cada vaga da largada, a primeira é a do jogador. yard: pátio pavimentado (polígono). walls: barreiras (x, z, altura do piso acima do '
                   'chão). boxes: o prédio, com o giro e a escala dos modelos; em row, a origem de cada box, os modelos '
                   'empilhados nele (nome, altura da base) e o que o carro não atravessa (x0, x1, z0, z1, no modelo). billboards: placas atrás dele (x, z, altura do chão mais baixo sob os pés). gate: portão no fim dos boxes; skip: trecho da '
                   'pista principal que eles pulam. reach: até onde a linha de chegada vai para a esquerda. '
                   'terrain: piso e grama em volta, como em src/barriers.json; hidden: nós dele do lado de fora das '
                   'barreiras, que o modelo não usa.',
        'grid': [[round(float(v), 3) for v in p] for p in pit.grid()],
        'halfWidth': HALF,
        'reach': round(float(back), 3),
        'gate': {'x': round(gx, 3), 'z': round(gz, 3), 'yaw': round(gyaw, 5)},
        'skip': [round(pit.in0, 3), round(pit.out1, 3)],
        'lane': [[round(p[0], 3), round(p[1], 3)] for p in pit.samples[::4] + pit.samples[-1:]],
        'yard': [[round(float(v), 3) for v in p] for p in yard],
        'boxes': {'yaw': round(pit.yaw + math.pi / 2, 5), 'scale': CELL / 10,
                  'height': round(db.ELEV - SINK * CELL / 10, 3), 'row': row},
        'billboards': {'yaw': round(pit.yaw - math.pi / 2, 5), 'scale': BILLBOARD_SCALE, 'at': boards},
        'clearCells': sorted(clear),
        'walls': out_walls,
        'hidden': [[int(ix), int(iz)] for iz, ix in np.argwhere(mask & ~grass)],
        'terrain': {'x0': float(xs[0]), 'z0': float(zs[0]), 'step': G, 'rows': rows},
    }
    with open('src/pit.json', 'w') as f:
        f.write('{\n' + ',\n'.join(f'  {json.dumps(k)}: ' + (json.dumps(v, ensure_ascii=False) if k != 'terrain' else
                json.dumps(v).replace(']], [', ']],\n    [')) for k, v in data.items()) + '\n}\n')
    print(f'// pista dos boxes: {pit.length:.0f} de comprimento; sai em s {pit.in0:.1f}, volta em s {pit.out0:.1f} a {pit.out1:.1f}')
    g = deck(A[:, 0], A[:, 1], A[:, 3]) + terr(A[:, 0], A[:, 1])
    print(f'// inclinação máxima dela: {np.abs(np.diff(g) / np.diff(A[:, 3])).max() * 100:.0f}%; '
          f'folga do divisor até a pista: {min(math.dist(p, q[:2]) for p in pit.divider[:-2] for q in M[::4]):.1f}')
    print(f'// {len(row)} boxes; src/pit.json gravado')

    # conferência
    from PIL import Image, ImageDraw
    k_ = 8
    im = Image.new('RGB', (int((hi[0] - lo[0]) * k_), int((hi[1] - lo[1]) * k_)), (60, 150, 110))
    dr = ImageDraw.Draw(im)
    px = lambda p: ((p[0] - lo[0]) * k_, (p[1] - lo[1]) * k_)  # noqa: E731
    for iz, ix0, hs in rows:
        for j, h in enumerate(hs):
            x, y = px((xs[ix0 + j], zs[iz]))
            c = int(40 + 70 * h)
            dr.rectangle((x - 2, y - 2, x + 1, y + 1), fill=(c, 120, 90))
    for sgn in (-1, 1):
        dr.line([px(p) for p in [pit.side(v, sgn * HALF) for v in np.arange(0, pit.length, 0.5)]], fill=(255, 255, 255), width=2)
        dr.line([px(np.array(M[i, :2]) + left(M[i, 2]) * 4.5 * sgn) for i in range(len(M))], fill=(255, 255, 255), width=2)
    for w in walls:
        dr.line([px(p) for p in w], fill=(255, 160, 220), width=3)
    for w in out_walls:
        dr.line([px(p) for p in w], fill=(255, 0, 220), width=4)
    dr.polygon([px(p) for p in yard], outline=(255, 220, 0))
    im.save('tools/pit_overlay.png')
    print('// tools/pit_overlay.png gravado')


if __name__ == '__main__':
    main()

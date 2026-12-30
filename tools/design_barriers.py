#!/usr/bin/env python3
"""Áreas de escape: lê os prints anotados da pista vista de cima e grava src/barriers.json.

Rode da raiz do projeto, depois do design_track.py:
    python3 tools/design_barriers.py [print1.png print2.png ...]

Cada print (padrão: SKETCHES, aplicados em ordem) é o jogo visto de cima, com riscos por cima. O
que cada cor quer dizer muda de print para print (ver SKETCHES); nos dois primeiros:
  amarelo   o que sai: muro da pista (a lateral fica aberta para a grama) ou barreira já existente
  vermelho  barreiras novas (as antigas que ele cobre são trocadas por ele); sobre o muro da pista,
            o muro volta
No terceiro, amarelo tira barreiras, laranja põe barreiras e a área fechada pelo risco magenta vira
chão elevado; no quarto, vermelho sobre o muro da pista tira o muro; no quinto,
amarelo tira barreiras e vermelho põe barreiras (sem mexer nos muros da pista). Barreiras que os prints não
resolvem bem ficam em EXTRA_LINES (à mão, em unidades do modelo).

Como funciona
  0. Os prints são do traçado antes do STRETCH do design_track.py: os passos 1 a 3 e a leitura das
     zebras usam aquele traçado, e o resultado é levado para o de hoje (classe Warp), acompanhando
     a pista: lados abertos e zebras pela distância ao longo dela, barreiras e áreas pela posição.
  1. Acha a escala e o deslocamento de cada print casando o eixo da pista com o asfalto escuro da
     imagem.
  2. Para cada peça da pista (como o src/Track.ts as monta: retas de ~10, módulos de curva de
     7,5°) e cada lado, vê se o risco amarelo cobre o muro num trecho de pelo menos ~4 de pista.
     Peças do elevado e a largada não abrem; as rampas abrem (a grama ao lado sobe junto).
  3. Os riscos vermelhos viram linhas (afinamento e grafo dos pixels). No fim, todas as barreiras
     são cortadas onde encostam na pista, simplificadas em retas e arredondadas nas dobras com
     arcos (raio até R_MAX). A ponta que chega na pista vira uma reta que encontra a linha do muro
     e uma curva aberta (raio até R_JOIN) que termina tangente ao muro que ficou, sem degrau: vista
     do muro, a barreira continua reta na direção dele e só depois abre em curva. Se essa emenda
     cortar a pista, tenta de novo sem pular vértices e com curvas menores. A ponta que chega em
     outra barreira encosta nela (em T), sem ir até o muro.
  4. Um preenchimento a partir da pista, barrado pelos muros, acha as áreas de escape; as células
     da grade de decoração que caem nelas ficam sem árvores.
  5. Ao lado das rampas a grama sobe com a pista: a altura de cada ponto da área de escape é a
     média (pelo inverso da distância) da altura da beira aberta da pista que encosta nela. Embaixo
     da beira aberta a grama entra um pouco sob o asfalto, para não sobrar fresta.
  6. A área do risco 'raise' (fora da pista, além dos muros e barreiras, até a beira do mapa) sobe
     com a pista mais próxima; onde termina no meio do mapa, desce suave até o chão. Só visual.
  3b. Zebras: cada risco vermelho de KERB_SKETCH vira uma zebra (lado, começo e fim). Onde ela passa,
     o muro da pista sai (vira barreira na mesma linha) e toda barreira perto demais se afasta,
     em curva suave que começa KERB_LEAD antes e volta depois, para a zebra caber do lado de fora.
  7. Cada barreira leva, a cada ponto, a altura da grama mais alta dos dois lados (e, na emenda com
     a beira aberta da pista, a altura do piso), e fica por cima dela numa base de concreto.

Saídas
  - src/barriers.json, lido por src/Track.ts e tools/make_assets.py (rode o make_assets.py depois)
  - tools/escape_overlay.jpg: o resultado visto de cima (azul: lado aberto; branco: muros da pista;
    rosa: barreiras; vermelho: zebras; verde claro: área de escape, mais rosada onde a grama é mais alta; laranja: chão
    elevado fora da pista)
  Para testes: FIT_CACHE=arquivo.json guarda o encaixe dos prints (a busca leva um minuto cada).
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, 'tools')
import design_track as dt  # noqa: E402,F401

if __name__ == '__main__':
    sys.modules['design_barriers'] = sys.modules['__main__']  # design_pit usa este módulo

# Cada print e o que cada cor quer dizer nele (aplicados em ordem):
#   open     risco sobre o muro da pista: o lado fica sem muro
#   close    risco sobre o muro da pista: o muro volta
#   remove   barreiras perto do risco saem
#   add      o risco vira barreira nova (as antigas que ele cobre saem)
#   raise    área fechada pelo risco: o chão fora da pista sobe com ela (acompanha a rampa)
SKETCHES = [
    ('tools/escape_sketch.webp', {'open': 'yellow', 'remove': 'yellow', 'add': 'red', 'close': 'red'}),
    ('tools/escape_sketch2.webp', {'open': 'yellow', 'remove': 'yellow', 'add': 'red', 'close': 'red'}),
    ('tools/escape_sketch3.webp', {'remove': 'yellow', 'add': 'orange', 'raise': 'magenta'}),
    ('tools/escape_sketch4.webp', {'open': 'red'}),
    ('tools/escape_sketch5.webp', {'remove': 'yellow', 'add': 'red'}),
]

# Zebras: print com riscos vermelhos ao lado da pista (só dizem o lado, o começo e o fim de cada uma)
KERB_SKETCH = 'tools/kerb_sketch.webp'
KERB_EDGE = 4.5  # beira do asfalto (onde começava o muro da pista)
GRASS_FLAT = 5.5  # até esta distância do eixo a grama ao lado da rampa fica na altura da pista
KERB_W = 0.6  # largura da zebra, para fora da beira do asfalto
KERB_LAWN = 0.6  # faixa de grama ao lado dela
KERB_GAP = 0.45  # folga entre essa faixa e a barreira (a base de concreto dela é 0,25 mais larga de cada lado)
KERB_LEAD = 8.0  # a barreira começa a se afastar este tanto antes da zebra (e volta depois dela)
KERB_LEAD_MIN = 6.0  # se o muro que fica não deixa tanto, a zebra começa (ou termina) mais para dentro


def kerb_mask(img):
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    return (r > 200) & (g < 140) & (b < 80)


# Barreiras feitas à mão (unidades do modelo), somadas às dos prints antes da limpeza. Cada item é
# um ponto (x, z) ou um trecho que acompanha a pista: ('track', lado, s inicial, s final, lateral).
EXTRA_LINES = [
    # contorna por fora o bico de baixo do lóbulo de cima e encontra a reta laranja do print 3
    [('track', -1, 469.0, 476.0, -7.0), (109.5, 90.2)],
]


def color_mask(img, name):
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    if name == 'yellow':
        return (r > 200) & (g > 190) & (b < 90)
    if name == 'red':
        return (r > 180) & (g < 80) & (b < 80)
    if name == 'orange':
        return (r > 220) & (g > 70) & (g < 150) & (b < 60)
    if name == 'magenta':
        return (r > 140) & (g < 60) & (b > 70) & (b < 130)
    raise ValueError(name)


PIECE_LEN = 10.0  # mesmo valor de src/Track.ts
STEP = 7.5
WALL_X = 4.75  # eixo do muro da pista
CELL = 9.99  # célula da grade de decoração (CELL_RAW em src/Track.ts)
FINISH_LEN = 10.0
ELEV = 3.0  # altura do elevado (ELEV em src/Track.ts)


# --------------------------------------------------------------------------- pista

def layout(track):
    """Peças posicionadas como em layoutPieces() de src/Track.ts, com a distância s0 desde a largada."""
    x, z, yaw = track['start']['x'], track['start']['z'], math.radians(track['start']['yaw'])
    out = []
    s = 0.0
    for p in track['pieces']:
        raised = bool(p.get('high') or p.get('slope'))
        if p['piece'] == 'curve':
            sign = 1 if p['turn'] > 0 else -1
            n = dt.modules(p['turn'])
            a = math.radians(abs(p['turn'])) / n
            for _ in range(n):
                out.append(dict(kind='curve', x=x, z=z, yaw=yaw, length=p['radius'] * a, radius=p['radius'],
                                sign=sign, angle=a, raised=raised, s0=s, slope=p.get('slope'),
                                high=bool(p.get('high')) and not p.get('slope')))
                cx, cz = x + sign * p['radius'] * math.cos(yaw), z - sign * p['radius'] * math.sin(yaw)
                yaw += sign * a
                x, z = cx - sign * p['radius'] * math.cos(yaw), cz + sign * p['radius'] * math.sin(yaw)
                s += p['radius'] * a
            continue
        length = p['length'] if p['piece'] == 'straight' else FINISH_LEN
        count = max(1, round(length / PIECE_LEN)) if p['piece'] == 'straight' else 1
        each = length / count
        for _ in range(count):
            out.append(dict(kind=p['piece'], x=x, z=z, yaw=yaw, length=each, radius=0, sign=0, angle=0,
                            raised=raised, s0=s, slope=p.get('slope'),
                            high=bool(p.get('high')) and not p.get('slope')))
            x += math.sin(yaw) * each
            z += math.cos(yaw) * each
            s += each
    return out


def point_on(p, u):
    """(x, z, yaw) a uma distância u da entrada da peça."""
    if p['kind'] == 'curve':
        R, sign = p['radius'], p['sign']
        cx, cz = p['x'] + sign * R * math.cos(p['yaw']), p['z'] - sign * R * math.sin(p['yaw'])
        yaw = p['yaw'] + sign * u / R
        return cx - sign * R * math.cos(yaw), cz + sign * R * math.sin(yaw), yaw
    return p['x'] + math.sin(p['yaw']) * u, p['z'] + math.cos(p['yaw']) * u, p['yaw']


def lateral(x, z, yaw, d):
    """Ponto a uma distância d para o lado +X local (esquerda de quem dirige)."""
    return x + math.cos(yaw) * d, z - math.sin(yaw) * d


def elements(pieces):
    """Comprimento de cada curva e de cada reta entre elas (rampas, módulos e largada à parte), a partir
    da primeira curva depois da largada, e a distância da largada até ela."""
    out = []
    k = next(i for i, p in enumerate(pieces) if p['piece'] == 'curve')
    for p in pieces[k:] + pieces[:k]:
        kind = (p['piece'], p['turn'] > 0) if p['piece'] == 'curve' else ('straight',)
        length = dt.piece_len(p)
        if out and out[-1][0] == kind:
            out[-1][1] += length
        else:
            out.append([kind, length])
    return out, sum(dt.piece_len(p) for p in pieces[:k])


class Warp:
    """Leva pontos e distâncias de um traçado para outro com a mesma sequência de curvas e retas.

    Perto da pista o ponto mantém a distância até ela; longe, segue a média dos trechos em volta."""

    END = 0.4  # fração da reta mais curta que não estica, em cada ponta

    def __init__(self, src, dst):
        (ea, self.a0), (eb, self.b0) = elements(src['pieces']), elements(dst['pieces'])
        assert [e[0] for e in ea] == [e[0] for e in eb], 'os dois traçados têm de ter as mesmas curvas'
        # nas retas só o meio estica: perto das pontas (END de cada lado) as medidas ficam iguais, para
        # zebras e barreiras não se afastarem das curvas
        self.sa, self.sb = [0.0], [0.0]
        for (kind, la), (_, lb) in zip(ea, eb):
            a0, b0 = self.sa[-1], self.sb[-1]
            if kind[0] == 'straight':
                k = self.END * min(la, lb)
                self.sa += [a0 + k, a0 + la - k]
                self.sb += [b0 + k, b0 + lb - k]
            self.sa.append(a0 + la)
            self.sb.append(b0 + lb)
        pa, pb = layout(src), layout(dst)
        A, B = [], []
        for s in np.arange(0.0, self.sa[-1], 1.0):
            A.append(self._at(pa, s))
            B.append(self._at(pb, float(self.s(s))))
        self.A, self.B = np.array(A), np.array(B)
        turn = self.B[:, 2] - self.A[:, 2]
        self.cos, self.sin = np.cos(turn), np.sin(turn)

    @staticmethod
    def _at(placed, s):
        p = next((q for q in placed if q['s0'] <= s < q['s0'] + q['length']), placed[-1])
        return point_on(p, s - p['s0'])

    def s(self, s):
        return (np.interp((s - self.a0) % self.sa[-1], self.sa, self.sb) + self.b0) % self.sb[-1]

    def points(self, pts):
        """Pontos (N x 2) levados para o outro traçado."""
        pts = np.asarray(pts, float).reshape(-1, 2)
        out = np.empty_like(pts)
        for i in range(0, len(pts), 2000):
            q = pts[i:i + 2000]
            dx = q[:, None, 0] - self.A[None, :, 0]
            dz = q[:, None, 1] - self.A[None, :, 1]
            w = 1.0 / (dx * dx + dz * dz + 0.25) ** 2
            w /= w.sum(1, keepdims=True)
            out[i:i + 2000, 0] = (w * (self.B[:, 0] + dx * self.cos + dz * self.sin)).sum(1)
            out[i:i + 2000, 1] = (w * (self.B[:, 1] - dx * self.sin + dz * self.cos)).sum(1)
        return out

    def grid(self, xs, zs, every=4):
        """O mesmo para uma grade inteira (calculado de `every` em `every` pontos e interpolado)."""
        ix = np.unique(np.append(np.arange(0, len(xs), every), len(xs) - 1))
        iz = np.unique(np.append(np.arange(0, len(zs), every), len(zs) - 1))
        gx, gz = np.meshgrid(xs[ix], zs[iz])
        p = self.points(np.stack([gx.ravel(), gz.ravel()], 1)).reshape(len(iz), len(ix), 2)
        res = []
        for k in (0, 1):
            m = np.array([np.interp(np.arange(len(xs)), ix, row) for row in p[..., k]])
            res.append(np.array([np.interp(np.arange(len(zs)), iz, col) for col in m.T]).T)
        return res


def sketch_track():
    """O traçado em que os prints anotados foram feitos."""
    return dt.track_data(*dt.design(False)[1:])


# --------------------------------------------------------------------------- imagem

def fit_image(img, P):
    """Escala e deslocamento (unidades do modelo -> pixels) casando o eixo P com o asfalto."""
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    dark = (abs(r - g) < 12) & (abs(g - b) < 14) & (r < 90) & (r > 30)
    h, w = dark.shape
    dark[:int(h * 0.12), :int(w * 0.24)] = False  # cronômetro
    dark[int(h * 0.93):, :] = False  # dica de controles
    ys, xs = np.nonzero(dark)
    Q = np.stack([xs, ys], 1).astype(float)[::3]
    # busca grossa: escala e deslocamento que põem mais pontos do eixo sobre o asfalto
    near = dark.copy()
    for _ in range(3):
        near[1:] |= near[:-1].copy()
        near[:-1] |= near[1:].copy()
        near[:, 1:] |= near[:, :-1].copy()
        near[:, :-1] |= near[:, 1:].copy()
    Ps = P[::4]
    pc = Ps.mean(0)
    qc = np.array([xs.mean(), ys.mean()])
    best = (-1, None, None)
    for sc in np.arange(1.5, 7.0, 0.03):
        base = qc - pc * sc
        M = Ps * sc
        for ox in range(-60, 61, 4):
            for oy in range(-60, 61, 4):
                ix = np.round(M[:, 0] + base[0] + ox).astype(int)
                iy = np.round(M[:, 1] + base[1] + oy).astype(int)
                ok = (ix >= 0) & (ix < w) & (iy >= 0) & (iy < h)
                score = near[iy[ok], ix[ok]].sum()
                if score > best[0]:
                    best = (score, sc, base + (ox, oy))
    _, sc, t = best
    for _ in range(40):
        M = P * sc + t
        d = ((M[:, None, :] - Q[None, :, :]) ** 2).sum(-1)
        wgt = np.exp(-d / (2 * 15 ** 2))
        C = (wgt @ Q) / np.maximum(wgt.sum(1, keepdims=True), 1e-9)
        A = np.zeros((2 * len(P), 3))
        y = np.zeros(2 * len(P))
        A[0::2, 0], A[0::2, 1] = P[:, 0], 1
        A[1::2, 0], A[1::2, 2] = P[:, 1], 1
        y[0::2], y[1::2] = C[:, 0], C[:, 1]
        sol = np.linalg.lstsq(A, y, rcond=None)[0]
        sc, t = sol[0], sol[1:]
    return sc, t


def thin(mask):
    """Afinamento de Zhang-Suen."""
    img = mask.astype(np.uint8)
    changed = True
    while changed:
        changed = False
        for step in (0, 1):
            P = np.pad(img, 1)
            p2, p3, p4, p5 = P[:-2, 1:-1], P[:-2, 2:], P[1:-1, 2:], P[2:, 2:]
            p6, p7, p8, p9 = P[2:, 1:-1], P[2:, :-2], P[1:-1, :-2], P[:-2, :-2]
            nb = [p2, p3, p4, p5, p6, p7, p8, p9]
            B = sum(n.astype(int) for n in nb)
            seq = nb + [p2]
            A = sum(((seq[i] == 0) & (seq[i + 1] == 1)).astype(int) for i in range(8))
            if step == 0:
                c = (p2 * p4 * p6 == 0) & (p4 * p6 * p8 == 0)
            else:
                c = (p2 * p4 * p8 == 0) & (p2 * p6 * p8 == 0)
            rm = (img == 1) & (B >= 2) & (B <= 6) & (A == 1) & c
            if rm.any():
                img[rm] = 0
                changed = True
    return img.astype(bool)


def skeleton_lines(mask, min_len=12):
    """Linhas (listas de pixels) do esqueleto, quebradas nas junções."""
    sk = thin(mask)
    pix = set(zip(*[a.tolist() for a in np.nonzero(sk.T)]))
    ring = [(0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1)]

    def nbrs(p):
        return [(p[0] + dx, p[1] + dy) for dx, dy in ring if (p[0] + dx, p[1] + dy) in pix]

    def crossings(p):
        on = [((p[0] + dx, p[1] + dy) in pix) for dx, dy in ring]
        return sum(1 for i in range(8) if not on[i] and on[(i + 1) % 8])

    kind = {}
    for p in pix:
        n = len(nbrs(p))
        kind[p] = 'end' if n <= 1 else ('junction' if crossings(p) >= 3 else 'path')
    # aglomerados de junção viram um nó só, no centro deles
    node_of = {}
    nodes = []
    for p in pix:
        if kind[p] != 'junction' or p in node_of:
            continue
        stack, group = [p], []
        node_of[p] = len(nodes)
        while stack:
            q = stack.pop()
            group.append(q)
            for r in nbrs(q):
                if kind[r] == 'junction' and r not in node_of:
                    node_of[r] = len(nodes)
                    stack.append(r)
        nodes.append((sum(q[0] for q in group) / len(group), sum(q[1] for q in group) / len(group)))
    used = set()
    lines = []

    def trace(start, first):
        line = [nodes[node_of[start]]] if start in node_of else [start]
        prev, cur = start, first
        while True:
            if cur in node_of:
                line.append(nodes[node_of[cur]])
                break
            line.append(cur)
            used.add(cur)
            if kind[cur] == 'end':
                break
            nxt = [q for q in nbrs(cur) if q != prev and q not in used and (q in node_of or q not in used)]
            nxt = [q for q in nxt if not (q in node_of and prev in node_of and node_of[q] == node_of[prev])]
            if not nxt:
                break
            # prefere vizinhos de lado (não diagonais) e junções
            nxt.sort(key=lambda q: (q not in node_of, abs(q[0] - cur[0]) + abs(q[1] - cur[1])))
            prev, cur = cur, nxt[0]
        return line

    starts = [p for p in pix if kind[p] == 'end'] + [p for p in pix if kind[p] == 'junction']
    for s in sorted(starts):
        if s in used:
            continue
        if kind[s] == 'end':
            used.add(s)
            for f in nbrs(s):
                if f not in used:
                    lines.append(trace(s, f))
                    break
        else:
            for f in nbrs(s):
                if f not in used and f not in node_of:
                    lines.append(trace(s, f))
    # laços fechados (sem ponta nem junção): começa em qualquer pixel e volta até ele
    for p in sorted(pix):
        if p in used or kind[p] != 'path':
            continue
        used.add(p)
        nb = [q for q in nbrs(p) if q not in used]
        if not nb:
            continue
        line = trace(p, nb[0])
        line.append(p)
        lines.append(line)
    out = []
    for line in lines:
        length = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(line, line[1:]))
        if length >= min_len:
            out.append([(float(x), float(y)) for x, y in line])
    return out


# --------------------------------------------------------------------------- linhas

def resample(line, ds):
    out = [line[0]]
    acc = 0.0
    for a, b in zip(line, line[1:]):
        seg = math.hypot(b[0] - a[0], b[1] - a[1])
        while acc + seg >= ds and seg > 0:
            t = (ds - acc) / seg
            a = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
            seg = math.hypot(b[0] - a[0], b[1] - a[1])
            out.append(a)
            acc = 0.0
        acc += seg
    if math.hypot(out[-1][0] - line[-1][0], out[-1][1] - line[-1][1]) > ds * 0.3:
        out.append(line[-1])
    else:
        out[-1] = line[-1]
    return out


def smooth(line, k=3, rounds=3):
    pts = list(line)
    for _ in range(rounds):
        new = [pts[0]]
        for i in range(1, len(pts) - 1):
            lo, hi = max(0, i - k), min(len(pts), i + k + 1)
            new.append((sum(p[0] for p in pts[lo:hi]) / (hi - lo), sum(p[1] for p in pts[lo:hi]) / (hi - lo)))
        new.append(pts[-1])
        pts = new
    return pts


def rdp(pts, eps):
    if len(pts) < 3:
        return pts
    (x0, z0), (x1, z1) = pts[0], pts[-1]
    dx, dz = x1 - x0, z1 - z0
    n = math.hypot(dx, dz) or 1e-9
    best, idx = -1.0, 0
    for i in range(1, len(pts) - 1):
        d = abs((pts[i][0] - x0) * dz - (pts[i][1] - z0) * dx) / n
        if d > best:
            best, idx = d, i
    if best <= eps:
        return [pts[0], pts[-1]]
    return rdp(pts[:idx + 1], eps)[:-1] + rdp(pts[idx:], eps)


def deck_heights(placed):
    """Altura do piso (unidades do modelo) em cada peça, como heightAt() de src/Track.ts."""
    n = len(placed)
    first = next(i for i, p in enumerate(placed) if not p['slope'])
    run = None
    for k in range(n):
        i = (first + k) % n
        p = placed[i]
        if not p['slope']:
            run = None
            p['ramp'] = None
            continue
        if not run or run['slope'] != p['slope']:
            run = {'slope': p['slope'], 'length': 0.0}
        p['ramp'] = run
        p['ramp_s0'] = run['length']
        run['length'] += p['length']


def height_at(p, u):
    if p.get('ramp'):
        k = (1 - math.cos(math.pi * (p['ramp_s0'] + u) / p['ramp']['length'])) / 2
        return ELEV * (k if p['ramp']['slope'] == 'up' else 1 - k)
    return ELEV if p['high'] else 0.0


def dilate(mask, r):
    """Dilata uma máscara booleana por um raio de r pixels (disco)."""
    out = mask.copy()
    r = int(math.ceil(r))
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx * dx + dy * dy > r * r:
                continue
            src = mask[max(0, -dy):mask.shape[0] - max(0, dy), max(0, -dx):mask.shape[1] - max(0, dx)]
            out[max(0, dy):max(0, dy) + src.shape[0], max(0, dx):max(0, dx) + src.shape[1]] |= src
    return out


def split_where(line, drop):
    """Quebra a linha nos pontos marcados em `drop` (que somem)."""
    pieces, cur = [], []
    for q, d in zip(line, drop):
        if d:
            if cur:
                pieces.append(cur)
            cur = []
        else:
            cur.append(q)
    if cur:
        pieces.append(cur)
    return pieces


def length_of(line):
    return sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(line, line[1:]))


def unit(dx, dz):
    n = math.hypot(dx, dz) or 1e-9
    return dx / n, dz / n


def angle_between(a, b):
    return math.acos(max(-1.0, min(1.0, a[0] * b[0] + a[1] * b[1])))


def dense(w, ds=1.0):
    """Pontos a cada ds (no máximo) ao longo da linha."""
    out = [w[0]]
    for a, b_ in zip(w, w[1:]):
        n = max(1, math.ceil(math.hypot(b_[0] - a[0], b_[1] - a[1]) / ds))
        out += [(a[0] + (b_[0] - a[0]) * j / n, a[1] + (b_[1] - a[1]) * j / n) for j in range(1, n + 1)]
    return out


def find_kerbs(samples, S):
    """Zebras do print KERB_SKETCH: [{'side', 'from', 'to'}] (lado: 1 = esquerda de quem dirige).

    Cada risco (pedaço ligado de pixels vermelhos perto da pista) dá o lado (onde fica a maior parte
    dele) e o trecho de pista que ele cobre. O risco é rápido: só começo, fim e lado contam.
    """
    if not os.path.exists(KERB_SKETCH):
        return []
    img = np.asarray(Image.open(KERB_SKETCH).convert('RGB')).astype(int)
    cache = os.environ.get('FIT_CACHE')
    memo = json.load(open(cache)) if cache and os.path.exists(cache) else {}
    if KERB_SKETCH in memo:
        sc, t = memo[KERB_SKETCH][0], np.array(memo[KERB_SKETCH][1])
    else:
        sc, t = fit_image(img, S)
        if cache:
            memo[KERB_SKETCH] = [float(sc), [float(t[0]), float(t[1])]]
            json.dump(memo, open(cache, 'w'))
    print(f'// {KERB_SKETCH}: {sc:.4f} px por unidade, deslocamento ({t[0]:.1f}, {t[1]:.1f}) px')
    mask = kerb_mask(img)
    # pedaços ligados (vizinhos dos 8 lados, com uma folga de 2 px para juntar riscos falhados)
    near = dilate(mask, 2)
    H, W = mask.shape
    label = np.full(mask.shape, -1)
    groups = []
    for y0, x0 in zip(*np.nonzero(near)):
        if label[y0, x0] >= 0:
            continue
        label[y0, x0] = len(groups)
        stack, members = [(y0, x0)], []
        while stack:
            y, x = stack.pop()
            if mask[y, x]:
                members.append((x, y))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < H and 0 <= xx < W and near[yy, xx] and label[yy, xx] < 0:
                        label[yy, xx] = len(groups)
                        stack.append((yy, xx))
        groups.append(members)
    total = samples[-1][3] + (samples[-1][3] - samples[-2][3])
    kerbs = []
    for members in groups:
        if len(members) < 15:
            continue  # tronco de árvore, ponto solto
        ss, lats = [], []
        for px, py in members:
            x, z = (px - t[0]) / sc, (py - t[1]) / sc
            d2 = (S[:, 0] - x) ** 2 + (S[:, 1] - z) ** 2
            k = int(d2.argmin())
            if d2[k] > 9.0 ** 2:
                continue
            sx, sz, yaw = samples[k][:3]
            ss.append(samples[k][3])
            lats.append((x - sx) * math.cos(yaw) - (z - sz) * math.sin(yaw))
        if len(ss) < 15:
            continue
        ss = np.array(ss)
        if ss.max() - ss.min() > total / 2:  # risco que passa pela largada
            ss = np.where(ss < total / 2, ss + total, ss)
        kerbs.append({'side': 1 if float(np.median(lats)) > 0 else -1,
                      'from': round(float(ss.min()), 2), 'to': round(float(ss.max()), 2)})
    return sorted(kerbs, key=lambda k: k['from'])


def fillet_polyline(pts, tans, arc_step=math.radians(5)):
    """Linha com arcos nas dobras. tans[i] = recuo (tangente) do arco no vértice i (0 = canto vivo)."""
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        v = pts[i]
        a = unit(v[0] - pts[i - 1][0], v[1] - pts[i - 1][1])
        b = unit(pts[i + 1][0] - v[0], pts[i + 1][1] - v[1])
        th = angle_between(a, b)
        T = tans[i]
        if T < 1e-6 or th < math.radians(1):
            out.append(v)
            continue
        R = T / math.tan(th / 2)
        sgn = 1 if a[0] * b[1] - a[1] * b[0] > 0 else -1
        p1 = (v[0] - a[0] * T, v[1] - a[1] * T)
        c = (p1[0] - a[1] * R * sgn, p1[1] + a[0] * R * sgn)
        rx, rz = p1[0] - c[0], p1[1] - c[1]
        n = max(1, math.ceil(th / arc_step))
        for j in range(n + 1):
            al = sgn * th * j / n
            ca, sa = math.cos(al), math.sin(al)
            out.append((c[0] + rx * ca - rz * sa, c[1] + rx * sa + rz * ca))
    out.append(pts[-1])
    # tira pontos repetidos
    clean = [out[0]]
    for q in out[1:]:
        if math.hypot(q[0] - clean[-1][0], q[1] - clean[-1][1]) > 0.05:
            clean.append(q)
    if len(clean) == 1:
        clean.append(out[-1])
    return clean


def main():
    sketches = [(f, {'open': 'yellow', 'remove': 'yellow', 'add': 'red', 'close': 'red'})
                 for f in sys.argv[1:]] or SKETCHES
    track, track0 = json.load(open('src/track.json')), sketch_track()

    def load(tr):
        placed = layout(tr)
        deck_heights(placed)
        # eixo da pista a cada 0,5
        samples = []  # (x, z, yaw, s, índice da peça, altura do piso)
        for i, p in enumerate(placed):
            n = max(1, math.ceil(p['length'] / 0.5))
            for j in range(n):
                u = p['length'] * j / n
                x, z, yaw = point_on(p, u)
                samples.append((x, z, yaw, p['s0'] + u, i, height_at(p, u)))
        return placed, sum(p['length'] for p in placed), samples, np.array([(s[0], s[1]) for s in samples])

    # até o fim da leitura dos prints, o traçado é o deles
    placed, total, samples, S = load(track0)

    def nearest(x, z):
        d2 = (S[:, 0] - x) ** 2 + (S[:, 1] - z) ** 2
        k = int(d2.argmin())
        sx, sz, yaw, s, i, h = samples[k]
        lat = (x - sx) * math.cos(yaw) - (z - sz) * math.sin(yaw)
        return math.sqrt(d2[k]), lat, k

    is_open = {(i, side): False for i in range(len(placed)) for side in (1, -1)}
    walls = []  # linhas cruas (unidades do modelo, ponto a cada ~0,5)

    # ---------------------------------------------------------------- cada print, em ordem
    raise_px = []  # (máscara da área a elevar, escala, deslocamento)
    for sketch, roles in sketches:
        img = np.asarray(Image.open(sketch).convert('RGB')).astype(int)
        H, W = img.shape[:2]
        cache = os.environ.get('FIT_CACHE')  # arquivo para guardar o encaixe (só acelera testes)
        memo = json.load(open(cache)) if cache and os.path.exists(cache) else {}
        if sketch in memo:
            sc, t = memo[sketch][0], np.array(memo[sketch][1])
        else:
            sc, t = fit_image(img, S)
            if cache:
                memo[sketch] = [float(sc), [float(t[0]), float(t[1])]]
                json.dump(memo, open(cache, 'w'))
        print(f'// {sketch}: {sc:.4f} px por unidade, deslocamento ({t[0]:.1f}, {t[1]:.1f}) px')
        none = np.zeros((H, W), bool)
        mask = {role: color_mask(img, c) for role, c in roles.items()}
        if 'raise' in mask:
            raise_px.append((mask['raise'], sc, t))

        def to_px(x, z, sc=sc, t=t):
            return x * sc + t[0], z * sc + t[1]

        def on_wall(mask, reach_out=8.0):
            """Peças e lados cujo muro está coberto pelo risco num trecho de pelo menos ~4 de pista."""
            wide = dilate(mask, 1)
            out = set()
            for side in (1, -1):
                hit = []
                for x, z, yaw, s, i, h in samples:
                    found = False
                    for d in np.arange(3.5, reach_out, 0.25):
                        px, py = to_px(*lateral(x, z, yaw, side * d))
                        ix, iy = int(round(px)), int(round(py))
                        if 0 <= ix < W and 0 <= iy < H and wide[iy, ix]:
                            found = True
                            break
                    hit.append(found)
                h_ = np.array(hit, float)
                k = 4  # média num trecho de ±2 unidades (o laço dá a volta)
                avg = sum(np.roll(h_, j) for j in range(-k, k + 1)) / (2 * k + 1)
                count = {}
                for smp, gd in zip(samples, avg >= 0.6):
                    c = count.setdefault(smp[4], [0, 0])
                    c[0] += gd
                    c[1] += 1
                out |= {(i, side) for i, (kk, nn) in count.items() if kk >= nn * 0.5}
            return out

        # 1. muros da pista: amarelo sobre o muro abre o lado; vermelho sobre o muro fecha de novo
        for i, side in sorted(on_wall(mask['open']) if 'open' in mask else []):
            p = placed[i]
            if p['high'] or p['kind'] == 'finish':
                print(f'AVISO: peça {i} (s = {p["s0"]:.1f}) fica no elevado ou na largada; o muro fica')
                continue
            is_open[(i, side)] = True
        for key in on_wall(mask['close'], 6.0) if 'close' in mask else []:
            is_open[key] = False

        # 2. barreiras que saem: perto do amarelo
        yel_near = dilate(mask.get('remove', none), 2.5 * sc)

        def near_mask(q, mask):
            px, py = to_px(*q)
            ix, iy = int(round(px)), int(round(py))
            return 0 <= ix < W and 0 <= iy < H and bool(mask[iy, ix])

        walls = [pc for line in walls for pc in split_where(line, [near_mask(q, yel_near) for q in line])]

        # 3. barreiras novas: vermelho (as antigas que ele cobre saem, ele fica no lugar)
        red = mask.get('add', none)
        m = dilate(red, 1)
        new = [smooth(resample([((px - t[0]) / sc, (py - t[1]) / sc) for px, py in line], 0.5), k=2, rounds=2)
               for line in skeleton_lines(m)]
        red_near = dilate(red, 3.0 * sc)
        walls = [pc for line in walls for pc in split_where(line, [near_mask(q, red_near) for q in line])]
        walls = [w for w in walls + new if len(w) >= 2 and length_of(w) >= 1.0]

    for spec in EXTRA_LINES:
        pts = []
        for item in spec:
            if item[0] == 'track':
                _, _, s_a, s_b, lat = item
                for p in placed:
                    for u in np.arange(0.0, p['length'], 0.5):
                        if s_a <= p['s0'] + u <= s_b:
                            x, z, yaw = point_on(p, u)
                            pts.append(lateral(x, z, yaw, lat))
            else:
                pts.append(tuple(item))
        walls.append(resample(pts, 0.5))

    # daqui em diante, o traçado de hoje
    raw_kerbs = find_kerbs(samples, S)
    to_new, to_old = Warp(track0, track), Warp(track, track0)
    placed0, open0 = placed, is_open
    placed, total, samples, S = load(track)
    is_open = {}
    for i, p in enumerate(placed):
        s_old = float(to_old.s(p['s0'] + p['length'] / 2))
        i0 = next((j for j, q in enumerate(placed0) if q['s0'] <= s_old < q['s0'] + q['length']), len(placed0) - 1)
        for side in (1, -1):
            is_open[(i, side)] = open0[(i0, side)] and not p['high'] and p['kind'] != 'finish'
    walls = [resample([tuple(q) for q in to_new.points(w).tolist()], 0.5) for w in walls]
    for kb in raw_kerbs:
        kb['from'], kb['to'] = (round(float(to_new.s(kb[k])), 2) for k in ('from', 'to'))

    # boxes: as barreiras antigas saem da área deles, e o muro da reta abre na entrada e na saída
    from design_pit import MAIN_WALL, Pit
    pit = Pit(track)
    walls = [pc for w in walls for pc in pit.drop(w) if length_of(pc) >= 1.0]
    mouths = [(pit.in0, pit.in1), (pit.out0, pit.out1)]
    for i, p in enumerate(placed):
        mid = p['s0'] + p['length'] / 2
        if pit.in0 <= mid < pit.in1:
            is_open[(i, 1)] = True
        elif pit.out0 - 10 <= mid < pit.out1:
            is_open[(i, 1)] = True
    pit_lines = pit.lines()

    # trechos curtos demais (menos de 6,5 de pista, aberto ou fechado) viram iguais aos vizinhos:
    # sobram nas pontas dos riscos e só deixariam frestas ou tocos de muro
    for side in (1, -1):
        while True:
            groups = []
            for i, p in enumerate(placed):
                st = is_open[(i, side)]
                if groups and groups[-1][0] == st:
                    groups[-1][1].append(i)
                else:
                    groups.append([st, [i]])
            if len(groups) > 1 and groups[0][0] == groups[-1][0]:
                groups[0][1] = groups[-1][1] + groups[0][1]
                groups.pop()
            if len(groups) < 2:
                break
            short = min(groups, key=lambda g: sum(placed[i]['length'] for i in g[1]))
            if sum(placed[i]['length'] for i in short[1]) >= 6.5:
                break
            for i in short[1]:
                if not short[0] or not (placed[i]['high'] or placed[i]['kind'] == 'finish'):
                    is_open[(i, side)] = not short[0]

    # o muro que fica não termina logo no começo de uma curva: abre o pedaço de curva (até ~9 de
    # pista) entre a abertura e a reta, para a barreira sair reta, na direção da reta
    npl = len(placed)
    for side in (1, -1):
        for i in range(npl):
            j = (i + 1) % npl
            if is_open[(i, side)] == is_open[(j, side)]:
                continue
            step = 1 if is_open[(i, side)] else -1  # anda para o lado do muro que fica
            start = j if step == 1 else i
            chain, acc, q = [], 0.0, start
            while placed[q]['kind'] == 'curve' and not is_open[(q, side)] and acc < 9.0:
                chain.append(q)
                acc += placed[q]['length']
                q = (q + step) % npl
            if chain and acc <= 9.0 and placed[q]['kind'] == 'straight' and not is_open[(q, side)] \
                    and not any(placed[c]['high'] for c in chain):
                for c in chain:
                    is_open[(c, side)] = True

    def open_runs():
        runs = []
        for side in (1, -1):
            cur = None
            for i, p in enumerate(placed):
                if is_open[(i, side)]:
                    if cur and abs(cur['to'] - p['s0']) < 1e-6:
                        cur['to'] = p['s0'] + p['length']
                    else:
                        cur = {'side': side, 'from': p['s0'], 'to': p['s0'] + p['length']}
                        runs.append(cur)
                else:
                    cur = None
        return runs

    runs = open_runs()
    for run in runs:
        print(f'// sem muro: lado {"esquerdo" if run["side"] > 0 else "direito"}, s {run["from"]:.1f} a {run["to"]:.1f}')

    def open_at(k, side):
        return is_open[(samples[k][4], side)]

    # pontas de muro que ficaram: (lado, ponto no eixo do muro, direção para o lado do muro que fica)
    wall_ends = []
    for side in (1, -1):
        for i, p in enumerate(placed):
            j = (i + 1) % len(placed)
            if is_open[(i, side)] != is_open[(j, side)]:
                x, z, yaw = point_on(p, p['length'])
                f = (math.sin(yaw), math.cos(yaw))
                k = f if is_open[(i, side)] else (-f[0], -f[1])
                wall_ends.append((side, lateral(x, z, yaw, side * WALL_X), k, p['s0'] + p['length']))

    # ---------------------------------------------------------------- limpeza das linhas
    # corta onde encosta na pista (perto de um muro que ficou, a barreira sobraria colada nele)
    clipped = []
    for line in walls:
        drop = []
        for x, z in line:
            d, lat, k = nearest(x, z)
            side = 1 if lat > 0 else -1
            drop.append(d < (5.1 if open_at(k, side) else 6.5))
        clipped += [pc for pc in split_where(line, drop) if length_of(pc) >= 2.0]

    def poly_dist(q, line):
        best = math.inf
        for p0, p1 in zip(line, line[1:]):
            dx, dz = p1[0] - p0[0], p1[1] - p0[1]
            tt = max(0.0, min(1.0, ((q[0] - p0[0]) * dx + (q[1] - p0[1]) * dz) / (dx * dx + dz * dz or 1e-9)))
            best = min(best, math.hypot(p0[0] + dx * tt - q[0], p0[1] + dz * tt - q[1]))
        return best

    # junta linhas cujas pontas se encontram
    lines = [list(w) for w in clipped]
    while True:
        best = None
        for a in range(len(lines)):
            for b in range(a + 1, len(lines)):
                for ea in (0, -1):
                    for eb in (0, -1):
                        pa, pb = lines[a][ea], lines[b][eb]
                        d = math.hypot(pa[0] - pb[0], pa[1] - pb[1])
                        if best is not None and d >= best[0]:
                            continue
                        # pontas bem perto juntam sempre; um pouco mais longe, se a emenda não cruza a pista e
                        # a ponta não está mais perto do meio da outra linha (aí é um T, não uma emenda)
                        if d < 3.0 or (d < 10.0 and poly_dist(pa, lines[b]) > 0.7 * d
                                       and poly_dist(pb, lines[a]) > 0.7 * d and all(
                                nearest(pa[0] + (pb[0] - pa[0]) * u, pa[1] + (pb[1] - pa[1]) * u)[0] > 5.5
                                for u in np.linspace(0, 1, 9))):
                            best = (d, a, b, ea, eb)
        if not best:
            break
        _, a, b, ea, eb = best
        la, lb = lines[a], lines[b]
        if ea == 0:
            la = la[::-1]
        if eb == -1:
            lb = lb[::-1]
        lines[a] = la + lb
        del lines[b]

    # retas e arcos: simplifica, emenda as pontas no muro da pista com uma curva e arredonda as dobras
    R_MAX = 9.0  # raio máximo das curvas das barreiras
    R_JOIN = 12.0  # raio da curva que emenda a barreira no muro da pista

    def join_end(pts, min_m=0, r_scale=1.0, drop=True, soft=False):
        """Emenda a última ponta no muro da pista: a barreira segue reta na direção do muro e faz
        uma curva aberta até a direção dela. Devolve a linha e o recuo do arco no penúltimo vértice."""
        x, z = pts[-1]
        d, lat, k = nearest(x, z)
        if d > 12.0:
            return pts, None
        side = 1 if lat > 0 else -1
        prev = pts[-2]
        s_here = samples[k][3]
        # só pontas de muro do mesmo trecho de pista (perto ao longo dela, não só no espaço)
        cands = [(q, kd) for sd, q, kd, sw in wall_ends if sd == side and math.hypot(q[0] - x, q[1] - z) < 20.0
                 and min(abs(sw - s_here), total - abs(sw - s_here)) < 20.0]
        if cands:
            J, kdir = min(cands, key=lambda c: math.hypot(c[0][0] - x, c[0][1] - z))
            # barreira curta: curva menor, para caber a reta
            R = min(R_JOIN, 0.3 * length_of(pts)) * r_scale
        else:
            # encontra um muro que segue dos dois lados: só um arredondado pequeno
            sx, sz, syaw = samples[k][0], samples[k][1], samples[k][2]
            J = lateral(sx, sz, syaw, side * WALL_X)
            f = (math.sin(syaw), math.cos(syaw))
            din = unit(J[0] - prev[0], J[1] - prev[1])
            kdir = f if din[0] * f[0] + din[1] * f[1] > 0 else (-f[0], -f[1])
            R = 2.5
        # a reta que continua o muro (de J para trás) não pode entrar na pista
        clear = 0.0
        while clear < 30.0:
            u = clear + 0.5
            if nearest(J[0] - kdir[0] * u, J[1] - kdir[1] * u)[0] < 4.6:
                break
            clear = u
        m = len(pts) - 2
        T = 0.0
        for _ in range(40):
            T = R
            for _ in range(8):
                X = (J[0] - kdir[0] * T, J[1] - kdir[1] * T)
                din = unit(X[0] - pts[m][0], X[1] - pts[m][1])
                th = min(angle_between(din, kdir), math.radians(150))
                # dobra pequena: curva mais aberta, para a emenda não parecer um bico
                T = min(max(R * math.tan(th / 2), min(6.0, R) if soft else 0.0), clear)
            X = (J[0] - kdir[0] * T, J[1] - kdir[1] * T)
            # vértices dentro da curva saem (a reta vai direto até onde a curva começa)
            if drop and m > min_m and math.hypot(X[0] - pts[m][0], X[1] - pts[m][1]) < 1.8 * T:
                m -= 1
                continue
            break
        T = min(T, 0.5 * math.hypot(X[0] - pts[m][0], X[1] - pts[m][1]))
        X = (J[0] - kdir[0] * T, J[1] - kdir[1] * T)
        return pts[:m + 1] + [X, J], T

    def dist_to_lines(q, skip):
        best = math.inf
        for b, other in enumerate(lines + pit_lines):
            if b == skip:
                continue
            for p0, p1 in zip(other, other[1:]):
                dx, dz = p1[0] - p0[0], p1[1] - p0[1]
                tt = max(0.0, min(1.0, ((q[0] - p0[0]) * dx + (q[1] - p0[1]) * dz) / (dx * dx + dz * dz or 1e-9)))
                best = min(best, math.hypot(p0[0] + dx * tt - q[0], p0[1] + dz * tt - q[1]))
        return best

    def build(line, tee, r_scale, drop, soft):
        """Uma barreira em retas e arcos. tee: pontas (0, -1) que encostam em outra barreira (não vão
        para o muro da pista). Devolve a linha e as pontas emendadas no muro."""
        pts = rdp(line, 0.9)
        # dobras pequenas entre dois trechos longos (riscos emendados) somem: fica uma reta só
        while True:
            for i in range(1, len(pts) - 1):
                a = unit(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
                b = unit(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
                if angle_between(a, b) < math.radians(15) and length_of(pts[i - 1:i + 1]) > 6.0 \
                        and length_of(pts[i:i + 2]) > 6.0 and all(
                            nearest(pts[i - 1][0] + (pts[i + 1][0] - pts[i - 1][0]) * u,
                                    pts[i - 1][1] + (pts[i + 1][1] - pts[i - 1][1]) * u)[0] > 5.6
                            for u in np.linspace(0.1, 0.9, 9)):
                    del pts[i]
                    break
            else:
                break
        fixed = {}  # vértice -> recuo do arco imposto (emenda no muro)
        T1 = T0 = None
        if -1 not in tee:
            pts, T1 = join_end(pts, 0, r_scale, drop, soft)
        if 0 not in tee:
            pts, T0 = join_end(pts[::-1], 1 if T1 is not None else 0, r_scale, drop, soft)
            pts = pts[::-1]
        if T0 is not None:
            fixed[1] = T0
        if T1 is not None:
            fixed[len(pts) - 2] = T1
        n = len(pts)
        seg = [math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(n - 1)]
        tans = [0.0] * n
        for i in range(1, n - 1):
            if i in fixed:
                tans[i] = fixed[i]
                continue
            a = unit(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
            b = unit(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
            tans[i] = R_MAX * math.tan(min(angle_between(a, b), math.radians(150)) / 2)
        # os dois arcos de um trecho não podem passar do comprimento dele
        for _ in range(4):
            for i in range(n - 1):
                ta = tans[i] if i > 0 else 0.0
                tb = tans[i + 1] if i + 1 < n - 1 else 0.0
                if ta + tb > seg[i] * 0.999:
                    f = seg[i] * 0.999 / (ta + tb)
                    if i > 0 and i not in fixed:
                        tans[i] *= f
                    if i + 1 < n - 1 and (i + 1) not in fixed:
                        tans[i + 1] *= f
        joined = {e for e, T in ((0, T0), (-1, T1)) if T is not None}
        return fillet_polyline(pts, tans), joined

    def intrudes(w, joined):
        """A barreira entra na pista (fora a emenda no muro, que encosta nele de propósito)?"""
        ends = [w[e] for e in joined]
        for q in w:
            if any(math.hypot(q[0] - e[0], q[1] - e[1]) < 2.0 for e in ends):
                continue
            if nearest(*q)[0] < 5.2:
                return True
        return False

    if os.environ.get('LINES_DEBUG'):
        json.dump({'walls': walls, 'clipped': clipped, 'lines': lines}, open(os.environ['LINES_DEBUG'], 'w'))
    final, joined_ends = [], []
    for a, line in enumerate(lines):
        tee = {e for e in (0, -1) if dist_to_lines(line[e], a) < 6.0}
        # a emenda no muro não pode cortar a pista: se cortar, tenta sem pular vértices e com curva menor
        for r_scale, drop, soft in ((1.0, True, True), (1.0, True, False), (1.0, False, False),
                                    (0.5, False, False), (0.25, False, False)):
            w, joined = build(line, tee, r_scale, drop, soft)
            if not intrudes(w, joined):
                break
        else:
            print(f'AVISO: barreira {a} encosta na pista')
        final.append(w)
        joined_ends.append(joined)

    # pontas soltas perto de outra barreira encostam nela
    ours = len(final)
    final += pit_lines
    for a, line in enumerate(final[:ours]):
        for end in (0, -1):
            x, z = line[end]
            if end in joined_ends[a]:
                continue
            # primeiro tenta seguir reto na direção da ponta até a outra barreira (T limpo)
            back = line[-1:-len(line) - 1:-1] if end == -1 else line
            k_ = next((i for i, q in enumerate(back) if math.hypot(q[0] - x, q[1] - z) > 2.0), len(back) - 1)
            ux, uz = unit(x - back[k_][0], z - back[k_][1])
            ray = None
            for b, other in enumerate(final):
                if b == a:
                    continue
                for p0, p1 in zip(other, other[1:]):
                    ex, ez = p1[0] - p0[0], p1[1] - p0[1]
                    den = ux * ez - uz * ex
                    if abs(den) < 1e-9:
                        continue
                    t_ = ((p0[0] - x) * ez - (p0[1] - z) * ex) / den  # ao longo do raio
                    v_ = ((p0[0] - x) * uz - (p0[1] - z) * ux) / den  # ao longo do trecho
                    if 0.0 < t_ < 9.0 and 0.0 <= v_ <= 1.0 and (ray is None or t_ < ray[0]):
                        ray = (t_, (x + ux * t_, z + uz * t_))
            if ray and all(nearest(x + ux * ray[0] * u, z + uz * ray[0] * u)[0] > 5.2 for u in np.linspace(0, 1, 9)):
                if end == 0:
                    line.insert(0, ray[1])
                else:
                    line.append(ray[1])
                continue
            best = None
            for b, other in enumerate(final):
                if b == a:
                    continue
                for p0, p1 in zip(other, other[1:]):
                    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
                    tt = max(0.0, min(1.0, ((x - p0[0]) * dx + (z - p0[1]) * dz) / (dx * dx + dz * dz or 1e-9)))
                    q = (p0[0] + dx * tt, p0[1] + dz * tt)
                    d = math.hypot(q[0] - x, q[1] - z)
                    if d < 6.0 and (best is None or d < best[0]):
                        best = (d, q)
            if best and best[0] > 0.05:
                if end == 0:
                    line.insert(0, best[1])
                else:
                    line.append(best[1])
    final = final[:ours]  # as dos boxes vão em src/pit.json
    # tocos soltos que sobraram dos riscos não fecham nada
    final = [w for w in final if length_of(w) >= 6.0]
    print(f'// {len(final)} barreiras, {sum(len(w) - 1 for w in final)} trechos')

    # ---------------------------------------------------------------- zebras
    # Cada risco do print das zebras vira uma zebra do lado dele, de fora da beira do asfalto. Onde
    # ela passa, a barreira (ou o muro da pista, que vira barreira) se afasta para dar lugar a ela:
    # começa a abrir KERB_LEAD antes, em curva suave, e volta do mesmo jeito depois.
    kerbs = raw_kerbs
    for kb in kerbs:  # a zebra da última curva acaba antes de a pista dos boxes voltar
        if kb['side'] == 1 and kb['from'] < pit.out0 < kb['to'] + KERB_LEAD + 1:
            kb['to'] = round(pit.out0 - KERB_LEAD - 1, 2)
    # duas zebras do mesmo lado tão perto que as transições se cruzariam viram uma só (a barreira
    # não chega a voltar entre elas, e as pontas das zebras ficariam uma em cima da outra)
    merged = []
    for kb in sorted(kerbs, key=lambda k: (k['side'], k['from'])):
        last = merged[-1] if merged and merged[-1]['side'] == kb['side'] else None
        if last and kb['from'] - last['to'] < 2 * KERB_LEAD:
            last['to'] = max(last['to'], kb['to'])
            print(f'// zebras juntas: lado {"esquerdo" if kb["side"] > 0 else "direito"}, até s {kb["to"]:.1f}')
        else:
            merged.append(dict(kb))
    kerbs = sorted(merged, key=lambda k: k['from'])
    kerb_open = set()  # (peça, lado) que perderam o muro por causa de uma zebra

    def kerb_need(side, s):
        """Distância mínima do eixo até o eixo da barreira naquele lado e ponto (WALL_X sem zebra)."""
        bump = 0.0
        for kb in kerbs:
            if kb['side'] != side:
                continue
            a, b = kb['from'], kb['to']
            if s < a:
                t = 1 - (a - s) / max(0.5, a - kb['lead_a'])
            elif s > b:
                t = 1 - (s - b) / max(0.5, kb['lead_b'] - b)
            else:
                t = 1.0
            t = max(0.0, min(1.0, t))
            bump = max(bump, t * t * (3 - 2 * t))
        return WALL_X + (KERB_W + KERB_LAWN + KERB_GAP) * bump

    for kb in kerbs:
        side, a, b = kb['side'], kb['from'] - KERB_LEAD, kb['to'] + KERB_LEAD
        for i, p in enumerate(placed):
            if p['s0'] >= b or p['s0'] + p['length'] <= a or is_open[(i, side)]:
                continue
            if p['high'] or p['kind'] == 'finish':
                print(f'AVISO: zebra em s {kb["from"]:.1f} encosta numa peça do elevado ou na largada (o muro fica)')
                continue
            is_open[(i, side)] = True
            kerb_open.add((i, side))
    # a transição da barreira cabe no trecho sem muro: onde o muro continua (elevado, largada), ela
    # já tem de estar de volta na linha dele
    def open_span(side, s):
        i = next((j for j, p in enumerate(placed) if p['s0'] <= s < p['s0'] + p['length']), None)
        if i is None or not is_open[(i, side)]:
            return s, s
        lo, hi, j = placed[i]['s0'], placed[i]['s0'] + placed[i]['length'], i
        while j > 0 and is_open[(j - 1, side)]:
            j -= 1
            lo = placed[j]['s0']
        j = i
        while j + 1 < len(placed) and is_open[(j + 1, side)]:
            j += 1
            hi = placed[j]['s0'] + placed[j]['length']
        return lo, hi

    for kb in kerbs:
        lo, _ = open_span(kb['side'], kb['from'])
        _, hi = open_span(kb['side'], kb['to'] - 1e-6)
        kb['lead_a'] = max(kb['from'] - KERB_LEAD, lo)
        kb['lead_b'] = min(kb['to'] + KERB_LEAD, hi)
        # sem espaço para a barreira abrir com calma (o muro que fica termina logo antes ou logo
        # depois), a zebra encolhe
        if kb['from'] - kb['lead_a'] < KERB_LEAD_MIN:
            kb['from'] = round(kb['lead_a'] + KERB_LEAD_MIN, 2)
        if kb['lead_b'] - kb['to'] < KERB_LEAD_MIN:
            kb['to'] = round(kb['lead_b'] - KERB_LEAD_MIN, 2)
        if lo > kb['from'] - 1e-6 or hi < kb['to'] - 1e-6:
            print(f'AVISO: zebra em s {kb["from"]:.1f} a {kb["to"]:.1f} passa por trecho com muro')

    # no lugar do muro que saiu, uma barreira na linha dele (que a etapa abaixo afasta da zebra)
    for side in (1, -1):
        line = []
        for i, p in enumerate(placed):
            if (i, side) not in kerb_open:
                if line:
                    final.append(line)
                    line = []
                continue
            m_ = max(1, math.ceil(p['length'] / 0.5))
            pts_ = [lateral(*point_on(p, p['length'] * j / m_), side * WALL_X) for j in range(m_ + 1)]
            line += pts_[1:] if line else pts_
        if line:
            final.append(line)
    # empurra para fora o que ficou perto demais de uma zebra (barreiras novas e antigas)
    if kerbs:
        def push(x, z):
            """O ponto, afastado da pista até a distância que a zebra pede (e se mexeu)."""
            d, lat, k = nearest(x, z)
            sx, sz, yaw, s0 = samples[k][:4]
            # s exato do ponto (o eixo é amostrado a cada 0,5): sem isso a barreira sai em degraus
            s_ = s0 + (x - sx) * math.sin(yaw) + (z - sz) * math.cos(yaw)
            side = 1 if lat > 0 else -1
            need = kerb_need(side, s_)
            if abs(lat) >= need:
                return (x, z), False
            return lateral(x, z, yaw, side * (need - abs(lat))), True

        pushed = []
        for w in final:
            pts_ = dense(w, 0.5)
            moved = [False] * len(pts_)
            for j, (x, z) in enumerate(pts_):
                pts_[j], moved[j] = push(x, z)
            if any(moved):
                # alisa o trecho mexido (e um pouco em volta) e empurra de novo: a barreira afastada
                # sai sem dobrinhas, que com a luz de cada face apareciam como facetas
                near_ = [any(moved[max(0, j - 8):j + 9]) for j in range(len(pts_))]
                for _ in range(4):
                    sm = list(pts_)
                    for j in range(2, len(pts_) - 2):
                        if near_[j]:
                            sm[j] = (sum(p[0] for p in pts_[j - 2:j + 3]) / 5, sum(p[1] for p in pts_[j - 2:j + 3]) / 5)
                    pts_ = [push(x, z)[0] if near_[j] else (x, z) for j, (x, z) in enumerate(sm)]
            pushed.append(pts_)
        final = pushed
        # a barreira que contorna a zebra do bico de baixo termina na da pista dos boxes
        for line in final:
            for end in (0, -1):
                q = line[end]
                if not 0.3 < poly_dist(q, pit.right) < 5.0:
                    continue
                back = line[max(-7, -len(line))] if end == -1 else line[min(6, len(line) - 1)]
                u = unit(q[0] - back[0], q[1] - back[1])
                ray = next((t for t in np.arange(0, 12, 0.1)
                            if poly_dist((q[0] + u[0] * t, q[1] + u[1] * t), pit.right) < 0.1), None)
                to = (q[0] + u[0] * ray, q[1] + u[1] * ray) if ray is not None else \
                    min(pit.right, key=lambda p: math.hypot(p[0] - q[0], p[1] - q[1]))
                line.insert(0 if end == 0 else len(line), to)
                # entra um pouco nela, para a tampa da ponta não aparecer
                line.insert(0 if end == 0 else len(line), min(
                    pit.right, key=lambda p: math.hypot(p[0] - to[0] - u[0] * 1.2, p[1] - to[1] - u[1] * 1.2)))
        runs = open_runs()
        for kb in kerbs:
            print(f'// zebra: lado {"esquerdo" if kb["side"] > 0 else "direito"}, s {kb["from"]:.1f} a {kb["to"]:.1f}')

    # ---------------------------------------------------------------- áreas de escape
    def grow(m, n, allowed=None):
        """Dilata a máscara n passos (vizinhos dos 8 lados), só dentro de allowed."""
        m = m.copy()
        for _ in range(n):
            g = m.copy()
            g[1:] |= m[:-1]
            g[:-1] |= m[1:]
            g[:, 1:] |= m[:, :-1]
            g[:, :-1] |= m[:, 1:]
            g[1:, 1:] |= m[:-1, :-1]
            g[:-1, :-1] |= m[1:, 1:]
            g[1:, :-1] |= m[:-1, 1:]
            g[:-1, 1:] |= m[1:, :-1]
            if allowed is not None:
                g &= allowed | m
            m = g
        return m

    G = 0.5
    minx, minz = S.min(0) - 56
    maxx, maxz = S.max(0) + 56
    nx, nz = int((maxx - minx) / G) + 1, int((maxz - minz) / G) + 1
    xs = minx + np.arange(nx) * G
    zs = minz + np.arange(nz) * G
    X, Z = np.meshgrid(xs, zs)
    dist = np.full(X.shape, np.inf)
    near_k = np.zeros(X.shape, int)
    for k in range(len(S)):
        d2 = (X - S[k, 0]) ** 2 + (Z - S[k, 1]) ** 2
        better = d2 < dist
        dist[better] = d2[better]
        near_k[better] = k
    dist = np.sqrt(dist)
    blocked = dist > 45.0
    im_b = Image.new('L', (nx, nz), 0)
    dr = ImageDraw.Draw(im_b)

    def seg_draw(a, b_):
        dr.line([((a[0] - minx) / G, (a[1] - minz) / G), ((b_[0] - minx) / G, (b_[1] - minz) / G)], fill=255, width=1)

    for i, p in enumerate(placed):
        for side in (1, -1):
            if is_open[(i, side)]:
                continue
            m_ = max(1, math.ceil(p['length'] / 0.5))
            q = [lateral(*point_on(p, p['length'] * j / m_), side * WALL_X) for j in range(m_ + 1)]
            for a, b_ in zip(q, q[1:]):
                seg_draw(a, b_)
    # a pista dos boxes não é área de escape: as bocas dela também fecham
    for w in final + pit_lines + [pit.main_side(a, b, MAIN_WALL) for a, b in mouths]:
        for a, b_ in zip(w, w[1:]):
            seg_draw(a, b_)
    blocked |= np.asarray(im_b) > 0
    reach = np.zeros(X.shape, bool)
    stack = []
    for x, z in S:
        ix, iz = int(round((x - minx) / G)), int(round((z - minz) / G))
        if not blocked[iz, ix] and not reach[iz, ix]:
            reach[iz, ix] = True
            stack.append((iz, ix))
    while stack:
        iz, ix = stack.pop()
        for dz_, dx_ in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            jz, jx = iz + dz_, ix + dx_
            if 0 <= jz < nz and 0 <= jx < nx and not reach[jz, jx] and not blocked[jz, jx]:
                reach[jz, jx] = True
                stack.append((jz, jx))
    escape = reach & (dist > 5.0)
    leak = reach & (dist > 43.0)
    if leak.any():
        print(f'AVISO: a área de escape vaza (chega a 43 unidades da pista em {int(leak.sum())} pontos)')
    print(f'// área de escape: {escape.sum() * G * G:.0f} unidades²')
    cells = sorted({(int(math.floor(x / CELL)), int(math.floor(z / CELL))) for x, z in zip(X[escape], Z[escape])})

    # ---------------------------------------------------------------- terreno (grama que acompanha a rampa)
    # Cada área de escape (pedaço ligado) tira a altura da beira aberta da pista que encosta nela:
    # média ponderada pelo inverso da distância (Shepard), então a grama emenda na pista e
    # desce suave até onde a pista está no chão.
    hgt = np.zeros(X.shape)
    comp = np.full(X.shape, -1)
    ncomp = 0
    for iz0, ix0 in zip(*np.nonzero(escape)):
        if comp[iz0, ix0] >= 0:
            continue
        comp[iz0, ix0] = ncomp
        stack = [(iz0, ix0)]
        while stack:
            iz, ix = stack.pop()
            for dz_, dx_ in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                jz, jx = iz + dz_, ix + dx_
                if 0 <= jz < nz and 0 <= jx < nx and escape[jz, jx] and comp[jz, jx] < 0:
                    comp[jz, jx] = ncomp
                    stack.append((jz, jx))
        ncomp += 1
    edge = {}  # componente -> lista de (x, z, altura) na beira aberta da pista
    for k in range(0, len(samples), 2):
        x, z, yaw, s, i, h = samples[k]
        for side in (1, -1):
            if not is_open[(i, side)] or (side == 1 and any(a - 1 <= s <= b + 1 for a, b in mouths)):
                continue
            # onde o muro saiu só por causa de uma zebra, perto das pontas a barreira ainda está
            # quase na linha do muro: o ponto a 5,5 cairia do outro lado dela
            if (i, side) in kerb_open and kerb_need(side, s) < 6.0:
                continue
            ex, ez = lateral(x, z, yaw, side * 5.5)
            ix, iz = int(round((ex - minx) / G)), int(round((ez - minz) / G))
            if 0 <= iz < nz and 0 <= ix < nx and comp[iz, ix] >= 0:
                bx, bz = lateral(x, z, yaw, side * 4.75)
                edge.setdefault(int(comp[iz, ix]), []).append((bx, bz, h))
    for c in range(ncomp):
        sel = comp == c
        pts_ = edge.get(c)
        if not pts_:
            continue
        E = np.array(pts_)
        if E[:, 2].max() < 0.01:
            continue
        cx_, cz_ = X[sel], Z[sel]
        d2 = (cx_[:, None] - E[None, :, 0]) ** 2 + (cz_[:, None] - E[None, :, 1]) ** 2
        w = 1.0 / np.maximum(d2, 0.25) ** 1.5
        hgt[sel] = (w @ E[:, 2]) / w.sum(1)
    deck = np.array([s[5] for s in samples])[near_k]
    # Junto da pista a grama sai da altura do asfalto (e da zebra) e só se afasta dela aos poucos. Sem isto,
    # onde outro trecho mais alto da rampa passa perto, ela ficava acima da zebra e o carro pulava ali.
    t_ = np.maximum(dist - GRASS_FLAT, 0.0)
    tol = 0.06 * t_ + 0.05 * t_ * t_
    by_ramp = (hgt > 0) & (deck > 0)
    hgt = np.where(by_ramp, np.clip(hgt, deck - tol, deck + tol), hgt)
    hgt[hgt < 0.01] = 0.0
    # nós da malha: área de escape elevada, mais uma volta em torno dela (sob a pista um pouco abaixo
    # do piso; sob a barreira, no chão)
    raised_esc = escape & (hgt > 0)
    ring = np.zeros(X.shape, bool)
    ring[1:] |= raised_esc[:-1]
    ring[:-1] |= raised_esc[1:]
    ring[:, 1:] |= raised_esc[:, :-1]
    ring[:, :-1] |= raised_esc[:, 1:]
    ring[1:, 1:] |= raised_esc[:-1, :-1]
    ring[:-1, :-1] |= raised_esc[1:, 1:]
    ring[1:, :-1] |= raised_esc[:-1, 1:]
    ring[:-1, 1:] |= raised_esc[1:, :-1]
    ring &= ~raised_esc
    # sob a beira da pista a grama entra por baixo do asfalto (uns 1,5 de largura), para a borda
    # em degraus da grade ficar escondida e não sobrar fresta entre a zebra e a grama
    near_esc = grow(raised_esc, 5)
    under = near_esc & (dist >= 3.4) & (dist <= 5.0)
    ring &= ~under
    node = raised_esc | ring | under
    nh = np.where(raised_esc, hgt, 0.0)
    nh[under & (dist < 4.3)] = deck[under & (dist < 4.3)] - 0.04
    nh[under & (dist >= 4.3)] = deck[under & (dist >= 4.3)] - 0.01
    # fora da pista (sob a barreira): a grama segue plana até o meio dela, sem vala junto do muro
    hr = np.where(raised_esc, hgt, 0.0)
    nb = hr.copy()
    for dz_ in (-1, 0, 1):
        for dx_ in (-1, 0, 1):
            nb = np.maximum(nb, np.roll(np.roll(hr, dz_, 0), dx_, 1))
    off = ring
    nh[off] = nb[off]
    nh = np.maximum(nh, -0.12)
    zi, xi = np.nonzero(node)
    rows = []
    if len(zi):
        iz0, iz1 = zi.min(), zi.max()
        for iz in range(iz0, iz1 + 1):
            cols = np.nonzero(node[iz])[0]
            if not len(cols):
                continue
            # trechos seguidos da linha
            start = cols[0]
            prevc = cols[0]
            for c in list(cols[1:]) + [None]:
                if c is None or c != prevc + 1:
                    rows.append([int(iz), int(start), [round(float(nh[iz, j]), 3) for j in range(start, prevc + 1)]])
                    start = c
                if c is not None:
                    prevc = c
    print(f'// terreno elevado: {int(raised_esc.sum())} nós, altura máxima {hgt.max():.2f}')

    # ---------------------------------------------------------------- chão elevado fora da pista
    # A área fechada pelo risco 'raise' (fora da pista, além dos muros e barreiras) sobe junto com a
    # pista: a altura de cada ponto é a do piso da pista mais perto (média suave dos trechos mais
    # próximos), até a beira do mapa. Onde a área acaba no meio do mapa, desce até o chão em ~10.
    region = np.zeros(X.shape, bool)
    X0, Z0 = to_old.grid(xs, zs)  # onde cada ponto da grade fica nos prints
    for m, sc_, t_ in raise_px:
        Hh, Ww = m.shape
        st = Image.new('L', (Ww + 2, Hh + 2), 0)
        st.paste(Image.fromarray((dilate(m, 1) * 255).astype(np.uint8)), (1, 1))
        ImageDraw.floodfill(st, (0, 0), 128)
        inside = np.asarray(st)[1:-1, 1:-1] != 128
        ix = np.round(X0 * sc_ + t_[0]).astype(int)
        iy = np.round(Z0 * sc_ + t_[1]).astype(int)
        ok = (ix >= 0) & (ix < Ww) & (iy >= 0) & (iy < Hh)
        region[ok] |= inside[iy[ok], ix[ok]]
    # beira do mapa: a grade de decoração de src/Track.ts vai 4 células além da pista
    gx0, gx1 = math.floor(S[:, 0].min() / CELL) - 4, math.floor(S[:, 0].max() / CELL) + 5
    gz0, gz1 = math.floor(S[:, 1].min() / CELL) - 4, math.floor(S[:, 1].max() / CELL) + 5
    in_map = (X >= gx0 * CELL) & (X <= gx1 * CELL) & (Z >= gz0 * CELL) & (Z <= gz1 * CELL)
    im_in = Image.new('L', (nx, nz), 0)
    ImageDraw.Draw(im_in).polygon([((x - minx) / G, (z - minz) / G) for x, z in S], fill=255)
    infield = np.asarray(im_in) > 0
    outside = in_map & ~infield & ~reach & (dist > 4.9)
    if os.environ.get('ESCAPE_DEBUG'):
        np.savez(os.environ['ESCAPE_DEBUG'], reach=reach, region=region, in_map=in_map, infield=infield,
                 outside=outside, minx=minx, minz=minz)
    plateau = np.zeros(X.shape, bool)
    hreg = np.zeros(X.shape)
    if region.any():
        # o risco passa perto da pista ou da barreira: a área cresce até encostar nelas
        region = grow(region & outside, 16, outside)
        rz, rx = np.nonzero(region)
        deck_s = np.array([s[5] for s in samples])
        for c0 in range(0, len(rz), 4000):
            px_, pz_ = X[rz[c0:c0 + 4000], rx[c0:c0 + 4000]], Z[rz[c0:c0 + 4000], rx[c0:c0 + 4000]]
            dd = np.sqrt((px_[:, None] - S[None, :, 0]) ** 2 + (pz_[:, None] - S[None, :, 1]) ** 2)
            w = np.exp(-(dd - dd.min(1, keepdims=True)) / 4.0)
            hreg[rz[c0:c0 + 4000], rx[c0:c0 + 4000]] = (w @ deck_s) / w.sum(1)
        # onde a área acaba no meio do mapa (não na pista, nem numa barreira), desce até o chão
        lines_px = np.asarray(im_b) > 0
        free_edge = in_map & ~infield & ~reach & ~region & (dist > 5.5) & ~grow(lines_px, 2)
        steps = np.full(X.shape, 99)
        front = free_edge.copy()
        seen = front.copy()
        for k_ in range(1, 21):
            front = grow(front, 1, region) & ~seen
            steps[front] = k_
            seen |= front
        fade = np.clip(steps * G / 10.0, 0.0, 1.0)
        hreg = np.where(region, hreg * (fade * fade * (3 - 2 * fade)), 0.0)
        # por baixo da beira da pista, para não sobrar fresta junto do muro
        band = grow(region, 6) & ~region & (dist >= 3.4) & (dist <= 5.2) & ~infield
        hreg[band] = np.maximum(deck[band] - 0.04, 0.0)
        plateau = region | band
        print(f'// chão elevado: {region.sum() * G * G:.0f} unidades², altura máxima {hreg.max():.2f}')
    prow = []
    pz_i, px_i = np.nonzero(plateau[::2, ::2])
    if len(pz_i):
        sub = plateau[::2, ::2]
        hsub = hreg[::2, ::2]
        for iz in range(sub.shape[0]):
            cols = np.nonzero(sub[iz])[0]
            if not len(cols):
                continue
            start = prevc = cols[0]
            for c in list(cols[1:]) + [None]:
                if c is None or c != prevc + 1:
                    prow.append([int(iz), int(start), [round(float(hsub[iz, j]), 3) for j in range(start, prevc + 1)]])
                    start = c
                if c is not None:
                    prevc = c

    # altura de cada ponto das barreiras: a maior grama dos dois lados (a barreira fica por cima dela)
    hall = np.maximum(np.where(escape, hgt, 0.0), np.where(region, hreg, 0.0))

    def h_near(x, z):
        ix, iz = int(round((x - minx) / G)), int(round((z - minz) / G))
        win = hall[max(0, iz - 3):iz + 4, max(0, ix - 3):ix + 4]
        h = float(win.max()) if win.size else 0.0
        # junto da beira aberta da pista (na emenda com o muro dela) a barreira fica na altura do piso
        d, lat, k = nearest(x, z)
        side = 1 if lat > 0 else -1
        if kerbs and kerb_need(side, samples[k][3]) > WALL_X + 0.01 and d < 8.0:
            # ao lado de uma zebra: na altura do piso dela (a grama mais alta perto, na rampa, é a de
            # trás, e a barreira ficava acima da zebra); só a grama logo embaixo pode subir isso
            win = hall[max(0, iz - 1):iz + 2, max(0, ix - 1):ix + 2]
            return max(samples[k][5], float(win.max()) if win.size else 0.0)
        if d < 6.0 and open_at(k, side):
            h = max(h, samples[k][5])
        return h


    def thin3(pts, eps_xz=0.02, eps_h=0.02):
        """Tira os pontos que a reta entre os vizinhos já descreve (no plano e na altura)."""
        keep = [pts[0]]
        i = 0
        while i < len(pts) - 1:
            j = i + 1
            while j + 1 < len(pts):
                a, b = pts[i], pts[j + 1]
                ok = True
                for q in pts[i + 1:j + 1]:
                    dx, dz = b[0] - a[0], b[1] - a[1]
                    L2 = dx * dx + dz * dz or 1e-9
                    t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / L2
                    e = abs((q[0] - a[0]) * dz - (q[1] - a[1]) * dx) / math.sqrt(L2)
                    if e > eps_xz or abs(a[2] + (b[2] - a[2]) * t - q[2]) > eps_h:
                        ok = False
                        break
                if not ok:
                    break
                j += 1
            keep.append(pts[j])
            i = j
        return keep

    out_walls = [[[round(x, 3), round(z, 3), round(h, 3)] for x, z, h in
                  thin3([(x, z, h_near(x, z)) for x, z in dense(w, 0.5)])] for w in final]

    data = {
        'comment': 'Gerado por tools/design_barriers.py. Lido por src/Track.ts e tools/make_assets.py. '
                   'open: lados da pista sem muro (side 1 = esquerda de quem dirige; from/to = distância desde a '
                   'largada). walls: barreiras (x, z, altura da grama ao lado; unidades do modelo). '
                   'kerbs: zebras (lado, trecho from/to, largura para fora da beira do asfalto em edge, '
                   'comprimento do afinamento no começo e no fim, na mesma curva da barreira). clearCells: células da grade sem árvores. terrain: grama elevada das áreas de escape ao lado '
                   'das rampas, grade de alturas (linhas [iz, ix0, alturas]; x = x0 + ix * step). plateau: chão '
                   'elevado fora da pista, só visual (mesmo formato).',
        'open': [{'side': r['side'], 'from': round(r['from'], 3), 'to': round(r['to'], 3)} for r in runs],
        'walls': out_walls,
        # a zebra ocupa todo o trecho em que a barreira se afasta, com a largura seguindo a mesma
        # curva dela: cresce de lead_a até from e diminui de to até lead_b
        'kerbs': [{'side': kb['side'], 'from': round(kb['lead_a'], 2), 'to': round(kb['lead_b'], 2), 'width': KERB_W,
                   'taperIn': round(kb['from'] - kb['lead_a'], 2), 'taperOut': round(kb['lead_b'] - kb['to'], 2),
                   'edge': KERB_EDGE} for kb in kerbs],
        'clearCells': cells,
        'terrain': {'x0': round(float(minx), 4), 'z0': round(float(minz), 4), 'step': G, 'rows': rows},
        'plateau': {'x0': round(float(minx), 4), 'z0': round(float(minz), 4), 'step': 2 * G, 'rows': prow},
    }
    with open('src/barriers.json', 'w') as f:
        f.write('{\n')
        f.write(f'  "comment": {json.dumps(data["comment"], ensure_ascii=False)},\n')
        f.write('  "open": [\n' + ',\n'.join('    ' + json.dumps(r) for r in data['open']) + '\n  ],\n')
        f.write('  "walls": [\n' + ',\n'.join('    ' + json.dumps(w) for w in data['walls']) + '\n  ],\n')
        f.write('  "kerbs": [\n' + ',\n'.join('    ' + json.dumps(k) for k in data['kerbs']) + '\n  ],\n')
        f.write(f'  "clearCells": {json.dumps(data["clearCells"])},\n')
        tr = data['terrain']
        f.write(f'  "terrain": {{"x0": {tr["x0"]}, "z0": {tr["z0"]}, "step": {tr["step"]}, "rows": [\n')
        f.write(',\n'.join('    ' + json.dumps(r) for r in tr['rows']))
        f.write('\n  ]},\n')
        tr = data['plateau']
        f.write(f'  "plateau": {{"x0": {tr["x0"]}, "z0": {tr["z0"]}, "step": {tr["step"]}, "rows": [\n')
        f.write(',\n'.join('    ' + json.dumps(r) for r in tr['rows']))
        f.write('\n  ]}\n}\n')
    print('// src/barriers.json gravado')

    # ---------------------------------------------------------------- imagem de conferência
    sc = 4.0
    t = 30.0 * sc - S.min(0) * sc
    W, H = (int(v) for v in (S.max(0) - S.min(0) + 60.0) * sc)
    src = Image.new('RGB', (W, H), (60, 150, 110))
    k = 2

    def to_px(x, z):
        return x * sc + t[0], z * sc + t[1]

    over = src.resize((W * k, H * k)).convert('RGBA')
    ov = Image.new('RGBA', over.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    hmax = max(float(hgt.max()), 1e-6)
    ez, ex = np.nonzero(escape[::2, ::2])
    for iz, ix in zip(ez, ex):
        px, py = to_px(xs[ix * 2], zs[iz * 2])
        hv = hgt[iz * 2, ix * 2] / hmax
        d.rectangle((px * k - 1, py * k - 1, px * k + 1, py * k + 1), fill=(int(170 + 85 * hv), int(255 - 90 * hv), 170, 130))
    rz, rx = np.nonzero(region[::4, ::4])
    for iz, ix in zip(rz, rx):
        px, py = to_px(xs[ix * 4], zs[iz * 4])
        hv = hreg[iz * 4, ix * 4] / max(ELEV, 1e-6)
        d.rectangle((px * k - 1, py * k - 1, px * k + 1, py * k + 1), fill=(255, int(220 - 120 * hv), 60, 150))
    for i, p in enumerate(placed):
        for side in (1, -1):
            m_ = max(1, math.ceil(p['length'] / 0.5))
            q = [to_px(*lateral(*point_on(p, p['length'] * j / m_), side * WALL_X)) for j in range(m_ + 1)]
            d.line([(a * k, b_ * k) for a, b_ in q], fill=(40, 90, 255, 255) if is_open[(i, side)] else (255, 255, 255, 255), width=3)
    for w in final + pit_lines:
        d.line([(to_px(*q)[0] * k, to_px(*q)[1] * k) for q in w], fill=(255, 0, 220, 255), width=4)
    total_s = sum(p['length'] for p in placed)
    for kb in kerbs:
        q = [to_px(*lateral(x, z, yaw, kb['side'] * (KERB_EDGE + KERB_W / 2))) for x, z, yaw, s_, _, _ in samples
             if kb['from'] <= s_ <= kb['to'] or kb['from'] <= s_ + total_s <= kb['to']]
        if len(q) > 1:
            d.line([(a * k, b_ * k) for a, b_ in q], fill=(255, 40, 0, 255), width=5)
    over.alpha_composite(ov)
    over.convert('RGB').resize((W, H), Image.LANCZOS).save('tools/escape_overlay.jpg', quality=88)
    print('// tools/escape_overlay.jpg gravado')


if __name__ == '__main__':
    main()

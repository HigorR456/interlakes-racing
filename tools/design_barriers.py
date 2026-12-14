#!/usr/bin/env python3
"""Áreas de escape: lê o print anotado da pista vista de cima e grava src/barriers.json.

Rode da raiz do projeto, depois do design_track.py:  python3 tools/design_barriers.py [print.png]

O print (padrão: tools/escape_sketch.webp) é o jogo visto de cima, com riscos por cima:
  amarelo   muros da pista que saem (a lateral fica aberta para a grama)
  vermelho  barreiras novas, mais afastadas, que fecham as áreas de escape

Como funciona
  1. Acha a escala e o deslocamento do print casando o eixo da pista (src/track.json) com o
     asfalto escuro da imagem.
  2. Para cada peça da pista (como o src/Track.ts as monta: retas de ~10, módulos de curva de
     7,5°) e cada lado, vê se o risco amarelo cobre o muro. Peças elevadas e rampas não abrem.
  3. Os riscos vermelhos viram linhas (afinamento e grafo dos pixels), são suavizados, cortados
     onde encostam na pista e as pontas são emendadas no muro que ficou.
  4. Um preenchimento a partir da pista, barrado pelos muros, acha as áreas de escape; as células
     da grade de decoração que caem nelas ficam sem árvores.

Saídas
  - src/barriers.json, lido por src/Track.ts e tools/make_assets.py (rode o make_assets.py depois)
  - tools/escape_overlay.jpg: o resultado sobre o print (azul: lado aberto; branco: muros e
    barreiras; verde claro: área de escape)
"""
import json
import math
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, 'tools')
import design_track as dt  # noqa: E402

SKETCH = 'tools/escape_sketch.webp'
PIECE_LEN = 10.0  # mesmo valor de src/Track.ts
STEP = 7.5
WALL_X = 4.75  # eixo do muro da pista
CELL = 9.99  # célula da grade de decoração (CELL_RAW em src/Track.ts)
FINISH_LEN = 10.0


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
            a = math.radians(STEP)
            for _ in range(round(abs(p['turn']) / STEP)):
                out.append(dict(kind='curve', x=x, z=z, yaw=yaw, length=p['radius'] * a, radius=p['radius'],
                                sign=sign, angle=a, raised=raised, s0=s))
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
                            raised=raised, s0=s))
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
    pmin, pmax = P.min(0), P.max(0)
    qmin, qmax = Q.min(0), Q.max(0)
    sc = ((qmax - qmin) / (pmax - pmin)).mean()
    t = qmin - pmin * sc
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


def main():
    sketch = sys.argv[1] if len(sys.argv) > 1 else SKETCH
    track = json.load(open('src/track.json'))
    placed = layout(track)
    total = sum(p['length'] for p in placed)

    # eixo da pista a cada 0,5
    samples = []  # (x, z, yaw, s, índice da peça)
    for i, p in enumerate(placed):
        n = max(1, math.ceil(p['length'] / 0.5))
        for j in range(n):
            x, z, yaw = point_on(p, p['length'] * j / n)
            samples.append((x, z, yaw, p['s0'] + p['length'] * j / n, i))
    S = np.array([(s[0], s[1]) for s in samples])

    img = np.asarray(Image.open(sketch).convert('RGB')).astype(int)
    H, W = img.shape[:2]
    sc, t = fit_image(img, S)
    print(f'// print: {sc:.4f} px por unidade, deslocamento ({t[0]:.1f}, {t[1]:.1f}) px')
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    yellow = (r > 200) & (g > 190) & (b < 90)
    red = (r > 180) & (g < 80) & (b < 80)

    def to_px(x, z):
        return x * sc + t[0], z * sc + t[1]

    def to_model(px, py):
        return (px - t[0]) / sc, (py - t[1]) / sc

    # -- 1. lados abertos (amarelo sobre o muro) --
    def yellow_at(x, z, yaw, side):
        for d in np.arange(3.5, 8.0, 0.25):
            px, py = to_px(*lateral(x, z, yaw, side * d))
            ix, iy = int(round(px)), int(round(py))
            if 0 <= ix < W and 0 <= iy < H and yellow[max(0, iy - 1):iy + 2, max(0, ix - 1):ix + 2].any():
                return True
        return False

    hits = {}
    for x, z, yaw, s, i in samples:
        for side in (1, -1):
            h = hits.setdefault((i, side), [0, 0])
            h[0] += yellow_at(x, z, yaw, side)
            h[1] += 1
    is_open = {}
    for (i, side), (k, n) in hits.items():
        want = k >= n * 0.5
        if want and (placed[i]['raised'] or placed[i]['kind'] == 'finish'):
            print(f'AVISO: peça {i} (s = {placed[i]["s0"]:.1f}) é elevada ou largada; o muro fica')
            want = False
        is_open[(i, side)] = want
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
    for run in runs:
        print(f'// sem muro: lado {"esquerdo" if run["side"] > 0 else "direito"}, s {run["from"]:.1f} a {run["to"]:.1f}')

    def open_at(s, side):
        s %= total
        return any(r['side'] == side and r['from'] - 1e-6 <= s < r['to'] + 1e-6 for r in runs)

    def nearest(x, z):
        d2 = (S[:, 0] - x) ** 2 + (S[:, 1] - z) ** 2
        k = int(d2.argmin())
        sx, sz, yaw, s, i = samples[k]
        lat = (x - sx) * math.cos(yaw) - (z - sz) * math.sin(yaw)
        return math.sqrt(d2[k]), lat, s, yaw

    # pontas de muro que ficaram (onde o lado passa de fechado para aberto)
    wall_ends = []
    for side in (1, -1):
        for i, p in enumerate(placed):
            j = (i + 1) % len(placed)
            if is_open[(i, side)] != is_open[(j, side)]:
                x, z, yaw = point_on(p, p['length'])
                wall_ends.append((side, lateral(x, z, yaw, side * WALL_X)))

    # -- 2. barreiras novas (vermelho) --
    m = red.copy()
    m[1:] |= red[:-1]
    m[:-1] |= red[1:]
    m[:, 1:] |= red[:, :-1]
    m[:, :-1] |= red[:, 1:]
    lines = [[to_model(*q) for q in line] for line in skeleton_lines(m)]
    walls = []
    for line in lines:
        pts = smooth(resample(line, 0.5))
        # corta onde encosta na pista: perto do muro que ficou a barreira sobraria colada nele
        keep = []
        for x, z in pts:
            d, lat, s, _ = nearest(x, z)
            side = 1 if lat > 0 else -1
            keep.append(d > (5.1 if open_at(s, side) else 6.5))
        pieces, cur = [], []
        for q, k in zip(pts, keep):
            if k:
                cur.append(q)
            elif cur:
                pieces.append(cur)
                cur = []
        if cur:
            pieces.append(cur)
        for piece in pieces:
            if sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(piece, piece[1:])) < 2.0:
                continue
            # emenda as pontas perto da pista no muro que ficou (ou na beira da pista)
            for end in (0, -1):
                x, z = piece[end]
                d, lat, s, yaw = nearest(x, z)
                if d > 11.0:
                    continue
                side = 1 if lat > 0 else -1
                cands = [q for sd, q in wall_ends if sd == side and math.hypot(q[0] - x, q[1] - z) < 9.0]
                if cands:
                    target = min(cands, key=lambda q: math.hypot(q[0] - x, q[1] - z))
                else:
                    k = int(((S[:, 0] - x) ** 2 + (S[:, 1] - z) ** 2).argmin())
                    sx, sz, syaw, _, _ = samples[k]
                    target = lateral(sx, sz, syaw, side * WALL_X)
                if end == 0:
                    piece.insert(0, target)
                else:
                    piece.append(target)
            walls.append([(round(x, 3), round(z, 3)) for x, z in rdp(piece, 0.12)])
    print(f'// {len(walls)} barreiras novas, {sum(len(w) - 1 for w in walls)} trechos retos')

    # -- 3. áreas de escape: preenchimento a partir da pista, barrado pelos muros --
    G = 0.5
    minx, minz = S.min(0) - 40
    maxx, maxz = S.max(0) + 40
    nx, nz = int((maxx - minx) / G) + 1, int((maxz - minz) / G) + 1
    xs = minx + np.arange(nx) * G
    zs = minz + np.arange(nz) * G
    X, Z = np.meshgrid(xs, zs)
    # distância até o eixo (aproximada pelos pontos a cada 0,5)
    dist = np.full(X.shape, np.inf)
    for k in range(0, len(S), 2):
        dist = np.minimum(dist, (X - S[k, 0]) ** 2 + (Z - S[k, 1]) ** 2)
    dist = np.sqrt(dist)
    blocked = dist > 32.0
    im_b = Image.new('L', (nx, nz), 0)
    dr = ImageDraw.Draw(im_b)

    def seg(a, b_):
        dr.line([((a[0] - minx) / G, (a[1] - minz) / G), ((b_[0] - minx) / G, (b_[1] - minz) / G)], fill=255, width=2)

    for i, p in enumerate(placed):
        for side in (1, -1):
            if is_open[(i, side)]:
                continue
            n = max(1, math.ceil(p['length'] / 0.5))
            q = [lateral(*point_on(p, p['length'] * j / n), side * WALL_X) for j in range(n + 1)]
            for a, b_ in zip(q, q[1:]):
                seg(a, b_)
    for w in walls:
        for a, b_ in zip(w, w[1:]):
            seg(a, b_)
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
    leak = reach & (dist > 30.0)
    if leak.any():
        print(f'AVISO: a área de escape vaza (chega a 30 unidades da pista em {int(leak.sum())} pontos)')
    print(f'// área de escape: {escape.sum() * G * G:.0f} unidades²')
    cells = sorted({(int(math.floor(x / CELL)), int(math.floor(z / CELL))) for x, z in zip(X[escape], Z[escape])})

    data = {
        'comment': 'Gerado por tools/design_barriers.py. Lido por src/Track.ts e tools/make_assets.py. '
                   'open: lados da pista sem muro (side 1 = esquerda de quem dirige; from/to = distância desde a '
                   'largada). walls: barreiras novas (unidades do modelo). clearCells: células da grade sem árvores.',
        'open': [{'side': r['side'], 'from': round(r['from'], 3), 'to': round(r['to'], 3)} for r in runs],
        'walls': walls,
        'clearCells': cells,
    }
    with open('src/barriers.json', 'w') as f:
        f.write('{\n')
        f.write(f'  "comment": {json.dumps(data["comment"], ensure_ascii=False)},\n')
        f.write('  "open": [\n' + ',\n'.join('    ' + json.dumps(r) for r in data['open']) + '\n  ],\n')
        f.write('  "walls": [\n' + ',\n'.join('    ' + json.dumps(w) for w in data['walls']) + '\n  ],\n')
        f.write(f'  "clearCells": {json.dumps(data["clearCells"])}\n')
        f.write('}\n')
    print('// src/barriers.json gravado')

    # -- imagem de conferência --
    k = 2
    over = Image.open(sketch).convert('RGB').resize((W * k, H * k))
    ov = Image.new('RGBA', over.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    ez, ex = np.nonzero(escape[::2, ::2])
    for iz, ix in zip(ez, ex):
        px, py = to_px(xs[ix * 2], zs[iz * 2])
        d.rectangle((px * k - 1, py * k - 1, px * k + 1, py * k + 1), fill=(170, 255, 170, 110))
    for i, p in enumerate(placed):
        for side in (1, -1):
            n = max(1, math.ceil(p['length'] / 0.5))
            q = [to_px(*lateral(*point_on(p, p['length'] * j / n), side * WALL_X)) for j in range(n + 1)]
            d.line([(a * k, b_ * k) for a, b_ in q], fill=(40, 90, 255, 255) if is_open[(i, side)] else (255, 255, 255, 255), width=3)
    for w in walls:
        d.line([(to_px(*q)[0] * k, to_px(*q)[1] * k) for q in w], fill=(255, 255, 255, 255), width=4)
        for q in w:
            px, py = to_px(*q)
            d.ellipse((px * k - 2, py * k - 2, px * k + 2, py * k + 2), fill=(0, 0, 0, 255))
    over = over.convert('RGBA')
    over.alpha_composite(ov)
    over.convert('RGB').resize((W, H), Image.LANCZOS).save('tools/escape_overlay.jpg', quality=88)
    print('// tools/escape_overlay.jpg gravado')


if __name__ == '__main__':
    main()

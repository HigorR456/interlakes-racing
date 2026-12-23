#!/usr/bin/env python3
"""Relevo do chão: lê o print pintado com a topografia e grava src/terrain.json.

Rode da raiz do projeto, depois do design_track.py e do design_barriers.py:
    python3 tools/design_terrain.py [print.png]

O print (padrão: tools/terrain_sketch.png) é o jogo visto de cima com manchas por cima:
  azul      depressão rasa (a borda da baixada)
  roxo      depressão funda
  vazio     (pixels transparentes) os lagos, no fundo da baixada
As manchas vermelha, laranja e amarela (a parte alta) são ignoradas: essa elevação já existe no
mapa (o trecho elevado, as rampas e o chão elevado de src/barriers.json).

Como funciona
  1. Leva o print para unidades do modelo com SKETCH_FIT (escala e deslocamento). A tinta cobre
     quase todo o asfalto, então o fit_image do design_barriers.py não acha o encaixe sozinho: o
     valor foi medido casando o asfalto que sobrou com o jogo visto de cima. Para outro print,
     passe FIT=1 para tentar o fit_image. O print é do traçado antes do STRETCH do design_track.py:
     cada ponto da grade é procurado nele com db.Warp, que acompanha a pista.
  2. Cada mancha vira uma profundidade-alvo (DEPTH) numa grade de STEP unidades do modelo, e a
     grade é borrada (gaussiana de SIGMA): o desenho serve só de referência e o relevo fica suave.
  3. Perto do trecho elevado, da parte de cima das rampas e do chão elevado o relevo vai a zero aos
     poucos (KEEP_FROM, KEEP_NEAR, KEEP_FAR): a parte alta fica como está. O pé das rampas pode
     ficar na baixada; a rampa só sobe um pouco mais.
  4. Nenhum ponto fica mais de MAX_SLOPE por unidade abaixo do vizinho (o fundo sobe onde
     precisa), e um borrão leve (ROUND) arredonda as quinas.
  5. Lagos: a água fica toda dentro da parte mais baixa, na altura do chão mais baixo em volta dele
     (SHORE_LOOK). Nada em volta fica abaixo dela, e o barranco mais alto é escavado para subir no
     máximo MAX_SLOPE a partir de uma faixa plana (SHORE_FLAT); depois, outro borrão leve.
  6. A margem fica plana e, dentro do contorno (arredondado) do lago, o fundo afunda LAKE_DIP. A
     altura da margem de cada lago vai em "lakes"; a água fica um pouco abaixo (src/Water.ts).

Saídas
  - src/terrain.json, lido por src/Track.ts: x = x0 + ix * step, z = z0 + iz * step, alturas
    (unidades do modelo, negativas na baixada) em linhas de z
  - tools/terrain_overlay.png: o relevo visto de cima, com o eixo da pista (mais escuro = mais fundo; linhas a cada 0,5)
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, 'tools')
import design_barriers as db  # noqa: E402

SKETCH = 'tools/terrain_sketch.png'
# pixels = unidades do modelo * escala + deslocamento (para tools/terrain_sketch.png)
SKETCH_FIT = (3.2712, (72.55, 70.26))
STEP = 1.0  # passo da grade, em unidades do modelo
DEPTH = {'blue': -1.4, 'purple': -3.2, 'lake': -3.8}  # profundidade-alvo de cada mancha
COLORS = {'blue': (63, 72, 204), 'purple': (163, 73, 164)}
SIGMA = 11.0  # borrão (unidades do modelo): quanto maior, mais suave
KEEP_FROM = 2.0  # altura (da pista ou do chão elevado) a partir da qual o relevo some em volta
KEEP_NEAR, KEEP_FAR = 4.0, 38.0  # distância do elevado onde o relevo começa a aparecer e onde fica inteiro
MAX_SLOPE = 0.11  # inclinação máxima do chão (o fundo sobe até respeitar), antes do arredondamento
ROUND = 4.0  # borrão final, que arredonda as quinas deixadas pelo limite de inclinação
SHORE_LOOK = 6.0  # a água fica na altura do chão mais baixo até essa distância do lago
SHORE_ROUND = 2.0  # arredondamento depois de escavar os lagos
SHORE_SOFT = 1.5  # arredonda a quina onde o barranco escavado encontra o relevo (altura)
SHORE_FLAT = 2.5  # faixa plana, na altura da água, em volta de cada lago
LAKE_DIP = 1.3  # quanto o fundo do lago fica abaixo da margem
LAKE_BANK = 5.0  # distância do contorno até o fundo plano (o barranco é mais íngreme na beira)


def blur(a, sigma):
    r = int(math.ceil(3 * sigma))
    k = np.exp(-np.arange(-r, r + 1) ** 2 / (2 * sigma ** 2))
    k /= k.sum()
    p = np.pad(a, r, mode='edge')
    p = np.apply_along_axis(lambda v: np.convolve(v, k, mode='valid'), 0, p)
    return np.apply_along_axis(lambda v: np.convolve(v, k, mode='valid'), 1, p)


def limit_slope(F, s, step):
    """Sobe os pontos fundos demais até nenhum vizinho ficar mais de s por unidade acima."""
    F = F.copy()
    moves = [(dy, dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1) if dy or dx]
    for _ in range(2000):
        old = F
        P = np.pad(F, 1, mode='edge')
        G = F
        for dy, dx in moves:
            n = P[1 + dy:1 + dy + F.shape[0], 1 + dx:1 + dx + F.shape[1]]
            G = np.maximum(G, n - s * step * math.hypot(dx, dy))
        F = G
        if np.abs(F - old).max() < 1e-5:
            break
    return F


def smooth_min(a, b, k):
    """Mínimo arredondado (sem quina onde as duas superfícies se cruzam)."""
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def signed_dist(X, Z, poly):
    """Distância ao polígono, negativa dentro dele."""
    P = np.array(poly)
    inside = np.zeros(X.shape, bool)
    best = np.full(X.shape, np.inf)
    for i in range(len(P)):
        (xa, za), (xb, zb) = P[i - 1], P[i]
        if za != zb:
            cross = ((za > Z) != (zb > Z)) & (X < (xb - xa) * (Z - za) / (zb - za) + xa)
            inside ^= cross
        dx, dz = xb - xa, zb - za
        t = np.clip(((X - xa) * dx + (Z - za) * dz) / (dx * dx + dz * dz or 1), 0, 1)
        best = np.minimum(best, np.hypot(X - (xa + dx * t), Z - (za + dz * t)))
    return np.where(inside, -best, best)


def chaikin(pts, rounds=3):
    """Arredonda um polígono fechado."""
    for _ in range(rounds):
        out = []
        for i in range(len(pts)):
            (x0, z0), (x1, z1) = pts[i], pts[(i + 1) % len(pts)]
            out += [(0.75 * x0 + 0.25 * x1, 0.75 * z0 + 0.25 * z1), (0.25 * x0 + 0.75 * x1, 0.25 * z0 + 0.75 * z1)]
        pts = out
    return pts


def min_dist(X, Z, pts):
    """Distância de cada ponto da grade ao conjunto de pontos pts (N x 2)."""
    out = np.full(X.size, np.inf)
    gx, gz = X.ravel(), Z.ravel()
    for i in range(0, len(pts), 256):
        c = pts[i:i + 256]
        d = (gx[:, None] - c[None, :, 0]) ** 2 + (gz[:, None] - c[None, :, 1]) ** 2
        out = np.minimum(out, d.min(1))
    return np.sqrt(out).reshape(X.shape)


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else SKETCH
    rgba = np.asarray(Image.open(path).convert('RGBA')).astype(int)
    img = rgba[..., :3]
    H, W = img.shape[:2]

    track = json.load(open('src/track.json'))
    placed = db.layout(track)
    db.deck_heights(placed)
    samples = []  # (x, z, altura do piso)
    for p in placed:
        n = max(1, math.ceil(p['length'] / 0.5))
        for j in range(n):
            u = p['length'] * j / n
            x, z, _ = db.point_on(p, u)
            samples.append((x, z, db.height_at(p, u)))
    track0 = db.sketch_track()
    to_old = db.Warp(track, track0)
    P = to_old.A[:, :2]
    P0 = to_old.B[:, :2]  # o mesmo eixo, no traçado do print

    if os.environ.get('FIT'):
        sc, t = db.fit_image(img, P0)
    else:
        sc, t = SKETCH_FIT[0], np.array(SKETCH_FIT[1])
    print(f'// encaixe: {sc:.4f} px por unidade, deslocamento {t[0]:.1f}, {t[1]:.1f}')

    # grade sobre o print inteiro (unidades do modelo)
    x0, z0 = (0 - t[0]) / sc, (0 - t[1]) / sc
    x1, z1 = (W - t[0]) / sc, (H - t[1]) / sc + P[:, 1].max() - P0[:, 1].max()
    xs = np.arange(math.floor(x0), math.ceil(x1) + STEP, STEP)
    zs = np.arange(math.floor(z0), math.ceil(z1) + STEP, STEP)
    X, Z = np.meshgrid(xs, zs)
    X0, Z0 = to_old.grid(xs, zs)  # onde cada ponto da grade fica no print
    px = np.clip(np.round(X0 * sc + t[0]).astype(int), 0, W - 1)
    py = np.clip(np.round(Z0 * sc + t[1]).astype(int), 0, H - 1)
    inside_img = (X0 * sc + t[0] >= 0) & (X0 * sc + t[0] < W) & (Z0 * sc + t[1] >= 0) & (Z0 * sc + t[1] < H)

    # 2) profundidade-alvo de cada mancha, borrada
    target = np.zeros(X.shape)
    pix = rgba[py, px]
    for name, c in COLORS.items():
        m = (np.abs(pix[..., :3] - c) < 24).all(-1)
        target[m & inside_img] = DEPTH[name]
    border = (px < 3) | (py < 3) | (px >= W - 3) | (py >= H - 3)  # a beira do print também é transparente
    target[(pix[..., 3] < 128) & inside_img & ~border] = DEPTH['lake']
    F = blur(target, SIGMA / STEP)

    # 3) perto da parte alta o relevo some. Conta como alta a pista a partir de KEEP_FROM de altura
    #    (o pé das rampas pode ficar na baixada: a rampa sobe um pouco mais) e o chão elevado.
    raised = [(x, z) for x, z, h in samples if h >= KEEP_FROM]
    for key in ('terrain', 'plateau'):
        g = json.load(open('src/barriers.json')).get(key)
        if g:
            for iz, ix0, hs in g['rows']:
                raised += [(g['x0'] + (ix0 + j) * g['step'], g['z0'] + iz * g['step'])
                           for j, h in enumerate(hs) if h >= KEEP_FROM]
    keep = smoothstep(KEEP_NEAR, KEEP_FAR, min_dist(X, Z, np.array(raised)))
    F *= keep

    # 4) inclinação limitada e quinas arredondadas
    F = blur(limit_slope(F, MAX_SLOPE, STEP), ROUND / STEP)

    # 5) lagos: a água fica toda dentro da parte mais baixa, na altura do ponto mais baixo em volta
    #    (até SHORE_LOOK do lago). Em volta nada fica abaixo dela, e o barranco mais alto é escavado
    #    para subir no máximo MAX_SLOPE a partir de uma faixa plana (SHORE_FLAT); perto da parte
    #    alta, só em parte (keep). Depois, um arredondamento leve (SHORE_ROUND).
    scenery = json.load(open('src/scenery.json'))
    S = scenery['scale']
    lakes = {}
    floors = {}  # distância ao contorno arredondado, que dá a linha da água
    for name, poly in scenery['lakes'].items():
        d = signed_dist(X, Z, [(x * S, z * S) for x, z in poly])
        lakes[name] = d
        floors[name] = signed_dist(X, Z, chaikin([(x * S, z * S) for x, z in poly]))
        level = float(F[(d >= 0) & (d < SHORE_LOOK)].min())
        cone = level + MAX_SLOPE * np.maximum(0, d - SHORE_FLAT)
        F = F + keep * (smooth_min(F, cone, SHORE_SOFT) - F)
        F = F + (1 - smoothstep(SHORE_LOOK, 2 * SHORE_LOOK, d)) * np.maximum(0, level - F)
    F = blur(F, SHORE_ROUND / STEP)

    # 6) a margem fica plana e, dentro do contorno, o fundo desce
    levels = {}
    for name, d in lakes.items():
        level = float(F[(d >= 0) & (d < SHORE_LOOK)].min())
        F = F + (1 - smoothstep(SHORE_LOOK, 2 * SHORE_LOOK, d)) * np.maximum(0, level - F)
        flat = 1 - smoothstep(SHORE_FLAT, SHORE_FLAT + 2, d)
        F = F * (1 - flat) + level * flat - LAKE_DIP * (1 - (1 - np.clip(-floors[name] / LAKE_BANK, 0, 1)) ** 2)
        levels[name] = round(level, 3)
        print(f'// lago {name}: margem a {level:.2f}')

    # conferência: inclinação ao longo da pista (subida/descida e de lado, na beira do asfalto)
    def at(x, z):
        fx, fz = (x - xs[0]) / STEP, (z - zs[0]) / STEP
        ix, iz = int(math.floor(fx)), int(math.floor(fz))
        u, v = fx - ix, fz - iz
        return (F[iz, ix] * (1 - u) + F[iz, ix + 1] * u) * (1 - v) + (F[iz + 1, ix] * (1 - u) + F[iz + 1, ix + 1] * u) * v
    grade = cross = 0.0
    for p in placed:
        for j in range(max(1, math.ceil(p['length'] / 0.5))):
            x, z, yaw = db.point_on(p, p['length'] * j / max(1, math.ceil(p['length'] / 0.5)))
            fx, fz, lx, lz = math.sin(yaw), math.cos(yaw), math.cos(yaw), -math.sin(yaw)
            grade = max(grade, abs(at(x + fx, z + fz) - at(x - fx, z - fz)) / 2)
            cross = max(cross, abs(at(x + lx * 4.5, z + lz * 4.5) - at(x - lx * 4.5, z - lz * 4.5)) / 9)
    print(f'// pista: inclinação máxima {grade * 100:.0f}% (frente) e {cross * 100:.0f}% (de lado)')

    # recorta onde há relevo
    F[np.abs(F) < 0.003] = 0
    rows, cols = np.nonzero(F)
    r0, r1 = max(rows.min() - 2, 0), min(rows.max() + 3, F.shape[0])
    c0, c1 = max(cols.min() - 2, 0), min(cols.max() + 3, F.shape[1])
    F = F[r0:r1, c0:c1]
    F[0, :] = F[-1, :] = F[:, 0] = F[:, -1] = 0

    out = {
        'comment': 'Gerado por tools/design_terrain.py. Lido por src/Track.ts. Relevo do chão (depressão em volta dos '
                   'lagos): altura (unidades do modelo) em x = x0 + ix * step, z = z0 + iz * step; h[iz][ix]. '
                   'lakes: altura da margem de cada lago. Fora da grade o chão fica na altura 0.',
        'x0': float(xs[c0]), 'z0': float(zs[r0]), 'step': STEP,
        'lakes': levels,
        'h': [[round(float(v), 3) for v in row] for row in F],
    }
    with open('src/terrain.json', 'w') as f:
        f.write(json.dumps(out, separators=(',', ':')).replace('],[', '],\n['))
    print(f'// src/terrain.json: grade {F.shape[1]} x {F.shape[0]}, mínimo {F.min():.2f}')

    # conferência: relevo visto de cima, com o eixo da pista
    full = np.zeros(X.shape)
    full[r0:r1, c0:c1] = F
    YY, XX = np.mgrid[0:int(len(zs) * STEP * sc), 0:int(len(xs) * STEP * sc)]
    gx = np.clip(np.round(XX / sc / STEP).astype(int), 0, len(xs) - 1)
    gz = np.clip(np.round(YY / sc / STEP).astype(int), 0, len(zs) - 1)
    h = full[gz, gx]
    shade = np.clip(1 + h / 6, 0.2, 1)[..., None]
    band = np.floor(h * 2 + 1e-6)
    lines = np.zeros(h.shape, bool)
    lines[:, 1:] |= band[:, 1:] != band[:, :-1]
    lines[1:, :] |= band[1:, :] != band[:-1, :]
    out_img = np.array([60, 150, 110]) * shade
    out_img[lines] = (255, 255, 255)
    ax, az = ((P - (xs[0], zs[0])) * sc).astype(int).T
    for oy in (-1, 0, 1):
        for ox in (-1, 0, 1):
            out_img[az + oy, ax + ox] = (40, 40, 40)
    Image.fromarray(out_img.astype(np.uint8)).save('tools/terrain_overlay.png')
    print('// tools/terrain_overlay.png gravado')


if __name__ == '__main__':
    main()

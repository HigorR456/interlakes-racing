#!/usr/bin/env python3
"""Desenha o traçado da pista a partir do esboço e gera a lista de peças de src/Track.ts.

Rode da raiz do projeto:  python3 tools/design_track.py [esboco.png]

Como funciona
  1. VERTICES é o polígono de controle do traçado, em pixels do esboço (sentido da corrida).
     Cada vértice tem o raio da curva que o arredonda (também em pixels).
  2. As direções das retas são arredondadas para múltiplos de 15° (as curvas são feitas com
     módulos de 15°) e os comprimentos são corrigidos por mínimos quadrados para o laço fechar.
  3. Cada vértice vira uma curva tangente às duas retas (concordância) com o raio do catálogo
     mais próximo (RADII). O que sobra de cada lado vira reta, em qualquer ângulo (diagonal).
  4. O trecho elevado começa com uma rampa longa na reta da esquerda e termina com outra que
     começa no fim da curva do bico de baixo, como a linha verde do esboço. As rampas têm
     perfil arredondado (peças com "slope").

Saídas
  - grava src/track.json (início e lista de peças), lido por src/Track.ts e tools/make_assets.py
  - imprime a folga mínima entre trechos vizinhos da pista
  - com o esboço, grava tools/design_track_overlay.png (traçado gerado sobre o desenho)
"""
import json
import math
import sys

# Unidades do modelo por pixel do esboço (a peça de pista tem 10 de largura, muro a muro).
SCALE = 0.22
# Raios disponíveis no catálogo de curvas (unidades do modelo, até o eixo da pista).
RADII = [8, 12, 18, 26, 36]
STEP = 7.5  # graus de cada módulo de curva
# Rampas: perfil arredondado (cosseno), começam e terminam na horizontal.
RAMP_UP_LEN = 36.0  # comprimento da subida, na reta da esquerda
RAMP_DOWN_CURVE = 45.0  # graus do fim da curva do bico em que a descida já começa
FINISH_LEN = 10.0

# Polígono de controle: (x, y, raio) em pixels do esboço, na ordem da corrida.
# O primeiro vértice é a curva de cima à esquerda; depois dela começa a reta com a largada.
VERTICES = [
    (140, 84, 148),  # curva grande de cima à esquerda
    (286, 624, 160),  # leve dobra da reta da esquerda
    (397, 952, 22),  # bico de baixo à esquerda
    (514, 840, 68),  # bico do meio, embaixo
    (668, 966, 35),  # canto de baixo à direita
    (790, 512, 200),  # leve dobra do lado direito
    (862, 336, 30),  # canto de cima à direita
    (672, 280, 30),  # entrada do V
    (570, 416, 120),  # leve dobra da perna direita do V
    (382, 632, 28),  # fundo do V
    (264, 360, 32),  # perna esquerda do V
    (256, 286, 26),  # canto de cima da perna esquerda
    (310, 208, 26),  # topo do morrinho
    (497, 334, 28),  # fundo do lóbulo de cima
    (708, 120, 52),  # canto direito do lóbulo
    (553, 72, 300),  # topo
]
# Onde fica a largada (ponto vermelho), em pixels: é projetada na reta da esquerda.
FINISH_AT = (285, 598)
# Índices dos vértices que limitam o trecho elevado: a subida ocupa o começo da reta que sai de
# ELEV_FROM; a descida começa no fim da curva de ELEV_TO e segue pela reta seguinte.
ELEV_FROM = 0
ELEV_TO = 3


def norm_deg(a):
    return (a + 180.0) % 360.0 - 180.0


def solve():
    n = len(VERTICES)
    pts = [(x * SCALE, y * SCALE) for x, y, _ in VERTICES]
    # direções das retas (yaw: 0 = +Z, cresce em direção a +X), arredondadas para 15°
    yaw = []
    lens = []
    for i in range(n):
        ax, az = pts[i]
        bx, bz = pts[(i + 1) % n]
        d = math.degrees(math.atan2(bx - ax, bz - az))
        yaw.append(round(d / STEP) * STEP)
        lens.append(math.hypot(bx - ax, bz - az))
    # fecha o laço: min sum (L - L0)^2  com  sum L_i * dir_i = 0
    D = [[math.sin(math.radians(a)) for a in yaw], [math.cos(math.radians(a)) for a in yaw]]
    r = [sum(D[k][i] * lens[i] for i in range(n)) for k in range(2)]
    M = [[sum(D[a][i] * D[b][i] for i in range(n)) for b in range(2)] for a in range(2)]
    det = M[0][0] * M[1][1] - M[0][1] * M[1][0]
    inv = [[M[1][1] / det, -M[0][1] / det], [-M[1][0] / det, M[0][0] / det]]
    lam = [inv[0][0] * r[0] + inv[0][1] * r[1], inv[1][0] * r[0] + inv[1][1] * r[1]]
    L = [lens[i] - (D[0][i] * lam[0] + D[1][i] * lam[1]) for i in range(n)]
    # novos vértices, com o mesmo centro de massa dos originais
    v = [(0.0, 0.0)]
    for i in range(n - 1):
        x, z = v[-1]
        v.append((x + D[0][i] * L[i], z + D[1][i] * L[i]))
    ox = sum(p[0] for p in pts) / n - sum(p[0] for p in v) / n
    oz = sum(p[1] for p in pts) / n - sum(p[1] for p in v) / n
    v = [(x + ox, z + oz) for x, z in v]

    # curvas: vértice i liga a reta i-1 à reta i
    turns, radii, tang = [], [], []
    for i in range(n):
        t = norm_deg(yaw[i] - yaw[i - 1])
        want = VERTICES[i][2] * SCALE
        R = min(RADII, key=lambda c: abs(math.log(c / want)))
        turns.append(t)
        radii.append(R)
        tang.append(R * math.tan(math.radians(abs(t)) / 2))
    problems = []
    straights = []
    for i in range(n):
        free = L[i] - tang[i] - tang[(i + 1) % n]
        if free < -1e-6:
            problems.append(f'reta {i} curta demais: sobra {free:.2f}')
        straights.append(max(0.0, free))
    return v, yaw, L, turns, radii, tang, straights, problems


def build_pieces(v, yaw, turns, radii, tang, straights):
    """Lista de peças começando no vértice 0 (antes da curva 0)."""
    n = len(v)
    pieces = []
    fx, fz = FINISH_AT[0] * SCALE, FINISH_AT[1] * SCALE
    for i in range(n):
        if turns[i] != 0:
            t = turns[i]
            sign = 1 if t > 0 else -1
            if i == ELEV_TO and abs(t) > RAMP_DOWN_CURVE:
                # a descida começa no fim desta curva
                pieces.append({'piece': 'curve', 'radius': radii[i], 'turn': t - sign * RAMP_DOWN_CURVE})
                pieces.append({'piece': 'curve', 'radius': radii[i], 'turn': sign * RAMP_DOWN_CURVE, 'slope': 'down'})
            else:
                pieces.append({'piece': 'curve', 'radius': radii[i], 'turn': t})
        # reta i, do fim da curva i ao começo da curva i+1
        s = straights[i]
        if s <= 1e-6:
            continue
        if i == ELEV_FROM:
            # rampa de subida no começo, largada no ponto vermelho
            sx = v[i][0] + math.sin(math.radians(yaw[i])) * tang[i]
            sz = v[i][1] + math.cos(math.radians(yaw[i])) * tang[i]
            along = (fx - sx) * math.sin(math.radians(yaw[i])) + (fz - sz) * math.cos(math.radians(yaw[i]))
            a = max(0.0, along - FINISH_LEN / 2 - RAMP_UP_LEN)
            b = s - RAMP_UP_LEN - a - FINISH_LEN
            assert b >= 0, 'a reta da largada é curta demais'
            pieces.append({'piece': 'straight', 'length': RAMP_UP_LEN, 'slope': 'up'})
            if a > 1e-6:
                pieces.append({'piece': 'straight', 'length': a})
            pieces.append({'piece': 'finish'})
            if b > 1e-6:
                pieces.append({'piece': 'straight', 'length': b})
        elif i == ELEV_TO:
            # a descida segue pela reta inteira até a próxima curva
            pieces.append({'piece': 'straight', 'length': s, 'slope': 'down'})
        else:
            pieces.append({'piece': 'straight', 'length': s})
    # elevado: tudo entre a subida e a descida
    high = False
    for p in pieces:
        if p.get('slope') == 'up':
            high = True
        elif p.get('slope') == 'down':
            high = False
        else:
            p['high'] = high
    # junta retas seguidas iguais
    merged = []
    for p in pieces:
        q = merged[-1] if merged else None
        if (q and p['piece'] == 'straight' and q['piece'] == 'straight'
                and q.get('high') == p.get('high') and q.get('slope') == p.get('slope')):
            q['length'] += p['length']
        else:
            merged.append(p)
    return merged


def walk(pieces, x, z, yaw_deg, ds=0.5):
    """Percorre as peças e devolve pontos (x, z, s) do eixo, o ponto final e onde cada peça começa."""
    pts = []
    starts = []
    s0 = 0.0
    for p in pieces:
        starts.append((x, z, yaw_deg))
        kind = p['piece']
        if kind == 'curve':
            R, turn = p['radius'], p['turn']
            sign = 1 if turn > 0 else -1
            yr = math.radians(yaw_deg)
            # centro à esquerda (+X local) quando turn > 0
            cx = x + sign * R * math.cos(yr)
            cz = z - sign * R * math.sin(yr)
            length = R * math.radians(abs(turn))
            m = max(1, int(length / ds))
            for j in range(1, m + 1):
                a = yr + sign * math.radians(abs(turn)) * j / m
                pts.append((cx - sign * R * math.cos(a), cz + sign * R * math.sin(a), s0 + length * j / m))
            yaw_deg += turn
            yr = math.radians(yaw_deg)
            x, z = cx - sign * R * math.cos(yr), cz + sign * R * math.sin(yr)
            s0 += length
        else:
            length = p.get('length', FINISH_LEN)
            yr = math.radians(yaw_deg)
            m = max(1, int(length / ds))
            for j in range(1, m + 1):
                pts.append((x + math.sin(yr) * length * j / m, z + math.cos(yr) * length * j / m, s0 + length * j / m))
            x += math.sin(yr) * length
            z += math.cos(yr) * length
            s0 += length
    return pts, (x, z, yaw_deg), starts


def clearance(pts, skip=25.0):
    best = (1e9, None, None)
    total = pts[-1][2]
    for i in range(0, len(pts), 2):
        for j in range(i + 1, len(pts), 2):
            ds = abs(pts[j][2] - pts[i][2])
            ds = min(ds, total - ds)
            if ds < skip:
                continue
            d = math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1])
            if d < best[0]:
                best = (d, pts[i], pts[j])
    return best


def clean(p):
    out = {'piece': p['piece']}
    if p['piece'] == 'straight':
        out['length'] = round(p['length'], 3)
    if p['piece'] == 'curve':
        out['radius'] = p['radius']
        out['turn'] = p['turn']
    if p.get('high'):
        out['high'] = True
    if p.get('slope'):
        out['slope'] = p['slope']
    return out


def main():
    v, yaw, L, turns, radii, tang, straights, problems = solve()
    for msg in problems:
        print('AVISO:', msg)
    pieces = build_pieces(v, yaw, turns, radii, tang, straights)
    n = len(v)
    y0 = math.radians(yaw[n - 1])
    x0 = v[0][0] - math.sin(y0) * tang[0]
    z0 = v[0][1] - math.cos(y0) * tang[0]
    _, _, starts = walk(pieces, x0, z0, yaw[n - 1])
    # começa na largada
    k = next(i for i, p in enumerate(pieces) if p['piece'] == 'finish')
    pieces = pieces[k:] + pieces[:k]
    sx, sz, start_yaw = starts[k]
    pts, end, _ = walk(pieces, sx, sz, start_yaw)
    gap = math.hypot(end[0] - sx, end[1] - sz)
    print(f'// fechamento: {gap:.4f} unidades, giro final {norm_deg(end[2] - start_yaw):.3f}°')
    print(f'// comprimento total: {pts[-1][2]:.1f} unidades')
    d, a, b = clearance(pts)
    print(f'// menor distância entre eixos de trechos vizinhos: {d:.2f} (a pista tem 10 muro a muro)')
    print(f'//   perto de ({a[0] / SCALE:.0f}, {a[1] / SCALE:.0f}) e ({b[0] / SCALE:.0f}, {b[1] / SCALE:.0f}) px')
    data = {
        'comment': 'Gerado por tools/design_track.py. Lido por src/Track.ts e tools/make_assets.py.',
        'start': {'x': round(sx, 3), 'z': round(sz, 3), 'yaw': start_yaw},
        'pieces': [clean(p) for p in pieces],
    }
    with open('src/track.json', 'w') as f:
        f.write('{\n')
        f.write(f'  "comment": {json.dumps(data["comment"], ensure_ascii=False)},\n')
        f.write(f'  "start": {json.dumps(data["start"])},\n')
        f.write('  "pieces": [\n')
        f.write(',\n'.join('    ' + json.dumps(p) for p in data['pieces']))
        f.write('\n  ]\n}\n')
    print('// src/track.json gravado')

    if len(sys.argv) > 1:
        from PIL import Image, ImageDraw
        src = Image.open(sys.argv[1]).convert('RGBA')
        im = Image.new('RGBA', src.size, (255, 255, 255, 255))
        im.alpha_composite(src)
        over = Image.new('RGBA', src.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(over)
        hw = 5.0 / SCALE
        poly_l, poly_r = [], []
        for j in range(1, len(pts)):
            x0, z0, _ = pts[j - 1]
            x1, z1, _ = pts[j]
            dx, dz = x1 - x0, z1 - z0
            l = math.hypot(dx, dz) or 1
            nx, nz = dz / l, -dx / l
            poly_l.append((x1 / SCALE + nx * hw, z1 / SCALE + nz * hw))
            poly_r.append((x1 / SCALE - nx * hw, z1 / SCALE - nz * hw))
        d.line(poly_l + poly_l[:1], fill=(255, 0, 0, 255), width=2)
        d.line(poly_r + poly_r[:1], fill=(255, 0, 0, 255), width=2)
        d.line([(x / SCALE, z / SCALE) for x, z, _ in pts], fill=(255, 140, 0, 255), width=2)
        for x, z in v:
            d.ellipse((x / SCALE - 4, z / SCALE - 4, x / SCALE + 4, z / SCALE + 4), outline=(0, 160, 255, 255), width=2)
        im.alpha_composite(over)
        im.convert('RGB').save('tools/design_track_overlay.png')
        print('// tools/design_track_overlay.png gravado')


if __name__ == '__main__':
    main()

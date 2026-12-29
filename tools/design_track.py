#!/usr/bin/env python3
"""Desenha o traçado da pista a partir do esboço e grava src/track.json.

Rode da raiz do projeto:  python3 tools/design_track.py [esboco.png]

Como funciona
  1. VERTICES é o polígono de controle do traçado, em pixels do esboço (sentido da corrida).
     Cada vértice tem o raio da curva que o arredonda (também em pixels).
  2. As direções das retas são arredondadas para múltiplos de 7,5° (as curvas são feitas com
     módulos de 7,5°) e os comprimentos são corrigidos por mínimos quadrados para o laço fechar.
  3. Cada vértice vira uma curva tangente às duas retas (concordância) com o raio do catálogo
     mais próximo (RADII). O que sobra de cada lado vira reta, em qualquer ângulo (diagonal).
  4. As transições entre o chão e o elevado (faixas amarelas do esboço) vão de RAMP_UP[0] a
     RAMP_UP[1] e de RAMP_DOWN[0] a RAMP_DOWN[1]. Podem atravessar curvas; dentro de uma curva
     o corte cai no módulo de 7,5° mais próximo. Entre as duas fica o trecho elevado, com a
     largada no ponto FINISH_AT. As rampas têm perfil arredondado (peças com "slope").
  5. STRETCH alarga a pista depois de tudo isso: desce os vértices de baixo e refaz as duas retas
     que levam a eles, em ângulo livre. As curvas nas pontas delas deixam de ser múltiplas de 7,5°:
     cada uma é dividida em módulos iguais de quase 7,5° (ver modules). O traçado sem STRETCH
     continua disponível (design(False)): é nele que os prints anotados foram feitos.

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
FINISH_LEN = 10.0

# Polígono de controle: (x, y, raio) em pixels do esboço, na ordem da corrida.
VERTICES = [
    (266, 100, 70),  # curva de cima à esquerda (começo)
    (126, 246, 152),  # curva de cima à esquerda (fim), entra na reta da largada
    (297, 807, 20),  # bico de baixo à esquerda
    (432, 716, 32),  # bico do meio, embaixo
    (636, 812, 30),  # canto de baixo à direita
    (827, 363, 30),  # canto de cima à direita
    (640, 316, 68),  # entrada do W
    (480, 505, 25),  # fundo direito do W
    (422, 434, 25),  # pico do meio do W
    (274, 508, 25),  # fundo esquerdo do W
    (205, 298, 68),  # canto de cima à esquerda do W
    (286, 242, 25),  # topo, onde o traçado novo encontra o antigo
    (458, 401, 30),  # fundo do lóbulo de cima
    (628, 147, 31),  # canto direito do lóbulo
    (428, 88, 300),  # topo
]
# Onde fica a largada (ponto vermelho), em pixels: é projetada no eixo da pista e tem de cair numa reta.
FINISH_AT = (240, 630)
# Transições (faixas amarelas): começo e fim de cada rampa, em pixels, projetados no eixo da pista.
RAMP_UP = ((340, 105), (165, 410))
RAMP_DOWN = ((270, 740), (630, 785))
# Alargamento: a parte de baixo (vértices `move`) desce `dy` pixels; `radius` troca raios de curva.
# `ahead`: as duas primeiras curvas vão mais para a frente, na direção da reta da largada, para a primeira
# continuar começando no mesmo lugar com o raio maior (a largada e os boxes não mudam).
STRETCH = {'move': (2, 3, 4), 'dy': 112.6, 'radius': {2: 54.5, 3: 54.5, 4: 118}, 'ahead': ((2, 3), 28.5)}
# Largada de hoje (a de cima é a dos prints anotados): mais à frente, na altura dos boxes.
FINISH_NOW = (263, 731)


def modules(turn):
    """Em quantos módulos (de ~7,5°) uma curva de `turn` graus é dividida."""
    return max(1, round(abs(turn) / STEP))


def norm_deg(a):
    return (a + 180.0) % 360.0 - 180.0


def solve(stretch=True):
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

    want_r = {i: r for i, (_, _, r) in enumerate(VERTICES)}
    if stretch:
        want_r.update(STRETCH['radius'])
        v = [(x, z + STRETCH['dy'] * SCALE * (i in STRETCH['move'])) for i, (x, z) in enumerate(v)]
        ahead, by = STRETCH['ahead']
        k = ahead[0]
        ux, uz = v[k][0] - v[k - 1][0], v[k][1] - v[k - 1][1]
        by *= SCALE / math.hypot(ux, uz)
        v = [(x + ux * by * (i in ahead), z + uz * by * (i in ahead)) for i, (x, z) in enumerate(v)]
        for i in range(n):
            j = (i + 1) % n
            if (i in STRETCH['move']) != (j in STRETCH['move']) or (i in ahead) != (j in ahead):
                dx, dz = v[j][0] - v[i][0], v[j][1] - v[i][1]
                yaw[i] = math.degrees(math.atan2(dx, dz))
                L[i] = math.hypot(dx, dz)

    # curvas: vértice i liga a reta i-1 à reta i
    turns, radii, tang = [], [], []
    for i in range(n):
        t = norm_deg(yaw[i] - yaw[i - 1])
        want = want_r[i] * SCALE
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


def piece_len(p):
    if p['piece'] == 'curve':
        return p['radius'] * math.radians(abs(p['turn']))
    return p.get('length', FINISH_LEN)


def build_pieces(v, yaw, turns, radii, tang, straights, stretch=True):
    """Lista de peças começando no vértice 0 (antes da curva 0)."""
    n = len(v)
    pieces = []
    for i in range(n):
        if turns[i] != 0:
            pieces.append({'piece': 'curve', 'radius': radii[i], 'turn': turns[i]})
        if straights[i] > 1e-6:
            pieces.append({'piece': 'straight', 'length': straights[i]})

    # posições do esboço projetadas no eixo (distância desde o começo da lista)
    y0 = math.radians(yaw[n - 1])
    x0 = v[0][0] - math.sin(y0) * tang[0]
    z0 = v[0][1] - math.cos(y0) * tang[0]
    pts, _, _ = walk(pieces, x0, z0, yaw[n - 1], ds=0.25)
    total = pts[-1][2]

    def proj(px):
        x, z = px[0] * SCALE, px[1] * SCALE
        return min(pts, key=lambda p: (p[0] - x) ** 2 + (p[1] - z) ** 2)[2]

    def split(at):
        """Corta a peça que contém a distância `at`; numa curva, no módulo mais próximo."""
        s0 = 0.0
        for k, p in enumerate(pieces):
            length = piece_len(p)
            if s0 < at < s0 + length - 1e-6:
                u = at - s0
                if p['piece'] == 'curve':
                    mods = modules(p['turn'])
                    m = round(u / length * mods)
                    if m <= 0 or m >= mods:
                        return
                    a = dict(p, turn=p['turn'] * m / mods)
                    b = dict(p, turn=p['turn'] * (mods - m) / mods)
                else:
                    a = dict(p, length=u)
                    b = dict(p, length=length - u)
                pieces[k:k + 1] = [a, b]
                return
            s0 += length

    up0, up1 = proj(RAMP_UP[0]), proj(RAMP_UP[1])
    dy = STRETCH['dy'] if stretch else 0.0
    dn0, dn1 = (proj((x, y + dy)) for x, y in RAMP_DOWN)
    fin = proj(FINISH_NOW if stretch else FINISH_AT)
    for at in (up0, up1, dn0, dn1, fin - FINISH_LEN / 2, fin + FINISH_LEN / 2):
        split(at % total)

    def inside(s, a, b):
        return (s - a) % total < (b - a) % total

    s0 = 0.0
    out = []
    for p in pieces:
        mid = (s0 + piece_len(p) / 2) % total
        s0 += piece_len(p)
        if inside(mid, up0, up1):
            p['slope'] = 'up'
        elif inside(mid, dn0, dn1):
            p['slope'] = 'down'
        elif inside(mid, up1, dn0):
            p['high'] = True
        if p['piece'] == 'straight' and inside(mid, fin - FINISH_LEN / 2, fin + FINISH_LEN / 2) \
                and abs(p['length'] - FINISH_LEN) < 0.01:
            p = {'piece': 'finish', 'high': p.get('high', False)}
        out.append(p)
    assert any(p['piece'] == 'finish' for p in out), 'a largada tem de cair numa reta'
    assert all(not (p['piece'] == 'finish' and p.get('slope')) for p in out)

    # junta retas seguidas iguais
    merged = []
    for p in out:
        q = merged[-1] if merged else None
        if (q and p['piece'] == 'straight' and q['piece'] == 'straight'
                and q.get('high') == p.get('high') and q.get('slope') == p.get('slope')):
            q['length'] += p['length']
        elif (q and p['piece'] == 'curve' and q['piece'] == 'curve' and q['radius'] == p['radius']
                and (q['turn'] > 0) == (p['turn'] > 0)
                and q.get('high') == p.get('high') and q.get('slope') == p.get('slope')):
            q['turn'] += p['turn']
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
        out['turn'] = round(p['turn'], 5)
    if p.get('high'):
        out['high'] = True
    if p.get('slope'):
        out['slope'] = p['slope']
    return out


def design(stretch=True):
    """Traçado completo, começando na largada: (vértices, peças, x, z, yaw)."""
    v, yaw, L, turns, radii, tang, straights, problems = solve(stretch)
    for msg in problems:
        print('AVISO:', msg)
    pieces = build_pieces(v, yaw, turns, radii, tang, straights, stretch)
    n = len(v)
    y0 = math.radians(yaw[n - 1])
    x0 = v[0][0] - math.sin(y0) * tang[0]
    z0 = v[0][1] - math.cos(y0) * tang[0]
    _, _, starts = walk(pieces, x0, z0, yaw[n - 1])
    # começa na largada
    k = next(i for i, p in enumerate(pieces) if p['piece'] == 'finish')
    pieces = pieces[k:] + pieces[:k]
    sx, sz, start_yaw = starts[k]
    if stretch:
        # as peças da pista terminam onde a pista dos boxes sai e volta (ali o muro abre e fecha)
        from design_pit import Pit
        pit = Pit(track_data(pieces, sx, sz, start_yaw))
        for at in (pit.in1, pit.out1):
            pieces = cut(pieces, at)
    return v, pieces, sx, sz, start_yaw


def cut(pieces, at):
    """Corta em duas a reta que contém a distância `at` (desde a largada)."""
    out, s0 = [], 0.0
    for p in pieces:
        u, length = at - s0, piece_len(p)
        s0 += length
        if 1e-3 < u < length - 1e-3:
            assert p['piece'] == 'straight', 'a pista dos boxes tem de sair e voltar numa reta'
            out += [dict(p, length=u), dict(p, length=length - u)]
        else:
            out.append(p)
    return out


def track_data(pieces, sx, sz, start_yaw):
    return {
        'comment': 'Gerado por tools/design_track.py. Lido por src/Track.ts e tools/make_assets.py.',
        'start': {'x': round(sx, 3), 'z': round(sz, 3), 'yaw': round(start_yaw, 5)},
        'pieces': [clean(p) for p in pieces],
    }


def main():
    v, pieces, sx, sz, start_yaw = design()
    pts, end, _ = walk(pieces, sx, sz, start_yaw)
    gap = math.hypot(end[0] - sx, end[1] - sz)
    print(f'// fechamento: {gap:.4f} unidades, giro final {norm_deg(end[2] - start_yaw):.3f}°')
    print(f'// comprimento total: {pts[-1][2]:.1f} unidades')
    d, a, b = clearance(pts)
    print(f'// menor distância entre eixos de trechos vizinhos: {d:.2f} (a pista tem 10 muro a muro)')
    print(f'//   perto de ({a[0] / SCALE:.0f}, {a[1] / SCALE:.0f}) e ({b[0] / SCALE:.0f}, {b[1] / SCALE:.0f}) px')
    data = track_data(pieces, sx, sz, start_yaw)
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

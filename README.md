# Interlakes Racing

Jogo de corrida 3D no navegador, feito com [PixiJS 3D](https://pixijs.com/3d). Parte do exemplo **Racing** do PixiJS 3D, com uma câmera de perseguição (atrás do carro, como nos jogos de corrida) no lugar da câmera fixa vista de cima.

## Como rodar

```bash
npm install
npm run build
```

O build gera o `index.html`, um arquivo único com código, modelos e sons embutidos. Abra no Chrome ou Edge com duplo clique. Ele também roda dentro do visualizador de artefatos do Claude.

Gera também `test.html`, que expõe `window.__g` (app, veículo, câmera, sol) para testes automatizados.

## Controles

- **Teclado:** WASD ou setas.
- **Celular:** arraste o dedo. Para os lados vira, para baixo dá ré, e o resto acelera.
- O controle (gamepad) é ignorado quando o navegador o bloqueia, como no app do Claude.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `src/racing.example.ts` | Monta a cena, o sol e as sombras, e roda o laço do jogo |
| `src/Camera.ts` | Câmera de perseguição (distância, altura, campo de visão, anti-muro). Ajuste as constantes no topo |
| `src/Track.ts` | Traçado da pista (`TRACK_CELLS`), decoração e colisores das paredes |
| `src/Vehicle.ts`, `src/Physics.ts` | Carro e física (crashcat) |
| `src/Controls.ts`, `src/TouchJoystick.ts` | Teclado, controle e toque |
| `src/manifest.ts` | Entrega os arquivos de `assets/` embutidos no HTML |
| `build.mjs` | Empacota tudo com esbuild |

## Física do carro

A esfera do crashcat continua cuidando de colisões, rampas e gravidade; `src/Vehicle.ts` define a dirigibilidade em cima dela, a cada passo:

- **Direção (modelo de bicicleta):** o giro é `velocidade / entre-eixos × tan(ângulo da roda)`. O ângulo máximo da roda cai suavemente com a velocidade, então o carro faz curvas fechadas devagar e abre em alta.
- **Aderência:** a velocidade acompanha o carro na curva até o limite lateral dos pneus. No limite, a frente escorrega um pouco para fora (sai de frente, nunca de traseira) e volta sozinha.
- **Peso:** motor que perde força perto da máxima, freio progressivo, arrasto ao soltar o acelerador e inércia de rotação.
- **Visual:** a carroceria inclina nas curvas, agacha ao acelerar e mergulha ao frear; as rodas da frente esterçam. Nada disso afeta a física.

Todos os valores ficam em `VEHICLE_CONFIG`, no topo de `src/Vehicle.ts`, com um comentário em cada um.

## Sombras

O padrão é um único mapa fixo sobre a pista, que não pisca. As cascatas originais, que seguem a câmera, ficam comentadas em `src/racing.example.ts`. O painel de testes de sombra (teclas 1 a 9) fica desligado por `SHOW_SHADOW_TEST_PANEL`.

## Pista

O traçado segue o esboço (sentido anti-horário): reta elevada à esquerda com a largada, bico embaixo, reta oposta subindo pela direita, o "W" no meio e o lóbulo de cima. As transições entre o chão e o elevado são longas: a subida ocupa a curva grande de cima à esquerda e a descida vai do fim da reta da largada até o canto de baixo à direita. Dois lagos azuis e dois prédios brancos com janelas, girados na diagonal, completam o cenário.

A pista é uma corrente de peças em `src/track.json`, montada por `src/Track.ts`: cada peça começa onde a anterior termina, na mesma direção. Por isso as retas ficam em qualquer ângulo, inclusive na diagonal, sem "escadinha" de curvas.

| Peça | O que é |
|---|---|
| `straight` | reta de qualquer comprimento e ângulo (modelo `track-straight`, repetido a cada ~10 e esticado para fechar a medida) |
| `curve` | curva com raio 8, 12, 18, 26 ou 36; `turn` em graus, múltiplo de 7,5 (positivo vira à esquerda). Montada com os módulos `track-curve-r{raio}-{l\|r}`, de 7,5° cada |
| `finish` | largada |
| `slope: "up"` / `"down"` | peças de rampa. Peças seguidas com o mesmo `slope` formam uma rampa só, longa e de perfil arredondado (começa e termina na horizontal), que pode incluir curvas. Cada rampa tem seu modelo (`track-ramp-up`, `track-ramp-down`) |
| `high: true` | a mesma peça elevada 3 unidades, com base de concreto (modelos `-high`) |
| `decoration-lake-top`, `decoration-lake-right` | os lagos, com o contorno das manchas azuis do esboço |
| `decoration-building` | prédio branco com janelas pretas |

A zebra (verde e amarela) e a linha lateral (azul clara) vêm da paleta `assets/Textures/colormap-track.png`, usada só pelas peças `track-*`.

As colisões são geradas a partir das mesmas peças: muros dos dois lados (nas curvas, uma caixa por trecho de arco) e, no elevado e nas rampas, muros que descem até o chão. O piso do trecho elevado, com as duas rampas, é uma malha só de triângulos, sem emendas entre os blocos, para o carro não pular; as pontas dela ficam um pouco abaixo do chão, para a esfera não tropeçar na borda. A volta só conta se o carro passar por todos os checkpoints ao longo do eixo da pista.

### Ferramentas

- `python3 tools/design_track.py esboco.png` grava `src/track.json` a partir do polígono de controle `VERTICES` (em pixels do esboço), confere se o laço fecha e a folga entre trechos vizinhos, e grava `tools/design_track_overlay.png` com o traçado sobre o desenho. O começo e o fim de cada rampa ficam em `RAMP_UP` e `RAMP_DOWN` (pontos do esboço), e a largada em `FINISH_AT`.
- `python3 tools/make_assets.py` (precisa do Pillow) gera os modelos novos: curvas, peças elevadas, rampas (a partir de `src/track.json`, então rode depois do `design_track.py`), lagos e prédio. Os contornos dos lagos e a posição e o giro dos prédios ficam em `src/scenery.json`, lido também pelo jogo.

Se mudar a altura `ELEV`, os raios ou o passo das curvas, mude nos três lugares: `tools/make_assets.py`, `tools/design_track.py` e `src/Track.ts`.

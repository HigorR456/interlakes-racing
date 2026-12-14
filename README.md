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

## Sombras

O padrão é um único mapa fixo sobre a pista, que não pisca. As cascatas originais, que seguem a câmera, ficam comentadas em `src/racing.example.ts`. O painel de testes de sombra (teclas 1 a 9) fica desligado por `SHOW_SHADOW_TEST_PANEL`.

## Pista

A pista é montada em uma grade de peças prontas (reta, curva de 90°, largada, lombada). Largura, raio de curva e ângulos fazem parte dos modelos 3D, não são parâmetros. Mudar o traçado é editar a lista `TRACK_CELLS` em `src/Track.ts`.

## Créditos e licenças

- Código do exemplo Racing: PixiJS, licença MIT (veja `LICENSE`), a partir do port em three.js de mrdoob (MIT).
- Modelos e sons: [Kenney Starter Kit Racing](https://kenney.nl) (CC0). O som de derrapagem tem crédito a Landeplage no exemplo original; confira a licença dele antes de distribuir publicamente.

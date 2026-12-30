# Interlakes Racing

Jogo de corrida 3D no navegador, feito com [Three.js](https://threejs.org). Começou como o exemplo **Racing** do PixiJS 3D (que por sua vez veio do port three.js do Kenney Starter Kit Racing), com uma câmera de perseguição (atrás do carro, como nos jogos de corrida) no lugar da câmera fixa vista de cima.

## Como rodar

```bash
npm install
npm run build
```

O build gera o `index.html`, um arquivo único com código, modelos e sons embutidos. Abra no Chrome ou Edge com duplo clique. Ele também roda dentro do visualizador de artefatos do Claude.

Gera também `test.html`, que expõe `window.__g` (renderizador, cena, veículo, câmera, sol...) para testes automatizados. `__g.frame(dt)` avança o jogo um quadro sem depender do relógio (mesmo com o menu de carros aberto).

`npm run typecheck` confere os tipos do TypeScript.

## Menu de carros e céus

O jogo abre num menu com os carros girando, uma categoria por linha (passeio, pesados e corrida): clique em um (ou use as setas), escolha o céu nas miniaturas de baixo e aperte **START**. **Esc** ou o botão de menu, no canto superior direito, para a corrida e abre o menu de novo; ali, Esc ou o mesmo botão volta para a corrida parada, e START começa uma corrida nova com o carro escolhido.

Os carros ficam na lista `CARS`, em `src/Cars.ts`. Para pôr um carro novo, coloque o `.glb` na pasta e acrescente uma linha na lista. O mesmo modelo pode aparecer mais de uma vez com outra cor de lataria: `paint: '#001344'` (menos nas `vehicle-truck-*`). É o caso dos de passeio (o `light-sport` e variações do `gt-coupe` e do `touring-sedan`) e dos de corrida, variações do `formula`: neles, `accent` troca também a cor dos detalhes e, no `formula`, `detail` põe uma terceira cor (faixa do bico, um flap, filetes e número); sem `detail`, o bico inteiro fica na cor da lataria (no sedã, `detail` é a faixa larga do meio e a da porta de trás; no esportivo, a faixa do meio, as soleiras e as placas da asa). Os pesados são cinco carros de rua, um modelo para cada. Todos os da lista são feitos por código (ver [Carros feitos por código](#carros-feitos-por-código)). Os modelos fora da lista (`hatchback-sports`, `sedan`, `sedan-sports`, `suv`, `suv-luxury`, `race`, `race-future`, `van`, `truck`, `truck-flat`, `delivery-flat`, `race-truck`, `vehicle-truck-*`) continuam na pasta, mas não vão para o `index.html`.

## Céu (skybox)

O céu é um cubo de seis imagens. Para pôr um novo:

1. Crie uma pasta em `assets/skyboxes/` com `px`, `nx`, `py`, `ny`, `pz` e `nz` (`.png`, `.jpg` ou `.webp`), quadradas e do mesmo tamanho, no layout de cruz padrão: `nx pz px nz` na fileira do meio, `py` acima de `pz` e `ny` abaixo.
2. Acrescente uma entrada em `SKIES`, em `src/Skies.ts`: a pasta, o nome e a miniatura do menu, a cor e a distância da neblina, a cor da luz do sol (`lightColor`), a altura e a força dele (`sunHeight` e `sunPower`), quanto a luz se espalha (`sunSpread`, em graus: perto de 1 com o sol limpo, até uns 16 com nuvem na frente), a força da mancha macia em volta do carro (`carShade`) e em que face e posição da imagem está o sol ou, se ele não aparece, a nuvem mais clara (o céu gira sozinho para esse ponto ficar do lado da luz e das sombras).

Ele aparece sozinho no menu. O primeiro da lista é o céu com que o jogo começa. Trocar de céu no menu vale na hora, sem recomeçar a corrida.

Todas as pastas de `assets/skyboxes/` vão embutidas no `index.html`, em PNG, sem perda de qualidade (cerca de 1 MB por céu).

## Controles

- **Teclado:** WASD ou setas.
- **Celular:** botões na tela. À esquerda ficam os de virar; à direita, o de frear (que também dá ré) e o de acelerar. Só aparecem em telas de toque.
- O controle (gamepad) é ignorado quando o navegador o bloqueia, como no app do Claude.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `src/racing.example.ts` | Monta a cena, o sol e as sombras, e roda o laço do jogo (`frame`) |
| `src/Camera.ts` | Câmera de perseguição (distância, altura, campo de visão, anti-muro). Ajuste as constantes no topo |
| `src/Barriers.ts` | Colisão do carro com barreiras e guardrails, pelo contorno de cada modelo |
| `src/Track.ts` | Traçado da pista (`TRACK_CELLS`), decoração e colisores das paredes |
| `src/Terrain.ts` | Relevo do chão (a baixada dos lagos): altura em cada ponto e deformação das malhas |
| `src/Trees.ts` | Árvores: sorteia o modelo (`CommonTree_1` a `CommonTree_5`), o giro e o tamanho de cada uma. A quantidade (com as moitas) é `TREE_DENSITY`, em `src/Track.ts` |
| `src/Stands.ts` | Arquibancadas, prédio ao lado delas e placas de publicidade em volta da pista |
| `src/Props.ts` | Tendas, ambulâncias, tratores, câmeras de TV e placas em cima das barreiras |
| `src/WallLogo.ts` | Logo do jogo no muro da rampa que sobe para a reta principal (`assets/textures/wall-logo.webp`) |
| `src/Fences.ts` | Cerca atrás das barreiras de fora do circuito e no meio da barreira em frente aos boxes |
| `src/Blocks.ts` | Barreiras de blocos (`barrierWall`), com as fileiras em `src/blocks.json` |
| `src/Guardrails.ts` | Guardrails, nas fileiras `Rail` do mesmo arquivo |
| `src/Rows.ts` | Enfileira peças inteiras ao longo de uma linha, por fora nas curvas (cerca e barreiras) |
| `src/Vehicle.ts`, `src/Physics.ts` | Carro e física (crashcat) |
| `src/Cars.ts` | Lista dos carros, cada um com a própria velocidade e dirigibilidade |
| `src/Paint.ts` | Pinta a lataria e os detalhes de um carro com outra cor (`paint`, `accent` e `detail`, em `src/Cars.ts`) |
| `src/CarFinish.ts` | Acabamento dos carros: materiais, reflexo do céu, oclusão e sombra de contato |
| `src/CarShadow.ts` | Sombra do carro, num mapa que anda com ele, e o desenho único da sombra da pista |
| `src/GroundLight.ts` | Sombra macia e oclusão do céu no chão, calculadas aos poucos ao carregar e ao trocar de céu |
| `src/SkyLight.ts` | Luz ambiente tirada da imagem do céu |
| `src/Skies.ts` | Lista dos céus (skybox), com a neblina e a posição do sol de cada um |
| `src/CarMenu.ts` | Menu de escolha do carro e do céu (HTML, com o estilo em `shell.html`) e o botão que o abre |
| `src/Controls.ts`, `src/TouchButtons.ts` | Teclado, controle e toque (os botões são HTML) |
| `src/LapTimer.ts` | Cronômetro e checkpoints; o painel é HTML, com o estilo em `shell.html` |
| `src/Speedometer.ts` | Velocímetro em km/h, no canto inferior direito (HTML, com o estilo em `shell.html`). A conversão usa o tamanho de um carro de verdade (`REAL_WHEELBASE`) |
| `src/Water.ts` | Água dos lagos: cor sólida, translúcida, com reflexo do céu |
| `src/Grass.ts` | Grama 3D em volta da câmera, com vento. Altura, densidade e alcance ficam nas constantes do topo |
| `src/Lawn.ts` | Gramado pintado no chão: manchas de cor e folhas, com as mesmas cores da grama 3D |
| `src/Surfaces.ts` | Acabamento das superfícies: asfalto, concreto, metal, vidro, assentos, lona e folhas |
| `src/Rubber.ts` | Traçado, freadas e curvas, para a borracha no asfalto |
| `src/DriftMarks.ts`, `src/Particles.ts` | Marcas de pneu e fumaça da derrapagem |
| `src/manifest.ts` | Entrega os arquivos de `assets/` embutidos no HTML (`loadModel`, `loadTexture`, `loadSkybox`, `sound`) |
| `build.mjs` | Empacota tudo com esbuild |

## Escala do cenário

A referência de tamanho são os carros: 1 m vale 0,31 no mundo (`METERS`, em `src/Cars.ts`), ou 0,413 em unidades do modelo da pista (que é reduzida por `GRID_SCALE`, 0,75). Numa peça do racing-kit em escala 0,7, uma unidade do kit vale 1,69 m (`UNIT`, em `tools/make_venue.py`). Confira por aqui o tamanho de qualquer objeto novo:

| Objeto | Medida |
|---|---|
| Arquibancada | 14 fileiras de 0,80 m de fundo e 0,42 m de subida, assento a 0,40 m, escadas de 1,2 m; 9,9 m de altura, cobertura a 11,3 a 11,9 m |
| Prédio dos boxes | garagem de 5,4 m com portas de 4 m; escritório com 3,5 m por andar e janelas de 1,6 m |
| Cerca | 4 m de altura, hastes de 14 cm a cada 4,2 m, malha de 30 cm (maior que a de verdade, para se ver) |
| Barreiras | 1,1 m de altura, blocos de 4,2 m |
| Árvores | 9 a 15 m, conforme o modelo, com variação de 18% na altura e 10% na largura |
| Placas | 10 m de altura e de largura; em cima das barreiras, 3 x 1,5 m |
| Arco da largada | 7,5 m de altura |
| Tendas, ambulâncias, tratores, câmeras | 5,8 m, 3 m, 2,6 m e 2 m de altura |
| Prédios de fora do mapa | 3,1 m por andar (28 andares na torre, 14 nos hotéis) |

## Grama

A grama (`src/Grass.ts`) nasce sozinha onde o chão tem a cor de gramado: ao carregar, o jogo olha a pista de cima e guarda a altura do chão e onde é grama. Mudar o traçado, as zebras ou as barreiras não pede ajuste. Para deixá-la mais curta ou mais alta, mude `HEIGHT`; se ficar pesada, baixe `DENSITY` (em telas de toque ela já é menor, por `TOUCH_DENSITY`).

De longe quem aparece é o gramado pintado no chão (`src/Lawn.ts`), gerado por código, com as mesmas manchas da grama 3D. As cores das duas ficam em `LIGHT` e `DARK`, e o contraste das folhas pintadas, em `BLADES_CONTRAST`.

A técnica tem como referência o [FluffyGrass](https://github.com/thebenezer/FluffyGrass); o código é próprio.

## Superfícies

O acabamento das peças (`src/Surfaces.ts`) é desenhado no shader dos materiais, como o gramado, sem malhas nem imagens a mais: uma textura de 512 x 512 feita ao carregar traz, um por canal, o grão do asfalto, as manchas do concreto, os escorridos e os raspões, e o resto (emendas, chapas, assentos, vidros) sai da posição de cada ponto. De longe tudo volta à cor lisa, para não cintilar.

- `MODELS` diz do que é feito cada material de cada modelo, pelo nome (`grey`, `blue`, ...). Um modelo novo fica liso até entrar ali.
- `FINISH` tem a aspereza, o metal e o reflexo do céu de cada superfície, e `PAINT`, o desenho dela. Para mais ou menos textura, mude os números que multiplicam `surfTone` (manchas) e `surfLine` (emendas).
- Metal e vidro refletem o céu escolhido no menu.
- A borracha segue o traçado que `src/Rubber.ts` calcula a partir do eixo da pista: mais forte nas curvas e nas freadas. Mudar o traçado da pista não pede ajuste.
- O verde das árvores varia por face, por altura na copa e por árvore (`SHADE`, `SUNLIT`, `LEAF`, `DRY`, `COOL` e `GLOW`, em `src/Trees.ts`).

As arquibancadas e os boxes usam as medidas de `tools/make_venue.py`: se elas mudarem lá, mude também as do começo de `src/Surfaces.ts`.

## Organização de `assets/`

Organizado por recurso; o build varre as subpastas e usa só o nome do arquivo como chave (`loadModel('track-straight')`), então os nomes não podem se repetir entre pastas.

| Pasta | Conteúdo |
| --- | --- |
| `assets/models/track/` | peças da pista (`track-*`) |
| `assets/models/decoration/` | cenário gerado: prédio, tendas, floresta, terreno |
| `assets/models/vehicles/` | carros pilotáveis; os do menu são os da lista em `src/Cars.ts` |
| `assets/models/scenery/` | objetos de cenário: ambulância, caixa, cone, trator |
| `assets/models/nature/` | árvores, arbustos, gramas e pedras (cores sólidas, sem textura) |
| `assets/models/racing-kit/` | arquibancadas, boxes, tendas, placas, barreiras, cercas, postes e bandeiras (texturas embutidas; o vermelho original virou azul, inclusive em `barrierRed` e `bannerTowerRed`). Na pista, por enquanto, o prédio dos [boxes](#boxes), as [arquibancadas](#arquibancadas-e-placas), a cerca `fenceStraight` e as placas `billboard` |
| `assets/textures/` | paletas e texturas (`colormap*.png`, prédio, fumaça) |
| `assets/textures/colormap-cars.png` | cores dos carros que não são picapes nem os [feitos por código](#carros-feitos-por-código), em faixas: lataria (verde, branco, vermelho, laranja, azul), pneu, para-choque, aro, vidro, farol e lanterna |
| `assets/textures/colormap-ambulance.png` | as mesmas faixas, com lataria branca e luzes azuis, só para a ambulância |
| `assets/textures/interlakes_racing_logo.webp` | logo do jogo com fundo transparente, guardado para um futuro menu; ainda não é usado nem embutido no `index.html` |
| `assets/skyboxes/` | céus, uma pasta para cada, com as seis faces do cubo |
| `assets/audio/` | motor, derrapagem e impacto |

## Física do carro

A esfera do crashcat cuida do piso, das rampas, da gravidade e das paredes dos boxes (as barreiras têm colisão própria, veja `src/Barriers.ts`); `src/Vehicle.ts` define a dirigibilidade em cima dela, a cada passo:

- **Direção (modelo de bicicleta):** o giro é `velocidade / entre-eixos × tan(ângulo da roda)`. O ângulo máximo da roda cai suavemente com a velocidade, então o carro faz curvas fechadas devagar e abre em alta (`STEER_FALLOFF_SPEED`). Ao segurar o botão, as rodas viram aos poucos, sempre no mesmo ângulo por segundo (`STEER_SPEED`: 2,5 s até o fim com o carro parado), e voltam rápido ao centro ao soltar (`STEER_RETURN_SPEED`). Nos pesados cai mais cedo: acima de uns 90 km/h é preciso frear para as curvas fechadas.
- **Aderência:** a velocidade acompanha o carro na curva até o limite lateral dos pneus. No limite, a frente escorrega um pouco para fora (sai de frente, nunca de traseira) e volta sozinha.
- **Peso:** motor forte na arrancada, que perde fôlego conforme a velocidade sobe, freio progressivo, arrasto ao soltar o acelerador e inércia de rotação.
- **Visual:** a carroceria inclina nas curvas, agacha ao acelerar e mergulha ao frear; as rodas da frente esterçam. Nada disso afeta a física.

Os valores de base ficam em `VEHICLE_CONFIG`, no topo de `src/Vehicle.ts`, com um comentário em cada um. Em `src/Cars.ts` cada carro é de uma categoria:

| Categoria | Carros | 0 a 100 | Máxima | Direção |
|---|---|---|---|---|
| `HEAVY` | hatch, sedã, picape, jipe e SUV | 10 s | 186 km/h | dura em alta: precisa frear para as curvas fechadas |
| `ROAD` | cupês GT, em várias cores | 7 s | 200 km/h | ágil |
| `RACE` | fórmulas, em várias cores | 3 s (0 a 300 em 12 s) | 300 km/h | mais ágil que `ROAD`, com freio 25% mais forte |

`HEAVY` são os próprios valores de base. Mude a categoria para mudar todos os carros dela, ou escreva os valores de um carro só na linha dele, por exemplo `{ ...GT, STEER_FALLOFF_SPEED: 4 }`. Grama e boxes freiam todos até a mesma velocidade.

## Carros feitos por código

Dez carros low-poly de desenho próprio saem de scripts: `gt-coupe.glb`, um cupê GT de endurance, `touring-sedan.glb`, um sedã de turismo de quatro portas, `light-sport.glb`, um esportivo leve de motor central, `race-truck.glb`, um caminhão de corrida bicudo, `formula.glb`, um monoposto moderno com halo, e cinco carros de rua: `city-hatch.glb`, `family-sedan.glb`, `double-cab.glb`, `trail-jeep.glb` e `urban-suv.glb`. O caminhão não está na lista do jogo hoje.

```bash
python3 tools/make_gt.py        # só a biblioteca padrão
python3 tools/make_sedan.py
python3 tools/make_sport.py
python3 tools/make_truck.py
python3 tools/make_street.py       # os cinco de rua, ou só os que forem pedidos: make_street.py trail-jeep
python3 tools/make_formula.py
```

As medidas nos scripts são em metros de um carro de verdade; `SCALE` leva ao tamanho dos outros carros. Os de rua ficam em metros também no `.glb`, e quem os reduz é `scale`, em `src/Cars.ts`. A malha, as normais e a escrita do `.glb` são comuns a todos e ficam em `tools/carmesh.py`.

- **GT:** a forma da lataria está em `ROWS` (largura e altura de cada linha do carro em alguns pontos do comprimento), o para-brisa, as janelas e o teto em `cabin`, e asa, saias e retrovisores em `aero`.
- **Sedã:** montado como o GT, com os recortes das portas em `doors` e as faixas inclinadas da porta de trás em `SLASH`.
- **Esportivo:** lataria montada como a do GT; a cabine em bolha, com vidros curvos, e os arcos que descem do teto estão em `canopy`.
- **Caminhão:** cada conjunto mecânico tem a sua função e é um nó separado do modelo, filho de `body` (que é a cabine): `hood`, `grille`, `bumper`, `lights`, `front-fenders`, `roof-fairing`, `exhaust`, `side-skirts`, `rear-fairings` e `chassis`. O capô é definido por `HOOD_Z`, `HOOD_W` e `HOOD_Y`; a grade, por `GRILLE` e pela inclinação em `slope`.
- **De rua:** a forma de cada um está em `SPECS` (largura, ombro, capô, teto, perfil da frente e da traseira) e as peças próprias, como faróis, grade, caçamba e estepe, na função com o nome dele. As rodas, os braços da suspensão (`suspension-*`) e as molas (`spring-*`) são nós separados da carroceria (`body`); no jogo, as molas esticam e encolhem com o balanço dela (`_updateBody`, em `src/Vehicle.ts`).
- **Fórmula:** o casco e os sidepods são seções ao longo do carro (`HULL` e `PODS`); cada conjunto tem a sua função (`halo`, `floor`, `front_wing`, `rear_wing`, `suspension`...).

As cores são materiais lisos, sem textura, em `MATERIALS`: `paint` é a lataria (a que a opção `paint` de `src/Cars.ts` troca) e `accent` a cor dos detalhes (idem, com `accent`). O número do carro é `NUMBER`. As rodas são quatro nós separados, com os mesmos nomes dos outros carros. Os de corrida e os de passeio andam rentes ao chão: se mudar a altura ou `BODY_PITCH` e `BODY_ROLL` (`GT`, `SEDAN`, `SPORT` e `FORMULA`, em `src/Cars.ts`), confira se nada entra no asfalto.

## Sombras

Um mapa de sombra fixo cobre a pista toda (`fitShadowToBox` em `src/racing.example.ts`), então a sombra não pisca nem se move com a câmera. Ele é desenhado uma vez só, ao carregar e ao trocar de céu (`_bake`, em `src/CarShadow.ts`): **um objeto novo que se mexa não terá sombra nele**. O tamanho é `SHADOW_SIZE` (4096, ou 2048 em telas de toque), que pesa na memória da placa de vídeo e não no quadro. Na sombra a luz do céu também cai um pouco (`SHADE_AMBIENT`, em `src/CarShadow.ts`): menor = sombras mais escuras. Não fazem sombra a rede das cercas (só as hastes) e os prédios de fora do mapa. O carro tem um mapa próprio, pequeno e nítido, que anda com ele. Cada céu tem a própria cor de luz (`lightColor` em `src/Skies.ts`), separada da neblina; a luz ambiente acompanha. A altura do sol também é de cada céu (`sunHeight`, em graus): 23 no de dia, a altura do sol na imagem, 8 e 10 no Crepúsculo e no Fim de tarde, com sombras bem compridas, e 50 em Nuvens rosadas, onde a luz vem da nuvem clara no alto; `sunPower` compensa uma parte da luz que o chão perde com o sol baixo. As intensidades do céu e do sol (`SKY_INTENSITY`, `SUN_INTENSITY`) foram ajustadas para o visual ficar igual ao da versão PixiJS.

### Sombra macia e oclusão do céu

- **No chão** (`src/GroundLight.ts`): um mapa visto de cima guarda quanto do sol e quanto do céu chega em cada ponto. Cada um é a soma da sombra do cenário em 51 direções (`SAMPLES`): em volta do sol, dentro do cone de `sunSpread`, e pelo céu todo. Por isso a borda abre com a distância e o pé de muros, árvores e arquibancadas escurece. São `BAKE_STEP` direções por quadro (`src/racing.example.ts`); até o fim, vale a sombra comum. Só conta o que é parado. `SKY_OCCLUSION` ajusta a força da oclusão.
- **Nas outras superfícies** vale o mapa de sombra comum, com a borda mais larga nos céus nublados. No pé delas (até 0,6 unidade) a oclusão do chão continua, cada vez mais fraca.
- **Luz ambiente** (`src/SkyLight.ts`): cada lado recebe a cor da parte do céu que vê. O chão plano recebe a mesma cor de antes; a imagem só dá a diferença entre os lados (`CONTRAST`).

## Acabamento dos carros

Tudo em `src/CarFinish.ts`, sem mudar a malha nem as cores:

- **Materiais:** `FINISHES` tem a aspereza, o metal e a força do reflexo de cada material, pelo nome (`paint`, `glass`, `tire`, `rim`...). Um carro novo que use os mesmos nomes já sai com o acabamento.
- **Reflexo:** o céu escolhido, com um chão e uma linha de árvores simples (`SURROUNDINGS`), vira um mapa de reflexo, refeito só ao trocar de céu. A pista e as barreiras não aparecem nele.
- **Oclusão:** o escuro das caixas de roda, frestas e parte de baixo é calculado no build, por vértice (`tools/bake-ao.mjs`), e fica guardado em `node_modules/.cache/car-ao` até o modelo mudar. `AO_STRENGTH` ajusta a força.
- **Sombra de contato:** uma mancha macia no chão, tirada do contorno de cada modelo (`CHASSIS_DARK` e `TIRE_DARK`), com outra mais larga em volta, conforme o céu (`carShade`). Some quando o carro sai do chão.

## Pista

O traçado segue o esboço (sentido anti-horário): reta elevada à esquerda com a largada, bico embaixo, reta oposta subindo pela direita, o "W" no meio e o lóbulo de cima. As transições entre o chão e o elevado são longas: a subida ocupa a curva grande de cima à esquerda e a descida começa logo depois da largada e vai até o bico de baixo. Nas rampas a grama das áreas de escape sobe junto com a pista, e todo o chão do lado de fora (à esquerda da reta da largada, em volta da curva de cima à esquerda e abaixo do bico) fica na altura da pista mais próxima, com árvores em cima. Dois lagos azuis completam o cenário. Em volta, fora do mapa, há cinco prédios: dois brancos à esquerda, girados na diagonal, e um amarelo, um laranja e um rosa, claros, em cima. A base deles fica abaixo do ponto mais fundo do mapa (`buildingBase`), então parecem mais baixos e distantes; não fazem sombra.

A parte de baixo foi depois afastada do resto (`STRETCH`, em `tools/design_track.py`): as duas retas longas ficaram mais compridas e um pouco menos inclinadas, e a curva de baixo à direita passou de raio 8 para 26. As duas primeiras curvas depois da largada passaram de raio 8 para 12 e foram um pouco para a frente (`ahead`), para a primeira continuar começando no mesmo lugar. Os prints anotados (barreiras, zebras e relevo) são do traçado anterior; os scripts leem cada um naquele traçado e levam o resultado para o de hoje (`Warp`, em `tools/design_barriers.py`), então `STRETCH` pode mudar sem refazer os prints. Ao mudar o traçado, troque também o nome em `_storageKey` (`src/LapTimer.ts`), para a melhor volta antiga não valer na pista nova.

A pista é uma corrente de peças em `src/track.json`, montada por `src/Track.ts`: cada peça começa onde a anterior termina, na mesma direção. Por isso as retas ficam em qualquer ângulo, inclusive na diagonal, sem "escadinha" de curvas.

| Peça | O que é |
|---|---|
| `straight` | reta de qualquer comprimento e ângulo (modelo `track-straight`, repetido a cada ~10 e esticado para fechar a medida) |
| `curve` | curva com raio 8, 12, 18, 26 ou 36; `turn` em graus (positivo vira à esquerda). Montada com os módulos `track-curve-r{raio}-{l\|r}`, de 7,5° cada; quando `turn` não é múltiplo de 7,5, o jogo abre ou fecha todos um pouquinho (`bendModule`) |
| `finish` | largada: linha branca (`FINISH_LINE`) e arco, montados por `make_finish` no `make_assets.py` |
| `slope: "up"` / `"down"` | peças de rampa. Peças seguidas com o mesmo `slope` formam uma rampa só, longa e de perfil arredondado (começa e termina na horizontal), que pode incluir curvas. Cada rampa tem seu modelo (`track-ramp-up`, `track-ramp-down`) |
| `high: true` | a mesma peça elevada 3 unidades, com base de concreto (modelos `-high`) |
| `decoration-building-{white,yellow,orange,pink}` | prédios fora do mapa: `white` é uma torre de concreto de 28 andares, com o corpo central mais alto e uma ala recuada de cada lado; os outros, um hotel com sacadas. Estilo, tamanho, andares, cor, posição e giro ficam em `src/scenery.json` |
| `decoration-tents` | barracas; eram os boxes antigos, hoje fora da pista |

No asfalto não há zebra (as que existem ficam do lado de fora, ver [Zebras](#zebras)). De cada lado há uma linha lateral branca e opaca, rente ao asfalto, de 4,25 a 4,4 do eixo (`SIDE_LINE` no `make_assets.py`; nos boxes, `PIT_SIDE_LINE`), junto da beira (4,5). As cores vêm da paleta `assets/textures/colormap-track.png`, usada só pelas peças `track-*`. O `make_assets.py` refaz o piso das duas peças originais (reta e largada) com `repave`, e as peças geradas saem do mesmo perfil, `PROFILE`.

O carro bate nas barreiras como são desenhadas (`src/Barriers.ts`): o contorno de cada modelo, visto de cima, contra a face dos blocos, dos guardrails e dos muros das peças da pista. Barreira nova em `src/blocks.json` já ganha colisão. Das mesmas peças saem também caixas invisíveis, que só servem para a câmera não atravessar os muros: dos dois lados (nas curvas, uma caixa por trecho de arco) e, no elevado e nas rampas, muros que descem até o chão. O piso do trecho elevado, com as duas rampas, é uma malha só de triângulos, sem emendas entre os blocos, para o carro não pular; as pontas dela ficam um pouco abaixo do chão, para a esfera não tropeçar na borda. A volta só conta se o carro passar por todos os checkpoints ao longo do eixo da pista; cada checkpoint é um portão que atravessa a pista e as áreas de escape.

### Áreas de escape

Em vários trechos a pista não tem muro de um dos lados (ou dos dois): o carro pode sair para a grama, e uma barreira mais afastada fecha a área. Na grama o carro anda a menos da metade da velocidade máxima (`GRASS_SPEED` e `GRASS_DRAG` em `src/Vehicle.ts`) e perde depressa a velocidade que trazia do asfalto. As áreas de escape ficam sem árvores.

Tudo vem de `src/barriers.json`, gerado por `tools/design_barriers.py` a partir dos prints `tools/escape_sketch.webp` a `tools/escape_sketch5.webp`, aplicados nessa ordem: a pista vista de cima com riscos coloridos. Nos dois primeiros, amarelo tira muros e barreiras e vermelho põe barreiras novas (vermelho em cima de um muro da pista devolve esse muro); no terceiro, amarelo tira barreiras, laranja põe barreiras e a área fechada pelo risco magenta vira chão elevado; no quarto, vermelho em cima do muro da pista tira o muro; no quinto, amarelo tira barreiras e vermelho põe barreiras retas. O que cada cor faz em cada print fica em `SKETCHES`, e barreiras desenhadas à mão (em unidades do modelo), em `EXTRA_LINES`. O script deixa as barreiras retas onde dá, arredonda os cantos e, onde a barreira encontra o muro da pista, segue reta na linha do muro e faz uma curva suave. Uma abertura que pega o começo de uma curva passa a começar no fim da reta anterior. Nenhuma barreira atravessa a pista: se a emenda no muro cortaria o asfalto, ela é refeita com curvas menores. A grama termina reta embaixo de cada barreira e entra um pouco sob a beira do asfalto, sem frestas.

| Campo | O que é |
|---|---|
| `open` | lados sem muro: `side` 1 é a esquerda de quem dirige, -1 a direita; `from`/`to` é a distância desde a largada. Não vale para a largada nem, no elevado, fora da entrada dos boxes |
| `walls` | barreiras novas, linhas de pontos `[x, z, altura]` em unidades do modelo (desenhadas com blocos, ou guardrails, veja Guardrails e barreiras de blocos) |
| `kerbs` | zebras: `side`, trecho `from`/`to`, largura `width` para fora da beira do asfalto (`edge`) e comprimento do afinamento no começo e no fim (`taperIn`/`taperOut`, a mesma curva com que a barreira se afasta); vira o modelo `track-kerbs` |
| `clearCells` | células da grade de decoração dentro das áreas de escape |
| `terrain` | altura da grama das áreas de escape junto às rampas e ao elevado (grade de 0,5 unidade); vira o modelo `decoration-escape-terrain` e um piso de colisão |
| `plateau` | chão elevado fora da pista, além dos muros e barreiras (grade de 1 unidade); vira o modelo `decoration-plateau`, só visual. As células de decoração em cima dele sobem junto |

### Zebras

As zebras (listras branca, amarela e verde, nessa ordem, em `KERB_COLORS`, todas com cerca de 1,25 de comprimento, medido ao longo da própria zebra, também nas curvas) ficam do lado de fora do asfalto, nos trechos riscados de vermelho no print `tools/kerb_sketch.webp`: cada risco só diz o lado, o começo e o fim. Onde havia muro da pista, ele sai e uma barreira toma o lugar dele. Essa barreira, e qualquer barreira antiga perto demais, se afasta para dar lugar à zebra: começa a abrir 8 unidades antes do trecho riscado (`KERB_LEAD`), em curva suave, e volta do mesmo jeito depois. A zebra acompanha a barreira em todo esse caminho: nasce fina onde a barreira começa a abrir, cresce na mesma curva até 0,6 de largura (`KERB_W`) a partir da beira do asfalto e diminui do mesmo jeito no fim (`taperIn`/`taperOut`). Se o muro que fica (elevado, largada) não deixa ao menos 6 unidades para a transição (`KERB_LEAD_MIN`), o trecho riscado encolhe. Duas zebras do mesmo lado tão perto que as transições se cruzariam viram uma só. Ao lado das rampas ela fica na altura da grama elevada. A zebra é rente ao piso: o carro passa por cima sem degrau e anda nela como no asfalto (`surfaceAt` em `src/racing.example.ts` conta a largura da zebra de cada lado em cada ponto, afinando nas pontas, que vem em `track.path`). A barreira afastada é alisada (sem facetas), deixa ao lado da zebra uma faixa de grama de 0,6 (`KERB_LAWN`), onde o carro já anda na velocidade da grama, mais 0,45 (`KERB_GAP`, espaço para a base de concreto) e, ao lado das rampas, na altura do piso da zebra.

As peças sem muro usam os modelos `track-straight-open-{l,r,lr}` e `track-curve-r{raio}-{l,r}-open-{l,r,lr}`.

### Boxes

Ao lado esquerdo da reta da largada corre a pista dos boxes, com 4 de largura (a principal tem 9). Ela sai de dentro do asfalto num S suave no começo da reta elevada, segue colada ao muro dela, passa pelos 7 boxes, vira à esquerda antes do bico de baixo e volta tangente à reta da direita. Tem barreira dos dois lados, menos na frente dos boxes; o arco da largada fica com os pés dentro das barreiras. Nela e no pátio o carro anda a no máximo 51,75% da velocidade máxima (`PIT_SPEED` em `src/Vehicle.ts`), 15% a mais que na grama. A área dos boxes está na altura da reta; depois da primeira curva a pista acompanha a altura da principal no ponto mais perto (`FALL_FROM` e `FALL_TO`), para ficar no nível da grama entre as duas, e segue o relevo.

O prédio dos boxes é uma fileira de módulos do racing-kit, na ordem em que o carro passa: `pitsGarageClosed` com `pitsOfficeRoof` em cima, cinco `pitsGarage` com `pitsOffice`, e `pitsGarageCorner` com `pitsOffice` e o radar (`radarEquipment`) na laje. Atrás do 2º, do 4º e do 6º box há uma placa `billboard` virada para fora (`BILLBOARDS`). A ordem fica em `FIRST`, `MIDDLE` e `LAST` no `design_pit.py`, e as paredes que o carro não atravessa, em `SOLID`; nas garagens abertas dá para entrar.

Uma linha branca marca a entrada e outra a saída: continuam a linha da pista dos boxes por dentro da principal (`PIT_LINE` no `make_assets.py`). O grid tem 8 vagas alternadas atrás da linha de largada (`GRID`, `GRID_STEP` e `GRID_LAT` no `design_pit.py`), com a pintura (`GRID_SLOT`, de linhas com `GRID_LINE`) da largura do maior carro e 2/3 do comprimento de um médio (as laterais são brancas só no primeiro quarto, `GRID_SOLID`; o resto é uma linha fina e translúcida), e o carro nasce na primeira. Essa pintura toda vai em `track-marks.glb`.

Tudo sai de `tools/design_pit.py`, que grava `src/pit.json`: larguras, raios, posição dos boxes (`BOX_AT`, `BOXES`, `CELL`) e a barreira que os separa da área de escape do W (`DIVIDER_Z`) são constantes no começo dele. Os outros scripts usam a mesma geometria: o `design_track.py` corta as retas onde os boxes entram e saem, e o `design_barriers.py` tira de lá as barreiras antigas.

A linha de chegada vale também na pista dos boxes. A volta por eles conta, mas não vale como melhor volta (o caminho é mais curto).

### Relevo

Os dois lagos ficam no fundo de uma baixada: o chão desce aos poucos em volta deles, e a pista, a grama, as árvores e as barreiras descem junto. O relevo vem de `src/terrain.json` (gerado por `tools/design_terrain.py`), uma grade de alturas de 1 unidade do modelo; fora dela o chão é plano. A parte alta (o trecho elevado, as rampas e o chão elevado) fica como estava: perto dela o relevo vai a zero aos poucos.

- **Suave:** a pista desce no máximo 15% para frente e 13% de lado, e nenhuma crista é fechada a ponto de tirar o carro do chão na velocidade máxima.
- **Lagos:** ficam no ponto mais baixo da baixada. A altura da margem é a do chão mais baixo no anel em volta do lago (`SHORE_LOOK`); o chão em volta é rebaixado até essa altura (sem cavar perto da parte alta, e com a quina do barranco arredondada por `SHORE_SOFT`), a margem fica plana até `SHORE_FLAT` e o fundo afunda `LAKE_DIP` dentro do contorno do lago.
- **Água** (`src/Water.ts`): enche o relevo até `WATER_LEVEL`, um pouco abaixo da margem, e só existe onde o chão fica abaixo dessa cota; por isso não chega na pista, nas barreiras nem nos objetos. É uma cor só (`COLOR`), sem textura, mais transparente na beira (`OPACITY`, `CLARITY`, `SHALLOW`). O reflexo (`REFLECT_MIN`, `REFLECT_MAX`) sai das imagens do céu escolhido, sem desenhar a cena de novo; carro, árvores e barreiras não aparecem nele, e no lugar há uma faixa de mata junto do horizonte (`WOODS_*`). Ondinhas leves (`RIPPLE`) entortam só o reflexo e o brilho.
- **Visual:** `applyTerrain` (em `src/Terrain.ts`) subdivide as peças que tocam a baixada (arestas de até 1,35 na horizontal; na decoração longe do asfalto, até 5) e sobe ou desce cada vértice, inclinando a normal junto. Os cortes de cada aresta dependem só do comprimento dela, então peças vizinhas não abrem frestas. O chão visual fica 2,5 cm abaixo do asfalto e o chão elevado (`decoration-plateau`) desce `PLATEAU_SINK`, para nenhuma grama aparecer por cima da pista onde o chão é curvo.
- **Física:** o chão inteiro é uma malha só (`floorMesh`): a grade do relevo e, em volta, um anel plano até a borda do mapa, sem emenda entre os dois. Debaixo do elevado e da grama elevada o chão desce um pouco (`coveredFloor`), para não brotar pelo piso de cima, mas só onde esse piso está a mais de `COVER_MIN` do chão: no pé das rampas os dois ficam rentes, sem beirada onde o carro bata ao sair pelo lado. Cada muro é uma caixa só por trecho, inclinada com o chão, e os pisos do elevado (11 vértices de uma beira à outra) e da grama elevada também somam o relevo.
- **Som:** a batida toca em todo contato novo com um muro. No chão, só no pouso depois de um pulo de verdade (0,2 s no ar e queda acima de 2,5 m/s), com o volume pela velocidade de queda; desgrudar por um instante no relevo não faz barulho nem corta a direção.
- **Carro:** inclina para frente e de lado com o chão sob ele (só visual); as marcas de pneu e a fumaça ficam na altura do chão de cada roda.

### Árvores

Cada árvore do mapa é um dos cinco `CommonTree` de `assets/models/nature/`, sorteado em `src/Trees.ts` junto com o giro e o tamanho. As cores do tronco e das folhas ficam em `COLORS`, no mesmo arquivo. O sorteio tem semente fixa (`SEED`), então o mapa é igual em toda partida; troque o número para sortear outra floresta. As áreas sem árvores, moitas nem montinhos ficam em `clearings`, no `src/scenery.json` (contornos em unidades do modelo). Os pontos de cada bloco da grade ficam em `trees`, no `src/scenery.json`; os blocos `decoration-forest` e `decoration-empty` só têm a grama, as moitas e os montinhos.

São cerca de 2000 árvores, desenhadas em lotes (`InstancedMesh`). Para não pesar, o build embute os troncos com 10% dos triângulos (`WOOD_KEEP`, em `build.mjs`); as folhas e os arquivos em `assets/` ficam como são.

### Arquibancadas e placas

Ficam em `ROWS` e `BILLBOARDS`, em `src/Stands.ts`. Cada fileira tem um ponto de partida, um giro e uma lista de peças: módulos retos (`grandStand` aberta, `grandStandCovered` coberta, `grandStandAwning` com toldo, `grandStandTower` com colunas para um prédio em cima) e quinas (`grandStandRound`, `grandStandCoveredRound`), que viram a fileira no ângulo `turn`. `building` põe um prédio (modelos empilhados) no lugar de um módulo. Com `flat`, a fileira toda fica na altura do módulo que está no chão mais baixo; sem ele, sobe em degraus com o terreno. A base de cada módulo é esticada até o chão, e as árvores que ficariam em cima ou na frente são retiradas. Não têm colisão: ficam atrás dos muros, onde o carro não chega.

A cerca (`src/Fences.ts`) fica no chão, encostada do lado de fora das barreiras: a linha que ela acompanha sai de `fencePath`, em `src/Track.ts`. Todos os painéis são inteiros, também nas curvas; ali os postes se afastam um pouco da barreira, para o meio do painel não passar por cima dela. A exceção é a cerca em frente aos boxes, que sai do meio da barreira e começa logo depois da ponta dela (`PIT_FENCE`). Ela é só visual: quem segura o carro é o muro.

### Tendas, veículos parados, câmeras e placas nas barreiras

Ficam em `PROPS` e `BARRIER_SIGNS`, em `src/Props.ts`: para cada modelo, a posição do meio, para onde a frente olha (graus, 0 = +Z, 90 = +X) e, onde o espaço é apertado, uma área sem árvores menor (`clear`). Tendas e câmeras ficam retas, com os pés esticados até o chão; ambulâncias e tratores inclinam com o relevo. As árvores em cima e na frente deles são retiradas. Estão todos atrás das barreiras, onde o carro não chega, e não têm colisão. As fileiras de `billboardLower` se encaixam na barreira mais perto do ponto dado, viradas para o lado `face`: as de cima para a direita do mapa, as de baixo para baixo.

### Guardrails e barreiras de blocos

As barreiras do circuito são fileiras, em `src/blocks.json`. As de nome `Rail` são guardrails (`src/Guardrails.ts`): a parte interna do circuito e o lado esquerdo da primeira curva. São desenhados por código ao longo da linha, com lâmina dupla do lado da pista (dos dois lados, onde há pista em ambos) e um poste a cada 2 m; as medidas ficam no começo do arquivo e a altura é a dos blocos, para as placas em cima deles. Trocar o nome de uma fileira troca o tipo dela.

As outras são de blocos (padrão de cores, linhas de barreira que seguem e lado de fora): `Blue` (azul, azul-claro e branco), `Red` (vermelho e amarelo) e `White` (branco). Nas retas vai o `barrierWall`, de quatro blocos; nas curvas, blocos soltos do mesmo tamanho, sempre crescendo para fora da pista. A altura e a espessura são controladas por `CROSS`, em `src/Blocks.ts` (metade da escala do comprimento, `SCALE`); ao mudá-las, confira a distância da cerca (`buildFence`, em `src/Track.ts`) e os pés do arco da largada (`make_finish`). Onde a fileira passa acima do chão, `src/Blocks.ts` põe uma base de concreto embaixo, sem passar para cima da zebra nem da grama (só a fileira com `lip` avança por baixo da beira do asfalto). Ao lado das áreas de escape os blocos descem até a grama (`restOnGrass` em `src/Track.ts`). O muro que vem no modelo das peças da pista não é desenhado nesses trechos, mas a colisão continua sendo a dele.

### Ferramentas

- `python3 tools/design_track.py esboco.png` grava `src/track.json` a partir do polígono de controle `VERTICES` (em pixels do esboço), confere se o laço fecha e a folga entre trechos vizinhos, e grava `tools/design_track_overlay.png` com o traçado sobre o desenho. O começo e o fim de cada rampa ficam em `RAMP_UP` e `RAMP_DOWN` (pontos do esboço), e a largada em `FINISH_NOW` (`FINISH_AT` é a posição que ela tinha nos prints anotados). O print do esboço mostra o traçado antes do `STRETCH`, então a parte de baixo do desenho não coincide.
- `python3 tools/design_barriers.py [print.png ...]` (precisa do Pillow e do NumPy) grava `src/barriers.json` a partir dos prints anotados (e as zebras, de `tools/kerb_sketch.webp`) e `tools/escape_overlay.jpg` para conferir (azul: lado sem muro; branco: muros da pista; rosa: barreiras; vermelho: zebras; pontos: área de escape, mais claros onde a grama está elevada; laranja: chão elevado). Achar a posição de cada print leva cerca de um minuto; com `FIT_CACHE=arquivo.json` ela fica guardada entre uma rodada e outra. Rode depois do `design_track.py`.
- `python3 tools/make_assets.py` (precisa do Pillow) gera os modelos novos: curvas, peças elevadas, rampas (a partir de `src/track.json`, então rode depois do `design_track.py`), peças sem muro, barreiras, a grama elevada e o chão elevado (a partir de `src/barriers.json`) e prédios. O tamanho, a cor, a posição e o giro dos prédios ficam em `src/scenery.json`, lido também pelo jogo (o contorno dos lagos, no mesmo arquivo, é usado pelo `design_terrain.py`).

- `python3 tools/make_blocks.py` (precisa do Pillow) gera os `barrierWall*` e `barrierBlock*` coloridos, com os padrões de `PATTERNS` e os gradientes de `COLORS`.
- `python3 tools/make_venue.py` (precisa do NumPy) gera as arquibancadas e o prédio dos boxes (`grandStand*`, `pitsGarage*`, `pitsOffice` e `pitsOfficeRoof`), com as medidas em metros no começo do script, e acerta o tamanho do radar.
- `python3 tools/make_fence.py` (precisa do Pillow) refaz o `fenceStraight.glb`: hastes quadradas de lado `POST`, com o gradiente de cinza das barreiras. A imagem da rede é a do modelo original.

- `python3 tools/design_terrain.py [print.png]` (precisa do Pillow e do NumPy) grava `src/terrain.json` a partir do print `tools/terrain_sketch.png`: o jogo visto de cima com a topografia pintada (azul: baixada rasa; roxo: baixada funda; transparente: os lagos; vermelho, laranja e amarelo, a parte alta, são ignorados). O desenho só serve de referência: as manchas viram profundidades (`DEPTH`), são borradas (`SIGMA`), a inclinação é limitada (`MAX_SLOPE`) e os lagos ficam planos. Mostra a inclinação máxima ao longo da pista e grava `tools/terrain_overlay.png` (o relevo visto de cima, com o eixo da pista e uma linha a cada 0,5 de profundidade). Rode depois do `design_barriers.py`.
- `python3 tools/design_pit.py` (precisa do Pillow e do NumPy) grava `src/pit.json` (os boxes) e `tools/pit_overlay.png` para conferir. Rode depois do `design_terrain.py` e antes do `make_assets.py`.

Se mudar a altura `ELEV`, os raios ou o passo das curvas, mude nos três lugares: `tools/make_assets.py`, `tools/design_track.py` e `src/Track.ts`.

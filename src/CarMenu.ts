import type { Object3D, WebGLRenderer } from 'three';
import { DirectionalLight, HemisphereLight, PerspectiveCamera, Scene } from 'three';

import type { CarSpec } from './Cars';
import { skyboxFaceUrl } from './manifest';
import type { SkySpec } from './Skies';
import { CAR_SCALE } from './Vehicle';

const BACKGROUND = 0x22303c;
const SPIN_SPEED = 0.9; // giro dos carros (rad/s)
const FOV = 24;
// espaço que o maior carro ocupa girando, em unidades do modelo (metade da largura e da altura)
const FIT_X = 1.85;
const FIT_Y = 1.15;
const LOOK_Y = 0.65;
const CAMERA_TILT = 0.32; // a câmera olha os carros um pouco de cima (rad)

const TAN = Math.tan((FOV * Math.PI) / 360);

interface Card {
  button: HTMLButtonElement;
  view: HTMLElement;
  model: Object3D;
}

/**
 * Menu de escolha do carro e do céu: um cartão para cada carro, girando, e embaixo as miniaturas dos
 * céus e o botão START. O céu troca na hora, sem recomeçar a corrida; o carro, só no START.
 * Os cartões são HTML (estilo em shell.html, #menu); os carros são desenhados no próprio canvas do
 * jogo, por trás, um recorte por cartão. Com o menu aberto a corrida fica parada.
 */
export class CarMenu {
  /** Chamado ao apertar START, já com o menu fechado. */
  public onStart: (car: CarSpec) => void = () => {};
  /** Chamado sempre que o menu abre ou fecha. */
  public onToggle: (open: boolean) => void = () => {};

  /** Chamado ao escolher outro céu. */
  public onSky: (sky: SkySpec) => void = () => {};

  private readonly _root = document.createElement('div');
  private readonly _startButton = document.createElement('button');
  private readonly _toggleButton = document.createElement('button');
  private readonly _cards: Card[];
  private readonly _scene = new Scene();
  private readonly _camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  private _selected = 0;
  private _open = false;
  /** Já há uma corrida para onde voltar. */
  private _racing = false;
  private _angle = 0.6;

  constructor(
    private readonly _cars: CarSpec[],
    models: Object3D[],
    skies: SkySpec[],
  ) {
    this._root.id = 'menu';
    this._root.innerHTML = '<h1>Escolha o carro e o céu</h1><div class="cars"></div><div class="bottom"><div class="skies" role="group" aria-label="Escolha o céu"></div></div>';

    const grid = this._root.querySelector('.cars')!;

    this._cards = _cars.map((car, i) => {
      const button = document.createElement('button');
      const view = document.createElement('span');
      const label = document.createElement('span');

      button.type = 'button';
      button.className = i > 0 && car.category !== _cars[i - 1].category ? 'car first' : 'car';
      view.className = 'view';
      label.className = 'name';
      label.textContent = car.name;
      button.append(view, label);
      button.addEventListener('click', () => this._select(i));
      grid.append(button);

      const model = models[i].clone();

      if (car.bodyHeight !== undefined) model.getObjectByName('body')!.position.y = car.bodyHeight;
      model.scale.setScalar((car.scale ?? CAR_SCALE) / CAR_SCALE);
      model.visible = false;
      this._scene.add(model);

      return { button, view, model };
    });

    const skyButtons = skies.map((sky, i) => {
      const button = document.createElement('button');
      const label = document.createElement('span');

      button.type = 'button';
      button.className = 'sky';
      button.style.backgroundImage = `url(${skyboxFaceUrl(sky.folder, sky.thumb)})`;
      button.setAttribute('aria-pressed', String(i === 0));
      label.className = 'name';
      label.textContent = sky.name;
      button.append(label);
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-pressed') === 'true') return;
        skyButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
        this.onSky(sky);
      });

      return button;
    });

    this._root.querySelector('.skies')!.append(...skyButtons);

    this._startButton.type = 'button';
    this._startButton.className = 'start';
    this._startButton.textContent = 'START';
    this._startButton.addEventListener('click', () => this._start());
    this._root.querySelector('.bottom')!.append(this._startButton);

    this._toggleButton.type = 'button';
    this._toggleButton.id = 'menu-button';
    this._toggleButton.setAttribute('aria-label', 'Menu');
    this._toggleButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v2.5H3zm0 5.75h18v2.5H3zm0 5.75h18V19H3z"/></svg>';
    this._toggleButton.addEventListener('click', () => {
      this._toggleButton.blur();
      this.toggle();
    });

    document.body.append(this._root, this._toggleButton);
    window.addEventListener('keydown', this._onKeyDown);

    const sun = new DirectionalLight(0xfff4e0, 2.6);

    sun.position.set(3, 5, 4);
    this._scene.add(new HemisphereLight(0xc8d8e8, 0x8a8a8a, 3.2), sun);
    this._select(0);
  }

  public get isOpen(): boolean {
    return this._open;
  }

  /** Abre o menu ou, se já houver uma corrida parada, volta para ela. */
  public toggle(): void {
    if (!this._open) this._setOpen(true);
    else if (this._racing) this._setOpen(false);
  }

  /** Gira os carros e desenha cada um dentro do seu cartão. */
  public render(renderer: WebGLRenderer, dt: number): void {
    const height = window.innerHeight;

    this._angle += SPIN_SPEED * dt;
    renderer.setClearColor(BACKGROUND);
    renderer.clear();
    renderer.setScissorTest(true);

    for (const { view, model } of this._cards) {
      const box = view.getBoundingClientRect();

      if (box.width < 1 || box.height < 1) continue;

      const aspect = box.width / box.height;
      const distance = Math.max(FIT_Y / TAN, FIT_X / (TAN * aspect)) + 1;

      this._camera.aspect = aspect;
      this._camera.position.set(0, LOOK_Y + Math.sin(CAMERA_TILT) * distance, Math.cos(CAMERA_TILT) * distance);
      this._camera.lookAt(0, LOOK_Y, 0);
      this._camera.updateProjectionMatrix();

      renderer.setViewport(box.left, height - box.bottom, box.width, box.height);
      renderer.setScissor(box.left, height - box.bottom, box.width, box.height);
      model.rotation.y = this._angle;
      model.visible = true;
      renderer.render(this._scene, this._camera);
      model.visible = false;
    }

    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, window.innerWidth, height);
  }

  private _start(): void {
    this._racing = true;
    this._setOpen(false);
    this.onStart(this._cars[this._selected]);
  }

  private _setOpen(open: boolean): void {
    this._open = open;
    document.body.classList.toggle('menu-open', open);
    // sem corrida para onde voltar, o botão de menu não teria o que fazer
    this._toggleButton.hidden = open && !this._racing;
    if (open) this._startButton.focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur();
    this.onToggle(open);
  }

  private _select(index: number): void {
    this._selected = index;
    this._cards.forEach(({ button }, i) => button.setAttribute('aria-pressed', String(i === index)));
  }

  /** Carro da linha de cima (-1) ou de baixo (1) mais perto do escolhido; -1 se não houver linha. */
  private _inNextRow(step: number): number {
    const tops = [...new Set(this._cards.map(({ button }) => button.offsetTop))];
    const { offsetTop, offsetLeft } = this._cards[this._selected].button;
    const top = tops[tops.indexOf(offsetTop) + step];
    let best = -1;
    let distance = Infinity;

    this._cards.forEach(({ button }, i) => {
      const d = Math.abs(button.offsetLeft - offsetLeft);

      if (button.offsetTop === top && d < distance) {
        best = i;
        distance = d;
      }
    });

    return best;
  }

  private readonly _onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Escape') {
      if (!e.repeat) this.toggle();
      return;
    }
    if (!this._open) return;

    // setas escolhem o carro; para cima e para baixo pulam uma linha da grade
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.code];

    if (step === undefined) return;

    const next = e.code === 'ArrowUp' || e.code === 'ArrowDown' ? this._inNextRow(step) : this._selected + step;

    if (next >= 0 && next < this._cards.length) this._select(next);
    // Enter passa a valer para o START, e não para um cartão clicado antes
    this._startButton.focus({ preventScroll: true });
  };
}

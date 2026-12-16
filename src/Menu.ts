/**
 * Menu de pausa (Esc): continuar ou trocar de carro. É HTML por cima do jogo, com o estilo em
 * `shell.html`. No celular, o botão ☰ no canto abre o mesmo menu. O carro escolhido aparece
 * girando numa prévia 3D.
 */

export interface CarOption {
  id: string;
  name: string;
  detail: string;
}

export class PauseMenu {
  public open = false;
  /** Canvas da prévia 3D do carro (quem desenha nele é o `CarPreview`). */
  public readonly previewCanvas: HTMLCanvasElement;

  private readonly _overlay: HTMLElement;
  private readonly _carButtons = new Map<string, HTMLButtonElement>();
  private _current: string;

  constructor(
    cars: CarOption[],
    current: string,
    private readonly _onToggle: (open: boolean) => void,
    private readonly _onSelectCar: (id: string) => void,
  ) {
    this._current = current;

    this._overlay = document.createElement('div');
    this._overlay.id = 'menu';
    this._overlay.hidden = true;

    const panel = document.createElement('div');

    panel.className = 'panel';
    panel.innerHTML = '<h2>Pausado</h2>';

    const resume = document.createElement('button');

    resume.className = 'primary';
    resume.textContent = 'Continuar';
    resume.addEventListener('click', () => this.setOpen(false));
    panel.appendChild(resume);

    const heading = document.createElement('h3');

    heading.textContent = 'Trocar de carro';
    panel.appendChild(heading);

    this.previewCanvas = document.createElement('canvas');
    this.previewCanvas.className = 'preview';
    panel.appendChild(this.previewCanvas);

    for (const car of cars) {
      const b = document.createElement('button');

      b.className = 'car';
      b.innerHTML = `<b></b><small></small>`;
      b.querySelector('b')!.textContent = car.name;
      b.querySelector('small')!.textContent = car.detail;
      b.addEventListener('click', () => {
        // O menu fica aberto, com o carro novo girando na prévia; "Continuar" volta ao jogo.
        this._select(car.id);
      });
      this._carButtons.set(car.id, b);
      panel.appendChild(b);
    }

    const tip = document.createElement('p');

    tip.textContent = 'Esc abre e fecha este menu.';
    panel.appendChild(tip);

    this._overlay.appendChild(panel);
    // Clique fora do painel fecha.
    this._overlay.addEventListener('click', (e) => {
      if (e.target === this._overlay) this.setOpen(false);
    });
    document.body.appendChild(this._overlay);

    const menuButton = document.createElement('button');

    menuButton.id = 'menu-button';
    menuButton.setAttribute('aria-label', 'Menu');
    menuButton.textContent = '☰';
    menuButton.addEventListener('click', () => this.setOpen(!this.open));
    document.body.appendChild(menuButton);

    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || e.repeat) return;
      e.preventDefault();
      this.setOpen(!this.open);
    });

    this._markCurrent();
  }

  public setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    this._overlay.hidden = !open;
    this._onToggle(open);
  }

  private _select(id: string): void {
    if (id === this._current) return;
    this._current = id;
    this._markCurrent();
    this._onSelectCar(id);
  }

  private _markCurrent(): void {
    for (const [id, b] of this._carButtons) b.classList.toggle('selected', id === this._current);
  }
}

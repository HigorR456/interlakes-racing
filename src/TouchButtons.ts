/** Dois botões lado a lado. Cada dedo aperta o botão do lado em que está e pode deslizar de um para o outro. */
class ButtonPair {
  private readonly _pointers = new Map<number, 0 | 1>();
  private readonly _root = document.createElement('div');
  private readonly _buttons: HTMLElement[];

  constructor(className: string, buttons: { label: string; icon: string; className?: string }[]) {
    this._root.className = `touch-pair ${className}`;
    this._buttons = buttons.map(({ label, icon, className: extra }) => {
      const el = document.createElement('div');

      el.className = `touch-btn ${extra ?? ''}`;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', label);
      el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg>`;
      this._root.append(el);

      return el;
    });
    document.body.append(this._root);

    this._root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this._press(e);
    });
    // segurar o dedo não deve abrir o menu do navegador
    this._root.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('pointermove', (e) => {
      if (this._pointers.has(e.pointerId)) this._press(e);
    });
    window.addEventListener('pointerup', this._release);
    window.addEventListener('pointercancel', this._release);
    window.addEventListener('blur', () => {
      this._pointers.clear();
      this._paint();
    });
  }

  /** -1 com o botão da esquerda apertado, 1 com o da direita, 0 com nenhum ou os dois. */
  public get value(): number {
    return Number(this._isDown(1)) - Number(this._isDown(0));
  }

  private _isDown(index: number): boolean {
    for (const pressed of this._pointers.values()) if (pressed === index) return true;

    return false;
  }

  private _press(e: PointerEvent): void {
    const box = this._root.getBoundingClientRect();

    this._pointers.set(e.pointerId, e.clientX < box.left + box.width / 2 ? 0 : 1);
    this._paint();
  }

  private readonly _release = (e: PointerEvent): void => {
    if (this._pointers.delete(e.pointerId)) this._paint();
  };

  private _paint(): void {
    this._buttons.forEach((el, i) => el.classList.toggle('down', this._isDown(i)));
  }
}

/**
 * Botões de toque: virar no lado esquerdo da tela, frear e acelerar no direito.
 * Só aparecem em telas de toque (classe `touch` no body); o estilo fica em shell.html.
 */
export class TouchButtons {
  private readonly _steer = new ButtonPair('touch-steer', [
    { label: 'Virar à esquerda', icon: 'M16 4 6 12l10 8z' },
    { label: 'Virar à direita', icon: 'M8 4l10 8-10 8z' },
  ]);

  private readonly _pedals = new ButtonPair('touch-pedals', [
    { label: 'Frear e dar ré', icon: 'M4 8h16L12 18z', className: 'brake' },
    { label: 'Acelerar', icon: 'M4 16h16L12 6z', className: 'gas' },
  ]);

  constructor(area: HTMLElement) {
    area.style.touchAction = 'none';

    const show = (): void => document.body.classList.add('touch');

    if (window.matchMedia('(pointer: coarse)').matches) show();
    // notebook com tela de toque: aparecem no primeiro toque
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') show();
    });
  }

  /** -1 = esquerda, 1 = direita. */
  public get x(): number {
    return this._steer.value;
  }

  /** 1 = acelerar, -1 = frear. */
  public get z(): number {
    return this._pedals.value;
  }
}

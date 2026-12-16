import type { TouchJoystick } from './TouchJoystick';

export interface ControlsState {
  x: number;
  z: number;
  touchActive: boolean;
}

export class Controls {
  private readonly _keys: Record<string, boolean> = Object.create(null);
  private _padsAllowed = true;
  private readonly _joystick: TouchJoystick | null;

  constructor(joystick: TouchJoystick | null = null) {
    this._joystick = joystick;

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', () => this.releaseAll());
  }

  /** Solta todas as teclas (ao perder o foco ou abrir o menu). */
  public releaseAll(): void {
    for (const k in this._keys) this._keys[k] = false;
  }

  public destroy(): void {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
  }

  public update(): ControlsState {
    let x = 0;
    let z = 0;

    if (this._keys.KeyA || this._keys.ArrowLeft) x -= 1;
    if (this._keys.KeyD || this._keys.ArrowRight) x += 1;
    if (this._keys.KeyW || this._keys.ArrowUp) z += 1;
    if (this._keys.KeyS || this._keys.ArrowDown) z -= 1;

    // O visualizador do Claude bloqueia o gamepad por política de permissões; nesse caso só teclado e toque.
    let pads: (Gamepad | null)[] = [];

    if (this._padsAllowed) {
      try {
        pads = navigator.getGamepads ? navigator.getGamepads() : [];
      } catch {
        this._padsAllowed = false;
      }
    }

    for (const gp of pads) {
      if (!gp) continue;

      const stickX = gp.axes[0];

      if (Math.abs(stickX) > 0.15) x = stickX;

      const rt = gp.buttons[7]?.value ?? 0;
      const lt = gp.buttons[6]?.value ?? 0;

      if (rt > 0.1 || lt > 0.1) z = rt - lt;

      break;
    }

    const touchActive = false;

    if (this._joystick && this._joystick.touchActive) {
      const jx = this._joystick.dirX;
      const jy = this._joystick.dirY;
      const mag = Math.sqrt(jx * jx + jy * jy);

      if (mag > 0.15) {
// Câmera atrás do carro: lado vira, para baixo dá ré, o resto acelera.
        x = jx;
        z = jy > 0.6 ? -1 : 1;
        }
    }

    return { x, z, touchActive };
  }

  private readonly _onKeyDown = (e: KeyboardEvent): void => {
    if (e.code.startsWith('Arrow')) e.preventDefault();
    this._keys[e.code] = true;
  };

  private readonly _onKeyUp = (e: KeyboardEvent): void => {
    this._keys[e.code] = false;
  };
}

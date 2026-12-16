const STEER_RANGE = 40;
const KNOB_TRAVEL = 60;

/**
 * Joystick de toque: o dedo que encosta vira o centro, e arrastar dá a direção.
 * Só reage a toque (o mouse não aciona). O anel e o botão são elementos HTML; o estilo fica em shell.html.
 */
export class TouchJoystick {
  public dirX = 0;
  public dirY = 0;
  public touchActive = false;

  private _pointerId: number | null = null;
  private _startX = 0;
  private _startY = 0;

  private readonly _ring: HTMLElement;
  private readonly _knob: HTMLElement;

  constructor(area: HTMLElement) {
    this._ring = document.createElement('div');
    this._ring.className = 'joy-ring';
    this._knob = document.createElement('div');
    this._knob.className = 'joy-knob';
    this._ring.hidden = true;
    this._knob.hidden = true;
    document.body.append(this._ring, this._knob);

    area.style.touchAction = 'none';
    area.addEventListener('pointerdown', this._onDown);
    window.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerup', this._onUp);
    window.addEventListener('pointercancel', this._onUp);
  }

  private _place(el: HTMLElement, x: number, y: number): void {
    el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
  }

  private readonly _onDown = (e: PointerEvent): void => {
    if (this._pointerId !== null) return;
    if (e.pointerType !== 'touch') return;

    this._pointerId = e.pointerId;
    this._startX = e.clientX;
    this._startY = e.clientY;
    this.touchActive = true;
    this.dirX = 0;
    this.dirY = 0;

    this._place(this._ring, this._startX, this._startY);
    this._place(this._knob, this._startX, this._startY);
    this._ring.hidden = false;
    this._knob.hidden = false;
  };

  private readonly _onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this._pointerId) return;

    let dx = (e.clientX - this._startX) / STEER_RANGE;
    let dy = (e.clientY - this._startY) / STEER_RANGE;
    const mag = Math.sqrt(dx * dx + dy * dy);

    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }

    this.dirX = dx;
    this.dirY = dy;

    this._place(this._knob, this._startX + dx * KNOB_TRAVEL, this._startY + dy * KNOB_TRAVEL);
  };

  private readonly _onUp = (e: PointerEvent): void => {
    if (e.pointerId !== this._pointerId) return;

    this._pointerId = null;
    this.touchActive = false;
    this.dirX = 0;
    this.dirY = 0;
    this._ring.hidden = true;
    this._knob.hidden = true;
  };
}

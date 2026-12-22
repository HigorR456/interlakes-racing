
import type { BuiltTrack } from './Track';

const STORAGE_PREFIX = 'racing.bestLap.';

function loadBest(key: string): number | null {
  try {
    const v = localStorage.getItem(key);
    const n = v !== null ? Number(v) : NaN;

    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function saveBest(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Storage may be unavailable (e.g. private browsing); silently ignore.
  }
}

function formatTime(t: number | null): string {
  if (t === null || t === undefined) return '0:00.00';

  const m = Math.floor(t / 60);
  const s = t - m * 60;

  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

export class LapTimer {
  public readonly container: HTMLElement;

  private readonly _track: BuiltTrack;
  // um nome por traçado: ao mudar a pista, troque-o (os tempos do traçado antigo não valem no novo)
  private readonly _storageKey = `${STORAGE_PREFIX}long`;

  private _lap = 1;
  private _bestLap: number | null;
  private _lastLap: number | null = null;
  private _currentLapTime = 0;
  private _running = false;
  /** Passou pelos boxes nesta volta: ela conta, mas não vale como melhor volta (o caminho é mais curto). */
  private _pitted = false;

  private _prevForwardProj: number | null = null;
  private readonly _visited = new Set<number>();

  private _flashTime = 0;
  private _flashColor = '#fff';

  private readonly _lapText: HTMLElement;
  private readonly _currentText: HTMLElement;
  private readonly _lastText: HTMLElement;
  private readonly _bestText: HTMLElement;

  constructor(track: BuiltTrack) {
    this._track = track;
    this._bestLap = loadBest(this._storageKey);

    // Painel em HTML por cima do jogo; o estilo fica em shell.html (#hud).
    this.container = document.createElement('div');
    this.container.id = 'hud';
    this.container.innerHTML =
      '<div class="row"><span class="label">LAP</span><span class="lap">1</span></div>' +
      `<div class="current">${formatTime(0)}</div>` +
      `<div class="row"><span class="label">LAST</span><span class="last">${formatTime(null)}</span></div>` +
      `<div class="row"><span class="label">BEST</span><span class="best">${formatTime(this._bestLap)}</span></div>`;

    const q = (c: string): HTMLElement => this.container.querySelector(c)!;

    this._lapText = q('.lap');
    this._currentText = q('.current');
    this._lastText = q('.last');
    this._bestText = q('.best');
  }

  /** Corrida nova: zera a volta e o tempo. A melhor volta fica. */
  public reset(): void {
    this._lap = 1;
    this._lastLap = null;
    this._currentLapTime = 0;
    this._running = false;
    this._pitted = false;
    this._prevForwardProj = null;
    this._visited.clear();
    this._flashTime = 0;

    this._lapText.textContent = '1';
    this._currentText.textContent = formatTime(0);
    this._currentText.style.color = '';
    this._lastText.textContent = formatTime(null);
  }

  public update(dt: number, position: { x: number; z: number }, hasInput: boolean): void {
    if (!this._running && !hasInput) return;
    this._running = true;

    this._currentLapTime += dt;
    this._currentText.textContent = formatTime(this._currentLapTime);

    const cellSize = this._track.cellSize;
    const halfWidth = this._track.checkpointRadius;

    // portões ao longo do eixo da pista: a volta só vale se o carro passou por todos. Cada portão
    // atravessa a pista e as áreas de escape, então vale também passar pela grama ao lado.
    this._track.checkpoints.forEach((c, i) => {
      const cx = position.x - c.x;
      const cz = position.z - c.z;
      const along = cx * c.fx + cz * c.fz;
      const across = cx * c.fz - cz * c.fx;

      if (Math.abs(along) < 1.5 && Math.abs(across) < halfWidth) this._visited.add(i);
    });

    // quem passa pelos boxes não passa pelos portões do trecho que eles pulam
    const { gate, skipped, reach } = this._track.pit;
    const gx = position.x - gate.x;
    const gz = position.z - gate.z;

    if (Math.abs(gx * gate.fx + gz * gate.fz) < 1.5 && Math.abs(gx * gate.fz - gz * gate.fx) < gate.halfWidth) {
      this._pitted = true;
      for (const i of skipped) this._visited.add(i);
    }

    const dx = position.x - this._track.finishCenter.x;
    const dz = position.z - this._track.finishCenter.z;

    const forwardProj = dx * this._track.finishForward.x + dz * this._track.finishForward.z;
    // positivo para o lado dos boxes, que a linha de chegada também atravessa
    const lateralProj = dx * this._track.finishRight.x + dz * this._track.finishRight.z;

    if (this._prevForwardProj !== null) {
      const onLine = lateralProj >= -cellSize * 0.5 && lateralProj <= reach;
      const noTeleport = Math.abs(forwardProj - this._prevForwardProj) < 5;
      const crossedForward = this._prevForwardProj < 0 && forwardProj >= 0;

      if (onLine && noTeleport && crossedForward) {
        if (this._visited.size === this._track.checkpoints.length) {
          this._completeLap();
        }
        this._visited.clear();
        this._pitted = false;
      }
    }

    this._prevForwardProj = forwardProj;

    if (this._flashTime > 0) {
      this._flashTime -= dt;

      const t = Math.max(0, this._flashTime / 1.2);

      this._currentText.style.color = t > 0.5 ? this._flashColor : '';
    } else if (this._currentText.style.color) {
      this._currentText.style.color = '';
    }
  }

  private _completeLap(): void {
    const isBest = !this._pitted && (this._bestLap === null || this._currentLapTime < this._bestLap);

    this._lastLap = this._currentLapTime;
    if (isBest) {
      this._bestLap = this._currentLapTime;
      saveBest(this._storageKey, this._bestLap);
    }

    this._lap += 1;
    this._currentLapTime = 0;

    this._lapText.textContent = String(this._lap);
    this._lastText.textContent = formatTime(this._lastLap);
    this._bestText.textContent = formatTime(this._bestLap);

    this._flashTime = 1.2;
    this._flashColor = isBest ? '#5af168' : '#ff6e6e';
  }
}

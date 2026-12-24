import type { Vehicle } from './Vehicle';
import { VEHICLE_CONFIG } from './Vehicle';

/** Distância entre os eixos de um carro de verdade (m). Os do jogo são miniaturas: serve de escala. */
const REAL_WHEELBASE = 2.7;
/** Unidades do mundo por segundo -> km/h, no tamanho de um carro de verdade (1 u/s ≈ 12,8 km/h). */
export const KMH = (REAL_WHEELBASE / VEHICLE_CONFIG.WHEELBASE) * 3.6;

/** Velocímetro em HTML no canto inferior direito; o estilo fica em shell.html (#speed). */
export class Speedometer {
  public readonly container = document.createElement('div');

  private _shown = -1;

  constructor() {
    this.container.id = 'speed';
    this._show(0);
  }

  /** De ré mostra a velocidade sem sinal, como num carro. */
  public update(vehicle: Vehicle): void {
    this._show(Math.round(Math.abs(vehicle.linearSpeed) * vehicle.config.SPEED_SCALE * KMH));
  }

  private _show(kmh: number): void {
    if (kmh === this._shown) return;
    this._shown = kmh;
    this.container.textContent = `${kmh} km/h`;
  }
}

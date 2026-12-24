import type { VehicleConfig } from './Vehicle';
import { KMH } from './Speedometer';
import { VEHICLE_CONFIG } from './Vehicle';

export interface CarSpec {
  /** Nome do modelo em `assets/models/vehicles/` (sem `.glb`). */
  model: string;
  /** Nome mostrado no menu. */
  name: string;
  /** Velocidade e dirigibilidade só deste carro. */
  config: VehicleConfig;
  /** Altura da carroceria no modelo, quando deve ser diferente da que vem no arquivo. */
  bodyHeight?: number;
}

/** `MAX_SPEED` que dá esta velocidade no velocímetro. */
const topSpeed = (kmh: number): number => kmh / (VEHICLE_CONFIG.SPEED_SCALE * KMH);

/** Grama e boxes freiam todos os carros até a mesma velocidade, seja qual for a máxima de cada um. */
const slowZones = (max: number): Pick<VehicleConfig, 'GRASS_SPEED' | 'PIT_SPEED'> => ({
  GRASS_SPEED: (VEHICLE_CONFIG.GRASS_SPEED * VEHICLE_CONFIG.MAX_SPEED) / max,
  PIT_SPEED: (VEHICLE_CONFIG.PIT_SPEED * VEHICLE_CONFIG.MAX_SPEED) / max,
});

/** Direção original do jogo: vira bastante mesmo em alta, com pneus que quase não escorregam. */
const AGILE: Partial<VehicleConfig> = {
  STEER_FALLOFF_SPEED: 4.5,
  MAX_LATERAL_ACCEL: 13,
  BODY_ROLL: 0.008,
};

/** Pesados (picapes, caminhonetes e caminhão): 0 a 100 em 10 s, e é preciso frear para as curvas fechadas. */
const HEAVY: VehicleConfig = { ...VEHICLE_CONFIG };

/** Carros de passeio: direção original, 0 a 100 em 7 s e até 200 km/h. */
const ROAD: VehicleConfig = {
  ...VEHICLE_CONFIG,
  ...AGILE,
  MAX_SPEED: topSpeed(200),
  ...slowZones(topSpeed(200)),
  ENGINE_ACCEL: 0.1794,
  ENGINE_FADE_SPEED: 0.8,
  TOP_END_PULL: 0.1,
};

/** Corrida: direção e freio melhores que os de passeio, 0 a 100 em 3 s, 0 a 300 em 12 s. */
const RACE: VehicleConfig = {
  ...VEHICLE_CONFIG,
  ...AGILE,
  // mais ágil que os de passeio (4,5 e 13) e com freio 25% mais forte (0,4)
  STEER_FALLOFF_SPEED: 5.2,
  MAX_LATERAL_ACCEL: 17,
  BRAKE_DECEL: 0.5,
  MAX_SPEED: topSpeed(300),
  ...slowZones(topSpeed(300)),
  ENGINE_ACCEL: 0.2794,
  ENGINE_FADE_SPEED: 11.85,
  TOP_END_PULL: 0.4,
  BODY_PITCH: 0.02,
};

/**
 * Carros do menu, na ordem em que aparecem. Cada um é de uma
 * categoria (HEAVY, ROAD ou RACE). Para mudar um carro só, ponha os valores dele depois do `...`:
 *
 *   config: { ...ROAD, STEER_FALLOFF_SPEED: 4 }
 */
export const CARS: CarSpec[] = [
  { model: 'vehicle-truck-yellow', name: 'Picape amarela', config: { ...HEAVY }, bodyHeight: 0.3 },
  { model: 'vehicle-truck-green', name: 'Picape verde', config: { ...HEAVY }, bodyHeight: 0.3 },
  { model: 'vehicle-truck-purple', name: 'Picape roxa', config: { ...HEAVY }, bodyHeight: 0.3 },
  { model: 'vehicle-truck-red', name: 'Picape vermelha', config: { ...HEAVY }, bodyHeight: 0.3 },
  { model: 'race', name: 'Corrida', config: { ...RACE } },
  { model: 'race-future', name: 'Corrida futurista', config: { ...RACE } },
  { model: 'hatchback-sports', name: 'Hatch esportivo', config: { ...ROAD } },
  { model: 'sedan-sports', name: 'Sedã esportivo', config: { ...ROAD } },
  { model: 'sedan', name: 'Sedã', config: { ...ROAD } },
  { model: 'suv', name: 'SUV', config: { ...ROAD } },
  { model: 'suv-luxury', name: 'SUV de luxo', config: { ...ROAD } },
  { model: 'van', name: 'Van', config: { ...ROAD } },
  { model: 'truck', name: 'Caminhonete', config: { ...HEAVY } },
  { model: 'truck-flat', name: 'Caminhonete aberta', config: { ...HEAVY } },
  { model: 'delivery-flat', name: 'Caminhão de entrega', config: { ...HEAVY } },
];

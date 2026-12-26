import type { VehicleConfig } from './Vehicle';
import { KMH } from './Speedometer';
import { VEHICLE_CONFIG } from './Vehicle';

export interface CarSpec {
  /** Nome do modelo em `assets/models/vehicles/` (sem `.glb`). */
  model: string;
  /** Nome mostrado no menu. */
  name: string;
  /** Categoria: no computador, cada uma começa uma linha nova do menu. */
  category: 'road' | 'heavy' | 'race';
  /** Cor da lataria, quando deve ser diferente da do modelo (não vale para as picapes). */
  paint?: string;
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

/** Pesados (picapes, caminhonete e caminhão): 0 a 100 em 10 s, e é preciso frear para as curvas fechadas. */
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
 * GT: dirige como os de corrida. As rodas são menores que as dos outros modelos (giram mais depressa) e a
 * suspensão é mais dura, para o splitter e as saias, rentes ao chão, não entrarem no asfalto nas freadas e curvas.
 */
const GT: VehicleConfig = { ...RACE, WHEEL_RADIUS: 0.112, BODY_PITCH: 0.004, BODY_ROLL: 0.003, BODY_ROLL_STEER: 0.02, MAX_BODY_ROLL: 0.055 };

/** Fórmula: como o GT, com o assoalho e a asa dianteira ainda mais baixos e a carroceria quase sem inclinar. */
const FORMULA: VehicleConfig = { ...RACE, WHEEL_RADIUS: 0.108, BODY_PITCH: 0.0035, BODY_ROLL: 0.002, BODY_ROLL_STEER: 0.012, MAX_BODY_ROLL: 0.035 };

/**
 * Carros do menu, na ordem em que aparecem. Cada um é de uma
 * categoria (HEAVY, ROAD ou RACE; o GT e o fórmula são RACE com rodas menores e suspensão dura). Para mudar um carro só, ponha os valores dele depois do `...`:
 *
 *   config: { ...ROAD, STEER_FALLOFF_SPEED: 4 }
 */
export const CARS: CarSpec[] = [
  { model: 'hatchback-sports', name: 'Hatch esportivo', category: 'road', config: { ...ROAD } },
  { model: 'hatchback-sports', name: 'Hatch branco', category: 'road', paint: '#f4f5f7', config: { ...ROAD } },
  { model: 'sedan-sports', name: 'Sedã esportivo', category: 'road', config: { ...ROAD } },
  { model: 'sedan', name: 'Sedã', category: 'road', paint: '#8b8f96', config: { ...ROAD } },
  { model: 'suv', name: 'SUV', category: 'road', paint: '#2f6bd0', config: { ...ROAD } },

  { model: 'vehicle-truck-yellow', name: 'Picape amarela', category: 'heavy', config: { ...HEAVY }, bodyHeight: 0.3 },
  { model: 'vehicle-truck-green', name: 'Picape verde', category: 'heavy', config: { ...HEAVY }, bodyHeight: 0.3 },
  { model: 'vehicle-truck-red', name: 'Picape vermelha', category: 'heavy', config: { ...HEAVY }, bodyHeight: 0.3 },
  { model: 'truck-flat', name: 'Caminhonete aberta', category: 'heavy', config: { ...HEAVY } },
  { model: 'delivery-flat', name: 'Caminhão de entrega', category: 'heavy', config: { ...HEAVY } },

  { model: 'race', name: 'Corrida', category: 'race', config: { ...RACE } },
  { model: 'race-future', name: 'Corrida futurista', category: 'race', config: { ...RACE } },
  { model: 'race', name: 'Corrida grafite', category: 'race', paint: '#2a2c30', config: { ...RACE } },
  { model: 'race-future', name: 'Futurista cinza', category: 'race', paint: '#999da3', config: { ...RACE } },
  { model: 'race', name: 'Corrida azul', category: 'race', paint: '#001344', config: { ...RACE } },
  { model: 'gt-coupe', name: 'GT de endurance', category: 'race', config: { ...GT } },
  { model: 'formula', name: 'Fórmula', category: 'race', config: { ...FORMULA } },
];

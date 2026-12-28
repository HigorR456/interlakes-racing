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
  /** Cor da lataria, quando deve ser diferente da do modelo (não vale para as `vehicle-truck-*`). */
  paint?: string;
  /** Cor dos detalhes, quando deve ser diferente da do modelo (só no `gt-coupe`, no `touring-sedan`, no `light-sport` e no `formula`). */
  accent?: string;
  /**
   * Segunda cor de detalhe. No `formula`, a faixa do bico e alguns filetes; no `touring-sedan`, a faixa larga do
   * meio e a da porta; no `light-sport`, a faixa do meio, as soleiras e as placas da asa. Sem ela o carro fica com duas cores (no fórmula, com o bico inteiro na da lataria).
   */
  detail?: string;
  /** Velocidade e dirigibilidade só deste carro. */
  config: VehicleConfig;
  /** Escala do modelo no jogo (padrão 0.5). Os que estão em metros de verdade usam `METERS`. */
  scale?: number;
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

/** Pesados (carros de rua, em que é preciso frear cedo): 0 a 100 em 10 s, e é preciso frear para as curvas fechadas. */
const HEAVY: VehicleConfig = { ...VEHICLE_CONFIG };

/** Escala dos modelos em metros, os de `tools/make_street.py`: ficam do tamanho dos outros carros. */
const METERS = 0.31;

/**
 * Carro de rua, nos pesados: suspensão macia, que balança à vista, até onde os pneus cabem nas caixas de roda.
 * `radius` é o raio da roda, em metros; `lean`, quanto ele pode inclinar (rad).
 */
const street = (radius: number, lean: number): VehicleConfig => ({
  ...HEAVY,
  WHEEL_RADIUS: radius * METERS,
  BODY_PITCH: 0.012,
  BODY_ROLL: 0.01,
  BODY_ROLL_STEER: 0.035,
  MAX_BODY_ROLL: lean,
  MAX_BODY_PITCH: lean * 0.7,
});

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
 * Cupê GT, nos carros de passeio. As rodas são menores que as dos outros modelos (giram mais depressa) e a
 * suspensão é mais dura, para o splitter e as saias, rentes ao chão, não entrarem no asfalto nas freadas e curvas.
 */
const GT: VehicleConfig = { ...ROAD, WHEEL_RADIUS: 0.112, BODY_PITCH: 0.004, BODY_ROLL: 0.003, BODY_ROLL_STEER: 0.02, MAX_BODY_ROLL: 0.055 };

/** Sedã de turismo, nos carros de passeio: anda como o GT, com rodas um pouco menores. */
const SEDAN: VehicleConfig = { ...GT, WHEEL_RADIUS: 0.1085 };

/** Esportivo leve, nos carros de passeio: anda como o GT, com rodas menores. */
const SPORT: VehicleConfig = { ...GT, WHEEL_RADIUS: 0.1039 };

/** Fórmula, nos de corrida: ainda mais rente ao chão que o GT, com a carroceria quase sem inclinar. */
const FORMULA: VehicleConfig = { ...RACE, WHEEL_RADIUS: 0.108, BODY_PITCH: 0.0035, BODY_ROLL: 0.002, BODY_ROLL_STEER: 0.012, MAX_BODY_ROLL: 0.035 };

/**
 * Carros do menu, na ordem em que aparecem. Os de passeio são o `light-sport` e variações do `gt-coupe` e do
 * `touring-sedan` (SPORT, GT e SEDAN, que são ROAD), os pesados são cinco carros de rua (`street`, que é HEAVY) e os de corrida, do `formula` (FORMULA, que é RACE). Para mudar um carro só, ponha os valores dele depois do `...`:
 *
 *   config: { ...GT, STEER_FALLOFF_SPEED: 4 }
 */
export const CARS: CarSpec[] = [
  { model: 'light-sport', name: 'Esportivo cinza', category: 'road', config: { ...SPORT } },
  { model: 'gt-coupe', name: 'GT branco', category: 'road', paint: '#f4f5f7', accent: '#e0232e', config: { ...GT } },
  { model: 'gt-coupe', name: 'GT vermelho', category: 'road', paint: '#c8141e', accent: '#f4f5f7', config: { ...GT } },
  { model: 'touring-sedan', name: 'Sedã verde', category: 'road', config: { ...SEDAN } },
  { model: 'touring-sedan', name: 'Sedã azul', category: 'road', paint: '#1d4fc0', accent: '#ffd21a', config: { ...SEDAN } },

  { model: 'city-hatch', name: 'Hatch amarelo', category: 'heavy', scale: METERS, config: street(0.318, 0.036) },
  { model: 'family-sedan', name: 'Sedã prata', category: 'heavy', scale: METERS, config: street(0.336, 0.036) },
  { model: 'double-cab', name: 'Picape vermelha', category: 'heavy', scale: METERS, config: street(0.392, 0.05) },
  { model: 'trail-jeep', name: 'Jipe verde', category: 'heavy', scale: METERS, config: street(0.425, 0.055) },
  { model: 'urban-suv', name: 'SUV azul', category: 'heavy', scale: METERS, config: street(0.368, 0.042) },

  { model: 'formula', name: 'Fórmula vermelha', category: 'race', paint: '#d0121b', accent: '#f4f5f7', config: { ...FORMULA } },
  { model: 'formula', name: 'Fórmula azul', category: 'race', paint: '#0a1a5c', accent: '#e3141f', detail: '#ffc800', config: { ...FORMULA } },
  { model: 'formula', name: 'Fórmula preta', category: 'race', paint: '#121316', accent: '#00c2e0', detail: '#8d939c', config: { ...FORMULA } },
  { model: 'formula', name: 'Fórmula laranja', category: 'race', paint: '#ff6a0a', accent: '#101114', config: { ...FORMULA } },
  { model: 'formula', name: 'Fórmula branca', category: 'race', paint: '#f4f5f7', accent: '#dc1420', detail: '#101114', config: { ...FORMULA } },
];

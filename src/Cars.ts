import type { VehicleConfig } from './Vehicle';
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

/**
 * Carros do menu, na ordem em que aparecem. Cada um tem a própria cópia de `VEHICLE_CONFIG`; por
 * enquanto todas são iguais. Para mudar um carro, ponha os valores dele depois do `...`:
 *
 *   config: { ...VEHICLE_CONFIG, MAX_SPEED: 1.7, STEER_FALLOFF_SPEED: 3 }
 */
export const CARS: CarSpec[] = [
  { model: 'vehicle-truck-yellow', name: 'Picape amarela', config: { ...VEHICLE_CONFIG }, bodyHeight: 0.3 },
  { model: 'vehicle-truck-green', name: 'Picape verde', config: { ...VEHICLE_CONFIG }, bodyHeight: 0.3 },
  { model: 'vehicle-truck-purple', name: 'Picape roxa', config: { ...VEHICLE_CONFIG }, bodyHeight: 0.3 },
  { model: 'vehicle-truck-red', name: 'Picape vermelha', config: { ...VEHICLE_CONFIG }, bodyHeight: 0.3 },
  { model: 'race', name: 'Corrida', config: { ...VEHICLE_CONFIG } },
  { model: 'race-future', name: 'Corrida futurista', config: { ...VEHICLE_CONFIG } },
  { model: 'hatchback-sports', name: 'Hatch esportivo', config: { ...VEHICLE_CONFIG } },
  { model: 'sedan-sports', name: 'Sedã esportivo', config: { ...VEHICLE_CONFIG } },
  { model: 'sedan', name: 'Sedã', config: { ...VEHICLE_CONFIG } },
  { model: 'suv', name: 'SUV', config: { ...VEHICLE_CONFIG } },
  { model: 'suv-luxury', name: 'SUV de luxo', config: { ...VEHICLE_CONFIG } },
  { model: 'van', name: 'Van', config: { ...VEHICLE_CONFIG } },
  { model: 'truck', name: 'Caminhonete', config: { ...VEHICLE_CONFIG } },
  { model: 'truck-flat', name: 'Caminhonete aberta', config: { ...VEHICLE_CONFIG } },
  { model: 'delivery-flat', name: 'Caminhão de entrega', config: { ...VEHICLE_CONFIG } },
];

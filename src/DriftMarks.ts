import type { Object3D } from 'three';
import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial, SRGBColorSpace, Vector3 } from 'three';

import { clamp } from './MathUtils';
import { terrainHeightWorld } from './Terrain';
import type { Vehicle } from './Vehicle';

const MAX_SEGMENTS = 4096;
const VERTS_PER_SEGMENT = 6;
const TOTAL_VERTS = MAX_SEGMENTS * VERTS_PER_SEGMENT;
const FLOATS_PER_POSITION = 3;
const FLOATS_PER_COLOR = 4;
const POSITION_FLOATS_PER_SEGMENT = VERTS_PER_SEGMENT * FLOATS_PER_POSITION;
const COLOR_FLOATS_PER_SEGMENT = VERTS_PER_SEGMENT * FLOATS_PER_COLOR;

const WIDTH = 0.08;
const Y_OFFSET = 0.05;
const MIN_SEGMENT_LENGTH = 0.02;
const INTENSITY_MIN = 0.5;
const INTENSITY_MAX = 2.0;
const INV_INTENSITY_RANGE = 1 / (INTENSITY_MAX - INTENSITY_MIN);

const _wheelPos = new Vector3();

/**
 * One streaming drift ribbon. Owns a `BufferGeometry` with a fixed-size
 * positions buffer and an RGBA vertex colour, plus partial GPU uploads
 * (`addUpdateRange`) per emitted segment. Unwritten segment slots stay at zero
 * (degenerate triangles) so the rasterizer skips them — no `drawCount`
 * management required.
 */
class DriftTrail {
  public readonly mesh: Mesh;

  private readonly _positions: Float32Array;
  private readonly _colors: Float32Array;
  private readonly _positionsBuffer: BufferAttribute;
  private readonly _colorsBuffer: BufferAttribute;

  private readonly _prev = new Vector3();
  private _segmentIndex = 0;
  private _active = false;

  constructor(parent: Object3D, material: MeshBasicMaterial) {
    this._positions = new Float32Array(MAX_SEGMENTS * POSITION_FLOATS_PER_SEGMENT);
    this._colors = new Float32Array(MAX_SEGMENTS * COLOR_FLOATS_PER_SEGMENT);

    // RGB stays at 1 for the lifetime of the trail — only alpha is per-segment.
    // Alpha starts at 0 so unwritten slots are invisible (positions are also
    // zero, so triangles are degenerate either way; this is a belt-and-braces).
    for (let i = 0; i < TOTAL_VERTS; i++) {
      const o = i * FLOATS_PER_COLOR;

      this._colors[o] = 1;
      this._colors[o + 1] = 1;
      this._colors[o + 2] = 1;
    }

    this._positionsBuffer = new BufferAttribute(this._positions, FLOATS_PER_POSITION).setUsage(DynamicDrawUsage);
    this._colorsBuffer = new BufferAttribute(this._colors, FLOATS_PER_COLOR).setUsage(DynamicDrawUsage);

    const geometry = new BufferGeometry();

    geometry.setAttribute('position', this._positionsBuffer);
    geometry.setAttribute('color', this._colorsBuffer);

    this.mesh = new Mesh(geometry, material);
    // A malha cobre a pista toda e cresce sem recalcular o volume: nunca é descartada pela câmera.
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    parent.add(this.mesh);
  }

  public track(curr: Vector3, intensity: number, emit: boolean): void {
    if (emit && this._active) {
      const alpha = clamp((intensity - INTENSITY_MIN) * INV_INTENSITY_RANGE, 0, 1);

      this._writeSegment(this._prev, curr, alpha);
    }

    this._prev.copy(curr);
    this._active = emit;
  }

  private _writeSegment(prev: Vector3, curr: Vector3, alpha: number): void {
    const dx = curr.x - prev.x;
    const dz = curr.z - prev.z;
    const len = Math.hypot(dx, dz);

    if (len < MIN_SEGMENT_LENGTH) return;

    const invLen = 1 / len;
    const dirX = dx * invLen;
    const dirZ = dz * invLen;

    // Perpendicular in the XZ plane, scaled to half-width.
    const sideX = dirZ * WIDTH;
    const sideZ = -dirX * WIDTH;

    const pLx = prev.x + sideX;
    const pLz = prev.z + sideZ;
    const pRx = prev.x - sideX;
    const pRz = prev.z - sideZ;
    const cLx = curr.x + sideX;
    const cLz = curr.z + sideZ;
    const cRx = curr.x - sideX;
    const cRz = curr.z - sideZ;

    const py = prev.y;
    const cy = curr.y;

    const segmentIndex = this._segmentIndex;
    const positions = this._positions;
    const positionOffset = segmentIndex * POSITION_FLOATS_PER_SEGMENT;

    // Two triangles, CCW from above: (pL, pR, cL) (pR, cR, cL).
    positions[positionOffset + 0] = pLx;
    positions[positionOffset + 1] = py;
    positions[positionOffset + 2] = pLz;

    positions[positionOffset + 3] = pRx;
    positions[positionOffset + 4] = py;
    positions[positionOffset + 5] = pRz;

    positions[positionOffset + 6] = cLx;
    positions[positionOffset + 7] = cy;
    positions[positionOffset + 8] = cLz;

    positions[positionOffset + 9] = pRx;
    positions[positionOffset + 10] = py;
    positions[positionOffset + 11] = pRz;

    positions[positionOffset + 12] = cRx;
    positions[positionOffset + 13] = cy;
    positions[positionOffset + 14] = cRz;

    positions[positionOffset + 15] = cLx;
    positions[positionOffset + 16] = cy;
    positions[positionOffset + 17] = cLz;

    const colors = this._colors;
    const colorOffset = segmentIndex * COLOR_FLOATS_PER_SEGMENT;

    for (let i = 0; i < VERTS_PER_SEGMENT; i++) {
      colors[colorOffset + i * FLOATS_PER_COLOR + 3] = alpha;
    }

    this._positionsBuffer.addUpdateRange(positionOffset, POSITION_FLOATS_PER_SEGMENT);
    this._positionsBuffer.needsUpdate = true;
    this._colorsBuffer.addUpdateRange(colorOffset, COLOR_FLOATS_PER_SEGMENT);
    this._colorsBuffer.needsUpdate = true;

    this._segmentIndex = (segmentIndex + 1) % MAX_SEGMENTS;
  }
}

export class DriftMarks {
  private readonly _trails: DriftTrail[];
  private readonly _material: MeshBasicMaterial;

  constructor(parent: Object3D) {
    this._material = new MeshBasicMaterial({
      // quase preto, sem luz nem tone mapping, como no PixiJS 3D
      color: new Color().setRGB(0.07, 0.07, 0.07, SRGBColorSpace),
      toneMapped: false,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      // empurra a marca para a frente do asfalto, sem brigar com ele
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
    });

    this._trails = [new DriftTrail(parent, this._material), new DriftTrail(parent, this._material)];
  }

  public update(_dt: number, vehicle: Vehicle): void {
    const emit = vehicle.driftIntensity > 0.5 && Math.abs(vehicle.linearSpeed) > 0.15;
    const intensity = vehicle.driftIntensity;
    const c = vehicle.container.position;
    // na baixada, cada roda fica na altura do chão embaixo dela (o carro pode estar de lado)
    const groundY = c.y + Y_OFFSET - terrainHeightWorld(c.x, c.z);

    if (vehicle.wheelBL) {
      readWheelGroundPosition(vehicle.wheelBL, groundY, _wheelPos);
      this._trails[0].track(_wheelPos, intensity, emit);
    }

    if (vehicle.wheelBR) {
      readWheelGroundPosition(vehicle.wheelBR, groundY, _wheelPos);
      this._trails[1].track(_wheelPos, intensity, emit);
    }
  }
}

function readWheelGroundPosition(wheel: Object3D, groundY: number, out: Vector3): void {
  out.setFromMatrixPosition(wheel.matrixWorld);
  out.y = groundY + terrainHeightWorld(out.x, out.z);
}

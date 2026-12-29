import type { Color, CubeTexture } from 'three';
import { LightProbe, SphericalHarmonics3, Vector3 } from 'three';

// Luz ambiente tirada da imagem do céu: cada lado do cenário recebe a cor e a força da parte do céu que ele vê.

const FACE = 32; // lado em que cada face é lida: a luz difusa é tão suave que mais que isso não muda nada

/**
 * As imagens não têm o brilho real das nuvens claras (tudo vai de 0 a 1), e a luz sairia quase igual de todos os
 * lados. Acima de 1, separa mais o claro do escuro.
 */
const CONTRAST = 1.8;

const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Direção de um ponto de cada face, na ordem px, nx, py, ny, pz, nz, como o Three.js mostra o céu. */
const TO_DIRECTION: ((col: number, row: number, out: Vector3) => Vector3)[] = [
  (c, r, o) => o.set(-1, r, -c),
  (c, r, o) => o.set(1, r, c),
  (c, r, o) => o.set(-c, 1, -r),
  (c, r, o) => o.set(-c, -1, r),
  (c, r, o) => o.set(-c, r, 1),
  (c, r, o) => o.set(c, r, -1),
];

const UP = new Vector3(0, 1, 0);

/**
 * Refaz `probe` com a luz do céu, girado de `rotation` em torno de Y. A imagem dá só a diferença entre os lados:
 * o chão plano recebe exatamente a cor `up`, e o que olha para baixo, perto de `down` (a luz que volta do chão).
 */
export function lightFromSky(probe: LightProbe, sky: CubeTexture, rotation: number, up: Color, down: Color): void {
  const image = new SphericalHarmonics3();
  const ground = new SphericalHarmonics3();
  const basis = new Array<number>(9).fill(0);
  const dir = new Vector3();
  const color = new Vector3();
  const canvas = document.createElement('canvas');

  canvas.width = canvas.height = FACE;

  const context = canvas.getContext('2d', { willReadFrequently: true })!;

  context.imageSmoothingQuality = 'high';
  TO_DIRECTION.forEach((toDirection, face) => {
    context.drawImage((sky.image as CanvasImageSource[])[face], 0, 0, FACE, FACE);
    const { data } = context.getImageData(0, 0, FACE, FACE);

    for (let i = 0; i < FACE * FACE; i++) {
      toDirection((((i % FACE) + 0.5) / FACE) * 2 - 1, 1 - ((Math.floor(i / FACE) + 0.5) / FACE) * 2, dir);

      const weight = 4 / (FACE * FACE * dir.length() ** 3);

      dir.normalize().applyAxisAngle(UP, rotation);
      SphericalHarmonics3.getBasisAt(dir, basis);
      // abaixo do horizonte a imagem é só uma cor lisa: ali vale o chão do jogo
      const target = dir.y < 0 ? ground : image;

      if (dir.y < 0) color.setScalar(1);
      else {
        color.set(linear(data[i * 4] / 255), linear(data[i * 4 + 1] / 255), linear(data[i * 4 + 2] / 255));
        color.multiplyScalar(Math.max(0.2126 * color.x + 0.7152 * color.y + 0.0722 * color.z, 1e-4) ** (CONTRAST - 1));
      }
      for (let k = 0; k < 9; k++) target.coefficients[k].addScaledVector(color, basis[k] * weight);
    }
  });

  const skyUp = image.getIrradianceAt(UP, new Vector3());
  const groundUp = ground.getIrradianceAt(UP, new Vector3());
  const fromGround = new Vector3(down.r, down.g, down.b).divideScalar(Math.PI);
  // quanto falta, em cada cor, para o chão plano receber `up`
  const gain = new Vector3(up.r, up.g, up.b).sub(groundUp.multiply(fromGround)).divide(skyUp);

  probe.sh.coefficients.forEach((c, k) => c.copy(image.coefficients[k]).multiply(gain).add(ground.coefficients[k].multiply(fromGround)));
}

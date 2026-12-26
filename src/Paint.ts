import type { Mesh, MeshStandardMaterial, Object3D } from 'three';
import { CanvasTexture, Color } from 'three';

/** Material da lataria nos modelos de cores lisas, sem paleta (`gt-coupe` e `formula`). */
const PAINT_MATERIAL = 'paint';

/** Colunas da paleta (oitavos da largura) com cores de lataria: verde, vermelho e laranja. O branco também é dos aros. */
const BODY_COLUMNS = [3, 6, 7];

/** Cópia da paleta com a lataria na cor pedida, em degradê para o tom mais escuro como as outras faixas. */
function paintPalette(palette: CanvasTexture, color: string): CanvasTexture {
  const image = palette.image as unknown as ImageBitmap;
  const canvas = document.createElement('canvas');

  canvas.width = image.width;
  canvas.height = image.height;

  const g = canvas.getContext('2d')!;
  const cell = image.width / 8;
  const top = image.height / 4;
  const shade = g.createLinearGradient(0, top, 0, top * 2);

  shade.addColorStop(0, color);
  shade.addColorStop(1, `#${new Color(color).lerp(new Color(0), 0.35).getHexString()}`);
  g.drawImage(image, 0, 0);
  g.fillStyle = shade;
  for (const column of BODY_COLUMNS) g.fillRect(column * cell, top, cell, top);

  const texture = new CanvasTexture(canvas);

  texture.flipY = palette.flipY;
  texture.colorSpace = palette.colorSpace;
  texture.wrapS = palette.wrapS;
  texture.wrapT = palette.wrapT;
  texture.minFilter = palette.minFilter;
  texture.magFilter = palette.magFilter;

  return texture;
}

/** Cópia do carro com a lataria em outra cor (para os que usam `colormap-cars.png` e os de cores lisas, não as picapes). */
export function paintCar(source: Object3D, color: string): Object3D {
  const car = source.clone();
  const painted = new Map<MeshStandardMaterial, MeshStandardMaterial>();

  car.traverse((o) => {
    const mesh = o as Mesh;

    if (!mesh.isMesh) return;

    const original = mesh.material as MeshStandardMaterial;
    let material = painted.get(original);

    if (!material) {
      material = original.clone();
      if (original.map) material.map = paintPalette(original.map as CanvasTexture, color);
      else if (original.name === PAINT_MATERIAL) material.color.set(color);
      painted.set(original, material);
    }
    mesh.material = material;
  });

  return car;
}

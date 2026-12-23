import type { Group, Texture } from 'three';
import { CubeTexture, SRGBColorSpace, Texture as ThreeTexture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Arquivos embutidos na página: um fetch para /mirror/racing/* devolve os bytes locais.
import A from 'virtual:assets';
const BASE = 'https://racing.local/mirror/racing/';
// Blobs criados pelo jogo são lidos da memória, sem depender da rede da página.
const blobs = new Map<string, Blob>();
const create = URL.createObjectURL.bind(URL);
URL.createObjectURL = (o: any) => { const u = create(o); if (o instanceof Blob) blobs.set(u, o); return u; };
const revoke = URL.revokeObjectURL.bind(URL);
URL.revokeObjectURL = (u: string) => { blobs.delete(u); revoke(u); };
const native = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : (input.url ?? String(input));
  const blob = blobs.get(url);
  if (blob) return new Response(blob, { headers: { 'content-type': blob.type } });
  const at = url.indexOf('/mirror/racing/');
  if (at < 0) return native(input, init);
  const f = (A as any)[decodeURIComponent(url.slice(at + 15))];
  if (!f) return new Response('', { status: 404 });
  const s = atob(f.d); const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return new Response(b, { headers: { 'content-type': f.t } });
}) as any;
/** Nomes dos modelos embutidos (arquivo sem `.glb`). */
export const modelNames = Object.keys(A).filter((k) => k.endsWith('.glb')).map((k) => k.slice(0, -4));

const url = (file: string): string => BASE + file;
const gltf = new GLTFLoader();

/** Carrega `assets/<nome>.glb` e devolve a cena dele (use `.clone()` para cada cópia). */
export async function loadModel(name: string): Promise<Group> {
  return (await gltf.loadAsync(url(name + '.glb'))).scene;
}

/** Carrega `assets/<nome>.png` (ou outra extensão) como textura sRGB. */
export async function loadTexture(name: string, ext = 'png'): Promise<Texture> {
  const blob = await (await fetch(url(`${name}.${ext}`))).blob();
  const texture = new ThreeTexture(await createImageBitmap(blob, { imageOrientation: 'flipY' }));

  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;

  return texture;
}

const CUBE_FACES = ['px', 'nx', 'py', 'ny', 'pz', 'nz'] as const; // na ordem que o Three.js espera
export type CubeFace = (typeof CUBE_FACES)[number];

/** Endereço `data:` de uma face do céu, para usar em HTML/CSS. */
export function skyboxFaceUrl(folder: string, face: CubeFace): string {
  const file = A[`${folder}/${face}`];

  return `data:${file.t};base64,${file.d}`;
}

/** Carrega as seis faces de `assets/skyboxes/<pasta>/` como um cubo de texturas sRGB. */
export async function loadSkybox(folder: string): Promise<CubeTexture> {
  const faces = await Promise.all(
    CUBE_FACES.map(async (face) => {
      const response = await fetch(url(`${folder}/${face}`));

      if (!response.ok) throw new Error(`skybox não encontrado: ${folder}/${face}`);
      return createImageBitmap(await response.blob());
    }),
  );
  const texture = new CubeTexture(faces);

  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;

  return texture;
}

export const sound = (s: string): string => url(s.replace('racing.', '') + '.ogg');

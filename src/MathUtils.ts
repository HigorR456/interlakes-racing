export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(x: number, y: number, t: number): number {
  return (1 - t) * x + t * y;
}

/** Troca um trecho de shader do Three.js e avisa se ele não existir mais (mudou na versão nova). */
export function patchShader(source: string, find: string | RegExp, replace: (match: string, ...groups: string[]) => string): string {
  const out = source.replace(find, replace as (match: string, ...rest: unknown[]) => string);

  if (out === source) throw new Error(`trecho de shader não encontrado: ${find}`);

  return out;
}

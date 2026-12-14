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
const n = (s: string) => BASE + s.replace('racing.', '');
export const models = { racing: Object.fromEntries(Object.keys(A).filter((k) => k.endsWith('.glb')).map((k) => [k.slice(0, -4), 1])) } as Record<string, any>;
export const model = (s: string) => n(s) + '.glb';
export const texture = (s: string) => n(s) + '.png';
export const sound = (s: string) => n(s) + '.ogg';

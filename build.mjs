import {build} from 'esbuild';import fs from 'fs';
import {MeshoptSimplifier} from 'three/addons/libs/meshopt_simplifier.module.js';
import {bakeAO} from './tools/bake-ao.mjs';
const D='./assets/';const T={glb:'model/gltf-binary',png:'image/png',jpg:'image/jpeg',webp:'image/webp',ogg:'audio/ogg'};
const png0=fs.readFileSync(D+'textures/colormap.png');
const pngT=fs.readFileSync(D+'textures/colormap-track.png'); // cores da pista e da zebra, só nas peças track-*
const pngC=fs.readFileSync(D+'textures/colormap-cars.png'); // cores dos carros do Car Kit (as picapes vehicle-truck-* usam colormap.png)
const pngA=fs.readFileSync(D+'textures/colormap-ambulance.png'); // as mesmas, com lataria branca e luzes azuis
const palette=(p,f)=>f.startsWith('track-')?pngT:f==='ambulance.glb'?pngA:/\/vehicles\/|\/tractor/.test(p)&&!f.startsWith('vehicle-truck-')?pngC:png0;
function embed(b,png){ // coloca a textura dentro do próprio .glb (modelos que já a trazem embutida ficam como estão)
 const jl=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+jl));const bl=b.readUInt32LE(20+jl);
 if(j.images&&j.images[0]&&j.images[0].bufferView!==undefined)return b;
 if(!j.images)return b; // modelos só com cor sólida (models/nature) não usam textura
 let bin=b.subarray(28+jl,28+jl+bl);const pad=n=>(4-n%4)%4;
 bin=Buffer.concat([bin,Buffer.alloc(pad(bin.length))]);
 j.bufferViews.push({buffer:0,byteOffset:bin.length,byteLength:png.length});
 j.images=[{name:'colormap',mimeType:'image/png',bufferView:j.bufferViews.length-1}];
 bin=Buffer.concat([bin,png,Buffer.alloc(pad(png.length))]);j.buffers[0].byteLength=bin.length;
 let js=Buffer.from(JSON.stringify(j));js=Buffer.concat([js,Buffer.alloc(pad(js.length),32)]);
 const u=(...a)=>{const x=Buffer.alloc(a.length*4);a.forEach((v,i)=>x.writeUInt32LE(v,i*4));return x};
 return Buffer.concat([u(0x46546C67,2,28+js.length+bin.length,js.length,0x4E4F534A),js,u(bin.length,0x004E4942),bin]);}
// CommonTree_*: os galhos têm ~2300 triângulos por árvore, demais para as centenas de árvores do mapa. O tronco vai
// embutido com WOOD_KEEP deles (as folhas ficam iguais); os arquivos em assets/ não mudam.
const WOOD_KEEP=0.1;await MeshoptSimplifier.ready;
function thinWood(b){
 const jl=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+jl)),bin=b.subarray(28+jl);const parts=[],views=[],accs=[];let size=0;
 const read=i=>{const a=j.accessors[i],v=j.bufferViews[a.bufferView];if(v.byteStride)throw new Error('CommonTree: atributos intercalados');
  const C={5126:Float32Array,5123:Uint16Array,5125:Uint32Array}[a.componentType],o=(v.byteOffset||0)+(a.byteOffset||0),n=a.count*(a.type==='VEC3'?3:1);
  return new C(Uint8Array.from(bin.subarray(o,o+n*C.BYTES_PER_ELEMENT)).buffer);};
 const put=(arr,type)=>{const d=Buffer.from(arr.buffer,arr.byteOffset,arr.byteLength);views.push({buffer:0,byteOffset:size,byteLength:d.length});parts.push(d);size+=d.length;
  const a={bufferView:views.length-1,componentType:arr instanceof Float32Array?5126:5125,count:arr.length/(type==='VEC3'?3:1),type};
  if(type==='VEC3'){a.min=[0,1,2].map(k=>arr.reduce((m,x,i)=>i%3===k?Math.min(m,x):m,Infinity));a.max=[0,1,2].map(k=>arr.reduce((m,x,i)=>i%3===k?Math.max(m,x):m,-Infinity));}
  accs.push(a);return accs.length-1;};
 for(const m of j.meshes)for(const p of m.primitives){
  let P=read(p.attributes.POSITION),N=read(p.attributes.NORMAL),I=Uint32Array.from(read(p.indices));
  if(j.materials[p.material].name==='Wood'){
   // junta os vértices da mesma posição (senão as quinas prendem a simplificação) e refaz as normais, suaves
   const ids=new Map(),Q=[];const id=Array.from({length:P.length/3},(_,i)=>{const q=[...P.subarray(3*i,3*i+3)],k=q.map(x=>x.toFixed(4)).join();if(!ids.has(k)){ids.set(k,ids.size);Q.push(...q);}return ids.get(k);});
   const q=new Float32Array(Q),[k]=MeshoptSimplifier.simplify(I.map(i=>id[i]),q,3,Math.floor(I.length*WOOD_KEEP/3)*3,1);
   const used=new Map();I=k.map(i=>{if(!used.has(i))used.set(i,used.size);return used.get(i);});P=new Float32Array([...used.keys()].flatMap(i=>[...q.subarray(3*i,3*i+3)]));N=new Float32Array(P.length);
   for(let t=0;t<I.length;t+=3){const [a,c,d]=[I[t]*3,I[t+1]*3,I[t+2]*3],u=[0,1,2].map(e=>P[c+e]-P[a+e]),v=[0,1,2].map(e=>P[d+e]-P[a+e]);
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];for(const i of [a,c,d])for(let e=0;e<3;e++)N[i+e]+=n[e];}
   for(let i=0;i<N.length;i+=3){const l=Math.hypot(N[i],N[i+1],N[i+2])||1;for(let e=0;e<3;e++)N[i+e]/=l;}}
  p.attributes={POSITION:put(P,'VEC3'),NORMAL:put(N,'VEC3')};p.indices=put(I,'SCALAR');}
 Object.assign(j,{accessors:accs,bufferViews:views,buffers:[{byteLength:size}]});
 let js=Buffer.from(JSON.stringify(j));js=Buffer.concat([js,Buffer.alloc((4-js.length%4)%4,32)]);const u=(...a)=>Buffer.from(Uint32Array.from(a).buffer);
 return Buffer.concat([u(0x46546C67,2,28+js.length+size,js.length,0x4E4F534A),js,u(size,0x004E4942),...parts]);}
// Varre assets/ por inteiro: a chave de cada arquivo é só o nome (ex.: 'track-straight.glb'), as pastas só organizam.
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(d+e.name+'/'):[d+e.name]);
const A={};
// Céus: cada pasta de assets/skyboxes/ tem as seis faces do cubo; a chave é 'pasta/face' (ex.: 'sky_37/px').
const SKY=D+'skyboxes/';
for(const s of fs.readdirSync(SKY,{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name))for(const face of ['px','nx','py','ny','pz','nz']){
 const e=['webp','jpg','png'].find(e=>fs.existsSync(`${SKY}${s}/${face}.${e}`));if(!e)throw new Error(`falta a face ${face} (png, jpg ou webp) em ${SKY}${s}/`);
 A[s+'/'+face]={t:T[e],d:fs.readFileSync(`${SKY}${s}/${face}.${e}`).toString('base64')};}
// Carros que não estão na lista de src/Cars.ts ficam guardados em assets/, sem ir para a página.
const CARS=fs.readFileSync('src/Cars.ts','utf8');const unused=(p,f)=>p.startsWith(D+'models/vehicles/')&&!CARS.includes(`model: '${f.slice(0,-4)}'`);
for(const p of walk(D)){if(p.startsWith(SKY))continue;const f=p.split('/').pop(),e=f.split('.').pop();if(!T[e]||unused(p,f))continue;if(A[f])throw new Error('nome repetido em assets/: '+f);
 if(p.startsWith(D+'textures/')&&f!=='smoke.png'&&f!=='wall-logo.webp')continue;let b=fs.readFileSync(p);if(e==='glb'){b=f.startsWith('CommonTree_')?thinWood(b):embed(b,palette(p,f));if(p.startsWith(D+'models/vehicles/'))b=bakeAO(b);}A[f]={t:T[e],d:b.toString('base64')};}
for(const test of [true,false]){
const r=await build({entryPoints:['src/racing.example.ts'],bundle:true,minify:!process.env.NM,format:'esm',target:'es2022',write:false,charset:'utf8',define:test?{__TEST__:'true'}:{},
 plugins:[{name:'a',setup(b){b.onResolve({filter:/^virtual:assets$/},()=>({path:'a',namespace:'v'}));b.onLoad({filter:/.*/,namespace:'v'},()=>({contents:JSON.stringify(A),loader:'json'}))}}]});
const js=r.outputFiles[0].text.replace(/<\/script/gi,'<\\/script').replace(/<!--/g,'<\\!--');
fs.writeFileSync(test?'test.html':'index.html',fs.readFileSync('shell.html','utf8').replace('/*JS*/',()=>js));}
console.log(fs.statSync('index.html').size);

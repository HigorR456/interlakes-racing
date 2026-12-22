import {build} from 'esbuild';import fs from 'fs';
const D='./assets/';const T={glb:'model/gltf-binary',png:'image/png',jpg:'image/jpeg',webp:'image/webp',ogg:'audio/ogg'};
const png0=fs.readFileSync(D+'textures/colormap.png');
const pngT=fs.readFileSync(D+'textures/colormap-track.png'); // cores da pista e da zebra, só nas peças track-*
const pngC=fs.readFileSync(D+'textures/colormap-cars.png'); // cores dos carros do Car Kit (as picapes vehicle-truck-* usam colormap.png)
const palette=(p,f)=>f.startsWith('track-')?pngT:p.includes('/vehicles/')&&!f.startsWith('vehicle-truck-')?pngC:png0;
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
// Varre assets/ por inteiro: a chave de cada arquivo é só o nome (ex.: 'track-straight.glb'), as pastas só organizam.
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(d+e.name+'/'):[d+e.name]);
const A={};
// Céus: cada pasta de assets/skyboxes/ tem as seis faces do cubo; a chave é 'pasta/face' (ex.: 'sky_37/px').
const SKY=D+'skyboxes/';
for(const s of fs.readdirSync(SKY,{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name))for(const face of ['px','nx','py','ny','pz','nz']){
 const e=['webp','jpg','png'].find(e=>fs.existsSync(`${SKY}${s}/${face}.${e}`));if(!e)throw new Error(`falta a face ${face} (png, jpg ou webp) em ${SKY}${s}/`);
 A[s+'/'+face]={t:T[e],d:fs.readFileSync(`${SKY}${s}/${face}.${e}`).toString('base64')};}
for(const p of walk(D)){if(p.startsWith(SKY))continue;const f=p.split('/').pop(),e=f.split('.').pop();if(!T[e])continue;if(A[f])throw new Error('nome repetido em assets/: '+f);
 if(p.startsWith(D+'textures/')&&f!=='smoke.png')continue;let b=fs.readFileSync(p);if(e==='glb')b=embed(b,palette(p,f));A[f]={t:T[e],d:b.toString('base64')};}
for(const test of [true,false]){
const r=await build({entryPoints:['src/racing.example.ts'],bundle:true,minify:!process.env.NM,format:'esm',target:'es2022',write:false,charset:'utf8',define:test?{__TEST__:'true'}:{},
 plugins:[{name:'a',setup(b){b.onResolve({filter:/^virtual:assets$/},()=>({path:'a',namespace:'v'}));b.onLoad({filter:/.*/,namespace:'v'},()=>({contents:JSON.stringify(A),loader:'json'}))}}]});
const js=r.outputFiles[0].text.replace(/<\/script/gi,'<\\/script').replace(/<!--/g,'<\\!--');
fs.writeFileSync(test?'test.html':'index.html',fs.readFileSync('shell.html','utf8').replace('/*JS*/',()=>js));}
console.log(fs.statSync('index.html').size);

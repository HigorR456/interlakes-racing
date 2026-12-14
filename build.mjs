import {build} from 'esbuild';import fs from 'fs';
const D='./assets/';const T={glb:'model/gltf-binary',png:'image/png',ogg:'audio/ogg'};
const png0=fs.readFileSync(D+'Textures/colormap.png');
const pngT=fs.readFileSync(D+'Textures/colormap-track.png'); // zebra verde/amarela e linha lateral azul, só nas peças track-*
function embed(b,png){ // coloca a textura dentro do próprio .glb (modelos que já a trazem embutida ficam como estão)
 const jl=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+jl));const bl=b.readUInt32LE(20+jl);
 if(j.images&&j.images[0]&&j.images[0].bufferView!==undefined)return b;
 let bin=b.subarray(28+jl,28+jl+bl);const pad=n=>(4-n%4)%4;
 bin=Buffer.concat([bin,Buffer.alloc(pad(bin.length))]);
 j.bufferViews.push({buffer:0,byteOffset:bin.length,byteLength:png.length});
 j.images=[{name:'colormap',mimeType:'image/png',bufferView:j.bufferViews.length-1}];
 bin=Buffer.concat([bin,png,Buffer.alloc(pad(png.length))]);j.buffers[0].byteLength=bin.length;
 let js=Buffer.from(JSON.stringify(j));js=Buffer.concat([js,Buffer.alloc(pad(js.length),32)]);
 const u=(...a)=>{const x=Buffer.alloc(a.length*4);a.forEach((v,i)=>x.writeUInt32LE(v,i*4));return x};
 return Buffer.concat([u(0x46546C67,2,28+js.length+bin.length,js.length,0x4E4F534A),js,u(bin.length,0x004E4942),bin]);}
const A={};for(const f of fs.readdirSync(D)){const e=f.split('.').pop();if(!T[e])continue;let b=fs.readFileSync(D+f);if(e==='glb')b=embed(b,f.startsWith('track-')?pngT:png0);A[f]={t:T[e],d:b.toString('base64')};}
for(const test of [true,false]){
const r=await build({entryPoints:['src/racing.example.ts'],bundle:true,minify:!process.env.NM,format:'esm',target:'es2022',write:false,charset:'utf8',define:test?{__TEST__:'true'}:{},
 plugins:[{name:'csp',setup(b){b.onLoad({filter:/generateUniformsSyncPolyfill\.mjs$/},a=>({contents:fs.readFileSync(a.path,'utf8').replace('templateType[uniform.type];','templateType[uniform.type] || generic(uniform.type);').replace('functionMap[i] = uniformParserFunctions[j];','functionMap[i] = uniformParserFunctions[j] || generic(uniform.type);')+`
// Tipos que o modo sem eval do PixiJS não cobre (por exemplo, listas de matrizes das sombras).
function generic(type){const m=/(?:vec(\\d)|mat(\\d)x\\d)?<?([fiu])32>?/.exec(type);const n=m[1]||m[2]||'1',k=m[3]==='f'?'f':m[3]==='i'?'i':'ui';const size=m[2]?m[2]*m[2]:+n;
return (name,_c,_cv,v,ud,_uv,gl)=>{if(v==null)return;const loc=ud[name].location;if(v.elements)v=v.elements;else if(v.x!==undefined)v=[v.x,v.y,v.z,v.w].slice(0,size);else if(v.r!==undefined)v=[v.r,v.g,v.b,v.a].slice(0,size);else if(typeof v==='number')v=[v];if(m[2])gl['uniformMatrix'+n+'fv'](loc,false,v);else gl['uniform'+n+k+'v'](loc,v);};}`,loader:'js'}))}},{name:'a',setup(b){b.onResolve({filter:/^virtual:assets$/},()=>({path:'a',namespace:'v'}));b.onLoad({filter:/.*/,namespace:'v'},()=>({contents:JSON.stringify(A),loader:'json'}))}}]});
const js=r.outputFiles[0].text.replace(/<\/script/gi,'<\\/script').replace(/<!--/g,'<\\!--');
fs.writeFileSync(test?'test.html':'index.html',fs.readFileSync('shell.html','utf8').replace('/*JS*/',()=>js));}
console.log(fs.statSync('index.html').size);

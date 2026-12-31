/* Makes the light car, bus, truck and pickup models of GPS OS (gps-os/models) from free models (CC BY 4.0, credits in gps-os/README.md).
   Run in a scratch folder: npm i @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions meshoptimizer draco3dgltf sharp
   Put the originals in in/ under the first 8 letters of their Sketchfab id (all are in Objaverse, huggingface.co/datasets/allenai/objaverse,
   object-paths.json.gz says where): a959ee8c fc497f8e 3be03b6a ebb7ce30 3d2c61e3 cd9a5677 119c5e10 3a602469 e06683c2 de1ffd34
   1a2a52b1 f1e9c43c 2866efdf 5c0007c0. Then: node build.mjs [name ...]; the result is in out/.
   The material called 'paint' is the one that takes the colour a person chooses. */
import {NodeIO} from '@gltf-transform/core';import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {flatten,join,weld,simplify,dedup,prune,draco,transformMesh,unpartition,normals,unweld} from '@gltf-transform/functions';
import {MeshoptSimplifier} from 'meshoptimizer';import draco3d from 'draco3dgltf';import sharp from 'sharp';import fs from 'fs';
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'draco3d.encoder':await draco3d.createEncoderModule(),'draco3d.decoder':await draco3d.createDecoderModule()});
await MeshoptSimplifier.ready;
const S='in/',OUT='out/';fs.mkdirSync(OUT,{recursive:true});
const mul=(a,b)=>{const o=Array(16).fill(0);for(let i=0;i<4;i++)for(let j=0;j<4;j++)for(let k=0;k<4;k++)o[j*4+i]+=a[k*4+i]*b[j*4+k];return o};
const box=d=>{const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];for(const m of d.getRoot().listMeshes())for(const p of m.listPrimitives()){const a=p.getAttribute('POSITION'),v=[];for(let i=0;i<a.getCount();i++){a.getElement(i,v);for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],v[k]);hi[k]=Math.max(hi[k],v[k])}}}return[lo,hi]};
const tris=d=>{let n=0;for(const m of d.getRoot().listMeshes())for(const p of m.listPrimitives())n+=(p.getIndices()||p.getAttribute('POSITION')).getCount()/3;return n|0};
const px=async(t,f)=>{const im=sharp(Buffer.from(t.getImage())),{data,info}=await im.ensureAlpha().raw().toBuffer({resolveWithObject:true});for(let i=0;i<data.length;i+=4)f(data,i);t.setImage(await sharp(data,{raw:{width:info.width,height:info.height,channels:4}}).png().toBuffer()).setMimeType('image/png')};
export async function make(name,o){
 const d=await io.read(S+o.src+'.glb'),r=d.getRoot();for(const a of r.listAnimations())a.dispose();
 for(const m of r.listMeshes())for(const p of m.listPrimitives()){for(const s of p.listSemantics())if(/^(TANGENT|COLOR|TEXCOORD_[1-9]|JOINTS|WEIGHTS)/.test(s))p.setAttribute(s,null);if(p.getMode()!==4)p.dispose()}
 for(const n of r.listNodes())if(o.drop&&o.drop.test(n.getName()))n.dispose();
 for(const m of r.listMaterials()){m.setOcclusionTexture(null);const f=o.mat?.[m.getName()];if(f)await f(m);if(o.flat)for(const k of['Normal','MetallicRoughness'])m['set'+k+'Texture'](null)}
 for(const m of r.listMaterials())if(m.getExtras().gone)for(const q of r.listMeshes())for(const p of q.listPrimitives())if(p.getMaterial()===m)p.dispose();
 for(const m of r.listMaterials())if(!m.getBaseColorTexture()&&!m.getNormalTexture()&&!m.getMetallicRoughnessTexture())for(const q of r.listMeshes())for(const p of q.listPrimitives())if(p.getMaterial()===m)p.setAttribute('TEXCOORD_0',null);
 await d.transform(flatten());
 // metres, nose to +z, wheels on 0, centred; x is mirrored because the map shows models mirrored (doors, words and the wheel then come out right)
 // each node gets a mesh of its own first, with its own numbers: many parts share them
 const seen=new Set;for(const n of r.listNodes()){const m=n.getMesh();if(!m)continue;const c=d.createMesh(m.getName());for(const p of m.listPrimitives()){const q=p.clone();for(const s of q.listSemantics())q.setAttribute(s,q.getAttribute(s).clone());if(q.getIndices())q.setIndices(q.getIndices().clone());c.addPrimitive(q)}n.setMesh(c);seen.add(c);transformMesh(c,n.getWorldMatrix());n.setMatrix([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])}
 for(const m of r.listMeshes())if(!seen.has(m))m.dispose();
 let[lo,hi]=box(d),t=((o.turn||0)+(hi[0]-lo[0]>hi[2]-lo[2]?90:0))*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
 const T=[c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1];for(const m of r.listMeshes())transformMesh(m,T);
 [lo,hi]=box(d);const f=o.length/(hi[2]-lo[2]),fy=o.high?o.high/(hi[1]-lo[1]):f,fx=o.wide?o.wide/(hi[0]-lo[0]):f;
 const M=[-fx,0,0,0,0,fy,0,0,0,0,f,0,fx*(lo[0]+hi[0])/2,-fy*lo[1],-f*(lo[2]+hi[2])/2,1];for(const m of r.listMeshes())transformMesh(m,M);
 const n0=tris(d);
 if(o.crease)for(const m of r.listMeshes())for(const p of m.listPrimitives()){p.setAttribute('NORMAL',null)}
 await d.transform(dedup(),join({keepMeshes:false,keepNamed:false}),weld());
 if(o.split)for(const nm of o.split[0]){const[,test,to]=o.split,m=r.listMaterials().find(m=>m.getName()===nm),t=m.getBaseColorTexture(),{data,info:{width:W,height:H}}=await sharp(Buffer.from(t.getImage())).ensureAlpha().raw().toBuffer({resolveWithObject:true}); // the painted faces get a material of their own, so that their colour can be chosen
  const t2=t.clone(),m2=m.clone().setName('paint').setBaseColorTexture(t2);await px(t2,to);for(const q of r.listMeshes())for(const p of q.listPrimitives())if(p.getMaterial()===m){const I=p.getIndices().getArray(),U=p.getAttribute('TEXCOORD_0').getArray(),A=[],B=[];for(let i=0;i<I.length;i+=3){const v=[0,1,2].map(k=>I[i+k]),u=[0,1].map(k=>v.reduce((a,x)=>a+U[x*2+k],0)/3),w=x=>((x%1)+1)%1,j=((w(u[1])*H|0)*W+(w(u[0])*W|0))*4;(test(data[j],data[j+1],data[j+2])?B:A).push(...v)}
   const ix=a=>d.createAccessor().setType('SCALAR').setArray(new Uint32Array(a)).setBuffer(r.listBuffers()[0]);const p2=p.clone().setMaterial(m2).setIndices(ix(B));p.setIndices(ix(A));q.addPrimitive(p2)}}
 if(o.islands)for(const m of r.listMeshes())for(const p of m.listPrimitives()){const nm=p.getMaterial()?.getName(),I=p.getIndices().getArray(),P=p.getAttribute('POSITION').getArray(),id=new Map,par=[];const f=i=>{while(par[i]!==i)i=par[i]=par[par[i]];return i};
  const w=Array.from({length:P.length/3},(_,i)=>{const k=[0,1,2].map(j=>Math.round(P[i*3+j]*5000)).join();let q=id.get(k);if(q==null){q=par.length;par.push(q);id.set(k,q)}return q});
  for(let i=0;i<I.length;i+=3){par[f(w[I[i]])]=f(w[I[i+1]]);par[f(w[I[i+1]])]=f(w[I[i+2]])}
  const B=new Map;for(let i=0;i<I.length;i++){const g=f(w[I[i]]),b=B.get(g)||B.set(g,[9,9,9,-9,-9,-9,0]).get(g);for(let k=0;k<3;k++){b[k]=Math.min(b[k],P[I[i]*3+k]);b[k+3]=Math.max(b[k+3],P[I[i]*3+k])}b[6]++}
  const out=[];for(let i=0;i<I.length;i+=3)if(!o.islands(nm,B.get(f(w[I[i]]))))out.push(I[i],I[i+1],I[i+2]);p.setIndices(d.createAccessor().setType('SCALAR').setArray(new Uint32Array(out)).setBuffer(r.listBuffers()[0]))}
 if(o.crease)for(const m of r.listMeshes())for(const p of m.listPrimitives()){p.getMaterial().setDoubleSided(true); // the same face twice, once for each side: keep one
  const I=p.getIndices().getArray(),k=new Set,out=[];for(let i=0;i<I.length;i+=3){const t=[I[i],I[i+1],I[i+2]].sort((a,b)=>a-b);if(t[0]===t[1]||t[1]===t[2])continue;const q=t.join();if(k.has(q))continue;k.add(q);out.push(I[i],I[i+1],I[i+2])}p.setIndices(d.createAccessor().setType('SCALAR').setArray(new Uint32Array(out)).setBuffer(r.listBuffers()[0]))}
 if(o.simple)for(const m of r.listMeshes())for(const p of m.listPrimitives()){const nm=p.getMaterial()?.getName()||'';const e=typeof o.simple==='function'?o.simple(nm):o.simple;if(!e)continue;
  // error in metres: positions decide, normals keep the shading
  const P=p.getAttribute('POSITION').getArray(),N=p.getAttribute('NORMAL')?.getArray(),I=new Uint32Array(p.getIndices().getArray()),A=new Float32Array(P.buffer.slice(P.byteOffset,P.byteOffset+P.byteLength));
  const [x]=N?MeshoptSimplifier.simplifyWithAttributes(I,A,3,new Float32Array(N),3,[.012,.012,.012],null,0,e,['ErrorAbsolute',...(o.prune?['Prune']:[])]):MeshoptSimplifier.simplify(I,A,3,0,e,['ErrorAbsolute']);p.setIndices(d.createAccessor().setType('SCALAR').setArray(x).setBuffer(r.listBuffers()[0]))}
 if(o.crease){const cs=Math.cos(o.crease*Math.PI/180);await d.transform(unweld());for(const m of r.listMeshes())for(const p of m.listPrimitives()){const a=p.getAttribute('POSITION').getArray(),n=a.length/3,F=new Float32Array(a.length),N=new Float32Array(a.length),at=new Map;
  for(let i=0;i<a.length;i+=9){const u=[0,1,2].map(k=>a[i+3+k]-a[i+k]),v=[0,1,2].map(k=>a[i+6+k]-a[i+k]),c=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];for(let j=0;j<3;j++){F.set(c,i+j*3);const q=i/3+j,k=[0,1,2].map(z=>Math.round(a[q*3+z]*1e4)).join();(at.get(k)||at.set(k,[]).get(k)).push(q)}}
  const L=q=>Math.hypot(F[q*3],F[q*3+1],F[q*3+2])||1e-12;
  for(const l of at.values())for(const q of l){const o=[0,0,0],lq=L(q);for(const w of l){const dt=(F[q*3]*F[w*3]+F[q*3+1]*F[w*3+1]+F[q*3+2]*F[w*3+2])/lq/L(w);if(dt>=cs)for(let k=0;k<3;k++)o[k]+=F[w*3+k]}const h=Math.hypot(...o)||1;for(let k=0;k<3;k++)N[q*3+k]=o[k]/h}
  p.setAttribute('NORMAL',d.createAccessor().setType('VEC3').setArray(N).setBuffer(r.listBuffers()[0]))}await d.transform(weld())}
 for(const x of r.listTextures()){const q=o.tex||512,mn=x.getImage();if(!mn)continue;const u=await sharp(Buffer.from(mn)).resize(q,q,{fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer();x.setImage(u).setMimeType('image/webp')}
 const {EXTTextureWebP}=await import('@gltf-transform/extensions');d.createExtension(EXTTextureWebP).setRequired(true);
 await d.transform(prune(),dedup(),draco({quantizePosition:13,quantizeNormal:9,quantizeTexcoord:12}));
 await io.write(OUT+name+'.glb',d);
 [lo,hi]=box(d);console.log(name,'triangles',n0,'->',tris(d),'KB',fs.statSync(OUT+name+'.glb').size/1000|0,'size',hi.map((h,i)=>+(h-lo[i]).toFixed(2)).join(' x '),'meshes',r.listMeshes().reduce((a,m)=>a+m.listPrimitives().length,0));
}
const pbr=(name,c,rough,metal=0,alpha)=>m=>{const l=[16,8,0].map(s=>((c>>s&255)/255)**2.2);m.setName(name).setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null).setBaseColorFactor([...l,alpha??1]).setRoughnessFactor(rough).setMetallicFactor(metal).setAlphaMode(alpha?'BLEND':'OPAQUE')};
const gone=m=>m.setExtras({gone:1});
const all=(o,rest)=>new Proxy({},{get:(_,k)=>o[k]||rest}); // every other material gets the last one
const paint=pbr('paint',0xf4f4f2,.3,.4),dark=pbr('dark',0x15171a,.6,.1),tire=pbr('tire',0x101113,.88),rim=pbr('rim',0xbfc4ca,.22,.9),chrome=pbr('chrome',0xd3d7dc,.1,1),glass=pbr('glass',0x0a0e13,.05,.4,.82),lampred=pbr('lampred',0x9a0808,.25,.1),lampwhite=pbr('lampwhite',0xf2f4f6,.12,.2),lampamber=pbr('lampamber',0xd87400,.25,.1),lampglass=pbr('lampglass',0xdfe6ee,.05,.2,.35);
const fine=n=>/paint/.test(n)?.0015:/glass|lamp/.test(n)?.002:.005;
const jobs={
 sedan:()=>make('sedan',{src:'119c5e10',turn:180,length:4.87,prune:1,simple:n=>/paint/.test(n)?.0015:/dark/.test(n)?.012:.004,mat:all({mat_body:paint,mat_glass:glass,mat_chrome:chrome,mat_lights:lampwhite,mat_lights_glass:lampglass,mat_lights_glass2:pbr('lampred',0xb00a0a,.1,.1,.85),mat_wheels:rim,mat_tires:tire,mat_salon:gone,mat_brakes:gone,mat_bottom:gone,mat_inside_gauges:gone},dark)}),
 electric:()=>make('electric',{src:'3a602469',length:4.69,prune:1,simple:n=>/paint/.test(n)?.0015:/dark/.test(n)?.012:.004,mat:all({carpaint:paint,glass,glassDark:glass,OrangeLights:lampamber,Mirror:chrome,Silver:chrome,innerLights:lampwhite,innerLightMetals:chrome,RedLight:lampred,TireRubber:tire,Tire_Rims:rim,Breaks:gone,carBrand:gone,White:gone,LicensePlateText:gone,LicensePlateRed:gone,LicensePlateYellow:gone,Wood:gone},dark)}),
 mustang:()=>make('mustang',{src:'e06683c2',length:4.75,prune:1,simple:fine,mat:all({...Object.fromEntries('Door Bonnet Sideskirt BumperFront Vent Tailgate BumperRear Body'.split(' ').map(k=>[k,paint])),Glass:glass,GlassHeadlight:lampglass,GlassBlue:lampglass,GlassYellow:lampamber,Emissive01:lampwhite,Glass_TailLight:lampred,TailLightInside:lampred,TailLightInsideDark:lampred,EmissiveRed:lampred,'Material.001':lampred,'Material.002':lampred,Chrome:chrome,ChromeFlat:chrome,Mirror:chrome,Wheel:rim,Tread:tire,SideWall:tire,BrakeDisc:gone,BrakeDiscInner:gone,BrakeCaliber:gone,NumberPlate:gone},dark)}),
 porsche:()=>make('porsche',{src:'de1ffd34',length:4.29,prune:1,simple:fine,mat:all({'Material.002':paint,'Material.007':chrome,'Material.013':lampglass,'Material.001':paint,'Material.003':gone,'Material.006':lampred,'Material.011':lampamber,'Material.012':lampwhite,'Material.009':dark,'Material.010':lampwhite,'Material.014':glass,'Material.005':rim,'Material.008':tire},dark)}),
 gwagon:()=>make('gwagon',{src:'1a2a52b1',length:4.87,mat:all({'Material.001':paint,'Material.002':chrome,'Material.004':glass,'Material.005':lampglass,'Material.012':lampred,'Material.013':lampred,'Material.014':lampwhite,'Material.015':chrome,'Material.006':rim,'Material.007':tire},dark)}),
 mini:()=>make('mini',{src:'f1e9c43c',length:3.4,islands:(n,b)=>n==='glass'&&b[2]>1.2,tex:256,mat:{ASTNMINI_CHROME:chrome,ASTNMINI_tier_1t:tire,ASTNMINI_RIMCOLOUR:rim,ASTNMINI_PLASTIC:dark,ASTNMINI_VOID:dark,ASTNMINI_GLASS:glass,ASTNMINI_ROOFCOLOUR:pbr('roof',0xf2f2ee,.25,.2),ASTNMINI_BODY:paint,ASTNMINI_headlights_ucb:m=>m.setMetallicFactor(0).setRoughnessFactor(.15)}}),
 suv:()=>make('suv',{src:'2866efdf',length:4.32,tex:256,mat:{dust_bottom:m=>m.setNormalTexture(null),WX220_tier_1t:tire,dust_void:dark,dust_glass_rim:dark,dust_glass:glass,dust_body:paint}}),
 van:()=>make('van',{src:'5c0007c0',turn:-44.1,length:3.35,drop:/^Object_14[01]$/,prune:1,tex:256,simple:fine,mat:all({Chrome:chrome,S_Boya:paint,Material_326:glass,material:lampred,Lights:lampwhite,Signal:lampamber,Stop:lampred,Rims:rim,Rims_Gray:rim,Tires:tire,mirror:chrome,Zemin:gone,'10_-_Default':gone,'08_-_Default':gone},dark)}),
 schoolbus:()=>make('schoolbus',{src:'a959ee8c',length:11,tex:1024,mat:{'Material.001':async m=>{const E=await sharp(Buffer.from(m.getEmissiveTexture().getImage())).ensureAlpha().raw().toBuffer();
   await px(m.getBaseColorTexture(),(a,i)=>{const mn=Math.min(a[i],a[i+1],a[i+2]),mx=Math.max(a[i],a[i+1],a[i+2]);if(E[i]+E[i+1]+E[i+2]>150){for(let k=0;k<3;k++)a[i+k]=E[i+k]}else if(mn>200&&mx-mn<20){a[i]=20;a[i+1]=28;a[i+2]=36}});m.setEmissiveTexture(null).setEmissiveFactor([0,0,0]).setMetallicRoughnessTexture(null).setMetallicFactor(.1).setRoughnessFactor(.32)}}}),
 citybus:()=>make('citybus',{src:'fc497f8e',length:12,split:[['base','baseElem'],(R,G,B)=>B>R+50,(a,i)=>{a[i]=a[i+1]=a[i+2]=Math.min(255,a[i+2]*1.68)}],tex:512,simple:n=>/chair|seat|handrail/i.test(n)?.02:/wheel/.test(n)?.006:.002,mat:{
   base:m=>m.setNormalTexture(null).setMetallicRoughnessTexture(null).setMetallicFactor(.35).setRoughnessFactor(.25),
   baseElem:m=>m.setMetallicRoughnessTexture(null).setNormalTexture(null).setMetallicFactor(.1).setRoughnessFactor(.4),
   wheel:m=>m.setNormalTexture(null),glass:pbr('glass',0x16222c,.05,.3,.62),
   handrail:pbr('rail',0xe0b020,.4,.2),chairMat:m=>m.setNormalTexture(null).setMetallicRoughnessTexture(null).setMetallicFactor(0).setRoughnessFactor(.7),Driver_seat:pbr('seat',0x20242a,.7),floor:pbr('floor',0x3a3d42,.8)}}),
 boxtruck:()=>make('boxtruck',{src:'3be03b6a',length:6.9,turn:0,tex:512,mat:{BODY:m=>m.setNormalTexture(null).setName('paint').setRoughnessFactor(.25),TIRE:m=>m.setNormalTexture(null).setMetallicFactor(0),BOTTOM:m=>m.setNormalTexture(null),GLASS:pbr('glass',0x0c1218,.05,.4,.8)}}),
 pickup:()=>make('pickup',{src:'ebb7ce30',length:5.6,crease:32,islands:(n,b)=>/chrome|paint|plastic|grey|rim|mirror/.test(n)&&((b[2]>2.66&&b[4]<1.13&&b[1]>1.04&&b[3]-b[0]<.1)||(b[5]<-2.68&&b[1]>.93&&b[4]<1.02&&b[3]-b[0]<.3)||(n!=='paint'&&b[1]>1.12&&b[5]<-1.7&&b[4]-b[1]<.12&&Math.min(Math.abs(b[0]),Math.abs(b[3]))>.86&&b[5]-b[2]<.4)),simple:n=>/paint/.test(n)?.0012:/glass/.test(n)?.0015:/chrome|lamp/i.test(n)?.002:.004,mat:Object.fromEntries(Object.entries({
   ChromeTrims:pbr('chrome',0xc9ced4,.12,1),Default_Material:pbr('grey',0x55585c,.5,.2),BrakeLightsBase:pbr('lampred',0x8e0708,.25,.1),DRLs:pbr('lampwhite',0xf2f4f6,.15,.1),SignalLights:pbr('lampamber',0xd87400,.25,.1),
   BrakeRotors:pbr('plastic',0x17191c,.6),Calipers:pbr('plastic',0x17191c,.6),BrakePads:pbr('plastic',0x17191c,.6),BrakeRotors1:pbr('rim',0xb9bec4,.25,.9),Valencia_Orange:pbr('paint',0xf4f4f2,.3,.4),UnderCarrier:pbr('plastic',0x17191c,.7),Rims1:pbr('rim',0xb9bec4,.25,.9),
   BrakeLightsGlass:pbr('lampred',0x8e0708,.25,.1),HeadLightsGlass:pbr('lampglass',0x0a0d11,.05,.3,.5),Windows:pbr('glass',0x080b0f,.05,.5),Tires:pbr('tire',0x111214,.9),BrakeLights1:pbr('lampred',0x8e0708,.25,.1),Sticker3:gone,Sticker1:gone,Mirrors:pbr('mirror',0xa8b0b8,.05,1),DRLsSignalLights:pbr('lampwhite',0xf2f4f6,.15,.1)}).map(([k,v])=>['021_Isuzu_Dmax_'+k,v]))}),
 bigtruck:()=>make('bigtruck',{src:'3d2c61e3',length:8.1,prune:1,crease:32,simple:n=>/paint|stripe/.test(n)?.002:.006,mat:{
   material_0:pbr('lampred',0x9a0808,.25,.1),material_1:pbr('lampamber',0xe07a00,.25,.1),material_2:pbr('chrome',0xd3d7dc,.1,1),material_3:pbr('paint',0x8e0a12,.3,.5),material_4:pbr('stripe',0xf4f4f2,.3,.2),material_5:pbr('dark',0x1a1c20,.6,.2),material_6:pbr('steel',0x7a7f86,.4,.7),material_7:pbr('tire',0x101113,.85),material_8:pbr('rim',0xc4c9cf,.2,.9)}}),
 trailer:()=>make('trailer',{src:'cd9a5677',turn:180,length:11,high:3.7,wide:2.55,tex:1024,mat:Object.fromEntries(['lambert1','lambert2'].map(k=>[k,async m=>{await px(m.getBaseColorTexture(),(a,i)=>{const[r,g,b]=[a[i],a[i+1],a[i+2]],mx=Math.max(r,g,b),mn=Math.min(r,g,b);if(mx-mn>90)return;const l=(r+g+b)/3;const v=k==='lambert1'&&l>158?238:Math.min(200,l*1.05);a[i]=a[i+1]=a[i+2]=v});m.setMetallicRoughnessTexture(null).setNormalTexture(null).setMetallicFactor(.15).setRoughnessFactor(k==='lambert1'?.35:.6)}]))})};
for(const k of process.argv.length>2?process.argv.slice(2):Object.keys(jobs))await jobs[k]();

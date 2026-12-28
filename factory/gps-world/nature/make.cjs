// Draws the tree, grass and wood pictures of GPS OS (gps-os/nature/*.webp). About 30 seconds.
//   npm pack @dgreenheck/ez-tree && tar xzf *.tgz      (EZ-Tree 1.1.0 by Daniel Greenheck, MIT)
//   node factory/gps-world/nature/make.cjs <the unpacked "package" folder>      (needs playwright)
// trees.webp: one row per kind (species.js), six views from the side (0 degrees) to straight above (90), 256 px each.
// It prints "half" for each kind: half the picture's side for a tree 1 m tall. Put those numbers in KIND in nature.js.
const {chromium}=require('playwright'),http=require('http'),fs=require('fs'),path=require('path');const APP=path.join(__dirname,'../../../gps-os/'),EZ=process.argv[2];
const map={'/three/':APP+'three/','/ez/':path.join(EZ,'build')+'/','/b/':__dirname+'/'};
const mime={js:'text/javascript',html:'text/html',png:'image/png',json:'application/json',glb:'model/gltf-binary'};
const run=async(fn,arg)=>{const srv=http.createServer((q,s)=>{const u=q.url.split('?')[0];for(const k in map)if(u.startsWith(k)){try{const b=fs.readFileSync(map[k]+u.slice(k.length));s.writeHead(200,{'Content-Type':mime[u.split('.').pop()]||''});return s.end(b)}catch{}}s.writeHead(404);s.end()});await new Promise(r=>srv.listen(0,r));
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});const p=await b.newPage({viewport:{width:1200,height:900}});p.on('console',m=>/error|warn/.test(m.type())&&console.log(m.text().slice(0,300)));p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto(`http://localhost:${srv.address().port}/b/bake.html`);await p.waitForFunction('window.ready',{timeout:60000});p.setDefaultTimeout(0);await p.waitForTimeout(1500);const r=await p.evaluate(fn,arg);await b.close();srv.close();return r};
run(async()=>{const cv=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.imageSmoothingQuality='high';return[c,x]};
const [A,ax]=cv(1536,1280),tops=[],info=[];let i=0;
for(const {n,a} of SPECIES){const t=make(...a);await new Promise(r=>setTimeout(r,200));const s=stage(t),h=half(t);for(let e=0;e<6;e++){const d=shot(s,t,e*18,0,1024,h);const[m,mx]=cv(512,512);mx.drawImage(d,0,0,512,512);ax.drawImage(m,e*256,i*256,256,256);if(e==5)tops.push(m)}
 info.push({n,half:+(h/t.userData.box.max.y).toFixed(3)});i++}
const g=grass(1024),[G,gx]=cv(512,512);gx.drawImage(g,0,0,512,512);
const [F,fx]=cv(512,512);fx.fillStyle='#1d3010';fx.fillRect(0,0,512,512);const T0=[];for(let k=0;k<270;k++)T0.push([rnd()*512,rnd()*512,[0,1,2,1,4,4,0][Math.floor(rnd()*7)],58+rnd()*46,rnd()*1.2-.6]);
for(const [x,y,s,d,a] of T0)for(const ox of[-512,0,512])for(const oy of[-512,0,512]){if(x+ox<-80||x+ox>592||y+oy<-80||y+oy>592)continue;fx.save();fx.translate(x+ox,y+oy);fx.fillStyle='rgba(5,14,2,.28)';fx.beginPath();fx.arc(5,7,d*.42,0,7);fx.fill();fx.rotate(a);fx.drawImage(tops[s],-d/2,-d/2,d,d);fx.restore()}
return {info,trees:A.toDataURL('image/webp',.86),grass:G.toDataURL('image/webp',.82),forest:F.toDataURL('image/webp',.8)}}).then(r=>{for(const k of['trees','grass','forest']){const b=Buffer.from(r[k].split(',')[1],'base64');fs.writeFileSync(APP+`nature/${k}.webp`,b);console.log(k,b.length)}console.log(JSON.stringify(r.info))})

// Compare the real handler with a second source tree. All files and settings are synthetic.
import {mkdtemp,mkdir,writeFile,utimes,rm,readFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";

const root=await mkdtemp(join(tmpdir(),"gallery-measure-"));
process.env.HOME=process.env.USERPROFILE=root;
const python=process.env.GALLERY_PYTHON||"python";
const id=n=>n.toString(16).padStart(32,"0");
const flat=join(root,"generated"),db=join(root,"db"),cache=join(root,".thumbs");
const file=i=>join(flat,i+".png");
const save=(i,path)=>writeFile(join(db,id(i),"job.json"),JSON.stringify({prompt:"synthetic-"+i,seed:0,external_path:path}));
const time=async fn=>{const t=performance.now();const data=await fn();return [data,performance.now()-t]};
const median=arr=>+arr.sort((a,b)=>a-b)[Math.floor(arr.length/2)].toFixed(2);
const handlers=[];
try {
  await mkdir(flat);
  execFileSync(python,["-c",[
    "from PIL import Image","import sys","im=Image.linear_gradient('L').resize((1536,1024)).convert('RGB')",
    "im.save(sys.argv[1])"].join("\n"),file(0)]);
  const raw=await readFile(file(0));
  for(let i=0;i<6;i++){await writeFile(file(i),raw);await utimes(file(i),10000-i,10000-i)}
  for(let i=0;i<600;i++){
    await mkdir(join(db,id(i)),{recursive:true});
    await save(i,i<594?"":file(599-i));
  }
  for (const dir of process.argv.slice(2).concat(".")) {
    const {apply}=await import(pathToFileURL(resolve(dir,"lib/index.js")));
    handlers.push([dir,()=>{
      let handler;
      // Register the normal Harness handler, without creating an external listener.
      apply({effect(){},inject(deps,fn){
        if(deps.includes("webServer"))fn({effect:f=>f(),webServer:{register:r=>{handler=r.handler}}})
      }},{role:"source",token:"synthetic",galleryDir:db,generatedDir:flat,pythonPath:python,thumbSize:224});
      return async path=>{
        let result;
        await handler({method:"GET",url:"/api/lan-gallery"+path,headers:{}},{
          writeHead(code){assert.equal(code,200)},end(body){result=body}});
        return path.startsWith("/v/")?result:JSON.parse(result);
      };
    }]);
  }
  const rows=handlers.map(()=>({cold:[],warm:[],feed:[],repeat:[],preview:[]}));
  for(let n=0;n<Number(process.env.ROUNDS||5);n++){
    for(const offset of handlers.keys()){
      const i=(n+offset)%handlers.length;
      const get=handlers[i][1](),r=rows[i];
      await rm(cache,{recursive:true,force:true});
      const {items}=await get("/list");assert.equal(items.length,6);
      const key=items[0].id;
      const [job,cold]=await time(()=>get("/j/"+key));
      assert.equal(job.seed,0);assert.equal(job.prompt,"synthetic-599");r.cold.push(cold);
      const [again,warm]=await time(()=>get("/j/"+key));assert.deepEqual(again,job);r.warm.push(warm);
      const [feed,elapsed]=await time(()=>get("/feed"));
      assert.equal(Object.keys(feed.tiles).length,6);r.feed.push(elapsed);
      const [repeat,elapsed2]=await time(()=>get("/feed"));assert.deepEqual(feed,repeat);r.repeat.push(elapsed2);
      const [view,elapsed3]=await time(()=>get("/v/"+key));assert.equal(view.readUInt16BE(),0xffd8);
      r.preview.push(elapsed3);
    }
  }
  for(const [i,r] of rows.entries())console.log(handlers[i][0],"median ms",JSON.stringify(Object.fromEntries(Object.entries(r).map(([k,v])=>[k,median(v)]))));
  const get=handlers.at(-1)[1]();
  const {items}=await get("/list");
  const all=await Promise.all(items.map(row=>get("/j/"+row.id)));
  assert.deepEqual(all.map(x=>x.prompt),items.map((_,i)=>"synthetic-"+(599-i)));
  await save(599,"different-path");
  assert.deepEqual(await get("/j/"+items[0].id),{});
  await rm(cache,{recursive:true,force:true});
  await writeFile(file(2),"invalid-image");
  await utimes(file(2),10000,10000);
  const other=handlers.at(-1)[1]();
  const mixed=await other("/feed");
  assert.equal(Object.keys(mixed.tiles).length,5);
  console.log("PASS concurrent job hits, changed external path, broken thumbnail isolation, full image not in batch");
} finally {await rm(root,{recursive:true,force:true})}

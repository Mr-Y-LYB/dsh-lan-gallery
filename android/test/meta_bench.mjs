// Exercise the unmodified 0.5.1 request handler entirely in a temporary home.
import {mkdtemp,writeFile,mkdir,rm,utimes} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
import assert from "node:assert/strict";
const root=await mkdtemp(join(tmpdir(),"gallery-meta-"));
process.env.HOME=root;
process.env.USERPROFILE=root;
const {apply}=await import("../../lib/index.js");
const galleryDir=join(root,"images"),generatedDir=join(root,"generated");
const id=n=>n.toString(16).padStart(32,"0");
try {
  await mkdir(generatedDir);
  const file=join(generatedDir,"synthetic.png");
  await writeFile(file,Buffer.from("synthetic"));
  await utimes(file,1000,1000);
  for(let i=0;i<120;i++){
    const dir=join(galleryDir,id(i));
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,"job.json"),JSON.stringify({prompt:"synthetic",seed:0,external_path:i===119?file:""}));
  }
  for(const flat of [false,true]){
    let handler;
    // Do not start the legacy network listener or the tunnel.
    apply({effect(){},inject(deps,f){
      if(deps.includes("webServer"))f({effect:g=>g(),webServer:{register:x=>{handler=x.handler}}});
    }},{role:"source",token:"synthetic",galleryDir,...flat?{generatedDir}:{}});
    async function get(path){
      let result;
      await handler({url:"/api/lan-gallery"+path,method:"GET",headers:{}},
        {writeHead(status){assert.equal(status,200)},end(body){result=JSON.parse(body)}});
      return result;
    }
    const key=flat?(await get("/list")).items[0].id:id(119);
    const times=[];
    for(let i=0;i<8;i++){
      const start=performance.now();
      assert.equal((await get("/j/"+key)).prompt,"synthetic");
      times.push(+(performance.now()-start).toFixed(2));
    }
    console.log(flat?"generatedDir, 120 jobs":"direct", "first ms",times[0],"warm median ms",times.slice(1).sort((a,b)=>a-b)[3]);
  }
} finally {await rm(root,{recursive:true,force:true});}

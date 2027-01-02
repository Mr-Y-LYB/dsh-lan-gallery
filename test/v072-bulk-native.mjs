// No external services or private pictures. Production server and current
// native classes, real encrypted multipart transfer, deterministic scan fault.
import {mkdtemp,mkdir,rm,readFile,writeFile,chmod,utimes,readdir,realpath,stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn,execFileSync} from "node:child_process";
import {createServer} from "node:http";
import {createCipheriv,createHmac,randomBytes,createHash} from "node:crypto";
import assert from "node:assert/strict";
import {library} from "../lib/index.js";
import {encryptedServer} from "../lib/remote.js";
const root=await mkdtemp(join(tmpdir(),"dshgallery-v072-bulk-native-"));
const repo=resolve(new URL("..",import.meta.url).pathname);
const generated=join(root,"generated"),jobs=join(root,"jobs");
const jar=resolve(process.env.JSON_JAR||join(repo,"build/test-deps/android-json.jar"));
const classes=join(root,"classes"),key=randomBytes(16).toString("hex");
const pause=n=>new Promise(r=>setTimeout(r,n));
const listen=s=>new Promise(r=>s.listen(0,"127.0.0.1",()=>r("http://127.0.0.1:"+s.address().port)));
async function java(args){let p=spawn("java",args,{stdio:"inherit"});assert.equal(await new Promise((r,j)=>{p.on("exit",r);p.on("error",j)}),0)}
let server,directory,controls,phase="idle",source,fault=false;
const seen=[],announcements=[];
const scanFs={readdir,realpath,async stat(path){if(fault&&path===join(generated,"1.png"))throw Object.assign(Error("fixture stat failed"),{code:"EACCES"});return stat(path)}};
const buildSource=()=>library({generatedDir:generated,galleryDir:jobs},scanFs);
try{
  await mkdir(generated);await mkdir(jobs);await mkdir(classes);
  execFileSync("python3",["-c",`from PIL import Image
import os,sys,random
for i in range(3):
 r=random.Random(i); side=550
 img=Image.frombytes("RGB",(side,side),r.randbytes(side*side*3))
 img.save(os.path.join(sys.argv[1],str(i)+".png"),compress_level=1)
`,generated]);
  for(let i=0;i<3;i++)await utimes(join(generated,i+".png"),1700000000+i,1700000000+i);
  source=buildSource();
  const rows=JSON.parse((await source("GET","/list")).body).items;
  assert.equal(rows.length,3);assert(rows.every(r=>r.bytes>2*262144));
  const byId=new Map(rows.map(r=>[r.id,r]));
  const ids=rows.map(r=>r.id).sort(),first=ids[0],firstPath=join(generated,String(byId.get(first).mtime-1700000000)+".png");
  const hashes={};for(const row of rows)hashes[row.id]=createHash("sha256").update(await readFile(join(generated,String(row.mtime-1700000000)+".png"))).digest("hex");
  const hashesFile=join(root,"digests.json");await writeFile(hashesFile,JSON.stringify(hashes));
  server=encryptedServer(key,async(method,path,input)=>{
    seen.push({phase,path,rev:input?.rev});
    // Delay after the first part on the selected image to obtain a deterministic
    // completed chunk, then pause while the next encrypted frame is in flight.
    if(["download","replacement"].includes(phase)&&path.startsWith("/part/"+first+"/")&&!path.endsWith("/0"))await pause(450);
    return source(method,path,false,()=>true,input);
  });
  const endpoint=await listen(server);
  const topic="dsg-"+createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/topic").digest("hex").slice(0,40);
  directory=createServer((req,res)=>{
    if(!req.url.startsWith("/"+topic+"/json?"))return res.writeHead(404).end();
    announcements.push(phase);
    const nonce=randomBytes(12),c=createCipheriv("aes-256-gcm",createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/address").digest(),nonce);
    const bytes=Buffer.concat([c.update(JSON.stringify({url:"https://bulk-fixture.trycloudflare.com",time:Date.now()})),c.final()]);
    res.end(JSON.stringify({message:Buffer.concat([nonce,c.getAuthTag(),bytes]).toString("base64url")})+"\n");
  });
  const ntfy=await listen(directory);
  controls=createServer(async(req,res)=>{
    phase=req.url.slice(1);
    if(phase==="fault"){fault=true;source=buildSource()}
    if(phase==="replacement"){fault=false;source=buildSource()}
    if(phase==="changed"){
      await pause(20);await chmod(firstPath,0o600);
      source=buildSource();
      const after=JSON.parse((await source("GET","/list")).body).items.find(r=>r.id===first);
      assert(after);assert.notEqual(after.rev,byId.get(first).rev);
    }
    res.end("ok");
  });
  const control=await listen(controls);
  await java(["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",classes,...["Wire","Gallery","OfflineBatch"].map(x=>join(repo,"android/src/"+x+".java")),join(repo,"test/V072BulkNative.java")]);
  await java(["-ea","-cp",classes+":"+jar,"cn.dsh.gallery.V072BulkNative",key,ntfy,endpoint,control,join(root,"phone"),hashesFile]);
  assert(!seen.some(e=>e.phase==="metered"),"metered default made a gallery request");
  for(const phase of ["lowspace","fault","changed"])assert(!seen.some(e=>e.phase===phase&&e.path.startsWith("/part/")),phase+" fetched parts unexpectedly");
  assert.equal(seen.filter(e=>e.phase==="download"&&e.path==="/part/"+first+"/0").length,1);
  assert(!seen.some(e=>e.phase==="resume"&&e.path==="/part/"+first+"/0"),"committed first part was requested again");
  assert(seen.some(e=>e.phase==="resume"&&e.path.startsWith("/part/"+first+"/")),"resume did not fetch remaining parts");
  assert(!announcements.includes("download")&&!announcements.includes("resume"),"bulk opportunistic route refresh escaped guarded Call");
  assert(announcements.includes("ordinary"),"normal list should retain opportunistic refresh");
  console.log("PASS guarded bulk suppresses detached opportunistic discovery; ordinary list still refreshes");
  console.log("PASS actual wire request log: metered no gallery requests, low storage/503/changed no original requests, committed part not re-downloaded");
}finally{
  for(const s of [controls,directory,server])if(s){s.closeAllConnections();await new Promise(r=>s.close(r));}
  await rm(root,{recursive:true,force:true});
}

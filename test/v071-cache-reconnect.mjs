// Regression against original 70000 desktop and the old/new production Java
// cache/wire classes. Disposable local images/key/HTTP endpoints only.
import {mkdtemp,mkdir,rm,readFile,chmod} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {spawn,execFileSync} from "node:child_process";
import {createServer} from "node:http";
import {createCipheriv,createHmac,randomBytes,createHash} from "node:crypto";
import assert from "node:assert/strict";
const root=await mkdtemp(join(tmpdir(),"gallery-70100-cache-"));
const repo=resolve(new URL("..",import.meta.url).pathname);
const old=join(root,"70000"),v071=join(root,"70100"),base=join(root,"phone-cache"),generated=join(root,"generated"),jobs=join(root,"jobs");
const jar=resolve(process.env.JSON_JAR||join(repo,"build/test-deps/android-json.jar"));
const sourceFixture=join(root,"payloads.json"),baseline="d7798c01f1f5aee41ed159a534d724bef9d80ca0";
let server,directory;
const listen=s=>new Promise(resolve=>s.listen(0,"127.0.0.1",()=>resolve("http://127.0.0.1:"+s.address().port)));
const pause=n=>new Promise(r=>setTimeout(r,n));
async function java(args){
  const proc=spawn("java",args,{stdio:"inherit"});
  const status=await new Promise((resolve,reject)=>{proc.on("exit",resolve);proc.on("error",reject)});
  assert.equal(status,0);
}
const key=randomBytes(16).toString("hex");
try{
  await mkdir(old);await mkdir(v071);await mkdir(generated);await mkdir(jobs);
  const tar=join(root,"old.tar");
  execFileSync("git",["archive","--format=tar","--output="+tar,baseline,"lib","package.json","android/src/Wire.java","android/src/Gallery.java","android/src/ExportTargets.java"],{cwd:repo});
  execFileSync("tar",["xf",tar,"-C",old]);
  const tar071=join(root,"release70100.tar");
  execFileSync("git",["archive","--format=tar","--output="+tar071,"dc318956ce5e5e858547d9311d11a56f9444afac","android/src/Wire.java","android/src/Gallery.java","android/src/ExportTargets.java"],{cwd:repo});
  execFileSync("tar",["xf",tar071,"-C",v071]);
  // Genuine tiny, individually distinguishable lossless images; enough rows to
  // exercise both offline original entries and the ordinary 120-tile LRU.
  execFileSync("python3",["-c",`from PIL import Image
import os,sys,random,time
for i in range(207):
    r=random.Random(i)
    side=768 if i>=195 else 56
    im=Image.frombytes("RGB",(side,side),r.randbytes(side*side*3))
    name=os.path.join(sys.argv[1],f"{i:04}.png")
    im.save(name,compress_level=1)
    t=1700000000+i
    os.utime(name,(t,t))
`,generated]);
  const {library}=await import(pathToFileURL(join(old,"lib/index.js")));
  const {encryptedServer}=await import(pathToFileURL(join(old,"lib/remote.js")));
  const oldLibrary=library({generatedDir:generated,galleryDir:jobs,pythonPath:"python3",thumbSize:56});
  const metadata=JSON.parse((await oldLibrary("GET","/list")).body);
  assert.equal(metadata.items.length,207);
  assert(metadata.items.every(x=>/^[0-9a-f]{32}$/.test(x.rev)));
  const sha=v=>createHash("sha256").update(v).digest("hex");
  const expected={};
  for(const row of metadata.items){
    const name=join(generated,String(row.mtime-1700000000).padStart(4,"0")+".png");
    expected[row.id]=sha(await readFile(name));
  }
  const {writeFile}=await import("node:fs/promises");await writeFile(sourceFixture,JSON.stringify(expected));
  const seen=[];
  server=encryptedServer(key,async(method,path,meta)=>{
    seen.push(path);
    return oldLibrary(method,path,false,()=>true,meta);
  });
  const source=await listen(server);
  const topic="dsg-"+createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/topic").digest("hex").slice(0,40);
  directory=createServer((req,res)=>{
    const route=new URL(req.url,"http://127.0.0.1");
    if(route.pathname!=="/"+topic+"/json")return res.writeHead(404).end();
    const nonce=randomBytes(12);
    const c=createCipheriv("aes-256-gcm",createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/address").digest(),nonce);
    const body=Buffer.concat([c.update(JSON.stringify({time:Date.now(),url:"https://a.trycloudflare.com"})),c.final()]);
    res.end(JSON.stringify({message:Buffer.concat([nonce,c.getAuthTag(),body]).toString("base64url")})+"\n");
  });
  const endpoint=await listen(directory);
  const fast=process.argv.includes("--candidate");
  for(const [tag,src] of [["70000",old],["70100",v071],...(fast?[["candidate",repo]]:[])]){
    const classes=join(root,tag+"-classes");await mkdir(classes);
    await java(["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",classes,
      join(src,"android/src/Wire.java"),join(src,"android/src/Gallery.java"),join(src,"android/src/ExportTargets.java"),join(repo,"test/V071CacheReconnect.java")]);
  }
  const invoke=(tag,stage,id="")=>java(["-ea","-cp",join(root,tag+"-classes")+":"+jar,
    "cn.dsh.gallery.V071CacheReconnect",key,endpoint,source,base,sourceFixture,stage,id,fast&&tag==="candidate"?"fast":"classic"]);
  await invoke("70000","seed");
  assert.equal(seen.filter(x=>x.startsWith("/part/")).length,metadata.items.reduce((n,row)=>n+Math.ceil(row.bytes/262144),0));
  seen.length=0;
  await invoke("70100","reconnect");
  assert.deepEqual(seen,["/feed"],"unchanged original reconnect should not redownload anything");
  if(fast){seen.length=0;await invoke("candidate","reconnect");assert.deepEqual(seen,["/feed"]);}
  // A single metadata revision changes with restored size/mtime, so only that
  // one original may be invalidated, not remain stale or drop untouched rows.
  const changed=metadata.items[0].id;
  await chmod(join(generated,"0206.png"),0o600);
  await pause(1700);
  seen.length=0;
  await invoke(fast?"candidate":"70100","one-changed",changed);
  assert.deepEqual(seen,["/feed"],"replacement verification should not force downloads");
  seen.length=0;
  await invoke(fast?"candidate":"70100","corruption",metadata.items[1].id);
  if(fast){
    assert(seen.length>0&&seen.every(path=>path.startsWith("/part/"+metadata.items[1].id+"/")),"repair must request only corrupt original parts");
  }else assert.deepEqual(seen,[],"corruption detection must remain local");
  console.log("PASS 70000 production desktop ↔ 70000 cache writer ↔ 70100 cache reader, 207 saved originals and native thumbnail cache, unchanged reconnect no original fetch, one genuine revision invalidates only one");
}finally{
  if(server)await new Promise(r=>server.close(r));
  if(directory)await new Promise(r=>directory.close(r));
  await rm(root,{recursive:true,force:true});
}

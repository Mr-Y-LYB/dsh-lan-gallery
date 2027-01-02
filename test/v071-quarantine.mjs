// Non-destructive quarantine regression against original 70000 desktop and the old/new production Java
// cache/wire classes. Disposable local images/key/HTTP endpoints only.
import {mkdtemp,mkdir,rm,readFile,chmod} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {spawn,execFileSync} from "node:child_process";
import {createServer} from "node:http";
import {createCipheriv,createHmac,randomBytes,createHash} from "node:crypto";
import assert from "node:assert/strict";
const root=await mkdtemp(join(tmpdir(),"gallery-v071-quarantine-"));
const repo=resolve(new URL("..",import.meta.url).pathname);
const old=join(root,"70000"),base=join(root,"phone-cache"),generated=join(root,"generated"),jobs=join(root,"jobs");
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
  await mkdir(old);await mkdir(generated);await mkdir(jobs);
  const tar=join(root,"old.tar");
  execFileSync("git",["archive","--format=tar","--output="+tar,baseline,"lib","package.json","android/src/Wire.java","android/src/Gallery.java"],{cwd:repo});
  execFileSync("tar",["xf",tar,"-C",old]);
  // Four distinguishable genuine lossless images, no user data.
  execFileSync("python3",["-c",`from PIL import Image
import os,sys,random,time
for i in range(4):
    r=random.Random(i)
    side=56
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
  assert.equal(metadata.items.length,4);
  assert(metadata.items.every(x=>/^[0-9a-f]{32}$/.test(x.rev)));
  const sha=v=>createHash("sha256").update(v).digest("hex");
  const expected={};
  for(const row of metadata.items){
    const name=join(generated,String(row.mtime-1700000000).padStart(4,"0")+".png");
    expected[row.id]=sha(await readFile(name));
  }
  const {writeFile}=await import("node:fs/promises");await writeFile(sourceFixture,JSON.stringify(expected));
  const seen=[];let partial=false,empty=false,legacy=false,replayedOld=false;
  const target=metadata.items[0].id;
  server=encryptedServer(key,async(method,path,meta)=>{
    seen.push(path);
    const response=await oldLibrary(method,path,false,()=>true,meta);
    if(path!=="/feed"&&path!=="/list")return response;
    const list=JSON.parse(response.body);
    if(empty)list.items=[];
    else if(partial)list.items=list.items.filter(x=>x.id!==target);
    if(replayedOld){
      list.items=list.items.map(x=>x.id===target?metadata.items.find(v=>v.id===target):x);
      if(list.tiles)delete list.tiles[target];
    }
    if(legacy)for(const item of list.items)delete item.rev;
    // Desktop generated the real revision-bearing rows; only the synthetic
    // authoritative response is shortened to reproduce a transient scan.
    const visible=new Set(list.items.map(x=>x.id));
    if(list.tiles)for(const id of Object.keys(list.tiles))if(!visible.has(id))delete list.tiles[id];
    return {...response,body:Buffer.from(JSON.stringify(list))};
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
  for(const [tag,src] of [["70000",old],["candidate",repo]]){
    const classes=join(root,tag+"-classes");await mkdir(classes);
    await java(["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",classes,
      join(src,"android/src/Wire.java"),join(src,"android/src/Gallery.java"),join(repo,"test/V071Quarantine.java")]);
  }
  const invoke=(tag,stage,dir=base)=>java(["-ea","-cp",join(root,tag+"-classes")+":"+jar,
    "cn.dsh.gallery.V071Quarantine",key,endpoint,source,dir,sourceFixture,stage,target,JSON.stringify(metadata.items[0])]);
  const noParts=()=>assert(!seen.some(p=>p.startsWith("/part/")),"reconciliation must not silently redownload ciphertext");
  // Same pairing root, two actual Java versions, each in a fresh process.
  await invoke("70000","seed");
  seen.length=0;partial=true;await invoke("candidate","crash");noParts();
  seen.length=0;await invoke("candidate","partial");noParts();
  partial=false;seen.length=0;await invoke("candidate","restore-crash");noParts();
  partial=true;seen.length=0;await invoke("candidate","partial");noParts();
  partial=false;seen.length=0;await invoke("candidate","restore");noParts();
  // Separate roots keep corruption and legacy tests independent of the
  // primary upgrade fixture.
  const conflictRoot=join(root,"conflict");
  await invoke("70000","seed",conflictRoot);
  partial=true;seen.length=0;await invoke("candidate","conflict",conflictRoot);noParts();
  partial=false;await invoke("candidate","wipe",conflictRoot);
  const tamperRoot=join(root,"tamper");
  await invoke("70000","seed",tamperRoot);
  partial=true;await invoke("candidate","partial",tamperRoot);
  partial=false;seen.length=0;await invoke("candidate","tamper",tamperRoot);noParts();
  await invoke("candidate","wipe",tamperRoot);
  const legacyRoot=join(root,"legacy");
  legacy=true;await invoke("70000","seed",legacyRoot);
  partial=true;await invoke("candidate","partial",legacyRoot);
  partial=false;seen.length=0;await invoke("candidate","legacy",legacyRoot);noParts();
  legacy=false;await invoke("candidate","wipe",legacyRoot);
  const swapRoot=join(root,"swap");
  await invoke("70000","seed",swapRoot);
  // Ctime-only change: same ID and bytes/mtime, different genuine desktop
  // revision. No reuse of older ciphertext as current is allowed.
  await chmod(join(generated,"0003.png"),0o600);
  await pause(1700);seen.length=0;
  await invoke("candidate","replacement");
  await invoke("candidate","replacement",swapRoot);
  assert(seen.some(p=>p.startsWith("/part/"+target+"/")));
  seen.length=0;empty=true;await invoke("candidate","empty");noParts();
  await invoke("candidate","empty",swapRoot);
  empty=false;seen.length=0;await invoke("candidate","restore-new");noParts();
  replayedOld=true;seen.length=0;await invoke("candidate","swap",swapRoot);noParts();
  replayedOld=false;await invoke("candidate","wipe",swapRoot);
  await invoke("candidate","delete");
  await pause(1700);
  seen.length=0;await invoke("candidate","index-lost");noParts();
  await invoke("candidate","wipe");
  console.log("PASS actual old Java seed → candidate partial/empty authoritative indexes → exact revision restoration, crash recovery, tampered metadata refusal, legacy refusal, same-ID replacement safety, explicit delete and re-pair wipe, orphan index-loss preservation");
}finally{
  if(server)await new Promise(r=>server.close(r));
  if(directory)await new Promise(r=>directory.close(r));
  await rm(root,{recursive:true,force:true});
}

// Real production Java Wire/Gallery/OfflineBatch over an authorized synthetic loopback tunnel.
import {mkdtemp,mkdir,rm,readFile,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn,execFileSync} from "node:child_process";
import {createServer} from "node:http";
import {createCipheriv,createHmac,randomBytes,createHash} from "node:crypto";
import assert from "node:assert/strict";
import {library} from "../lib/index.js";
import {encryptedServer} from "../lib/remote.js";
const root=await mkdtemp(join(tmpdir(),"dshgallery-offline-batch-")),repo=resolve(new URL("..",import.meta.url).pathname);
const generated=join(root,"generated"),jobs=join(root,"jobs"),base=join(root,"phone-cache"),classes=join(root,"classes");
const key=randomBytes(16).toString("hex"),jar=resolve(process.env.JSON_JAR||join(repo,"build/test-deps/android-json.jar"));
let server,directory;
const pause=n=>new Promise(r=>setTimeout(r,n));
const listen=s=>new Promise(resolve=>s.listen(0,"127.0.0.1",()=>resolve("http://127.0.0.1:"+s.address().port)));
async function java(args){const proc=spawn("java",args,{stdio:"inherit"});assert.equal(await new Promise((r,j)=>{proc.on("exit",r);proc.on("error",j)}),0)}
try{
  await mkdir(generated);await mkdir(jobs);await mkdir(classes);
  execFileSync("python3",["-c",`from PIL import Image
import os,sys,random
for i in range(216):
    r=random.Random(i)
    side=512 if i>=207 else 56
    im=Image.frombytes("RGB",(side,side),r.randbytes(side*side*3))
    name=os.path.join(sys.argv[1],f"{i:04}.png")
    im.save(name,compress_level=1)
    os.utime(name,(1700000000+i,1700000000+i))
`,generated]);
  const gallery=library({generatedDir:generated,galleryDir:jobs,pythonPath:"python3",thumbSize:56});
  const meta=JSON.parse((await gallery("GET","/list")).body);
  assert.equal(meta.items.length,216);
  const old=new Set(meta.items.filter(x=>x.mtime<1700000207).map(x=>x.id));
  const missing=meta.items.filter(x=>x.mtime>=1700000207).map(x=>x.id);
  const expected={};
  for(const row of meta.items)expected[row.id]=createHash("sha256").update(await readFile(join(generated,String(row.mtime-1700000000).padStart(4,"0")+".png"))).digest("hex");
  const hashes=join(root,"hashes.json");await writeFile(hashes,JSON.stringify(expected));
  let stats={parts:0,oldParts:0,resumes:0,lists:0,priorityStalls:0,committedFirstParts:0};
  let slow=false,changed=false,priorityStall=false;
  const firstMissing=[...missing].sort()[0];
  server=encryptedServer(key,async(method,path,version)=>{
    if(path.startsWith("/part/")){
      const [, ,id,index]=path.split("/");
      stats.parts++;if(old.has(id))stats.oldParts++;
      if(Number(index)>0)stats.resumes++;
      if(id===firstMissing&&Number(index)===0)stats.committedFirstParts++;
      // Simulate a bulk request whose next chunk stalls on the WAN; the
      // foreground reader must take over the exact resumable image promptly.
      if(priorityStall&&id===firstMissing&&Number(index)===1&&stats.priorityStalls++===0)
        await pause(3200);
      else if(slow)await pause(130);
    }
    const response=await gallery(method,path,false,()=>true,version);
    if(path==="/list")stats.lists++;
    if(path==="/list"&&changed){
      const body=JSON.parse(response.body);
      // Omit one target (authenticated but different list); existing encrypted
      // part can be quarantined/restored under the exact original revision.
      // Add a different *non-target* listing identity change instead so the
      // test can directly observe preservation of the in-flight target parts.
      body.items=body.items.filter(row=>row.id!==[...old][0]);
      return {...response,body:Buffer.from(JSON.stringify(body))};
    }
    return response;
  });
  const source=await listen(server);
  const topic="dsg-"+createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/topic").digest("hex").slice(0,40);
  directory=createServer((req,res)=>{
    const route=new URL(req.url,"http://127.0.0.1");
    if(route.pathname.startsWith("/control/")){
      const cmd=route.pathname.slice(9);
      if(cmd==="reset-seen")stats={parts:0,oldParts:0,resumes:0,lists:0,priorityStalls:0,committedFirstParts:0};
      if(cmd==="priority-stall")priorityStall=true;
      if(cmd==="priority-clear")priorityStall=false;
      if(cmd==="slow")slow=true;if(cmd==="fast")slow=false;
      if(cmd==="changed")changed=true;if(cmd==="restored")changed=false;
      return res.end(JSON.stringify(stats));
    }
    if(route.pathname!=="/"+topic+"/json")return res.writeHead(404).end();
    const nonce=randomBytes(12),c=createCipheriv("aes-256-gcm",createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/address").digest(),nonce);
    const body=Buffer.concat([c.update(JSON.stringify({time:Date.now(),url:"https://a.trycloudflare.com"})),c.final()]);
    res.end(JSON.stringify({message:Buffer.concat([nonce,c.getAuthTag(),body]).toString("base64url")})+"\n");
  });
  const endpoint=await listen(directory);
  await java(["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",classes,
    ...["Wire","Gallery","OfflineBatch"].map(x=>join(repo,"android/src/"+x+".java")),join(repo,"test/V072OfflineBatch.java")]);
  await java(["-ea","-cp",classes+":"+jar,"cn.dsh.gallery.V072OfflineBatch",key,endpoint,source,base,hashes]);
}finally{
  server?.close();directory?.close();await rm(root,{recursive:true,force:true});
}

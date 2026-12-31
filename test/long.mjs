// Run after Android test/run.sh. Pass the matching candidate android/ directory.
import {drawing} from "../lib/comfy.js";
import {encryptedServer,newKey} from "../lib/remote.js";
import {createHmac,createCipheriv,randomBytes,createHash} from "node:crypto";
import {createServer} from "node:http";
import {request as post} from "node:http";
import {tmpdir} from "node:os";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {resolve,join,delimiter} from "node:path";
import {spawn} from "node:child_process";
import assert from "node:assert/strict";
const d=await mkdtemp(join(tmpdir(),"prompts-test-")),android=resolve(process.argv[2]||"../android");
const graph={1:{class_type:"CLIPTextEncode",inputs:{text:"text"}},2:{class_type:"CLIPTextEncode",inputs:{text:"default"}},
3:{class_type:"KSampler",inputs:{seed:42,steps:40,cfg:5,sampler_name:"euler",scheduler:"normal",positive:["1",0],negative:["2",0],latent_image:["5",0]}},4:{class_type:"SaveImage",inputs:{}},5:{class_type:"EmptyLatentImage",inputs:{width:864,height:1152,batch_size:1}}};
const config=join(d,"map.json"),template=join(d,"trusted.json");
await writeFile(config,JSON.stringify({turbo:template}));await writeFile(template,JSON.stringify(graph));
const key=newKey(),draw=drawing(config,{},null), seen=[], ops=[];
const server=encryptedServer(key,()=>assert.fail(),async input=>{
  ops.push(input.op);
  return draw(input);
});
const serve=async s=>new Promise(ok=>s.listen(0,"127.0.0.1",()=>ok(s.address().port)));
let lost=0,wireMax=0,first;
const port=await serve(server);
function encrypt(kind,plain){
 const k=createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/"+kind).digest();
 const iv=randomBytes(12),c=createCipheriv("aes-256-gcm",k,iv);
 const data=Buffer.concat([c.update(JSON.stringify(plain)),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),data]);
}
const proxy=createServer(async(req,res)=>{
 if(req.url==="/address"){
   const message=encrypt("address",{url:"https://synthetic.trycloudflare.com",time:Date.now()}).toString("base64url");
   res.end(JSON.stringify({message}));return;
 }
 const chunks=[];for await(const b of req)chunks.push(b);
 const body=Buffer.concat(chunks);
 first??=body;wireMax=Math.max(wireMax,body.length);
 assert(body.length<=12288 && !body.includes("星空"));
 const r=await fetch("http://127.0.0.1:"+port+"/v1",{method:"POST",body});
 const bytes=Buffer.from(await r.arrayBuffer());
 const last=ops.at(-1);
 if((!lost && last==="piece")||(lost===1 && last==="finish")){lost++;res.destroy();return}
 res.writeHead(r.status,{"content-type":"application/octet-stream"});res.end(bytes);
});
const proxyPort=await serve(proxy), native=fetch;
globalThis.fetch=async(url,options)=>{
 if(url=== "http://127.0.0.1:8188/system_stats")return Response.json({});
 if(url==="http://127.0.0.1:8188/object_info/KSampler")return Response.json({KSampler:{input:{required:{sampler_name:[["euler","heun"]],scheduler:[["normal","simple"]]}}}});
 if(url!== "http://127.0.0.1:8188/prompt")return native(url,options);
 seen.push(JSON.parse(options.body).prompt);return Response.json({prompt_id:"synthetic"});
};
function run(args){return new Promise((ok,fail)=>{
 const p=spawn("java",args,{stdio:"inherit"});p.on("error",fail);p.on("exit",n=>n===0?ok():fail(Error("Java exit "+n)));
})}
try{
 const jar=join(android,"build/android-json.jar");
 await run(["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",d,join(android,"src/Wire.java"),join(android,"../test/LongClient.java")]);
 await run(["-ea","-cp",d+delimiter+jar,"cn.dsh.gallery.LongClient",key,String(proxyPort)]);
 assert.equal(wireMax,12288);assert.equal(lost,2);assert.equal(seen.length,6);
 assert.equal(ops.at(-1),"cancel");
 const endpoint="http://127.0.0.1:"+port+"/v1";
 for(const body of [first,Buffer.alloc(12289),Buffer.alloc(12288)])assert.equal((await native(endpoint,{method:"POST",body})).status,404);
 const chunkStatus=await new Promise((ok,fail)=>{
   const q=post(endpoint,{method:"POST"},r=>{r.resume();ok(r.statusCode)});q.on("error",fail);q.write("bad");q.end("framing");
 });
 assert.equal(chunkStatus,404);
 for(const [i,g] of seen.entries()){
   assert.equal(g[3].inputs.seed,0);
   assert.equal(g[2].inputs.text,i<3?"default":"失焦\n反光🌙");
   const positive=g[1].inputs.text;
   assert(positive.startsWith('星空🍊\n Á\t"末'));
   const body={task:(i+1).toString(16).padStart(32,"0"),workflow:"turbo",op:"submit",seed:0,prompt:positive};
   assert.equal(g[5].inputs.width,i<3?864:720);assert.equal(g[5].inputs.height,i<3?1152:1280);assert.equal(g[5].inputs.batch_size,1);
   if(i>=3){body.negative_prompt=g[2].inputs.text;body.width=720;body.height=1280;Object.assign(body,{cfg:2.5,steps:8,sampler_name:"heun",scheduler:"simple"});}
   for(const k of ["cfg","steps","sampler_name","scheduler"])assert.equal(g[3].inputs[k],i<3?graph[3].inputs[k]:body[k]);
   const len=Buffer.byteLength(JSON.stringify(body));
   const prefix='星空🍊\n Á\t"末';
   const extra=len-Buffer.byteLength(JSON.stringify({...body,prompt:prefix}));
   assert(positive===prefix+"天🙂\n".repeat(Math.floor(extra/9))+"a".repeat(extra%9));
   if(i>=3)assert.equal(len,[49152,262144,1048576][i-3]);
 }
 console.log("PASS actual Wire ↔ encryptedServer ↔ mock ComfyUI, exact Unicode/negative/seed/resolution, lost piece and finish replies, single enqueue, replay and unauthenticated framing");
 const send=async(i,expected=200,fn=draw)=>{
   const r=await fn(i);assert.equal(r.status,expected,JSON.parse(r.body).error);return JSON.parse(r.body);
 };
 const task=newKey(), data=Buffer.from(JSON.stringify({op:"submit",task,workflow:"turbo",prompt:"a".repeat(9000)}));
 const offer={op:"begin",task,digest:createHash("sha256").update(data).digest("hex"),size:data.length};
 const {sid}=await send(offer), piece={op:"piece",task,sid,index:0,data:data.subarray(0,8192).toString("base64url")};
 const last={...piece,index:1,data:data.subarray(8192).toString("base64url")},finish={op:"finish",task,sid};
 await send({...offer,size:1048577},400);await send({...offer,size:12},400);
 await send(last,400);await send(finish,400);await send({...piece,sid:newKey()},400);
 await send(piece,400,drawing(config,{},null));await send(piece);await send(piece);
 assert.equal((await send(offer)).next,1);
 await send({...piece,data:Buffer.alloc(8192).toString("base64url")},400);
 await send({...last,data:"a"},400);await send(last);
 await Promise.all([send(finish),send(finish)]);assert.equal(seen.length,7);
 await send({...finish,sid:newKey()},400);
 const old=newKey(),bad=await send({...offer,task:old,size:1});
 const other=newKey(),u=await send({...offer,task:other,size:1});
 await send({...piece,task:other,sid:u.sid,data:"YQ"});
 await send({...finish,task:other,sid:u.sid},400);
 const clock=Date.now;try{
   const now=clock();Date.now=()=>now+301000;
   await send({...piece,task:old,sid:bad.sid},400);
   await send({...piece,task:other,sid:u.sid},400);
   const group=Array.from({length:4},newKey);
   const tickets=await Promise.all(group.map(task=>send({...offer,task})));
   await send({...offer,task:newKey()},400);
   Date.now=()=>now+602000;
   await send({...piece,task:group[0],sid:tickets[0].sid},400);
   for(let i=0;i<513;i++)await draw({...offer,size:0});
   assert.match((await send({...offer,task:newKey()},400)).error,/频繁/);
 }finally{Date.now=clock}
 assert.equal(seen.length,7);
 console.log("PASS session/task binding, conflicts, ordering, integrity, idempotency, resumption, expiry, concurrency and token bucket");
}finally{globalThis.fetch=native;server.close();proxy.close();await rm(d,{recursive:true,force:true})}

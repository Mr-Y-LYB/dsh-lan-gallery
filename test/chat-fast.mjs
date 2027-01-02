import assert from "node:assert/strict";
import {randomBytes,createHmac,createHash,createCipheriv,createDecipheriv} from "node:crypto";
import {createServer,request as httpRequest} from "node:http";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve,join,delimiter} from "node:path";
import {pathToFileURL} from "node:url";
import {spawn} from "node:child_process";
import {encryptedServer,newKey} from "../lib/remote.js";
import {nativeRemote} from "../lib/native-remote.js";
import {deviceTrust} from "../lib/device-trust.js";
import {deviceChatRoute} from "../lib/device-access.js";

const root=resolve(new URL("..",import.meta.url).pathname);
const android=resolve(process.argv[2]||join(root,"android"));
const jar=resolve(process.env.JSON_JAR||join(android,"build/android-json.jar"));
const oldRoot=process.env.CHAT_FAST_LEGACY_ROOT&&resolve(process.env.CHAT_FAST_LEGACY_ROOT);
const temp=await mkdtemp(join(tmpdir(),"chat-fast-"));
const delay=ms=>new Promise(ok=>setTimeout(ok,ms)), RTT=100;
const FAST=128*1024;
const session="fixture-session", proof="a".repeat(64), text="  跨网测试 🌿：保留原文和参考图，检查回执。  ";
const listen=server=>new Promise(ok=>server.listen(0,"127.0.0.1",()=>ok(server.address().port)));
const run=(command,args)=>new Promise((ok,fail)=>{
 const p=spawn(command,args,{stdio:["ignore","pipe","inherit"]});let output="";
 p.stdout.on("data",b=>{output+=b;process.stdout.write(b)});
 p.on("error",fail);p.on("exit",n=>n===0?ok(output):fail(Error(command+" exit "+n)));
});
const callClass=join(root,"test/ChatFastClient.java");
const cryptKey=(key,purpose)=>createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/"+purpose).digest();
function encrypt(key,purpose,plain){
 const iv=randomBytes(12), c=createCipheriv("aes-256-gcm",cryptKey(key,purpose),iv);
 const data=Buffer.concat([c.update(JSON.stringify(plain)),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),data]);
}
function decode(key,purpose,body){
 const c=createDecipheriv("aes-256-gcm",cryptKey(key,purpose),body.subarray(0,12));c.setAuthTag(body.subarray(12,28));
 return Buffer.concat([c.update(body.subarray(28)),c.final()]);
}
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
function admission(key,id,time,body){
 const digest=sha(body),mac=createHmac("sha256",cryptKey(key,"chat-upload-admission/v1"))
   .update("POST /v1 /chat piece."+id+"."+time+"."+body.length+"."+digest).digest("hex");
 return id+"."+time+"."+digest+"."+mac;
}
function fixtureHost(){
 const events=[],dispatch=[],row={header:{id:session,cwd:"/tmp/synthetic"},formatStatus:"current",title:"原生会话"};
 let policy;
 const host={
  on(){return()=>{}},sessionController:{list(){},events(){},state(){},prompt(){}},
  remoteAccess:{registerPolicy(kind,p){assert.equal(kind,"dshgallery-device");policy=p;return()=>{}},invalidate(){}},
  connection:{createPeer({principal,interactions}){assert.equal(interactions,"none");return {principal,interactions,async dispose(){}}}},
  sessionQuery:{async listSessions(){return [row]}},
  workspaceRegistry:{archivedSessionIds:[],list(){return [{id:"fixture",title:"Fixture",sessionIds:[session]}]}},
  typertGateway:{async invoke({namespace,method,args,peer}){
   const action=namespace+"/"+method,id=args.request?.sessionId||args.request?.address?.sessionId;
   const bindings=policy.bindings(peer.principal);
   assert(bindings.some(b=>b.role.actions.includes(action)&&(!id||b.resource.id===id)),action+" denied");
   if(action==="session/list")return {items:[{sessionId:session,blank:false,running:false,agentAvailable:true,updatedAt:123,projections:{values:{title:row.title}}}]};
   if(action==="session/state")return {running:false,active:true,cursor:events.length-1,pendingInput:[]};
   if(action==="session/events")return {records:events.map(event=>({type:"event",event})),cursor:events.length-1};
   if(action==="session/projections")return {values:{title:row.title,sessionListMetadata:{blank:false}}};
   if(action==="session/prompt"){
    const {request}=args;assert.equal(request.sessionId,session);assert.equal(request.mode,"queue");
    assert(!dispatch.some(x=>x.requestId===request.requestId),"duplicate native dispatch");
    dispatch.push(request);events.push({seq:events.length,type:"user/message",data:{source:{kind:"user"},content:request.content}});
    return {accepted:true};
   }
   throw Error("unexpected "+action);
  }}
 };
 return {host,events,dispatch};
}
let oldServer=null,oldNative=null;
if(oldRoot){
 oldServer=(await import(pathToFileURL(join(oldRoot,"lib/remote.js")))).encryptedServer;
 oldNative=(await import(pathToFileURL(join(oldRoot,"lib/native-remote.js")))).nativeRemote;
}
const classes=join(temp,"classes"),legacyClasses=join(temp,"legacy");
await run("java",["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",classes,join(android,"src/Wire.java"),callClass]);
if(oldRoot)await run("java",["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",legacyClasses,join(oldRoot,"android/src/Wire.java"),callClass]);

async function trial(mode){
 const key=newKey(),f=fixtureHost(),useOld=mode==="legacy"&&!!oldServer;
 const adapter=(useOld?oldNative:nativeRemote)(f.host,{trusted:id=>trust.allowed(id)});
 const trust=deviceTrust({file:join(temp,mode+"-trust.json"),pairing:()=>key,onRevoke:id=>adapter.revoke(id)});
 trust.approve(trust.observe(proof).id);
 const logs=[],rejected=[],largePackets=[];
 let dropPiece=false,dropFinish=false,fallbackLoss=0;
 const route=async input=>{
  // If a baseline checkout is not available (ordinary CI), emulate an old
  // desktop's exact 8 KiB negotiation. The current adapter still verifies
  // the original scope, digest, and receipts.
  if(mode==="legacy"&&!useOld&&input.op==="begin")delete input.part;
  return deviceChatRoute(input,{valid:()=>true,trust,native:()=>adapter,legacy:()=>null});
 };
 const server=(useOld?oldServer:encryptedServer)(key,()=>assert.fail("gallery path"),undefined,route);
 const port=await listen(server),endpoint="http://127.0.0.1:"+port+"/v1";
 const proxy=createServer(async(req,res)=>{
  if(req.url==="/address"){
   res.end(JSON.stringify({message:encrypt(key,"address",{url:"https://fixture.trycloudflare.com",backup:"https://backup.trycloudflare.com",time:Date.now()}).toString("base64url")}));
   return;
  }
  const chunks=[];for await(const c of req)chunks.push(c);
  const body=Buffer.concat(chunks),auth=req.headers["x-dsh-chat-upload"];
  const clear=JSON.parse(decode(key,"request",body)),op=clear.input.op;
  assert.equal(clear.input.deviceProof,proof);
  assert(!body.includes(proof)&&!body.includes("跨网测试")&&!body.includes("deviceProof"));
  if(body.length>12288){
   assert.equal(mode,"fast");
   assert.equal(op,"piece");assert.equal(auth,admission(key,clear.id,clear.time,body));
   assert(body.length<=192*1024);largePackets.push({body,auth,clear});
  }else assert.equal(auth,undefined);
  logs.push({task:clear.input.task,op,index:clear.input.index,part:clear.input.part,large:body.length>12288,bytes:body.length});
  await delay(RTT);
  const r=await fetch(endpoint,{method:"POST",headers:auth?{"x-dsh-chat-upload":auth}:{},body});
  const data=Buffer.from(await r.arrayBuffer());
  assert.equal(r.status,200,"transport response");
  if(mode==="fast"&&clear.input.task==="c".repeat(32)&&op==="piece"&&clear.input.index===1&&!dropPiece){
   dropPiece=true;res.destroy();return;
  }
  if(mode==="fast"&&clear.input.task==="e".repeat(32)&&op==="piece"&&clear.input.index===1&&auth&&fallbackLoss<2){
   fallbackLoss++;res.destroy();return;
  }
  if(mode==="fast"&&clear.input.task==="d".repeat(32)&&op==="finish"&&!dropFinish){
   dropFinish=true;res.destroy();return;
  }
  res.writeHead(r.status,{"content-type":"application/octet-stream"});res.end(data);
 });
 const proxyPort=await listen(proxy);
 try{
  const output=await run("java",["-ea","-cp",(mode==="oldphone"?legacyClasses:classes)+delimiter+jar,"cn.dsh.gallery.ChatFastClient",key,String(proxyPort),mode]);
  const elapsed=Number(output.match(/BENCH \w+ (\d+)ms/)[1]);
  const benchmark=logs.filter(l=>l.task==="b".repeat(32)),pieces=benchmark.filter(l=>l.op==="piece");
  assert.equal(benchmark.filter(l=>l.op==="finish").length,1);
  assert.equal(f.dispatch.length,mode==="fast"?4:1);
  const image=f.dispatch[0].content[1].data;
  for(const {content} of f.dispatch){
   assert.equal(content[0].text,text);
   assert.equal(content[1].mediaType,"image/jpeg");
   assert.equal(content[1].data,image);
   assert.equal(Buffer.from(content[1].data,"base64").length,512*1024);
  }
  if(mode==="fast"){
   assert(dropPiece&&dropFinish&&fallbackLoss===2);
   const fallback=logs.filter(l=>l.task==="e".repeat(32));
   assert.deepEqual(fallback.filter(l=>l.op==="begin").map(l=>l.part),[FAST,8192]);
   assert.equal(fallback.filter(l=>l.op==="piece"&&l.large&&l.index===1).length,2);
   assert.equal(fallback.find(l=>l.op==="piece"&&!l.large).index,32,"already authenticated large pieces survive downgrade");
   assert.equal(fallback.filter(l=>l.op==="finish").length,1);
   assert(largePackets.length>0);
   const resumed=logs.filter(l=>l.task==="c".repeat(32));
   assert.equal(resumed.filter(l=>l.op==="begin").length,2);
   assert.equal(resumed.filter(l=>l.op==="piece"&&l.index===0).length,1);
   assert.equal(resumed.filter(l=>l.op==="piece"&&l.index===1).length,2);
   const finish=logs.filter(l=>l.task==="d".repeat(32)&&l.op==="finish");
   // One intentional user retry follows the receipt. The transport must
   // not itself retry finish, even after the synthetic response was lost.
   assert.equal(finish.length,2);
   const sent=largePackets[0],before=f.dispatch.length;
   const direct=(body,auth)=>fetch(endpoint,{method:"POST",body,headers:auth?{"x-dsh-chat-upload":auth}:{}});
   const fresh=()=>randomBytes(16).toString("hex"), now=Date.now();
   const make=(input,extra={})=>{
    const packet={id:fresh(),time:now,method:"POST",path:"/chat",input,...extra};
    const body=encrypt(key,"request",packet);return {body,auth:admission(key,packet.id,packet.time,body)};
   };
   // No proof / bogus proof / replay of exact admitted ID.
   for(const auth of [undefined,"not-auth",sent.auth]){
    const v=await direct(sent.body,auth);rejected.push(v.status);await v.arrayBuffer();
   }
   // A valid admission for any other operation or route cannot invoke it.
   const wrong=make({...sent.clear.input,op:"submit"});
   const badRoute=make(sent.clear.input,{path:"/draw"});
   const stale=make(sent.clear.input,{time:now-121000});
   const tooBig=make({...sent.clear.input,data:"a".repeat(200*1024)});
   const changed=make(sent.clear.input),changedBytes=Buffer.from(changed.body);changedBytes[40]^=1;
   for(const a of [wrong,badRoute,stale,tooBig,{body:changedBytes,auth:changed.auth}]){
    const v=await direct(a.body,a.auth);rejected.push(v.status);await v.arrayBuffer();
   }
   assert(rejected.every(x=>x===404),JSON.stringify(rejected));
   // Even a pair-key holder with a valid admission cannot bypass explicit
   // device trust or session-grant authorization after decryption.
   for(const input of [{...sent.clear.input,deviceProof:"z".repeat(64)},{...sent.clear.input,grant:fresh()}]){
    const a=make(input),v=await direct(a.body,a.auth),raw=Buffer.from(await v.arrayBuffer());
    assert.equal(v.status,200);const id=a.auth.split(".")[0],p=decode(key,"reply/"+id,raw),head=JSON.parse(p.subarray(0,p.indexOf(10)));
    assert(head.status===403||head.status===409);
   }
   assert.equal(f.dispatch.length,before);
   // Open headers without a body: unauthenticated large requests get an
   // immediate rejection (they need not upload a single byte), and the
   // four admission slots don't block an ordinary encrypted ping.
   const held=[];
   const headersOnly=(body,auth)=>new Promise((resolve,reject)=>{
    const req=httpRequest(endpoint,{method:"POST",headers:{"content-length":body.length,...(auth?{"x-dsh-chat-upload":auth}:{})}},res=>{
     res.resume();resolve(res.statusCode);req.destroy();
    });
    req.on("error",reject);req.setTimeout(1500,()=>req.destroy(Error("rejection awaited body")));req.flushHeaders();
   });
   assert.equal(await headersOnly(sent.body,null),404);
   try{
    for(let i=0;i<4;i++){
     const a=make(sent.clear.input),req=httpRequest(endpoint,{method:"POST",headers:{"content-length":a.body.length,"x-dsh-chat-upload":a.auth}});
     req.on("error",()=>{});req.flushHeaders();held.push(req);
    }
    await delay(100);
    const fifth=make(sent.clear.input);
    assert.equal(await headersOnly(fifth.body,fifth.auth),404,"bounded authenticated readers");
    const p=encrypt(key,"request",{id:fresh(),time:Date.now(),method:"POST",path:"/chat",input:{op:"ping",deviceProof:proof}});
    const ping=await direct(p,null);assert.equal(ping.status,200);await ping.arrayBuffer();
   }finally{for(const req of held)req.destroy();}
   console.log("PASS immediate pre-body refusal and four-reader bound with ordinary ping available");
   console.log("PASS pre-body auth (missing/wrong/replayed/stale/mutated/oversize/non-piece rejected), device/session scope retained");
  }
  console.log(mode+" "+pieces.length+" acknowledged pieces; "+elapsed+" ms at synthetic "+RTT+" ms RTT; max envelope "+Math.max(...benchmark.map(x=>x.bytes))+" B");
  return {elapsed,pieces:pieces.length,imageHash:sha(Buffer.from(image,"base64"))};
 }finally{await new Promise(ok=>proxy.close(ok));await new Promise(ok=>server.close(ok));adapter.dispose()}
}
try{
 const legacy=await trial("legacy"),fast=await trial("fast");
 assert.equal(legacy.imageHash,fast.imageHash);
 assert(fast.pieces*10<legacy.pieces,"round trips should fall by over 10x");
 assert(fast.elapsed<legacy.elapsed/3,"latency test should show at least 3x speedup");
 if(oldRoot){
  const oldphone=await trial("oldphone");
  assert.equal(oldphone.imageHash,fast.imageHash);assert.equal(oldphone.pieces,legacy.pieces);
 }
 console.log("PASS exact text/reference bytes, old-desktop negotiation, latency benchmark and no duplicate native sends.");
}finally{await rm(temp,{recursive:true,force:true})}

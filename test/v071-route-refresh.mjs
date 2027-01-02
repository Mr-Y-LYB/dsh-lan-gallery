// End-to-end production Java Wire and Node phone, with disposable synthetic
// loopback servers standing in for the already-permitted two HTTPS routes.
// No external endpoints, actual device, VPN manipulation or credentials.
import {mkdtemp,mkdir,rm,writeFile,readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {createHmac,createCipheriv,createDecipheriv,randomBytes,createHash} from "node:crypto";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn,execFileSync} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import {encryptedServer,newKey,phone} from "../lib/remote.js";
const key=newKey(),repo=resolve(new URL("..",import.meta.url).pathname),work=await mkdtemp(join(tmpdir(),"gallery-route-fixture-"));
const jar=resolve(process.env.JSON_JAR||join(repo,"build/test-deps/android-json.jar"));
assert.equal(createHash("sha256").update(await readFile(jar)).digest("hex"),"dfb7bae2f404cfe0b72b4d23944698cb716b7665171812a0a4d0f5926c0fac79");
const realFetch=globalThis.fetch;
let state;
const fresh=()=>({announcements:0,routeRequests:0,last:"",blocked:new Set(),blockedDiscovery:false,delay:0,shortExpiry:false,dropSubmit:false,submitRequests:0,dispatches:0,jobs:new Set()});
state=fresh();
const derive=p=>createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/"+p).digest();
function seal(p,data){const iv=randomBytes(12),c=createCipheriv("aes-256-gcm",derive(p),iv);const bytes=Buffer.concat([c.update(data),c.final()]);return Buffer.concat([iv,c.getAuthTag(),bytes]);}
function open(p,data){const c=createDecipheriv("aes-256-gcm",derive(p),data.subarray(0,12));c.setAuthTag(data.subarray(12,28));return Buffer.concat([c.update(data.subarray(28)),c.final()]);}
const result=obj=>({status:200,type:"application/json",body:Buffer.from(JSON.stringify(obj))});
const native=encryptedServer(key,()=>result({ok:true}),async input=>{
  if(input.op==="submit"){state.submitRequests++;if(!state.jobs.has(input.task)){state.jobs.add(input.task);state.dispatches++;}return result({state:"accepted"});}
  if(input.op==="ping")return result({state:"online"});
  return result({state:"running"});
});
const listen=async s=>{await new Promise(r=>s.listen(0,"127.0.0.1",r));return "http://127.0.0.1:"+s.address().port;};
const endpoint=await listen(native);
const proxy=createServer(async(req,res)=>{
  try{
    const path=req.url.split("?")[0];
    if(path.startsWith("/fixture/")){
      const op=path.slice(9);if(op==="reset")state=fresh();
      else if(op==="delay")state.delay=750;
      else if(op==="immediate")state.delay=0;
      else if(op==="block-discovery")state.blockedDiscovery=true;
      else if(op==="allow-discovery")state.blockedDiscovery=false;
      else if(op==="short-expiry")state.shortExpiry=true;
      else if(op==="drop-submit")state.dropSubmit=true;
      else if(op.startsWith("unblock-"))state.blocked.delete(op.slice(8));
      else if(op.startsWith("block-"))state.blocked.add(op.slice(6));
      res.end(JSON.stringify({...state,blocked:[...state.blocked],jobs:state.jobs.size}));return;
    }
    if(path==="/address"){
      const S=state;S.announcements++;const blocked=S.blockedDiscovery;
      await delay(S.delay);
      if(blocked){res.writeHead(503).end();return;}
      const time=Date.now()-(S.shortExpiry?12*3600000-1200:0);
      res.end(JSON.stringify({message:seal("address",Buffer.from(JSON.stringify({url:"https://a.trycloudflare.com",backup:"https://b.free.pinggy.net",time}))).toString("base64url")}));return;
    }
    const lane=path.startsWith("/primary/")?"primary":path.startsWith("/backup/")?"backup":"";
    assert(lane);state.routeRequests++;
    if(state.blocked.has(lane)){res.writeHead(503).end();return;}
    const chunks=[];for await(const part of req)chunks.push(part);
    const body=Buffer.concat(chunks),input=JSON.parse(open("request",body));
    state.last=lane;
    const r=await realFetch(endpoint+"/v1",{method:"POST",body});
    const bytes=Buffer.from(await r.arrayBuffer());
    if(input.input?.op==="submit"&&state.dropSubmit){state.dropSubmit=false;res.destroy();return;}
    res.writeHead(r.status,{"content-type":r.headers.get("content-type")||"application/octet-stream"});res.end(bytes);
  }catch(e){console.error("fixture failure",e.message);res.writeHead(500).end();}
});
const base=await listen(proxy);
const metrics={};
async function runJava(label,src){
  const built=join(work,label);await mkdir(built);
  const args=["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",built,src,join(repo,"test/V071RouteClient.java")];
  execFileSync("java",args,{stdio:"inherit"});
  const p=spawn("java",["-ea","-cp",built+":"+jar,"cn.dsh.gallery.V071RouteClient",key,base,label],{stdio:["ignore","pipe","inherit"]});
  let out="";p.stdout.on("data",x=>{out+=x;process.stdout.write(x)});
  const code=await new Promise((ok,fail)=>{p.on("error",fail);p.on("exit",ok)});
  assert.equal(code,0,label);
  const m=out.match(/METRICS (\w+) refresh=(\d+) unavailable_refresh=(\d+),(\d+) announcements=(\d+) retained=(\w+) dispatches=(\d+)/);
  assert(m);metrics[label]=m.slice(2,6).map(Number);
}
const fixture=x=>realFetch(base+"/fixture/"+x).then(r=>r.json());
try{
  // Baseline is the exact previous official signed source, or a caller-supplied
  // available prior revision for this loopback A/B test only.
  if(process.env.ROUTE_BASELINE){
    assert(/^[a-f0-9]{40}$/.test(process.env.ROUTE_BASELINE));
    const prior=join(work,"Wire.java");await writeFile(prior,execFileSync("git",["show",process.env.ROUTE_BASELINE+":android/src/Wire.java"],{cwd:repo}));
    await runJava("baseline",prior);
  }
  await runJava("candidate",join(repo,"android/src/Wire.java"));
  if(metrics.baseline){
    assert(metrics.baseline[0]>metrics.candidate[0]+400,JSON.stringify(metrics));
    assert(metrics.baseline[1]>metrics.candidate[1]+400,JSON.stringify(metrics));
    assert(metrics.baseline[2]>metrics.candidate[2]+400,JSON.stringify(metrics));
  }
  // Actual Node client with identical transport and real encrypted server.
  globalThis.fetch=async(url,options)=>{
    const target=String(url);
    const path=target.startsWith("https://ntfy.sh/")?"/address":
      target==="https://a.trycloudflare.com/v1"?"/primary/v1":
      target==="https://b.free.pinggy.net/v1"?"/backup/v1":null;
    assert(path,"unexpected network destination");return realFetch(base+path,options);
  };
  await fixture("reset");
  const send=phone(key);const draw=(op,task="2".repeat(32))=>send("POST","/draw",undefined,undefined,true,{op,task});
  await send("GET","/meta");await fixture("block-primary");
  assert.equal(JSON.parse((await draw("status")).body).state,"running");
  assert.equal((await fixture("stats")).last,"backup");
  await fixture("unblock-primary");await fixture("delay");
  // Advance policy clock only for periodic refresh, not the actual server timing.
  const clock=Date.now;let advance=60001;Date.now=()=>clock()+advance;
  try{await send("GET","/feed");await delay(900);await draw("ping");
    assert.equal((await fixture("stats")).last,"backup");
  }finally{Date.now=clock;}
  await fixture("reset");await fixture("short-expiry");
  const old=phone(key);await old("GET","/meta");await delay(1550);await fixture("block-discovery");
  const before=(await fixture("stats")).routeRequests;
  await assert.rejects(old("GET","/meta"));
  assert.equal((await fixture("stats")).routeRequests,before);
  console.log("PASS Node renewal retains authenticated backup and expired route fails closed; synthetic Java A/B:",JSON.stringify(metrics));
}finally{globalThis.fetch=realFetch;proxy.close();native.close();await rm(work,{recursive:true,force:true});}

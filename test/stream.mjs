import {apply} from "../lib/index.js";
import {encryptedServer,newKey,PART_SIZE} from "../lib/remote.js";
import {createCipheriv,createHmac,randomBytes} from "node:crypto";
import {createServer} from "node:http";
import {mkdtemp,mkdir,writeFile,rm} from "node:fs/promises";
import {homedir,tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";

// 独立的手机引擎目录，模拟地址发现。所有原图和请求都留在本机。
const root=await mkdtemp(join(tmpdir(),"gallery-stream-"));
const home=process.platform==="win32"?"USERPROFILE":"HOME", prev=process.env[home];
process.env[home]=root;
assert.equal(homedir(),root);
const key=newKey();
const secret=createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/address").digest();
let url="https://fixture.trycloudflare.com",backup;
function announcement(){
  const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",secret,nonce);
  const address=Buffer.concat([cipher.update(JSON.stringify({url,backup,time:Date.now()})),cipher.final()]);
  const message=Buffer.concat([nonce,cipher.getAuthTag(),address]).toString("base64url");
  return new Response(JSON.stringify({message}));
}
const raw=[randomBytes(4*PART_SIZE+701),randomBytes(33*PART_SIZE),randomBytes(3*PART_SIZE)];
const items=raw.map(data=>({id:newKey(),bytes:data.length}));
let broken=false,requests=0,discoveries=0,failList=false,failStream=0;
const reads=[];
const source=encryptedServer(key,async(method,path)=>{
  if(path==="/feed"||path==="/list")return {status:200,type:"application/json",body:Buffer.from(JSON.stringify({items,tiles:{}}))};
  const [,kind,id,index]=path.split("/");
  assert.equal(kind,"part");
  const i=items.findIndex(item=>item.id===id);
  if(i===2 && index==="1" && !broken){
    broken=true;
    await wait(100);
    return {status:409};
  }
  reads.push([i,+index]);
  return {status:200,type:"image/png",size:raw[i].length,body:raw[i].subarray(index*PART_SIZE,(+index+1)*PART_SIZE)};
});
const listen=s=>new Promise(r=>s.listen(0,"127.0.0.1",()=>r("http://127.0.0.1:"+s.address().port)));
const nativeFetch=globalThis.fetch;
const local=await listen(source);
globalThis.fetch=(path,options)=>{
  if(path.startsWith("https://ntfy.sh/")){
    discoveries++;
    if(failList)throw Error("地址服务不可用");
    return announcement();
  }
  if(path!==url+"/v1" && path!==backup+"/v1")throw new DOMException("旧地址已失效","TimeoutError");
  requests++;
  if(failList)throw new DOMException("刷新超时","TimeoutError");
  if(failStream){failStream--;return new Response(null,{status:502})}
  return nativeFetch(local+"/v1",options);
};
let close,web;
try{
  await mkdir(join(root,".dsh"));
  await writeFile(join(root,".dsh","lan-gallery-device.json"),JSON.stringify({key}));
  apply({effect(fn){close=fn()},inject(deps,fn){if(!deps.includes("webServer"))return;fn({effect:f=>f(),webServer:{register(route){web=createServer(route.handler)}}})}},{role:"bridge"});
  const base=await listen(web)+"/api/lan-gallery";
  const get=path=>nativeFetch(base+path,{headers:{"x-gallery-stream":"1"}});
  assert.equal((await (await get("/feed")).json()).items.length,3);
  failList=true;
  assert.equal((await get("/list")).status,502);
  failList=false;
  for(const i of [0,1,2,2]){
    const {id}=items[i];
    const start=requests;
    const progress=Buffer.from(await (await get("/part/"+id+"/0")).arrayBuffer());
    assert.equal(progress.at(-1),100);
    const actual=Buffer.from(await (await get("/i/"+id)).arrayBuffer());
    assert(raw[i].equals(actual));
    assert.equal(requests-start,i===0?1:i===1?2:progress.length===1?0:2);
    assert.equal(reads.filter(([file,n])=>file===i&&n===0).length,1);
    assert.equal(discoveries,i===2?3:2,"单次刷新超时不废弃原地址，传输中断后检查新地址");
  }
  console.log("PASS 加密流、跨批次、断线自动续传、原图逐字节校验和再次打开零请求");
  url="https://second.free.pinggy.net";
  raw.unshift(randomBytes(1683229));
  items.unshift({id:newKey(),bytes:raw[0].length});
  assert.equal((await (await get("/list")).json()).items[0].id,items[0].id);
  assert.equal((await (await get("/recent")).json()).saved.length,3);
  failStream=1;
  const before=requests;
  const part="/part/"+items[0].id+"/0";
  assert.equal(Buffer.from(await (await get(part)).arrayBuffer()).at(-1),100);
  assert.equal(requests-before,3,"首片补齐后恢复批量传输");
  assert(raw[0].equals(Buffer.from(await (await get("/i/"+items[0].id)).arrayBuffer())));
  console.log("PASS 地址切换、同步新图、首包 502 自动切换独立分片并还原原图");
  raw.unshift(randomBytes(4585128));
  items.unshift({id:newKey(),bytes:raw[0].length});
  await get("/list");
  failStream=2;
  const stamp=requests;
  const done=await get("/part/"+items[0].id+"/0");
  assert.equal(Buffer.from(await done.arrayBuffer()).at(-1),100);
  assert.equal(requests-stamp,3);
  assert(raw[0].equals(Buffer.from(await (await get("/i/"+items[0].id)).arrayBuffer())));
  console.log("PASS 4.59 MB 原图连续两次网关错误自动恢复，内容逐字节一致");
  url="https://new.trycloudflare.com";
  backup="https://spare.free.pinggy.net";
  raw.unshift(randomBytes(4711480));
  items.unshift({id:newKey(),bytes:raw[0].length});
  await get("/list");
  const seen=discoveries;
  const routed=[];
  const relay=globalThis.fetch;
  globalThis.fetch=(path,options)=>{
    routed.push(path);
    if(path===url+"/v1")throw new DOMException("首线路无响应","TimeoutError");
    return relay(path,options);
  };
  const loaded=await get("/part/"+items[0].id+"/0");
  assert.equal(Buffer.from(await loaded.arrayBuffer()).at(-1),100);
  assert.deepEqual(routed,[url+"/v1",backup+"/v1",backup+"/v1"]);
  assert.deepEqual(reads.filter(([i])=>i===0).slice(-18).map(([,n])=>n),Array.from({length:18},(_,n)=>n));
  assert.equal(discoveries,seen);
  assert(raw[0].equals(Buffer.from(await (await get("/i/"+items[0].id)).arrayBuffer())));
  console.log("PASS 主线路超时，直接切到已验证备用地址，原图逐字节一致");
  globalThis.fetch=relay;
  raw.unshift(randomBytes(101*PART_SIZE));
  items.unshift({id:newKey(),bytes:raw[0].length});
  await get("/list");
  const large=Buffer.from(await (await get("/part/"+items[0].id+"/0")).arrayBuffer());
  assert(!large.includes(0),"不足 1% 的进度不能与中断标志混淆");
  assert.equal(large.at(-1),100);
  assert(raw[0].equals(Buffer.from(await (await get("/i/"+items[0].id)).arrayBuffer())));
  console.log("PASS 超过 25 MiB 的原图进度有效且内容一致");
}finally{
  globalThis.fetch=nativeFetch;
  process.env[home]=prev;
  close?.();web?.close();source.close();
  await rm(root,{recursive:true});
}

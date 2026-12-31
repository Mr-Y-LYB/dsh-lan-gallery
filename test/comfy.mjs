import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createCipheriv,createHmac,randomBytes} from "node:crypto";
import {drawing} from "../lib/comfy.js";
import {encryptedServer,newKey,drawClient} from "../lib/remote.js";

const dir=await mkdtemp(join(tmpdir(),"go-comfy-"));
const file=join(dir,"api.json"), config=join(dir,"config.json");
const node=(class_type,inputs)=>({class_type,inputs});
const graph={1:node("CLIPTextEncode",{text:"before"}),2:node("KSampler",{seed:7,steps:8}),
  3:node("KSampler",{seed:8,steps:4}),4:node("SaveImage",{filename_prefix:"kept"})};
await writeFile(file,JSON.stringify(graph));
await writeFile(config,JSON.stringify({turbo:file}));
const key=newKey(),task=newKey();
const url="https://fixture.trycloudflare.com";
let socket,clientId,running=false;
class Events {
  constructor(url){
    socket=this;
    const parsed=new URL(url);
    assert.equal(parsed.origin,"ws://127.0.0.1:8188");
    clientId=parsed.searchParams.get("clientId");
    this.readyState=1;
  }
  close(){}
  emit(type,prompt_id,fields={}){
    this.onmessage({data:JSON.stringify({type,data:{prompt_id,node:"2",...fields}})});
  }
}
const server=encryptedServer(key,()=>assert.fail("unexpected gallery call"),drawing(config,{},Events));
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const address="http://127.0.0.1:"+server.address().port;
const native=fetch;
let count=0,lost=true,expected="青色茶杯";
globalThis.fetch=async(path,options)=>{
  if(path.startsWith("https://ntfy.sh/")){
    const secret=createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/address").digest();
    const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",secret,nonce);
    const data=Buffer.concat([cipher.update(JSON.stringify({url,time:Date.now()})),cipher.final()]);
    const message=Buffer.concat([nonce,cipher.getAuthTag(),data]).toString("base64url");
    return Response.json({message});
  }
  if(path===url+"/v1"){
    assert(!options.body.includes("青色茶杯"));
    const result=await native(address+"/v1",options);
    if(lost){lost=false;await result.body.cancel();throw Error("simulated lost reply")}
    return result;
  }
  if(path==="http://127.0.0.1:8188/prompt"){
    count++;
    const {prompt,client_id}=JSON.parse(options.body);
    assert.equal(client_id,clientId);
    assert.equal(prompt[1].inputs.text,expected);
    if(prompt[5])assert.equal(prompt[5].inputs.text,"不要改动");
    assert.deepEqual(prompt[2].inputs,{...graph[2].inputs,seed:0});
    assert.deepEqual(prompt[3].inputs,{...graph[3].inputs,seed:1});
    assert.equal(prompt[4].class_type,graph[4].class_type);
    assert.match(prompt[4].inputs.filename_prefix,/^kept__dsh_[a-f0-9]{32}$/);
    return Response.json({prompt_id:"example"+count});
  }
  if(path.endsWith("/system_stats"))return Response.json({});
  if(path.includes("/history/example"))return Response.json({});
  if(path.endsWith("/queue"))return Response.json(running?{queue_pending:[],queue_running:[[1,"example1"],[2,"example2"]]}:{queue_pending:[[1,"example1"]],queue_running:[]});
  assert.fail("unexpected URL");
};
try{
  const request=drawClient(key);
  const input={op:"submit",task,workflow:"turbo",prompt:"青色茶杯",seed:0};
  assert.equal((await request(input)).state,"accepted");
  assert.deepEqual(await request({op:"status",task}),{state:"queued",position:1});
  await assert.rejects(request({...input,task:newKey(),workflow:"../api.json"}),/未配置/);
  await assert.rejects(request({...input,task:newKey(),seed:-1}),/种子/);
  await assert.rejects(request({...input,task:newKey(),prompt:" "}),/提示词/);
  await assert.rejects(request({op:"original",task:newKey()}),/已过期/);
  assert.equal(count,1);
  assert.deepEqual(await request({op:"ping"}),{state:"online"});
  const list=()=>request({op:"ping",catalog:true});
  await writeFile(config,JSON.stringify({}));
  assert.deepEqual((await list()).workflows,[]);
  graph[5]=node("CLIPTextEncode",{text:"不要改动"});
  for(const i of [2,3]){
    graph[i].inputs.positive=["1",0];
    graph[i].inputs.negative=["5",0];
  }
  await writeFile(file,JSON.stringify(graph));
  await writeFile(config,JSON.stringify({"漫画插画":file,bad:join(dir,"absent.json"),"/hidden":file}));
  const data=await list();
  assert.equal(data.unavailable,2);
  assert.equal(data.workflows.length,1);
  assert.equal(data.workflows[0].label,"漫画插画");
  assert(!JSON.stringify(data).includes(dir));
  assert.equal(count,1);
  const dynamic={...input,workflow:data.workflows[0].id,task:newKey()};
  expected="山水🙂".repeat(750)+" END";
  await request({...dynamic,prompt:expected});
  assert.equal(count,2);
  await writeFile(config,JSON.stringify({}));
  await assert.rejects(request({...dynamic,task:newKey()}),/未配置/);
  assert.equal(count,2);
  assert.equal(data.progress,1);
  running=true;
  const status=(id=task)=>request({op:"status",task:id});
  const step=(id,value,max=10)=>socket.emit("progress",id,{value,max});
  step(undefined,7);step("other-client",7);step("example1",22);
  assert.deepEqual(await status(),{state:"running"});
  step("example1",1);step("example2",6,8);
  assert.equal((await status()).eta,undefined);
  await new Promise(ok=>setTimeout(ok,910));
  step("example1",3);
  const snapshot=await status();
  assert.equal(snapshot.value,3);assert.equal(snapshot.max,10);assert(snapshot.eta>=3);
  assert.deepEqual(await status(dynamic.task),{state:"running",phase:"steps",value:6,max:8});
  socket.emit("executing","example1",{node:"3"});
  assert.deepEqual(await status(),{state:"running",phase:"executing"});
  socket.emit("executed","example1",{node:"4"});
  assert.equal((await status()).phase,"saving");
  const old=socket;
  socket.onclose();
  assert.deepEqual(await status(),{state:"running"});
  await new Promise(ok=>setTimeout(ok,2600));
  await status();assert.notEqual(old,socket);
  old.emit("progress","example1",{value:2,max:10});
  assert.deepEqual(await status(),{state:"running"});
  step("example1",7);assert.equal((await status()).value,7);
  socket.emit("execution_interrupted","example1");
  await assert.rejects(status(),/取消/);
  socket.emit("execution_error","example2");
  await assert.rejects(status(dynamic.task),/执行失败/);
  assert.equal(count,2);
  console.log("PASS encrypted multi-task isolation, measured ETA, new node reset, save, reconnect, cancellation, failure");
  console.log("PASS encrypted catalog, empty, private path, unsupported, revoked, positive pair, exact long prompt");
  assert.equal((await native(address+"/v1",{method:"POST",body:JSON.stringify(input)})).status,404);
  console.log("PASS encrypted request, lost acknowledgment, single enqueue, queue, input restrictions");
}finally{
  globalThis.fetch=native;
  server.close();
  await rm(dir,{recursive:true});
}

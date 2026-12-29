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
const server=encryptedServer(key,()=>assert.fail("unexpected gallery call"),drawing(config,{}));
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const address="http://127.0.0.1:"+server.address().port;
const native=fetch;
let count=0,lost=true;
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
    const {prompt}=JSON.parse(options.body);
    assert.equal(prompt[1].inputs.text,"青色茶杯");
    assert.deepEqual(prompt[2].inputs,{seed:0,steps:8});
    assert.deepEqual(prompt[3].inputs,{seed:1,steps:4});
    assert.deepEqual(prompt[4],graph[4]);
    return Response.json({prompt_id:"example"});
  }
  if(path.endsWith("/history/example"))return Response.json({});
  if(path.endsWith("/queue"))return Response.json({queue_pending:[[1,"example"]],queue_running:[]});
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
  assert.equal((await native(address+"/v1",{method:"POST",body:JSON.stringify(input)})).status,404);
  console.log("PASS encrypted request, lost acknowledgment, single enqueue, queue, input restrictions");
}finally{
  globalThis.fetch=native;
  server.close();
  await rm(dir,{recursive:true});
}

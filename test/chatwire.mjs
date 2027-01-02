import {conversationBridge} from "../lib/chat.js";
import {encryptedServer,newKey} from "../lib/remote.js";
import {createHmac,createCipheriv,randomBytes} from "node:crypto";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {mkdtemp,rm} from "node:fs/promises";
import {resolve,join,delimiter} from "node:path";
import {spawn} from "node:child_process";
import assert from "node:assert/strict";
const d=await mkdtemp(join(tmpdir(),"chat-test-")),android=resolve(process.argv[2]||"../android");
const events=[],log=[],handlers=new Map();
const agent={id:"fixture-session",status:"idle",session:{header:{},get seq(){return events.length},snapshotEvents:(a,b)=>events.slice(a,b)},followup(msg){events.push({type:"user/message",seq:events.length,data:msg});this.status="running";handlers.get("agent/status")?.({agent:this,status:"running"})}};
const ctx={agents:{list:()=>[agent],get:id=>id===agent.id?agent:null},attachments:{admitPromptContent:async c=>c},on:(k,v)=>handlers.set(k,v)};
const bridge=conversationBridge(ctx,{makeMessage:async content=>({source:{kind:"user"},content})});bridge.authorize(agent.id);
const key=newKey();
const s=encryptedServer(key,()=>assert.fail(),undefined,async x=>{
 log.push(x.op);
 if(log.length===1)assert.equal(x.deviceProof,undefined,"without native identity, strip WebView-supplied proof");
 else {
   assert.equal(x.deviceProof,"a".repeat(64),"every chat operation including staged frames must carry native identity");
   if(x.op!=="ping")assert.equal(x.session,agent.id,"selected session on each encrypted frame and receipt");
 }
 // A previous desktop ignores receipt requests for this synthetic task.
 if(x.receipt==="e".repeat(32))delete x.receipt;
 // Simulate an old desktop (8 KiB only) for this compatibility/loss test.
 if(x.op==="begin")delete x.part;
 const result=await bridge.remote(x);
 // Simulate a turn ending before the phone can recover its lost receipt.
 if(x.op==="submit"||(x.op==="finish"&&log.filter(op=>op==="finish").length===2)){
   agent.status="idle";handlers.get("agent/status")({agent,status:"idle"});
 }
 return result;
});
const start=async server=>new Promise(ok=>server.listen(0,"127.0.0.1",()=>ok(server.address().port)));
const port=await start(s);let lost=0,max=0;
function encrypt(kind,plain){
 const k=createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/"+kind).digest();
 const iv=randomBytes(12),c=createCipheriv("aes-256-gcm",k,iv),data=Buffer.concat([c.update(JSON.stringify(plain)),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),data]);
}
const drop=new Set(["piece","finish","submit","stop","model_select","new_session","fork_session"]);
const proxy=createServer(async(req,res)=>{
 if(req.url==="/address"){res.end(JSON.stringify({message:encrypt("address",{url:"https://fixture.trycloudflare.com",time:Date.now()}).toString("base64url")}));return}
 const chunks=[];for await(const b of req)chunks.push(b);
 const body=Buffer.concat(chunks);max=Math.max(max,body.length);assert(body.length<=12288&&!body.includes("雨夜")&&!body.includes("a".repeat(64))&&!body.includes("deviceProof"));
 const r=await fetch("http://127.0.0.1:"+port+"/v1",{method:"POST",body});const data=Buffer.from(await r.arrayBuffer());
 if(drop.delete(log.at(-1))||log.at(-1)==="submit"){lost++;res.destroy();return}
 res.writeHead(r.status,{"content-type":"application/octet-stream"});res.end(data);
});
const proxyPort=await start(proxy);
function run(args){return new Promise((ok,fail)=>{const p=spawn("java",args,{stdio:"inherit"});p.on("error",fail);p.on("exit",n=>n===0?ok():fail(Error("Java exit "+n)))})}
try{
 const jar=join(android,"build/android-json.jar");
 await run(["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",d,join(android,"src/Wire.java"),join(android,"../test/ChatClient.java")]);
 await run(["-ea","-cp",d+delimiter+jar,"cn.dsh.gallery.ChatClient",key,String(proxyPort)]);
 assert.equal(lost,8);assert(max<=12288);assert.equal(events.length,3);
 assert.equal(events[1].data.content[0].text,"  测试正文 🌿  ");
 assert.equal(log[log.indexOf("finish")+1],"snapshot");
 assert.equal(log.filter(op=>op==="finish").length,2); // includes one deliberate manual retry
 assert.equal(log.filter(op=>op==="submit").length,2);
 for(const op of ["stop","model_select","new_session","fork_session"])
   assert.equal(log.filter(x=>x===op).length,1,op);
 console.log("PASS dropped command replies cause no automatic replay, accepted receipt survives idle");
 assert.equal(events[0].data.content[0].text,"雨夜山景🌙".repeat(12000));
 assert.equal(Buffer.from(events[0].data.content[1].data,"base64").length,65536);
 console.log("PASS authenticated native Wire chat upload, loss of piece and finish reply, privacy, exact bytes");
}finally{console.log("Chat operations",log.filter(x=>x!=="piece").join(" "));s.close();proxy.close();await rm(d,{recursive:true,force:true})}

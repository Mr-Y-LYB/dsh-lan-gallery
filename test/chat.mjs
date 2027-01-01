import {conversationBridge} from "../lib/chat.js";
import {encryptedServer,phone,newKey} from "../lib/remote.js";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
const handlers=new Map(), events=[], otherEvents=[];
function agent(id,log){
 return {id,status:"idle",session:{header:{meta:{}},id,get seq(){return log.length},snapshotEvents:(a,b)=>log.slice(a,b)},
  calls:0,followup(msg){this.calls++;log.push({seq:log.length,type:"user/message",data:msg});this.status="running";handlers.get("agent/status")?.({agent:this,status:"running"})},
  cancel(cause,opts){assert.deepEqual(cause,{kind:"user"});assert.equal(opts.keepInbox,true);this.status="idle";handlers.get("agent/status")?.({agent:this,status:"idle"})}};
}
const a=agent("session-a",events),b=agent("session-b",otherEvents);
otherEvents.push({seq:0,type:"user/message",data:{source:{kind:"user"},content:[{type:"text",text:"unrelated secret"}]}});
const ctx={agents:{get:id=>id===a.id?a:id===b.id?b:null,list:()=>[a,b]},attachments:{admitPromptContent:async x=>x},on:(name,fn)=>handlers.set(name,fn)};
const bridge=conversationBridge(ctx,{makeMessage:async content=>({content,source:{kind:"user"}})});
const key=newKey(),server=encryptedServer(key,()=>assert.fail("gallery path not used"),undefined,bridge.remote);
await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
const send=phone(key,"http://127.0.0.1:"+server.address().port);
const req=async (input,status=200)=>{
 const reply=await send("POST","/chat",undefined,undefined,false,input);
 assert.equal(reply.status,status,reply.body.toString());return JSON.parse(reply.body);
};
try{
 assert.equal((await req({op:"ping"})).available,false);
 await req({op:"submit",grant:newKey(),task:newKey(),text:"forbidden"},409);
 bridge.authorize(a.id);
 const state=await req({op:"ping"}), grant=state.grant, task=newKey();
 assert.equal(state.session,a.id);assert.equal(state.localDraw,false);assert(!JSON.stringify(state).includes("unrelated secret"));
 await req({op:"submit",grant,task,text:"山景自然光"});
 await req({op:"submit",grant,task,text:"山景自然光"});assert.equal(a.calls,1);
 await req({op:"submit",grant,task,text:"changed"},400);assert.equal(b.calls,0);
 handlers.get("agent/assistant-stream")({agent:a,frame:{type:"start",attemptId:"1"}});
 handlers.get("agent/assistant-stream")({agent:a,frame:{type:"chunk",attemptId:"1",chunk:{type:"text-delta",text:"暖色"}}});
 handlers.get("agent/assistant-stream")({agent:b,frame:{type:"chunk",attemptId:"1",chunk:{type:"text-delta",text:"other secret"}}});
 const during=await req({op:"snapshot",grant});
 assert.equal(during.stream,"暖色");assert.equal(during.task,task);
 handlers.get("agent/paused")({agent:a,id:"approval-1"});assert.equal((await req({op:"snapshot",grant})).waiting,true);
 handlers.get("agent/resumed")({agent:a,id:"approval-1"});
 events.push({seq:events.length,type:"tool/call",data:{name:"fixture",arguments:"SECRET_TOOL_ARGS"}});
 events.push({seq:events.length,type:"assistant/message",data:{message:{content:[{type:"text",text:"暖色山景"},{type:"reasoning",text:"SECRET_REASONING"}]}}});
 handlers.get("agent/assistant-stream")({agent:a,frame:{type:"end",attemptId:"1"}});
 a.status="idle";handlers.get("agent/status")({agent:a,status:"idle"});
 const after=await req({op:"snapshot",grant,after:during.cursor});
 assert(!("receipt" in after));
 assert.equal((await req({op:"snapshot",grant,receipt:task})).receipt,task);
 assert(!("receipt" in await req({op:"snapshot",grant,receipt:newKey()})));
 assert(after.messages.some(x=>x.text==="暖色山景"));assert(!JSON.stringify(after).includes("SECRET_"));
 const longTask=newKey(),payload=Buffer.from(JSON.stringify({op:"submit",grant,task:longTask,text:"山景".repeat(20000),image:Buffer.alloc(12000,7).toString("base64")}));
 const offer={op:"begin",grant,task:longTask,size:payload.length,digest:createHash("sha256").update(payload).digest("hex")};
 await req(offer);
 for(let at=0,i=0;at<payload.length;at+=8192,i++){
  const msg={op:"piece",grant,task:longTask,index:i,data:payload.subarray(at,at+8192).toString("base64url")};
  assert.equal((await req(msg)).next,i+1);assert.equal((await req(msg)).next,i+1);
 }
 await req({op:"finish",grant,task:longTask});await req({op:"finish",grant,task:longTask});assert.equal(a.calls,2);
 await req({op:"stop",grant,task},409);await req({op:"stop",grant,task:longTask});assert.equal(a.status,"idle");
 bridge.clear();assert.equal((await req({op:"ping"})).available,false);
 await req({op:"snapshot",grant,receipt:task},409);assert.equal(b.calls,0);
 bridge.authorize(a.id);
 const fresh=(await req({op:"ping"})).grant;
 assert.notEqual(fresh,grant);
 assert(!("receipt" in await req({op:"snapshot",grant:fresh,receipt:task})));
 console.log("PASS encrypted chat, explicit grant, isolation, stream, native pause, dedup, long image and text, stop and revoke");
}finally{server.close()}

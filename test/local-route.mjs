import assert from "node:assert/strict";
import {conversationBridge} from "../lib/chat.js";
import {newKey} from "../lib/remote.js";
const handlers=new Map(),agents=new Map(),guards=[],masks=new Set();
function agent(id,parent){
 const log=[];const a={id,status:"idle",ctx:{tools:{getAll:()=>[{name:"qwen_image_future"},{name:"local_comfyui"}],restrict({deny}){masks.add(id);assert(deny.includes("qwen_image_future"));assert(!deny.includes("local_comfyui"));return ()=>masks.delete(id)}}},
 session:{header:parent?{parentSession:parent}:{},get seq(){return log.length},snapshotEvents:(s,e)=>log.slice(s,e)},
 followup(msg){log.push({seq:log.length,type:"user/message",data:msg});this.status="running";handlers.get("agent/status")({agent:this,status:"running"})}};
 agents.set(id,a);return a;
}
const a=agent("a"),b=agent("b"),child=agent("sub",a.id);
const ctx={agents:{list:()=>[...agents.values()],get:id=>agents.get(id)},on:(name,fn)=>handlers.set(name,fn),tools:{guard(fn){guards.push(fn);return ()=>{}}}};
const bridge=conversationBridge(ctx,{makeMessage:async content=>({content,source:{kind:"user"}})});
bridge.bindLocalRoute(ctx);const guard=guards[0];const req=async input=>{const r=await bridge.remote(input);assert.equal(r.status,200,r.body.toString());return JSON.parse(r.body)};
bridge.authorize(a.id);const x=await req({op:"ping"});await req({op:"submit",grant:x.grant,task:newKey(),text:"Use local ComfyUI"});
assert(masks.has(a.id));assert(guard({agent:a,name:"qwen_generate_image"}));assert(guard({agent:a,name:"qwen_image_future"}));assert(guard({agent:child,name:"qwen_image_batch"}));assert(!guard({agent:a,name:"local_comfyui"}));assert(!guard({agent:b,name:"qwen_generate_image"}));
bridge.clear();assert(guard({agent:a,name:"qwen_generate_image"}),"revoking phone access is not permission to switch its pending turn to remote");
a.status="idle";handlers.get("agent/status")({agent:a,status:"idle"});assert(!masks.has(a.id));assert(!guard({agent:a,name:"qwen_generate_image"}));
bridge.clearLocalRoutes();console.log("PASS phone-origin scoped Qwen guard, nested scope, no desktop side effect, revocation and cleanup");

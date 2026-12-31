import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,utimes,symlink,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {conversationBridge,deliveredReferences} from "../lib/chat.js";
import {library} from "../lib/index.js";
const root=await mkdtemp(join(tmpdir(),"gallery-native-delivery-"));
try{
 const dir=join(root,"images");await mkdir(dir);
 const paths=Array.from({length:5},(_,i)=>join(dir,"scenery "+i+".png"));
 const outside=join(root,"outside.png"),unrelated=join(dir,"unrelated.png");
 for(const path of [...paths,outside,unrelated]){
   await writeFile(path,Buffer.from("fixture"));await utimes(path,12000,12000);
 }
 await symlink(outside,join(dir,"symlink.png"));
 const events=[
   {seq:0,type:"user/message",data:{source:{kind:"user"},content:"[outside](<"+outside+">)"}},
   {seq:1,type:"tool/result",data:{message:{content:"[unrelated](<"+unrelated+">)"}}},
   {seq:2,type:"deliverables/presented",data:{files:paths.slice(0,2).map(path=>({path}))}},
   {seq:3,type:"assistant/message",data:{message:{content:[
     {type:"text",text:paths.map(path=>"![view](<"+path+">)\n[file](<"+path+">)").join("\n")+"\n![bad](<"+outside+">)\n![link](<"+join(dir,"symlink.png")+">)\n`[code](<"+unrelated+">)`"},
     {type:"reasoning",text:"[private](<"+unrelated+">)"}
   ]}}}
 ];
 const lib=library({generatedDir:dir,galleryDir:join(root,"jobs")});
 assert.equal((await lib.resolveDelivered(deliveredReferences(events))).length,5);
 const handlers=new Map();
 function makeAgent(id,rows=[],selection={provider:"p",model:"m1"}){
   return {id,status:"idle",session:{header:{cwd:root},get seq(){return rows.length},snapshotEvents:(a,b)=>rows.slice(a,b)},model:{current:()=>selection,select(s){selection={...s}}},followup(){throw Error("not expected")}};
 }
 const a=makeAgent("original",events),other=makeAgent("other");
 const all=new Map([[a.id,a],[other.id,other]]);
 const ctx={agents:{get:id=>all.get(id),list:()=>[...all.values()]},attachments:{},on:(n,f)=>handlers.set(n,f)};
 const workspace={id:"work",defaultEnvironmentId:"env",sessionIds:[a.id]};
 const native={workspaceRegistry:{list:()=>[workspace],environments:{mainDirectory:()=>root}},llm:{listProviders:()=>[{id:"p",name:"Provider",apiKey:"PRIVATE_KEY"}],listModels:()=>[{id:"m1",name:"Model 1"},{id:"m2",name:"Model 2"}],isModelInCatalog:(p,m)=>p==="p"&&["m1","m2"].includes(m),resolveCallConfig:()=>({apiKey:"PRIVATE_KEY"})},
  agentPresets:{presetForSession:()=>"fixture"},sessionController:{async create(req){assert.deepEqual(req,{workspaceId:"work",agentPreset:"fixture"});const n=makeAgent("fresh");all.set(n.id,n);workspace.sessionIds.push(n.id);return {sessionId:n.id}}}};
 const bridge=conversationBridge(ctx,{resolveDelivered:refs=>lib.resolveDelivered(refs),native:()=>native});
 async function req(obj,status=200){let r=await bridge.remote(obj);assert.equal(r.status,status,r.body.toString());return JSON.parse(r.body)}
 bridge.authorize(a.id);let snapshot=await req({op:"ping"}),grant=snapshot.grant;
 assert.equal(snapshot.delivered.length,5);assert.equal(new Set(snapshot.delivered.map(x=>x.id)).size,5);
 for(const d of snapshot.delivered)assert.deepEqual(Object.keys(d).sort(),["id","seq","turn"]);
 await req({op:"models",grant},409);await req({op:"new_session",grant,task:"1".repeat(32)},409);
 bridge.authorize(a.id,{create:true,models:true});snapshot=await req({op:"ping"});grant=snapshot.grant;
 const catalog=await req({op:"models",grant});assert.equal(catalog.models.length,2);assert(!JSON.stringify(catalog).includes("PRIVATE_KEY"));
 await req({op:"model_select",grant,task:"0".repeat(32)},409);
 const changed=await req({op:"model_select",grant,task:catalog.models[1].id});assert.equal(changed.management.model,"m2");
 assert.equal(other.model.current().model,"m1");
 a.status="running";await req({op:"new_session",grant,task:"1".repeat(32)},409);a.status="idle";
 a.inbox={nextTurn:[{}],nextStep:[]};await req({op:"new_session",grant,task:"1".repeat(32)},409);a.inbox.nextTurn=[];
 const fresh=await req({op:"new_session",grant,task:"1".repeat(32)});assert.equal(fresh.session,"fresh");assert.notEqual(fresh.grant,grant);
 assert.equal(fresh.management.model,"m2");assert.equal(fresh.delivered.length,0);assert.equal(fresh.messages.length,0);assert.equal(events.length,4);
 await req({op:"snapshot",grant},409);await req({op:"new_session",grant,task:"1".repeat(32)},409);
 bridge.clear();assert.equal((await req({op:"ping"})).available,false);
 console.log("PASS five exact native gallery deliveries, duplicate references, hidden or outside files excluded, explicit new-session/model authorization, preserved model and old history, grant rotation");
}finally{await rm(root,{recursive:true,force:true})}

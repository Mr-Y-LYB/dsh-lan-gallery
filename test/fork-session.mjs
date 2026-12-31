import assert from "node:assert/strict";
import {conversationBridge} from "../lib/chat.js";
import {newKey} from "../lib/remote.js";
const agents=new Map(),work={id:"w",sessionIds:["a"],defaultEnvironmentId:"e"},model={provider:"p",model:"m"},calls=[];
const rows=[{seq:0,type:"turn/start",data:{turn:1}},{seq:1,type:"user/message",data:{source:{kind:"user"},content:"fixture prior context"}},{seq:2,type:"turn/end",data:{turn:1}}];
function agent(id,events){let choice=model;const a={id,status:"idle",session:{header:{cwd:"fixture"},get seq(){return events.length},snapshotEvents:(s,e)=>events.slice(s,e)},model:{current:()=>choice,select:x=>{choice=x}},followup(){}};agents.set(id,a);return a}
agent("a",rows);
const native={llm:{isModelInCatalog:()=>true,resolveCallConfig:()=>({})},agentPresets:{presetForSession:()=>"fixture"},workspaceRegistry:{list:()=>[work],environments:{mainDirectory:()=>"fixture"}},sessionController:{
 async create(request){calls.push({op:"create",request});agent("empty",[]);work.sessionIds.push("empty");return {sessionId:"empty"}},
 async fork(request){calls.push({op:"fork",request});assert.deepEqual(request,{sessionId:"a",allowMigration:false});agent("forked",rows.slice());work.sessionIds.push("forked");return {sessionId:"forked"}}
}};
const bridge=conversationBridge({agents:{get:id=>agents.get(id),list:()=>[...agents.values()]},on:()=>{}},{native:()=>native});
async function req(input,status=200){const r=await bridge.remote(input);assert.equal(r.status,status,r.body.toString());return JSON.parse(r.body)}
bridge.authorize("a");
let grant=(await req({op:"ping"})).grant;
await req({op:"fork_session",grant,task:newKey()},409);assert.equal(calls.length,0);
bridge.authorize("a",{create:true});let state=await req({op:"ping"});grant=state.grant;assert.equal(state.management.fork,true);
const forked=await req({op:"fork_session",grant,task:newKey(),sessionId:"unrelated",atSeq:0});
assert.equal(forked.session,"forked");assert.notEqual(forked.grant,grant);assert(forked.messages.some(x=>x.text==="fixture prior context"));assert.equal(rows.length,3);
await req({op:"fork_session",grant,task:newKey()},409);assert.equal(calls.length,1);
const empty=await req({op:"new_session",grant:forked.grant,task:newKey()});
assert.equal(empty.session,"empty");assert.equal(empty.messages.length,0);
assert.equal(calls[1].op,"create");assert.equal(rows.length,3);
bridge.clear();console.log("PASS native fork from current authorized completed turn, old grant isolation, explicit empty session and retained original history");

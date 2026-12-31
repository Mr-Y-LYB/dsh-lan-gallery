import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {conversationBridge} from "../lib/chat.js";
import {newKey} from "../lib/remote.js";
const handlers=new Map(),agents=new Map();
const fail=()=>assert.fail("pure relay must never inspect, register, restrict or guard DSH tools");
function agent(id){const events=[];const a={id,status:"idle",ctx:{tools:{getAll:fail,restrict:fail}},session:{header:{},get seq(){return events.length},snapshotEvents:(s,e)=>events.slice(s,e)},followup(msg){events.push({seq:events.length,type:"user/message",data:msg});this.status="running";handlers.get("agent/status")({agent:this,status:"running"})}};agents.set(id,a);return a;}
const a=agent("a"),b=agent("b");
const bridge=conversationBridge({agents:{get:id=>agents.get(id),list:()=>[...agents.values()]},on:(name,fn)=>handlers.set(name,fn),tools:{register:fail,guard:fail}},{legacyReadOnly:true,makeMessage:async content=>({content,source:{kind:"user"}})});
bridge.authorize(a.id);const req=async input=>{const r=await bridge.remote(input);assert.equal(r.status,200,r.body.toString());return JSON.parse(r.body)};
const grant=(await req({op:"ping"})).grant;
const text="请沿用之前的本地工作流。";await req({op:"submit",grant,task:newKey(),text});
assert.deepEqual(a.session.snapshotEvents(0,1)[0].data,{content:[{type:"text",text}],source:{kind:"user"}});assert.equal(b.session.seq,0);assert.equal((await req({op:"snapshot",grant})).localDraw,false);
assert.throws(()=>bridge.executeDraw({agent:a},"submit",{}),/授权/);
assert.equal(bridge.bindLocalRoute,undefined);assert.equal(bridge.clearLocalRoutes,undefined);
const production=await readFile(new URL("../lib/index.js",import.meta.url),"utf8");assert(!production.includes("registerDrawTools"));assert(!production.includes('inject(["tools"]'));assert(production.includes("legacyReadOnly:true"));
bridge.clear();a.status="idle";handlers.get("agent/status")({agent:a,status:"idle"});
console.log("PASS pure relay, exact native user message, no registry access or route restriction, production no tool injection, desktop isolation");
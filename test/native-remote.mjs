import assert from "node:assert/strict";
import {randomBytes,createHash} from "node:crypto";
import {nativeRemote} from "../lib/native-remote.js";
const key=()=>randomBytes(16).toString("hex"),device=()=>randomBytes(32).toString("hex");
const A=device(),B=device(),U=device(),trusted=new Set([A,B]);
const sessions=new Map(), archived=[], peered=[];
let policy,streamListener,created=0,submits=0,inventoryReads=0,gate,dropReply=false;
const add=(id,extra={})=>{
  const row={header:{id,cwd:"/tmp/synthetic",...extra.header},formatStatus:extra.format||"current",title:extra.title,blank:extra.blank,events:extra.events||[],running:!!extra.running};sessions.set(id,row);return row;
};
add("session-historic",{title:"历史会话",events:[{seq:0,type:"user/message",data:{source:{kind:"user"},content:[{type:"text",text:"历史消息"}]}}]});
add("session-live",{title:"长任务",running:true});
add("session-blank001");
add("session-blank002");
add("session-running-projection-lag",{blank:true,running:true});
add("session-untitled",{events:[{seq:0,type:"user/message",data:{source:{kind:"user"},content:[{type:"text",text:"此前消息"}]}}]});
add("session-rewind",{header:{origin:"rewind",parentSession:"session-historic"},blank:false});
add("session-side",{header:{origin:"side"}});
add("session-child",{header:{origin:"subagent",delegationDepth:1}});
add("session-unknown",{header:{origin:"unrecognized"}});
add("session-migrate",{format:"migration-required"});
add("session-archived");archived.push("session-archived");
const host={
  on(name,listener){assert.equal(name,"agent/assistant-stream");streamListener=listener;return()=>{streamListener=null}},
  sessionController:{list(){},events(){},state(){},create(){},fork(){},selectModel(){},projections(){},prompt(){}},
  modelController:{catalog(){}},agentPresets:{remoteExportList(){}},
  remoteAccess:{registerPolicy(kind,p){assert.equal(kind,"dshgallery-device");policy=p;return()=>policy=null},invalidate(){}},
  connection:{createPeer({principal,interactions}){
    assert.equal(interactions,"none");assert.notEqual(principal.kind,"owner");
    const peer={principal,interactions,async dispose(){peer.disposed=true}};peered.push(peer);return peer;
  }},
  sessionQuery:{async listSessions(){inventoryReads++;return [...sessions.values()]}},
  workspaceRegistry:{get archivedSessionIds(){return archived},list(){return [{id:"test-workspace",title:"测试工作区",sessionIds:[...sessions.keys()]}]}},
  typertGateway:{async invoke({namespace,method,args,peer}){
    assert.equal(peer.principal.kind,"dshgallery-device");
    const action=namespace+"/"+method;
    const id=args.request?.sessionId||args.request?.address?.sessionId;
    const workspace=args.request?.workspaceId;
    const bindings=policy.bindings(peer.principal);
    assert(bindings.some(b=>b.role.actions.includes(action)&&b.resource.kind===(id?"session":workspace?"workspace":"global")&&(!id||b.resource.id===id)&&(!workspace||b.resource.id===workspace)),action+" denied");
    if(action==="session/list")return {items:[...sessions].filter(([id])=>bindings.some(b=>b.resource.id===id&&b.role.actions.includes(action))).map(([id,r])=>({sessionId:id,updatedAt:123,blank:r.blank??(!r.title&&!r.events.length),running:r.running,agentAvailable:r.running,projections:{values:{title:r.title}}}))};
    if(action==="agentPresets/list")return {presets:[{id:"native",name:"默认",isDefault:true},{id:"broken",broken:"bad"}]};
    if(action==="session/create"||action==="session/fork"){assert(!args.request.cwd);if(action==="session/fork")assert.equal(args.request.allowMigration,false);const id="new-session-"+(++created);add(id);return {sessionId:id}}
    if(action==="models/catalog")return {groups:[{id:"account",name:"DeepSeek",models:[{id:"flash",name:"Flash"}]}]};
    const r=sessions.get(id);
    if(action==="session/state")return {running:r.running,active:true,cursor:r.events.length-1,pendingInput:r.running?["approval"]:[],queue:null};
    if(action==="session/events")return {records:r.events.map(event=>({type:"event",event})),cursor:r.events.length-1,hasMore:false};
    if(action==="session/projections")return {values:{title:r.title,sessionListMetadata:{blank:r.blank??(!r.title&&!r.events.length)},modelSelection:{next:{provider:"account",model:r.model||"flash"}}}};
    if(action==="session/selectModel"){r.model=args.request.model;return {selected:{model:r.model}}}
    if(action==="session/prompt"){
      submits++;
      if(gate)await gate;
      r.events.push({seq:r.events.length,type:"user/message",data:{source:{kind:"user"},content:args.request.content}});
      if(dropReply){dropReply=false;throw Error("simulated lost response")}
      return {accepted:true};
    }
    throw Error("unexpected action");
  }}
};
const adapter=nativeRemote(host,{trusted:id=>trusted.has(id)});
const call=async(input,id=A)=>{const r=await adapter.remote(input,id);return {...JSON.parse(r.body),code:r.status}};
const scoped=(state,op,params={})=>({op,grant:state.grant,session:state.session,...params});
assert.equal(adapter.supported,true);
assert.equal((await call({op:"ping"},U)).trusted,false);
let a=await call({op:"ping"}); assert.equal(a.available,false);assert.equal(a.trusted,true);
assert.deepEqual(a.sessionList.map(s=>s.id).sort(),["session-historic","session-live","session-rewind","session-running-projection-lag","session-untitled"]);
assert.equal(a.sessionList[0].label,"历史会话");
assert.equal(a.sessionList.find(x=>x.id==="session-untitled").label,"未命名会话");
assert.equal(a.sessionList.find(x=>x.id==="session-running-projection-lag").label,"新会话");
assert.equal((await call({op:"select_session",target:"session-blank001",directoryGrant:a.directoryGrant})).code,409);
assert.equal((await call({op:"select_session",target:"session-blank002",directoryGrant:a.directoryGrant})).code,409);
assert(sessions.has("session-blank001")&&sessions.has("session-blank002"),"display filtering never deletes storage");
let b=await call({op:"ping"},B);assert.notEqual(a.directoryGrant,b.directoryGrant);
assert.equal((await call({op:"select_session",target:"session-historic",directoryGrant:a.directoryGrant},B)).code,409);
a=await call({op:"select_session",target:"session-historic",directoryGrant:a.directoryGrant});assert(a.messages.some(x=>x.text==="历史消息"));
assert.equal((await call(scoped(a,"snapshot"),B)).code,409);
sessions.get(a.session).title="桌面改名";assert.equal((await call(scoped(a,"snapshot"))).title,"桌面改名");
const catalog=await call(scoped(a,"models"));assert.equal(catalog.models[0].provider,"DeepSeek");
assert.equal((await call(scoped(a,"model_select",{task:key(),model:catalog.models[0].id}))).code,200);
const task=key();const input=scoped(a,"submit",{task,text:"新消息"});
assert.equal((await call(input)).receipt,task);assert.equal((await call(input)).receipt,task);assert.equal(submits,1);
assert.equal((await call({...input,text:"变化的重复请求"})).code,400);
dropReply=true;const uncertain=scoped(a,"submit",{task:key(),text:"失联消息"});
assert.equal((await call(uncertain)).code,422);assert.equal((await call(uncertain)).code,422);assert.equal(submits,2);
const nativeCreation={op:"new_session",task:key(),directoryGrant:b.directoryGrant,workspace:"test-workspace",preset:"native"};
b=await call(nativeCreation,B);assert.equal(b.available,true);assert.match(b.session,/new-session-/);
assert.equal((await call(nativeCreation,B)).session,b.session);assert.equal(created,1);
assert.equal(b.sessionList[0].id,b.session);assert.equal(b.title,"新会话");
assert(!((await call({op:"directory"},A)).sessionList.some(x=>x.id===b.session)),"blank is visible only to its selected device");
const base=b;
b=await call(scoped(b,"fork_session",{task:key()}),B);assert.notEqual(b.session,base.session);
assert.equal((await call(scoped(base,"submit",{task:key(),text:"previous"}),B)).code,409);
assert(!b.sessionList.some(x=>x.id===base.session));assert(sessions.has(base.session),"unselected provisional history is never deleted");
assert.equal((await call(scoped(a,"stop",{task}))).code,409);
const stale=a;
a=await call({op:"select_session",target:"session-live",directoryGrant:a.directoryGrant});assert.equal(a.status,"running");assert.equal(a.waiting,true);
assert.equal((await call(scoped(stale,"snapshot"))).code,409);assert.equal(sessions.get("session-live").running,true);
streamListener({agent:{id:"session-historic"},frame:{type:"start",attemptId:"other"}});
streamListener({agent:{id:"session-historic"},frame:{type:"chunk",attemptId:"other",chunk:{type:"text-delta",text:"别的会话"}}});
streamListener({agent:{id:a.session},frame:{type:"start",attemptId:"chosen"}});
streamListener({agent:{id:a.session},frame:{type:"chunk",attemptId:"chosen",chunk:{type:"reasoning-delta",text:"私有思考"}}});
streamListener({agent:{id:a.session},frame:{type:"chunk",attemptId:"chosen",chunk:{type:"text-delta",text:"可见输出"}}});
assert.equal((await call(scoped(a,"snapshot"))).stream,"可见输出");
streamListener({agent:{id:a.session},frame:{type:"end",attemptId:"chosen"}});
assert.equal((await call(scoped(a,"snapshot"))).stream,"");
const cc=key(),upload={...scoped(a,"submit",{task:cc,text:"z".repeat(20000)})},buf=Buffer.from(JSON.stringify(upload));
const before=inventoryReads;
assert.equal((await call(scoped(a,"begin",{task:cc,size:buf.length,digest:createHash("sha256").update(buf).digest("hex")}))).code,200);
for(let i=0;i<Math.ceil(buf.length/8192);i++)assert.equal((await call(scoped(a,"piece",{task:cc,index:i,data:buf.subarray(i*8192,(i+1)*8192).toString("base64url")}))).code,200);
assert.equal(inventoryReads,before);
assert.equal((await call(scoped(a,"finish",{task:cc}))).code,200);
a=await call({op:"select_session",target:"session-historic",directoryGrant:a.directoryGrant});
archived.push(a.session);assert.equal((await call(scoped(a,"snapshot"))).code,409);archived.pop();
a=await call({op:"select_session",target:"session-historic",directoryGrant:a.directoryGrant});
let unblock;gate=new Promise(r=>{unblock=r});
const racing=call(scoped(a,"submit",{task:key(),text:"revocation"}));await new Promise(r=>setTimeout(r,0));
trusted.delete(A);adapter.revoke(A);unblock();assert.equal((await racing).code,403);
assert.equal((await call({op:"ping"})).trusted,false);assert(peered[0].disposed);gate=null;
trusted.add(A);const newA=await call({op:"ping"});assert.notEqual(newA.directoryGrant,a.directoryGrant);assert.equal(newA.available,false);
adapter.dispose();assert.equal(adapter.supported,false);
assert.equal(nativeRemote({},{}).supported,false);
console.log("PASS native adapter contract: least privilege, titles, active/cold sessions, archive/children exclusions, isolated devices, native create/fork/model, no retries on unknown receipt, chunk limits, revocation/reconnect");

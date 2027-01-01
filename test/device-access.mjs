import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomBytes} from "node:crypto";
import {deviceTrust} from "../lib/device-trust.js";
import {deviceChatRoute,desktopDecisionAllowed} from "../lib/device-access.js";
import {sessionLabel} from "../lib/session-label.js";
import {encryptedServer,newKey,phone} from "../lib/remote.js";
const home=await mkdtemp(join(tmpdir(),"gallery-consent-integration-"));
let gallery=newKey(),valid=true,selected=new Map(),late=null,pending=null;
const fingerprintProof=()=>randomBytes(32).toString("hex"),proofA=fingerprintProof(),proofB=fingerprintProof();
const trust=deviceTrust({file:join(home,"phones.json"),pairing:()=>gallery,onRevoke:id=>selected.delete(id)});
const ok=data=>({status:200,type:"application/json",body:Buffer.from(JSON.stringify(data))});
const newDs=()=>({supported:true,async remote(req,id){
  assert.equal("deviceProof" in req,false);
  assert(trust.allowed(id));
  if(req.op==="select_session")selected.set(id,req.target);
  if(req.op==="wait_fixture"){pending();await new Promise(resolve=>late=resolve);}
  return ok({available:true,session:selected.get(id)||null,sessionList:[{id:"fixture-1234",label:"期末复习"}]});
}});
let native=newDs(),legacy={remote:async()=>ok({available:false,message:"旧版仅单会话"})};
const route=input=>deviceChatRoute(input,{valid:()=>valid,trust,native:()=>native,legacy:()=>legacy});
const server=encryptedServer(gallery,()=>{throw Error("unexpected path")},undefined,route);
try{
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const wire=phone(gallery,"http://127.0.0.1:"+server.address().port);
  async function call(op,proof,extra={},expected=200){
    const res=await wire("POST","/chat",undefined,undefined,false,{op,...proof==null?{}:{deviceProof:proof},...extra});
    assert.equal(res.status,expected,res.body.toString());return JSON.parse(res.body);
  }
  const old=await call("ping",null);assert(!("sessionList" in old));
  const [a,b]=await Promise.all([call("ping",proofA),call("ping",proofB)]);
  assert(!a.trusted&&!b.trusted);assert.notEqual(a.deviceFingerprint,b.deviceFingerprint);
  assert(!("sessionList" in a));assert.equal(trust.status().pending.length,2);
  assert(desktopDecisionAllowed({socket:{remoteAddress:"127.0.0.1"},headers:{"sec-fetch-site":"same-origin"}},{principal:{kind:"owner"}}));
  assert(!desktopDecisionAllowed({socket:{remoteAddress:"127.0.0.1"},headers:{}},{principal:{kind:"guest"}}));
  const row=trust.status().pending.find(x=>x.fingerprint===a.deviceFingerprint);
  trust.approve(row.id);
  const directory=await call("directory",proofA);assert.equal(directory.sessionList[0].label,"期末复习");assert.equal(directory.deviceFingerprint,a.deviceFingerprint);
  assert.equal((await call("select_session",proofA,{target:"fixture-1234"})).session,"fixture-1234");
  const other=await call("ping",proofB);assert(!other.trusted&&!other.sessionList);
  const noCopy=new Promise(resolve=>pending=resolve);
  const read=call("wait_fixture",proofA,{},409);
  await noCopy;trust.revoke(row.id);late();
  const revoked=await read;assert(!revoked.sessionList);
  assert.equal((await call("ping",proofA)).trusted,false);
  const disabled=native;native=null;
  const unsupported=await call("ping",proofB);assert(!unsupported.available&&!unsupported.sessionList);
  native=disabled;
  console.log("PASS production encrypted chat frames: legacy isolation, device consent, two separate phones, revocation during delayed sync, missing native services.");
  const events=Array.from({length:500},(_,seq)=>({seq,type:"tool/result",time:seq,data:{}}));
  events[0]={seq:0,type:"session/title",data:{title:"课程表的改版"}};events[6]={seq:6,type:"user/message",data:{source:{kind:"user"},content:"昨天的微积分"}};
  const agent={id:"session-demo-541ba323",session:{seq:events.length,snapshotEvents:(a,b)=>events.slice(a,b)}};
  assert.equal(sessionLabel(agent).label,"课程表的改版");assert.equal(sessionLabel(agent,{projections:{values:{title:"论文修改"}}}).label,"论文修改");
  assert.equal(sessionLabel(null,{sessionId:"session-21f35ca4",blank:true}).label,"新会话 · 21f35ca4");
  assert.equal(sessionLabel(null,{sessionId:"session-deadbeef",blank:false}).label,"未命名会话 · deadbeef");
  console.log("PASS long histories, title projection, and blank/unknown fallback names.");
}finally{server.close();await rm(home,{recursive:true,force:true})}

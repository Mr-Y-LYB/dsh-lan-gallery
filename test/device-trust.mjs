import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,writeFileSync,rmSync,statSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {randomBytes} from "node:crypto";
import {deviceTrust} from "../lib/device-trust.js";

const folder=mkdtempSync(join(tmpdir(),"dshgallery-trust-"));
const file=join(folder,"consent.json");
const token=()=>randomBytes(32).toString("hex");
let pair=randomBytes(16).toString("hex"),clock=1000,revoked=[];
const options={file,pairing:()=>pair,now:()=>clock,onRevoke:id=>revoked.push(id)};
try{
  let trust=deviceTrust(options);
  const aProof=token(),bProof=token();
  assert.equal(trust.observe(""),null);
  assert.equal(trust.observe(pair),null);
  const a=trust.observe(aProof),b=trust.observe(bProof);
  assert.notEqual(a.id,b.id);assert.notEqual(a.fingerprint,b.fingerprint);
  assert.match(a.fingerprint,/^[A-F0-9]{4}(?:-[A-F0-9]{4}){2}$/);
  assert.equal(a.trusted,false);assert(!trust.allowed(a.id));
  assert.throws(()=>trust.approve(token()));
  assert.equal(trust.status().pending.length,2);
  trust.approve(a.id);assert(trust.allowed(a.id));assert(!trust.allowed(b.id));
  assert.equal(trust.observe(aProof).trusted,true);
  const stored=readFileSync(file,"utf8");assert(!stored.includes(aProof));assert(!stored.includes(pair));
  assert.equal(statSync(file).mode&0o077,0);
  // A restart restores only approved devices; requests pending on the old process vanish.
  trust=deviceTrust(options);assert(trust.allowed(a.id));assert.equal(trust.status().pending.length,0);
  assert.throws(()=>trust.approve(b.id));
  trust.observe(bProof);clock+=120001;assert.throws(()=>trust.approve(b.id));
  assert(!trust.allowed(b.id));trust.observe(bProof);trust.approve(b.id);
  assert(trust.allowed(a.id));assert(trust.allowed(b.id));
  trust.revoke(a.id);assert.deepEqual(revoked,[a.id]);assert(!trust.allowed(a.id));assert(trust.allowed(b.id));
  trust=deviceTrust(options);assert(!trust.allowed(a.id));assert(trust.allowed(b.id));
  assert.equal(trust.observe(aProof).trusted,false);assert.throws(()=>trust.revoke(token()));
  // Credentials cannot generate approval by echoing the digest in place of a proof.
  assert.notEqual(trust.observe(b.id).id,b.id);assert.equal(trust.observe(b.id).trusted,false);
  const originalPair=pair;pair=randomBytes(16).toString("hex");
  assert(!trust.allowed(b.id));assert.deepEqual(revoked,[a.id,b.id]);assert.equal(trust.status().trusted.length,0);
  pair=originalPair;assert.equal(trust.observe(bProof).trusted,false);assert(!trust.allowed(b.id));
  // Consent can be revoked globally even while disconnected.
  trust.approve(b.id);trust.reset();assert(!trust.allowed(b.id));
  assert.equal(deviceTrust(options).status().trusted.length,0);
  trust=deviceTrust(options);
  for(let i=0;i<8;i++){const row=trust.observe(token());trust.approve(row.id)}
  assert.equal(trust.status().trusted.length,8);
  const ninth=trust.observe(token());assert.throws(()=>trust.approve(ninth.id));
  for(let i=0;i<32;i++)trust.observe(token());
  assert.equal(trust.status().pending.length,16);
  pair=null;assert.equal(trust.observe(aProof),null);assert.equal(trust.status().trusted.length,0);
  pair=randomBytes(16).toString("hex");writeFileSync(file,"{bad");
  assert.equal(deviceTrust(options).status().trusted.length,0);
  // Restore is fail closed when the stored pair binding no longer matches.
  trust=deviceTrust(options);const c=trust.observe(token());trust.approve(c.id);
  const previousPair=pair;pair=randomBytes(16).toString("hex");const restarted=deviceTrust(options);
  assert(!restarted.allowed(c.id));assert.equal(restarted.status().trusted.length,0);
  pair=previousPair;assert(!deviceTrust(options).allowed(c.id));
  console.log("PASS device trust: explicit approval, separate mobile identities, digest-only storage, restart, pending timeout, revoke, pair rotation, bounds and invalid consent");
}finally{rmSync(folder,{recursive:true,force:true})}

// Execute the actual desktop component with minimal React state and a fake
// local-owner transport. A pending row requires a fingerprint confirmation.
import * as fakeReact from "./fake-react.mjs";
let bundle;
globalThis.window={__ModuleLoader__:{load:x=>{bundle=x}}};
globalThis.document={getElementById:()=>null,createElement:()=>({}),head:{appendChild(){}}};
await import("../lib/client.js");
const row={id:token(),fingerprint:"ABCD-EF01-2345",time:clock};
const initial={supported:true,granted:false,sessions:[],deviceRemote:{supported:true,pending:[row],trusted:[]}};
const slots=[initial,"","",false,false,false,""];let cursor=0;
const React={...fakeReact,useState:value=>{const i=cursor++;if(!(i in slots))slots[i]=value;return [slots[i],next=>{slots[i]=next}]},Fragment:Symbol("fragment")};
const app=bundle.factory(name=>{if(name==="react")return React;if(name==="react/jsx-runtime")return {jsx:React.createElement,jsxs:React.createElement};throw Error(name)});
const render=()=>{cursor=0;return app.__ChatAccess({paired:true})};
const find=(tree,label)=>{if(!tree||typeof tree!=="object")return undefined;if(tree.props?.["aria-label"]===label)return tree;for(const child of tree.children||[]){const found=find(child,label);if(found)return found}};
let actions=[];
globalThis.fetch=async(url,options)=>{actions.push(options.headers);return {ok:true,json:async()=>({...initial,deviceRemote:{supported:true,pending:[],trusted:[row]}})}};
const first=render();
assert(!find(first,"确认信任设备 "+row.fingerprint));
find(first,"核对设备 "+row.fingerprint).props.onClick();
assert.equal(actions.length,0);
await find(render(),"确认信任设备 "+row.fingerprint).props.onClick();
assert.equal(actions[0]["x-gallery-action"],"chat-device-approve");
assert.equal(actions[0]["x-gallery-device"],row.id);
await find(render(),"撤销设备 "+row.fingerprint).props.onClick();
assert.equal(actions[1]["x-gallery-action"],"chat-device-revoke");
console.log("PASS desktop component: no automatic consent, two-step visible fingerprint approval, revoke");

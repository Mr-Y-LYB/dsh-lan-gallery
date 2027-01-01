// Device identity and explicit consent are independent of legacy gallery/session pairing.
// Only the encrypted chat transport may supply a proof; the browser must never provide it.
import {createHash,randomBytes} from "node:crypto";
import {readFileSync,writeFileSync,renameSync,unlinkSync} from "node:fs";

const HEX=/^[a-f0-9]{64}$/;
const PAIR=/^[a-f0-9]{32}$/;
const PENDING_MS=2*60*1000, MAX_PENDING=16, MAX_TRUSTED=8;
const hash=(domain,value)=>createHash("sha256").update(domain+"\0"+value).digest("hex");
const fingerprint=id=>id.slice(0,12).toUpperCase().match(/.{4}/g).join("-");
const publicRow=(id,time)=>({id,fingerprint:fingerprint(id),time});

export function deviceTrust({file,pairing,now=Date.now,onRevoke=()=>{}}){
  let binding=null, loaded=false, trusted=new Map(),pending=new Map();
  function persist(next,bound=binding){
    const tmp=file+"."+randomBytes(8).toString("hex")+".tmp";
    try{
      writeFileSync(tmp,JSON.stringify({version:1,pairing:bound,trusted:Array.from(next,([id,time])=>({id,time}))}),{mode:0o600,flag:"wx"});
      renameSync(tmp,file);
    }finally{try{unlinkSync(tmp)}catch{}}
  }
  function clearMemory(){
    const previous=trusted;
    trusted=new Map();pending.clear();
    for(const id of previous.keys())onRevoke(id);
  }
  function sync(){
    const pair=pairing(),next=typeof pair==="string"&&PAIR.test(pair)?hash("dshgallery-trust-pair-v1",pair):null;
    if(loaded&&binding===next)return;
    if(loaded){
      binding=next;
      clearMemory();
      // Forget prior pairing even when it is deliberately reused later.
      persist(trusted);
      return;
    }
    loaded=true;
    binding=next;
    try{
      const value=JSON.parse(readFileSync(file,"utf8"));
      if(value.version!==1||!Array.isArray(value.trusted)||value.trusted.length>MAX_TRUSTED)return;
      if(!next||value.pairing!==next){
        // If a host was restarted with no pairing or a different pairing, invalidate
        // recorded consent instead of allowing it to revive on another restart.
        persist(new Map());return;
      }
      const rows=new Map();
      for(const row of value.trusted){
        if(!row||typeof row.id!=="string"||!HEX.test(row.id)||!Number.isSafeInteger(row.time)||row.time<0||rows.has(row.id))return;
        rows.set(row.id,row.time);
      }
      trusted=rows;
    }catch{} // absent or invalid consent never implicitly grants access
  }
  function clean(){
    const t=now();
    for(const [id,time] of pending)if(t<time||t-time>=PENDING_MS)pending.delete(id);
    return t;
  }
  function status(){
    sync();clean();
    return {pending:Array.from(pending,([id,time])=>publicRow(id,time)),trusted:Array.from(trusted,([id,time])=>publicRow(id,time))};
  }
  function observe(proof){
    sync();const time=clean();
    if(!binding||typeof proof!=="string"||!HEX.test(proof))return null;
    const id=hash("dshgallery-trust-device-v1",proof);
    if(trusted.has(id))return {id,fingerprint:fingerprint(id),trusted:true};
    if(!pending.has(id)&&pending.size<MAX_PENDING)pending.set(id,time);
    return {id,fingerprint:fingerprint(id),trusted:false};
  }
  function allowed(id){sync();return !!binding&&typeof id==="string"&&trusted.has(id)}
  function approve(id){
    sync();const time=clean();
    if(!binding||typeof id!=="string"||!HEX.test(id)||!pending.has(id))throw Error("设备确认已过期，请在手机重新发起远控请求");
    if(trusted.size>=MAX_TRUSTED)throw Error("已达可信设备上限，请先撤销不再使用的手机");
    const next=new Map(trusted);next.set(id,time);
    persist(next);
    trusted=next;pending.delete(id);
    return status();
  }
  function revoke(id){
    sync();clean();
    if(typeof id!=="string"||!HEX.test(id))throw Error("设备无效");
    if(!trusted.has(id)){
      if(!pending.delete(id))throw Error("设备不存在或已撤销");
      return status();
    }
    const next=new Map(trusted);next.delete(id);
    persist(next);trusted=next;pending.delete(id);onRevoke(id);
    return status();
  }
  function reset(){
    sync();
    // Persistence must succeed before the desktop can claim that revocation succeeded.
    persist(new Map());clearMemory();
    return status();
  }
  return {observe,status,approve,revoke,reset,allowed};
}

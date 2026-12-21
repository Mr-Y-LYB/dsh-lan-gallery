import assert from "node:assert/strict";
import child from "node:child_process";
import {syncBuiltinESMExports} from "node:module";
import {EventEmitter} from "node:events";
import {setImmediate as tick} from "node:timers/promises";
import {mock} from "node:test";
import {newKey,tunnel} from "../lib/remote.js";

// 只模拟进程、网络和时钟，不启动外部转发或访问真实图库。
const timers=new Map(),processes=[];
mock.method(globalThis,"setTimeout",(fn,ms)=>{timers.set(fn,ms);return fn});
mock.method(globalThis,"clearTimeout",fn=>timers.delete(fn));
mock.method(child,"execFileSync",()=>{});
mock.method(child,"spawn",name=>{
  const proc=Object.assign(new EventEmitter(),{name,stdout:new EventEmitter(),stderr:new EventEmitter(),
    kill(){this.killed=true;this.emit("close")}});
  processes.push(proc);
  return proc;
});
syncBuiltinESMExports();
let announced=0;
mock.method(globalThis,"fetch",async(path,opts)=>{
  if(path.startsWith("https://ntfy.sh/")){announced++;return new Response(null)}
  throw new DOMException("模拟无响应","TimeoutError");
});
async function advance(ms){
  const at=[...timers.keys()].find(fn=>timers.get(fn)===ms);
  assert(at,"缺少定时器 "+ms);
  timers.delete(at);
  await at();
  await tick();
}
const stop=tunnel(newKey(),assert.fail,()=>{});
try{
  await tick();
  processes[0].stderr.emit("data","status 429");
  assert([...timers.values()].includes(300000));
  assert.equal(processes[1].name,"ssh");
  processes[1].stdout.emit("data","https://first.free.pinggy.net");
  await tick();
  assert.equal(announced,1);
  await advance(3600000);
  assert(processes[1].killed);
  await advance(0);
  assert.equal(processes[2].name,"ssh");
  processes[2].stdout.emit("data","https://second.run.pinggy-free.link");
  await tick();
  assert.equal(announced,2);
  await advance(300000);
  assert.equal(processes[3].name,"cloudflared");
  processes[3].stderr.emit("data","https://fixture.trycloudflare.com Registered tunnel connection");
  await tick();
  assert.equal(announced,3);
  await advance(60000);
  assert(!processes[2].killed);
  await advance(12000);
  assert(processes[2].killed);
  assert(!processes[3].killed);
  assert.equal(announced,4);
  assert(![...timers.values()].includes(3600000));
  console.log("PASS 免费转发到期自动换址、连续两次检测失败切换、Cloudflare 不受定时换址影响");
}finally{
  stop();
  mock.restoreAll();
  syncBuiltinESMExports();
}
assert.equal(timers.size,0);

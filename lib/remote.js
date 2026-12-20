import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";

const HOST = /^https:\/\/[a-z0-9-]+\.(?:trycloudflare\.com|free\.pinggy\.net|run\.pinggy-free\.link)$/;
const MAX_AGE = 120000;
export const newKey = () => randomBytes(16).toString("hex");

function derive(key, purpose) {
  return createHmac("sha256", Buffer.from(key, "hex")).update("dsh-gallery/v1/" + purpose).digest();
}
function seal(key, purpose, data) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(key, purpose), nonce);
  const bytes = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]);
}
function open(key, purpose, data) {
  if (data.length < 28) throw Error("消息不完整");
  const cipher = createDecipheriv("aes-256-gcm", derive(key, purpose), data.subarray(0,12));
  cipher.setAuthTag(data.subarray(12,28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
}

const channel = key => "https://ntfy.sh/dsg-" + derive(key,"topic").toString("hex").slice(0,40);
async function announce(key, url, signal) {
  const response = await fetch(channel(key), {
    method:"POST", redirect:"error", headers:{Firebase:"no"},
    body:seal(key,"address", JSON.stringify({url, time:Date.now()})).toString("base64url"),
    signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])
  });
  await response.body?.cancel();
  if (!response.ok) throw Error("地址同步失败 HTTP " + response.status);
}
async function discover(key) {
  const response = await fetch(channel(key) + "/json?poll=1&since=latest", {
    signal:AbortSignal.timeout(12000),redirect:"error"
  });
  if (!response.ok) throw Error("地址服务暂不可用");
  const line = (await response.text()).trim().split("\n").pop();
  if (!line) throw Error("未找到电脑，请核对配对码及电脑端连接状态");
  const {url,time} = JSON.parse(open(key,"address",Buffer.from(JSON.parse(line).message,"base64url")));
  if (!HOST.test(url) || Math.abs(Date.now()-time)>12*3600000) throw Error("电脑地址已过期");
  return url;
}

export const allowed = (method,path) => method === "GET"
  ? /^\/(?:list|meta|[ijtv]\/[a-f0-9]{32}(?:\.jpg)?)$/.test(path)
  : method === "DELETE" && /^\/d\/[a-f0-9]{32}$/.test(path);

export function encryptedServer(key, local) {
  const seen = new Map();
  return createServer(async (req,res)=>{
    const deny = () => res.writeHead(404).end();
    if (req.method!=="POST" || req.url!=="/v1" || !(Number(req.headers["content-length"])<=1024)) return deny();
    try {
      const chunks=[];
      for await (const chunk of req) chunks.push(chunk);
      const {id,time,path,method} = JSON.parse(open(key,"request",Buffer.concat(chunks)));
      const now=Date.now();
      for (const [k,expiry] of seen) if(expiry<now) seen.delete(k);
      if (!Number.isFinite(time) || Math.abs(now-time)>MAX_AGE || !/^[a-f0-9]{32}$/.test(id)
          || seen.has(id) || !allowed(method,path)) return deny();
      seen.set(id,time+MAX_AGE);
      const {status,type,body}=await local(method,path);
      const header=Buffer.from(JSON.stringify({status,type})+"\n");
      const packet=seal(key,"reply/"+id,Buffer.concat([header,body]));
      res.writeHead(200,{"content-type":"application/octet-stream","cache-control":"no-store"});
      res.end(packet);
    } catch {
      // 无效密文不返回内部错误，也不暴露图库是否存在。
      deny();
    }
  });
}

export function phone(key) {
  let url="", pending, next=0;
  return async (method,path)=>{
    if (!url) {
      if (!pending) {
        if(Date.now()<next) throw Error("正在重新寻找电脑");
        next=Date.now()+6000;
        pending=discover(key).finally(()=>{pending=null});
      }
      url=await pending;
    }
    const current=url;
    const id=newKey();
    const data=seal(key,"request",JSON.stringify({id,time:Date.now(),method,path}));
    try {
      const response=await fetch(current+"/v1",{
        method:"POST",body:data,redirect:"error",
        signal:AbortSignal.timeout(path.startsWith("/i/")?240000:path==="/list"?15000:60000)
      });
      if(!response.ok) throw Error("通道暂不可用 HTTP "+response.status);
      const packet=open(key,"reply/"+id,Buffer.from(await response.arrayBuffer()));
      const end=packet.indexOf(10);
      const head=JSON.parse(packet.subarray(0,end));
      return {...head,body:packet.subarray(end+1)};
    } catch(error) {
      if(url===current && (path==="/list" || path==="/meta")) url="";
      throw error;
    }
  };
}

export function tunnel(key,local,report) {
  const server=encryptedServer(key,local);
  const lifetime=new AbortController();
  let useSSH=true;
  let proc, retry, publish, watchdog, failures=0;
  function run() {
    if(lifetime.signal.aborted)return;
    report("正在建立加密通道");
    const port=server.address().port;
    const ssh=useSSH;
    const options={windowsHide:true,stdio:["ignore","pipe","pipe"]};
    const identity=join(homedir(),".dsh","lan-gallery-ssh");
    if(ssh && !existsSync(identity)) {
      try {
        execFileSync("ssh-keygen",["-q","-t","ed25519","-N","","-C","dsh-gallery","-f",identity],
          {windowsHide:true,timeout:8000,stdio:"ignore"});
      } catch {useSSH=false;return run()}
    }
    const child=ssh ? spawn("ssh",[
      "-F","none","-o","BatchMode=yes","-o","IdentitiesOnly=yes","-p","443","-i",identity,"-o","IdentityAgent=none",
      "-o","UserKnownHostsFile=~/.dsh/lan-gallery-known-hosts","-o","StrictHostKeyChecking=accept-new",
      "-o","ServerAliveInterval=25","-o","ServerAliveCountMax=3","-o","ExitOnForwardFailure=yes",
      "-o","ConnectTimeout=15","-T","-R","0:127.0.0.1:"+port,"gallery@a.pinggy.io"
    ],options):spawn("cloudflared",["tunnel","--no-autoupdate","--protocol","http2","--url",
      "http://127.0.0.1:"+port],options);
    proc=child;
    let log="", url="", registered=false, ready=false, reason="连接中断";
    watchdog=setTimeout(()=>child.kill(),90000);
    async function sync() {
      if(proc!==child) return;
      try {
        await announce(key,url,lifetime.signal);
        if(proc!==child) return;
        failures=0;
        report(ssh?"跨网已就绪 · Pinggy":"跨网已就绪 · Cloudflare");
        publish=setTimeout(sync,3*3600000);
      } catch {
        if(proc!==child) return;
        report("地址同步失败，稍后自动重试");
        publish=setTimeout(sync,60000);
      }
    }
    function parse(data) {
      log=(log+data.toString()).slice(-32768);
      url ||= log.match(/https:\/\/[a-z0-9-]+\.(?:trycloudflare\.com|free\.pinggy\.net|run\.pinggy-free\.link)\b/)?.[0];
      if(ssh && url) registered=true;
      if(!ssh && log.includes("status 429")) reason="Cloudflare 限流";
      if(log.includes("Registered tunnel connection")) registered=true;
      if(url && registered && !ready) {
        ready=true;
        clearTimeout(watchdog);
        sync();
      }
    }
    child.stdout.on("data",parse);
    child.stderr.on("data",parse);
    child.on("error",e=>{reason=e.code==="ENOENT"?"未找到 "+(ssh?"ssh":"cloudflared"):"无法启动隧道"});
    child.on("close",()=>{
      if(proc!==child) return;
      proc=null;
      clearTimeout(watchdog);
      clearTimeout(publish);
      useSSH=ready?ssh:!ssh;
      const delay=Math.min(300,5*2**failures++);
      report(reason+"，"+delay+" 秒后重试");
      retry=setTimeout(run,delay*1000);
    });
  }
  server.on("error",()=>report("本机加密通道启动失败"));
  server.listen(0,"127.0.0.1",run);
  return ()=>{
    lifetime.abort();
    clearTimeout(watchdog);
    clearTimeout(retry);
    clearTimeout(publish);
    const child=proc;
    proc=null;
    child?.kill();
    server.close();
    server.closeAllConnections();
  };
}


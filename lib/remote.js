import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const HOST = /^https:\/\/[a-z0-9-]+\.(?:trycloudflare\.com|free\.pinggy\.net|run\.pinggy-free\.link)$/;
export const PART_SIZE=256*1024;
const MAX_PARTS=32;
const STREAM="application/x-dsh-gallery-parts";
const disconnected=error=>["UND_ERR_SOCKET","UND_ERR_CONNECT_TIMEOUT","ECONNRESET","EPIPE","ETIMEDOUT","ECONNREFUSED","ENOTFOUND","EAI_AGAIN"].includes(error.cause?.code);
const transient=error=>disconnected(error)||error.name==="TimeoutError"||error.name==="NetworkError";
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
async function discover(key,timeout) {
  const response = await fetch(channel(key) + "/json?poll=1&since=latest", {
    signal:AbortSignal.timeout(timeout),redirect:"error"
  });
  if (!response.ok) throw Error("地址服务暂不可用");
  const line = (await response.text()).trim().split("\n").pop();
  if (!line) throw Error("未找到电脑，请核对配对码及电脑端连接状态");
  const {url,time} = JSON.parse(open(key,"address",Buffer.from(JSON.parse(line).message,"base64url")));
  if (!HOST.test(url) || Math.abs(Date.now()-time)>12*3600000) throw Error("电脑地址已过期");
  return url;
}

export const allowed = (method,path) => method === "GET"
  ? /^\/(?:list|meta|feed|tiles\/[a-f0-9]{32}(?:,[a-f0-9]{32}){0,5}|part\/[a-f0-9]{32}\/(?:0|[1-9]\d{0,5})|[ijtv]\/[a-f0-9]{32}(?:\.jpg)?)$/.test(path)
  : method === "DELETE" && /^\/d\/[a-f0-9]{32}$/.test(path);

export function encryptedServer(key, local) {
  const seen = new Map();
  return createServer(async (req,res)=>{
    const deny = () => res.writeHead(404).end();
    if (req.method!=="POST" || req.url!=="/v1" || !(Number(req.headers["content-length"])<=1024)) return deny();
    try {
      const chunks=[];
      for await (const chunk of req) chunks.push(chunk);
      const {id,time,path,method,count} = JSON.parse(open(key,"request",Buffer.concat(chunks)));
      const now=Date.now();
      for (const [k,expiry] of seen) if(expiry<now) seen.delete(k);
      if (!Number.isFinite(time) || Math.abs(now-time)>MAX_AGE || !/^[a-f0-9]{32}$/.test(id)
          || seen.has(id) || !allowed(method,path)) return deny();
      seen.set(id,time+MAX_AGE);
      if(count && path.startsWith("/part/")){
        if(!Number.isInteger(count) || count<1 || count>MAX_PARTS)return deny();
        const prefix=path.slice(0,path.lastIndexOf("/")+1);
        const start=Number(path.slice(prefix.length));
        for(let n=0;n<count && !res.destroyed;n++){
          const {status,type,body,size:total}=await local(method,prefix+(start+n));
          if(status!==200)return res.destroy();
          const frame=seal(key,"part/"+id+"/"+n,Buffer.concat([Buffer.from(type+"\n"),body]));
          if(n===0){
            const headers={"content-type":STREAM,"cache-control":"no-store"};
            // 每一片具有相同的格式和认证开销，提前给出长度，同时逐片发送。
            if(total!==undefined){
              const bytes=Math.min(count*PART_SIZE,total-start*PART_SIZE);
              if(bytes<=(count-1)*PART_SIZE)return res.destroy();
              headers["content-length"]=bytes+count*(4+frame.length-body.length);
            }
            res.writeHead(200,headers);
          }
          const size=Buffer.alloc(4);
          size.writeUInt32BE(frame.length);
          await new Promise(resolve=>res.write(Buffer.concat([size,frame]),resolve));
        }
        return res.end();
      }
      const {status,type,body}=await local(method,path);
      const compressed=path==="/feed" || path.startsWith("/tiles/");
      const header=Buffer.from(JSON.stringify({status,type,compressed})+"\n");
      const packet=seal(key,"reply/"+id,Buffer.concat([header,compressed?deflateRawSync(body):body]));
      res.writeHead(200,{"content-type":"application/octet-stream","cache-control":"no-store"});
      res.end(packet);
    } catch {
      // 无效密文不返回内部错误，也不暴露图库是否存在。
      if(res.headersSent)res.destroy();
      else deny();
    }
  });
}

// HTTP 分段边界与图片分片无关。每片独立认证，连接中断只需补齐剩余部分。
async function receiveParts(response,key,id,stream,idle){
  let pending=Buffer.alloc(0), n=0;
  for await(const chunk of response.body){
    idle.refresh();
    pending=Buffer.concat([pending,chunk]);
    while(pending.length>=4){
      const len=pending.readUInt32BE();
      if(len>PART_SIZE+128 || n>=stream.count)throw Error("原图分片长度异常");
      if(pending.length<4+len)break;
      const data=open(key,"part/"+id+"/"+n,pending.subarray(4,4+len));
      const end=data.indexOf(10);
      if(end<0)throw Error("原图分片格式异常");
      stream.accept({status:200,type:data.toString("utf8",0,end),body:data.subarray(end+1)});
      n++;
      pending=pending.subarray(4+len);
      if(n===stream.count && !pending.length)return;
    }
  }
  if(n!==stream.count || pending.length)throw new DOMException("原图传输中断","NetworkError");
}

export function phone(key,initialUrl="") {
  let url=initialUrl, pending, next=0;
  async function locate(){
    if(!pending){
      if(!url && Date.now()<next){
        throw Error("正在重新寻找电脑");
      }
      pending=discover(key,url?4500:12000).then(address=>url=address).catch(error=>{
        next=Date.now()+4000;
        if(!url)throw error;
        return url;
      }).finally(()=>{pending=null});
    }
    return pending;
  }
  return async function send(method,path,signal,stream,retry=true){
    const current=url || await locate();
    signal?.throwIfAborted();
    const id=newKey();
    const data=seal(key,"request",JSON.stringify({id,time:Date.now(),method,path,count:stream?.count}));
    const stalled=new AbortController();
    const idle=stream && setTimeout(()=>stalled.abort(),12000);
    try {
      const response=await fetch(current+"/v1",{
        method:"POST",body:data,redirect:"error",
        signal:AbortSignal.any([stream?stalled.signal:AbortSignal.timeout(path.startsWith("/i/")?240000:path==="/list"||path==="/meta"||path.startsWith("/part/")?12000:path==="/feed"?20000:60000),...(signal?[signal]:[])])
      });
      if(!response.ok) {
        await response.body?.cancel();
        throw new DOMException("通道暂不可用 HTTP "+response.status,"NetworkError");
      }
      if(stream && response.headers.get("content-type")===STREAM){
        await receiveParts(response,key,id,stream,idle);
        return;
      }
      const packet=open(key,"reply/"+id,Buffer.from(await response.arrayBuffer()));
      const end=packet.indexOf(10);
      const head=JSON.parse(packet.subarray(0,end));
      const bytes=packet.subarray(end+1);
      return {...head,body:head.compressed?inflateRawSync(bytes):bytes};
    } catch(error) {
      if(signal?.aborted)throw error;
      if(stalled.signal.aborted)error=new DOMException("原图传输停滞","TimeoutError");
      // 单次失败不清空其他请求共用的地址。分片由 prepare 从断点续传。
      if(method==="GET" && retry && !initialUrl && (path==="/list" || path==="/feed" || stream)){
        if(current===url)await locate();
        if(!stream && (current!==url || disconnected(error)))return send(method,path,signal,undefined,false);
        if(stream && current!==url)stream.moved=true;
      }
      throw error;
    } finally {clearTimeout(idle)}
  };
}

export function tunnel(key,local,report) {
  const server=encryptedServer(key,local);
  const lifetime=new AbortController();
  let useSSH=false;
  let proc, retry, publish, watchdog, health, failures=0;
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
    let missed=0,expired=false;
    async function check(){
      if(proc!==child)return;
      try{
        const response=await phone(key,url)("GET","/meta",AbortSignal.timeout(15000));
        if(response.status!==200)throw Error("图库无响应");
        missed=0;
      }catch{
        if(proc!==child)return;
        if(++missed>=2){
          reason="跨网通道无响应";
          ready=false;
          child.kill();
          return;
        }
      }
      if(proc===child)health=setTimeout(check,missed?12000:60000);
    }
    watchdog=setTimeout(()=>child.kill(),30000);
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
      if(!ssh && !ready && log.includes("status 429")){
        reason="Cloudflare 限流";
        child.kill();
        return;
      }
      if(log.includes("Registered tunnel connection")) registered=true;
      if(url && registered && !ready) {
        ready=true;
        clearTimeout(watchdog);
        // Pinggy 免费地址的有效期为一小时。SSH 进程可能仍存活，不能只等 close。
        if(ssh)watchdog=setTimeout(()=>{
          if(proc!==child)return;
          expired=true;
          reason="正在更新跨网地址";
          child.kill();
        },3600000);
        health=setTimeout(check,60000);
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
      clearTimeout(health);
      clearTimeout(publish);
      useSSH=ready?ssh:!ssh;
      const delay=expired?0:!ready && !ssh && failures===0?1:Math.min(300,5*2**failures);
      failures++;
      report(reason+"，"+delay+" 秒后重试");
      retry=setTimeout(run,delay*1000);
    });
  }
  server.on("error",()=>report("本机加密通道启动失败"));
  server.listen(0,"127.0.0.1",run);
  return ()=>{
    lifetime.abort();
    clearTimeout(health);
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


// 手机本机引擎保存加密的最近列表和缩略图，退出 WebView 或端口变化后仍可先显示缓存。
export function mobileGallery(key, request, file, warn) {
  let items = [];
  const tiles = new Map(), previews = new Map(), originals = new Map();
  const folder=join(file+".originals",derive(key,"offline").toString("hex"));
  const savedIds=new Set();
  const diskPath=id=>join(folder,id+".bin");
  let storageError=false;
  try{
    if(existsSync(folder))for(const name of readdirSync(folder)){
      if(/^[a-f0-9]{32}\.bin$/.test(name))savedIds.add(name.slice(0,32));
    }
  }catch{warn("无法读取离线原图目录");storageError=true}
  function persist(id,image){
    if(closed || savedIds.has(id))return;
    const path=diskPath(id);
    try{
      mkdirSync(folder,{recursive:true,mode:0o700});
      const packet=seal(key,"original/"+id,Buffer.concat([Buffer.from(image.type+"\n"),image.body]));
      writeFileSync(path+".tmp",packet,{mode:0o600});
      renameSync(path+".tmp",path);
      savedIds.add(id);
      storageError=false;
      if(timer)flush();
    }catch{storageError=true;warn("离线原图写入失败，请检查剩余空间")}
  }
  function forget(id){
    savedIds.delete(id);
    try{rmSync(diskPath(id),{force:true})}catch{warn("无法清除离线原图")}
  }
  function restore(id){
    if(!savedIds.has(id))return;
    try{
      const data=open(key,"original/"+id,readFileSync(diskPath(id)));
      const end=data.indexOf(10);
      return {status:200,type:data.toString("utf8",0,end),body:data.subarray(end+1)};
    }catch(e){
      savedIds.delete(id);
      warn("离线原图读取失败，需要从电脑重新加载");
    }
  }
  try {
    const saved = JSON.parse(open(key,"mobile-cache",readFileSync(file)));
    items = saved.items;
    for (const [id,data] of saved.tiles) tiles.set(id,data);
  } catch(e) {
    if (e.code!=="ENOENT") warn("上次缓存无法读取，将重新同步");
  }

  let timer,closed=false,warming;
  const startup=new AbortController();
  function flush(){
    clearTimeout(timer);
    timer=null;
    const data=JSON.stringify({items,tiles:[...tiles].filter(([id])=>savedIds.has(id))
      .concat([...tiles].filter(([id])=>!savedIds.has(id)).slice(-120))});
    try {
      writeFileSync(file+".tmp",seal(key,"mobile-cache",data),{mode:0o600});
      renameSync(file+".tmp",file);
    } catch {warn("缩略图缓存写入失败")}
  }
  function save() {
    if(closed)return;
    clearTimeout(timer);
    timer=setTimeout(flush,300);
  }
  const result = data => ({status:200,type:"application/json",body:Buffer.from(JSON.stringify(data))});
  const snapshot = () => result({items,ready:[...tiles.keys()],saved:[...savedIds],storageError});
  // 当前原图和前后各两张共用五个位置，翻页时优先淘汰范围外的分片。
  async function prepare(id, index, signal, progress, center) {
    const item=items.find(row=>row.id===id);
    if(!item || index*PART_SIZE>=item.bytes) return result({missing:true});
    let entry=originals.get(id);
    if(!entry) {
      const full=restore(id);
      entry={parts:new Map(),received:full?item.bytes:0,full};
      if(originals.size>=5){
        const at=items.findIndex(row=>row.id===center);
        const keep=new Set();
        if(at>=0){
          for(let d=-2;d<=2;d++)keep.add(items[(at+d+items.length)%items.length].id);
        }
        const victim=[...originals.keys()].find(key=>!keep.has(key));
        originals.delete(victim??originals.keys().next().value);
      }
      originals.set(id,entry);
    }
    function accept(part){
      if(part.status!==200 || part.body.length!==Math.min(PART_SIZE,item.bytes-index*PART_SIZE))
        throw Error("原图分片不完整");
      if(!entry.full && !entry.parts.has(index)){
        entry.parts.set(index,part.body);
        entry.received+=part.body.length;
        progress?.(Math.floor(100*entry.received/item.bytes));
        if(entry.received===item.bytes){
          const chunks=Array.from({length:entry.parts.size},(_,i)=>entry.parts.get(i));
          entry.full={status:200,type:part.type,body:Buffer.concat(chunks)};
          entry.parts.clear();
          persist(id,entry.full);
        }
      }
      index++;
    }
    const total=Math.ceil(item.bytes/PART_SIZE);
    let retries=0,single=false;
    while(!entry.full && index<total){
      if(entry.parts.has(index)){
        if(!progress)break;
        index++;
        continue;
      }
      let count=1;
      while(count<MAX_PARTS && index+count<total && !entry.parts.has(index+count))count++;
      const start=index;
      const stream=progress&&!single?{count,accept}:undefined;
      try{
        const part=await request("GET","/part/"+id+"/"+index,signal,stream,retries<2);
        // 旧版电脑只返回第一片，仍可继续读取。
        if(part)accept(part);
        single=false;
      }catch(error){
        if(!progress || signal?.aborted || retries>=2 || !(stream?.moved||transient(error)))throw error;
        // 首片停滞只单取一片。新地址或已收到数据时继续批量传输，避免每片一次跨网往返。
        single=!!stream && !stream.moved && index===start;
        retries++;
        continue;
      }
      if(!progress)break;
    }
    return result({received:entry.received,complete:!!entry.full});
  }
  async function fetchImage(method,path,signal,progress,center) {
    if(path==="/recent") return snapshot();
    const id=path.split("/")[2]?.replace(/\.jpg$/,"");
    if(path.startsWith("/part/"))return prepare(id,Number(path.split("/")[3]),signal,progress,center);
    if(path.startsWith("/i/") || path.startsWith("/v/")){
      const full=originals.get(id)?.full || restore(id);
      if(full)return full;
    }
    if(path.startsWith("/t/") && tiles.has(id))
      return {status:200,type:"image/jpeg",body:Buffer.from(tiles.get(id),"base64")};
    if(previews.has(path)) return previews.get(path);
    const response=await request(method,path,signal);
    if(response.status!==200) return response;
    if(path.startsWith("/i/") && items.some(row=>row.id===id && row.bytes===response.body.length)){
      persist(id,response);
    }
    if(path==="/feed" || path==="/list" || path.startsWith("/tiles/")){
      const data=JSON.parse(response.body);
      let changed=false;
      if(data.items) {
        changed=items.length!==data.items.length || items.some((x,i)=>x.id!==data.items[i].id);
        items=data.items;
        if(changed){
          const valid=new Set(items.map(x=>x.id));
          for(const id of savedIds) if(!valid.has(id))forget(id);
          for(const id of originals.keys()) if(!valid.has(id)) originals.delete(id);
          for(const id of tiles.keys()) if(!valid.has(id)) tiles.delete(id);
          for(const path of previews.keys()) if(!valid.has(path.split("/")[2])) previews.delete(path);
        }
      }
      for(const [id,value] of Object.entries(data.tiles||{})) {
        tiles.set(id,value);
        changed=true;
      }
      if(changed) save();
      if(path.startsWith("/tiles/")) return result({ready:Object.keys(data.tiles)});
      return snapshot();
    }
    if(method==="DELETE"){
      forget(id);
      items=items.filter(x=>x.id!==id);
      tiles.delete(id);
      originals.delete(id);
      for(const name of previews.keys()) if(name.endsWith("/"+id)) previews.delete(name);
      save();
    } else if(/^\/(v|j)\//.test(path) && response.body.length<2400000){
      previews.set(path,response);
      if(previews.size>12) previews.delete(previews.keys().next().value);
    }
    return response;
  }
  return {
    warm(){
      if(items.length || warming)return;
      warming=fetchImage("GET","/feed",startup.signal).finally(()=>{warming=null});
      warming.catch(()=>{if(!closed)warn("首屏预取未完成，打开图库时将重新连接")});
    },
    fetchImage(method,path,signal,progress,center){
      if(path==="/feed" && warming)return warming;
      return fetchImage(method,path,signal,progress,center);
    },
    close(){closed=true;startup.abort();if(timer)flush()}
  };
}

import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHmac, createHash, timingSafeEqual, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer, request as httpRequest } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const HOST = /^https:\/\/[a-z0-9-]+\.(?:trycloudflare\.com|free\.pinggy\.net|run\.pinggy-free\.link)$/;
export const PART_SIZE=256*1024;
const MAX_PARTS=32;
const STREAM="application/x-dsh-gallery-parts";
const disconnected=error=>["UND_ERR_SOCKET","UND_ERR_CONNECT_TIMEOUT","ECONNRESET","EPIPE","ETIMEDOUT","ECONNREFUSED","ENOTFOUND","EAI_AGAIN"].includes(error.cause?.code);
const transient=error=>disconnected(error)||error.name==="TimeoutError"||error.name==="NetworkError";
const MAX_AGE = 120000;
// Large chat pieces use a distinct pre-body admission proof. Keep the
// existing unauthenticated request envelope/reader limit unchanged.
const CHAT_UPLOAD_LIMIT=192*1024;
const CHAT_UPLOAD_READERS=4;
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
async function announce(key, url, backup, signal) {
  const response = await fetch(channel(key), {
    method:"POST", redirect:"error", headers:{Firebase:"no"},
    body:seal(key,"address", JSON.stringify({url,backup,time:Date.now()})).toString("base64url"),
    signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])
  });
  await response.body?.cancel();
  if (!response.ok) throw Error("地址同步失败 HTTP " + response.status);
}
async function discover(key,timeout) {
  const response = await fetch(channel(key) + "/json?poll=1&since=latest", {
    signal:AbortSignal.timeout(timeout),redirect:"error"
  });
  if (!response.ok) {await response.body?.cancel();throw Error("地址服务暂不可用");}
  // Match the mobile announcement limit before decoding the authenticated value.
  let length=0;const parts=[];
  for await(const chunk of response.body){length+=chunk.length;if(length>65536)throw Error("地址公告超出上限");parts.push(chunk);}
  const line = Buffer.concat(parts,length).toString("utf8").trim().split("\n").pop();
  if (!line) throw Error("未找到电脑，请核对配对码及电脑端连接状态");
  const {url,backup,time} = JSON.parse(open(key,"address",Buffer.from(JSON.parse(line).message,"base64url")));
  const now=Date.now(), validity=12*3600000;
  if (typeof url!=="string" || !HOST.test(url) || !Number.isFinite(time) || time<=now-validity || time>now+validity) throw Error("电脑地址已过期");
  return [url,typeof backup==="string" && HOST.test(backup) && backup!==url?backup:"",performance.now()+Math.min(validity,time+validity-now)];
}

export const allowed = (method,path) => method === "GET"
  ? /^\/(?:list|meta|feed|tiles\/[a-f0-9]{32}(?:,[a-f0-9]{32}){0,5}|part\/[a-f0-9]{32}\/(?:0|[1-9]\d{0,5})|[ijtv]\/[a-f0-9]{32}(?:\.jpg)?)$/.test(path)
  : method === "DELETE" && /^\/d\/[a-f0-9]{32}$/.test(path);

export function encryptedServer(key, local, draw, chat) {
  const seen = new Map();
  let reading=0,readingUpload=0;
  const server=createServer(async (req,res)=>{
    const deny = () => res.writeHead(404).end();
    if (req.method!=="POST" || req.url!=="/v1") return deny();
    try {
      const size=Number(req.headers["content-length"]);
      if(!Number.isSafeInteger(size)||size<28||req.headers["transfer-encoding"])return deny();
      const large=size>(draw||chat?12288:1024);
      let admitted=null;
      if(large){
        if(!chat||size>CHAT_UPLOAD_LIMIT||readingUpload>=CHAT_UPLOAD_READERS)return deny();
        // Authenticate the exact encrypted packet *before* accepting a
        // larger body. A relay cannot forge the HMAC or change its length,
        // digest, time or request ID. Reserve the ID before reading to
        // prevent replay/admission amplification, even for an aborted body.
        const proof=req.headers["x-dsh-chat-upload"];
        const m=typeof proof==="string"&&proof.match(/^([a-f0-9]{32})\.([0-9]{13})\.([a-f0-9]{64})\.([a-f0-9]{64})$/);
        const now=Date.now();
        if(!m||Math.abs(now-Number(m[2]))>MAX_AGE)return deny();
        const [,id,time,digest,mac]=m;
        const expected=createHmac("sha256",derive(key,"chat-upload-admission/v1")).update("POST /v1 /chat piece."+id+"."+time+"."+size+"."+digest).digest();
        if(!timingSafeEqual(expected,Buffer.from(mac,"hex")))return deny();
        for(const [k,expiry] of seen)if(expiry<now)seen.delete(k);
        if(seen.size>=32768||seen.has(id))return deny();
        seen.set(id,Number(time)+MAX_AGE);
        admitted={id,time:Number(time),digest};
      }else if(reading>=32)return deny();
      let received=0;
      const chunks=[];
      const timeout=setTimeout(()=>req.destroy(),large?30000:15000).unref();
      if(large)readingUpload++;else reading++;
      try{
        for await(const chunk of req){
          received+=chunk.length;
          if(received>size)return deny();
          chunks.push(chunk);
        }
        if(received!==size)return deny();
      }finally{clearTimeout(timeout);if(large)readingUpload--;else reading--}
      const packetIn=Buffer.concat(chunks);
      if(admitted&&createHash("sha256").update(packetIn).digest("hex")!==admitted.digest)return deny();
      const {id,time,path,method,count,input} = JSON.parse(open(key,"request",packetIn));
      const drawing=draw && method==="POST" && path==="/draw";
      const chatting=chat && method==="POST" && path==="/chat";
      if(admitted&&(!chatting||input?.op!=="piece"||count||id!==admitted.id||time!==admitted.time))return deny();
      const now=Date.now();
      for (const [k,expiry] of seen) if(expiry<now) seen.delete(k);
      if (!Number.isFinite(time) || Math.abs(now-time)>MAX_AGE || !/^[a-f0-9]{32}$/.test(id)
          || (!admitted&&(seen.size>=32768 || seen.has(id))) || (!drawing && !chatting && !allowed(method,path))) return deny();
      if(!admitted)seen.set(id,time+MAX_AGE);
      if(count && path.startsWith("/part/")){
        if(!Number.isInteger(count) || count<1 || count>MAX_PARTS)return deny();
        const prefix=path.slice(0,path.lastIndexOf("/")+1);
        const start=Number(path.slice(prefix.length));
        for(let n=0;n<count && !res.destroyed;n++){
          const {status,type,body,size:total}=await local(method,prefix+(start+n),input);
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
      const {status,type,body}=await (drawing?draw(input):chatting?chat(input):local(method,path,input));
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
  server.keepAliveTimeout=30000;
  return server;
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
  let url=initialUrl, backup="",pending, next=0,checked=0,expiry=initialUrl?Infinity:0,revision=0;
  const valid=()=>!!url&&performance.now()<expiry;
  function switchBackup(failed){
    if(!valid()||failed!==url||!backup)return false;
    url=backup;backup="";revision++;return true;
  }
  async function locate(failed){
    if(failed&&valid()&&failed!==url)return url;
    if(failed&&switchBackup(failed))return url;
    if(!pending){
      if(!valid()&&Date.now()<next)throw Error("正在重新寻找电脑");
      const started=revision;
      checked=Date.now(); // also throttle failed opportunistic refreshes
      pending=discover(key,valid()?4500:12000).then(([first,second,until])=>{
        // A foreground failover that happened during this refresh wins.
        if(started===revision){
          if(!url||url===failed||(url!==first&&url!==second))
            url=first===failed&&second?second:first;
          const alternate=url===first?second:first;
          backup=alternate===failed?"":alternate;
          expiry=until;revision++;
        }
        if(!valid())throw Error("电脑地址已过期");
        return url;
      }).catch(error=>{
        next=Date.now()+4000;
        if(!valid())throw error;
        return url;
      }).finally(()=>{pending=null});
    }
    await pending;
    // If a shared refresh started before this foreground failure, don't send
    // back to the same failed host while its verified alternate is available.
    if(failed)switchBackup(failed);
    if(!valid())throw Error("电脑地址已过期");
    return url;
  }
  return async function send(method,path,signal,stream,retry=true,input){
    // The current authenticated route remains usable while renewing its
    // address in the background. If still listed, don't churn back to primary.
    if(!initialUrl&&valid()&&(path==="/list"||path==="/feed"||path==="/meta"||path==="/draw"&&input?.op==="ping")&&Date.now()-checked>60000)
      void locate().catch(()=>{});
    const current=valid()?url:await locate();
    signal?.throwIfAborted();
    const id=newKey();
    const data=seal(key,"request",JSON.stringify({id,time:Date.now(),method,path,input,count:stream?.count}));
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
      if(path==="/draw" && retry && !initialUrl){
        if(current===url)await locate(current);
        return send(method,path,signal,undefined,false,input);
      }
      if(method==="GET" && retry && !initialUrl && (path==="/list" || path==="/feed" || path.startsWith("/part/"))){
        if(current===url)await locate(current);
        if(!stream && (current!==url || (!path.startsWith("/part/") && disconnected(error))))return send(method,path,signal,undefined,false,input);
        if(stream && current!==url)stream.moved=true;
      }
      throw error;
    } finally {clearTimeout(idle)}
  };
}

function systemProxyPort(){
  if(process.platform!=="win32")return;
  let config;
  try{
    config=execFileSync("reg.exe",["query","HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],{windowsHide:true,timeout:3000,encoding:"utf8"});
  }catch{return}
  if(!/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(config))return;
  const port=Number(config.match(/ProxyServer\s+REG_SZ\s+(?:127\.0\.0\.1|localhost):(\d+)\s*$/im)?.[1]);
  if(port>0 && port<=65535)return port;
}

// Windows OpenSSH 不自动读取系统代理。只接收本机一次连接，目标固定为 Pinggy。
async function pinggyProxy(port,signal){
  const listener=createTcpServer(socket=>{
    listener.close();
    const target="a.pinggy.io:443";
    const req=httpRequest({host:"127.0.0.1",port,method:"CONNECT",path:target,headers:{Host:target}});
    req.on("connect",(res,upstream,head)=>{
      if(res.statusCode!==200 || socket.destroyed){upstream.destroy();socket.destroy();return}
      if(head.length)socket.write(head);
      upstream.on("error",()=>socket.destroy());
      upstream.on("close",()=>socket.destroy());
      socket.on("close",()=>upstream.destroy());
      socket.pipe(upstream).pipe(socket);
    });
    req.on("error",()=>socket.destroy());
    socket.on("error",()=>req.destroy());
    socket.on("close",()=>req.destroy());
    req.end();
  });
  signal.addEventListener("abort",()=>listener.close(),{once:true});
  return new Promise(resolve=>{
    listener.on("error",()=>resolve());
    listener.listen(0,"127.0.0.1",()=>resolve(listener.address()?.port));
  });
}

export function tunnel(key,local,report,useSystemProxy=false,draw,chat) {
  let lastTransfer=0;
  const server=encryptedServer(key,(method,path)=>{
    if(path.startsWith("/part/"))lastTransfer=Date.now();
    return local(method,path);
  },draw,chat);
  const lifetime=new AbortController();
  const routes=new Map();
  let publish, publishing=false,dirty=false;
  // 两个入口都只转发同一个加密接口。串行发布，防止旧地址覆盖新地址。
  async function sync(){
    clearTimeout(publish);
    if(lifetime.signal.aborted)return;
    if(publishing){dirty=true;return}
    const primary=routes.get(false),secondary=routes.get(true);
    if(!primary && !secondary){
      report("正在建立加密通道");
      return;
    }
    publishing=true;
    try{
      await announce(key,primary||secondary,primary?secondary:undefined,lifetime.signal);
      if(!lifetime.signal.aborted && !dirty){
        report("跨网已就绪 · "+(primary&&secondary?"Cloudflare + Pinggy":primary?"Cloudflare":"Pinggy"));
        publish=setTimeout(sync,3*3600000);
      }
    }catch{
      if(!lifetime.signal.aborted && !dirty){
        report("地址同步失败，稍后自动重试");
        publish=setTimeout(sync,60000);
      }
    }finally{
      publishing=false;
      if(dirty){dirty=false;sync()}
    }
  }
  function supervise(ssh){
    let proc,retry,watchdog,health,failures=0,proxyController;
    async function run(){
      if(lifetime.signal.aborted)return;
      const port=server.address().port;
      const options={windowsHide:true,stdio:["ignore","pipe","pipe"]};
      const identity=join(homedir(),".dsh","lan-gallery-ssh");
      if(ssh && !existsSync(identity)) {
        try {
          execFileSync("ssh-keygen",["-q","-t","ed25519","-N","","-C","dsh-gallery","-f",identity],
            {windowsHide:true,timeout:8000,stdio:"ignore"});
        } catch {retry=setTimeout(run,300000);return}
      }
      const proxy=ssh && useSystemProxy && failures%2===0 && systemProxyPort();
      proxyController=new AbortController();
      const bridge=proxy && await pinggyProxy(proxy,proxyController.signal);
      if(lifetime.signal.aborted)return;
      const child=ssh ? spawn("ssh",[
        "-F","none","-o","BatchMode=yes","-o","IdentitiesOnly=yes","-p",String(bridge||443),"-i",identity,"-o","IdentityAgent=none",
        ...(bridge?["-o","HostKeyAlias=[a.pinggy.io]:443"]:[]),
        "-o","UserKnownHostsFile=~/.dsh/lan-gallery-known-hosts","-o","StrictHostKeyChecking=accept-new",
        "-o","ServerAliveInterval=25","-o","ServerAliveCountMax=3","-o","ExitOnForwardFailure=yes",
        "-o","ConnectTimeout=15","-T","-R","0:127.0.0.1:"+port,bridge?"gallery@127.0.0.1":"gallery@a.pinggy.io"
      ],options):spawn("cloudflared",["tunnel","--no-autoupdate","--protocol","http2","--url",
        "http://127.0.0.1:"+port],options);
      proc=child;
      let log="", url="", registered=false, ready=false, limited=false;
      let missed=0,expired=false;
      async function check(){
        if(proc!==child)return;
        try{
          const response=await phone(key,url)("GET","/meta",AbortSignal.timeout(15000));
          if(response.status!==200)throw Error("图库无响应");
          missed=0;
        }catch{
          if(proc!==child)return;
          // 单线路正在传原图时，电脑自测可能与手机抢带宽。不要中断活跃下载。
          if(routes.size===1 && Date.now()-lastTransfer<90000)missed=0;
          else if(++missed>=2){
            child.kill();
            return;
          }
        }
        if(proc===child)health=setTimeout(check,missed?12000:60000);
      }
      watchdog=setTimeout(()=>child.kill(),30000);
      function parse(data) {
        if(proc!==child)return;
        log=(log+data.toString()).slice(-32768);
        url ||= log.match(/https:\/\/[a-z0-9-]+\.(?:trycloudflare\.com|free\.pinggy\.net|run\.pinggy-free\.link)\b/)?.[0];
        if(ssh && url) registered=true;
        if(!ssh && !ready && log.includes("status 429")){
          limited=true;
          child.kill();
          return;
        }
        if(log.includes("Registered tunnel connection")) registered=true;
        if(url && registered && !ready) {
          ready=true;
          failures=0;
          routes.set(ssh,url);
          clearTimeout(watchdog);
          // Pinggy 免费地址的有效期为一小时。SSH 进程可能仍存活，不能只等 close。
          if(ssh)watchdog=setTimeout(()=>{
            if(proc!==child)return;
            expired=true;
            child.kill();
          },3600000);
          health=setTimeout(check,60000);
          sync();
        }
      }
      child.stdout.on("data",parse);
      child.stderr.on("data",parse);
      child.on("error",e=>{if(e.code==="ENOENT")failures=6});
      child.on("close",()=>{
        if(proc!==child)return;
        proxyController.abort();
        proc=null;
        clearTimeout(watchdog);
        clearTimeout(health);
        if(routes.delete(ssh))sync();
        const delay=expired?0:limited?300:Math.min(300,5*2**failures);
        if(!expired)failures++;
        retry=setTimeout(run,delay*1000);
      });
    }
    run();
    lifetime.signal.addEventListener("abort",()=>{
      proxyController?.abort();
      clearTimeout(health);
      clearTimeout(watchdog);
      clearTimeout(retry);
      const child=proc;
      proc=null;
      child?.kill();
    },{once:true});
  }
  server.on("error",()=>report("本机加密通道启动失败"));
  server.listen(0,"127.0.0.1",()=>{
    if(lifetime.signal.aborted)return;
    report("正在建立加密通道");
    supervise(false);
    supervise(true);
  });
  return ()=>{
    lifetime.abort();
    clearTimeout(publish);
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
  const purpose=id=>"original/"+id+(byId.get(id)?.rev?"/"+byId.get(id).rev:"");
  function persist(id,image){
    if(closed || savedIds.has(id))return;
    const path=diskPath(id);
    try{
      mkdirSync(folder,{recursive:true,mode:0o700});
      const packet=seal(key,purpose(id),Buffer.concat([Buffer.from(image.type+"\n"),image.body]));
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
      const data=open(key,purpose(id),readFileSync(diskPath(id)));
      const end=data.indexOf(10);
      return {status:200,type:data.toString("utf8",0,end),body:data.subarray(end+1)};
    }catch(e){
      savedIds.delete(id);
      warn("离线原图读取失败，需要从电脑重新加载");
    }
  }
  try {
    const saved = JSON.parse(open(key,"mobile-cache",readFileSync(file)));
    if(!Array.isArray(saved.items)||saved.items.some(row=>!row?.id))throw Error("缓存索引损坏");
    items = saved.items;
    for (const [id,data] of saved.tiles) tiles.set(id,data);
  } catch(e) {
    if (e.code!=="ENOENT") warn("上次缓存无法读取，将重新同步");
  }

  // Keep the same object only as long as the indexed image is unchanged.
  // This also distinguishes removal followed by reinsertion of the same ID.
  let byId=new Map(items.map(row=>[row.id,row]));
  let sequence=0,applied=0;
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
    const item=byId.get(id);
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
      if(closed||byId.get(id)!==item)throw Error("图片已更换，请重新打开");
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
    // 大图先传 1 MiB，避免中转服务缓冲整张图时，手机一直拿不到首片。
    let retries=0,slow=!!entry.received,limit=slow?1:item.bytes>4*1024*1024?4:MAX_PARTS;
    while(!entry.full && index<total){
      if(entry.parts.has(index)){
        if(!progress)break;
        index++;
        continue;
      }
      let count=1;
      while(count<limit && index+count<total && !entry.parts.has(index+count))count++;
      const start=index;
      const started=Date.now();
      // 慢线路即使只补一片也要按数据到达刷新超时，不能限制整片的传输时长。
      const stream=progress && (limit>1 || slow)?{count,accept}:undefined;
      try{
        const part=await request("GET","/part/"+id+"/"+index,signal,stream,retries<3,item.rev?{rev:item.rev}:undefined);
        // 旧版电脑只返回第一片，仍可继续读取。
        if(part)accept(part);
        retries=0;
        if(limit<MAX_PARTS){
          const elapsed=Date.now()-started;
          if(elapsed<2500)limit=MAX_PARTS;
          else if(elapsed<5000)limit=Math.min(limit*2,MAX_PARTS);
          else if(elapsed>10000)limit=Math.max(1,Math.floor(limit/2));
        }
      }catch(error){
        // 只计算连续无进展的失败。换址前已校验的分片无需重新传输。
        if(index>start)retries=0;
        if(!progress || signal?.aborted || retries>=3 || !(stream?.moved||transient(error)))throw error;
        // 慢速线路先使用已成功接收的片数作为上限，避免每次都重新请求整段余量。
        slow=slow || Date.now()-started>=2500;
        if(slow)limit=Math.max(1,Math.min(4,index-start));
        else if(!stream)limit=MAX_PARTS;
        else if(!stream.moved)limit=index>start?4:1;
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
    const list=path==="/feed"||path==="/list", batch=path.startsWith("/tiles/");
    const order=list?++sequence:0;
    const row=byId.get(id);
    const requested=batch?new Map(id.split(",").map(key=>[key,byId.get(key)])):null;
    const expected=batch?{revs:Object.fromEntries([...requested].map(([key,item])=>[key,item?.rev]))}:
        row?.rev?{rev:row.rev}:undefined;
    const response=await request(method,path,signal,undefined,true,expected);
    if(response.status!==200) return response;
    if(closed||(!list&&!batch&&id&&byId.get(id)!==row))throw Error("图片已更换，请重新打开");
    if(path.startsWith("/i/") && row?.bytes===response.body.length){
      persist(id,response);
    }
    if(list||batch){
      if(list&&order<applied)return snapshot();
      const data=JSON.parse(response.body);
      let changed=false;
      if(list&&data.items){
        const next=data.items.map(row=>{
          const old=byId.get(row.id);
          return old&&old.bytes===row.bytes&&old.mtime===row.mtime&&old.rev===row.rev?old:row;
        });
        applied=order;
        changed=items.length!==next.length||items.some((row,i)=>row!==next[i]);
        if(changed){
          const index=new Map(next.map(row=>[row.id,row]));
          const current=id=>index.has(id)&&index.get(id)===byId.get(id);
          for(const id of savedIds)if(!current(id))forget(id);
          for(const id of originals.keys())if(!current(id))originals.delete(id);
          for(const id of tiles.keys())if(!current(id))tiles.delete(id);
          for(const path of previews.keys())if(!current(path.split("/")[2].slice(0,32)))previews.delete(path);
          items=next;
          byId=index;
        }
      }
      const ready=[];
      for(const [id,value] of Object.entries(data.tiles||{})){
        if(!byId.has(id)||(batch&&requested.get(id)!==byId.get(id)))continue;
        tiles.set(id,value);
        ready.push(id);
        changed=true;
      }
      if(changed)save();
      return batch?result({ready}):snapshot();
    }
    if(method==="DELETE"){
      applied=++sequence;
      byId.delete(id);
      forget(id);
      items=items.filter(x=>x.id!==id);
      tiles.delete(id);
      originals.delete(id);
      for(const name of previews.keys()) if(name.split("/")[2].slice(0,32)===id) previews.delete(name);
      save();
    } else if(/^\/(v|j)\//.test(path) && response.body.length<2400000){
      previews.set(path,response);
      if(previews.size>12) previews.delete(previews.keys().next().value);
    }
    return response;
  }
  return {
    assertRevision(id,rev){
      if(closed||!byId.has(id)||byId.get(id).rev!==rev)throw Error("图片已更换，请重新打开");
    },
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

export function drawClient(key) {
  const send=phone(key);
  return async (input,signal)=>{
    const response=await send("POST","/draw",signal,undefined,true,input);
    if(response.type==="image/png")return response.body;
    const result=JSON.parse(response.body);
    if(response.status!==200)throw Error(result.error);
    return result;
  };
}

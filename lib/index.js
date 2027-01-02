import {galleryMetadata,fileStamp,recorded,parseGenerationJSON} from "./generation.js";
import {jobIndex, thumbnailQueue, mapLimit} from "./desktop.js";
import {createHash} from "node:crypto";
import {nativeGallery} from "./native.js";
import {drawing} from "./comfy.js";
import {conversationBridge} from "./chat.js";
import {deviceTrust} from "./device-trust.js";
import {nativeRemote} from "./native-remote.js";
import {deviceChatRoute,desktopDecisionAllowed} from "./device-access.js";
import {readFileSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {allowed,newKey,phone,tunnel,mobileGallery,PART_SIZE} from "./remote.js";
import { open, cp, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, relative, normalize, isAbsolute } from "node:path";
import { createServer } from "node:http";


export const name = "lan-gallery";

/**
 * 配置 Schema。必须同步取得：cordis 的插件入口不允许顶层 await，
 * 带顶层 await 的模块会让 entry 永久停在 loading，进而拖垮整个 web boot。
 */
const requireFromHere = createRequire(import.meta.url);
let Config;
try {
  const loaded = requireFromHere("@deepseek-ai/schemastery");
  const z = loaded && loaded.default ? loaded.default : loaded;
  Config = z.object({
    role: z.union([z.const("auto"), z.const("source"), z.const("bridge")]).default("auto"),
    sourceUrl: z.string().default(""),
    token: z.string().default(""),
    port: z.natural().default(8765),
    bind: z.string().default("127.0.0.1"),
    generatedDir: z.string().default(""),
    galleryDir: z.string().default(""),
    title: z.string().default("电脑图库"),
    order: z.natural().default(11),
    pythonPath: z.string().default(""),
    thumbSize: z.natural().default(512),
    // 可独立更新的索引文件：发版时只改它，插件本身不用重装
    indexFile: z.string().default(""),
  });
} catch {
  Config = undefined;
}
export { Config };

const ID_RE = /^[0-9a-f]{32}$/;
const API_PREFIX = "/api/lan-gallery";
const LIST_LIMIT = 400;
function galleryDirOf(config) {
  if (config && typeof config.galleryDir === "string" && config.galleryDir.trim()) {
    return config.galleryDir.trim();
  }
  return join(homedir(), ".dsh", "qwen-studio", "images");
}

/** 列出图库里的图（只认 <32 位十六进制>/image.png）。 */
async function listImages(dir, limit = LIST_LIMIT, scanFs={readdir,stat}) {
  const names = await scanFs.readdir(dir);
  const rows = [];
  for (const entry of names) {
    if (!ID_RE.test(entry)) continue;
    const path = join(dir, entry, "image.png");
    try {
      const info = await scanFs.stat(path);
      if (!info.isFile() || info.size < 1024) continue; // 正在写入的半成品跳过
      rows.push({ id: entry, rev:fileStamp(path,info).slice(0,32), mtime: Math.round(info.mtimeMs / 100) / 10, bytes: info.size });
    } catch(e) {
      // Qwen's job folders may legitimately exist before image.png is written.
      // Other I/O failures do not establish that an existing image was deleted.
      if(e.code==="ENOENT"||e.code==="ENOTDIR")continue;
      throw e;
    }
  }
  rows.sort((a, b) => b.mtime - a.mtime);
  return rows.slice(0, limit);
}

async function readJob(dir, id, expectedPath, verify) {
  try {
    const path=join(dir,id,"job.json");
    if(await realpath(path)!==join(await realpath(dir),id,"job.json"))return null;
    const before=await stat(path);
    const raw=parseGenerationJSON(await readFile(path,"utf8"));
    if(fileStamp(path,before)!==fileStamp(path,await stat(path)))return null;
    // Revalidate on every lookup: a reused job ID must never expose another image's prompt.
    if(expectedPath!==undefined){
      if(raw?.external_path!==expectedPath)return null;
      const image=await stat(expectedPath);
      if(before.mtimeMs<image.mtimeMs)return null;
      if(verify)return verify(raw)||null;
      if(before.ctimeMs<image.ctimeMs)return null;
    }
    if(verify)return verify(raw)||null;
    const keys = ["prompt", "negative_prompt", "width", "height", "steps", "cfg", "seed", "sampler_name", "scheduler", "lora_names"];
    const out = {};
    for (const key of keys) {
      const value = raw?.[key];
      if((key==="prompt"||key==="negative_prompt")&&typeof value!=="string")continue;
      if(key==="lora_names"){
        const names=Array.isArray(value)?value.filter(x=>typeof x==="string"&&x.trim()):[];
        if(names.length)out[key]=names;
        continue;
      }
      if (value !== "" && (typeof value==="string"||Number.isFinite(value))) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * 把图库条目移到回收目录。
 *
 * Windows 上 rename 会因为文件正被其他进程持有而失败（EPERM/EBUSY），常见触发：
 *   - 手机上正打开着这张图，服务端还有未关闭的读流
 *   - 缩略图正在用 python 生成
 *   - qwen-studio 自己 watch 着 images 目录
 * 所以这里带递增延迟重试，全部失败再退回「复制 + 删除」。
 */
async function moveToTrash(src, dst) {
  await mkdir(dirname(dst), { recursive: true });

  // 幂等：连点或并发请求时，另一个请求可能已经把它删掉了。
  // 这时不该报错，否则用户会看到莫名其妙的「删除失败」。
  if (!existsSync(src)) {
    if (existsSync(dst)) return "already";
    throw new Error(`条目不存在: ${src}`);
  }

  let lastError;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await rename(src, dst);
      return "renamed";
    } catch (error) {
      lastError = error;
      if (!existsSync(src)) {
        if (existsSync(dst)) return "already";
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
    }
  }
  try {
    if (!existsSync(src)) throw lastError || new Error("源已不存在");
    await cp(src, dst, { recursive: true, force: true });
    await rm(src, { recursive: true, force: true });
    return "copied";
  } catch (error) {
    throw lastError || error;
  }
}


const json = (data,status=200) => ({status,type:"application/json",body:Buffer.from(JSON.stringify(data))});
const missing = () => json({error:"图片不存在"},404);

function send(res,{status,type,body}) {
  const cache = type.startsWith("image/") ? "private, max-age=86400" : "no-store";
  res.writeHead(status,{"content-type":type,"content-length":body.length,"cache-control":cache});
  res.end(body);
}

// generated 的文件名只在本机使用。用文件版本作为标识，避免同名重生成后误删或命中旧缓存。
export function library(config,scanFs={readdir,realpath,stat}) {
  const dir=galleryDirOf(config);
  const flat=config.generatedDir;
  const cache=join(dirname(dir),".thumbs");
  const files=new Map();
  const lookup=jobIndex(dir,ID_RE,readJob);
  const thumb=thumbnailQueue(cache,config.pythonPath);
  let snapshot, updated=0, scanning;
  async function scan() {
    if(!flat)return listImages(dir,LIST_LIMIT,scanFs);
    const rows=[], next=new Map();
    const root=await scanFs.realpath(flat);
    const dirs=[""];
    for(const sub of dirs){
      const folder=join(flat,sub);
      // A child already discovered by readdir disappearing before we scan it
      // is a race, not an authoritative deletion of all its cached pictures.
      // Keep skipping actual directory aliases/junctions exactly as before.
      if(sub && await scanFs.realpath(folder)!==join(root,sub))continue;
      const entries=await scanFs.readdir(folder,{withFileTypes:true});
      const images=[];
      for(const entry of entries) {
        if(entry.isDirectory()) dirs.push(join(sub,entry.name));
        else if(entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name)) images.push(entry.name);
      }
      const data=await mapLimit(images,8,async name=>{
        const path=join(folder,name);
        // This file was present when enumerated. Even ENOENT now is an
        // incomplete scan; never publish a destructive partial snapshot.
        const info=await scanFs.stat(path);
        if(!info.isFile())throw Error("gallery entry changed during scan");
        if(!info.size || Date.now()-info.mtimeMs<800) return;
        const id=createHash("sha256").update([path,info.size,info.mtimeMs].join("\n")).digest("hex").slice(0,32);
        next.set(id,{path,canonical:join(root,sub,name),stamp:fileStamp(join(root,sub,name),info),name,size:info.size,time:info.mtimeMs});
        return {id,rev:next.get(id).stamp.slice(0,32),bytes:info.size,mtime:info.mtimeMs/1000};
      });
      for(const row of data) if(row) rows.push(row);
    }
    files.clear();
    for(const [id,item] of next) files.set(id,item);
    return rows.sort((a,b)=>b.mtime-a.mtime);
  }
  async function list() {
    if(snapshot && Date.now()-updated<1500) return snapshot;
    scanning ||= scan().then(rows=>{snapshot=rows;updated=Date.now();return rows}).finally(()=>{scanning=null});
    return scanning;
  }
  // 最多六张小图合并成一次隧道往返。禁止把原文件作为缩略图批量传输。
  async function batch(ids,revs) {
    const tiles={};
    await Promise.all(ids.map(async id=>{
      const {status,body,type}=await handle("GET","/t/"+id,true,null,{rev:revs?.[id]});
      if(status===200 && type==="image/jpeg" && body.length<=65536) tiles[id]=body.toString("base64");
    }));
    return tiles;
  }
  const scanRetry=()=>json({error:"图库目录正在变化或暂时无法读取，请稍后刷新",code:"gallery_scan_retry"},503);
  async function handle(method,path,tileBatch=false,paired,expected){
    if(path==="/feed"||path==="/list"||path==="/meta"){
      let items;
      try{items=await list()}catch{return scanRetry()}
      if(path==="/list")return json({items,now:Date.now()/1000});
      if(path==="/meta")return json({role:"source",ok:true,count:items.length});
      const first=items.slice(0,6);
      return json({items,tiles:await batch(first.map(x=>x.id),Object.fromEntries(first.map(x=>[x.id,x.rev])))});
    }
    if(path.startsWith("/tiles/")) return json({tiles:await batch(path.slice(7).split(","),expected?.revs)});
    const [,kind,raw]=path.split("/");
    const id=raw.slice(0,32);
    if(flat && !files.has(id))try{await list()}catch{return scanRetry()}
    const file=files.get(id);
    if(flat && !file) return missing();
    const src=flat?file.path:join(dir,id,"image.png");
    if(flat) {
      const info=await stat(src).catch(e=>{if(e.code!=="ENOENT") throw e});
      if(!info || info.size!==file.size || info.mtimeMs!==file.time || await realpath(src)!==file.canonical) return missing();
    }
    // An image may be rewritten in place and its old mtime restored.
    // Match the opaque filesystem revision from the list before reading,
    // including every streamed part, even during the list cache window.
    const conflict=()=>json({error:"图片已更换，请重新打开"},409);
    const revision=info=>fileStamp(flat?file.canonical:src,info).slice(0,32);
    const rev=expected?.rev;
    if(rev!==undefined && (typeof rev!=="string"||rev!==revision(await stat(src))))return conflict();
    if(kind==="j") {
      // Only the authenticated tunnel supplies this capability. The public
      // route shape, query parameters and request headers cannot opt into it.
      if(paired&&!paired())return missing();
      const withText=!!paired&&path==="/j/"+id;
      if(!flat&&!withText)return json(await readJob(dir,id)||{});
      const canonical=flat?file.canonical:join(await realpath(dir),id,"image.png");
      const stamp=flat?file.stamp:fileStamp(canonical,await stat(src));
      async function unchanged(){
        return await realpath(src)===canonical&&fileStamp(canonical,await stat(src))===stamp;
      }
      if(!await unchanged() || (rev && rev!==revision(await stat(src))))return missing();
      const saved=flat?await recorded(join(homedir(),".dsh"),stamp):{};
      const image=await galleryMetadata(canonical,stamp,withText,flat?relative(flat,src):"image.png");
      // Never fill an absent branch from an external_path match. Even an
      // identical seed/CFG cannot prove two files have the same prompt.
      let data={...saved,...image.facts};
      delete data.prompt;
      delete data.negative_prompt;
      if(image.absent&&!Object.keys(saved).length){
        data=flat?await lookup(src):await readJob(dir,id)||{};
      }else if(image.recover){
        const verified=flat?await lookup(src,image.recover):await readJob(dir,id,undefined,image.recover)||{};
        Object.assign(data,verified);
      }else if(withText)Object.assign(data,image.text);
      if(!await unchanged()||(paired&&!paired()))return missing();
      return json(data);
    }
    if(kind==="d" && method==="DELETE") {
      let how;
      const info=await stat(src).catch(e=>{if(e.code!=="ENOENT")throw e});
      const prefix=info?id+"-"+revision(info):id;
      try {
        if(flat) {
          const trash=join(dirname(flat),"gallery-trash",id);
          await mkdir(trash,{recursive:true});
          await rename(src,join(trash,file.name));
          files.delete(id);
          how="renamed";
        } else {
          how=await moveToTrash(join(dir,id),join(dirname(dir),"trash",id));
        }
        updated=0;
        await rm(join(cache,id+".jpg"),{force:true});
        await rm(join(cache,id+"-view.jpg"),{force:true});
        await rm(join(cache,prefix+".jpg"),{force:true});
        await rm(join(cache,prefix+"-view.jpg"),{force:true});
        return json({ok:true,how});
      } catch {return json({error:"移动失败，请刷新图库后重试"},500)}
    }
    if(kind==="part"){
      const offset=Number(path.split("/")[3])*PART_SIZE;
      const handle=await open(src,"r");
      try {
        const info=await handle.stat();
        if(rev && revision(info)!==rev)return conflict();
        const size=info.size;
        const length=Math.min(PART_SIZE,size-offset);
        if(length<=0)return missing();
        const body=Buffer.alloc(length);
        const {bytesRead}=await handle.read(body,0,length,offset);
        if(rev && revision(await handle.stat())!==rev)return conflict();
        if(bytesRead!==length) return json({error:"原图已变化，请刷新"},409);
        const type=/\.jpe?g$/i.test(src)?"image/jpeg":/\.webp$/i.test(src)?"image/webp":"image/png";
        return {status:200,type,body,size};
      } finally { await handle.close() }
    }
    const stamp=rev||revision(await stat(src));
    const cacheId=id+"-"+stamp;
    const pathOnDisk=kind==="t"?await thumb(src,cacheId,config.thumbSize||256,tileBatch):
      kind==="v"?await thumb(src,cacheId+"-view",1200):src;
    const type=/\.jpe?g$/i.test(pathOnDisk)?"image/jpeg":/\.webp$/i.test(pathOnDisk)?"image/webp":"image/png";
    // Never load original PNGs into memory for a batch that only accepts small JPEGs.
    if(tileBatch && (pathOnDisk===src || type!=="image/jpeg"))return missing();
    try {
      const body=await readFile(pathOnDisk);
      if(revision(await stat(src))!==stamp)return conflict();
      return {status:200,type,body};
    }
    catch(e){if(e.code==="ENOENT")return missing();throw e}
  }
  // Match only files already indexed inside the paired gallery. Never resolve
  // arbitrary paths supplied by a phone, or expose a filesystem path in a reply.
  handle.resolveDelivered=async refs=>{
    if(!flat||!refs.length)return [];
    await list();
    const canonicalKey=p=>process.platform==="win32"?normalize(p).toLowerCase():normalize(p);
    const byPath=new Map([...files].map(([id,f])=>[canonicalKey(f.path),{id,f}]));
    const result=new Map();
    for(const ref of refs){
      if(!isAbsolute(ref.path))continue;
      const found=byPath.get(canonicalKey(ref.path));if(!found)continue;
      const {id,f}=found;
      try{
        if(await realpath(f.path)!==f.canonical||fileStamp(f.canonical,await stat(f.path))!==f.stamp)continue;
      }catch{continue}
      const previous=result.get(id);
      if(!previous||ref.turn>previous.turn)result.set(id,{id,turn:ref.turn,seq:ref.seq});
    }
    return [...result.values()].sort((a,b)=>a.turn-b.turn||a.seq-b.seq).slice(-64);
  };
  return handle;
}

function legacy(ctx,config,local) {
  const token=config.role==="source" && config.token || newKey();
  const server=createServer(async (req,res)=>{
    try {
      const url=new URL(req.url,"http://localhost");
      const path=url.pathname.replace(/^\/api\/lan-gallery\//,"/").replace(/^\/api\//,"/");
      if(req.method==="OPTIONS") return res.writeHead(204,{"access-control-allow-origin":"*"}).end();
      if(/^\/index(?:-[\w.-]+)?\.json$/.test(path)){
        const external=config.indexFile?.replace(/^~/,homedir());
        const src=external && existsSync(external)?external:new URL("../index.json",import.meta.url);
        return send(res,{status:200,type:"application/json",body:await readFile(src)});
      }
      if(req.headers["x-gallery-token"]!==token) return send(res,json({error:"需要配对"},403));
      if(!allowed(req.method,path)) return send(res,missing());
      send(res,await local(req.method,path,false,null,{rev:req.headers["x-gallery-revision"]||undefined}));
    } catch {send(res,json({error:"读取失败"},500))}
  });
  server.on("error",e=>ctx.logger?.warn?.("索引服务未启动："+e.code));
  server.listen(config.port||8765,config.bind||"127.0.0.1");
  return ()=>server.close();
}

export function apply(ctx,config={}) {
  const state=join(homedir(),".dsh","lan-gallery-device.json");
  const explicit=["source","bridge"].includes(config.role);
  const settings=existsSync(state)?JSON.parse(readFileSync(state,"utf8")):{};
  const source=explicit?config.role==="source":!!(settings.generatedDir || config.generatedDir ||
    (process.platform==="win32" && existsSync(galleryDirOf(config))));
  const local=source?library(explicit?config:{...config,...settings}):null;
  let key=explicit&&config.token?null:settings.key, fetchRemote, assertRevision, stop, status="", chat=null;
  let desktopRemote=null;
  const trust=source?deviceTrust({
    file:join(homedir(),".dsh","lan-gallery-trusted-phones.json"),pairing:()=>key,
    onRevoke:id=>desktopRemote?.revoke(id),
  }):null;
  function localAccessStatus(){
    return {...(chat?.localStatus()||{supported:false,granted:false,sessions:[]}),
      deviceRemote:{supported:desktopRemote?.supported===true,...(trust?.status()||{pending:[],trusted:[]})}};
  }
  const file=join(homedir(),".dsh","comfy-go.json");
  function createDrawing(scope,allowed){
    const paired=key;
    if(!paired||!existsSync(file))return;
    return drawing(file,{...config,...settings,scope:paired+"/"+scope,reviewWorkflows:scope.startsWith("session/"),historicalOnly:scope.startsWith("session/"),allowed:()=>paired===key&&allowed()});
  }
  if(source)ctx.inject(["agents","attachments"],owner=>{
    const native={};
    owner.inject(["sessionController","agentPresets"],host=>{
      native.sessionController=host.sessionController;native.agentPresets=host.agentPresets;
      host.effect(()=>()=>{delete native.sessionController;delete native.agentPresets}, "lan-gallery: session management");
    });
    owner.inject(["workspaceRegistry"],host=>{
      native.workspaceRegistry=host.workspaceRegistry;
      host.effect(()=>()=>{delete native.workspaceRegistry},"lan-gallery: workspace association");
    });
    owner.inject(["llm"],host=>{
      native.llm=host.llm;
      host.effect(()=>()=>{delete native.llm}, "lan-gallery: model catalog");
    });
    const instance=conversationBridge(owner,{native:()=>native,legacyReadOnly:true,resolveDelivered:refs=>local.resolveDelivered(refs),createDrawing:(id,allowed)=>createDrawing("session/"+id,allowed)});
    chat=instance;
    // Separate from both Gallery pairing and the old single-session grant. Native Gateway
    // receives a scoped, non-owner Peer; absent services never degrade to the local owner's Agent.
    owner.inject(["sessionQuery","workspaceRegistry","sessionController","remoteAccess","typertGateway","connection"],host=>{
      const engine=nativeRemote(host,{trusted:id=>trust.allowed(id),resolveDelivered:refs=>local.resolveDelivered(refs)});
      desktopRemote=engine;
      host.effect(()=>()=>{if(desktopRemote===engine)desktopRemote=null;engine.dispose();},"lan-gallery: scoped native phone remote");
    });
    // No Dshgallery agent-tool registration or tool guards: the native session owns execution.
    owner.effect(()=>()=>{instance.clear();if(chat===instance)chat=null},"lan-gallery: chat authorization");
  });
  const cacheFile=join(homedir(),".dsh","lan-gallery-cache.bin");
  const downloads="/sdcard/Download";
  async function clearCache(){
    await rm(cacheFile,{force:true});
    await rm(cacheFile+".originals",{recursive:true,force:true});
  }
  function connect(transport) {
    stop?.();
    stop=null;
    fetchRemote=null;
    status="";
    if(!key) return;
    if(source) {
      const draw=createDrawing("studio",()=>true);
      const current=key;
      const pairedGallery=(method,path,expected)=>local(method,path,false,()=>current===key,expected);
      stop=tunnel(key,pairedGallery,s=>{status=s},settings.useSystemProxy===true,draw,input=>deviceChatRoute(input,{valid:()=>current===key,trust,native:()=>desktopRemote,legacy:()=>chat}));
    }
    else {
      const mobile=mobileGallery(key,transport||phone(key),cacheFile,message=>ctx.logger?.warn?.(message));
      mobile.warm();
      fetchRemote=mobile.fetchImage;
      assertRevision=mobile.assertRevision;
      stop=mobile.close;
    }
  }
  ctx.effect(()=>{
    const close=source?legacy(ctx,config,local):null;
    connect();
    return ()=>{stop?.();close?.()};
  },"lan-gallery");
  async function pair(next,transport) {
    if(source&&next!==key)trust?.reset();
    writeFileSync(state+".tmp",JSON.stringify({...settings,key:next}),{mode:0o600});
    renameSync(state+".tmp",state);
    if(!source && key && key!==next){stop?.();await clearCache()}
    chat?.clear();key=next;
    connect(transport);
  }
  if(!source)ctx.inject(["dshGo","tools"],owner=>nativeGallery(owner,{
    pairing:()=>key,
    async pair(next,signal){
      const transport=phone(next);
      const check=await transport("GET","/meta",signal);
      if(check.status!==200)throw Error("电脑图库暂时无法读取");
      await pair(next,transport);
    }
  }));
  async function handler(req,res,peer) {
    const url=new URL(req.url,"http://localhost"),path=url.pathname.slice(API_PREFIX.length);
    try {
      // These are desktop control-plane actions, never phone tunnel methods. On DSH
      // versions that supply a native authenticated Peer, reject all non-owner peers.
      // Older hosts with no Peer retain only their previous loopback-only legacy path;
      // device-wide approvals below always require a positively identified owner.
      if(source&&["/pair","/disconnect","/code","/chat-access"].includes(path)){
        if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket?.remoteAddress)||
           (peer&&!desktopDecisionAllowed(req,peer))||
           (req.headers["sec-fetch-site"]&&!["same-origin","none"].includes(req.headers["sec-fetch-site"])))
          return send(res,json({error:"仅可在电脑的 DSH 所有者窗口管理配对和授权"},403));
      }
      if (path==="/device" && req.method==="GET") {
        return send(res,json({source,batch:!!fetchRemote,canSave:!!fetchRemote&&existsSync(downloads),partSize:PART_SIZE,paired:!!key||!!(explicit&&config.sourceUrl&&config.token),status,flat:!!settings.generatedDir||!!config.generatedDir}));
      }
      if(path==="/disconnect" && req.method==="POST" && req.headers["x-gallery-action"]==="pair"){
        trust?.reset();
        delete settings.key;
        writeFileSync(state+".tmp",JSON.stringify(settings),{mode:0o600});
        renameSync(state+".tmp",state);
        chat?.clear();key=null;
        connect();
        if(!source) await clearCache();
        return send(res,json({ok:true}));
      }
      if(path==="/pair" && req.method==="POST" && req.headers["x-gallery-action"]==="pair"){
        let next,transport;
        if(source) next=newKey();
        else {
          next=String(req.headers["x-gallery-code"]||"").toLowerCase();
          if(!/^[a-f0-9]{32}$/.test(next)) return send(res,json({error:"配对码应为 32 位"},400));
          transport=phone(next);
          const check=await transport("GET","/meta");
          if(check.status!==200) return send(res,json({error:"电脑图库暂时无法读取"},502));
        }
        await pair(next,transport);
        return send(res,json({ok:true}));
      }
      if(source && path==="/chat-access"){
        const address=req.socket?.remoteAddress;
        if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(address))
          return send(res,json({error:"会话授权仅允许电脑本机操作"},403));
      }
      if(source && path==="/chat-access" && req.method==="POST" &&
        ["chat-device-approve","chat-device-revoke"].includes(req.headers["x-gallery-action"])){
        if(!desktopDecisionAllowed(req,peer))return send(res,json({error:"请在本机 DSH 的已登录所有者窗口确认"},403));
        const approval=req.headers["x-gallery-action"]==="chat-device-approve", id=req.headers["x-gallery-device"];
        if(approval&&(!key||!desktopRemote?.supported))return send(res,json({error:"当前 DSH 不支持可信设备远控，请检查版本与配对"},409));
        try{if(approval)trust.approve(id);else trust.revoke(id);return send(res,json(localAccessStatus()));}
        catch{return send(res,json({error:"设备申请已过期或状态已改变，请刷新后重试"},409));}
      }
      if(source && path==="/chat-access" && req.method==="GET" && req.headers["x-gallery-action"]==="chat-list"){
        return send(res,json(peer?.principal?.kind==="owner"?localAccessStatus():(chat?.localStatus()||{supported:false,granted:false,sessions:[]})));
      }
      if(source && path==="/chat-access" && req.method==="POST" && req.headers["x-gallery-action"]==="chat-authorize"){
        if(!chat||!key)return send(res,json({error:"请先启用手机配对，且确保 DSH 会话可用"},409));
        const session=String(req.headers["x-gallery-session"]||"");
        try{
          if(session==="")chat.clear();else chat.authorize(session,{create:req.headers["x-gallery-chat-create"]==="1",models:req.headers["x-gallery-chat-model"]==="1"});
          return send(res,json(peer?.principal?.kind==="owner"?localAccessStatus():chat.localStatus()));
        }catch(e){return send(res,json({error:e.message},409));}
      }
      if(source && path==="/code" && req.method==="POST" && req.headers["x-gallery-action"]==="pair"){
        return send(res,json({code:key}));
      }
      if(fetchRemote && path==="/recent" && req.method==="GET") return send(res,await fetchRemote("GET",path));
      if(fetchRemote && req.method==="POST" && req.headers["x-gallery-action"]==="save" && /^\/save\/[a-f0-9]{32}$/.test(path)){
        const id=path.slice(6);
        const check=assertRevision,rev=req.headers["x-gallery-revision"]||undefined;
        try {check(id,rev)}catch{return send(res,json({error:"图片已更换，请重新打开"},409))}
        const image=await fetchRemote("GET","/i/"+id);
        try {check(id,rev)}catch{return send(res,json({error:"图片已更换，请重新打开"},409))}
        if(image.status!==200)return send(res,missing());
        const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[image.type];
        if(!ext)return send(res,json({error:"无法识别原图格式"},422));
        const name="gallery-"+id+"."+ext;
        try{
          await writeFile(join(downloads,name),image.body,{flag:"wx"});
          return send(res,json({message:"已保存至 Download"}));
        }catch(e){
          if(e.code==="EEXIST")return send(res,json({message:"Download 中已存在同名文件"}));
          return send(res,json({error:"无法写入 Download，请检查手机存储权限和空间"},500));
        }
      }
      if(!allowed(req.method,path)) return send(res,missing());
      const rev=req.headers["x-gallery-revision"]||url.searchParams.get("rev")||undefined;
      if(local) return send(res,await local(req.method,path,false,null,{rev}));
      if(fetchRemote) {
        if(req.method==="DELETE"||rev&&/^\/[ijvt]\//.test(path)){
          try {assertRevision(path.slice(3,35),rev)}catch{return send(res,json({error:"图片已更换，请重新打开"},409))}
        }
        const controller=new AbortController();
        if(req.method==="GET") res.once("close",()=>{if(!res.writableEnded) controller.abort()});
        if(path.startsWith("/part/") && req.headers["x-gallery-stream"]==="1"){
          // 本机 WebView 只接收进度字节，原文件收齐后仍通过 /i 读取。
          res.writeHead(200,{"content-type":"application/octet-stream","cache-control":"no-store, no-transform","x-content-type-options":"nosniff"});
          res.flushHeaders();
          const result=await fetchRemote(req.method,path,controller.signal,percent=>{
            // 0 是传输失败标志。超过 25 MiB 的原图首片进度可能不足 1%。
            if(percent<100 && !res.destroyed)res.write(Buffer.of(Math.max(1,percent)));
          },req.headers["x-gallery-center"]);
          if(!res.destroyed)res.end(Buffer.of(JSON.parse(result.body).complete?100:0));
          return;
        }
        const reply=await fetchRemote(req.method,path,controller.signal);
        if(!res.destroyed) send(res,reply);
        return;
      }
      if(explicit && config.sourceUrl && config.token) {
        const r=await fetch(config.sourceUrl.replace(/\/+$/,"")+API_PREFIX+path,{
          method:req.method,headers:{"x-gallery-token":config.token,...rev?{"x-gallery-revision":rev}:{}},redirect:"error",signal:AbortSignal.timeout(20000)
        });
        return send(res,{status:r.status,type:r.headers.get("content-type"),body:Buffer.from(await r.arrayBuffer())});
      }
      send(res,json({error:"请先配对电脑"},401));
    } catch(e) {
      if(res.destroyed) return;
      ctx.logger?.warn?.("图库请求失败 "+(e.code||e.name));
      // 进度流以 0 表示未完成。直接断开会让 WebView 自动重发后台预取。
      if(res.headersSent)return res.end(Buffer.of(0));
      send(res,json({error:source?"读取失败，请检查图库目录":"连接失败，请检查配对码和电脑端跨网状态"},source?500:502));
    }
  }
  ctx.inject(["webServer"],owner=>owner.effect(()=>owner.webServer.register({
    kind:"prefix",path:API_PREFIX,handler
  }),"lan-gallery: panel"));
}

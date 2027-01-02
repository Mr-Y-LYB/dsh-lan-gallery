import {randomBytes,createHash} from "node:crypto";
import {visibleMessage,deliveredReferences} from "./chat.js";
import {sessionLabel,brief} from "./session-label.js";

const KEY=/^[a-f0-9]{32}$/, DIGEST=/^[a-f0-9]{64}$/, ID=/^[A-Za-z0-9_-]{1,100}$/;
const PART=8192,FAST_PART=128*1024,MAX=4*1024*1024,TEXT_MAX=256*1024,TTL=120000;
const kind="dshgallery-device";
const hash=x=>createHash("sha256").update(x).digest("hex");
const random=()=>randomBytes(16).toString("hex");
const json=(data,status=200)=>({status,type:"application/json",body:Buffer.from(JSON.stringify(data))});
const fail=(error,status=409)=>json({error},status);
const role=(resource,actions)=>({name:"dshgallery:"+resource,resource,actions});
const globalRole=role("global",["session/list","session/create","models/catalog","agentPresets/list"]);
const workspaceRole=role("workspace",["session/create"]);
const readRole=role("session",["session/list"]);
const selectedRole=role("session",["session/events","session/state","session/projections","session/prompt","session/fork","session/selectModel"]);
const ordinary=h=>h&&ID.test(h.id)&&typeof h.cwd==="string"&&h.cwd.length>0&&
  (!h.origin||h.origin==="rewind")&&!h.delegationDepth;
const strings=x=>typeof x==="string"&&x.length<=200&&!/[\x00-\x1f\x7f]/.test(x);
const routeFrom=item=>item?.projections?.values?.modelSelection?.next||item?.projections?.values?.modelSelection?.lastUsed||null;
// Mirrors DSH desktop ui-workspace/tree.ts sessionVisible: only the currently
// selected provisional blank is listed. A running row is retained even if
// its blank projection has not caught up with the native turn start yet.
const visibleInDirectory=(d,item)=>item.blank!==true||item.running===true||d.selection?.id===item.sessionId;
const eventRows=page=>Array.isArray(page?.records)?page.records.filter(r=>r?.type==="event"&&Number.isSafeInteger(r.event?.seq)).map(r=>r.event):[];

export function nativeRemote(host,options) {
  const trust=options.trusted;
  const services=host?.sessionQuery&&host?.workspaceRegistry&&host?.typertGateway&&host?.connection&&host?.remoteAccess;
  const svc=name=>{try{return host.get?.(name)||host[name]}catch{return undefined}};
  const has=(name,method)=>typeof svc(name)?.[method]==="function";
  const management=()=>({create:has("sessionController","create"),fork:has("sessionController","fork"),models:has("sessionController","selectModel")&&has("modelController","catalog")});
  const devices=new Map(); let healthy=!!services&&["list","events","state","prompt"].every(m=>has("sessionController",m))&&typeof trust==="function"&&typeof host.sessionQuery.listSessions==="function"&&
    typeof host.workspaceRegistry.list==="function"&&typeof host.typertGateway.invoke==="function"&&
    typeof host.connection.createPeer==="function"&&typeof host.remoteAccess.registerPolicy==="function"&&typeof host.remoteAccess.invalidate==="function";
  let unregister,offStream;
  function trusted(id){try{return healthy&&DIGEST.test(id)&&trust(id)===true}catch{return false}}
  function alive(d){return !!d&&trusted(d.id)&&devices.get(d.id)===d&&!d.abort.signal.aborted}
  function eligible(d,id){
    if(!alive(d)||!d.files.has(id))return false;
    try {
      if(!Array.isArray(host.workspaceRegistry.archivedSessionIds)||host.workspaceRegistry.archivedSessionIds.includes(id))return false;
      const header=host.agents?.get?.(id)?.session?.header;
      return !header||ordinary(header);
    } catch{return false}
  }
  function bindings(p) {
    const d=p?.kind===kind&&devices.get(p.id);
    if(!alive(d)||p!==d.principal)return [];
    const result=[{role:globalRole,resource:{kind:"global"}}];
    const allowed=()=>alive(d)?{kind:"allow"}:{kind:"deny",reason:"device-revoked"};
    for(const id of d.workspaces.keys())result.push({role:workspaceRole,resource:{kind:"workspace",id},condition:allowed});
    for(const id of d.files.keys())if(eligible(d,id)){
      result.push({role:readRole,resource:{kind:"session",id},condition:({resource})=>eligible(d,resource.id)?{kind:"allow"}:{kind:"deny",reason:"session-unavailable"}});
      if(d.selection?.id===id)result.push({role:selectedRole,resource:{kind:"session",id},
        condition:({resource})=>eligible(d,resource.id)&&d.selection?.id===resource.id?{kind:"allow"}:{kind:"deny",reason:"session-not-selected"}});
    }
    return result;
  }
  if(healthy)try{unregister=host.remoteAccess.registerPolicy(kind,{bindings});if(typeof unregister!=="function")healthy=false}catch{healthy=false}
  function revoke(id){
    const d=devices.get(id);if(!d)return;
    devices.delete(id);d.abort.abort();d.files.clear();d.workspaces.clear();d.staging.clear();d.receipts.clear();d.selection=null;
    try{host.remoteAccess.invalidate(d.principal)}catch{}
    try{Promise.resolve(d.peer?.dispose()).catch(()=>{})}catch{}
  }
  function dispose(){healthy=false;try{offStream?.()}catch{};for(const id of [...devices.keys()])revoke(id);try{unregister?.()}catch{}}
  // Only visible assistant text is buffered, only for devices with this exact selected Session.
  // Native approval/reasoning/tool events are never forwarded by this observer.
  try{offStream=host.on?.("agent/assistant-stream",({agent,frame})=>{
    for(const d of devices.values()){
      const sel=d.selection;if(!sel||sel.id!==agent?.id||!eligible(d,sel.id)||!frame)continue;
      if(frame.type==="start"){sel.attempt=frame.attemptId;sel.stream=""}
      else if(frame.type==="chunk"&&sel.attempt&&sel.attempt===frame.attemptId&&frame.chunk?.type==="text-delta")
        sel.stream=((sel.stream||"")+String(frame.chunk.text||"")).slice(0,130000);
      else if(frame.type==="end"&&sel.attempt===frame.attemptId){sel.attempt=null;sel.stream=""}
    }
  })}catch{}
  function device(id){
    if(!trusted(id))return;
    let d=devices.get(id);if(d)return d;
    if(devices.size>=8)for(const old of [...devices.keys()])if(!trusted(old))revoke(old);
    if(devices.size>=8)return;
    const principal=Object.freeze({kind,id});
    let peer;try{peer=host.connection.createPeer({principal,interactions:"none"})}catch{return}
    if(!peer||peer.principal!==principal||peer.interactions!=="none"||typeof peer.dispose!=="function"){
      try{peer?.dispose?.()}catch{}
      return;
    }
    d={id,principal,peer,abort:new AbortController(),directoryGrant:random(),files:new Map(),workspaces:new Map(),presets:new Map(),selection:null,receipts:new Map(),staging:new Map(),summaries:new Map(),inventoryAt:0,busy:false};
    devices.set(id,d);return d;
  }
  async function invoke(d,namespace,method,args={}){
    if(!alive(d))throw Error("device unavailable");
    const value=await host.typertGateway.invoke({namespace,method,args,peer:d.peer,signal:d.abort.signal});
    if(!alive(d))throw Error("device unavailable");
    return value;
  }
  async function inventory(d,force=false){
    if(!force&&Date.now()-d.inventoryAt<1000)return;
    // Host-side metadata is used only to constrain the non-owner native policy, never forwarded raw.
    const rows=await host.sessionQuery.listSessions(d.abort.signal);
    if(!alive(d)||!Array.isArray(rows))throw Error("directory unavailable");
    const archived=host.workspaceRegistry.archivedSessionIds;
    const ws=host.workspaceRegistry.list();
    if(!Array.isArray(archived)||!Array.isArray(ws))throw Error("directory unavailable");
    d.files=new Map(rows.filter(r=>(r.formatStatus==="current"||r.live===true&&r.formatStatus!=="migration-required")&&ordinary(r.header)&&!archived.includes(r.header.id)).map(r=>[r.header.id,r]));
    d.workspaces=new Map(ws.filter(w=>w&&ID.test(w.id)&&Array.isArray(w.sessionIds)).map(w=>[w.id,{id:w.id,label:brief(w.title)||"工作区"}]));
    if(d.selection&&!eligible(d,d.selection.id)){d.selection=null;d.staging.clear()}
    d.inventoryAt=Date.now();host.remoteAccess.invalidate(d.principal);
  }
  async function directory(d){
    await inventory(d,true);
    const raw=await invoke(d,"session","list",{_request:{}});
    if(!Array.isArray(raw?.items))throw Error("directory unavailable");
    const visible=raw.items.filter(x=>x&&eligible(d,x.sessionId)&&(!x.origin||x.origin==="rewind")&&x.formatStatus!=="migration-required"&&visibleInDirectory(d,x));
    // Keep the selected provisional row first, as the native desktop does.
    const selected=visible.find(x=>x.sessionId===d.selection?.id&&x.blank===true);
    const ordered=selected?[selected,...visible.filter(x=>x!==selected)]:visible;
    const sessionList=ordered.slice(0,200).map(x=>{
      const a=host.agents?.get?.(x.sessionId);
      return {id:x.sessionId,...sessionLabel(a,x),state:x.running?"running":x.agentAvailable?"idle":"history",
        model:brief(routeFrom(x)?.model),blank:x.blank===true};
    });
    d.summaries=new Map(sessionList.map(x=>[x.id,x]));
    try {
      if(!has("agentPresets","remoteExportList"))throw Error("preset roster unavailable");
      const roster=await invoke(d,"agentPresets","list");
      d.presets=new Map((Array.isArray(roster?.presets)?roster.presets:[]).filter(p=>strings(p?.id)&&!p.broken).slice(0,100)
        .map(p=>[p.id,{id:p.id,label:brief(p.name||p.id),default:p.isDefault===true}]));
    }catch{d.presets.clear()}
    if(!alive(d))throw Error("device unavailable");
    return {deviceMode:true,trusted:true,directoryGrant:d.directoryGrant,sessionList,workspaces:[...d.workspaces.values()].slice(0,100),presets:[...d.presets.values()],management:management()};
  }
  async function select(d,id){
    if(!eligible(d,id))return false;
    if(d.selection?.id!==id){d.selection={id,grant:random(),routes:new Map()};d.staging.clear();host.remoteAccess.invalidate(d.principal)}
    return true;
  }
  function scoped(d,input){return !!d.selection&&input.session===d.selection.id&&input.grant===d.selection.grant&&eligible(d,d.selection.id)}
  async function state(d){
    const sel=d.selection;if(!sel||!eligible(d,sel.id))throw Error("session unavailable");
    const st=await invoke(d,"session","state",{request:{sessionId:sel.id}});
    if(d.selection!==sel||!eligible(d,sel.id))throw Error("session changed");
    if(!st||typeof st.running!=="boolean"||!Number.isSafeInteger(st.cursor))throw Error("state unavailable");
    return st;
  }
  async function snapshot(d,after=-1,receipt=null,dir){
    const sel=d.selection;
    if(!sel)return {...(dir||await directory(d)),available:false,message:"请选择或新建 DSH 会话"};
    const st=await state(d);
    const page=await invoke(d,"session","events",{request:{address:{kind:"session",sessionId:sel.id},maxMessages:100}});
    const events=eventRows(page);
    if(!Array.isArray(page?.records)||!Number.isSafeInteger(page.cursor))throw Error("history unavailable");
    const calls=new Map(events.filter(e=>e.type==="tool/call"&&typeof e.data?.callId==="string").map(e=>[e.data.callId,e]));
    const rows=events.filter(e=>e.seq>after).map(e=>visibleMessage(e,calls)).filter(Boolean);
    let bytes=0;const messages=[];
    for(let i=rows.length-1;i>=0;i--){const n=Buffer.byteLength(JSON.stringify(rows[i]));if(bytes+n>768*1024)break;bytes+=n;messages.unshift(rows[i]);}
    let delivered=[];try{if(options.resolveDelivered)delivered=await options.resolveDelivered(deliveredReferences(events));}catch{}
    const cached=d.summaries.get(sel.id);
    let model=cached?.model||"",p;try{
      p=await invoke(d,"session","projections",{request:{sessionId:sel.id}});
      model=brief(p?.values?.modelSelection?.next?.model||p?.values?.modelSelection?.lastUsed?.model)||model;
    }catch{}
    if(!alive(d)||d.selection!==sel||!eligible(d,sel.id))throw Error("session changed");
    const projections=p?.values;
    const blank=typeof projections?.sessionListMetadata?.blank==="boolean"?projections.sessionListMetadata.blank:
      (events.some(e=>e.type==="turn/start")?false:cached?.blank);
    // Native title can arrive after the initial prompt or be edited on desktop.
    // Refresh it from the already-authorized projection read on each snapshot.
    const label=sessionLabel(host.agents?.get?.(sel.id),{sessionId:sel.id,blank,updatedAt:cached?.updatedAt,projections:{values:projections}});
    const title=blank===true?"新会话":brief(projections?.title)||
      (label.label!=="未命名会话"?label.label:cached?.label==="新会话"?"未命名会话":cached?.label)||label.label;
    d.summaries.set(sel.id,{...cached,id:sel.id,label:title,blank:blank===true,updatedAt:label.updatedAt,model,state:st.running?"running":
      cached?.state==="history"&&st.active!==true?"history":"idle"});
    const r=d.receipts.get(receipt);
    return {...dir,deviceMode:true,trusted:true,directoryGrant:d.directoryGrant,available:true,session:sel.id,grant:sel.grant,title,
      management:{...management(),model,stop:false},status:st.running?"running":"idle",waiting:!!st.pendingInput?.length,delivered,
      localDraw:false,jobs:[],stream:st.running?sel.stream||"":"",messages,cursor:page.cursor,image:true,historyLimited:page.hasMore===true||rows.length!==messages.length,
      ...(r?.session===sel.id&&r.kind==="submit"&&r.accepted?{receipt}:{}),task:null};
  }
  async function mutate(d,input,kind,session,signature,work){
    if(!KEY.test(input.task))return fail("缺少操作标识",400);
    const old=d.receipts.get(input.task);
    if(old){
      if(old.signature!==signature||old.kind!==kind||old.session!==session)return fail("重复操作不一致",400);
      // An uncertain result is never automatically re-executed.
      if(!old.accepted)return fail("操作状态未知，请在电脑确认；不会重复执行",422);
      if((kind==="new_session"||kind==="fork_session")&&d.selection?.id!==old.result)return fail("会话已经切换，请从列表中选择");
      return json(await snapshot(d,-1,input.task,kind==="new_session"||kind==="fork_session"?await directory(d):undefined));
    }
    if(d.receipts.size>=2048)return fail("操作记录已达到上限，请重新连接");
    const r={kind,session,signature,accepted:false};d.receipts.set(input.task,r);
    // Reserved before native dispatch. Error is ambiguous at the transport boundary; no retry.
    try {r.result=await work();r.accepted=true;}catch{return fail("操作状态未知，请在电脑确认；不会重复执行",422);}
    return json(await snapshot(d,-1,input.task,kind==="new_session"||kind==="fork_session"?await directory(d):undefined));
  }
  async function submit(d,input){
    const {task,text,image}=input;
    if(!KEY.test(task)||typeof text!=="string"||Buffer.byteLength(text)>TEXT_MAX||
      (!text.trim()&&!image)||image!==undefined&&typeof image!=="string"||
      image&&(image.length>2796204||!/^[A-Za-z0-9+/]+={0,2}$/.test(image)))return fail("消息无效或过长",400);
    const id=d.selection.id;const content=[];
    if(text.trim())content.push({type:"text",text});
    if(image)content.push({type:"image",mediaType:"image/jpeg",data:image});
    // Native durable requestId deduplication; device namespace prevents cross-device collisions.
    const requestId=hash(d.id+":"+id+":"+task).slice(0,32);
    return mutate(d,input,"submit",id,hash(JSON.stringify([text,image||""])),async()=>{
      const value=await invoke(d,"session","prompt",{request:{sessionId:id,requestId,mode:"queue",content}});
      if(value?.accepted!==true)throw Error("not accepted");
    });
  }
  async function operation(d,input){
    const op=input?.op;
    if(op==="ping"||op==="directory"){const dir=await directory(d);return json(await snapshot(d,-1,null,dir))}
    // Stage chunks against the current selected grant without repeatedly reading the entire directory.
    // Always refresh before native mutations, while snapshots use a short cache.
    if(!["piece","begin","select_session"].includes(op))await inventory(d,!["snapshot","models"].includes(op));
    if(op==="select_session"){
      if(input.directoryGrant!==d.directoryGrant)return fail("会话列表已过期，请刷新");
      // Refresh the native list and allow only rows this device could actually
      // see, so a stale 0.7.0 row or guessed ID cannot select a hidden blank.
      const dir=await directory(d);
      if(!dir.sessionList.some(x=>x.id===input.target)||!await select(d,input.target))return fail("会话不可访问");
      return json(await snapshot(d,-1,null,await directory(d)));
    }
    if(op==="new_session"){
      if(!management().create)return fail("此 DSH 版本不支持创建会话");
      if(input.directoryGrant!==d.directoryGrant)return fail("会话列表已过期，请刷新");
      const request={};
      if(input.workspace){if(!d.workspaces.has(input.workspace))return fail("工作区不可用");request.workspaceId=input.workspace;}
      if(input.preset){
        const p=await invoke(d,"agentPresets","list");
        if(!p?.presets?.some(x=>x.id===input.preset&&!x.broken))return fail("Agent 预设不可用");
        request.agentPreset=input.preset;
      }
      return mutate(d,input,op,null,hash(JSON.stringify(request)),async()=>{
        const value=await invoke(d,"session","create",{request});
        await inventory(d,true);
        if(!await select(d,value?.sessionId))throw Error("created session unavailable");
        return value.sessionId;
      });
    }
    if(!scoped(d,input))return fail("会话授权已变化，请重新选择");
    if(op==="snapshot")return json(await snapshot(d,Number.isSafeInteger(input.after)?input.after:-1,input.receipt));
    if(op==="fork_session"){
      if(!management().fork)return fail("此 DSH 版本不支持分支");
      const id=d.selection.id;
      return mutate(d,input,op,id,hash(id),async()=>{
        const value=await invoke(d,"session","fork",{request:{sessionId:id,allowMigration:false}});
        await inventory(d,true);
        if(!await select(d,value?.sessionId))throw Error("forked session unavailable");
        return value.sessionId;
      });
    }
    if(op==="models"){
      if(!management().models)return fail("此 DSH 版本不支持模型目录");
      const catalog=await invoke(d,"models","catalog");
      const selected=await invoke(d,"session","projections",{request:{sessionId:d.selection.id}});
      const current=selected?.values?.modelSelection?.next||selected?.values?.modelSelection?.lastUsed||null;
      const routes=new Map(),models=[];
      for(const p of Array.isArray(catalog?.groups)?catalog.groups:[])if(strings(p?.id))for(const m of Array.isArray(p.models)?p.models:[])if(strings(m?.id)&&models.length<128){
        const id=hash(d.selection.grant+JSON.stringify([p.id,m.id])).slice(0,32);
        routes.set(id,{provider:p.id,model:m.id});
        models.push({id,label:brief(m.name||m.id),provider:brief(p.name||p.id),selected:p.id===current?.provider&&m.id===current?.model});
      }
      d.selection.routes=routes;
      return json({deviceMode:true,trusted:true,session:d.selection.id,grant:d.selection.grant,models});
    }
    if(op==="model_select"){
      if(!management().models)return fail("此 DSH 版本不支持选择模型");
      const route=d.selection.routes.get(input.model);
      if(!route)return fail("模型列表已变化，请刷新");
      const id=d.selection.id;
      const st=await state(d);
      if(st.running)return fail("正在执行任务，请等待结束再切换模型");
      return mutate(d,input,op,id,hash(JSON.stringify(route)),async()=>{
        const val=await invoke(d,"session","selectModel",{request:{sessionId:id,...route}});
        if(!val?.selected)throw Error("model not selected");
      });
    }
    if(op==="submit")return submit(d,input);
    // A native stop endpoint is Session-wide, not turn-scoped: do not interrupt an unrelated turn.
    if(op==="stop")return fail("请在电脑 DSH 中停止任务");
    if(op==="begin"){
      if(!KEY.test(input.task)||!Number.isSafeInteger(input.size)||input.size<1||input.size>MAX||!DIGEST.test(input.digest))return fail("上传参数无效",400);
      if(input.part!==undefined&&input.part!==PART&&input.part!==FAST_PART)return fail("分片大小无效",400);
      const old=d.staging.get(input.task);
      if(old&&(old.size!==input.size||old.digest!==input.digest))return fail("上传内容不一致",400);
      // Opt in to large chunks on first begin only; never upgrade an
      // existing legacy upload. The compatible downgrade below is one-way.
      if(!old){if(d.staging.size>=2)return fail("正在上传，请稍等");d.staging.set(input.task,{size:input.size,digest:input.digest,time:Date.now(),pieces:[],received:0,part:input.part===FAST_PART?FAST_PART:PART});}
      const up=d.staging.get(input.task);
      // Downgrade only before native dispatch. Already authenticated bytes
      // are moved into legacy-sized views without discarding or re-uploading
      // them; a retry can never mix incompatible chunk indices.
      if(input.part!==FAST_PART&&up.part===FAST_PART){
        const legacy=[];
        for(const piece of up.pieces)for(let at=0;at<piece.length;at+=PART)legacy.push(piece.subarray(at,at+PART));
        up.pieces=legacy;up.part=PART;
      }
      up.time=Date.now();
      return json({next:up.pieces.length,part:up.part});
    }
    if(op==="finish"&&!d.staging.has(input.task)){
      const old=d.receipts.get(input.task);
      if(old?.session===d.selection.id&&old.kind==="submit"&&old.accepted)return json(await snapshot(d,-1,input.task));
    }
    const up=d.staging.get(input.task);
    if(!up)return fail("上传已过期，请重试");
    if(op==="piece"){
      if(!Number.isSafeInteger(input.index)||input.index<0||input.index>up.pieces.length||typeof input.data!=="string"||! /^[A-Za-z0-9_-]+$/.test(input.data)||input.data.length>Math.ceil(up.part*4/3))return fail("分片无效",400);
      const part=Buffer.from(input.data,"base64url");
      if(part.length!==Math.min(up.part,up.size-input.index*up.part)||part.length<=0)return fail("分片长度异常",400);
      if(input.index<up.pieces.length){if(!part.equals(up.pieces[input.index]))return fail("分片内容不一致",400);}
      else {up.pieces.push(part);up.received+=part.length;}
      up.time=Date.now();return json({next:up.pieces.length});
    }
    if(op==="finish"){
      if(up.received!==up.size)return fail("上传未完成",400);
      const bytes=Buffer.concat(up.pieces);if(hash(bytes)!==up.digest)return fail("上传校验失败",400);
      let x;try{x=JSON.parse(bytes.toString("utf8"))}catch{return fail("上传格式不合法",400)}
      if(x.task!==input.task||x.grant!==input.grant||x.session!==input.session||x.op!=="submit")return fail("上传身份不一致",400);
      const result=await submit(d,x);if(d.receipts.has(input.task))d.staging.delete(input.task);return result;
    }
    return fail("不支持的对话操作",400);
  }
  async function remote(input,id){
    if(!healthy)return json({deviceMode:false,available:false,message:"当前 DSH 不支持安全远控"});
    if(!trusted(id))return json({deviceMode:true,trusted:false,available:false,message:"请在电脑确认信任此手机"});
    const d=device(id);if(!d)return fail("设备连接不可用");
    // Serialize transport requests per device so selection cannot interleave with an in-flight send.
    if(d.busy)return fail("正在同步，请稍候",429);
    d.busy=true;
    try {
      for(const [key,v] of d.staging)if(Date.now()-v.time>TTL)d.staging.delete(key);
      const result=await operation(d,input);
      // A revoked transport request must not release previously read session data.
      return alive(d)?result:fail("设备未授权或授权已撤销",403);
    }catch{return fail("原生 DSH 操作未完成，请刷新；不会自动重试",422)}
    finally{d.busy=false}
  }
  return {get supported(){return healthy},remote,revoke,dispose};
}

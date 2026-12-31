import {sessionDrawing} from "./draw-tools.js";
import {createHash,randomBytes} from "node:crypto";

const ID=/^[a-f0-9]{32}$/;
const SESSION=/^[A-Za-z0-9_-]{1,100}$/;
const MAX=4*1024*1024, PART=8192, TTL=120000, TEXT_MAX=256*1024;
const json=(data,status=200)=>({status,type:"application/json",body:Buffer.from(JSON.stringify(data))});
const fail=(message,status=409)=>json({error:message},status);
const digest=data=>createHash("sha256").update(data).digest("hex");
const cut=(str,max)=>String(str??"").slice(0,max);
const qwenImageTool=name=>typeof name==="string"&&/^qwen_(?:generate_image(?:$|_)|image_)/i.test(name);
const knownQwenImageTools=["qwen_generate_image",...["batch","cancel","connection","export","gallery","import","import_many","jobs","presets","reroll","resources","score","status"].map(name=>"qwen_image_"+name)];
const localRouteReason="手机发起的电脑 DSH 会话仅使用电脑原有 ComfyUI 本地工作流和已配置的规则。不要调用 Qwen 生图插件、远程网关或把参考编辑换成文生图；无法执行原工作流时请说明原因。";
function safeText(content){
  if(typeof content==="string")return content;
  return Array.isArray(content)?content.filter(x=>x?.type==="text"&&typeof x.text==="string").map(x=>x.text).join("\n"):"";
}
// Only explicit native deliverables from visible assistant messages/present events.
const imagePath=p=>typeof p==="string"&&p.length<=4096&&
  !/[\x00-\x1f\x7f]/.test(p)&&/^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(p)&&
  !p.split(/[\\/]/).some(x=>x===".."||x===".")&&/\.(png|jpe?g|webp)$/i.test(p);
export function deliveredReferences(events){
  let turn=0;const refs=[];
  for(const e of events){
    if(e.type==="user/message"&&e.data?.source?.kind==="user")turn=e.seq;
    const push=p=>{if(imagePath(p)){refs.push({path:p,turn,seq:e.seq});if(refs.length>256)refs.shift()}};
    if(e.type==="deliverables/presented"&&Array.isArray(e.data?.files)){
      for(const f of e.data.files.slice(0,64))push(f?.path);
    }
    if(e.type==="assistant/message"){
      const text=safeText(e.data?.message?.content).slice(0,262144)
        .replace(/(```|~~~)[\s\S]*?\1/g,"").replace(/`[^\n`]*`/g,"");
      // Native DSH uses angle-bracket destinations for paths containing spaces.
      for(const m of text.matchAll(/!?\[[^\]\n]{0,512}\]\(\s*(?:<([^<>\n]+)>|([^\s()]+))\s*\)/g))push(m[1]||m[2]);
    }
  }
  return refs;
}
function acceptedAgent(agent){
  // Top-level live, user-created session only; no callable generic runtime or subagent bridge.
  return agent&&SESSION.test(agent.id)&&!agent.session?.header?.parentSession&&!agent.session?.header?.meta?.parentSession&&
    !agent.session?.header?.delegationDepth&&!agent.session?.header?.meta?.delegationDepth&&agent.session?.header?.origin!=="subagent"&&typeof agent.followup==="function"&&
    typeof agent.session?.snapshotEvents==="function"&&Number.isSafeInteger(agent.session.seq)&&
    ["idle","running"].includes(agent.status);
}
function recent(agent,count=180){
  return agent.session.snapshotEvents(Math.max(0,agent.session.seq-count),agent.session.seq);
}
// Walk the exact session in bounded pages, independent of the mobile display window.
// Freeze the upper cursor; never pull events from another Agent or a future turn.
function* reverseEvents(agent){
  let end=agent.session.seq;
  if(!Number.isSafeInteger(end)||end<0)return;
  while(end>0){
    const start=Math.max(0,end-128),page=agent.session.snapshotEvents(start,end);
    if(!Array.isArray(page))return;
    // Never skip over unavailable events: that could associate an older turn.
    let expected=end-1;
    for(let i=page.length-1;i>=0;i--){
      const event=page[i];
      if(!event||event.seq!==expected)return;
      yield event;expected--;
    }
    if(expected!==start-1)return;
    end=start;
  }
}
function visibleMessage(event,calls){
  const d=event?.data;
  if(!d)return null;
  if(event.type==="user/message"&&d.source?.kind==="user"){
    const text=safeText(d.content),hasImage=Array.isArray(d.content)&&d.content.some(x=>x?.type==="image");
    return text||hasImage?{id:event.seq,role:"user",text:cut(text,130000),hasImage}:null;
  }
  if(event.type==="assistant/message"){
    const text=safeText(d.message?.content);
    return text?{id:event.seq,role:"assistant",text:cut(text,130000),hasImage:false}:null;
  }
  // Do not return tool args, results, raw logs, reasoning or system/developer messages.
  if(event.type==="tool/call"||event.type==="tool/result"){
    const start=event.type==="tool/call",id=start?d.callId:d.message?.toolCallId??d.message?.callId;
    const call=start?event:calls.get(id);
    const raw=call?.data?.name;
    const name=typeof raw==="string"&&/^[A-Za-z0-9_.-]{1,100}$/.test(raw)?raw:"tool";
    const source=name.startsWith("dshgallery_")?"dshgallery":name.startsWith("qwen_image_")?"qwen_image":"dsh";
    const state=start?"running":d.message?.isError?"failed":"completed";
    return {id:event.seq,role:"tool",tool:{name,source,state,call:call?.seq},
      text:start?"正在调用工具："+name:d.message?.isError?"工具执行失败":"工具执行完成"};
  }
  return null;
}

/** A capability-limited bridge to one desktop-authorized live Agent, not a general RPC proxy. */
export function conversationBridge(ctx,options={}){
  const makeMessage=options.makeMessage|| (async content=>{
    const {createUserMessage}=await import("@deepseek-ai/dsh-llm");
    const parts=content.some(x=>x.type==="image")?
      await ctx.attachments.admitPromptContent(content):content;
    return createUserMessage({content:parts,source:{kind:"user"}});
  });
  let mutation=null;
  let grant=null, active=null, stream="", attempt=null, paused=new Set();
  const done=new Map(), staging=new Map(), mobileTurns=new Map();
  // The phone relays the original user message unchanged. Temporarily remove
  // Qwen image tools from only that originating Agent, with a monotonic guard
  // for dynamic registrations and PTC nested calls. Never disable the plugin.
  function beginLocalRoute(a){
    finishLocalRoute(a);
    const marker={dispose:null};mobileTurns.set(a,marker);
    try{
      const tools=a.ctx?.tools;
      const names=new Set(knownQwenImageTools);
      for(const t of tools?.getAll?.()||[])if(qwenImageTool(t.name))names.add(t.name);
      if(typeof tools?.restrict==="function")marker.dispose=tools.restrict({deny:[...names]});
    }catch{/* Older hosts still use the pre-execute guard. */}
  }
  function finishLocalRoute(a){
    const marker=mobileTurns.get(a);if(!marker)return;
    mobileTurns.delete(a);try{marker.dispose?.()}catch{}
  }
  function localRouteDenial(exec){
    if(!qwenImageTool(exec?.name))return;
    let caller=exec?.agent;const seen=new Set();
    while(caller&&!seen.has(caller)&&seen.size<16){
      if(mobileTurns.has(caller))return localRouteReason;
      seen.add(caller);
      const header=caller.session?.header;const parent=header?.parentSession??header?.meta?.parentSession;
      const id=typeof parent==="string"?parent:parent?.id??parent?.sessionId;
      caller=typeof id==="string"?ctx.agents.get(id):null;
    }
  }
  function bindLocalRoute(host){
    if(typeof host.tools?.guard==="function")return host.tools.guard(localRouteDenial);
    return host.on("tools/pre-execute",async(exec,next)=>{const reason=localRouteDenial(exec);return reason?{kind:"deny",reason}:await next()});
  }
  function clearLocalRoutes(){for(const a of [...mobileTurns.keys()])finishLocalRoute(a)}
  const clear=()=>{grant=null;active=null;stream="";attempt=null;paused.clear();staging.clear();done.clear()};
  function agent(){const a=grant&&ctx.agents.get(grant.id);return acceptedAgent(a)&&a===grant.agent?a:null}
  function clean(){for(const [k,x] of staging)if(Date.now()-x.time>TTL)staging.delete(k)}
  function list(){
    return ctx.agents.list().filter(acceptedAgent).slice(0,80).map(a=>{
      // Labels never leave the authenticated local desktop control until a user grants a session.
      const last=recent(a,80).filter(e=>e.type==="user/message"&&e.data?.source?.kind==="user").at(-1);
      return {id:a.id,label:cut(safeText(last?.data?.content),52)||"空会话",state:a.status};
    });
  }
  function authorize(id,permissions={}){
    const a=ctx.agents.get(id);if(!acceptedAgent(a))throw Error("仅可授权正在运行的普通 DSH 会话");
    if(a.status!=="idle")throw Error("请等待当前任务结束，再授权该会话");
    clear();grant={id,agent:a,token:randomBytes(16).toString("hex"),
      permissions:{create:permissions.create===true,models:permissions.models===true},routes:new Map(),creation:new Set()};
    const current=grant;
    const authorized=()=>current===grant&&agent()===a;
    const draw=options.createDrawing?.(id,authorized);
    if(draw)grant.drawing=sessionDrawing(draw,id,authorized,()=>reverseEvents(a));
    return localStatus();
  }
  function capabilities(a){
    const native=options.native?.()||{};
    const create=!!(native.sessionController?.create&&native.agentPresets?.presetForSession&&native.llm&&a?.model?.current);
    return {create,fork:!!(create&&typeof native.sessionController?.fork==="function"),
      models:!!(native.llm?.listProviders&&native.llm?.listModels&&a?.model?.select)};
  }
  function localStatus(){const a=agent();return {supported:true,granted:!!a,session:a?grant.id:null,
    permissions:grant?.permissions,capabilities:capabilities(a||ctx.agents.list().find(acceptedAgent)),sessions:list()}}
  function currentModel(a){try{return a.model?.current()}catch{return null}}
  function ready(a){return agent()===a&&a.status==="idle"&&!active&&!staging.size&&
    !a.inbox?.nextTurn?.length&&!a.inbox?.nextStep?.length&&
    !grant?.drawing?.snapshot().some(j=>!["done","failed","cancelled"].includes(j.state))}
  function modelName(a){const model=currentModel(a);return typeof model?.model==="string"?cut(model.model,100):""}
  async function manage(a,input){
    const native=options.native?.()||{},captured=grant,cap=capabilities(a);
    if(mutation)return fail("正在更新会话，请稍候");
    if(input.op==="models"){
      if(!cap.models||!captured.permissions.models)return fail("请在电脑授权模型选择");
      const routes=new Map(),models=[];
      try{
        const providers=(await native.llm.listProviders()).slice(0,24);
        for(const p of providers){
          let list;try{list=await native.llm.listModels(p.id)}catch{continue}
          for(const m of list.slice(0,128)){
            if(models.length>=128)break;
            if(typeof p.id!=="string"||typeof m.id!=="string")continue;
            const id=digest(JSON.stringify([captured.token,p.id,m.id])).slice(0,32);
            routes.set(id,{provider:p.id,model:m.id});
            const cur=currentModel(a);
            models.push({id,label:cut(m.name||m.id,100),provider:cut(p.name||p.id,80),selected:cur?.provider===p.id&&cur?.model===m.id});
          }
        }
        if(grant!==captured||agent()!==a)return fail("会话授权已变化");
        captured.routes=routes;return json({models});
      }catch{return fail("暂时无法读取电脑模型列表")}
    }
    if(!ready(a))return fail("请等待电脑会话和生图任务结束");
    const lock={};mutation=lock;
    try{
      if(input.op==="model_select"){
        if(!cap.models||!captured.permissions.models)return fail("请在电脑授权模型选择");
        const choice=captured.routes.get(input.task);if(!choice)return fail("模型列表已失效，请重新选择");
        if(!await native.llm.isModelInCatalog(choice.provider,choice.model))return fail("该模型已不可用");
        await native.llm.resolveCallConfig(choice);
        if(captured!==grant||!ready(a))return fail("会话授权或状态已变化");
        await a.model.select(choice);
        return json(await snapshot(a));
      }
      if(input.op==="new_session"||input.op==="fork_session"){
        const inherit=input.op==="fork_session";
        if(!cap.create||!captured.permissions.create)return fail("请在电脑授权新建会话");
        if(inherit&&!cap.fork)return fail("电脑 DSH 版本不支持继承上下文，请直接使用原会话");
        if(!ID.test(input.task)||captured.creation.has(input.task)||captured.creation.size>=64)return fail("新建请求已处理或无效，请在电脑查看");
        const cwd=a.session.header.cwd,preset=await native.agentPresets.presetForSession(a.session),model=currentModel(a);
        if(typeof cwd!=="string"||!cwd||typeof preset!=="string"||!preset||!model?.provider||!model?.model)return fail("原会话配置不可用，请在电脑新建");
        if(!await native.llm.isModelInCatalog(model.provider,model.model))return fail("原会话模型已不可用");
        await native.llm.resolveCallConfig(model);
        if(captured!==grant||!ready(a))return fail("会话授权或状态已变化");
        // Preserve the workspace membership when its native default directory
        // matches the original. A different environment cannot safely be
        // inferred from a path alone; ask desktop to create it instead.
        const workspaces=native.workspaceRegistry?.list?.()||[];
        const memberships=workspaces.filter(w=>w.sessionIds.includes(a.id));
        if(memberships.length>1)return fail("原会话工作区归属不明确，请在电脑新建");
        const workspace=memberships[0];
        if(workspace&&native.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)!==cwd)
          return fail("原会话使用特殊工作目录，请在电脑新建以保留环境");
        if(captured!==grant||!ready(a))return fail("会话授权或状态已变化");
        captured.creation.add(input.task);
        // Native DSH fork is scoped to the currently authorized ordinary Agent.
        // Use its latest completed turn; never accept a caller-supplied session ID or cut.
        const made=inherit?await native.sessionController.fork({sessionId:a.id,allowMigration:false}):
          await native.sessionController.create({...workspace?{workspaceId:workspace.id}:{cwd},agentPreset:preset});
        const next=ctx.agents.get(made?.sessionId);
        if(!acceptedAgent(next)||next===a||next.status!=="idle"||next.session.header.cwd!==cwd||
          await native.agentPresets.presetForSession(next.session)!==preset||!next.model?.select||
          (workspace&&!workspace.sessionIds.includes(next.id)))
          return fail("新会话已创建但未授权，请在电脑核实");
        if(captured!==grant||!ready(a))return fail("原会话已变化，新会话请在电脑核实");
        await next.model.select(model);
        if(captured!==grant||!ready(a)||next.status!=="idle")return fail("新会话已创建但未授权，请在电脑核实");
        authorize(next.id,captured.permissions);
        return json(await snapshot(next));
      }
      return fail("不支持的操作",400);
    }catch{return fail("电脑未完成会话操作，请在电脑核实；不会自动重试")}
    finally{if(mutation===lock)mutation=null}
  }
  async function snapshot(a,after=-1){
    const captured=grant,cursor=a.session.seq-1;
    // Limit transcript to last 180 events and 768 KiB; include only visible text.
    const events=recent(a);
    const calls=new Map(events.filter(e=>e.type==="tool/call"&&typeof e.data?.callId==="string").map(e=>[e.data.callId,e]));
    const rows=events.filter(e=>e.seq>after).map(e=>visibleMessage(e,calls)).filter(Boolean);
    let size=0;const selected=[];
    for(let i=rows.length-1;i>=0;i--){const n=Buffer.byteLength(JSON.stringify(rows[i]));if(size+n>768*1024)break;size+=n;selected.unshift(rows[i]);}
    let delivered=[];
    if(options.resolveDelivered){
      try{delivered=await options.resolveDelivered(deliveredReferences(events));}catch{}
    }
    if(captured!==grant||agent()!==a)return {available:false,message:"会话授权已变化"};
    return {session:grant.id,grant:grant.token,available:true,status:a.status,waiting:paused.size>0,delivered,
      management:{create:!!(grant.permissions.create&&capabilities(a).create),fork:!!(grant.permissions.create&&capabilities(a).fork),models:!!(grant.permissions.models&&capabilities(a).models),model:modelName(a)},
      localDraw:!!grant.drawing,drawBatch:grant.drawing?8:undefined,drawReview:grant.drawing?.review(),jobs:grant.drawing?.snapshot()||[],messages:selected,stream:cut(stream,130000),cursor,task:active?.task||null,
      image:typeof ctx.attachments?.admitPromptContent==="function",historyLimited:rows.length!==selected.length||a.session.seq>180};
  }
  function onStream({agent:a,frame}){
    if(!agent()||a!==grant.agent||!frame)return;
    if(frame.type==="start"){attempt=frame.attemptId;stream="";}
    else if(frame.type==="chunk"&&frame.attemptId===attempt&&frame.chunk?.type==="text-delta")
      stream=cut(stream+String(frame.chunk.text||""),130000);
    else if(frame.type==="end"&&frame.attemptId===attempt){stream="";attempt=null;}
  }
  function onStatus({agent:a,status}){
    if(status==="idle")finishLocalRoute(a);
    if(a!==agent())return;
    if(status==="idle"){stream="";attempt=null;paused.clear();active=null;}
  }
  ctx.on("agent/assistant-stream",onStream);
  ctx.on("agent/status",onStatus);
  ctx.on("agent/paused",({agent:a,id})=>{if(a===agent())paused.add(id)});
  ctx.on("agent/resumed",({agent:a,id})=>{if(a===agent())paused.delete(id)});
  ctx.on("session/disposed",s=>{for(const a of [...mobileTurns.keys()])if(a.id===s?.id)finishLocalRoute(a);if(s?.id===grant?.id)clear()});
  async function submit(a,input){
    const {task,text,image}=input;
    if(!ID.test(task)||typeof text!=="string"||Buffer.byteLength(text)>TEXT_MAX||(!text.trim()&&!image))return fail("消息无效或过长",400);
    const imageData=typeof image==="string"?image:"";
    if(imageData&&(imageData.length>2796204||!/^[A-Za-z0-9+/]+={0,2}$/.test(imageData)||typeof ctx.attachments?.admitPromptContent!=="function"))return fail("电脑暂不支持此图片附件",400);
    const signature=digest(JSON.stringify([text,imageData]));
    if(done.has(task)){
      if(done.get(task).signature!==signature)return fail("重复任务的内容不一致",400);
      return done.get(task).accepted?json(await snapshot(a)):fail("提交状态未知，请在电脑查看会话，不会重复提交",422);
    }
    if(done.size>=512)return fail("本次授权使用次数已达上限，请在电脑重新授权");
    if(a.status!=="idle"||active||mutation)return fail("DSH 会话正在处理，请等待当前任务结束");
    active={task};const granted=grant.token;
    try{
      const parts=[];if(text.length)parts.push({type:"text",text});
      if(imageData)parts.push({type:"image",mediaType:"image/jpeg",data:imageData});
      const message=await makeMessage(parts);
      if(!agent()||agent()!==a||grant.token!==granted||a.status!=="idle")return fail("会话授权或状态已变化");
      // Reserve before dispatch; never silently retry failed user-message submission.
      done.set(task,{signature,accepted:false});
      beginLocalRoute(a);
      try{a.followup(message)}catch(error){finishLocalRoute(a);throw error}
      done.get(task).accepted=true;
      return json(await snapshot(a));
    }catch{return fail("DSH 未接受该消息，请在电脑查看会话；不会重复提交",422);}
    finally{if(a.status==="idle"&&active?.task===task)active=null}
  }
  async function remote(input){
    clean();const a=agent();
    if(input?.op==="ping")return json(a?await snapshot(a):{available:false,message:"请在电脑图库中明确授权一个 DSH 会话"});
    if(!a||input?.grant!==grant.token)return fail("会话未授权或已更换，请重新连接");
    if(input.op==="snapshot")return json(await snapshot(a,Number.isSafeInteger(input.after)?input.after:-1));
    if(["models","model_select","new_session","fork_session"].includes(input.op))return manage(a,input);
    if(input.op==="draw_result"){
      if(!grant.drawing)return fail("生图工具未启用");
      try{return json(await grant.drawing.result(input.task))}
      catch{return fail("无法读取此会话的任务结果")}
    }
    if(input.op==="submit")return submit(a,input);
    if(input.op==="stop"){
      if(!active||active.task!==input.task||a.status!=="running"||typeof a.cancel!=="function")return fail("当前无可停止的本手机任务");
      a.cancel({kind:"user"},{keepInbox:true});return json(await snapshot(a));
    }
    if(input.op==="begin"){
      if(mutation)return fail("正在更新会话，请稍后");
      if(!ID.test(input.task)||!Number.isSafeInteger(input.size)||input.size<1||input.size>MAX||!/^[a-f0-9]{64}$/.test(input.digest))return fail("上传参数不合法",400);
      if(staging.size>=2&&!staging.has(input.task))return fail("正在上传，请稍后");
      const old=staging.get(input.task);
      if(old&&(old.size!==input.size||old.digest!==input.digest))return fail("上传内容已改变",400);
      if(!old)staging.set(input.task,{size:input.size,digest:input.digest,time:Date.now(),pieces:[],received:0});
      return json({next:staging.get(input.task).pieces.length,part:PART});
    }
    const up=staging.get(input.task);
    if(!up){if(input.op==="finish"&&done.has(input.task))return done.get(input.task).accepted?json(await snapshot(a)):fail("提交状态未知，请在电脑查看会话",422);return fail("上传已过期，请重试");}
    if(input.op==="piece"){
      if(!Number.isSafeInteger(input.index)||input.index<0||input.index>up.pieces.length||typeof input.data!=="string"||! /^[A-Za-z0-9_-]+$/.test(input.data)||input.data.length>10924)return fail("分片无效",400);
      const part=Buffer.from(input.data,"base64url");
      if(part.length!==Math.min(PART,up.size-input.index*PART)||part.length<=0)return fail("分片长度异常",400);
      if(input.index<up.pieces.length){if(!part.equals(up.pieces[input.index]))return fail("分片内容不一致",400);}
      else{up.pieces.push(part);up.received+=part.length;}
      up.time=Date.now();return json({next:up.pieces.length});
    }
    if(input.op==="finish"){
      if(up.received!==up.size)return fail("上传未完成",400);
      const bytes=Buffer.concat(up.pieces);if(digest(bytes)!==up.digest)return fail("上传校验失败",400);
      let x;try{x=JSON.parse(bytes.toString("utf8"))}catch{return fail("上传格式不合法",400)}
      if(x.task!==input.task||x.grant!==grant.token||x.op!=="submit")return fail("上传身份不一致",400);
      // Keep completed upload for bounded retry in case the reply is lost. Submit itself is idempotent.
      const result=await submit(a,x);if(done.has(input.task))staging.delete(input.task);return result;
    }
    return fail("不支持的对话操作",400);
  }
  function executeDraw(exec,op,args){
    if(!grant?.drawing||!exec.agent||exec.agent!==agent())throw Error("仅允许电脑当前已授权的 DSH 会话使用生图工具");
    return grant.drawing.execute(exec,op,args);
  }
  return {localStatus,authorize,clear,remote,executeDraw,bindLocalRoute,clearLocalRoutes};
}

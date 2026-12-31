import {workflowReview} from "./draw-review.js";
import {fileStamp,generation,recorded} from "./generation.js";
import {createHash,randomInt,randomBytes,randomUUID} from "node:crypto";
import {readFile,realpath,stat} from "node:fs/promises";
import {isAbsolute,join,relative,dirname,sep} from "node:path";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {fileURLToPath} from "node:url";

import {hash,taskId,drawStore} from "./draw-store.js";
import {samplerControls,setConditioning,submitKeys} from "./draw-controls.js";

const run = promisify(execFile);
const widgets = {
  UNETLoader:["unet_name","weight_dtype"], CLIPLoader:["clip_name","type"],
  VAELoader:["vae_name"], VisualLoRALoader:["lora_data"], CLIPTextEncode:["text"],
  ConditioningZeroOut:[], ConditioningKrea2Rebalance:["preset","per_layer_weights","multiplier","renormalize"],
  EmptyLatentImage:["width","height","batch_size"],
  KSampler:["seed",null,"steps","cfg","sampler_name","scheduler","denoise"],
  VAEDecode:[], SaveImage:["filename_prefix"]
};

// Only the locally configured Krea templates have this widget order.
function fromCanvas({nodes,links}) {
  const wires = new Map(links.map(([id,src,slot])=>[id,[String(src),slot]]));
  return Object.fromEntries(nodes.filter(n=>n.mode===0).map(n=>{
    const fields=widgets[n.type];
    if(!fields || fields.length!==(n.widgets_values?.length||0)) throw Error("模板节点不匹配，请在电脑上导出 API 格式");
    const inputs={};
    fields.forEach((name,i)=>{if(name)inputs[name]=n.widgets_values[i]});
    for(const port of n.inputs)if(port.link!=null)inputs[port.name]=wires.get(port.link);
    return [n.id,{class_type:n.type,inputs}];
  }));
}

// Only a unique, directly connected latent source is editable. Refinement
// samplers may chain from an earlier sampler, but no arbitrary node or path
// supplied by the phone is accepted. The original workflow file stays untouched.
const resolutionLimits={min:64,max:4096,step:8,maxPixels:4194304};
const latentTypes=new Set(["EmptyLatentImage","EmptySD3LatentImage"]);
function validSize(width,height){
  const {min,max,step,maxPixels}=resolutionLimits;
  return [width,height].every(v=>Number.isSafeInteger(v)&&v>=min&&v<=max&&v%step===0)&&width*height<=maxPixels;
}
function resolutionTarget(graph,samplers){
  const source=sampler=>{
    let wire=sampler.inputs.latent_image;
    const visited=new Set();
    while(Array.isArray(wire)&&wire.length===2&&wire[1]===0&&
          (typeof wire[0]==="string"||Number.isSafeInteger(wire[0]))){
      const id=String(wire[0]);
      if(visited.has(id)||!Object.hasOwn(graph,id))return null;
      visited.add(id);
      const n=graph[id];
      if(latentTypes.has(n.class_type)){
        const {width,height}=n.inputs;
        return validSize(width,height)?{id,node:n,width,height}:null;
      }
      if(n.class_type!=="KSampler")return null;
      wire=n.inputs.latent_image;
    }
    return null;
  };
  const roots=samplers.map(source);
  if(roots.some(r=>!r)||new Set(roots.map(r=>r.id)).size!==1)return null;
  return roots[0];
}

export async function prepare(file,prompt,seed,negative,dimensions,options) {
  if(typeof file!=="string" || !file)
    throw Error("请在电脑上检查已授权的工作流文件");
  const info=await stat(file);
  if(!info.isFile() || info.size>16*1024*1024)throw Error("模板不是可读取的工作流文件");
  const source=await readFile(file,"utf8");
  const src=JSON.parse(source.replace(/^\uFEFF/,""));
  const graph=Array.isArray(src.nodes)?fromCanvas(src):src;
  const nodes=Object.values(graph);
  const samplers=nodes.filter(n=>n.class_type==="KSampler");
  const output=Object.keys(graph).filter(id=>graph[id].class_type==="SaveImage").at(-1);
  if(!samplers.length || !output || !nodes.every(n=>typeof n.class_type==="string" && n.inputs && typeof n.inputs==="object"))
    throw Error("需要 API 工作流、KSampler 和 SaveImage");
  const editable=setConditioning(graph,samplers,prompt,negative);
  const {controls,base}=samplerControls(graph,samplers,editable,options);
  if(samplers.some(n=>Array.isArray(n.inputs.seed)))throw Error("此工作流的种子由其他节点控制");
  const latent=resolutionTarget(graph,samplers);
  const resolution=latent?{width:latent.width,height:latent.height,...resolutionLimits}:undefined;
  if(dimensions!==undefined){
    if(!latent)throw Error("此工作流没有唯一可安全修改的基础尺寸，请使用模板默认值");
    const {width,height}=dimensions;
    if(!validSize(width,height))throw Error("分辨率必须是 64 至 4096 的 8 倍数，且总像素不超过 4194304");
    latent.node.inputs.width=width;
    latent.node.inputs.height=height;
  }
  const order=base?[base,...samplers.filter(n=>n!==base)]:samplers;
  order.forEach((node,i)=>{node.inputs.seed=seed+i});
  return {graph,output,resolution,controls,...(options?.audit?{revision:hash(source)}:{})};
}

function fault(kind,message){return Object.assign(Error(message),{kind})}
async function comfy(path,body) {
  try {
    const response=await fetch("http://127.0.0.1:8188"+path,{
      ...(body && {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}),
      signal:AbortSignal.timeout(path.startsWith("/object_info/")?4000:15000),redirect:"error"
    });
    if(!response.ok){
      if(path==="/prompt"&&[400,422].includes(response.status))
        throw fault("rejected","ComfyUI 拒绝了此工作流，请检查节点和参数");
      if(path.endsWith("/cancel")&&[404,405].includes(response.status))
        throw fault("unsupported","电脑不支持按任务取消，请在 ComfyUI 中确认");
      throw fault("offline","ComfyUI 暂不可用");
    }
    const result=await response.json();
    if(!result||typeof result!=="object")throw Error();
    return result;
  } catch(e) {
    if(e.kind)throw e;
    throw fault("offline","无法连接 ComfyUI，请在电脑上检查 8188 服务");
  }
}
async function samplerInfo(){
  try{return (await comfy("/object_info/KSampler")).KSampler?.input?.required||{}}
  catch{return {}}
}

const json=(data,status=200)=>({status,type:"application/json",body:Buffer.from(JSON.stringify(data))});
// Only the owner-maintained mapping is authoritative. Never accept a file path from a client.
async function authorized(configFile){
  const obj=JSON.parse((await readFile(configFile,"utf8")).replace(/^\uFEFF/,""));
  if(!obj || typeof obj!=="object" || Array.isArray(obj))throw Error("工作流配置应为名称与文件的映射");
  return obj;
}
function identifier(name,file){
  return "wf_"+createHash("sha256").update(JSON.stringify([name,file])).digest("hex").slice(0,32);
}
async function catalog(configFile,reviewed,selected){
  const entries=Object.entries(await authorized(configFile));
  const items=[],required=await samplerInfo();
  let unavailable=0,remaining=65536;
  for(const [name,file] of entries.slice(0,128)){
    if(typeof file!=="string" || !name.trim() || name.length>80 ||
       /[\\/:\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)){
      unavailable++;continue;
    }
    if(selected!==undefined&&selected!==name&&selected!==reviewed?.get(name)?.id)continue;
    try{
      const {graph,output,resolution,controls,revision}=await prepare(file,"check",0,undefined,undefined,{required,audit:!!reviewed});
      let id=identifier(name,file),review;
      if(reviewed){
        // Opaque IDs pin the reviewed file contents and configured mapping.
        // Only the desktop tools use them. /draw keeps its existing IDs.
        id=identifier(id,revision);
        reviewed.set(name,{id});
        review=workflowReview(graph,output);
        remaining-=Buffer.byteLength(JSON.stringify(review));
        if(remaining<0)review={stages:[],unknown:["select_workflow"]};
      }
      items.push({id,label:name,controls,review,...(resolution&&{resolution})});
    }catch{unavailable++}
  }
  if(selected!==undefined&&items.length!==1)throw Error("工作流已变化或不可用，请重新列出并确认");
  return {workflows:items,unavailable,omitted:Math.max(0,entries.length-128),packetBytes:12288};
}

// One local, short-lived ComfyUI event stream per paired drawing service.
// Only use events for a prompt_id returned by this service's own POST /prompt.
// Ignore binary previews, workflow data, model names and events without attribution.
function monitor(Socket,onFailure,scope) {
  const client=scope?hash("events/"+scope).slice(0,32):randomBytes(16).toString("hex"),running=new Map();
  let socket, idle, next=0;
  function reset(ws){
    if(ws!==socket)return;
    socket=null;
    next=Date.now()+2500;
    for(const job of running.values())delete job.stage;
    try{ws.close()}catch{}
  }
  function ensure(){
    if(!Socket)return;
    clearTimeout(idle);
    idle=setTimeout(()=>{if(socket)reset(socket);running.clear()},45000).unref();
    if(socket||Date.now()<next)return;
    let ws;
    try{ws=socket=new Socket("ws://127.0.0.1:8188/ws?clientId="+client)}
    catch{next=Date.now()+5000;return}
    ws.onclose=ws.onerror=()=>reset(ws);
    const timeout=setTimeout(()=>{if(ws.readyState!==1)reset(ws)},6000).unref();
    ws.onopen=()=>clearTimeout(timeout);
    ws.onmessage=event=>{
      if(ws!==socket||typeof event.data!=="string"||event.data.length>32768)return;
      let message;
      try{message=JSON.parse(event.data)}catch{return}
      const data=message?.data,type=message?.type;
      const job=running.get(data?.prompt_id);
      if(!job)return;
      const now=Date.now(),node=String(data.node);
      if(type==="execution_error"||type==="execution_interrupted"){
        onFailure(job,type==="execution_error"?"execution_error":"cancelled");
        running.delete(job.prompt_id);
      }else if(type==="executing"||type==="executed"||type==="execution_start"||type==="execution_success"){
        job.stage={node,at:now,phase:node===job.output||type==="execution_success"||data.node===null?"saving":
          type==="execution_start"?"preparing":"executing"};
      }else if(type==="progress"){
        const {value,max}=data;
        if(data.node==null||!Number.isSafeInteger(value)||!Number.isSafeInteger(max)||
            max<1||max>10000000||value<0||value>max)return;
        let last=job.stage;
        if(!last||last.node!==node||last.max!==max||value<last.value||now-last.at>30000)
          last={start:now,first:value};
        const elapsed=now-last.start,delta=value-last.first;
        const eta=delta>=2&&elapsed>=800&&value<max?Math.ceil(elapsed*(max-value)/delta/1000):0;
        job.stage={node,phase:"steps",value,max,start:last.start,first:last.first,at:now,
          ...(eta>0&&eta<86400?{eta}:{})};
      }
    };
  }
  return {client,ensure,forget(job){running.delete(job.prompt_id)},
    observe(job){
      ensure();
      if(!job.code && !job.image){
        if(running.size>=128&&!running.has(job.prompt_id))running.delete(running.keys().next().value);
        running.set(job.prompt_id,job);
      }
    },
    status(job){
      const s=job.stage;
      if(!socket||!s||Date.now()-s.at>30000)return {state:"running"};
      const {phase,value,max,eta}=s;
      return {state:"running",phase,value,max,eta};
    }};
}

const failures={
  rejected:"ComfyUI 拒绝了工作流，请在电脑检查节点和参数",
  cancelled:"任务已取消",
  execution_error:"工作流执行失败，请在电脑查看",
  no_output:"任务已结束，未找到指定的图片输出"
};
const promptId=id=>typeof id==="string"&&/^[a-zA-Z0-9_-]{1,128}$/.test(id);
export function drawing(configFile,{pythonPath,generatedDir,scope,reviewWorkflows=false,historicalOnly=false,allowed=()=>true},Socket=globalThis.WebSocket) {
  const reviewed=reviewWorkflows?new Map():null;
  const store=drawStore(dirname(configFile),scope);
  const jobs=new Map(),pending=new Map();
  const events=monitor(Socket,(job,code)=>{
    job.code=code;
    store.save(job).catch(()=>{job.dirty=true});
  },scope);
  const uploads=new Map(), max=1048576, part=8192;
  const caps={version:1,part,max,negative:true};
  let budget=512, refreshed=Date.now(), active=0;
  function drop(task){
    const u=uploads.get(task);
    if(u){clearTimeout(u.timer);u.bytes.fill(0);uploads.delete(task)}
  }
  function reserve(now){
    budget=Math.min(512,budget+Math.max(0,now-refreshed)*.032);
    refreshed=now;
    if(budget<1)throw Error("上传频繁，请稍后再试");
    budget--;
  }
  function stage(input,now){
    const {op,task,sid,index,data,size,digest}=input;
    reserve(now);
    for(const [id,entry] of uploads)if(entry.expires<=now)drop(id);
    let u=uploads.get(task);
    const job=jobs.get(task);
    if(op==="begin"){
      if(!Number.isSafeInteger(size)||size<1||size>max||typeof digest!=="string"||!/^[a-f0-9]{64}$/.test(digest))
        throw Error("上传大小或摘要无效，任务上限 1 MiB");
      if(job){
        if(!job.sid||job.digest!==digest||job.size!==size)throw Error("任务冲突");
        return {state:"ready",sid:job.sid,next:Math.ceil(size/part)};
      }
      if(u && (u.digest!==digest || u.size!==size))throw Error("任务冲突");
      if(!u){
        if(uploads.size>=4)throw Error("上传队列已满，请稍后重试");
        u={sid:randomBytes(16).toString("hex"),next:0,size,digest,bytes:Buffer.alloc(size),expires:now+300000};
        const entry=u;
        u.timer=setTimeout(()=>{if(uploads.get(task)===entry)drop(task)},300000).unref();
        uploads.set(task,u);
      }
      return {state:"ready",sid:u.sid,next:u.next};
    }
    if(job && job.sid && sid===job.sid && op==="finish")return {existing:true};
    if(!u || u.sid!==sid)throw Error("上传已过期或会话不匹配，请重新传输");
    if(op==="cancel"){drop(task);return {state:"cancelled"}}
    if(op==="piece"){
      if(!Number.isSafeInteger(index)||index<0||index>u.next||index*part>=u.size||
         typeof data!=="string"||data.length>10923)throw Error("分片顺序或大小无效");
      const offset=index*part, bytes=Buffer.from(data,"base64url");
      if(bytes.length!==Math.min(part,u.size-offset)||bytes.toString("base64url")!==data)
        throw Error("分片内容无效");
      if(index===u.next){bytes.copy(u.bytes,offset);u.next++}
      else if(!bytes.equals(u.bytes.subarray(offset,offset+bytes.length)))throw Error("重复分片内容不一致");
      return {state:"received",next:u.next};
    }
    if(u.next!==Math.ceil(u.size/part))throw Error("尚有缺失分片");
    try{
      if(hash(u.bytes)!==u.digest)throw Error("上传摘要不匹配");
      const payload=JSON.parse(new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(u.bytes));
      if(payload?.task!==task||payload.op!=="submit"||Object.keys(payload).some(k=>
          !submitKeys.has(k)))throw Error("提交与上传任务不一致");
      return {payload,sid,size:u.size,digest:u.digest};
    }finally{drop(task)}
  }

  let listing;
  const check=()=>{if(!allowed())throw fault("revoked","授权已变化，请重新连接")};
  async function lookup(task){
    if(!taskId(task))throw Error("任务编号无效");
    let job=jobs.get(task);
    if(!job){
      job=await store.load(task);
      if(job)jobs.set(task,job);
    }
    return job;
  }
  // Preserve order across concurrent retries, including a repeated finish
  // while validation and the exclusive reservation are still in progress.
  async function locked(task,fn){
    const work=(pending.get(task)||Promise.resolve()).then(fn);
    const tail=work.catch(()=>{});
    pending.set(task,tail);
    try{return await work}finally{if(pending.get(task)===tail)pending.delete(task)}
  }
  async function fileFor(image){
    if(!generatedDir||typeof image?.name!=="string"||
       !/\.(png|jpe?g|webp)$/i.test(image.name)||/[:\0]/.test(image.name)||
       isAbsolute(image.name)||image.name.split(/[\\/]/).some(x=>x===".."||x==="."))
      throw fault("result_unavailable","图片不在授权图库范围内");
    const root=await realpath(generatedDir);
    const file=await realpath(join(root,image.name));
    const name=relative(root,file);
    if(!name||isAbsolute(name)||name.startsWith("..")||name.split(sep).join("/")!==image.name)
      throw fault("result_unavailable","图片不在授权图库范围内");
    const info=await stat(file);
    const stamp=fileStamp(file,info);
    if(!info.isFile()||image.stamp&&stamp!==image.stamp)
      throw fault("result_unavailable","原图已更改，请在图库查看");
    return {file,stamp};
  }
  async function submit(input,transfer,digest,batch){
    const {task,workflow,prompt,negative_prompt,width,height,reference_task}=input;
    if(Object.keys(input).some(k=>!submitKeys.has(k)))throw fault("unsupported","包含不支持的工作流参数");
    const files=await authorized(configFile);
    if(typeof workflow!=="string")throw Error("电脑未配置此工作流");
    const name=/^wf_[a-f0-9]{32}$/.test(workflow)
      ?Object.keys(files).slice(0,128).find(k=>(reviewed?.get(k)?.id??identifier(k,files[k]))===workflow):workflow;
    const expected=reviewed?.get(name)?.id;
    if(reviewed&&name==null)throw fault("workflow_changed","工作流编号已失效，请重新审阅并确认");
    if(name==null || !Object.hasOwn(files,name) || typeof files[name]!=="string")
      throw Error("电脑未配置此工作流或配置已变化，请刷新");
    if(typeof prompt!=="string" || !prompt.trim())throw Error("请输入提示词");
    const seed=input.seed===undefined?randomInt(0,2147483648):input.seed;
    if(!Number.isInteger(seed) || seed<0 || seed>2147483647)throw Error("种子须为 0 至 2147483647 的整数");
    const required=["steps","cfg","sampler_name","scheduler"].some(k=>input[k]!==undefined)?await (batch?batch.info():samplerInfo()):{};
    let reference;
    if(reference_task!==undefined){
      const from=await lookup(reference_task);
      if(!from?.image)throw fault("unsupported","参考图必须是本范围已完成的任务");
      await fileFor(from.image);
      reference=from.image.name;
    }
    const {graph,output,revision}=await prepare(files[name],prompt,seed,negative_prompt,
      width===undefined&&height===undefined?undefined:{width,height},{input,required,reference,audit:!!reviewed});
    if(expected&&identifier(identifier(name,files[name]),revision)!==expected)
      throw fault("workflow_changed","模板已变化，请重新审阅并确认，未提交");
    const review=reviewed?workflowReview(graph,output):undefined;
    if(batch){
      const nodes=Object.values(graph);
      if(nodes.filter(n=>n.class_type==="SaveImage").length!==1||
         nodes.some(n=>"batch_size" in n.inputs&&n.inputs.batch_size!==1||
           ["RepeatLatentBatch","RepeatImageBatch","ImageBatch","LatentBatch"].includes(n.class_type)))
        throw fault("unsupported","批量任务要求每项使用单图模板");
      batch.signal?.throwIfAborted();
    }
    // ComfyUI counters can reuse a filename when output is moved/deleted. A
    // browser can then replay an old /view?filename= URL. Isolate each accepted
    // job's literal SaveImage prefixes without modifying the owner's template,
    // output directories, sampler settings or dynamically linked prefix nodes.
    const ticket=randomUUID(),suffix="__dsh_"+ticket.replaceAll("-","");
    for(const node of Object.values(graph))if(!reviewed&&node.class_type==="SaveImage"){
      const prefix=node.inputs.filename_prefix;
      if(typeof prefix==="string")node.inputs.filename_prefix=prefix+suffix;
      else if(prefix===undefined)node.inputs.filename_prefix="ComfyUI"+suffix;
    }
    const job={task,seed,output,digest,review,facts:generation(graph,output,name),ticket,created:Date.now(),sid:transfer?.sid,size:transfer?.size};
    check();
    try{await store.save(job,true)}
    catch(e){
      if(e.code!=="EEXIST")throw fault("storage","无法保存任务，未提交");
      const existing=await lookup(task);
      if(existing?.digest!==digest)throw Error("任务冲突");
      return existing;
    }
    jobs.set(task,job);
    if(batch&&(batch.signal?.aborted||!allowed())){
      job.code="cancelled";
      await store.save(job);
      return job;
    }
    check();
    events.ensure();
    active++;
    job.sending=dispatch(job,graph).finally(()=>{delete job.sending;active--});
    return job;
  }
  async function dispatch(job,graph){
    try{
      const {prompt_id}=await comfy("/prompt",{prompt:graph,client_id:events.client,
        prompt_id:job.ticket,extra_data:{dshgallery_ticket:job.ticket}});
      if(promptId(prompt_id)){
        job.prompt_id=prompt_id;
        events.observe(job);
      }
    }catch(e){
      // All transport/5xx/invalid acknowledgement outcomes remain uncertain.
      if(e.kind==="rejected")job.code="rejected";
    }
    try{await store.save(job)}catch{job.dirty=true}
  }
  async function findJob(job){
    let id=job.prompt_id||job.ticket;
    const history=await comfy("/history/"+id);
    if(Object.hasOwn(history,id))return {item:history[id]};
    const queue=await comfy("/queue");
    if(!Array.isArray(queue.queue_pending)||!Array.isArray(queue.queue_running))throw fault("offline","队列暂不可用");
    if(!job.prompt_id){
      // Older servers mint an ID even if a client supplies one.
      const rows=[...queue.queue_running,...queue.queue_pending].filter(row=>row?.[3]?.dshgallery_ticket===job.ticket);
      if(rows.length===1&&promptId(rows[0][1])){
        job.prompt_id=id=rows[0][1];
        events.observe(job);
        await store.save(job);
      }
    }
    const pos=queue.queue_pending.findIndex(row=>row[1]===id);
    if(pos>=0){delete job.stage;return {state:"queued",position:pos+1}}
    if(queue.queue_running.some(row=>row[1]===id))return events.status(job);
    return {state:"checking",code:job.prompt_id?"history_missing":"submission_unknown"};
  }
  // Finished historical jobs must not look active forever if the owner has
  // deleted, moved or replaced the original. Retain the ledger and never
  // submit again; a fresh authorization may resolve a restored original.
  function unavailable(error,completed){
    const gone=error?.kind==="result_unavailable"||["ENOENT","ENOTDIR"].includes(error?.code);
    return historicalOnly&&completed&&gone?{state:"failed",code:"result_unavailable",completed:true}:{state:"checking",code:"result_unavailable"};
  }
  async function result(job,summary){
    if(job.sending)return {state:"checking",code:"submitting"};
    if(job.dirty){await store.save(job);delete job.dirty}
    if(job.code)return failure(job);
    let newlyCompleted=false;
    if(!job.image){
      if(job.prompt_id)events.observe(job);
      let status;
      try{status=await findJob(job)}
      catch(e){if(e.kind==="offline")return {state:"checking",code:"offline"};throw e}
      if(job.code)return failure(job);
      const {item}=status;
      if(!item)return status;
      events.forget(job);
      const image=item.outputs?.[job.output]?.images?.[0];
      if(item.status?.status_str==="error"){
        job.code=item.status.messages?.some?.(x=>x[0]==="execution_interrupted")?"cancelled":"execution_error";
      }else if(image?.type!=="output"){
        if(item.status?.completed!==true)return {state:"checking",code:"awaiting_output"};
        job.code="no_output";
      }else{
        const name=[image.subfolder,image.filename].filter(Boolean).join("/").replaceAll("\\","/");
        try{const {stamp}=await fileFor({name});job.image={name,stamp};newlyCompleted=true}
        catch(error){return unavailable(error,item.status?.completed===true)}
      }
      job.dirty=true;
      await store.save(job);
      delete job.dirty;
      if(job.code)return failure(job);
    }
    // Only publish facts to a gallery lookup after history confirms this file.
    if(newlyCompleted&&scope&&job.facts)
      await recorded(dirname(configFile),job.image.stamp,job.facts).catch(()=>{});
    const ready={state:"done",seed:job.seed,result:{task:job.task}};
    let file;
    try{({file}=await fileFor(job.image));}
    catch(error){return unavailable(error,true)}
    if(summary)return ready;
    try{
      const script=fileURLToPath(new URL("../backend/preview.py",import.meta.url));
      const {stdout}=await run(pythonPath,[script,file],{windowsHide:true,timeout:20000});
      return {...ready,...JSON.parse(stdout)};
    }catch{return {state:"checking",code:"result_unavailable"}}
  }
  function failure(job){
    return {state:job.code==="cancelled"?"cancelled":"failed",code:job.code,error:failures[job.code]};
  }
  async function cancel(job){
    if(job.code)return failure(job);
    if(job.image)return result(job,true);
    if(!job.prompt_id||job.sending)return {state:"checking",code:"submission_unknown"};
    check();
    const reply=await comfy("/api/jobs/"+job.prompt_id+"/cancel",{});
    if(reply.cancelled!==true)return result(job,true);
    job.code="cancelled";
    events.forget(job);
    job.dirty=true;
    await store.save(job);
    delete job.dirty;
    return failure(job);
  }
  async function handle(input,batch){
    const {op,task}=input;
    const job=await lookup(task);
    check();
    let transfer;
    if(["begin","piece","finish"].includes(op)||op==="cancel"&&input.sid!==undefined){
      transfer=stage(input,Date.now());
      if(op!=="finish")return json(transfer);
      input=transfer.payload;
    }
    if(op==="submit"||op==="finish"){
      if(op==="submit"&&(uploads.has(task)||job?.sid))throw Error("任务冲突");
      const digest=transfer?.digest??(input&&hash(JSON.stringify(input,Object.keys(input).sort())));
      if(job&&digest&&job.digest!==digest)throw fault("conflict","任务冲突");
      if(!job&&(active>=(batch?8:4)||jobs.size>=128&&!scope))throw Error("近期任务已满，请稍后再试");
      let accepted=job;
      if(!job){
        active++;
        try{accepted=await submit(input,transfer,digest,batch)}
        finally{active--}
      }
      if(accepted.code)return json(failure(accepted),400);
      return json({state:"accepted",task,seed:accepted.seed,review:accepted.review});
    }
    if(!job)throw fault("unknown_task","任务未知或已过期，请到电脑图库查看");
    if(op==="original"&&job.image){
      const {file}=await fileFor(job.image);
      const body=await readFile(file);
      await fileFor(job.image);
      return {status:200,type:"image/png",body};
    }
    if(op==="cancel")return json({...await cancel(job),task});
    if(op==="status"||op==="claim"){
      const data=await result(job,input.summary===true);
      if(input.detail===true||op==="claim"){
        const node=data.phase&&job.stage?.node;
        return json({...data,task,review:job.review,...(/^[0-9]{1,12}$/.test(node)?{node}:{})});
      }
      return json(data,data.error?400:200);
    }
    throw Error("操作无效或图片尚未生成");
  }
  async function draw(input,batch){
    try{
      check();
      if(input?.op==="ping"){
        await comfy("/system_stats");
        if(input.catalog===true){
          if(!reviewed)listing ||= catalog(configFile).finally(()=>{listing=null});
          const data=reviewed?await catalog(configFile,reviewed,input.workflow):await listing;
          check();
          return json({state:"online",jobs:2,progress:1,resolutionControl:1,upload:caps,...data});
        }
        return json(input.capabilities===true?{state:"online",jobs:2,upload:caps}:{state:"online"});
      }
      if(!taskId(input?.task))throw Error("任务编号无效");
      if(scope&&jobs.size>=128){
        for(const [id,job] of jobs){
          if(!pending.has(id)&&!job.sending&&!job.dirty){events.forget(job);jobs.delete(id)}
          if(jobs.size<96)break;
        }
      }
      const reply=await locked(input.task,()=>{check();return handle(input,batch)});
      check();
      return reply;
    }catch(e){
      const privateError=e.code||e instanceof SyntaxError||e instanceof TypeError;
      return json({code:e.kind||(privateError?"storage":"invalid_request"),
        error:privateError?"无法读取工作流或结果，请检查电脑配置":e.message},400);
    }
  }
  // Private service methods, never new wire operations on /draw or /chat.
  draw.batchSize=async id=>{check();return store.batchSize(id)};
  draw.recall=task=>locked(task,async()=>{
    check();
    const job=await lookup(task);
    check();
    if(job)return {task,review:job.review,...(job.code?failure(job):{state:"accepted",seed:job.seed})};
  });
  draw.batch=async(items,signal)=>{
    check();
    signal?.throwIfAborted();
    await store.batchSize(items[0].task,items.length);
    let info;
    const batch={signal,info:()=>info??=samplerInfo()};
    return Promise.all(items.map(async input=>{
      const {task}=input;
      const response=await draw(input,batch);
      check();
      const data=JSON.parse(response.body);
      if(response.status===200||data.state)return {...data,task};
      // A conflicting replay never replaces an existing job or its result.
      const previous=await draw.recall(task);
      if(previous)return {...previous,unchanged:data.code};
      return {task,state:"failed",code:data.code,submitted:false};
    }));
  };
  return draw;
}

import {createHash,randomInt,randomBytes} from "node:crypto";
import {readFile,realpath,stat} from "node:fs/promises";
import {isAbsolute,join,relative} from "node:path";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {fileURLToPath} from "node:url";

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
    for(const port of n.inputs) inputs[port.name]=wires.get(port.link);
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

export async function prepare(file,prompt,seed,negative,dimensions) {
  if(typeof file!=="string" || !file)
    throw Error("请在电脑上检查已授权的工作流文件");
  const info=await stat(file);
  if(!info.isFile() || info.size>16*1024*1024)throw Error("模板不是可读取的工作流文件");
  const src=JSON.parse((await readFile(file,"utf8")).replace(/^\uFEFF/,""));
  const graph=Array.isArray(src.nodes)?fromCanvas(src):src;
  const nodes=Object.values(graph);
  const encoders=nodes.filter(n=>n.class_type==="CLIPTextEncode");
  const samplers=nodes.filter(n=>n.class_type==="KSampler");
  const output=Object.keys(graph).filter(id=>graph[id].class_type==="SaveImage").at(-1);
  if(!samplers.length || !output || !nodes.every(n=>typeof n.class_type==="string" && n.inputs && typeof n.inputs==="object"))
    throw Error("需要 API 工作流、KSampler 和 SaveImage");
  // For positive/negative pairs only edit an unambiguous, directly connected positive.
  let encoder=encoders[0];
  if(encoders.length!==1){
    const positive=new Set(samplers.map(n=>n.inputs.positive?.[0]));
    const id=positive.values().next().value;
    if(positive.size!==1 || id==null || !Object.hasOwn(graph,id) ||
       graph[id].class_type!=="CLIPTextEncode" || samplers.some(n=>String(n.inputs.negative?.[0])===String(id)))
      throw Error("请在电脑上指定明确的正向提示词节点");
    encoder=graph[id];
  }
  if(negative!==undefined){
    const targets=new Set(samplers.map(n=>n.inputs.negative?.[0]));
    const id=targets.values().next().value;
    const target=graph[id];
    if(id==null || !Object.hasOwn(graph,id) || typeof negative!=="string" || targets.size!==1 || target===encoder || target?.class_type!=="CLIPTextEncode")
      throw Error("此工作流没有可独立编辑的负面提示词节点，请留空以使用模板");
    target.inputs.text=negative;
  }
  const latent=resolutionTarget(graph,samplers);
  const resolution=latent?{width:latent.width,height:latent.height,...resolutionLimits}:undefined;
  if(dimensions!==undefined){
    if(!latent)throw Error("此工作流没有唯一可安全修改的基础尺寸，请使用模板默认值");
    const {width,height}=dimensions;
    if(!validSize(width,height))throw Error("分辨率必须是 64 至 4096 的 8 倍数，且总像素不超过 4194304");
    latent.node.inputs.width=width;
    latent.node.inputs.height=height;
  }
  encoder.inputs.text=prompt;
  samplers.forEach((node,i)=>{node.inputs.seed=seed+i});
  return {graph,output,resolution};
}

async function comfy(path,body) {
  let response;
  try {
    response=await fetch("http://127.0.0.1:8188"+path,{
      ...(body && {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}),
      signal:AbortSignal.timeout(15000),redirect:"error"
    });
  } catch {throw Error("无法连接 ComfyUI，请在电脑上启动 8188 服务")}
  const result=await response.json();
  if(!response.ok)throw Error("ComfyUI 拒绝工作流，检查节点 "+Object.keys(result.node_errors||{}).join(", ").slice(0,100));
  return result;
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
async function catalog(configFile){
  const entries=Object.entries(await authorized(configFile));
  const items=[];
  let unavailable=0;
  for(const [name,file] of entries.slice(0,128)){
    if(typeof file!=="string" || !name.trim() || name.length>80 ||
       /[\\/:\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)){
      unavailable++;continue;
    }
    try{
      const {resolution}=await prepare(file,"check",0);
      items.push({id:identifier(name,file),label:name,...(resolution&&{resolution})});
    }catch{unavailable++}
  }
  return {workflows:items,unavailable,omitted:Math.max(0,entries.length-128),packetBytes:12288};
}

// One local, short-lived ComfyUI event stream per paired drawing service.
// Only use events for a prompt_id returned by this service's own POST /prompt.
// Ignore binary previews, workflow data, model names and events without attribution.
function monitor(Socket) {
  const client=randomBytes(16).toString("hex"), running=new Map();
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
        job.failure=type==="execution_error"?"工作流执行失败，请查看电脑日志":"任务已在电脑端取消";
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
      if(!job.failure && !job.file){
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

export function drawing(configFile,{pythonPath,generatedDir},Socket=globalThis.WebSocket) {
  const events=monitor(Socket);
  const jobs=new Map();
  // The closure belongs to one paired tunnel. All operations arrive through authenticated v1.
  const uploads=new Map(), max=1048576, part=8192;
  const caps={version:1,part,max,negative:true};
  const hash=data=>createHash("sha256").update(data).digest("hex");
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
          !["op","task","workflow","prompt","seed","negative_prompt","width","height"].includes(k)))throw Error("提交与上传任务不一致");
      return {payload,sid,size:u.size,digest:u.digest};
    }finally{drop(task)}
  }
  let listing;
  async function submit({workflow,prompt,seed,negative_prompt,width,height}) {
    const files=await authorized(configFile);
    if(typeof workflow!=="string")throw Error("电脑未配置此工作流");
    const name=/^wf_[a-f0-9]{32}$/.test(workflow)
      ?Object.keys(files).slice(0,128).find(k=>identifier(k,files[k])===workflow):workflow;
    if(name==null || !Object.hasOwn(files,name) || typeof files[name]!=="string")
      throw Error("电脑未配置此工作流或配置已变化，请刷新");
    if(typeof prompt!=="string" || !prompt.trim())throw Error("请输入提示词");

    seed ??= randomInt(0,2147483648);
    if(!Number.isInteger(seed) || seed<0 || seed>2147483647)throw Error("种子须为 0 至 2147483647 的整数");
    const {graph,output}=await prepare(files[name],prompt,seed,negative_prompt,width===undefined&&height===undefined?undefined:{width,height});
    events.ensure();
    const {prompt_id}=await comfy("/prompt",{prompt:graph,client_id:events.client});
    if(typeof prompt_id!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(prompt_id))throw Error("ComfyUI 未返回任务编号");
    const job={prompt_id,output,seed};
    events.observe(job);
    return job;
  }
  async function result(job) {
    if(job.failure)throw Error(job.failure);
    events.observe(job);
    const id=job.prompt_id;
    const item=(await comfy("/history/"+id))[id];
    if(!item){
      const queue=await comfy("/queue");
      const pos=queue.queue_pending.findIndex(row=>row[1]===id);
      if(pos>=0){delete job.missing;delete job.stage;return {state:"queued",position:pos+1}}
      if(queue.queue_running.some(row=>row[1]===id)){delete job.missing;return events.status(job)}
      // The job may have just moved from the queue to history.
      if(!job.missing){job.missing=true;return {state:"checking"}}
      throw Error("任务已取消或记录已清除");
    }
    events.forget(job);
    const image=item.outputs?.[job.output]?.images?.[0];
    if(item.status.status_str==="error" || image?.type!=="output")throw Error("工作流执行失败，请查看电脑上 ComfyUI 的日志");
    const root=await realpath(generatedDir);
    const file=await realpath(join(root,image.subfolder,image.filename));
    const name=relative(root,file);
    if(isAbsolute(name)||name.startsWith(".."))throw Error("图片不在图库目录内");
    const script=fileURLToPath(new URL("../backend/preview.py",import.meta.url));
    const {stdout}=await run(pythonPath,[script,file],{windowsHide:true,timeout:20000});
    job.file=file;
    return {state:"done",seed:job.seed,...JSON.parse(stdout)};
  }
  return async input=>{
    try {
      const {op,task}=input;
      if(op==="ping"){
        await comfy("/system_stats");
        if(input.catalog===true){
          listing ||= catalog(configFile).finally(()=>{listing=null});
          return json({state:"online",progress:1,resolutionControl:1,upload:caps,...await listing});
        }
        return json(input.capabilities===true?{state:"online",upload:caps}:{state:"online"});
      }
      if(typeof task!=="string" || !/^[0-9a-f]{32}$/.test(task))throw Error("任务编号无效");
      const now=Date.now();
      for(const [id,entry] of jobs)if(entry.until<now)jobs.delete(id);
      let transfer;
      if(["begin","piece","finish","cancel"].includes(op)){
        transfer=stage(input,now);
        if(op!=="finish")return json(transfer);
        input=transfer.payload;
      }
      if(op==="submit" && (uploads.has(task)||jobs.get(task)?.sid))throw Error("任务冲突");
      if((op==="submit"||op==="finish") && !jobs.has(task)){
        if(jobs.size>=128||active>=4)throw Error("近期任务已满，请稍后再试");
        active++;
        const promise=submit(input).finally(()=>{active--});
        jobs.set(task,{until:now+3600000,promise,sid:transfer?.sid,size:transfer?.size,
          digest:transfer?.digest??hash(JSON.stringify(input))});
      }
      if(!jobs.has(task))throw Error("任务已过期，请到电脑图库查看");
      if(op==="submit" && jobs.get(task).digest!==hash(JSON.stringify(input)))throw Error("任务冲突");
      const job=await jobs.get(task).promise;
      if(op==="submit"||op==="finish")return json({state:"accepted",seed:job.seed});
      if(op==="status"){
        job.checking??=result(job).finally(()=>{delete job.checking});
        return json(await job.checking);
      }
      if(op==="original" && job.file)return {status:200,type:"image/png",body:await readFile(job.file)};
      throw Error("操作无效或图片尚未生成");
    } catch(e) {
      return json({error:e.code || e instanceof SyntaxError || e instanceof TypeError ?
        "无法读取工作流或结果，请检查电脑配置 ("+(e.code||e.name)+")":e.message},400);
    }
  };
}

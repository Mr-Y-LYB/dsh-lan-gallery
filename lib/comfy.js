import {createHash,randomInt} from "node:crypto";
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

export async function prepare(file,prompt,seed) {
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
  encoder.inputs.text=prompt;
  samplers.forEach((node,i)=>{node.inputs.seed=seed+i});
  return {graph,output};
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
      await prepare(file,"check",0);
      items.push({id:identifier(name,file),label:name});
    }catch{unavailable++}
  }
  return {workflows:items,unavailable,omitted:Math.max(0,entries.length-128),packetBytes:12288};
}

export function drawing(configFile,{pythonPath,generatedDir}) {
  const jobs=new Map();
  let listing;
  async function submit({workflow,prompt,seed}) {
    const files=await authorized(configFile);
    if(typeof workflow!=="string")throw Error("电脑未配置此工作流");
    const name=/^wf_[a-f0-9]{32}$/.test(workflow)
      ?Object.keys(files).slice(0,128).find(k=>identifier(k,files[k])===workflow):workflow;
    if(name==null || !Object.hasOwn(files,name) || typeof files[name]!=="string")
      throw Error("电脑未配置此工作流或配置已变化，请刷新");
    if(typeof prompt!=="string" || !prompt.trim())throw Error("请输入提示词");
    if(Buffer.byteLength(JSON.stringify(prompt))>12288)throw Error("超出加密请求 12 KiB 上限，请缩短提示词");
    seed ??= randomInt(0,2147483648);
    if(!Number.isInteger(seed) || seed<0 || seed>2147483647)throw Error("种子须为 0 至 2147483647 的整数");
    const {graph,output}=await prepare(files[name],prompt,seed);
    const {prompt_id}=await comfy("/prompt",{prompt:graph});
    if(!prompt_id)throw Error("ComfyUI 未返回任务编号");
    return {prompt_id,output,seed};
  }
  async function result(job) {
    const id=job.prompt_id;
    const item=(await comfy("/history/"+id))[id];
    if(!item){
      const queue=await comfy("/queue");
      const pos=queue.queue_pending.findIndex(row=>row[1]===id);
      if(pos>=0)return {state:"queued",position:pos+1};
      if(queue.queue_running.some(row=>row[1]===id))return {state:"running"};
      // The job may have just moved from the queue to history.
      if(!job.missing){job.missing=true;return {state:"checking"}}
      throw Error("任务已取消或记录已清除");
    }
    const image=item.outputs[job.output]?.images?.[0];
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
          return json({state:"online",...await listing});
        }
        return json({state:"online"});
      }
      if(typeof task!=="string" || !/^[0-9a-f]{32}$/.test(task))throw Error("任务编号无效");
      const now=Date.now();
      for(const [id,entry] of jobs)if(entry.until<now)jobs.delete(id);
      if(op==="submit" && !jobs.has(task)){
        if(jobs.size>=128)throw Error("近期任务已满，请稍后再试");
        jobs.set(task,{until:now+3600000,promise:submit(input)});
      }
      if(!jobs.has(task))throw Error("任务已过期，请到电脑图库查看");
      const job=await jobs.get(task).promise;
      if(op==="submit")return json({state:"accepted",seed:job.seed});
      if(op==="status")return json(await result(job));
      if(op==="original" && job.file)return {status:200,type:"image/png",body:await readFile(job.file)};
      throw Error("操作无效或图片尚未生成");
    } catch(e) {
      return json({error:e.code || e instanceof SyntaxError || e instanceof TypeError ?
        "无法读取工作流或结果，请检查电脑配置 ("+(e.code||e.name)+")":e.message},400);
    }
  };
}

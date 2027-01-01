import {hash,taskId} from "./draw-store.js";

const text={type:"string"},integer={type:"integer"};
const task={task:text};
const fields={workflow:text,prompt:text,negative_prompt:text,steps:integer,cfg:{type:"number"},sampler_name:text,scheduler:text,seed:integer,width:integer,height:integer,reference_task:text};
const requiredFields=["workflow","prompt"];
const item={type:"object",additionalProperties:false,properties:fields,required:requiredFields};
const definitions={
  workflows:["仅在用户明确选用 Dshgallery 时列出已配置模板及只读配置。可传 workflow 名称或当前 id 单查，向用户展示模型、启用的 LoRA 权重及各阶段采样。null、unknown、未列出的权重表示无法确认。只核对时不要生成。仅为静态配置，不能证明运行时成功加载。与其他工具独立。",{workflow:text},[]],
  submit:["仅在用户明确要求 Dshgallery 本机单图时调用。多张用 dshgallery_batch。先查 dshgallery_workflows，用其 id 及开放参数。返回 accepted 后告诉用户任务编号，不要等待或重新提交。steps、cfg、sampler_name、scheduler 仅修改基础采样，reference_task 只用本会话已完成的任务。若失败、找不到原消息、工作流不支持参考编辑或状态未确认，停止本轮生图并明确报告原因；未经用户另行明确授权，不得切换到 Qwen、远程网关或其他生图工具，也不要用文生图冒充参考编辑。",
    fields,requiredFields],
  batch:["仅当用户明确要求 Dshgallery 本机生图并写明总数（如“生成 3 张”）时调用。每条消息一次提交全部 2–8 张，超出请用户分批，数量不明先询问。先查 dshgallery_workflows。count 等于总数，items 按顺序逐张填写单图参数，同参数也重复列出，未指定种子可省略。返回后报告受理情况，手机会在整批结束后汇总。不要要求逐张继续、自动重试、轮询等待或换工具。若接口拒绝或工作流不支持参考编辑，停止并说明原因；未经用户另行授权不得改走远程后端或文生图。仅在用户明确要求时重试失败项。",
    {count:{type:"integer",minimum:2,maximum:8},items:{type:"array",minItems:2,maxItems:8,items:item}},["count","items"]],
  status:["查询本会话 Dshgallery 任务。checking 或断线时保留 task，勿重提。完成后通过授权会话查看结果。",task,["task"]],
  cancel:["仅在用户明确要求时，按 task 取消本会话 Dshgallery 任务。",task,["task"]]
};

// Only registered with the host tools service. No phone RPC for invoking a tool.
export function registerDrawTools(ctx,bridge){
  for(const [op,[description,properties,required]] of Object.entries(definitions)){
    ctx.tools.register({
      name:"dshgallery_"+op,description,
      parameters:{type:"object",additionalProperties:false,properties,required},
      output:{schema:text,render:(_,value)=>[{type:"text",text:value}]},
      isConcurrencySafe:()=>false,
      async execute(args,exec){
        if(!exec.agent||exec.parent||!args||Object.keys(args).some(k=>!Object.hasOwn(properties,k))||
           required.some(k=>!Object.hasOwn(args,k)))throw Error("仅支持已授权会话的直接调用及列出的参数");
        exec.signal?.throwIfAborted();
        try{return JSON.stringify(await bridge.executeDraw(exec,op,args));}
        catch(error){
          if(op==="submit"||op==="batch")throw Error(String(error?.message||"生图提交失败")+"；请停止本轮生图并报告原因，未经用户明确授权不要切换其他后端或自动重试。");
          throw error;
        }
      }
    });
  }
}

// Slot one retains the original single-image identity. A retry, changed tool
// call ID, or new grant cannot create another slot for that user message.
const idFor=(session,seq,index=1)=>hash(JSON.stringify(index===1?["dshgallery",session,seq]:
  ["dshgallery",session,seq,index])).slice(0,32);
const user=e=>e.type==="user/message"&&e.data?.source?.kind==="user";
const terminal=new Set(["done","cancelled","failed"]);

// Require a total in the user's own instruction, never inferred from the
// number of model-generated prompts, reference images, steps or seeds.
function requestedCount(content){
  const raw=typeof content==="string"?content:Array.isArray(content)?
    content.filter(x=>x?.type==="text"&&typeof x.text==="string").map(x=>x.text).join("\n"):"";
  const words=raw.normalize("NFKC");
  // Only an explicit instruction or a dedicated quantity header is a
  // candidate. A list of individual descriptions is not itself a total.
  const pattern=/(?<![0-9零一二两三四五六七八九十百千])(?:[0-9]+|[零一二两三四五六七八九十百千]+)\s*(?:张|幅|个(?:图像|图片|生图任务)|images?\b|pictures?\b)/giu;
  let total;
  for(const match of words.matchAll(pattern)){
    const before=words.slice(Math.max(0,match.index-48),match.index);
    const after=words.slice(match.index+match[0].length,match.index+match[0].length+12);
    if(/^\s*(?:参考|输入|原图|素材|以内|以下|左右|以上|至|到)/u.test(after))continue;
    const command=/(?:一共|总共|共|合计|总数|数量|生成|生图|出图|画出|绘制|画|制作|再来|来|要|\b(?:generate|draw|create|make))\s*[:为]?\s*$/iu.exec(before);
    const token=/^[0-9]+|^[零一二两三四五六七八九十百千]+/u.exec(match[0])[0];
    const value=token==="两"?2:/^\d+$/.test(token)?Number(token):"零一二三四五六七八九".indexOf(token);
    if(command){
      const prefix=before.slice(0,command.index);
      if(/(?:不|别|不要|不用|禁止|不必|无需|不要再|不要给我|不想|最多|至少|各|每种|每个|don't|not)\s*$/iu.test(prefix))return -1;
    }else if(total!==undefined||!/(?:^|\n)\s*$/u.test(before)){
      if(total!==undefined&&value!==1&&/(?:和|再|另|[，,、+])\s*$/u.test(before))return -1;
      continue;
    }
    if(total!==undefined&&value!==total)return -1;
    total=value;
  }
  return total;
}
function validateBatch({count,items},total){
  if(!Number.isSafeInteger(count)||count<2||count>8||total!==count||!Array.isArray(items)||items.length!==count)
    throw Error("请明确本条消息的生图总数（如“生成 3 张”），每张列一项，最多 8 张，更多请分批");
  for(const entry of items){
    if(!entry||typeof entry!=="object"||Array.isArray(entry)||requiredFields.some(k=>!Object.hasOwn(entry,k))||
       Object.keys(entry).some(k=>!Object.hasOwn(fields,k)||(fields[k]===integer?!Number.isSafeInteger(entry[k]):
         fields[k]===text?typeof entry[k]!=="string":!Number.isFinite(entry[k]))))
      throw Error("每项只能提供单图工作流及开放的参数");
  }
}

export function sessionDrawing(draw,session,authorized,history){
  const tracked=new Map();
  let selected;
  async function request(input){
    if(!authorized())throw Error("生图会话未授权");
    const response=await draw(input);
    if(!authorized())throw Error("生图会话已变更");
    const data=JSON.parse(response.body);
    if(response.status!==200)throw Error(data.error);
    return data;
  }
  function track(data,group=tracked.get(data.task)?.group){
    // Evict whole groups so the last card cannot imply a partial batch is done.
    if(tracked.size>=16&&!tracked.has(data.task)){
      const oldest=tracked.values().next().value;
      for(const [id,entry] of tracked)if(entry===oldest||oldest.group&&entry.group?.batch===oldest.group.batch)tracked.delete(id);
    }
    tracked.set(data.task,{data,time:0,group});
    return data;
  }
  function trackBatch(batch,rows){
    const count=rows.length;
    const items=rows.map((row,i)=>{
      const group={batch,count,index:i+1};
      const previous=tracked.get(row.task)?.data;
      const data=previous&&previous.submitted!==false&&row.state==="accepted"?previous:row;
      track(data,group);
      return {...data,...group,unchanged:row.unchanged};
    });
    return {batch,count,items};
  }
  async function execute(exec,op,args){
    if(op==="workflows"){
      selected=undefined;
      const data=await request({op:"ping",catalog:true,workflow:args.workflow});
      if(data.workflows.length===1){
        const {label,review}=data.workflows[0];
        selected={label,review};
      }
      return data;
    }
    if(op==="submit"||op==="batch"){
      // A single turn can produce thousands of tool/step events. Do not reuse
      // a previous turn if this one contains no actual user message.
      let event;
      for(const e of history()){
        if(user(e)){event=e;break}
        if(e.type==="turn/start")break;
      }
      if(!event||!Number.isSafeInteger(event.seq))throw Error("未找到本轮对应的用户消息，请重新发送本轮请求");
      const task=idFor(session,event.seq);
      const total=requestedCount(event.data.content);
      if(total!==undefined&&(!Number.isSafeInteger(total)||total<1||total>8))
        throw Error("请明确唯一总数，每条消息最多生成 8 张，更多请分批");
      if(op==="submit"){
        if(total>1)throw Error("多张请一次使用 dshgallery_batch");
        return track(await request({...args,op,task}));
      }
      validateBatch(args,total);
      if(!authorized())throw Error("生图会话未授权");
      const inputs=args.items.map((entry,i)=>({...entry,op:"submit",task:idFor(session,event.seq,i+1)}));
      let rows;
      try{rows=await draw.batch(inputs,exec.signal)}
      catch{throw Error("批量提交中断，请核对原任务状态，勿重新开跑")}
      if(!authorized())throw Error("生图会话已变更");
      return trackBatch(task,rows);
    }
    if(!taskId(args.task))throw Error("任务编号无效");
    return track(await request({op,task:args.task,summary:true,detail:true}));
  }
  // Rebuild only references to our own directly submitted tasks after a new
  // desktop authorization. Do not parse any recorded tool arguments/results.
  const candidates=new Map();
  let pending=false,turns=0;
  for(const e of history()){
    if(e.type==="tool/call"&&["dshgallery_submit","dshgallery_batch"].includes(e.data?.name))pending=true;
    if(user(e)){
      if(pending&&Number.isSafeInteger(e.seq))candidates.set(e.seq,idFor(session,e.seq));
      pending=false;
      if(candidates.size>=16)break;
    }
    if(e.type==="turn/start"){pending=false;if(++turns>=16)break}
  }
  async function recover(){
    const groups=[];
    let size=0;
    for(const [seq,task] of [...candidates].slice(0,16)){
      let count;
      try{count=await draw.batchSize(task)||1}catch{continue}
      if(size+count>16)break;
      const rows=await Promise.all(Array.from({length:count},async(_,i)=>{
        const id=idFor(session,seq,i+1);
        try{return await draw.recall(id)??{task:id,state:"failed",code:"not_submitted",submitted:false}}
        catch{return {task:id,state:"checking",code:"storage"}}
      }));
      if(count===1&&rows[0].submitted===false)continue;
      size+=count;
      groups.unshift({task,rows});
    }
    if(!authorized())return;
    for(const {task,rows} of groups){
      if(rows.some(row=>tracked.has(row.task)&&tracked.get(row.task).group))continue;
      if(rows.length>1)trackBatch(task,rows);
      else if(!tracked.has(rows[0].task))track(rows[0]); // never replace a live status with an earlier recovery read
    }
  }
  recover().catch(()=>{});
  function snapshot(){
    // Never await ComfyUI on the chat path. Only poll while a paired client is reading.
    for(const entry of tracked.values()){
      if(terminal.has(entry.data.state)||entry.polling||Date.now()-entry.time<950)continue;
      entry.time=Date.now();
      entry.polling=request({op:"status",task:entry.data.task,summary:true,detail:true})
        .then(data=>{entry.data=data})
        .catch(()=>{entry.data={task:entry.data.task,state:"checking",code:"offline"}})
        .finally(()=>{entry.polling=null});
    }
    return [...tracked.values()].map(({data,group})=>({...data,...group,source:"dshgallery"}));
  }
  async function result(task){
    if(!taskId(task)||!tracked.has(task))throw Error("任务未授权");
    const entry=tracked.get(task);
    const data=await request({op:"claim",task});
    const {state,code,width,height,preview}=data;
    // A completed summary stops polling. The first preview may be the only
    // read that learns the original was removed after that summary.
    if(entry===tracked.get(task)&&entry.data.state==="done"&&data.task===task&&
       state==="failed"&&code==="result_unavailable"&&data.completed===true){
      entry.data={task,state,code,completed:true};
    }
    return {task,state,code,width,height,preview};
  }
  return {execute,snapshot,result,review:()=>selected};
}

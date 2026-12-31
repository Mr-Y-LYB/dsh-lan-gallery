import {hash,taskId} from "./draw-store.js";

const text={type:"string"},integer={type:"integer"};
const task={task:text};
const definitions={
  workflows:["列出当前授权的 Dshgallery 本机 ComfyUI 模板和实际可编辑字段。使用前先查此列表，Turbo 必须有对应模板。与 qwen_image_* 的能力和任务独立。",{},[]],
  submit:["仅在用户明确要求 Dshgallery 本机生图时调用。先查 dshgallery_workflows，用其 id 及开放参数。每条用户消息限一个任务。返回 accepted 后告诉用户任务编号，不要等待或重新提交。steps、cfg、sampler_name、scheduler 仅修改基础采样，reference_task 只用本会话已完成的任务。禁止用其他工具静默替换。",
    {workflow:text,prompt:text,negative_prompt:text,steps:integer,cfg:{type:"number"},sampler_name:text,scheduler:text,seed:integer,width:integer,height:integer,reference_task:text},
    ["workflow","prompt"]],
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
        return JSON.stringify(await bridge.executeDraw(exec,op,args));
      }
    });
  }
}

const idFor=(session,seq)=>hash(JSON.stringify(["dshgallery",session,seq])).slice(0,32);
const user=e=>e.type==="user/message"&&e.data?.source?.kind==="user";
const terminal=new Set(["done","cancelled","failed"]);
export function sessionDrawing(draw,session,authorized,recent){
  const tracked=new Map();
  async function request(input){
    if(!authorized())throw Error("生图会话未授权");
    const response=await draw(input);
    if(!authorized())throw Error("生图会话已变更");
    const data=JSON.parse(response.body);
    if(response.status!==200)throw Error(data.error);
    return data;
  }
  function track(data){
    if(tracked.size>=16&&!tracked.has(data.task))tracked.delete(tracked.keys().next().value);
    tracked.set(data.task,{data,time:0});
    return data;
  }
  async function execute(exec,op,args){
    if(op==="workflows")return request({op:"ping",catalog:true});
    if(op==="submit"){
      const event=recent().findLast(user);
      if(!event||!Number.isSafeInteger(event.seq))throw Error("未找到对应的用户消息");
      const task=idFor(session,event.seq);
      return track(await request({...args,op,task}));
    }
    if(!taskId(args.task))throw Error("任务编号无效");
    return track(await request({op,task:args.task,summary:true,detail:true}));
  }
  // Rebuild only references to our own directly submitted tasks after a new
  // desktop authorization. Do not parse any recorded tool arguments/results.
  const candidates=new Set();
  let seq;
  for(const e of recent()){
    if(user(e))seq=e.seq;
    if(e.type==="tool/call"&&e.data?.name==="dshgallery_submit"&&Number.isSafeInteger(seq))
      candidates.add(idFor(session,seq));
  }
  for(const task of [...candidates].slice(-8)){
    request({op:"claim",task,summary:true}).then(data=>{if(!tracked.has(task))track(data)}).catch(()=>{});
  }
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
    return [...tracked.values()].map(({data})=>({...data,source:"dshgallery"}));
  }
  async function result(task){
    if(!taskId(task)||!tracked.has(task))throw Error("任务未授权");
    const data=await request({op:"claim",task});
    const {state,code,width,height,preview}=data;
    return {task,state,code,width,height,preview};
  }
  return {execute,snapshot,result};
}

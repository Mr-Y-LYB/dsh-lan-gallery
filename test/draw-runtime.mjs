import {Context} from "@deepseek-ai/cordis";
import {LlmAdapter} from "@deepseek-ai/dsh-llm";
import {mountAgentLoopTestDependencies,mountAgentLoopTestHarness} from "@deepseek-ai/dsh-agent-loop-testkit";
import {conversationBridge} from "../lib/chat.js";
import {registerDrawTools} from "../lib/draw-tools.js";
import {drawing} from "../lib/comfy.js";
import {newKey,phone,encryptedServer} from "../lib/remote.js";
import {mkdtemp,writeFile,rm,readdir,readFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import assert from "node:assert/strict";
import sharp from "sharp";
import {setTimeout as wait} from "node:timers/promises";

const dir=await mkdtemp(join(tmpdir(),"draw-agent-")),file=join(dir,"graph.json"),config=join(dir,"config.json");
const graph={1:{class_type:"CLIPTextEncode",inputs:{text:"placeholder"}},
  2:{class_type:"KSampler",inputs:{seed:4,steps:8,positive:["1",0],negative:["4",0]}},
  3:{class_type:"SaveImage",inputs:{images:["5",0]}},
  4:{class_type:"CLIPTextEncode",inputs:{text:"placeholder"}},
  5:{class_type:"VAEDecode",inputs:{samples:["2",0]}}};
await writeFile(file,JSON.stringify(graph));
await writeFile(config,JSON.stringify({turbo:file}));
await sharp({create:{width:64,height:72,channels:3,background:"#336699"}}).png().toFile(join(dir,"output.png"));
const native=fetch,ctx=new Context(),key=newKey();
let submits=0,done=false,deny=false,op,params={},server;
let calls=[],batchMode=false,offline=false,socket,release;
const posted=[],history={},cancelled=[],gate=new Promise(ok=>release=ok);
class Events{
  constructor(){socket=this;this.readyState=1}
  close(){}
  step(prompt_id,value){this.onmessage({data:JSON.stringify({type:"progress",data:{prompt_id,node:"2",value,max:8}})})}
}
globalThis.fetch=async(url,options)=>{
  if(!url.startsWith("http://127.0.0.1:8188"))return native(url,options);
  if(batchMode){
    const path=new URL(url).pathname;
    if(path==="/prompt"){
      const data=JSON.parse(options.body);
      posted.push(data);
      if(data.prompt[2].inputs.seed===101)throw new DOMException("PRIVATE","TimeoutError");
      if(data.prompt[2].inputs.seed===808)return Response.json({error:"PRIVATE"},{status:400});
      await gate;
      return Response.json({prompt_id:data.prompt_id});
    }
    if(offline)throw Error("PRIVATE disconnected");
    if(path.startsWith("/history/")){
      const id=path.split("/").at(-1);
      return Response.json(history[id]?{[id]:history[id]}:{});
    }
    if(path==="/queue")return Response.json({queue_running:posted.map(x=>[1,x.prompt_id,{},x.extra_data]),queue_pending:[]});
    if(path.endsWith("/cancel")){cancelled.push(path);return Response.json({cancelled:true})}
  }
  if(url.endsWith("/prompt")){
    const {prompt}=JSON.parse(options.body);
    assert.equal(prompt[1].inputs.text,"PRIVATE_PROMPT");
    assert.equal(prompt[4].inputs.text,"PRIVATE_NEGATIVE");
    submits++;
    return Response.json({prompt_id:"runtime"});
  }
  if(url.endsWith("/queue"))return Response.json({queue_running:[[1,"runtime"]],queue_pending:[]});
  if(url.endsWith("/history/runtime"))return Response.json(done?{runtime:{status:{status_str:"success"},
    outputs:{3:{images:[{filename:"output.png",subfolder:"",type:"output"}]}}}}:{});
  if(url.endsWith("/system_stats")||url.endsWith("/object_info/KSampler"))return Response.json({});
  throw Error("Unexpected endpoint");
};
let n=0;
class Fixture extends LlmAdapter{
  async *stream(options){
    if(calls.length)({op,params}=calls.shift());
    if(op){
      const name="dshgallery_"+op;
      assert(options.tools.some(t=>t.name===name));
      op=null;
      const call={type:"tool-call",name,id:"fixture-"+ ++n,arguments:JSON.stringify(params)};
      yield {type:"block-start",index:0,blockType:"tool-call"};
      yield {type:"tool-call-delta",index:0,id:call.id,name,argumentsDelta:call.arguments};
      yield {type:"block-end",index:0,block:call};
      yield {type:"finish",reason:{kind:"tool-calls"}};return;
    }
    yield {type:"block-start",index:0,blockType:"text"};
    yield {type:"text-delta",index:0,text:"ok"};
    yield {type:"block-end",index:0,block:{type:"text",text:"ok"}};
    yield {type:"finish",reason:{kind:"stop"}};
  }
}
try{
  await mountAgentLoopTestDependencies(ctx);
  ctx.on("tools/pre-execute",async (_exec,next)=>deny?{kind:"deny",reason:"synthetic denial"}:await next());
  ctx.llm.registerAdapter(["fixture"],new Fixture());
  const bridge=conversationBridge(ctx,{createDrawing:(scope,allowed)=>drawing(config,{scope,allowed,reviewWorkflows:true,generatedDir:dir,pythonPath:"python3"},Events)});
  registerDrawTools(ctx,bridge);
  const harness=await mountAgentLoopTestHarness(ctx);
  const create=id=>harness.create(id,{provider:"fixture",model:"fixture"});
  const a=await create("draw-one"),b=await create("draw-two");
  server=encryptedServer(key,()=>assert.fail(),undefined,bridge.remote);
  await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
  const send=phone(key,"http://127.0.0.1:"+server.address().port);
  let grant;
  const req=async(input,status=200)=>{
    const r=await send("POST","/chat",undefined,undefined,false,{grant,...input});
    assert.equal(r.status,status,r.body.toString());
    assert(!r.body.includes("PRIVATE"));assert(!r.body.includes(dir));
    return JSON.parse(r.body);
  };
  async function authorize(agent){
    bridge.authorize(agent.id);
    const snapshot=await req({op:"ping"});assert.equal(snapshot.localDraw,true);
    grant=snapshot.grant;
  }
  async function turn(tool,args,fail=false,text="fixture"){
    op=tool;params=args;
    const input={op:"submit",task:newKey(),text};
    await req(input);await req(input);await a.whenIdle();
    const snapshot=await req({op:"snapshot"});
    const row=snapshot.messages.filter(m=>m.role==="tool").at(-1);
    assert.equal(row.tool.name,"dshgallery_"+tool);
    assert.equal(row.tool.source,"dshgallery");
    assert.equal(row.tool.state,fail?"failed":"completed",tool+" "+text);
    return snapshot;
  }
  await authorize(a);
  await turn("workflows",{});
  const args={workflow:"turbo",prompt:"PRIVATE_PROMPT",negative_prompt:"PRIVATE_NEGATIVE",steps:7};
  deny=true;await turn("submit",args,true);assert.equal(submits,0);
  deny=false;
  const first=await turn("submit",args);
  assert.equal(submits,1);
  const task=first.jobs[0].task;
  await turn("status",{task});
  done=true;
  // The actual submit returns before the upstream POST acknowledgement. A
  // faster runner can reach status while that asynchronous POST is settling.
  // Observe the same durable task until its completion; never enqueue again.
  let last=await turn("status",{task});
  for(let i=0;i<80&&!last.jobs.find(j=>j.task===task)?.result;i++){
    await wait(50);
    last=await req({op:"snapshot"});
  }
  assert.deepEqual(last.jobs.find(j=>j.task===task)?.result,{task});
  const preview=await req({op:"draw_result",task});
  assert.equal(preview.width,64,"Expected JPEG preview; status="+preview.state+" code="+preview.code);
  const toolResults=a.session.snapshotEvents(0,a.session.seq).filter(e=>e.type==="tool/result");
  assert(toolResults.length>=4&&!JSON.stringify(toolResults).includes("PRIVATE"));
  const old=grant;
  await authorize(b);
  await req({op:"draw_result",grant:old,task},409);
  await req({op:"draw_result",task},409);
  assert.deepEqual((await req({op:"snapshot"})).jobs,[]);
  await assert.rejects(async()=>bridge.executeDraw({agent:a},"status",{task}),/授权/);
  await authorize(a);
  await new Promise(ok=>setTimeout(ok,100));
  assert.equal((await req({op:"draw_result",task})).height,72);
  assert.equal(submits,1);
  batchMode=true;
  const blue={workflow:"turbo",prompt:"PRIVATE blue cube",seed:101,steps:8};
  const red={workflow:"turbo",prompt:"PRIVATE red sphere",seed:102,steps:5};
  const two={count:2,items:[blue,red]};
  const drawTwo="请用 Dshgallery 本机工作流生成两张，一张蓝色立方体，一张红色球体";
  deny=true;await turn("batch",two,true,drawTwo);deny=false;
  for(const text of ["生成蓝色立方体，种子 2，8 步","两张参考图","不要生成两张","生成 3 张","生成9张","生成2张或生成3张"])
    await turn("batch",two,true,text);
  await turn("batch",{count:2,items:[blue]},true,drawTwo);
  await turn("batch",{count:9,items:Array(9).fill(blue)},true,"生成9张");
  await turn("batch",{count:2,items:[blue,{...red,task}]},true,drawTwo);
  await turn("submit",blue,true,drawTwo);
  assert.equal(posted.length,0);
  await req({op:"batch",...two},409);
  await authorize(a);await wait(60);
  assert(!(await req({op:"snapshot"})).jobs.some(j=>j.batch));
  const eight={count:8,items:[blue,red,red,{...blue,seed:104},{...red,seed:105},
    {...blue,seed:106},{...blue,seed:107},{...red,seed:808}]};
  // Simulate a model submitting the same approved call twice, with two call
  // IDs in the same turn and the phone retrying the identical chat request.
  calls=[{op:"batch",params:eight},{op:"batch",params:eight}];
  const accepted=await turn("batch",eight,false,"请用 Dshgallery 本机生成 8 张蓝色立方体和红色球体");
  assert.equal(calls.length,0);
  assert.equal(accepted.drawBatch,8);
  const group=accepted.jobs.filter(j=>j.batch),ids=group.map(j=>j.task);
  assert.equal(new Set(ids).size,8);
  assert.equal(posted.length,8);
  assert.deepEqual(group.map(j=>j.index),[1,2,3,4,5,6,7,8]);
  assert(group.every(j=>j.count===8&&j.batch===ids[0]&&j.source==="dshgallery"));
  assert.equal(posted.filter(p=>p.prompt[2].inputs.seed===102&&p.prompt[2].inputs.steps===5&&p.prompt[1].inputs.text===red.prompt).length,2);
  assert.equal(new Set(posted.map(p=>p.prompt_id)).size,8);
  release();await wait(50);
  const nativeId=seed=>posted.find(p=>p.prompt[2].inputs.seed===seed).prompt_id;
  const status=async i=>(await turn("status",{task:ids[i]})).jobs.find(j=>j.task===ids[i]);
  assert.equal((await status(0)).state,"running");
  socket.step(nativeId(101),3);socket.step(nativeId(104),6);
  assert.equal((await status(0)).value,3);assert.equal((await status(3)).value,6);
  const complete=(seed,filename="output.png")=>history[nativeId(seed)]={status:{status_str:"success",completed:true},
    outputs:{3:{images:[{filename,subfolder:"",type:"output"}]}}};
  complete(104);
  assert.equal((await status(3)).state,"done");
  offline=true;assert.equal((await status(0)).code,"offline");offline=false;
  const cancel=await turn("cancel",{task:ids[4]});
  assert.equal(cancel.jobs.find(j=>j.task===ids[4]).state,"cancelled");
  assert.deepEqual(cancelled,["/api/jobs/"+nativeId(105)+"/cancel"]);
  history[nativeId(106)]={status:{status_str:"error",messages:[]}};
  assert.equal((await status(5)).code,"execution_error");
  assert.equal((await status(7)).code,"rejected");
  complete(101);complete(107);
  for(const p of posted.filter(p=>p.prompt[2].inputs.seed===102))history[p.prompt_id]=history[nativeId(104)];
  const revoked=grant;
  await authorize(b);
  await req({op:"draw_result",grant:revoked,task:ids[0]},409);
  await req({op:"draw_result",task:ids[0]},409);
  await assert.rejects(bridge.executeDraw({agent:b},"status",{task:ids[0]}),/未知/);
  await assert.rejects(async()=>bridge.executeDraw({agent:a},"batch",eight),/授权/);
  await authorize(a);
  async function restored(batch,count){
    for(let i=0;i<80;i++){
      const rows=(await req({op:"snapshot"})).jobs.filter(j=>j.batch===batch);
      if(rows.length===count&&rows.every(j=>["done","failed","cancelled"].includes(j.state)))return rows;
      await wait(50);
    }
    assert.fail("batch did not settle");
  }
  const finished=await restored(ids[0],8);
  assert.deepEqual(finished.map(j=>j.task),ids);
  assert.deepEqual(finished.map(j=>j.state),["done","done","done","done","cancelled","failed","done","failed"]);
  assert.equal((await req({op:"draw_result",task:ids[3]})).width,64);
  assert.equal(posted.length,8);
  // Only slots rejected *before* reservation may be corrected in this turn.
  const partial={count:2,items:[red,{...blue,steps:900}]};
  const rejected=(await turn("batch",partial,false,drawTwo)).jobs.slice(-2);
  assert.equal(rejected[1].submitted,false);assert.equal(posted.length,9);
  await authorize(a);await wait(80);
  const retry=await bridge.executeDraw({agent:a},"batch",{count:2,items:[blue,red]});
  assert.equal(retry.items[0].unchanged,"conflict");
  assert.deepEqual(retry.items.map(j=>j.task),rejected.map(j=>j.task));
  assert.equal(posted.length,10);
  const replay=await bridge.executeDraw({agent:a},"batch",{count:2,items:[red,red]});
  assert.deepEqual(replay.items.map(j=>j.task),rejected.map(j=>j.task));
  assert.equal(posted.length,10);
  await turn("submit",{...red,seed:909},false,"只重试失败的第六项，生成一张红色球体");
  assert.equal(posted.length,11);
  assert.equal(posted.at(-1).prompt[2].inputs.seed,909);
  await wait(50);
  assert(!JSON.stringify(a.session.snapshotEvents(0,a.session.seq).filter(e=>e.type==="tool/result")).includes("PRIVATE"));
  const jobs=join(dir,"lan-gallery-jobs");
  for(const name of await readdir(jobs,{recursive:true}))if(/\.(json|batch)$/.test(name)){
    const value=await readFile(join(jobs,name),"utf8");
    assert(!value.includes("PRIVATE")&&!value.includes(dir));
    if(name.endsWith(".batch"))assert.deepEqual(Object.keys(JSON.parse(value)),["count"]);
  }
  console.log("PASS batch AgentLoop: gate, explicit quantity, 8 independent slots, delayed/lost ACK, redelivery, progress, offline, single cancellation, regrant, validation repair and scoped results");
  bridge.clear();await req({op:"draw_result",task},409);
  console.log("PASS encrypted /chat → official DSH AgentLoop → native permission gate → dshgallery tools → synthetic ComfyUI, private data, regrant and result scope");
}finally{server?.close();globalThis.fetch=native;await ctx.fiber.dispose();await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100})}

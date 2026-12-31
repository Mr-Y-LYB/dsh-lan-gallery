import {Context} from "@deepseek-ai/cordis";
import {LlmAdapter} from "@deepseek-ai/dsh-llm";
import {mountAgentLoopTestDependencies,mountAgentLoopTestHarness} from "@deepseek-ai/dsh-agent-loop-testkit";
import {conversationBridge} from "../lib/chat.js";
import {registerDrawTools} from "../lib/draw-tools.js";
import {drawing} from "../lib/comfy.js";
import {newKey,phone,encryptedServer} from "../lib/remote.js";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import assert from "node:assert/strict";
import sharp from "sharp";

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
globalThis.fetch=async(url,options)=>{
  if(!url.startsWith("http://127.0.0.1:8188"))return native(url,options);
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
  const bridge=conversationBridge(ctx,{createDrawing:(scope,allowed)=>drawing(config,{scope,allowed,generatedDir:dir,pythonPath:"python3"},null)});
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
  async function turn(tool,args,fail=false){
    op=tool;params=args;
    const input={op:"submit",task:newKey(),text:"fixture"};
    await req(input);await req(input);await a.whenIdle();
    const snapshot=await req({op:"snapshot"});
    const row=snapshot.messages.filter(m=>m.role==="tool").at(-1);
    assert.equal(row.tool.name,"dshgallery_"+tool);
    assert.equal(row.tool.source,"dshgallery");
    assert.equal(row.tool.state,fail?"failed":"completed");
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
  const last=await turn("status",{task});
  assert.deepEqual(last.jobs[0].result,{task});
  assert.equal((await req({op:"draw_result",task})).width,64);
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
  bridge.clear();await req({op:"draw_result",task},409);
  console.log("PASS encrypted /chat → official DSH AgentLoop → native permission gate → dshgallery tools → synthetic ComfyUI, private data, regrant and result scope");
}finally{server?.close();globalThis.fetch=native;await ctx.fiber.dispose();await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100})}

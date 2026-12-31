// Offline direct and encrypted-phone turns on the very same official DSH loop.
import {Context} from "@deepseek-ai/cordis";
import {LlmAdapter,createUserMessage} from "@deepseek-ai/dsh-llm";
import {mountAgentLoopTestDependencies,mountAgentLoopTestHarness} from "@deepseek-ai/dsh-agent-loop-testkit";
import {defineTool} from "@deepseek-ai/dsh-tools";
import AttachmentLocal from "@deepseek-ai/dsh-attachment-local";
import {conversationBridge} from "../lib/chat.js";
import {registerDrawTools} from "../lib/draw-tools.js";
import {newKey,encryptedServer,phone} from "../lib/remote.js";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";

const ctx=new Context(),home=await mkdtemp(join(tmpdir(),"remote-parity-"));
let server,deny=false,agent,gates=0,localCalls=0;
const requests=[],runs=[],name="native_fixture";
const text="  蓝色立方体\n红色球体，按当前会话处理  ";
const image=(await sharp({create:{width:48,height:48,channels:3,background:"#2050ff"}}).jpeg().toBuffer()).toString("base64");
class Fixture extends LlmAdapter{
  async *stream(options){
    const user=options.messages.filter(m=>m.role==="user");
    const last=user.at(-1);
    const turn=user.length;
    const round=requests.filter(r=>r.turn===turn).length;
    requests.push({turn,last,model:options.model,tools:options.tools.map(t=>t.name).sort()});
    if(round<2){
      const call={type:"tool-call",name,id:"fixture-"+turn+"-"+round,arguments:JSON.stringify({value:"PRIVATE "+round})};
      yield {type:"block-start",index:0,blockType:"tool-call"};
      yield {type:"tool-call-delta",index:0,id:call.id,name,argumentsDelta:call.arguments};
      yield {type:"block-end",index:0,block:call};
      yield {type:"finish",reason:{kind:"tool-calls"}};return;
    }
    const reply=deny?"审批未通过":"处理完成";
    yield {type:"block-start",index:0,blockType:"text"};
    yield {type:"text-delta",index:0,text:reply};
    yield {type:"block-end",index:0,block:{type:"text",text:reply}};
    yield {type:"finish",reason:{kind:"stop"}};
  }
}
try{
  await mountAgentLoopTestDependencies(ctx);
  await ctx.plugin(AttachmentLocal,{dshHome:home});
  ctx.on("tools/pre-execute",async(_exec,next)=>{
    gates++;
    return deny?{kind:"deny",reason:"PRIVATE fixture denial"}:await next();
  });
  ctx.llm.registerAdapter(["fixture"],new Fixture());
  ctx.tools.register(defineTool({name,description:"Synthetic native tool",
    parameters:{value:{type:"string",required:true}},
    output:{schema:{type:"string"},render:(_,v)=>[{type:"text",text:v}]},
    async execute(args,exec){assert.equal(exec.agent,agent);runs.push(args.value);return "PRIVATE tool output"}}));
  const bridge=conversationBridge(ctx,{createDrawing:()=>async()=>{localCalls++;throw Error("No local workflow expected")}});
  registerDrawTools(ctx,bridge);
  const harness=await mountAgentLoopTestHarness(ctx);
  agent=await harness.create("fixture-same",{provider:"fixture",model:"fixture"});
  const other=await harness.create("fixture-other",{provider:"fixture",model:"fixture"});
  const original=agent.session,model=agent.model;
  const key=newKey();
  server=encryptedServer(key,()=>assert.fail(),undefined,bridge.remote);
  await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
  const send=phone(key,"http://127.0.0.1:"+server.address().port);
  let grant;
  async function req(input,status=200){
    const r=await send("POST","/chat",undefined,undefined,false,{grant,...input});
    assert.equal(r.status,status);
    assert(!r.body.includes("PRIVATE"));
    return JSON.parse(r.body);
  }
  bridge.authorize(agent.id);grant=(await req({op:"ping"})).grant;
  for(const denied of [false,true]){
    deny=denied;
    const outcomes=[];
    for(const desktop of [true,false]){
      const after=agent.session.seq-1;
      if(desktop){
        const content=await ctx.attachments.admitPromptContent([{type:"text",text},{type:"image",data:image,mediaType:"image/jpeg"}]);
        agent.followup(createUserMessage({content,source:{kind:"user"}}));
      }else{
        const input={op:"submit",task:newKey(),text,image};
        await req(input);await req(input);
      }
      await agent.whenIdle();
      assert.equal(agent.session,original);assert.equal(agent.model,model);
      const snapshot=await req({op:"snapshot",after});
      assert.equal(snapshot.status,"idle");assert.deepEqual(snapshot.jobs,[]);
      const rows=snapshot.messages;
      assert.equal(rows.find(m=>m.role==="user").text,text);
      assert(rows.find(m=>m.role==="user").hasImage);
      assert.equal(rows.at(-1).text,denied?"审批未通过":"处理完成");
      assert.equal(rows.filter(m=>m.tool?.name===name&&m.tool.state===(denied?"failed":"completed")).length,2);
      outcomes.push(rows.map(m=>[m.role,m.text,m.hasImage,m.tool?.name,m.tool?.state]));
    }
    assert.deepEqual(outcomes[0],outcomes[1]);
  }
  assert.deepEqual(requests.map(r=>r.turn),[1,1,1,2,2,2,3,3,3,4,4,4]);
  for(const r of requests){
    assert(r.tools.includes(name)&&r.tools.includes("dshgallery_batch"));
    assert.deepEqual(r.tools,requests[0].tools);
    assert.deepEqual(r.model,requests[0].model);
    assert.deepEqual(r.last.content,requests[0].last.content);
  }
  assert.deepEqual(runs,["PRIVATE 0","PRIVATE 1","PRIVATE 0","PRIVATE 1"]);
  assert.equal(gates,8);assert.equal(localCalls,0);
  assert(!other.session.deriveMessages().some(m=>m.role==="user"));
  bridge.clear();
  await req({op:"submit",task:newKey(),text,image},409);
  await req({op:"snapshot"},409);
  assert.equal(gates,8);
  console.log("PASS direct vs encrypted phone: same DSH Agent/session/model/tool list, exact text and admitted JPEG, 2 native calls x 4 turns, 8 approvals checked, denial, isolated tool feedback and revoke");
}finally{server?.close();await ctx.fiber.dispose();await rm(home,{recursive:true,force:true})}

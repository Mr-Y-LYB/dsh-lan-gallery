// Optional integration check against actual official DSH runtime packages.
// Install matching @deepseek-ai/dsh and @deepseek-ai/dsh-agent-loop-testkit in an isolated workspace before running.
// No API keys, model calls over network, real user sessions, or private files.
import {Context} from "@deepseek-ai/cordis";
import {LlmAdapter,createUserMessage} from "@deepseek-ai/dsh-llm";
import {mountAgentLoopTestDependencies,mountAgentLoopTestHarness} from "@deepseek-ai/dsh-agent-loop-testkit";
import {defineTool} from "@deepseek-ai/dsh-tools";
import {conversationBridge} from "../lib/chat.js";
import {newKey} from "../lib/remote.js";
import assert from "node:assert/strict";
import AttachmentLocal from "@deepseek-ai/dsh-attachment-local";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import sharp from "sharp";
const ctx=new Context();let calls=0,toolRuns=0,qwenRuns=0,requests=[],deny=false;const home=await mkdtemp(join(tmpdir(),"dsh-gallery-test-"));
class Fixture extends LlmAdapter{
 async *stream(options){
  requests.push(options.messages.map(m=>m.role));
  if(++calls===6||calls===8){
   const call={type:"tool-call",name:"qwen_generate_image",id:"fixture-qwen-"+calls,arguments:"{}"};
   assert(options.tools.some(t=>t.name===call.name),"Native tools remain visible in phone and desktop turns");
   assert(!options.tools.some(t=>t.name.startsWith("dshgallery_")),"no Dshgallery agent tools injected");
   yield {type:"block-start",index:0,blockType:"tool-call"};
   yield {type:"tool-call-delta",index:0,id:call.id,name:call.name,argumentsDelta:call.arguments};
   yield {type:"block-end",index:0,block:call};
   yield {type:"finish",reason:{kind:"tool-calls"}};return;
  }
  if(calls===1||calls===4){
   assert(options.tools.some(t=>t.name==="gallery_fixture_tool"),"actual DSH plugin tool is included");
   const call={type:"tool-call",name:"gallery_fixture_tool",id:"fixture-call-"+calls,arguments:'{"value":"山景"}'};
   yield {type:"block-start",index:0,blockType:"tool-call"};
   yield {type:"tool-call-delta",index:0,id:call.id,name:call.name,argumentsDelta:call.arguments};
   yield {type:"block-end",index:0,block:call};
   yield {type:"finish",reason:{kind:"tool-calls"}};return;
  }
  const text=calls===2?"真实 DSH 工具完成后的回复":calls===3?"真实 DSH 第二轮回复":"DSH 权限拒绝后的回复";
  yield {type:"block-start",index:0,blockType:"text"};
  yield {type:"text-delta",index:0,text:text.slice(0,6)};
  await new Promise(r=>setTimeout(r,50));
  yield {type:"text-delta",index:0,text:text.slice(6)};
  yield {type:"block-end",index:0,block:{type:"text",text}};
  yield {type:"finish",reason:{kind:"stop"}};
 }
}
try{
 await mountAgentLoopTestDependencies(ctx);
 await ctx.plugin(AttachmentLocal,{dshHome:home});
 ctx.on("tools/pre-execute",async (_exec,next)=>deny?{kind:"deny",reason:"fixture permission denied"}:await next());
 ctx.llm.registerAdapter(["fixture"],new Fixture());
 ctx.tools.register(defineTool({name:"gallery_fixture_tool",description:"Synthetic authorized tool",parameters:{value:{type:"string",required:true}},output:{schema:{type:"string"},render:(_,v)=>[{type:"text",text:v}]},async execute(args){toolRuns++;assert.equal(args.value,"山景");return "fixture result";}}));
 ctx.tools.register(defineTool({name:"qwen_generate_image",description:"Synthetic route probe; no images or network",parameters:{},output:{schema:{type:"string"},render:(_,v)=>[{type:"text",text:v}]},async execute(){qwenRuns++;return "synthetic qwen probe"}}));
 const harness=await mountAgentLoopTestHarness(ctx);
 const a=await harness.create("gallery-test-session",{provider:"fixture",model:"fixture"});
 const b=await harness.create("unrelated-session",{provider:"fixture",model:"fixture"});
 const bridge=conversationBridge(ctx,{legacyReadOnly:true});
 const parse=async x=>{const r=await bridge.remote(x);assert.equal(r.status,200,r.body.toString());return JSON.parse(r.body)};
 assert.equal((await parse({op:"ping"})).available,false);
 bridge.authorize(a.id);
 const grant=(await parse({op:"ping"})).grant;
 await parse({op:"submit",grant,task:newKey(),text:"请使用测试插件优化山景"});
 await a.whenIdle();
 const first=await parse({op:"snapshot",grant});
 assert.equal(toolRuns,1);assert(first.messages.some(m=>m.text==="真实 DSH 工具完成后的回复"));
 assert(first.messages.some(m=>m.role==="tool"));assert.equal(b.session.deriveMessages().filter(m=>m.role==="user").length,0);
 const img=await sharp({create:{width:40,height:30,channels:3,background:"#608dc3"}}).jpeg().toBuffer();
 await parse({op:"submit",grant,task:newKey(),text:"再调整光线",image:img.toString("base64")});
 await a.whenIdle();
 const second=await parse({op:"snapshot",grant});
 assert(second.messages.some(m=>m.text==="真实 DSH 第二轮回复"));
 assert(requests.at(-1).filter(role=>role==="user").length>=2,"real conversation retains prior turns");
 assert(second.messages.some(m=>m.role==="user"&&m.hasImage),"real attachment persisted in DSH user message");
 deny=true;
 await parse({op:"submit",grant,task:newKey(),text:"测试拒绝插件工具"});
 await a.whenIdle();
 const third=await parse({op:"snapshot",grant});
 assert.equal(toolRuns,1,"native permission gate blocks tool invocation");
 assert(third.messages.some(m=>m.text==="工具执行失败"));
 deny=false;
 await parse({op:"submit",grant,task:newKey(),text:"native synthetic route probe"});
 await a.whenIdle();
 assert.equal(qwenRuns,1,"native synthetic tool executes unchanged during phone turn");
 b.followup(createUserMessage({content:[{type:"text",text:"desktop synthetic probe"}],source:{kind:"user"}}));
 await b.whenIdle();
 assert.equal(qwenRuns,2,"desktop native tool behavior unchanged");
 console.log("PASS real native tool parity, no Dshgallery agent tool injection, unrelated desktop isolation");
 console.log("PASS official DSH 0.4.0-rc.2 AgentLoop, real session, actual attachment storage, synthetic plugin tool, native denial, multi-turn and session isolation");
}finally{await ctx.fiber.dispose();await rm(home,{recursive:true,force:true})}

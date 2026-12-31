import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {drawing} from "../lib/comfy.js";
import {workflowReview} from "../lib/draw-review.js";
import {newKey} from "../lib/remote.js";

const n=(class_type,inputs)=>({class_type,inputs});
const graph={
  1:n("CheckpointLoaderSimple",{ckpt_name:"private/model.safetensors"}),
  2:n("LoraLoader",{model:["1",0],clip:["1",1],lora_name:"private/base.safetensors",strength_model:.7,strength_clip:.6}),
  3:n("VisualLoRALoader",{model:["2",0],clip:["2",1],lora_data:JSON.stringify([
    {name:"private/detail.safetensors",enabled:true,strength_model:.5,strength_clip:.3},
    {name:"private/disabled.safetensors",enabled:false,strength_model:1,strength_clip:1},
    {name:"private/zero.safetensors",enabled:true,strength_model:0,strength_clip:0}
  ])}),
  4:n("CLIPTextEncode",{clip:["3",1],text:"PRIVATE synthetic template"}),
  5:n("ConditioningKrea2Rebalance",{conditioning:["4",0],preset:"detail",multiplier:1,renormalize:true}),
  6:n("ConditioningZeroOut",{conditioning:["4",0]}),
  7:n("EmptyLatentImage",{width:864,height:1152,batch_size:1}),
  8:n("KSampler",{model:["3",0],positive:["5",0],negative:["6",0],latent_image:["7",0],seed:4,steps:8,cfg:1,sampler_name:"euler",scheduler:"simple",denoise:1}),
  9:n("KSampler",{model:["3",0],positive:["5",0],negative:["6",0],latent_image:["8",0],seed:5,steps:4,cfg:1,sampler_name:"euler",scheduler:"simple",denoise:.3}),
  10:n("VAEDecode",{samples:["9",0]}),
  11:n("SaveImage",{images:["10",0],filename_prefix:"private/name"}),
  12:n("LoraLoader",{model:["1",0],clip:["1",1],lora_name:"UNRELATED.safetensors",strength_model:1,strength_clip:1})
};
const r=workflowReview(graph,"11");
assert.deepEqual([r.width,r.height],[864,1152]);assert.deepEqual(r.unknown,[]);
for(const [i,s] of r.stages.entries()){
  assert.equal(s.model,"model.safetensors");
  assert.deepEqual(s.loras,[{name:"base.safetensors",model:.7,clip:.6},{name:"detail.safetensors",model:.5,clip:.3}]);
  assert.equal(s.steps,i===0?8:4);assert.equal(s.cfg,1);assert.equal(s.sampler_name,"euler");assert.equal(s.scheduler,"simple");
  assert.deepEqual(s.rebalance,[{branch:"positive",multiplier:1,renormalize:true,preset:"detail"}]);
  assert.deepEqual(s.unknown,[]);
}
for(const bad of ["PRIVATE","private/","UNRELATED","disabled","zero"])assert(!JSON.stringify(r).includes(bad));
const changed=structuredClone(graph);changed[3].inputs.lora_data="broken";
assert(workflowReview(changed,"11").stages.every(s=>s.unknown.includes("loras")));
const unique=structuredClone(graph);unique[13]=n("SaveImage",{images:["10",0]});
assert.deepEqual(workflowReview(unique,"11"),{stages:[],unknown:["output"]});

const dir=await mkdtemp(join(tmpdir(),"review-test-")),file=join(dir,"workflow.json"),config=join(dir,"config.json");
const original=globalThis.fetch;const posts=[];
try{
  await writeFile(file,JSON.stringify(graph));await writeFile(config,JSON.stringify({turbo:file}));
  globalThis.fetch=async(url,options)=>{
    if(url.endsWith("/system_stats")||url.endsWith("/object_info/KSampler"))return Response.json({});
    if(url.endsWith("/prompt")){posts.push(JSON.parse(options.body));return Response.json({prompt_id:"fixture"+posts.length})}
    throw Error("Unexpected endpoint");
  };
  const draw=drawing(config,{scope:"test",reviewWorkflows:true},null);
  async function req(input,status=200){
    const result=await draw(input);assert.equal(result.status,status,result.body.toString());return JSON.parse(result.body);
  }
  const first=(await req({op:"ping",catalog:true})).workflows[0];assert.deepEqual(first.review,r);
  await writeFile(file,JSON.stringify({...graph,9:n("KSampler",{...graph[9].inputs,steps:5})}));
  const submit={op:"submit",task:newKey(),workflow:first.id,prompt:"blue cube",seed:123};
  assert.equal((await req(submit,400)).code,"workflow_changed");assert.equal(posts.length,0);
  const second=(await req({op:"ping",catalog:true,workflow:"turbo"})).workflows[0];
  assert.notEqual(first.id,second.id);
  const accepted=await req({...submit,task:newKey(),workflow:second.id});
  assert.equal(accepted.state,"accepted");assert.equal(accepted.review.stages[1].steps,5);
  assert.equal(posts.length,1);assert.equal(posts[0].prompt[9].inputs.steps,5);
  assert(!JSON.stringify(accepted).includes("PRIVATE"));assert(!JSON.stringify(accepted).includes(dir));
  console.log("PASS reviewed model/LoRA weights, exact stages, unknown branches, sanitized review, template revision refusal, actual applied configuration");
}finally{globalThis.fetch=original;await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50})}

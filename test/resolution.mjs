import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {prepare,drawing} from "../lib/comfy.js";
import {newKey} from "../lib/remote.js";

const d=await mkdtemp(join(tmpdir(),"gallery-size-"));
const file=join(d,"allowed.json"),conf=join(d,"map.json");
const node=(class_type,inputs)=>({class_type,inputs});
const initial={1:node("CLIPTextEncode",{text:"original"}),2:node("EmptyLatentImage",{width:864,height:1152,batch_size:1}),
3:node("KSampler",{seed:42,latent_image:["2",0]}),4:node("KSampler",{seed:43,latent_image:["3",0]}),
5:node("SaveImage",{images:["4",0],filename_prefix:"fixture"})};
const initialText=JSON.stringify(initial);
const defaults={width:864,height:1152,min:64,max:4096,step:8,maxPixels:4194304};
await writeFile(file,initialText);
await writeFile(conf,JSON.stringify({turbo:file}));
try{
 const base=await prepare(file,"new",0);
 assert.deepEqual(base.resolution,defaults);
 assert.deepEqual(base.graph[2].inputs,initial[2].inputs);
 const custom=await prepare(file,"new",0,undefined,{width:720,height:1280});
 assert.deepEqual(custom.graph[2].inputs,{width:720,height:1280,batch_size:1});
 assert.deepEqual(custom.graph[3].inputs,{...initial[3].inputs,seed:0});
 assert.deepEqual(custom.graph[4].inputs,{...initial[4].inputs,seed:1});
 assert.equal(await readFile(file,"utf8"),initialText);
 for(const bad of [{width:720},{height:1280},{width:721,height:1280},{width:-8,height:1280},
   {width:"720",height:1280},{width:4096,height:4096},{width:64.5,height:64}])
   await assert.rejects(prepare(file,"new",0,undefined,bad),/分辨率/);

 // Two independent roots and dynamically linked dimensions are never guessed.
 const second=structuredClone(initial);second[6]=node("EmptyLatentImage",{width:512,height:512,batch_size:1});
 second[4].inputs.latent_image=["6",0];
 await writeFile(file,JSON.stringify(second));
 assert.equal((await prepare(file,"new",0)).resolution,undefined);
 await assert.rejects(prepare(file,"new",0,undefined,{width:720,height:1280}),/唯一/);
 const linked=structuredClone(initial);linked[2].inputs.width=["7",0];
 await writeFile(file,JSON.stringify(linked));
 assert.equal((await prepare(file,"new",0)).resolution,undefined);
 const cycle=structuredClone(initial);cycle[3].inputs.latent_image=["4",0];
 await writeFile(file,JSON.stringify(cycle));
 assert.equal((await prepare(file,"new",0)).resolution,undefined);
 // Actual local Krea2 templates also use canvas format. Preserve graph wires.
 const canvas={nodes:[
  {id:1,type:"CLIPTextEncode",mode:0,widgets_values:["orig"],inputs:[]},
  {id:2,type:"EmptyLatentImage",mode:0,widgets_values:[832,1472,1],inputs:[]},
  {id:3,type:"KSampler",mode:0,widgets_values:[12,"fixed",8,1,"euler","normal",1],inputs:[{name:"latent_image",link:11}]},
  {id:4,type:"SaveImage",mode:0,widgets_values:["test"],inputs:[]}
 ],links:[[11,2,0,3,0,"LATENT"]]};
 await writeFile(file,JSON.stringify(canvas));
 const can=await prepare(file,"new",0,undefined,{width:1280,height:720});
 assert.deepEqual(can.resolution,{...defaults,width:832,height:1472});
 assert.deepEqual(can.graph[2].inputs,{width:1280,height:720,batch_size:1});
 assert.deepEqual(can.graph[3].inputs.latent_image,["2",0]);
 console.log("PASS API/canvas resolution discovery, chained sampler, template immutability, invalid sizes, ambiguous/linked/cyclic roots");

 await writeFile(file,initialText);
 const fetched=[];const native=fetch;
 globalThis.fetch=async(url,options)=>{
  if(url.endsWith("/system_stats"))return Response.json({});
  if(url.endsWith("/prompt")){fetched.push(JSON.parse(options.body).prompt);return Response.json({prompt_id:"fixture-"+fetched.length});}
  throw Error("unexpected path");
 };
 try{
  const draw=drawing(conf,{},null);
  const request=async(input,status=200)=>{
   const r=await draw(input);assert.equal(r.status,status,r.body.toString());return JSON.parse(r.body);
  };
  const catalog=await request({op:"ping",catalog:true});
  assert.equal(catalog.resolutionControl,1);
  assert.deepEqual(catalog.workflows[0].resolution,defaults);
  assert(!JSON.stringify(catalog).includes(d));
  const input={op:"submit",task:newKey(),workflow:catalog.workflows[0].id,prompt:"山景",seed:0,width:1280,height:720};
  assert.equal((await request(input)).state,"accepted");
  assert.equal(fetched[0][2].inputs.width,1280);
  assert.equal(fetched[0][2].inputs.height,720);
  await request(input);
  assert.equal(fetched.length,1);
  await request({...input,width:640},400); // conflicting retry
  await request({...input,task:newKey(),width:719},400);
  await request({...input,task:newKey(),height:undefined},400);
  const fallback={...input,task:newKey()};delete fallback.width;delete fallback.height;
  await request(fallback);
  assert.equal(fetched[1][2].inputs.width,864);
  assert.equal(fetched[1][2].inputs.height,1152);
  await writeFile(file,JSON.stringify(second));
  assert.equal((await request({op:"ping",catalog:true})).workflows[0].resolution,undefined);
  await request({...input,task:newKey()},400);
  assert.equal(fetched.length,2);
  console.log("PASS discovery, per-job resolution, idempotent retry, default compatibility, and changed-template refusal");
 }finally{globalThis.fetch=native;}
}finally{await rm(d,{recursive:true,force:true})}

import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,rm,symlink,readdir,rename} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {setTimeout as wait} from "node:timers/promises";
import {drawing} from "../lib/comfy.js";
import {encryptedServer,newKey,phone} from "../lib/remote.js";
const dir=await mkdtemp(join(tmpdir(),"durable-")),file=join(dir,"graph.json"),config=join(dir,"map.json");
const node=(class_type,inputs)=>({class_type,inputs});
const base={latent_image:["3",0],positive:["6",0],negative:["2",0],seed:7,steps:8,cfg:1,sampler_name:"euler",scheduler:"normal"};
const graph={1:node("CLIPTextEncode",{text:"private"}),2:node("CLIPTextEncode",{text:"private"}),
  3:node("EmptyLatentImage",{width:864,height:1152,batch_size:1}),4:node("KSampler",base),
  5:node("KSampler",{...base,latent_image:["4",0],steps:4}),6:node("ConditioningKrea2Rebalance",{conditioning:["1",0],multiplier:1}),
  7:node("SaveImage",{filename_prefix:"nested/private"}),8:node("VisualLoRALoader",{lora_data:"private"})};
const edit=structuredClone(graph);
edit[3]=node("VAEEncode",{pixels:["9",0]});edit[9]=node("LoadImage",{image:"private"});
await writeFile(file,JSON.stringify(graph));
await writeFile(join(dir,"edit.json"),JSON.stringify(edit));
await writeFile(config,JSON.stringify({turbo:file,edit:join(dir,"edit.json")}));
const filename="example.png";
const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lJ0AAAAASUVORK5CYII=","base64");
await writeFile(join(dir,filename),bytes);
const key=newKey();
let socket;
class Events{
  constructor(){socket=this;this.readyState=1}
  close(){}
  progress(prompt_id){this.onmessage({data:JSON.stringify({type:"progress",data:{node:"4",value:6,max:8,prompt_id}})})}
}
const service=(scope=key,historicalOnly=false)=>drawing(config,{scope,historicalOnly,generatedDir:dir,pythonPath:process.env.GALLERY_PYTHON||"python3"},Events);
let draw=service(),resolve,mode="delayed",offline=false,cleared=false;
const server=encryptedServer(key,()=>assert.fail(),x=>draw(x));
await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
const send=phone(key,"http://127.0.0.1:"+server.address().port);
const req=async(input,status=200)=>{
  const r=await send("POST","/draw",undefined,undefined,false,input);
  assert.equal(r.status,status,r.body.toString());return JSON.parse(r.body);
};
const native=fetch,clock=Date.now,posts=[],cancelled=[],history={},running=[];
globalThis.fetch=async(url,opts)=>{
  if(!url.startsWith("http://127.0.0.1:8188/"))return native(url,opts);
  const path=new URL(url).pathname;
  if(offline)throw Error("private fetch failed");
  if(path==="/system_stats")return Response.json({});
  if(path==="/object_info/KSampler")return Response.json({KSampler:{input:{required:{
    sampler_name:[["euler","heun"]],scheduler:[["normal","simple"]],cfg:["FLOAT",{max:12}]}}}});
  if(path==="/prompt"){
    const data=JSON.parse(opts.body);
    posts.push(data);
    if(mode==="rejected")return Response.json({error:"private"},{status:400});
    const id=mode==="lost"?"older-server":data.prompt_id;
    running.push([1,id,{},data.extra_data]);
    if(mode==="delayed")await new Promise(ok=>resolve=ok);
    if(mode==="lost")throw new DOMException("private","TimeoutError");
    return Response.json({prompt_id:id});
  }
  if(path.startsWith("/history/")){
    const id=path.split("/").at(-1);
    return Response.json(!cleared&&history[id]?{[id]:history[id]}:{});
  }
  if(path==="/queue")return Response.json({queue_running:cleared?[]:running,queue_pending:[]});
  if(path.startsWith("/api/jobs/")&&path.endsWith("/cancel")){
    cancelled.push(path);return Response.json({cancelled:true});
  }
  assert.fail(path);
};
const finish=id=>{history[id]={status:{status_str:"success",completed:true},outputs:{7:{images:[{filename,subfolder:"",type:"output"}]}}}};
const task=newKey(),input={op:"submit",task,workflow:"turbo",prompt:"private drawing",negative_prompt:"private negative",seed:0,
  steps:10,cfg:2,sampler_name:"heun",scheduler:"simple",width:720,height:1280};
const claim=id=>req({op:"claim",task:id});
async function settled(id){
  for(let i=0;i<100;i++){
    const data=await claim(id);
    if(data.code!=="submitting")return data;
    await wait(10);
  }
  assert.fail("dispatch stuck");
}
try{
  const list=await req({op:"ping",catalog:true});
  assert.equal(list.jobs,2);
  const [turbo,ref]=list.workflows;
  assert.deepEqual(turbo.controls.stages,[8,4]);assert.equal(turbo.resolution.width,864);
  assert.equal(turbo.controls.negative_prompt,true);assert.equal(ref.controls.reference_task,true);
  assert(!JSON.stringify(list).includes("private"));
  for(const changes of [{steps:0},{cfg:13},{scheduler:"bad"},{sampler_name:"other"},{reference_task:"../bad"},{turbo:true},{seed:null}])
    await req({...input,task:newKey(),...changes},400);
  assert.equal(posts.length,0);
  const results=await Promise.all([req(input),req(input)]);
  assert.equal(results[0].task,task);assert.equal(posts.length,1);
  assert.equal((await claim(task)).code,"submitting");
  const {prompt, prompt_id:id}=posts[0];
  assert.equal(prompt[1].inputs.text,input.prompt);assert.equal(prompt[2].inputs.text,input.negative_prompt);
  assert.deepEqual(prompt[4].inputs,{...base,seed:0,steps:10,cfg:2,sampler_name:"heun",scheduler:"simple"});
  assert.deepEqual(prompt[5].inputs,{...graph[5].inputs,seed:1});
  assert.deepEqual(prompt[6],graph[6]);assert.deepEqual(prompt[8],graph[8]);
  assert.match(prompt[7].inputs.filename_prefix,/^nested\/private__dsh_[a-f0-9]{32}$/);
  assert.equal(JSON.parse(await readFile(file,"utf8"))[7].inputs.filename_prefix,"nested/private");
  resolve();assert.equal((await settled(task)).state,"running");
  socket.progress("unrelated");assert.equal((await claim(task)).node,undefined);
  socket.progress(id);assert.equal((await claim(task)).node,"4");
  const then=clock();
  for(const elapsed of [390000,809000,7200000]){
    Date.now=()=>then+elapsed;offline=true;
    assert.equal((await claim(task)).code,"offline");
    offline=false;cleared=true;
    assert.equal((await claim(task)).code,"history_missing");
    cleared=false;draw=service();await req(input);assert.equal(posts.length,1);
  }
  Date.now=clock;
  finish(id);
  assert.equal((await claim(task)).state,"done");
  draw=service();offline=true;assert.equal((await claim(task)).result.task,task);
  assert.deepEqual((await draw({op:"original",task})).body,bytes);
  offline=false;draw=service(newKey());await req({op:"claim",task},400);
  await req({op:"cancel",task},400);await req({op:"original",task},400);
  assert.equal(cancelled.length,0);draw=service();
  await req({...input,prompt:"changed"},400);
  const record=await readFile(join(dir,"lan-gallery-jobs",(await readdir(join(dir,"lan-gallery-jobs")))[0],task+".json"),"utf8");
  for(const x of ["private",key,dir])assert(!record.includes(x));
  console.log("PASS encrypted quick ACK, dedup, typed controls, live node, simulated 390/809/7200s, restart, cleared history, private ledger and re-pair isolation");
  mode="lost";
  const late={...input,task:newKey()};
  await req(late);
  assert.equal((await settled(late.task)).state,"running");
  draw=service();await req(late);assert.equal(posts.length,2);
  assert.match(posts[1].prompt[7].inputs.filename_prefix,/^nested\/private__dsh_[a-f0-9]{32}$/);
  assert.notEqual(posts[1].prompt[7].inputs.filename_prefix,prompt[7].inputs.filename_prefix);
  finish("older-server");assert.equal((await claim(late.task)).state,"done");
  mode="rejected";const bad=newKey();
  await req({...input,task:bad});assert.equal((await settled(bad)).code,"rejected");
  mode="normal";const other=newKey();
  await req({...input,task:other,workflow:ref.id,width:undefined,height:undefined,reference_task:task});
  assert.equal(posts.at(-1).prompt[9].inputs.image,"example.png [output]");
  await settled(other);
  assert.equal((await req({op:"cancel",task:other})).state,"cancelled");
  draw=service();assert.equal((await claim(other)).state,"cancelled");
  assert.deepEqual(cancelled,["/api/jobs/"+posts.at(-1).prompt_id+"/cancel"]);
  await rename(join(dir,filename),join(dir,"moved.png"));
  draw=service(key,true);
  const archived=await claim(task);
  assert.equal(archived.state,"failed");assert.equal(archived.code,"result_unavailable");assert.equal(archived.completed,true);
  draw=service();assert.equal((await claim(task)).state,"checking","live studio keeps existing recovery semantics");
  await writeFile(join(dir,filename),Buffer.concat([bytes,Buffer.from([0])]));
  draw=service(key,true);const replaced=await claim(task);assert.equal(replaced.state,"failed");assert.equal(replaced.completed,true);
  await rm(join(dir,filename));assert.equal(await readFile(join(dir,"lan-gallery-jobs",(await readdir(join(dir,"lan-gallery-jobs")))[0],task+".json"),"utf8"),record);
  assert.equal(posts.length,4);draw=service();
  console.log("PASS missing and replaced originals end historical wait, live studio unaffected, ledger retained, no resubmission");
  await symlink(join(dir,"moved.png"),join(dir,filename));
  await req({op:"original",task},400);
  await req({...input,task:newKey(),workflow:ref.id,width:undefined,height:undefined,reference_task:task},400);
  assert.equal(posts.length,4);
  console.log("PASS lost upstream ACK recovery via private queue ticket, terminal refusal, scoped reference, targeted cancel, path replacement refusal");
}finally{
  Date.now=clock;globalThis.fetch=native;server.close();await rm(dir,{recursive:true,force:true});
}

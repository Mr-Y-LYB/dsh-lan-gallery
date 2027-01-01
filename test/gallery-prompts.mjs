import assert from "node:assert/strict";
import {register} from "node:module";
import {createServer} from "node:http";
import {once} from "node:events";
import {spawn,execFileSync} from "node:child_process";
import {createCipheriv,createHmac,randomBytes} from "node:crypto";
import {mkdtemp,mkdir,writeFile,readFile,rm,utimes,unlink,symlink,readdir,chmod} from "node:fs/promises";
import {join,resolve,delimiter} from "node:path";
import {tmpdir} from "node:os";
import {encryptedServer,newKey,phone} from "../lib/remote.js";
import {generation} from "../lib/generation.js";
import {drawing} from "../lib/comfy.js";
import {setTimeout as wait} from "node:timers/promises";

register("./gallery-loopback.mjs",import.meta.url);
const {apply}=await import("../lib/index.js");
const home=await mkdtemp(join(tmpdir(),"gallery-prompt-"));
process.env.HOME=process.env.USERPROFILE=home;
const backendOnly=process.argv.includes("--backend-only");
const android=resolve(process.argv[2]&&!backendOnly?process.argv[2]:"android");
const output=join(home,"output"),db=join(home,"jobs"),state=join(home,".dsh");
const file=name=>join(output,name);
const positive="  synthetic-🌙\n两个阶段\t\"引号\" "+ "x".repeat(112)+"  ",negative="fixture-negative";
const long="合成測試🌙\n".repeat(64000)+"END";
const node=(class_type,inputs)=>({class_type,inputs});
const sampler={positive:["2",0],negative:["3",0],seed:12345,cfg:1,scheduler:"normal",steps:8};
const turbo={
  1:node("CLIPTextEncode",{text:positive}),
  2:node("ConditioningKrea2Rebalance",{conditioning:["1",0],preset:"UNRELATED"}),
  3:node("ConditioningZeroOut",{conditioning:["1",0]}),
  4:node("EmptyLatentImage",{width:864,height:1152}),
  5:node("KSampler",{...sampler,latent_image:["4",0]}),
  6:node("KSampler",{...sampler,steps:4,latent_image:["5",0]}),
  7:node("VAEDecode",{samples:["6",0]}),
  8:node("SaveImage",{images:["7",0]}),
  9:node("CLIPTextEncode",{text:"UNRELATED_PRIVATE_ENCODER"})
};
const pair={...turbo,3:node("CLIPTextEncode",{text:negative})};
const longGraph={...pair,1:node("CLIPTextEncode",{text:long})};
const multi={...turbo,
  8:node("SaveImage",{images:["7",0],filename_prefix:"final"}),
  10:node("VAEDecode",{samples:["5",0]}),
  11:node("SaveImage",{images:["10",0],filename_prefix:"base"})
};
const recoded={...multi,6:node("KSampler",{...multi[6].inputs,latent_image:["12",0]}),
  12:node("VAEEncode",{pixels:["10",0]})};
const detailer={...pair,8:node("SaveImage",{images:["10",0]}),
  10:node("FaceDetailer",{image:["7",0]})};
const scaled={...multi,8:node("SaveImage",{images:["12",0],filename_prefix:"scaled"}),
  12:node("ImageScaleBy",{image:["13",0]}),13:node("ImageUpscaleWithModel",{image:["7",0]})};
const nonfinite=JSON.stringify({...pair,1:node("CLIPTextEncode",{text:"NaN and Infinity are literal prompt words"}),5:node("KSampler",{...pair[5].inputs,unused:"REPLACE_TOKEN"})}).replace('"REPLACE_TOKEN"',"NaN");
const files={
  "turbo.png":turbo,"pair.png":pair,"long.png":longGraph,
  "pair.webp":pair,"legacy.png":null,"stale.png":null,
  "corrupt.png":"{bad","other.png":{...turbo,10:turbo[8]},
  "ambiguous.png":{...turbo,6:node("KSampler",{...turbo[6].inputs,positive:["9",0]})},
  "cycle.png":{...turbo,2:node("ConditioningKrea2Rebalance",{conditioning:["2",0]})},
  "mixed.png":{...turbo,2:node("ConditioningCombine",{conditioning_1:["1",0],conditioning_2:["9",0]})},
  "linked.png":{...turbo,1:node("CLIPTextEncode",{text:["9",0]})},
  "same.png":{...turbo,3:node("ConditioningKrea2Rebalance",{conditioning:["1",0]})},
  "new.png":pair,"wrong.png":null,"replace.png":pair,
  "base_00001_.png":multi,"final_00002_.png":multi,"recoded/final_00003_.png":recoded,
  "ambiguous_00001_.png":{...multi,8:node("SaveImage",{images:["7",0],filename_prefix:"ambiguous"}),11:node("SaveImage",{images:["10",0],filename_prefix:"ambiguous"})},
  "detail.png":detailer,"detail-wrong.png":detailer,
  "scaled_00001_.png":scaled,"nonfinite.png":nonfinite
};
let server,proxy,handler,pairedReader,ready;
const native=fetch,logs=[];
async function local(path,method="GET"){
  let body;
  await handler({method,socket:{remoteAddress:"127.0.0.1"},url:"/api/lan-gallery"+path,headers:{"x-gallery-action":"pair"}},{
    writeHead(status){assert.equal(status,200)},end(bytes){body=bytes}
  });
  return JSON.parse(body);
}
async function java(args){
  const child=spawn("java",args,{stdio:"inherit"});
  const [code]=await once(child,"exit");
  assert.equal(code,0);
}
try{
  await Promise.all([mkdir(output),mkdir(db),mkdir(state)]);
  execFileSync("python3",["-c",String.raw`
import json,sys,os
from PIL import Image,PngImagePlugin
os.chdir(sys.argv[1])
for name,g in json.load(sys.stdin).items():
    os.makedirs(os.path.dirname(name) or ".",exist_ok=True)
    im=Image.new("RGB",(8,8),"green")
    text=g if isinstance(g,str) else json.dumps(g,ensure_ascii=name!="long.png")
    if name.endswith("webp"):
        exif=Image.Exif()
        exif[0x110]="prompt:"+text
        im.save(name,exif=exif)
    else:
        png=PngImagePlugin.PngInfo()
        if g is not None: png.add_text("prompt",text)
        im.save(name,pnginfo=png)
`,output],{input:JSON.stringify(files)});
  const times={};
  for(const [i,name] of Object.keys(files).entries()){
    times[name]=12000+i;await utimes(file(name),times[name],times[name]);
  }
  for(const [i,name] of ["legacy.png","stale.png","wrong.png","turbo.png","ambiguous.png","corrupt.png","other.png"].entries()){
    const dir=join(db,i.toString().padStart(32,"0"));await mkdir(dir);
    const path=join(dir,"job.json");
    await writeFile(path,JSON.stringify({external_path:name==="wrong.png"?"/not/this/image":file(name),
      prompt:name==="legacy.png"?"legal legacy":"UNRELATED_OLD",negative_prompt:name==="legacy.png"?"old negative":"UNRELATED_NEG",
      seed:name==="legacy.png"?"UINT64":12345,cfg:1,lora_names:["fixture",{"path":"MUST_NOT_RENDER"}]})
      .replace('"UINT64"','18446744073709551614'));
    if(name==="stale.png")await utimes(path,10,10);
  }
  for(const [i,name] of ["detail.png","detail-wrong.png"].entries()){
    const dir=join(db,(50+i).toString().padStart(32,"0"));await mkdir(dir);
    await writeFile(join(dir,"job.json"),JSON.stringify({external_path:file(name),prompt:i===0?positive:"UNRELATED_WRONG",negative_prompt:negative,seed:12345,steps:8,cfg:1,scheduler:"normal"}));
    await wait(10);await chmod(file(name),0o600); // ctime changes without altering saved image bytes
  }
  globalThis.startGalleryFixture=(key,reader)=>{
    pairedReader=reader;
    server=encryptedServer(key,reader);
    ready=once(server,"listening");
    server.listen(0,"127.0.0.1");
    return ()=>server.close();
  };
  apply({effect(){},inject(deps,fn){
    if(deps.includes("webServer"))fn({effect:fn=>fn(),webServer:{register:route=>{handler=route.handler}}});
  },logger:{warn:s=>logs.push(s)}},{role:"source",generatedDir:output,galleryDir:db});
  await local("/pair","POST");await ready;
  const {code:key}=await local("/code","POST");
  const url="http://127.0.0.1:"+server.address().port;
  const send=phone(key,url);
  const read=async(path,status=200)=>{
    const r=await send("GET",path);
    assert.equal(r.status,status);
    assert(!r.body.includes("UNRELATED"));assert(!r.body.includes("CLIPTextEncode"));
    return JSON.parse(r.body);
  };
  const list=await read("/list");
  assert(!JSON.stringify(list).includes("synthetic"));
  const id=name=>list.items.find(x=>x.mtime===times[name]).id;
  const route=name=>"/j/"+id(name);
  const raw=route("turbo.png");
  assert.equal((await local(raw)).prompt,undefined);
  assert.equal((await read(raw+".jpg")).prompt,undefined);
  await assert.rejects(phone(newKey(),url)("GET",raw));
  const meta=await read(raw);
  assert.equal(meta.prompt,positive);assert(!("negative_prompt" in meta));
  assert.deepEqual(meta.stage_steps,[8,4]);assert.equal(meta.seed,12345);
  for(const name of ["pair.png","pair.webp"]){
    const d=await read(route(name));assert.equal(d.prompt,positive);assert.equal(d.negative_prompt,negative);
  }
  for(const name of ["corrupt.png","other.png","ambiguous.png","cycle.png","mixed.png","linked.png","stale.png","wrong.png"]){
    const d=await read(route(name));assert(!("prompt" in d||"negative_prompt" in d),name);
  }
  assert(!("negative_prompt" in await read(route("same.png"))));
  const base=await read(route("base_00001_.png")),final=await read(route("final_00002_.png")),recodedMeta=await read(route("recoded/final_00003_.png"));
  assert.deepEqual(base.stage_steps,[8]);assert.equal(base.prompt,positive);
  assert.deepEqual(final.stage_steps,[8,4]);assert.equal(final.prompt,positive);
  assert.deepEqual(recodedMeta.stage_steps,[8,4]);assert.equal(recodedMeta.prompt,positive);
  assert.deepEqual(await read(route("ambiguous_00001_.png")),{});
  const detail=await read(route("detail.png"));assert.equal(detail.prompt,positive);assert.equal(detail.negative_prompt,negative);assert.equal(detail.steps,8);
  assert.deepEqual(await read(route("detail-wrong.png")),{});
  const scale=await read(route("scaled_00001_.png"));assert.deepEqual(scale.stage_steps,[8,4]);assert.equal(scale.prompt,positive);
  const legacyNumber=await read(route("nonfinite.png"));assert.equal(legacyNumber.prompt,"NaN and Infinity are literal prompt words");assert.deepEqual(legacyNumber.stage_steps,[8,4]);
  console.log("PASS exact/moved output prefix, separate base/final samplers, re-encode chain, ambiguous save denial and graph-verified legacy recovery");
  const legacy=await read(route("legacy.png"));
  assert.equal(legacy.prompt,"legal legacy");assert.equal(legacy.negative_prompt,"old negative");
  assert.equal(legacy.seed,"18446744073709551614");
  assert.deepEqual(legacy.lora_names,["fixture"]);
  console.log("PASS legacy job preserves exact uint64 seed and excludes non-text LoRA entries");
  await unlink(file("replace.png"));await symlink(file("pair.png"),file("replace.png"));
  await read(route("replace.png"),404);
  console.log("PASS encrypted single-image details: Turbo 8+4, Rebalance/ZeroOut, PNG/WebP pair, legacy and stale associations, ambiguous nodes, corrupt file, symlink, wrong key");

  const template=join(home,"template.json"),conf=join(state,"comfy-go.json");
  await writeFile(template,JSON.stringify(pair));await writeFile(conf,JSON.stringify({turbo:template}));
  assert(!JSON.stringify(generation(pair,"8","turbo")).includes("synthetic"));
  globalThis.fetch=async(url,opts)=>{
    if(url==="http://127.0.0.1:8188/prompt")return Response.json({prompt_id:"id"});
    if(url==="http://127.0.0.1:8188/history/id")return Response.json({id:{status:{status_str:"success"},outputs:{8:{images:[{type:"output",filename:"new.png",subfolder:""}]}}}});
    return native(url,opts);
  };
  const draw=drawing(conf,{scope:key,generatedDir:output},null),task=newKey();
  const accepted=await draw({op:"submit",task,workflow:"turbo",prompt:positive,negative_prompt:negative,seed:12345});
  assert.equal(accepted.status,200);assert(!accepted.body.includes("synthetic"));
  for(let n=0;n<50;n++){
    const r=await draw({op:"claim",task,summary:true});
    assert(!r.body.includes("synthetic"));assert(!r.body.includes(negative));
    if(JSON.parse(r.body).state==="done")break;
    await wait(10);
  }
  const result=await read(route("new.png"));
  assert.equal(result.workflow,"turbo");assert.equal(result.prompt,positive);assert.equal(result.negative_prompt,negative);
  const ledger=join(state,"lan-gallery-jobs");
  for(const name of await readdir(ledger,{recursive:true})){
    if(name.endsWith(".json")){
      const data=await readFile(join(ledger,name),"utf8");
      assert(!data.includes("synthetic")&&!data.includes(negative)&&!data.includes("UNRELATED"));
    }
  }
  assert.deepEqual(logs,[]);
  console.log("PASS native job plus embedded text, facts, status, logs and persisted files remain prompt-free");

  const secret=createHmac("sha256",Buffer.from(key,"hex")).update("dsh-gallery/v1/address").digest();
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",secret,iv);
  const addr=Buffer.concat([cipher.update(JSON.stringify({url:"https://fixture.trycloudflare.com",time:Date.now()})),cipher.final()]);
  const message=Buffer.concat([iv,cipher.getAuthTag(),addr]).toString("base64url");
  let largest=0;
  proxy=createServer(async(req,res)=>{
    if(req.url==="/address")return res.end(JSON.stringify({message}));
    const pieces=[];for await(const b of req)pieces.push(b);
    const reply=await native(url+"/v1",{method:"POST",body:Buffer.concat(pieces)});
    const data=Buffer.from(await reply.arrayBuffer());
    assert(!data.includes("合成測試")&&!data.includes(negative));
    largest=Math.max(largest,data.length);res.end(data);
  });
  proxy.listen(0,"127.0.0.1");await once(proxy,"listening");
  if(!backendOnly){
    const jar=join(android,"build/android-json.jar");
    await java(["-m","jdk.compiler/com.sun.tools.javac.Main","-encoding","UTF-8","-cp",jar,"-d",home,
      join(android,"src/Wire.java"),join(android,"src/Gallery.java"),join(android,"../test/GalleryPromptClient.java")]);
    await java(["-ea","-cp",home+delimiter+jar,"cn.dsh.gallery.GalleryPromptClient",key,String(proxy.address().port),join(home,"cache"),id("long.png")]);
    assert(largest>1048576);
  }
  await local("/disconnect","POST");
  assert.equal((await pairedReader("GET",raw)).status,404);
  await assert.rejects(send("GET",raw));
  console.log(backendOnly?"PASS revoked pairing":"PASS encrypted response > 1 MiB and revoked pairing");
}finally{
  globalThis.fetch=native;delete globalThis.startGalleryFixture;
  server?.close();proxy?.close();await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}

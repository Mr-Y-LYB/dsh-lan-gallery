import {mkdir,mkdtemp,readFile,writeFile,symlink,unlink,rm,stat,utimes} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";
import {apply} from "../lib/index.js";
import {drawing} from "../lib/comfy.js";
import {newKey} from "../lib/remote.js";

const root=await mkdtemp(join(tmpdir(),"dsh-metadata-"));
process.env.HOME=process.env.USERPROFILE=root;
const flat=join(root,"output"),db=join(root,"db"),conf=join(root,".dsh","comfy-go.json");
const file=name=>join(flat,name);
const native=fetch;
try{
  await mkdir(flat);await mkdir(db);await mkdir(join(root,".dsh"));
  const graph=join(root,"graph.json");
  execFileSync("python3",["-c",String.raw`
from PIL import Image,PngImagePlugin
import json,sys,os
os.chdir(sys.argv[1])
def node(t,**kw):return dict(class_type=t,inputs=kw)
g={1:node("UNETLoader",unet_name="PRIVATE_MODEL_PATH/test.safetensors"),
  2:node("LoraLoader",model=["1",0],lora_name="PRIVATE_PATH/alpha.safetensors",strength_model=1),
  3:node("EmptyLatentImage",width=864,height=1152),
  4:node("KSampler",model=["2",0],seed=18446744073709551614,steps=8,cfg=1.5,scheduler="normal",sampler_name="euler",latent_image=["3",0]),
  5:node("KSampler",seed=42,steps=4,latent_image=["4",0]),
  6:node("VAEDecode",samples=["5",0]),
  7:node("SaveImage",images=["6",0],filename_prefix="PRIVATE"),
  8:node("CLIPTextEncode",text="PRIVATE_PROMPT"),
  9:node("UNETLoader",unet_name="UNRELATED.safetensors")}
im=Image.new("RGB",(8,8),"blue")
text=json.dumps(g)
open(sys.argv[2],"w").write(text)
def png(name,s,z=False):
 info=PngImagePlugin.PngInfo()
 info.add_text("prompt",s,zip=z)
 im.save(name,pnginfo=info)
png("only.png",text)
png("z.png",text,True)
exif=Image.Exif()
exif[0x110]="prompt:"+text
im.save("only.webp",exif=exif)
im.save("none.png")
im.save("native.png")
png("bad.png","not-json")
png("deep.png",json.dumps({**g,"other":[[[[0]]]]}).replace("[[[[0]]]]","["*50+"0"+"]"*50))
png("many.png",json.dumps({**g,**{k:{} for k in range(10,2110)}}))
png("big.png",text+" "*2100000)
`,flat,graph]);
  const corrupt=await readFile(file("only.png"));
  corrupt[corrupt.indexOf("private".toUpperCase())]=65;
  await writeFile(file("crc.png"),corrupt);
  await writeFile(conf,JSON.stringify({turbo:graph}));
  const stamps=new Map();
  for(const [i,name] of ["only.png","z.png","only.webp","bad.png","deep.png","crc.png","many.png","big.png","none.png","native.png"].entries()){
    await utimes(file(name),10000+i,10000+i);stamps.set(name,10000+i);
  }
  let handler;
  apply({effect(){},inject(deps,fn){
    if(deps.includes("webServer"))fn({effect:f=>f(),webServer:{register:r=>{handler=r.handler}}});
  }},{role:"source",token:"fixture",galleryDir:db,generatedDir:flat});
  async function get(path,status=200){
    let response;
    await handler({method:"GET",url:"/api/lan-gallery"+path,headers:{}},{
      writeHead(code){assert.equal(code,status)},end(body){response=body}});
    if(status===200){
      assert(!response.includes("PRIVATE")&&!response.includes("UNRELATED"));
      return JSON.parse(response);
    }
  }
  const {items}=await get("/list");
  const route=name=>"/j/"+items.find(x=>x.mtime===stamps.get(name)).id;
  for(const name of ["only.png","z.png","only.webp"]){
    assert.deepEqual(await get(route(name)),{model:"test.safetensors",seed:"18446744073709551614",steps:8,stage_steps:[8,4],
      cfg:1.5,sampler_name:"euler",scheduler:"normal",width:864,height:1152,lora_names:["alpha.safetensors"]});
  }
  for(const name of ["bad.png","deep.png","crc.png","many.png","big.png","none.png"])assert.deepEqual(await get(route(name)),{});
  await unlink(file("only.png"));await symlink(graph,file("only.png"));
  await get(route("only.png"),404);
  console.log("PASS real gallery /j/id, prompt-only tEXt PNG, zTXt, WebP EXIF, exact uint64 seed, LoRA, missing/corrupt/CRC/depth/size/node caps and symlink");
  globalThis.fetch=async url=>{
    if(url.endsWith("/prompt"))return Response.json({prompt_id:"fixture"});
    if(url.endsWith("/history/fixture"))return Response.json({fixture:{status:{status_str:"success"},outputs:{7:{images:[{type:"output",subfolder:"",filename:"native.png"}]}}}});
    throw Error("Not available");
  };
  const draw=drawing(conf,{scope:newKey(),generatedDir:flat},null),task=newKey();
  assert.equal((await draw({op:"submit",task,workflow:"turbo",prompt:"PRIVATE",seed:0,cfg:3,steps:12})).status,200);
  for(let i=0;i<50;i++){
    const status=JSON.parse((await draw({op:"claim",task,summary:true})).body);
    if(status.state==="done")break;
    await wait(10);
  }
  const facts=await get(route("native.png"));
  assert.equal(facts.workflow,"turbo");assert.equal(facts.cfg,3);assert.equal(facts.seed,0);
  assert.deepEqual(facts.stage_steps,[12,4]);assert.equal(facts.model,"test.safetensors");
  const before=await stat(file("native.png"));
  await writeFile(file("native.png"),Buffer.alloc(before.size));
  await utimes(file("native.png"),before.atime,before.mtime);
  await get(route("native.png"),404);
  console.log("PASS native task → confirmed output association, actual override facts, no embedded graph and same-name replacement");
}finally{globalThis.fetch=native;await rm(root,{recursive:true,force:true})}

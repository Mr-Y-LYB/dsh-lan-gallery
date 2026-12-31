import {open,mkdir,readFile,writeFile,rename,unlink} from "node:fs/promises";
import {join} from "node:path";
import * as zlib from "node:zlib";
import {randomUUID} from "node:crypto";
import {hash} from "./draw-store.js";

const limit=2*1024*1024;
const plain=x=>typeof x==="string"&&/^[\w .+-]{1,90}$/.test(x);
export function modelName(value){
  if(typeof value!=="string")return;
  const name=value.split(/[\\/]/).at(-1);
  if(/^[^\\/:*\x00-\x1f]{1,180}\.(safetensors|gguf|ckpt|pt|bin)$/i.test(name))return name;
}
function loras(node){
  const f=node.inputs;
  if(["LoraLoader","LoraLoaderModelOnly"].includes(node.class_type))
    return f.strength_model===0&&(!f.strength_clip||f.strength_clip===0)?[]:[modelName(f.lora_name)];
  if(node.class_type!=="VisualLoRALoader")return [];
  let data=f.lora_data;
  if(typeof data==="string")try{data=JSON.parse(data)}catch{return []}
  const list=Array.isArray(data)?data:data?.loras;
  if(!Array.isArray(list))return [];
  return list.slice(0,64).filter(x=>x&&x.enabled!==false&&x.active!==false&&x.on!==false&&x.strength!==0)
    .map(x=>modelName(x.lora_name??x.name??x.path??x.lora));
}

// Only follow the chain feeding the selected save. A template may contain
// unused encoders, previews, or unrelated branches with private text.
export function traceOutput(graph,output,strict=false){
  if(!graph||typeof graph!=="object"||Array.isArray(graph))return;
  const nodes=Object.values(graph);
  const saves=nodes.filter(n=>["SaveImage","SaveAnimatedWEBP","SaveWEBP"].includes(n?.class_type));
  const save=output?graph[output]:saves.length===1?saves[0]:null;
  if(!save||nodes.length>2048)return;
  function link(wire){
    if(!Array.isArray(wire)||wire.length!==2||wire[1]!==0)return;
    const id=wire[0];
    if((typeof id==="string"||Number.isSafeInteger(id))&&Object.hasOwn(graph,id))return graph[id];
  }
  const stages=[],seen=new Set();
  let n=link(save.inputs?.images);
  if(["VAEDecode","VAEDecodeTiled"].includes(n?.class_type))n=link(n.inputs.samples);
  if(!strict&&!n&&!save.inputs?.images&&output){
    const samplers=nodes.filter(x=>x.class_type==="KSampler");
    if(samplers.length===1)n=samplers[0];
  }
  while(n?.class_type==="KSampler"){
    if(seen.has(n)||stages.length>=16)return;
    seen.add(n);stages.unshift(n.inputs);
    n=link(n.inputs.latent_image);
  }
  if(!stages.length)return;
  return {stages,link,latent:n};
}

// The durable projection must never contain conditioning text.
export function generation(graph,output,workflow){
  return factsFor(traceOutput(graph,output),workflow);
}
function factsFor(chain,workflow){
  if(!chain)return {};
  const {stages,link}=chain,seen=new Set();
  let n=chain.latent;
  const base=stages[0],facts={};
  if(typeof workflow==="string"&&/^[^\\/:\x00-\x1f]{1,80}$/.test(workflow))facts.workflow=workflow;
  if(Number.isSafeInteger(base.seed)&&base.seed>=0||typeof base.seed==="string"&&/^\d{1,20}$/.test(base.seed))facts.seed=base.seed;
  if(stages.every(f=>Number.isSafeInteger(f.steps)&&f.steps>0)){
    facts.steps=base.steps;
    facts.stage_steps=stages.map(f=>f.steps);
  }
  if(Number.isFinite(base.cfg)&&base.cfg>=0)facts.cfg=base.cfg;
  for(const k of ["sampler_name","scheduler"])if(plain(base[k]))facts[k]=base[k];
  if(["EmptyLatentImage","EmptySD3LatentImage"].includes(n?.class_type)&&
      [n.inputs.width,n.inputs.height].every(x=>Number.isSafeInteger(x)&&x>0&&x<=65536)){
    facts.width=n.inputs.width;facts.height=n.inputs.height;
  }
  const names=new Set();
  n=link(base.model);
  while(n&&!seen.has(n)&&seen.size<64){
    seen.add(n);
    const name=n.class_type==="UNETLoader"?modelName(n.inputs.unet_name):
      n.class_type==="CheckpointLoaderSimple"?modelName(n.inputs.ckpt_name):null;
    if(name)facts.model=name;
    for(const item of loras(n))if(item)names.add(item);
    n=link(n.inputs.model);
  }
  if(names.size)facts.lora_names=[...names].slice(0,64);
  return facts;
}

// A conditioning branch must identify one and the same literal encoder for
// every sampling stage. Never walk through a ZeroOut, a mix or a custom node.
function galleryText(chain){
  if(!chain)return {};
  const {stages,link}=chain;
  function encoder(key){
    let target;
    for(const stage of stages){
      let node=link(stage[key]);
      for(let i=0;i<16&&node?.class_type==="ConditioningKrea2Rebalance";i++){
        const inputs=node.inputs;
        if(!inputs||Object.values(inputs).filter(x=>link(x)).length!==1)return;
        node=link(inputs.conditioning);
      }
      if(node?.class_type!=="CLIPTextEncode"||typeof node.inputs?.text!=="string"||
          (target&&target!==node))return;
      target=node;
    }
    return target;
  }
  const positive=encoder("positive"),negative=encoder("negative");
  const text={};
  if(positive)text.prompt=positive.inputs.text;
  if(negative&&negative!==positive)text.negative_prompt=negative.inputs.text;
  return text;
}

// Read only the selected image's bounded metadata blocks. Skip pixel data.
// EXIF IFD0 Model is ComfyUI's prompt tag (not the camera description).
function webpExif(data){
  if(data.subarray(0,6).equals(Buffer.from("Exif\0\0")))data=data.subarray(6);
  const order=data.toString("ascii",0,2);
  if(order!=="II"&&order!=="MM")return;
  const u16=i=>order==="II"?data.readUInt16LE(i):data.readUInt16BE(i);
  const u32=i=>order==="II"?data.readUInt32LE(i):data.readUInt32BE(i);
  if(u16(2)!==42)return;
  const at=u32(4),count=u16(at);
  for(let i=0;i<Math.min(256,count);i++){
    const offset=at+2+12*i;
    if(u16(offset)!==0x110||u16(offset+2)!==2)continue;
    const size=u32(offset+4),start=u32(offset+8);
    if(size<8||start+size>data.length)return;
    const value=data.toString("utf8",start,start+size).replace(/\0+$/,"");
    if(value.startsWith("prompt:"))return value.slice(7);
  }
}
async function metadata(file,stamp){
  const fh=await open(file,"r");
  try{
    const info=await fh.stat();
    if(!info.isFile()||stamp&&fileStamp(file,info)!==stamp)throw Error();
    const size=info.size;
    async function block(at,len){
      if(at+len>size||len>limit+4)throw Error();
      const buffer=Buffer.alloc(len);
      if((await fh.read(buffer,0,len,at)).bytesRead!==len)throw Error();
      return buffer;
    }
    const head=await block(0,12);
    const png=head.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"));
    if(!png&&(head.toString("ascii",0,4)!=="RIFF"||head.toString("ascii",8,12)!=="WEBP"))return;
    let at=png?8:12,budget=limit;
    for(let i=0;i<512&&at+8<=size;i++){
      const header=await block(at,8);
      const len=png?header.readUInt32BE():header.readUInt32LE(4);
      const type=png?header.toString("ascii",4,8):header.toString("ascii",0,4);
      if(png&&["IEND","IDAT"].includes(type))break;
      if(!png&&type==="EXIF"){
        if(len>limit)throw Error();
        return webpExif(await block(at+8,len));
      }
      if(png&&["tEXt","zTXt","iTXt"].includes(type)){
        if((budget-=len)<0)throw Error();
        const chunk=await block(at+8,len+4),data=chunk.subarray(0,len);
        if(data.toString("ascii",0,7)==="prompt\0"){
          if(!zlib.crc32||zlib.crc32(data,zlib.crc32(header.subarray(4)))!==chunk.readUInt32BE(len))throw Error();
          let start=7;
          const compressed=type==="zTXt"||type==="iTXt"&&data[start]===1;
          if(type==="zTXt")start++;
          if(type==="iTXt"){
            start+=2;
            for(let j=0;j<2;j++){start=data.indexOf(0,start)+1;if(!start)throw Error()}
          }
          const value=data.subarray(start);
          return new TextDecoder("utf-8",{fatal:true}).decode(compressed?zlib.inflateSync(value,{maxOutputLength:limit}):value);
        }
      }
      at+=8+len+(png?4:len%2);
    }
  }finally{await fh.close()}
}
function bounded(text){
  let depth=0,quoted=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted&&ch==="\\"){i++;continue}
    if(ch==='"')quoted=!quoted;
    if(quoted)continue;
    if((ch==="{"||ch==="[")&&++depth>32)return false;
    if(ch==="}"||ch==="]")depth--;
  }
  return depth===0&&!quoted;
}
// Details-only result. A missing graph permits legacy metadata lookup,
// whereas malformed or ambiguous conditioning cannot authorize old text.
export async function galleryMetadata(file,stamp,withText){
  try{
    const text=await metadata(file,stamp);
    if(text===undefined)return {absent:true};
    if(!bounded(text))return {};
    const graph=JSON.parse(text,(k,v,context)=>k==="seed"&&typeof v==="number"&&!Number.isSafeInteger(v)?context?.source:v);
    const chain=traceOutput(graph);
    return {facts:factsFor(chain),text:withText?galleryText(chain):undefined};
  }catch{return {}}
}

// No scan, no original image modification. Only a version-specific lookup
// from an already authorized gallery file or a confirmed output.
export function fileStamp(file,info){
  return hash(JSON.stringify([file,info.dev,info.ino,info.mtimeMs,info.ctimeMs,info.size]));
}
export async function recorded(root,stamp,facts){
  const dir=join(root,"lan-gallery-jobs","outputs"),path=join(dir,stamp+".json");
  if(!facts){
    try{return JSON.parse(await readFile(path,"utf8"))}catch{return {}}
  }
  if(!Object.keys(facts).length)return;
  const tmp=join(dir,randomUUID()+".tmp");
  await mkdir(dir,{recursive:true,mode:0o700});
  try{
    await writeFile(tmp,JSON.stringify(facts),{mode:0o600,flag:"wx"});
    await rename(tmp,path);
  }finally{await unlink(tmp).catch(()=>{})}
}

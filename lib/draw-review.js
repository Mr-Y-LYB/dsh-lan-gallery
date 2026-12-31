import {modelName,traceOutput} from "./generation.js";

// Read-only projection of the actual SaveImage branch. Never serialize a
// node, a path, arbitrary widget text, conditioning text, or a loader dump.
const loaders=new Set(["LoraLoader","LoraLoaderModelOnly","VisualLoRALoader"]);
const wrappers=new Set(["ModelSamplingFlux","ModelSamplingAuraFlow","ModelSamplingSD3",
  "ModelSamplingDiscrete","ModelSamplingContinuousEDM","ModelSamplingContinuousV"]);
const filename=value=>{
  const name=modelName(value);
  if(name&&!/[<>"?|\x7f\u202a-\u202e\u2066-\u2069]/u.test(name))return name;
};
const number=x=>Number.isFinite(x)?x:null;
const option=x=>typeof x==="string"&&/^[\w .+-]{1,80}$/.test(x)?x:null;

function visualRows(raw){
  if(typeof raw==="string"){
    if(raw.length>65536)return;
    try{raw=JSON.parse(raw)}catch{return}
  }
  const rows=Array.isArray(raw)?raw:raw?.loras;
  if(Array.isArray(rows)&&rows.length<=64)return rows;
}
function weight(row,side,visual){
  const keys=visual?[side+"_strength","strength_"+side,side+"_weight","weight_"+side]:["strength_"+side];
  if(visual&&side==="model"&&!keys.some(k=>Object.hasOwn(row,k)))keys.push("strength","weight");
  const values=keys.filter(k=>Object.hasOwn(row,k)).map(k=>row[k]);
  return values.length&&values.every(v=>v===values[0])?number(values[0]):null;
}
function collect(node,side,table,missing){
  const visual=node.class_type==="VisualLoRALoader";
  const rows=visual?visualRows(node.inputs.lora_data):[node.inputs];
  if(!rows){missing.add("loras");return}
  for(const [i,row] of rows.entries()){
    if(!row||typeof row!=="object"||Array.isArray(row)){missing.add("loras");continue}
    if(visual){
      const flags=["enabled","active","on","is_enabled"].filter(k=>Object.hasOwn(row,k));
      if(flags.some(k=>row[k]===false||row[k]===0)||row.disabled===true||row.bypass===true)continue;
      if(flags.some(k=>row[k]!==true&&row[k]!==1)||
         ["disabled","bypass"].some(k=>Object.hasOwn(row,k)&&row[k]!==false)){
        missing.add("loras");continue;
      }
    }
    const value=weight(row,side,visual);
    if(value===0)continue;
    if(value===null){missing.add("lora_"+side);continue}
    const name=filename(visual?row.lora_name??row.path??row.lora??row.name:row.lora_name);
    if(!name){missing.add("loras");continue}
    if(!table.has(node))table.set(node,new Map());
    const records=table.get(node);
    if(!records.has(i))records.set(i,{name});
    records.get(i)[side]=value;
  }
}

function reviewStage(graph,chain,inputs){
  const missing=new Set(),table=new Map();
  function loaderChain(wire,side){
    const nodes=[],seen=new Set();
    while(Array.isArray(wire)&&wire.length===2&&seen.size<64){
      const [id,slot]=wire;
      if(!(typeof id==="string"||Number.isSafeInteger(id))||!Object.hasOwn(graph,id))break;
      const n=graph[id],kind=n.class_type;
      if(seen.has(n))break;
      seen.add(n);
      const clip=side==="clip";
      if(slot!==(clip&&(loaders.has(kind)||kind==="CheckpointLoaderSimple")?1:0))break;
      if(loaders.has(kind)&&!(clip&&kind==="LoraLoaderModelOnly"))nodes.push(n);
      else if(clip&&["CLIPLoader","DualCLIPLoader","TripleCLIPLoader","CheckpointLoaderSimple"].includes(kind))return {nodes,root:n};
      else if(!clip&&["UNETLoader","CheckpointLoaderSimple","UnetLoaderGGUF"].includes(kind)){
        const name=filename(kind==="CheckpointLoaderSimple"?n.inputs.ckpt_name:n.inputs.unet_name);
        if(!name)missing.add("model");
        return {nodes,name};
      }else if(clip||!wrappers.has(kind))break;
      wire=n.inputs[side];
    }
    missing.add(side);
  }
  const rebalance=[];
  function clipWire(key){
    let n=chain.link(inputs[key]);
    for(let i=0;i<8&&n?.class_type==="ConditioningKrea2Rebalance";i++){
      const f=n.inputs;
      const row={branch:key,multiplier:number(f.multiplier),renormalize:typeof f.renormalize==="boolean"?f.renormalize:null};
      if(typeof f.preset==="string"&&/^(balanced|detail|default|custom|light|strong|none)$/i.test(f.preset))row.preset=f.preset;
      else if(f.preset!==undefined)missing.add("rebalance");
      if(f.per_layer_weights!==undefined){
        if(Array.isArray(f.per_layer_weights)&&f.per_layer_weights.length<=64&&f.per_layer_weights.every(Number.isFinite))
          row.weights=f.per_layer_weights;
        else missing.add("rebalance");
      }
      rebalance.push(row);
      n=chain.link(f.conditioning);
    }
    if(key==="negative"&&n?.class_type==="ConditioningZeroOut")return null;
    if(n?.class_type==="CLIPTextEncode")return n.inputs.clip;
  }
  const model=loaderChain(inputs.model,"model");
  for(const node of model?.nodes.slice().reverse()||[])collect(node,"model",table,missing);
  const pos=clipWire("positive"),neg=clipWire("negative");
  if(neg!==null&&(!Array.isArray(pos)||!Array.isArray(neg)||pos[0]!==neg[0]||pos[1]!==neg[1]))missing.add("clip");
  else{
    const clip=loaderChain(pos,"clip");
    for(const node of clip?.nodes.slice().reverse()||[])collect(node,"clip",table,missing);
  }
  const loras=[...table.values()].flatMap(map=>[...map.values()]);
  if(loras.length>16)missing.add("loras");
  return {model:model?.name??null,loras:loras.slice(0,16),rebalance,
    steps:Number.isSafeInteger(inputs.steps)&&inputs.steps>0?inputs.steps:null,cfg:number(inputs.cfg),
    sampler_name:option(inputs.sampler_name),scheduler:option(inputs.scheduler),denoise:number(inputs.denoise),
    unknown:[...missing]};
}

export function workflowReview(graph,output){
  const unknown={stages:[],unknown:["output"]};
  if(Object.values(graph).filter(n=>n.class_type==="SaveImage").length!==1)return unknown;
  const chain=traceOutput(graph,output,true);
  if(!chain)return unknown;
  const stages=chain.stages.map(inputs=>reviewStage(graph,chain,inputs));
  const latent=chain.latent;
  const fixed=["EmptyLatentImage","EmptySD3LatentImage"].includes(latent?.class_type);
  const size=key=>fixed&&Number.isSafeInteger(latent.inputs[key])&&latent.inputs[key]>0?latent.inputs[key]:null;
  const review={width:size("width"),height:size("height"),stages,
    unknown:fixed||latent?.class_type==="VAEEncode"?[]:["latent"]};
  return Buffer.byteLength(JSON.stringify(review))<=16384?review:{stages:[],unknown:["size_limit"]};
}

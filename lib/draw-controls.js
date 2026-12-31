// Only follow known, unambiguous links. Never accept a node ID from the caller.
const fields=["steps","cfg","sampler_name","scheduler"];
const option=x=>typeof x==="string"&&/^[\w .+-]{1,80}$/.test(x);
const number={steps:{min:1,max:150},cfg:{min:0,max:50}};
const unsupported=key=>Object.assign(Error("此工作流不支持或未开放参数 "+key+"，请刷新工作流"),{kind:"unsupported"});
export const submitKeys=new Set(["op","task","workflow","prompt","seed","negative_prompt","width","height","reference_task",...fields]);

function linked(graph,wire){
  if(!Array.isArray(wire)||wire.length!==2||wire[1]!==0||!Object.hasOwn(graph,wire[0]))return;
  return graph[wire[0]];
}
function conditioning(graph,wire){
  let n=linked(graph,wire);
  const seen=new Set();
  while(n?.class_type==="ConditioningKrea2Rebalance"&&!seen.has(n)){
    seen.add(n);
    const links=Object.values(n.inputs).filter(Array.isArray);
    n=links.length===1?linked(graph,links[0]):undefined;
  }
  if(n?.class_type==="CLIPTextEncode"&&typeof n.inputs.text==="string")return n;
}
export function setConditioning(graph,samplers,prompt,negative){
  const encoders=Object.values(graph).filter(n=>n.class_type==="CLIPTextEncode");
  const targets=key=>new Set(samplers.map(n=>conditioning(graph,n.inputs[key])));
  const pos=targets("positive"),neg=targets("negative");
  const positive=encoders.length===1?encoders[0]:pos.size===1&&[...pos][0];
  if(!positive||typeof positive.inputs.text!=="string"||neg.has(positive))
    throw Error("请在电脑上指定明确的正向提示词节点");
  const target=neg.size===1&&[...neg][0];
  if(negative!==undefined){
    if(!target||typeof negative!=="string")throw unsupported("negative_prompt");
    target.inputs.text=negative;
  }
  positive.inputs.text=prompt;
  return !!target;
}

export function samplerControls(graph,samplers,negative,options={}){
  const {input={},required={},reference}=options;
  const roots=samplers.filter(n=>linked(graph,n.inputs.latent_image)?.class_type!=="KSampler");
  const base=roots.length===1?roots[0]:undefined;
  const source=base&&linked(graph,base.inputs.latent_image);
  const loader=source?.class_type==="VAEEncode"&&linked(graph,source.inputs.pixels);
  const editable=loader?.class_type==="LoadImage"&&typeof loader.inputs.image==="string"&&
    Object.values(graph).filter(n=>n.class_type==="LoadImage").length===1;
  const controls={negative_prompt:negative,seed:{min:0,max:2147483647},reference_task:editable,
    stages:[...(base?[base]:[]),...samplers.filter(n=>n!==base)].map(n=>Number.isSafeInteger(n.inputs.steps)?n.inputs.steps:null)};
  if(input.reference_task!==undefined){
    if(!editable||!reference)throw unsupported("reference_task");
    loader.inputs.image=reference+" [output]";
  }
  for(const key of fields){
    const value=base?.inputs[key];
    const spec=required[key];
    if(key in number&&Number.isFinite(value)){
      const min=Math.max(number[key].min,spec?.[1]?.min??-Infinity);
      const max=Math.min(number[key].max,spec?.[1]?.max??Infinity);
      if(min<=max)controls[key]={default:value,min,max};
    }else if(!(key in number)&&option(value)){
      const choices=Array.isArray(spec?.[0])?spec[0]:spec?.[1]?.options;
      const allowed=Array.isArray(choices)?choices.filter(option).slice(0,256):[];
      if(allowed.length)controls[key]={default:value,choices:allowed};
    }
    if(input[key]===undefined)continue;
    const rule=controls[key],v=input[key];
    if(!rule)throw unsupported(key);
    if(rule.choices?!rule.choices.includes(v):
       !Number.isFinite(v)||v<rule.min||v>rule.max||(key==="steps"&&!Number.isInteger(v)))
      throw Object.assign(Error("参数 "+key+" 超出允许范围或不在选项内"),{kind:"invalid_parameter"});
    base.inputs[key]=v;
  }
  return {controls,base};
}

export const workflows={
  turbo:"Turbo 写实", portrait:"Cc 人像 · 2×", a:"A 模板", b:"B 模板",
  detail:"细节控制", action:"动作控制"
};
const options=Object.entries(workflows).map(([value,label])=>({value,label}));
const muted=text=>({type:"text",tone:"muted",text});
const action=(label,icon,action)=>({label,icon,action});
const buttons=(...items)=>({type:"actions",items});
const status=muted({$:"data.status"});
const image=(src,aspect)=>({type:"image",src,aspect,alt:"生成结果预览"});

export function studioView(paired,state) {
  const children=[];
  if(!paired){
    children.push(muted("在电脑图库中启用跨网，复制配对码。已配对的手机可直接沿用图库连接。"),
      {type:"form",submit:"pair",submitLabel:"连接电脑",children:[
        {type:"textField",label:"图库配对码",bind:"data.code",required:true,maxLength:48,placeholder:"粘贴 32 位配对码"}
      ]},status);
  }else if(state.busy){
    children.push({type:"text",text:workflows[state.workflow],style:{size:"title",weight:"bold"}},
      status,muted("可以关闭面板，稍后回来查看。"));
  }else{
    if(state.result){
      const {width,height,seed}=state.result;
      children.push(image({$:"data.preview"},width/height),
        muted("原图 "+width+" × "+height+"  ·  种子 "+seed),
        buttons(action("打开图库","gallery","photos"),action("保存原图","download","save")),
        buttons(action("复制提示词","copy","copy")));
    }
    children.push(status,{type:"form",submit:"generate",submitLabel:state.result?"再生成一张":"生成图片",children:[
      {type:"select",label:"Krea 2 工作流",bind:"data.workflow",options,required:true},
      {type:"textField",label:"提示词",placeholder:"描述主体、环境和光线…",bind:"data.prompt",multiline:true,maxLines:5,required:true,maxLength:900},
      {type:"collapsible",label:"种子设置",children:[
        {type:"number",label:"种子（留空随机）",bind:"data.seed",min:0,max:2147483647}
      ]}
    ]},{type:"collapsible",label:"电脑连接",children:[
      muted("使用电脑图库的配对"),
      buttons(action("检查连接","refresh","ping"))
    ]});
  }
  return {v:2,type:"stack",style:{gap:"M"},children};
}

export function card(value){
  const {width,height,seed,tiny,workflow}=value;
  return {"dsh-go/view":{v:2,type:"stack",title:"已生成 · "+workflows[workflow],children:[
    image("data:image/jpeg;base64,"+tiny,width/height),
    muted(width+" × "+height+"  ·  种子 "+seed+"\n在「生图」中保存原图")
  ]}};
}

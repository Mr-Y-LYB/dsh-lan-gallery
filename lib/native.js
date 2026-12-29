import {writeFile} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {drawClient,newKey} from "./remote.js";
import {card,studioView,workflows} from "./native-view.js";

export function nativeGallery(ctx,{pairing,pair,fetchImage}){
  const sessions=new Map();
  const lifetime=new AbortController();
  ctx.on("dispose",()=>lifetime.abort());
  const bridge=ctx.dshGo;
  function stateOf(id){
    if(!sessions.has(id))sessions.set(id,{id,workflow:"turbo",prompt:"",status:pairing()?"原图将保存在电脑图库":"",listeners:new Set()});
    return sessions.get(id);
  }
  function push(state,status,refresh=false){
    state.status=status;
    const {prompt,workflow,seed,result}=state;
    for(const emit of state.listeners)emit({status,prompt,workflow,seed:seed??null,
      preview:result?"data:image/jpeg;base64,"+result.preview:null});
    if(refresh && state.listeners.size)bridge.refresh("studio",state.id?{sessionId:state.id}:{});
  }
  function generate(state,{workflow="turbo",prompt,seed},cancel){
    if(state.busy)throw Error("本会话已有任务在生成");
    const key=pairing();
    if(!key)throw Error("请先点「生图」配对电脑");
    if(!Object.hasOwn(workflows,workflow) || typeof prompt!=="string" || !prompt.trim() || [...prompt].length>900)
      throw Error("请选择工作流并填写 1 至 900 字提示词");
    if(seed!=null && (!Number.isInteger(seed)||seed<0||seed>2147483647))throw Error("种子须为 0 至 2147483647 的整数");
    const task=newKey(), send=drawClient(key);
    const signals=[lifetime.signal,AbortSignal.timeout(15*60*1000)];
    if(cancel)signals.push(cancel);
    const signal=AbortSignal.any(signals);
    Object.assign(state,{busy:true,task,workflow,prompt,seed,result:null});
    push(state,"正在连接电脑…",true);
    return track(state,send,signal,{op:"submit",task,workflow,prompt,seed},!!cancel);
  }
  async function track(state,send,signal,input,fromChat){
    const {task,workflow}=input;
    try{
      await send(input,signal);
      push(state,"已提交到 ComfyUI");
      for(;;){
        await wait(3500,undefined,{signal});
        const result=await send({op:"status",task},signal);
        if(result.state==="done"){
          const {width,height,seed,tiny}=result;
          state.result=result;
          state.status="已生成 · "+workflows[workflow];
          photos.invalidate();
          return {width,height,seed,tiny,workflow};
        }
        const text=result.state==="queued"?"排队中 · 第 "+result.position+" 位":
          result.state==="running"?"正在生成图片…":"正在确认结果…";
        if(text!==state.status)push(state,text);
      }
    }catch(e){
      state.status=signal.aborted?"已停止等待，已提交的任务可在电脑图库查看":e.message;
      if(fromChat)throw e;
    }finally{
      state.busy=false;
      push(state,state.status,true);
    }
  }

  ctx.tools.register({
    name:"comfy_generate",host:"independent",timeoutMs:930000,
    description:"当用户明确要求画图或生图时，用配对电脑的 ComfyUI 生成一张图片，等待完成并显示原生预览。中文提示词可直接使用。工作流 "+Object.entries(workflows).map(([k,v])=>k+"="+v).join("，")+"。默认 turbo。不要重复提交同一请求。",
    parameters:{type:"object",additionalProperties:false,required:["prompt"],properties:{
      prompt:{type:"string",description:"完整画面描述，最多 900 字"},
      workflow:{type:"string",enum:Object.keys(workflows)},
      seed:{type:"integer",minimum:0,maximum:2147483647,description:"留空随机"}
    }},
    output:{
      schema:{type:"object",additionalProperties:false,required:["workflow","width","height","seed","tiny"],properties:{
        workflow:{type:"string"},width:{type:"integer"},height:{type:"integer"},seed:{type:"integer"},tiny:{type:"string"}
      }},
      render:(_,v)=>[{type:"text",text:workflows[v.workflow]+" 已生成 "+v.width+" × "+v.height+"，种子 "+v.seed+"。原图已存入电脑图库，可在本会话「生图」中保存。"}],
      presentationMeta:(_,v)=>card(v)
    },
    isConcurrencySafe:()=>false,
    execute:async(args,exec)=>generate(stateOf(exec.agent?.session?.id),args,exec.signal)
  });

  const current=scope=>stateOf(scope.sessionId);
  bridge.panel("studio",{
    view:scope=>studioView(!!pairing(),current(scope)),
    data(scope,emit){
      const state=current(scope);
      state.listeners.add(emit);
      push(state,state.status);
      return ()=>state.listeners.delete(emit);
    },
    actions:{
      generate(scope,event){
        const state=current(scope);
        const fields=event.value.values;
        try{
          void generate(state,{workflow:fields["data.workflow"],prompt:fields["data.prompt"],seed:fields["data.seed"]});
        }catch(e){return {toast:e.message}}
        return {toast:"正在提交"};
      },
      copy:scope=>({copy:current(scope).prompt,toast:"提示词已复制"}),
      save(scope){
        const {task,result}=current(scope);
        if(!result)return {toast:"还没有生成图片"};
        return {pending:{label:"正在保存原图",timeoutMs:60000},result:async signal=>{
          try{
            const png=await drawClient(pairing())({op:"original",task},signal);
            await writeFile("/sdcard/Download/Comfy-"+task+".png",png,{flag:"wx"});
            return {toast:"原图已保存到 Download"};
          }catch(e){
            return {toast:e.code==="EEXIST"?"原图已保存":e.code?"请开启 DSH Go 的手机文件访问权限":e.message};
          }
        }};
      },
      pair(scope,event){
        const key=event.value.values["data.code"].replace(/[\s-]/g,"").toLowerCase();
        if(!/^[a-f0-9]{32}$/.test(key))return {toast:"请填写 32 位配对码"};
        return {pending:{label:"正在连接",timeoutMs:60000},result:async signal=>{
          try{
            await pair(key,signal);
            bridge.refresh("studio");
            bridge.refresh("photos");
            return {toast:"已连接电脑"};
          }catch(e){push(current(scope),e.message);return {toast:"连接失败"}}
        }};
      },
      photos:()=>({open:"panel:photos"}),
      ping(scope){
        return {pending:{label:"正在检查",timeoutMs:60000},result:async signal=>{
          try{await drawClient(pairing())({op:"ping"},signal);return {toast:"电脑和 ComfyUI 已连接"}}
          catch(e){push(current(scope),e.message);return {toast:"暂时无法连接电脑"}}
        }};
      }
    }
  });
  const photos=registerPhotos(bridge,pairing,fetchImage);
}

function registerPhotos(bridge,pairing,fetchImage){
  const sessions=new Map();
  function current(scope){
    if(!sessions.has(scope.sessionId))sessions.set(scope.sessionId,{items:[],index:0,listeners:new Set()});
    return sessions.get(scope.sessionId);
  }
  function publish(state){
    for(const emit of state.listeners)emit({caption:state.caption,photo:state.photo});
  }
  async function load(scope,move){
    const state=current(scope);
    if(!pairing() || state.loading)return;
    state.loading=true;
    state.caption=move?"正在读取图片…":"正在同步电脑图库…";
    publish(state);
    const signal=AbortSignal.timeout(30000);
    try{
      let offline=false;
      if(!move){
        let response;
        try{response=await fetchImage("/list",signal)}
        catch(e){
          response=await fetchImage("/recent",signal);
          if(!JSON.parse(response.body).items.length)throw e;
          offline=true;
        }
        state.items=JSON.parse(response.body).items;
        state.id=null;
        state.index=0;
      }
      if(!state.items.length){
        state.photo=null;
        state.caption="图库中还没有图片";
        return;
      }
      const index=move?(state.index+move+state.items.length)%state.items.length:0;
      const item=state.items[index];
      const thumb=await fetchImage("/t/"+item.id,signal);
      state.index=index;
      state.id=item.id;
      state.photo=thumb.status===200 && thumb.type==="image/jpeg" && thumb.body.length<23500
        ?"data:image/jpeg;base64,"+thumb.body.toString("base64"):null;
      state.caption=(offline?"离线 · ":"")+(index+1)+" / "+state.items.length+"  ·  "+
        (item.bytes/1048576).toFixed(2)+" MB"+(state.photo?"":"  ·  暂无预览");
    }catch(e){state.caption="读取失败 · "+e.message}
    finally{
      state.loading=false;
      publish(state);
      if(state.listeners.size && !!state.photo!==state.showing)bridge.refresh("photos",scope);
    }
  }
  bridge.panel("photos",{
    view(scope){
      const state=current(scope);
      state.showing=!!state.photo;
      const button=(label,action,icon)=>({label,action,icon});
      const actions=(...items)=>({type:"actions",items});
      const draw=button(pairing()?"生图":"配对电脑","studio","generate-image");
      const children=[];
      if(pairing()){
        if(state.showing)children.push({type:"image",src:{$:"data.photo"},alt:"电脑图库预览"});
        children.push({type:"text",text:{$:"data.caption"},tone:"muted"},
          actions(button("上一张","prev","gallery"),button("下一张","next","gallery")),
          actions(button("保存原图","save","download"),button("刷新","refresh","refresh")));
      }
      children.push(actions(draw));
      return {v:2,type:"stack",children};
    },
    data(scope,emit){
      const state=current(scope);
      state.listeners.add(emit);
      if(!state.items.length && !state.caption)void load(scope,0);
      else publish(state);
      return ()=>state.listeners.delete(emit);
    },
    actions:{
      studio:()=>({open:"panel:studio"}),
      refresh(scope){void load(scope,0)},
      prev(scope){void load(scope,-1)},
      next(scope){void load(scope,1)},
      save(scope){
        const {id,loading}=current(scope);
        if(!id || loading)return {toast:"请先加载图片"};
        return {pending:{label:"正在保存原图",timeoutMs:60000},result:async signal=>{
          try{
            const file=await fetchImage("/i/"+id,signal);
            if(file.status!==200)return {toast:"图片已移动，请刷新"};
            const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[file.type];
            await writeFile("/sdcard/Download/gallery-"+id+"."+ext,file.body,{flag:"wx"});
            return {toast:"原图已保存到 Download"};
          }catch(e){
            return {toast:e.code==="EEXIST"?"原图已保存":e.code?"请开启 DSH Go 的手机文件访问权限":e.message};
          }
        }};
      }
    }
  });
  return {
    invalidate(){
      for(const [sessionId,state] of sessions){
        if(state.listeners.size)void load({sessionId},0);
        else sessions.delete(sessionId);
      }
    }
  };
}

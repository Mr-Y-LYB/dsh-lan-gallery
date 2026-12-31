// Adapted from dsh-lan-gallery 0.5.1 lib/client.js (MIT).
"use strict";
const h = React.createElement;
const { useCallback, useEffect, useRef, useState } = React;
const API = "/api/lan-gallery",
  POLL_MS = 12000;
const jobs = new Map();
let serial = crypto.getRandomValues(new Uint32Array(1))[0] & 0x3fffffff;
window.reply = (id, error, value) => {
  const job = jobs.get(id);
  if (!job) return;
  jobs.delete(id);
  job.cleanup();
  error ? job.reject(Error(error)) : job.resolve(value);
};
window.progress = (id, value) => {
  const job = jobs.get(id);
  if (job && job.progress) job.progress(value);
};
window.chatDelta=(id,chunk)=>{const job=jobs.get(id);if(job?.delta&&typeof chunk==="string")job.delta(chunk)};
function request(path, { signal, data = {}, progress, headers, delta } = {}) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const cancel = () => {
      Phone.cancel(id);
      window.reply(id, "请求已停止");
    };
    if (signal && signal.aborted) return reject(Error("已停止"));
    signal && signal.addEventListener("abort", cancel, { once: true });
    const timer = progress || delta || path === "/storage/choose" || path.startsWith("/prompt/choose-") ? null : setTimeout(cancel, path === "/device" ? 30000 : 155000);
    const cleanup = () => {
      clearTimeout(timer);
      signal && signal.removeEventListener("abort", cancel);
    };
    jobs.set(id, { resolve, reject, progress, delta, cleanup });
    if (path === "/pair") data = { code: headers["x-gallery-code"] };
    try {
      Phone.send(id, path, JSON.stringify(data));
    } catch {
      window.reply(id, "本机连接失败，请重新打开应用");
    }
  });
}
// Transient, theme-aware feedback with a single replaceable card.
let toastSequence=0;
function showToast(text,kind="ok",id=""){
  window.dispatchEvent(new CustomEvent("gallery-toast",{detail:{text,kind,id:id||String(++toastSequence)}}));
}
function JellyToast(){
  const [item,set]=useState(null),timer=useRef();
  useEffect(()=>{
    function appear(event){
      clearTimeout(timer.current);
      const next=event.detail;
      set(next);
      if(next.kind!=="pending")timer.current=setTimeout(()=>set(null),3400);
    }
    window.addEventListener("gallery-toast",appear);
    return ()=>{clearTimeout(timer.current);window.removeEventListener("gallery-toast",appear)};
  },[]);
  return item&&h("div",{className:"jelly-toast",key:item.id,"aria-live":"off"},
    h("div",{className:"jelly-toast-card","data-kind":item.kind},
      h("span",{className:"jelly-icon","aria-hidden":true},symbol(item.kind==="pending"?glyphs.refresh:item.kind==="error"?"M12 7v6m0 4h.01":glyphs.check)),
      h("span",{className:"jelly-text"},item.text),
      item.kind!=="pending"&&h("i",{className:"jelly-progress","aria-hidden":true})));
}
const icons = {
  photos: "photos",
  draw: "draw",
  device: "device",
  prompt: "prompt",
  link: "M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  cloud: "M7 18a5 5 0 1 1 0-10 6 6 0 0 1 12 2 4 4 0 0 1 0 8M9 15l3 3 4-5",
};
function Navigation({ tab, go, busy }) {
  const tabs=[[0,"图库",icons.photos],[1,"生图",icons.draw],[3,"提示词",icons.prompt],[2,"设备",icons.device]];
  return h("nav",{"aria-label":"主导航"},
    ...tabs.map(([id,name,icon])=>h("button",{key:id,"aria-current":tab===id?"page":undefined,onClick:()=>go(id)},
      h("span",null,symbol(icon),id===1&&busy&&h("i")),name)));
}
function Welcome({ settings, warning }) {
  return h(
    "article",
    { className: "welcome" },
    h(
      "div",
      { className: "art", "aria-hidden": true },
      h("span"),
      h("em"),
      h("i"),
      h("b", null, symbol(icons.link)),
    ),
    h("h2", null, "把电脑图库带在身边"),
    h("p", null, warning || "浏览电脑上的作品，随时用 ComfyUI 生图。看过的原图，离线也能打开。"),
    button("配对电脑", [symbol(icons.link), "配对电脑"], settings, "filled"),
    h("p", { className: "help" }, "在电脑的「电脑图库」中点锁形按钮，启用跨网后获取配对码。"),
  );
}
const rootUI=document.documentElement;
rootUI.dataset.tone=/^[012]$/.test(localStorage.palette)?localStorage.palette:"0";
// Transient input feedback has one owner. Never let the next page inherit it.
let pressed=null;
function clearPress(){
  if (!pressed) return;
  const el=pressed;
  pressed=null;
  el.classList.remove("lg-push");
  for(const property of ["--x","--y","--wave"]) el.style.removeProperty(property);
}
window.releaseFeedback=clearPress;
document.addEventListener("pointerdown",e=>{
  rootUI.dataset.input=e.pointerType==="mouse"?"mouse":"touch";
  clearPress();
},true);
document.addEventListener("keydown",()=>{rootUI.dataset.input="keyboard";clearPress()},true);
for(const event of ["pointerup","pointercancel","lostpointercapture","touchend","touchcancel",
    "click","contextmenu","dragstart","scroll","pagehide","pageshow","foreground","visibilitychange"])
  window.addEventListener(event,clearPress,{capture:true,passive:true});
window.addEventListener("blur",clearPress);
window.addEventListener("focus",clearPress);
const themes = ["跟随系统", "浅色", "深色"];
const glyphs = {
  folder:"M2 8V6q0-2 2-2h5l2 3h9q2 0 2 2v9q0 2-2 2H4q-2 0-2-2ZM2 10h20",
  restore:"M3 4v6h6M3 10a9 9 0 1 1 1.8 8M12 8v5l3 2",
  repo:"M6 4h13v16H6q-3 0-3-3V7q0-3 3-3ZM3 17q0-3 3-3h13M8 8h6",
  external:"M13 4h7v7M20 4 10 14M9 5H6q-2 0-2 2v11q0 2 2 2h11q2 0 2-2v-3",
  save:"save", refresh:"refresh", trash:"trash",
  auto: "auto",
  sun: "sun",
  moon: "M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z",
  close: "M6 6l12 12M18 6 6 18",
  check: "M5 12l5 5 9-10",
  arrow: "M9 6l6 6-6 6",
  layers: "M2 8l10-5 10 5-10 5ZM3 12l9 5 9-5M3 16l9 5 9-5",
};
function themeIcon(name) {
  return symbol([glyphs.auto, glyphs.sun, glyphs.moon][themes.indexOf(name)]);
}
const palettes=["丁香紫","海湾蓝","松石绿"];
function Appearance({ theme, choose, close, closing }) {
  const [tone,setTone]=useState(document.documentElement.dataset.tone);
  function changeTone(id){
    localStorage.palette=id;
    document.documentElement.dataset.tone=id;
    setTone(id);
  }
  function move(e) {
    const step = {ArrowUp:-1, ArrowLeft:-1, ArrowDown:1, ArrowRight:1}[e.key];
    if (!step || closing) return;
    e.preventDefault();
    const index = (themes.indexOf(theme) + step + themes.length) % themes.length;
    choose(themes[index]);
    e.currentTarget.querySelectorAll("button")[index].focus();
  }
  return h("div", {
      className: "lg-scrim sheet-layer" + (closing ? " closing" : ""),
      onClick: e => { if (e.currentTarget === e.target) close(); }
    },
    h("section", {className:"lg-dialog appearance", role:"dialog", "aria-modal":true,
        "aria-labelledby":"themeTitle"},
      h("div", {className:"sheet-head"},
        h("h2", {id:"themeTitle"}, "外观"),
        button("关闭外观设置", symbol(glyphs.close), close, "close-sheet")),
      h("div", {role:"radiogroup", "aria-label":"外观模式", onKeyDown:move},
        ...themes.map((name,i) => h("button", {key:name, role:"radio",
            "aria-checked":theme===name, "aria-label":name, "aria-describedby":"modeHint"+i, tabIndex:theme===name?0:-1,
            onClick:()=>{if (!closing) { choose(name); close(); }}
          },
          h("span", {className:"mode-icon"}, themeIcon(name)),
          h("span", {className:"mode-text"}, name,
            h("small", {id:"modeHint"+i}, ["随手机设置自动切换","始终使用浅色背景","始终使用深色背景"][i])),
          h("span", {className:"selection", "aria-hidden":true}, theme===name && symbol(glyphs.check))
        ))
      ),
      h("h3",{className:"palette-title"},"主题色"),
      h("div",{className:"palette",role:"group","aria-label":"主题色"},
        ...palettes.map((name,i)=>h("button",{key:name,"aria-label":name,"aria-pressed":String(i)===tone,
          onClick:()=>changeTone(String(i))},h("span",{className:"tone tone"+i,"aria-hidden":true},
          tone===String(i) && symbol(glyphs.check)),name)))
    )
  );
}
// These native routes take no URL, folder path or pairing data from the page.
function updateItems(notes) {
  const lines=String(notes||"").split(/\r?\n/).map(x=>x.trim())
    .filter(x=>/^(?:[•*-]|\d+\.)\s*/.test(x))
    .map(x=>x.replace(/^(?:[•*-]|\d+\.)\s*/,"").replace(/\*\*/g,"").trim())
    .filter(x=>x && x.length<=96 && !/https?:|www\.|\.apk|github|sha-?256|[0-9a-f]{16}|[0-9]{5,}|校验文件|索引地址|下载地址|[\[\]<>#\u202a-\u202e]/i.test(x));
  return lines.length?lines.slice(0,4):["此版本未提供简短更新说明。"];
}
function InstallNow({offer,compact,close}) {
  const [stage,status]=useState("");
  const [transfer,showTransfer]=useState(null);
  const [error,warn]=useState("");
  const task=useRef(null);
  const last=useRef(0);
  const submitted=useRef(false);
  useEffect(()=>{
    let live=true;
    async function refresh(){
      const token=++last.current;
      try{
        const state=await request("/update/config");
        if(live && token===last.current && state.message){
          submitted.current=false;status("");showTransfer(null);warn(state.message);
        }
      }catch(_){}
    }
    const resume=()=>{if(submitted.current)refresh()};
    window.addEventListener("foreground",resume);
    const progress=e=>{
      const info=e.detail;
      if(live && task.current && Number(info?.code)===Number(offer.code))showTransfer(info);
    };
    window.addEventListener("updateprogress",progress);
    window.addEventListener("installstatus",refresh);
    if(offer.resumeGrant) {
      delete offer.resumeGrant;
      install();
    }
    return ()=>{
      live=false;
      if(task.current)task.current.abort();
      window.removeEventListener("foreground",resume);
      window.removeEventListener("installstatus",refresh);
      window.removeEventListener("updateprogress",progress);
    };
  },[]);
  async function install(){
    if(task.current)return;
    const attempt=new AbortController();
    const token=++last.current;
    task.current=attempt;
    submitted.current=false;
    warn("");
    showTransfer(null);
    try{
      status("正在确认安装权限…");
      const config=await request("/update/authorize",{signal:attempt.signal,data:{code:offer.code}});
      if(!config.allowed)throw Error("尚未允许安装，请授权后重试");
      status("正在下载并验证更新…");
      submitted.current=true;
      await request("/update/install",{signal:attempt.signal,data:{code:offer.code}});
      if(token===last.current){status("请在系统中确认安装");showTransfer(null);}
    }catch(e){submitted.current=false;showTransfer(null);if(!attempt.signal.aborted){status("");warn(e.message);}}
    finally{task.current=null;}
  }
  const busy=!!stage && stage!=="请在系统中确认安装";
  const bytes=n=>n>=1048576?(n/1048576).toFixed(1)+" MB":(Math.max(n,0)/1024).toFixed(1)+" KB";
  const percent=transfer?.total>0?Math.min(100,Math.floor(100*transfer.bytes/transfer.total)):null;
  const phase=transfer?.phase;
  const source=transfer?.source==="mirror"?"加速镜像":"GitHub 官方源";
  return h(React.Fragment,null,
    transfer ? h("div",{className:"update-transfer"},
      h("div",{className:"transfer-line"},h("span",{role:"status","aria-live":"polite"},
        phase==="verifying"?"正在校验安装包…":phase==="installing"?"准备安装…":phase==="connecting"?"正在连接"+source+"…":"正在下载 · "+source),
        percent!==null && h("strong",null,percent+"%")),
      h("progress",{className:"transfer-progress",max:100,value:percent===null?undefined:percent,"aria-label":"安装包下载进度"}),
      h("div",{className:"transfer-foot"},h("span",null,bytes(transfer.bytes)+(transfer.total>0?" / "+bytes(transfer.total):"")),
        transfer.speed>0 && phase==="downloading" && h("span",null,bytes(transfer.speed)+"/s")))
      :stage && h("p",{role:"status","aria-live":"polite"},stage),
    error && h("p",{role:"alert"},error),
    h("div",{className:"acts install-actions"},
      compact && h("button",{onClick:close},"稍后"),
      h("button",{className:"install-now",onClick:install,disabled:busy},error?"重试更新":"立即更新")));
}
function UpdateSheet({version, initial, close, closing, compact}) {
  const [result, setResult]=useState(initial);
  const [config, configure]=useState({});
  const [authorizing, setAuthorizing]=useState(false);
  const [scheduleBusy,setScheduleBusy]=useState(false);
  const [scheduleHint,setScheduleHint]=useState("");
  const scheduleLock=useRef(false);
  const serial=useRef(0);
  async function retrySchedule(){
    if(scheduleLock.current||authorizing)return;
    scheduleLock.current=true;
    setScheduleBusy(true);
    setScheduleHint("");
    showToast("正在重新安排后台检查…","pending","schedule-retry");
    const id=++serial.current;
    try{
      const data=await request("/update/schedule");
      if(id===serial.current)configure(data);
      const message=data.restricted?"系统限制后台运行，请打开应用设置":
        data.scheduled?"后台检查已安排":data.scheduleReason||"系统暂未接受后台检查，请稍后重试";
      if(id===serial.current)setScheduleHint(message);
      showToast(message,data.scheduled&&!data.restricted?"ok":"error","schedule-retry");
    }catch(e){
      setScheduleHint(e.message||"重新安排后台检查失败");
      showToast(e.message||"重新安排后台检查失败","error","schedule-retry");
    }finally{scheduleLock.current=false;setScheduleBusy(false);}
  }
  async function preferences(path="/update/config") {
    const id=++serial.current;
    setScheduleHint("");
    setAuthorizing(true);
    try {
      const info=await request(path);
      if(id===serial.current) configure(info);
    } catch(e) {if(id===serial.current) setFailure(e.message);}
    finally {if(id===serial.current) setAuthorizing(false);}
  }
  useEffect(()=>{
    const sync=()=>preferences();
    sync();
    window.addEventListener("foreground",sync);
    return ()=>window.removeEventListener("foreground",sync);
  },[]);
  useEffect(()=>{if(initial && !controller.current) setResult(initial)},[initial]);
  const [failure, setFailure]=useState("");
  const controller=useRef(null);
  useEffect(()=>()=>{if(controller.current){controller.current.abort();showToast("已停止检查","ok","update-check")}},[]);
  async function check() {
    if (controller.current || closing) return;
    controller.current=new AbortController();
    setResult({state:"busy"});
    setFailure("");
    showToast("正在检查更新…","pending","update-check");
    try {
      const data=await request("/updates",{signal:controller.current.signal});
      setResult(data);
      showToast(data.state==="new"?"发现新版本 "+data.version:data.state==="current"?(data.source==="mirror"?"备用源暂未发现新版本":"已是最新版本"):"暂无可用发布","ok","update-check");
    } catch(e) {
      setFailure(e.message);
      setResult(null);
      showToast(e.message,"error","update-check");
    } finally { controller.current=null; }
  }
  const checking=result && result.state==="busy";
  const newer=result && result.state==="new";
  const [expanded,expand]=useState("");
  const [showOptions,setShowOptions]=useState(false),[showHistory,setShowHistory]=useState(false);
  if(compact && newer)return h("div",{className:"lg-scrim"+(closing?" closing":""),
    onClick:e=>{if(e.target===e.currentTarget)close()}},
    h("section",{className:"lg-dialog update-offer",role:"dialog","aria-modal":true,
        "aria-labelledby":"offerTitle","aria-describedby":"offerVersion offerNotes"},
      h("h2",{id:"offerTitle",tabIndex:-1},"发现新版本"),
      h("strong",{id:"offerVersion"},result.version),
      h("ul",{id:"offerNotes"},...updateItems(result.notes).map((x,i)=>h("li",{key:i},x))),
      h(InstallNow,{key:result.code,offer:result,compact:true,close})));
  const logs=[
    ["v0.6.0","双引擎对话工作台","API 直连多轮对话、加密历史、流式输出、图文参考；电脑 DSH 明确授权会话联动，复制、编辑和用于生图；改进 API 错误诊断。"],
    ["v0.5.5","尺寸控制与下载加速","支持基础宽高、常用画幅、一键清空和折叠负面提示词。下载进度与镜像回退，API 入口去重。"],
    ["v0.5.4","AI 提示词优化","支持自定义多模态 API、Markdown 总纲、三种输入方式与结果确认。"],
    ["v0.5.3.1","精简更新提醒","支持前台直接更新，授权与安装确认分开处理。"],
    ["v0.5.3","长提示词与分片续传","修复断网重启后部分已缓存原图白屏。电脑插件支持 1 MiB 任务、负面提示词和节点进度。修复生图原图保存，仅看图详情限制截屏和录屏。修复触控跳转残影。"],
    ["v0.5.2","新版图标、可拖动参数面板与工作流发现","改善主题与点击反馈。支持完整编辑和复制长提示词，自动读取电脑已授权的工作流。"],
    ["v0.5.1","独立图库与生图","支持加密配对、离线原图、预览与参数并行加载、导出目录和更新检测。"]
  ];
  const detail=(id,label,text,summary)=>h("div",{key:id,className:"disclosure"},
    h("button",{"aria-expanded":expanded===id,"aria-controls":"log"+id,onClick:()=>expand(expanded===id?"":id)},
      h("span",null,label,summary && h("small",null,summary)),symbol(glyphs.arrow)),
    h("p",{hidden:expanded!==id,id:"log"+id},text));
  const background=scheduleBusy?"正在重新安排…":config.restricted?"系统限制后台运行":config.scheduled===false?"后台任务未排入系统":config.scheduled?"已安排后台检查":"正在读取后台状态";
  return h("div",{className:"lg-scrim sheet-layer"+(closing?" closing":""),
        onClick:e=>{if(e.currentTarget===e.target)close()}},
    h("section",{className:"lg-dialog appearance updates",role:"dialog","aria-modal":true,"aria-labelledby":"updateTitle"},
      h("div",{className:"sheet-head"},
        h("h2",{id:"updateTitle"},"版本与更新"),
        button("关闭版本与更新",symbol(glyphs.close),close,"close-sheet")),
      h("div",{className:"version-overview"},
        h("div",{className:"build-line"},
          h("div",{className:"version-identity"},
            h("span",{className:"version-icon","aria-hidden":true},symbol(icons.photos)),
            h("div",null,h("strong",null,"Dshgallery"),h("small",null,version))),
          h("button",{className:"check-now","aria-label":"检查更新","aria-disabled":!!checking,onClick:check},
            symbol(glyphs.refresh),checking?"检查中":"检查更新")),
        h("div",{role:"status","aria-live":"polite",className:"update-status"},
          result && h("strong",null,checking?"正在检查…":newer?"发现新版本"+(result.version?" · "+result.version:""):
              result.state==="current"?(result.source==="mirror"?"备用源暂未发现新版本":"当前已是最新版本"):"暂无可用的 Android 发布"),
          !result && !failure && h("span",null,"随时检查 GitHub 最新版本"),
          config.message && h("p",null,config.message)),
        failure && h("p",{role:"alert"},failure),
        newer && h("div",{className:"available-notes"},
          h("ul",null,...updateItems(result.notes).map((item,i)=>h("li",{key:i},item))),
          h(InstallNow,{key:result.code,offer:result}),
          button("查看发布页",["查看发布页",symbol(glyphs.external)],
            ()=>request("/releases").catch(e=>setFailure(e.message)),"release-link"))),
      h("div",{className:"version-log"},
        h("div",{className:"version-log-head"},h("h3",null,"本次更新")),
        h("ul",null,
          h("li",null,"选择工作流后手动设置基础宽高与常用画幅。"),
          h("li",null,"正向提示词一键清空，负面提示词默认折叠。"),
          h("li",null,"更新显示下载进度、镜像回退，并修复后台检查注册。"),
          h("li",null,"合并重复 API 设置入口；旧插件仍按原工作流生成。"))),
      h("div",{className:"more-updates"},
        h("button",{className:"disclosure-row","aria-expanded":showOptions,"aria-controls":"updateOptions",onClick:()=>setShowOptions(!showOptions)},
          symbol("M4 7h16M4 17h16M8 3v8m8 2v8"),h("span",{className:"more-title"},"更新设置",h("small",null,(config.auto?"自动安装开启":"自动安装关闭")+" · "+(config.notify?"通知已允许":"通知未开启"))),symbol(glyphs.arrow)),
        h("div",{id:"updateOptions",hidden:!showOptions},
          h("div",{className:"update-controls"},
            h("button",{role:"switch",className:"auto-update","aria-label":"自动安装更新",
                "aria-describedby":"autoHint","aria-checked":!!config.auto,disabled:authorizing,
                onClick:()=>preferences(config.auto?"/update/disable":"/update/enable")},
              h("span",null,"自动安装更新",h("small",{id:"autoHint"},config.auto?(config.allowed?"已开启 · 系统可能要求确认":"等待安装授权"):"关闭 · 开启后可能使用移动数据")),
              h("span",{className:"track","aria-hidden":true},h("i",null,symbol(glyphs.check)))),
            config.auto && !config.allowed && button("允许安装此来源的应用","允许安装此来源的应用",()=>preferences("/update/enable"),"grant"),
            h("button",{className:"notify-row","aria-label":config.notify?"管理更新通知":"允许更新通知",
                disabled:authorizing,onClick:()=>preferences("/update/notify")},
              h("span",null,"更新通知"),h("span",{className:"notify-meta"},h("small",null,config.notify==null?"读取中…":config.notify?"已允许":"未开启"),symbol(glyphs.arrow)))),
          h("div",{className:"schedule-line","aria-live":"polite"},
            h("span",null,background),
            config.restricted ? button("查看后台限制","应用设置",()=>preferences("/update/background"),"fix")
              : config.scheduled===false && h("button",{"aria-label":"重试后台调度",className:"fix"+(scheduleBusy?" lg-working":""),"aria-disabled":scheduleBusy||authorizing,onClick:retrySchedule},symbol(glyphs.refresh),scheduleBusy?"安排中":"重试")),
          scheduleHint&&!scheduleBusy&&h("small",{className:"schedule-hint",role:"status"},scheduleHint),
          detail("help","检查与安装说明","打开或返回应用时检查 GitHub，无法连接时检查备用镜像。重试后台调度只会重新注册系统任务，不会重复下载。下载自动回退，校验原签名后才会安装。后台任务约每 6 小时一次，执行时间由系统和网络决定。通知需单独授权。自动安装仅接受同包名、同签名的更高版本，可能需要系统确认。手动安装时请核对来源并保留旧应用。")),
        h("button",{className:"disclosure-row","aria-expanded":showHistory,"aria-controls":"updateHistory",onClick:()=>setShowHistory(!showHistory)},
          symbol("M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2"),h("span",{className:"more-title"},"历史更新",h("small",null,"查看此前版本的更新内容")),symbol(glyphs.arrow)),
        h("div",{id:"updateHistory",hidden:!showHistory},
          ...logs.slice(1).map(([label,summary,text])=>detail(label.replace(/\./g,""),label,text,summary))))));
}
function ExportSettings({version,openUpdates}) {
  const [state, update] = useState(null);
  const [notice, say] = useState("");
  const [failed, warn] = useState("");
  const [browserError, browserWarn] = useState("");
  const [working, setWorking] = useState("");
  const pending=useRef(false);
  const sequence=useRef(0);
  const chooseButton=useRef(null);
  async function run(path) {
    if (pending.current) return;
    const refresh=path==="/storage";
    const id=++sequence.current;
    if (!refresh) {
      pending.current=true;
      setWorking(path);
      browserWarn("");
      say("");
      warn("");
    }
    try {
      const result=await request(path);
      if (id!==sequence.current) return;
      if (path!=="/project") {
        update(result);
        if (!refresh) say(result.message || "");
      }
      warn("");
    } catch (e) {
      if (id===sequence.current) (path==="/project" ? browserWarn : warn)(e.message);
    } finally {
      if (!refresh && id===sequence.current) {
        pending.current=false;
        setWorking("");
        if (path==="/storage/default" && chooseButton.current) chooseButton.current.focus({preventScroll:true});
      }
    }
  }
  useEffect(()=>{
    const check=()=>run("/storage");
    check();
    window.addEventListener("focus",check);
    return ()=>{ ++sequence.current; window.removeEventListener("focus",check); };
  },[]);
  return h(React.Fragment,null,
    h("h2",{className:"group-heading"},"图片导出"),
    h("article",{className:"preferences destinations","aria-busy":!!working},
      h("button",{ref:chooseButton,className:"row folder","aria-label":"选择文件夹",
          "aria-describedby":"folderValue folderHint","aria-disabled":!!working,
          onClick:()=>run("/storage/choose")},
        symbol(glyphs.folder),
        h("span",{className:"row-title"},"保存位置",
          h("small",{id:"folderValue"},state ? state.label : failed ? "暂时无法读取" : "正在读取…")),
        h("span",{className:"choose-text"},working==="/storage/choose"?"选择中…":"更改"),symbol(glyphs.arrow)),
      h("p",{id:"folderHint"},"图库和生图的原图都存到这里。更改位置只影响之后的保存，不移动旧文件和离线缓存。"),
      state && state.custom && h("button",{className:"reset-folder",disabled:!!working,
          onClick:()=>run("/storage/default")},symbol(glyphs.restore),"恢复默认位置"),
      !failed && !working && notice && h("p",{className:"feedback",role:"status"},notice),
      (failed || state && state.warning) && h("p",{className:"feedback danger",role:"alert"},failed || state.warning)
    ),
    h("h2",{className:"group-heading"},"关于"),
    h("article",{className:"preferences"},
      h("button",{className:"row updates-row","aria-label":"版本与更新","aria-haspopup":"dialog",
        "aria-describedby":"versionLabel",onClick:openUpdates},
        symbol(glyphs.restore),h("span",{className:"row-title"},"版本与更新",
          h("small",{id:"versionLabel"},"更新日志 · "+version)),symbol(glyphs.arrow)),
      h("button",{className:"row project","aria-label":"打开 GitHub 项目仓库","aria-describedby":"repoName",
          onClick:()=>run("/project"),"aria-disabled":!!working},
        symbol(glyphs.repo),
        h("span",{className:"row-title"},"GitHub 项目仓库",
          h("small",{id:"repoName"},"Mr-Y-LYB / dsh-lan-gallery")),
        symbol(glyphs.external)),
      browserError && h("p",{className:"feedback danger",role:"alert"},browserError)
    )
  );
}
function Devices({ device, settings, status, count, saved, prefetch, toggle, theme, openTheme, openUpdates, refresh }) {
  const paired = device && device.paired;
  return h("div", {className:"page devices"},
    h("h1", null, "设备"),
    h("article", {className:"connection"+(paired?"":" disconnected")},
      h("div", {className:"device-summary"},
        h("div", {className:"avatar"}, symbol(icons.device)),
        h("div", null, h("h2", null, paired ? "已配对电脑" : "尚未配对"),
          h("p", {role:"status"}, paired ? status : "请在「图库」完成首次配对。"))),
      paired && h("div", {className:"device-actions"},
        button("管理配对", "管理配对", settings, "filled"),
        paired && button("同步图库", "同步图库", refresh, "tonal"))
    ),
    h("h2", {className:"group-heading"}, "显示与浏览"),
    h("article", {className:"preferences"},
      h("button", {className:"row theme-row", "aria-label":"外观", "aria-describedby":"themeValue",
          "aria-haspopup":"dialog", onClick:openTheme},
        themeIcon(theme), h("span", {className:"row-title"}, "外观"),
        h("span", {id:"themeValue"}, theme), symbol(glyphs.arrow)),
      h("button", {className:"row", role:"switch", "aria-label":"相邻原图预取",
          "aria-describedby":"preloadHint", "aria-checked":prefetch, onClick:toggle},
        symbol(glyphs.layers),
        h("span", {className:"row-title"}, "相邻原图预取",
          h("small", {id:"preloadHint",key:String(prefetch),className:"prefetch-detail","aria-live":"polite"},
            prefetch ? "预取前后各两张，会使用移动数据。" : "只载入当前原图，节省流量。")),
        h("span", {className:"track","aria-hidden":true}, h("i",null,symbol(glyphs.check)))),
      h("div", {className:"row"},
        symbol(icons.cloud),
        h("div", {className:"row-title"}, "离线原图",
          h("small",null,"解除配对会清除缓存，已导出的图片会保留。")),
        h("strong",{className:"offline-total","aria-label":"已离线 "+saved+" 张，共 "+count+" 张"},saved+" / "+count))
    ),
    h(ExportSettings,{version:device && device.version ? "v"+device.version : "Android",openUpdates}),
    h("p", {className:"help"}, "Dshgallery", h("br"),
        "离线缓存已加密。导出的图片为普通文件。")
  );
}
const legacyWorkflows = {
  turbo: "Turbo 写实",
  portrait: "Cc 人像 · 2×",
  a: "A 模板",
  b: "B 模板",
  detail: "细节控制",
  action: "动作控制",
};
// Product-specific adaptation of the selection feedback in Lucian #015.
const workIcons = {
  turbo: "M14 2 4 14h7l-1 8L20 10h-7Z",
  portrait: "M8 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0ZM4 21a8 6 0 0 1 16 0",
  a: "M4 3h16v18H4ZM9 16l3-8 3 8m-5-2h4",
  b: "M4 3h16v18H4ZM10 8h2.5a2 2 0 0 1 0 4H10h3a2 2 0 0 1 0 4h-3Z",
  detail: "M3 7h5m4 0h9M3 17h9m4 0h5M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0Zm4 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0Z",
  action: "M14 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0ZM5 10l3-3 5 1 3 4h5M13 8l-3 6 5 3v5M10 14l-3 5H3"
};
function WorkflowCards({workflows, workflow, select, busy}) {
  const group=useRef(null);
  const last=useRef(null);
  React.useLayoutEffect(()=>{
    const node=group.current.querySelector('[aria-pressed=true]');
    const previous=last.current;
    last.current=node;
    if (!node || !previous || previous===node || !node.offsetWidth ||
        document.documentElement.dataset.motion==="reduce") return;
    const frame=node.querySelector(".choice-frame");
    if (!frame.animate) return;
    // Offset the outline alone. Text, checkmark, and the hit area stay put.
    const x=previous.offsetLeft-node.offsetLeft, y=previous.offsetTop-node.offsetTop;
    const animation=frame.animate([
      {transform:"translate("+x+"px,"+y+"px)",opacity:.3},
      {transform:"translate(0,0)",opacity:1}
    ],{duration:260,easing:"cubic-bezier(.2,0,0,1)"});
    return ()=>animation.cancel();
  },[workflow]);
  function move(e) {
    const keys=["ArrowRight","ArrowLeft","ArrowUp","ArrowDown","Home","End"];
    if (busy || !keys.includes(e.key)) return;
    const buttons=Array.from(group.current.querySelectorAll("button"));
    const at=buttons.indexOf(e.target);
    if (at<0) return;
    e.preventDefault();
    const cols=buttons.filter(b=>b.offsetTop===buttons[0].offsetTop).length;
    const delta=[1,-1,-cols,cols,-at,buttons.length-at-1][keys.indexOf(e.key)];
    const index=Math.min(buttons.length-1,Math.max(0,at+delta));
    buttons[index].focus();
    select(Object.keys(workflows)[index]);
  }
  return h("div",{className:"choices",ref:group,role:"group","aria-label":"工作流",onKeyDown:move},
    ...Object.entries(workflows).map(([key,label])=>
      h("button",{key,"aria-label":label,"aria-pressed":workflow===key,disabled:busy,onClick:()=>select(key)},
        symbol(workIcons[key]||glyphs.layers),h("span",null,label),
        workflow===key && h("span",{className:"choice-mark","aria-hidden":true},symbol(glyphs.check)),
        workflow===key && h("span",{className:"choice-frame","aria-hidden":true})
      ))
  );
}
// Match WorkflowCards: move only the selection outline; hit targets and titles do not move.
const promptModes=[["text","文字扩写"],["image","参考图"],["mixed","图文结合"]];
function PromptModeIcon({mode}){
  if(mode==="image")return symbol(icons.photos);
  const line=(d,part)=>h("path",{d,className:part});
  const layers=mode==="text"?[
    line("M6 3h9l4 4v14H6Z","prompt-doc"),line("M15 3v5h4","prompt-fold"),
    line("M9 11h7","prompt-line a"),line("M9 15h7","prompt-line b"),line("M9 18h4","prompt-line c")
  ]:[
    line("M3 5h14v11H3Z","prompt-photo"),
    line("M4 14l3-3 3 2 3-4 4 5","prompt-ridge"),
    h("circle",{cx:7,cy:8,r:1,fill:"currentColor",stroke:"none",className:"prompt-orb"}),
    line("M9 19h12M21 8v11","prompt-stack"),line("M12 21h6","prompt-line c")
  ];
  return h("svg",{className:"line-icon prompt-mode-icon",width:24,height:24,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:1.8,strokeLinecap:"round",strokeLinejoin:"round",focusable:"false","aria-hidden":true},...layers);
}
function PromptModes({mode,select,busy}){
  const group=useRef(null),last=useRef(null);
  React.useLayoutEffect(()=>{
    const node=group.current.querySelector('[aria-pressed=true]'),previous=last.current;
    last.current=node;
    if(!node||!previous||previous===node||!node.offsetWidth||document.documentElement.dataset.motion==="reduce")return;
    const frame=node.querySelector(".choice-frame");
    if(!frame?.animate)return;
    const x=previous.offsetLeft-node.offsetLeft,y=previous.offsetTop-node.offsetTop;
    const motion=frame.animate([{transform:"translate("+x+"px,"+y+"px)",opacity:.3},
      {transform:"translate(0,0)",opacity:1}],{duration:260,easing:"cubic-bezier(.2,0,0,1)"});
    return ()=>motion.cancel();
  },[mode]);
  function move(e){
    const keys=["ArrowRight","ArrowLeft","ArrowUp","ArrowDown","Home","End"];
    if(busy||!keys.includes(e.key))return;
    const buttons=Array.from(group.current.querySelectorAll("button")),at=buttons.indexOf(e.target);
    if(at<0)return;
    e.preventDefault();
    const delta=[1,-1,-1,1,-at,buttons.length-at-1][keys.indexOf(e.key)];
    const index=Math.max(0,Math.min(buttons.length-1,at+delta));
    buttons[index].focus();select(promptModes[index][0]);
  }
  return h("div",{className:"prompt-modes",ref:group,role:"group","aria-label":"优化方式",onKeyDown:move},
    ...promptModes.map(([id,label])=>h("button",{key:id,"aria-pressed":mode===id,disabled:busy,onClick:()=>select(id)},
      h(PromptModeIcon,{mode:id}),h("span",{className:"prompt-mode-label"},label),
      mode===id&&h("i",{className:"choice-mark","aria-hidden":true},symbol(glyphs.check)),
      mode===id&&h("span",{className:"choice-frame","aria-hidden":true}))));
}
const chatDrafts={api:"",dsh:""};
let apiChatSelection; // undefined: first visit; null: intentionally new conversation
// Lucian UX/UI Prompt #028 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#028
function sizeChatDraft(node){
  if(!node)return;
  const previous=node.offsetHeight;
  node.style.transition="none";node.style.height="auto";
  const natural=node.scrollHeight,need=Math.max(48,Math.min(144,natural));
  node.style.overflowY=natural>144?"auto":"hidden";
  if(Math.abs(need-previous)<2){node.style.height=need+"px";node.style.transition="";return}
  node.style.height=previous+"px";void node.offsetHeight;node.style.transition="";node.style.height=need+"px";
}
function ChatSheet({title,close,children}){
  const ref=useRef(null);
  useEffect(()=>{
    const el=ref.current,previous=document.activeElement;if(!el)return;
    clearPress();el.showModal();
    return()=>{if(el.open)el.close();if(previous?.isConnected)previous.focus({preventScroll:true})};
  },[]);
  return h("dialog",{ref,className:"chat-sheet","aria-label":title,onCancel:e=>{e.preventDefault();close()},onClick:e=>{if(e.target===e.currentTarget)close()}},
    h("div",{className:"chat-sheet-body"},h("span",{className:"chat-sheet-handle","aria-hidden":true}),
      h("header",{className:"chat-sheet-head"},h("h2",null,title),h("button",{className:"chat-round","aria-label":"关闭弹层",onClick:close},symbol(glyphs.close))),children));
}
function ChatBubble({text,hasImage}){
  return h("div",{className:"chat-bubble"},
    hasImage&&h("span",{className:"chat-attachment"},symbol(icons.photos),"参考图"),
    h("div",{className:"chat-message-text"},text));
}
const ChatMessageRow=React.memo(function ChatMessageRow({message:m,busy,apply,setEdit,setNote}){
  return h("article",{className:"chat-message "+m.role},
    m.role==="tool"?h("small",null,m.text):h(React.Fragment,null,
      m.role==="assistant"&&h("small",{className:"chat-role"},h("i",null,symbol(icons.draw)),"助手"),
      h(ChatBubble,{text:m.text,hasImage:m.hasImage}),
      m.role==="assistant"&&h("div",{className:"chat-reply-actions"},
        h("button",{className:"tonal",onClick:()=>navigator.clipboard.writeText(m.text).then(()=>showToast("已复制")).catch(()=>setNote("复制失败，请长按文字"))},symbol("M8 8h11v13H8zM5 16H3V3h12v2"),"复制"),
        h("button",{className:"tonal",onClick:()=>setEdit({text:m.text})},symbol("M4 20h4L20 8l-4-4L4 16v4m10-14 4 4"),"编辑"),
        h("button",{className:"tonal",disabled:busy,onClick:()=>{apply(m.text);showToast("已带入生图提示词")}},symbol(icons.draw),"用于生图"))));
});
// Independent API conversations and one desktop-authorized live DSH session.
function ChatWorkbench({engine,activeTab,cfg,busy,apply,openSettings,style,onBusy}){
  const [sessions,setSessions]=useState([]),[current,setCurrent]=useState(null),[history,setHistory]=useState(false),[historyReady,setHistoryReady]=useState(false);
  const [remote,setRemote]=useState(null),[note,setNote]=useState(""),[working,setWorking]=useState(false),[generating,setGenerating]=useState(false);
  const draftBuffer=useRef(chatDrafts[engine]||""),draftField=useRef(null),draftFlag=useRef(!!draftBuffer.current.trim());
  const [hasDraft,setHasDraft]=useState(draftFlag.current),[sendingDraft,setSendingDraft]=useState("");
  const [image,setImage]=useState(null),[live,setLive]=useState("");
  const attachDraft=useCallback(node=>{draftField.current=node;if(node){node.value=draftBuffer.current;requestAnimationFrame(()=>sizeChatDraft(node))}},[]);
  const [guide,setGuide]=useState(true),[edit,setEdit]=useState(null),[remove,setRemove]=useState(false);
  const [online,setOnline]=useState(false),pending=useRef(null),remoteRef=useRef(null),sendTask=useRef(null),liveRef=useRef(""),frame=useRef(0),endRef=useRef(null);
  const mounted=useRef(true),pollAbort=useRef(null),scrollNear=useRef(true),pane=useRef(null);
  const remoteMode=engine==="dsh";
  const inputDraft=value=>{
    chatDrafts[engine]=value;draftBuffer.current=value;
    const next=!!value.trim();if(next!==draftFlag.current){draftFlag.current=next;setHasDraft(next)}
  };
  const setDraft=value=>{inputDraft(value);if(draftField.current){draftField.current.value=value;sizeChatDraft(draftField.current)}};
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;pending.current?.abort();pollAbort.current?.abort();cancelAnimationFrame(frame.current)}},[]);
  function acceptRemote(r,full=false){
    const old=remoteRef.current;
    if(!r.available){remoteRef.current=null;setRemote(r);return;}
    const same=old?.grant===r.grant&&!full;
    const messages=same?[...(old.messages||[])]:[];
    const ids=new Set(messages.map(m=>m.id));
    for(const m of r.messages||[])if(!ids.has(m.id)){messages.push(m);ids.add(m.id)}
    const next={...r,messages:messages.slice(-80)};
    remoteRef.current=next;setRemote(next);
  }
  useEffect(()=>{
    if(!activeTab)return;
    if(!remoteMode){
      let alive=true;request("/prompt/chat-list").then(async r=>{
        if(!alive)return;setSessions(r.sessions||[]);
        const id=apiChatSelection===undefined?r.sessions?.[0]?.id:apiChatSelection;
        if(!current&&id&&r.sessions?.some(s=>s.id===id)){
          const selected=await request("/prompt/chat-open",{data:{session:id}});if(alive){apiChatSelection=id;setCurrent(selected)}
        }
      }).catch(e=>alive&&setNote(e.message)).finally(()=>alive&&setHistoryReady(true));
      return()=>{alive=false};
    }
    let alive=true,timer,controller;
    async function poll(){
      if(!alive)return;
      if(pending.current){timer=setTimeout(poll,800);return;}
      controller=new AbortController();pollAbort.current=controller;
      const old=remoteRef.current;
      try{
        const r=await request("/chat",{signal:controller.signal,data:old?{op:"snapshot",grant:old.grant,after:old.cursor}:{op:"ping"}});
        if(!alive||controller.signal.aborted)return;
        acceptRemote(r,!old);setOnline(true);setNote("");
      }catch(e){if(!alive||controller.signal.aborted)return;setOnline(false);remoteRef.current=null;setRemote(null);setNote(e.message);}
      if(alive)timer=setTimeout(poll,remoteRef.current?.status==="running"?1200:4000);
    }
    poll();
    return()=>{alive=false;clearTimeout(timer);controller?.abort();pollAbort.current=null};
  },[remoteMode,activeTab]);
  useEffect(()=>{if(scrollNear.current)endRef.current?.scrollIntoView({block:"end",behavior:"instant"})},[live,current,remote?.cursor,remote?.stream]);
  async function doAction(work){
    if(pending.current)return;
    const c=pending.current=new AbortController();setWorking(true);onBusy(true);setNote("");
    try{await work(c.signal)}catch(e){if(mounted.current)setNote(e.message)}
    finally{if(pending.current===c){pending.current=null;if(mounted.current){setWorking(false);onBusy(false)}}}
  }
  async function open(id){return doAction(async signal=>{
    const r=await request("/prompt/chat-open",{signal,data:{session:id}});apiChatSelection=r.id;setCurrent(r);setHistory(false);setRemove(false);setLive("");scrollNear.current=true;
  })}
  function newDraft(){apiChatSelection=null;setCurrent(null);setHistory(false);setRemove(false);setLive("");setNote("");scrollNear.current=true}
  async function deleteCurrent(){if(!current)return;return doAction(async signal=>{
    const r=await request("/prompt/chat-delete",{signal,data:{session:current.id}});setSessions(r.sessions||[]);newDraft();
  })}
  function send(){
    if(working||(!draftBuffer.current.trim()&&!image))return;
    const text=draftBuffer.current,token=image?.token||"";scrollNear.current=true;
    if(remoteMode){
      if(!remoteRef.current?.available||!online||remoteRef.current.status!=="idle")return;
      const grant=remoteRef.current.grant;
      if(!sendTask.current||sendTask.current.text!==text||sendTask.current.token!==token||sendTask.current.grant!==grant)
        sendTask.current={text,token,grant,task:Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("")};
      const task=sendTask.current;
      return doAction(async signal=>{
        const r=await request("/chat",{signal,data:{op:"submit",...task}});
        acceptRemote(r,true);setDraft("");setImage(null);sendTask.current=null;setOnline(true);
      });
    }
    if(!cfg?.configured)return openSettings();
    setSendingDraft(text);setGenerating(true);
    return doAction(async signal=>{
      let row=current;
      if(!row){row=await request("/prompt/chat-new",{signal,data:{guide,style}});apiChatSelection=row.id;setCurrent(row)}
      setLive("");liveRef.current="";
      const r=await request("/prompt/chat-send",{signal,data:{session:row.id,text,token},delta:chunk=>{
        liveRef.current+=chunk;
        if(!frame.current)frame.current=requestAnimationFrame(()=>{frame.current=0;if(mounted.current)setLive(liveRef.current)});
      }});
      cancelAnimationFrame(frame.current);frame.current=0;liveRef.current="";setLive("");setCurrent(r);setDraft("");setImage(null);
      const index=await request("/prompt/chat-list",{signal});setSessions(index.sessions||[]);
    }).finally(()=>{setGenerating(false);cancelAnimationFrame(frame.current);frame.current=0;setLive("");liveRef.current=""});
  }
  const sending=generating&&!remoteMode,rows=remoteMode?(remote?.messages||[]):(current?.messages||[]);
  const available=remoteMode?online&&remote?.available:cfg?.configured&&historyReady;
  const remoteRunning=remoteMode&&remote?.status==="running";
  const replyText=remoteMode?remote?.stream:live;
  return h("section",{className:"chat-workbench","data-engine":engine},
    h("div",{className:"chat-status-bar"},
      h("span",{className:"chat-status-dot","data-online":!!available}),
      h("div",{className:"chat-status-text"},h("strong",null,remoteMode?(online&&remote?.available?"电脑 DSH 已授权":"电脑 DSH 未连接"):cfg?.configured?cfg.model:"尚未配置模型"),
        h("small",null,remoteMode?(remote?.waiting?"DSH 等待电脑端确认或回答":remoteRunning?"会话正在执行":"保留电脑插件与原权限"):"API 直连 · 本机加密历史")),
      !remoteMode&&h("button",{className:"tonal chat-round","aria-label":"历史对话",disabled:working,onClick:()=>setHistory(!history)},symbol("M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2")),
      !remoteMode&&h("button",{className:"tonal chat-round","aria-label":"新建对话",disabled:working,onClick:newDraft},symbol("M12 5v14M5 12h14"))),
    history&&!remoteMode&&h(ChatSheet,{title:"本机对话",close:()=>{setHistory(false);setRemove(false)}},h("section",{className:"chat-history"},sessions.length===0?h("p",{className:"help"},"还没有历史对话。"):
      sessions.map(s=>h("button",{className:"chat-history-row",key:s.id,disabled:working,onClick:()=>open(s.id)},h("span",null,s.title),h("small",null,s.model),symbol(glyphs.arrow))),
      current&&h("button",{className:"tonal",disabled:working,onClick:()=>setRemove(!remove)},remove?"取消删除":"删除当前对话"),
      remove&&h("button",{className:"tonal",disabled:working,onClick:deleteCurrent},"确认删除该对话"))),
    !remoteMode&&!current&&h("button",{className:"chat-guide",role:"switch","aria-checked":guide,disabled:working,onClick:()=>setGuide(!guide)},symbol(icons.prompt),h("span",null,"使用生图总纲"),h("i",{className:guide?"on":""}),guide?"开启":"关闭"),
    h("div",{className:"chat-transcript",ref:pane,onScroll:e=>{const x=e.currentTarget;scrollNear.current=x.scrollHeight-x.scrollTop-x.clientHeight<160}},
      !rows.length&&!replyText&&h("div",{className:"chat-empty"},h("span",{className:"chat-empty-art"},symbol(remoteMode?icons.device:icons.prompt)),
        h("h2",null,remoteMode?"把电脑 DSH 带在身边":"从一句灵感开始"),h("p",null,remoteMode?"在电脑图库的配对面板选中并授权一个空闲 DSH 会话。连接后会显示真实对话和回复。":"发送文字或参考图，接着追问、调整构图、细节和风格。"),
        !remoteMode&&!cfg?.configured&&h("p",{className:"help"},"使用右上角 API 设置后即可开始。")),
      ...rows.map((m,i)=>h(ChatMessageRow,{key:m.id??i,message:m,busy,apply,setEdit,setNote})),
      sending&&(sendingDraft||image)&&h("article",{className:"chat-message user"},h(ChatBubble,{text:sendingDraft,hasImage:!!image})),
      replyText&&h("article",{className:"chat-message assistant live"},h("small",{className:"chat-role"},h("i",null,symbol(icons.draw)),"助手 · 回复中"),h(ChatBubble,{text:replyText})),
      (sending||remoteRunning)&&!replyText&&h("p",{className:"chat-wait",role:"status"},remote?.waiting?"等待电脑端确认或回答":"正在处理…"),
      h("div",{ref:endRef})),
    note&&h("p",{className:"prompt-note",role:"status"},note),
    edit&&h(ChatSheet,{title:"编辑提示词",close:()=>setEdit(null)},h("div",{className:"chat-edit"},h("textarea",{"aria-label":"编辑提示词",value:edit.text,rows:6,onChange:e=>setEdit({text:e.target.value})}),h("div",{className:"prompt-actions"},h("button",{className:"tonal",onClick:()=>setEdit(null)},"取消"),h("button",{className:"filled",disabled:busy||!edit.text.trim(),onClick:()=>{apply(edit.text);setEdit(null);showToast("已带入生图提示词")}},"用于生图")))),
    h("div",{className:"chat-composer"},
      image&&h("div",{className:"chat-image-preview"},image.preview&&h("img",{src:"data:image/jpeg;base64,"+image.preview,alt:"待发送参考图"}),h("span",null,"参考图已就绪"),h("button",{className:"tonal chat-round","aria-label":"移除参考图",disabled:working,onClick:()=>doAction(async signal=>{await request("/prompt/clear-image",{signal});setImage(null)})},symbol(glyphs.close))),
      h("textarea",{"aria-label":"对话消息",ref:attachDraft,rows:1,disabled:working||remoteRunning,placeholder:"输入消息，继续修改提示词…",onChange:e=>{inputDraft(e.target.value);sizeChatDraft(e.target)}}),
      h("div",{className:"chat-composer-actions"},
        h("button",{className:"tonal chat-round","aria-label":"添加参考图",disabled:working||remoteRunning||(remoteMode&&!remote?.image),onClick:()=>doAction(async signal=>{const r=await request("/prompt/choose-image",{signal});if(r.token)setImage(r)})},symbol(icons.photos)),
        h("small",null,remoteMode?"经加密连接发送到电脑":cfg?.configured?((current?.guide??guide)?"发送对话与所选总纲":"发送对话至已配置 API"):"配置 API 后可发送"),
        sending?h("button",{className:"tonal",onClick:()=>pending.current?.abort()},"停止"):
        remoteRunning&&remote?.task?h("button",{className:"tonal",disabled:working,onClick:()=>doAction(async signal=>{const r=await request("/chat",{signal,data:{op:"stop",grant:remote.grant,task:remote.task}});acceptRemote(r,true)})},"停止"):
        h("button",{className:"filled chat-send","aria-label":"发送",disabled:working||remoteRunning||!available||(!hasDraft&&!image),onClick:send},symbol("M12 19V5m-6 6 6-6 6 6")))));
}
// Opt-in assistant: original ComfyUI prompts are never automatically overwritten.
function PromptAssistant({ visible, activeTab, busy, apply }) {
  const [engine,setEngine]=useState("api"),[quick,setQuick]=useState(false),[chatWorking,setChatWorking]=useState(false);
  const [settings,setSettings]=useState(false);
  const [cfg,setCfg]=useState(null),[key,setKey]=useState("");
  const [mode,setMode]=useState("text"),[hasText,setHasText]=useState(false);
  // Native text editing stays in the existing textarea. Keep only tiny state flags
  // in React, so long prompt/guide edits never reconcile the whole workspace.
  const inputBuffer=useRef(""),resultBuffer=useRef(""),guideBuffer=useRef(""),guideField=useRef(null);
  const resultCount=useRef(null),resultSequence=useRef(0);
  const sourceField=useRef(null),resultField=useRef(null);
  const attachSource=useCallback(node=>{sourceField.current=node;if(node)node.value=inputBuffer.current;},[]);
  const attachResult=useCallback(node=>{resultField.current=node;if(node)node.value=resultBuffer.current;},[]);
  const attachGuide=useCallback(node=>{guideField.current=node;if(node)node.value=guideBuffer.current;},[]);
  const [hasResultText,setHasResultText]=useState(false);
  const [style,setStyle]=useState(()=>localStorage.promptStyle==="general"?"general":"krea");
  const [image,setImage]=useState(null),[result,setResult]=useState(0);
  const [note,setNote]=useState(""),[working,setWorking]=useState(false);
  const [confirmReset,setConfirmReset]=useState(false);
  const active=useRef(null),resultRef=useRef(null);
  useEffect(()=>()=>{active.current?.abort();request("/prompt/clear-image").catch(()=>{})},[]);
  useEffect(()=>{if(visible&&!cfg&&!active.current)action("/prompt/config",{},setConfig);},[visible]);
  useEffect(()=>{if(result&&resultRef.current?.offsetWidth)resultRef.current.scrollIntoView({block:"nearest"});},[result]);
  const setConfig=r=>{guideBuffer.current=r.guide||"";if(guideField.current)guideField.current.value=guideBuffer.current;setCfg(r);};
  function inputChanged(value){
    inputBuffer.current=value;
    const nonempty=!!value.trim();
    if(nonempty!==hasText)setHasText(nonempty);
  }
  function resultChanged(value){
    resultBuffer.current=value;
    const nonempty=!!value.trim();
    if(nonempty!==hasResultText)setHasResultText(nonempty);
    if(resultCount.current)resultCount.current.textContent=value.length+" 字符";
  }
  function acceptResult(value){
    resultBuffer.current=value;
    setHasResultText(!!value.trim());
    setResult(++resultSequence.current);
  }
  async function action(path,data={},done=()=>{}) {
    if(active.current)return;
    const c=active.current=new AbortController();
    setWorking(true);setNote("");
    const rewriting=path==="/prompt/rewrite";
    if(rewriting)showToast("正在优化提示词…","pending","prompt-api");
    try{const r=await request(path,{data,signal:c.signal});if(!c.signal.aborted){
      done(r);
      if(rewriting)showToast("提示词优化完成","ok","prompt-api");
      else if(path==="/prompt/save")showToast("API 配置已保存");
    }}
    catch(e){setNote(e.message);if(rewriting)showToast(e.message,c.signal.aborted?"ok":"error","prompt-api");}
    finally{if(active.current===c){active.current=null;setWorking(false);}}
  }
  function openSettings(){setKey("");action("/prompt/config",{},r=>{setConfig(r);setSettings(true)})}
  const edit=(name,value)=>setCfg(old=>({...old,[name]:value}));
  const needText=mode!=="image",needImage=mode!=="text";
  const canRun=cfg?.configured && (!needText||hasText) && (!needImage||image) && !working;
  const configuredHost=()=>{try{return new URL(cfg.url).host}catch{return "所配置的服务"}};
  const changeStyle=v=>{setStyle(v);localStorage.promptStyle=v};
  return h("div",{className:"page studio prompt-page"+(!settings&&!quick?" chat-page":"")},
    h("header",{className:"prompt-page-head"},
      h("div",null,h("h1",null,"提示词"),(settings||quick)&&h("p",null,"对话、修改灵感，直接用于生图")),
      !settings&&engine==="api"&&h("button",{className:"tonal prompt-settings-button","aria-label":"API 设置",disabled:working||chatWorking,onClick:openSettings},symbol("M4 7h16M4 17h16M8 4v6m8 4v6"))),
    !settings&&h("div",{className:"chat-mode-bar"},
      h("div",{className:"chat-engine-switch","data-engine":engine,role:"group","aria-label":"对话引擎"},
        h("i",{"aria-hidden":true}),
        h("button",{type:"button","aria-pressed":engine==="api",disabled:working||chatWorking,onClick:()=>{setEngine("api");setQuick(false)}},"API 直连"),
        h("button",{type:"button","aria-pressed":engine==="dsh",disabled:working||chatWorking,onClick:()=>{setEngine("dsh");setQuick(false)}},"电脑 DSH")),
      engine==="api"&&h("button",{className:"tonal chat-quick",disabled:working||chatWorking,onClick:()=>setQuick(!quick)},quick?"返回对话":"快速优化")),
    !cfg&&!working&&note.includes("无法解密")&&h("div",{className:"prompt-actions"},
      h("button",{className:"tonal",onClick:()=>setConfirmReset(!confirmReset)},confirmReset?"取消":"清除不可读配置"),
      confirmReset&&h("button",{className:"tonal",onClick:()=>action("/prompt/reset",{},r=>{setConfig(r);setConfirmReset(false);setSettings(true)})},"确认清除")),
    settings&&cfg?h("section",{className:"prompt-card prompt-settings"},
        h("div",{className:"prompt-toolbar"},h("h2",null,"API 与生图总纲"),h("button",{className:"tonal","aria-label":"关闭 API 设置",disabled:working,onClick:()=>{setKey("");action("/prompt/config",{},r=>{setConfig(r);setSettings(false)})}},symbol(glyphs.close))),
        h("p",{className:"help"},"兼容 OpenAI Chat Completions。参考图需视觉模型；仅使用 HTTPS。Key 加密留在手机，调用可能产生服务商费用。"),
        h("label",null,"API 地址",h("input",{type:"url",value:cfg.url,disabled:working,onChange:e=>edit("url",e.target.value),placeholder:"https://api.example.com/v1",autoCapitalize:"none",autoComplete:"off"})),
        h("label",null,"模型名称",h("input",{value:cfg.model,disabled:working,onChange:e=>edit("model",e.target.value),placeholder:"服务商提供的模型 ID",autoCapitalize:"none",spellCheck:false,autoComplete:"off"})),
        h("label",null,"API Key",h("input",{type:"password",value:key,disabled:working,onChange:e=>setKey(e.target.value),placeholder:cfg.configured?"留空沿用；输入新 Key 以替换":"输入原始 API Key",autoCapitalize:"none",autoComplete:"off",spellCheck:false})),
        cfg.configured&&h("p",{className:"help prompt-key-saved",role:"status"},"Key 已加密保存，不会回显。测试使用当前填写的配置。"),
        h("label",null,"生图总纲（Markdown / 文本）",h("textarea",{ref:attachGuide,rows:7,spellCheck:false,autoCorrect:"off",disabled:working,onChange:e=>{guideBuffer.current=e.target.value}})),
        h("p",{className:"help"},"支持最大 256 KiB 文本，可先精简历史配置和不必要的个人信息。"),
        h("div",{className:"prompt-actions"},h("button",{className:"tonal",disabled:working,onClick:()=>action("/prompt/choose-guide",{},r=>{if(typeof r.guide==="string"){guideBuffer.current=r.guide;if(guideField.current)guideField.current.value=r.guide}})},"导入 .md"),
          h("button",{className:"filled",disabled:working||!cfg.url.trim()||!cfg.model.trim(),onClick:()=>action("/prompt/save",{url:cfg.url,model:cfg.model,key,guide:guideBuffer.current},r=>{setConfig(r);setKey("");setNote("配置已加密保存");setSettings(false)})},"保存配置")),
        h("div",{className:"prompt-actions"},
          h("button",{className:"tonal",disabled:working||!cfg.url.trim()||!cfg.model.trim()||(!cfg.configured&&!key.trim()),onClick:()=>action("/prompt/test",{url:cfg.url,model:cfg.model,key},r=>setNote(r.message+" · 测试不会保存修改"))},"测试当前连接"),
          cfg.configured&&h("button",{className:"tonal",disabled:working,onClick:()=>setConfirmReset(!confirmReset)},confirmReset?"取消清除":"清除配置"),
          cfg.configured&&confirmReset&&h("button",{className:"tonal",disabled:working,onClick:()=>action("/prompt/reset",{},r=>{setConfig(r);setKey("");setImage(null);setConfirmReset(false);setNote("配置已清除")})},"确认清除")))
    :!quick?h(ChatWorkbench,{key:engine,engine,activeTab,cfg,busy,apply,openSettings,style,onBusy:setChatWorking}):h(React.Fragment,null,
      h("section",{className:"prompt-model-card"},h("span",{className:"prompt-model-icon"},symbol(icons.draw)),
        h("div",null,h("strong",null,cfg?.configured?cfg.model:"尚未配置模型"),h("small",null,cfg?.configured?"API 已配置 · "+configuredHost():"点击右上角设置 API，无需连接电脑"))),
      h("h2",{className:"group-heading"},"优化方式"),
      h(PromptModes,{mode,busy:working,select:id=>{setMode(id);setNote("")}}),
      h("section",{className:"prompt-card"},
        h("div",{className:"prompt-toolbar"},h("h2",null,"写作风格"),h("span",{className:"help"},"按所用模型选择")),
        h("div",{className:"style-choice",role:"group","aria-label":"写作风格"},
          h("button",{className:"tonal","aria-pressed":style==="krea",disabled:working,onClick:()=>changeStyle("krea")},"Krea2 写实"),
          h("button",{className:"tonal","aria-pressed":style==="general",disabled:working,onClick:()=>changeStyle("general")},"通用优化")),
        h("p",{className:"help"},style==="krea"?"细致自然语言 · 构图锁、人物、穿搭、场景、光线和质感":"尊重原始意图，按画面需要补充细节")),
      h("section",{className:"prompt-card prompt-input-card"},
        h("h2",null,"输入素材"),
        h("label",{hidden:!needText},"初始提示词",h("textarea",{ref:attachSource,rows:6,spellCheck:false,autoCorrect:"off",disabled:working,onChange:e=>inputChanged(e.target.value),placeholder:"比如：雨夜街道，手机直闪，人物倚在窗边…"})),
        needImage&&h("button",{className:"prompt-image-drop",disabled:working,onClick:()=>action("/prompt/choose-image",{},r=>{if(r.token)setImage(r)})},
          image?.preview?h("img",{alt:"已选择的参考图",src:"data:image/jpeg;base64,"+image.preview}):symbol(icons.photos),
          h("span",null,image?"更换参考图":"选择参考图",h("small",null,image?image.width+" × "+image.height+" · "+Math.ceil(image.bytes/1024)+" KiB":"从手机选择一张图片"))),
        needImage&&image&&h("button",{className:"tonal",disabled:working,onClick:()=>action("/prompt/clear-image",{},()=>setImage(null))},"移除参考图"),
        cfg?.configured&&h("p",{className:"help privacy-note"},symbol("M4 11V8a8 8 0 0 1 16 0v3M4 11h16v10H4ZM12 15v2"),"仅在点击优化时发送"+(needText?"初稿":"")+(needImage?(needText?"、参考图":"参考图"):"")+"和总纲至 "+configuredHost()+"。"),
        h("div",{className:"prompt-actions primary-action"},
          h("button",{className:"filled",disabled:!canRun,onClick:()=>action("/prompt/rewrite",{prompt:needText?inputBuffer.current:"",token:needImage?(image?.token||""):"",style},r=>acceptResult(r.text))},
            symbol(icons.draw),working?"处理中…":"优化提示词"),
          working&&h("button",{className:"tonal",onClick:()=>active.current?.abort()},"取消"))),
      result&&h("section",{className:"prompt-card prompt-result",ref:resultRef},
        h("div",{className:"prompt-toolbar"},h("h2",null,"优化结果"),h("span",{className:"help",ref:resultCount},resultBuffer.current.length+" 字符")),
        h("label",null,"可编辑结果",h("textarea",{key:result,ref:attachResult,rows:12,spellCheck:false,autoCorrect:"off",disabled:working,onChange:e=>resultChanged(e.target.value)})),
        h("div",{className:"prompt-actions primary-action"},
          h("button",{className:"filled",disabled:working||busy||!hasResultText,onClick:()=>{apply(resultBuffer.current);showToast("已带入生图提示词")}},symbol(glyphs.check),"用于生图"),
          h("button",{className:"tonal",disabled:working,onClick:async()=>{try{await navigator.clipboard.writeText(resultBuffer.current);setNote("已复制");showToast("已复制提示词")}catch{setNote("复制失败，请长按选择文本")}}},"复制结果")),
        busy&&h("p",{className:"help"},"电脑正在生图，完成后可应用结果。"))),
    note&&h("p",{className:"prompt-note",role:"status","aria-live":"polite"},note),
    working&&settings&&h("p",{role:"status",className:"help"},"正在处理…"),
    working&&settings&&h("button",{className:"tonal",onClick:()=>active.current?.abort()},"取消")
  );
}

const MemoPromptAssistant=React.memo(PromptAssistant);

// The desktop plugin advertises only a validated, unique base latent dimension.
function validResolution(spec){
  return spec&&spec.min===64&&spec.max===4096&&spec.step===8&&spec.maxPixels===4194304&&
    [spec.width,spec.height].every(v=>Number.isSafeInteger(v)&&v>=spec.min&&v<=spec.max&&v%spec.step===0)&&spec.width*spec.height<=spec.maxPixels;
}
function validSize(spec,fields){
  return !!spec&&[fields.width,fields.height].every(v=>/^\d+$/.test(v)&&Number(v)>=spec.min&&Number(v)<=spec.max&&Number(v)%spec.step===0)&&Number(fields.width)*Number(fields.height)<=spec.maxPixels;
}
function ResolutionCard({spec,value,change,reset,busy,invalid}){
  const [expanded,setExpanded]=useState(false);
  const presets=[["1:1",1024,1024],["3:4",864,1152],["9:16",720,1280],["16:9",1280,720]];
  const modified=value.width!==String(spec.width)||value.height!==String(spec.height);
  return h("section",{className:"resolution-card"+(expanded?" expanded":"")},
    h("button",{className:"resolution-summary","aria-label":"基础分辨率","aria-expanded":expanded,"aria-controls":"resolutionEditor",disabled:busy,onClick:()=>setExpanded(!expanded)},
      symbol("M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M7 17l10-10"),
      h("span",{className:"resolution-label"},"分辨率"),
      h("span",{className:"resolution-value"+(invalid?" danger":"")},invalid?"尺寸无效":value.width+" × "+value.height,
        !invalid&&h("small",null,modified?"自定义":"模板默认")),
      symbol(glyphs.arrow)),
    h("div",{className:"resolution-editor",id:"resolutionEditor",hidden:!expanded},
      h("div",{className:"resolution-fields"},
        ...["width","height"].map((key,i)=>h(React.Fragment,{key},
          i===1&&h("span",{className:"resolution-times","aria-hidden":true},"×"),
          h("label",null,i===0?"宽（px）":"高（px）",
            h("input",{"aria-label":i===0?"宽度":"高度",inputMode:"numeric",value:value[key],disabled:busy,
              "aria-invalid":invalid,onChange:e=>change({...value,[key]:e.target.value})}))))),
      h("div",{className:"ratio-picks",role:"group","aria-label":"常用画幅"},
        ...presets.map(([ratio,w,hgt])=>h("button",{key:ratio,disabled:busy,"aria-pressed":Number(value.width)===w&&Number(value.height)===hgt,
          onClick:()=>change({width:String(w),height:String(hgt)})},ratio))),
      invalid?h("p",{role:"alert",className:"danger"},"宽、高须为 64–4096 的 8 倍数，总像素最多 4,194,304。"):
        h("p",{className:"help"},"基础尺寸 · 最终像素按工作流计算。"),
      h("div",{className:"resolution-actions"},
        h("button",{className:"tonal",disabled:busy||!modified,onClick:reset,"aria-label":"恢复模板尺寸"},"恢复默认"),
        h("button",{className:"filled",disabled:busy||invalid,onClick:()=>setExpanded(false)},"完成"))));
}

function Studio({ visible, paired, photos, setDrawing, draft }) {
  const [workflow, select] = useState("turbo"),
    [prompt, write] = useState(""),
    [negative, writeNegative] = useState(""),
    [seed, setSeed] = useState("");
  const [negativeOpen,setNegativeOpen]=useState(false);
  const [busy, working] = useState(false),
    [note, say] = useState(""),
    [result, show] = useState(null);
  const [saving, setSaving] = useState(false);
  const [steps,setSteps]=useState(null);
  const tracker=useRef(),output=useRef();
  useEffect(()=>{
    if (!visible) return;
    const panel=busy?tracker.current:result?output.current:null;
    if(panel) panel.scrollIntoView({block:"start"});
  },[busy,result,visible]);
  const current = useRef();
  useEffect(() => {
    if (!draft || current.current) return;
    write(draft.prompt);
    if(!draft.promptOnly){
      writeNegative(draft.negative||"");
      const seed = String(draft.seed == null ? "" : draft.seed);
      setSeed(/^\d+$/.test(seed) && Number(seed) <= 2147483647 ? seed : "");
    }
    say("已填入提示词，请核对工作流和种子后生成。");
  }, [draft]);
  useEffect(() => () => current.current && current.current.abort(), []);
  const [catalog, setCatalog]=useState({state:"idle",items:{}});
  const [sizeEdits,editSizes]=useState({});
  const scan=useRef(null);
  const workflows=catalog.items;
  const ready=Object.hasOwnProperty.call(workflows,workflow) && !["loading","error"].includes(catalog.state);
  async function discover(){
    if(busy || !paired) return;
    if(scan.current)scan.current.abort();
    const c=scan.current=new AbortController();
    setCatalog(prev=>({...prev,state:"loading",notice:"正在检查 ComfyUI 和已授权工作流…"}));
    try{
      const data=await request("/draw",{data:{op:"ping",catalog:true},signal:c.signal});
      if(scan.current!==c)return;
      if(data.state!=="online")throw Error("电脑未返回连接状态，请检查生图配置。");
      const legacy=!Array.isArray(data.workflows);
      const items=legacy?legacyWorkflows:Object.fromEntries(data.workflows.filter(x=>x && /^wf_[a-f0-9]{32}$/.test(x.id) &&
        typeof x.label==="string" && x.label.trim()).map(x=>[x.id,x.label]));
      const ids=Object.keys(items);
      const sizes=data.resolutionControl===1&&!legacy?Object.fromEntries(data.workflows.filter(x=>x&&Object.hasOwn(items,x.id)&&validResolution(x.resolution)).map(x=>[x.id,x.resolution])):{};
      select(old=>ids.includes(old)?old:ids[0]||"");
      editSizes(old=>Object.fromEntries(Object.entries(old).filter(([id,fields])=>sizes[id]&&validSize(sizes[id],fields))));
      const skipped=(data.unavailable||0)+(data.omitted||0);
      const notice=legacy?"电脑已连接 · 旧版插件，请手动选择已配置的模板":
        (ids.length?"已连接 · "+ids.length+" 个已授权工作流":"已连接 · 暂无可用工作流，请检查电脑端 comfy-go.json")+
        (skipped?" · "+skipped+" 项未加载":"");
      setCatalog({items,sizes,resolutionControl:data.resolutionControl===1,live:data.progress===1,state:legacy?"legacy":"ready",notice,extended:data.upload && data.upload.version===1 && data.upload.part===8192 && data.upload.max>=1048576});
    }catch(e){
      if(scan.current===c && !c.signal.aborted)setCatalog({items:{},state:"error",notice:e.message+" · 可重试或手动选择旧版模板"});
    }finally{if(scan.current===c)scan.current=null}
  }
  useEffect(()=>{
    if(visible && paired && !busy)discover();
    return ()=>{if(scan.current)scan.current.abort();scan.current=null};
  },[visible,paired]);
  const retryTask=useRef(null);
  const spec=catalog.sizes?.[workflow];
  const fields=spec?(sizeEdits[workflow]||{width:String(spec.width),height:String(spec.height)}):null;
  const sizeInvalid=!!spec&&!validSize(spec,fields);
  const changedSize=spec&&!sizeInvalid&&(fields.width!==String(spec.width)||fields.height!==String(spec.height));
  const setSize=value=>editSizes(old=>({...old,[workflow]:value}));
  const resetSize=()=>editSizes(old=>{const next={...old};delete next[workflow];return next});
  const submission={op:"submit",workflow,prompt,...(negative!==""?{negative_prompt:negative}:{}),...(seed!==""?{seed:Number(seed)}:{}),
    ...(changedSize?{width:Number(fields.width),height:Number(fields.height)}:{})};
  const encoded=JSON.stringify(submission);
  const totalBytes=new TextEncoder().encode(encoded).length+42;
  const tooLarge=totalBytes>1048576;
  const needsExtension=!catalog.extended && (negative!==""||totalBytes>12288);
  const retrying=retryTask.current && retryTask.current.encoded===encoded;
  const invalid = seed !== "" && (!/^\d+$/.test(seed) || Number(seed) > 2147483647);
  async function generate() {
    if (busy || invalid || sizeInvalid || !prompt.trim() || tooLarge || needsExtension || !ready || current.current) return;
    const task = retrying ? retryTask.current.task : Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
    const control = new AbortController(),
      signal = control.signal;
    current.current = control;
    const timer = setTimeout(() => control.abort(), 900000);
    setSteps(null);
    working(true);
    setDrawing(true);
    say("正在连接电脑…");
    show(null);
    const send = (data) => request("/draw", { data: { ...data, task }, signal,
      progress:data.op==="submit"?pct=>say("正在加密上传 · "+pct+"%"):undefined });
    let submitted=!!(retrying && retryTask.current.submitted);
    retryTask.current={task,encoded,submitted};
    try {
      if(!submitted)await send(submission);
      submitted=true;
      retryTask.current.submitted=true;
      say("已提交到 ComfyUI");
      let failures=0;
      const delay=ms=>new Promise(resolve=>{
        const done=()=>{clearTimeout(timer);signal.removeEventListener("abort",done);resolve()};
        const timer=setTimeout(done,ms);
        signal.addEventListener("abort",done,{once:true});
      });
      while (!signal.aborted) {
        await delay(failures?Math.min(8000,1000*2**failures):catalog.live?950:3500);
        if(signal.aborted)break;
        let r;
        try {
          r=await send({op:"status"});
          failures=0;
        } catch(e){
          setSteps(null);
          if(signal.aborted || !/连接|网络|中断|暂不可用/.test(e.message) || ++failures>3)throw e;
          say("连接中断，正在恢复任务状态…");
          continue;
        }
        if (r.state === "done") {
          retryTask.current=null;
          show({ ...r, task, prompt, workflow });
          say("已生成 · " + workflows[workflow]);
          photos(false);
          return;
        }
        const measured=r.state==="running" && r.phase==="steps" && Number.isSafeInteger(r.value) &&
          Number.isSafeInteger(r.max) && r.value>=0 && r.value<=r.max && r.max>0;
        setSteps(measured?r:null);
        say(r.state==="queued" ? "排队中 · 第 "+r.position+" 位" :
          r.state!=="running" ? "正在确认结果…" :
          measured ? "当前节点进度" : r.phase==="saving" ? "正在保存结果…" :
          r.phase==="preparing" ? "正在准备工作流…" : "正在生成…");
      }
      if(signal.aborted)throw Error("已停止");
    } catch (e) {
      if(!signal.aborted && !/连接|网络|中断|分片未确认|已停止/.test(e.message))retryTask.current=null;
      say(signal.aborted ? (submitted?"已停止等待，已提交的电脑任务仍会继续。":"已停止传输。若电脑已接收，重试会沿用同一任务。") : e.message);
    } finally {
      clearTimeout(timer);
      current.current = null;
      working(false);
      setDrawing(false);
    }
  }
  async function save() {
    if (saving) return;
    setSaving(true);
    say("正在获取并保存原图…");
    try {
      say((await request("/original", { data: { task: result.task } })).message);
    } catch (e) {
      say(e.message);
    } finally {
      setSaving(false);
    }
  }
  const act = (label, fn, style = "tonal", disabled = false) =>
    h("button", { className: style, disabled, onClick: fn }, label);
  return h(
    "div",
    { className: "page studio" },
    h(
      "div",
      { className: "title" },
      h("h1", null, "生图"),
      paired && button("刷新工作流",[symbol(glyphs.refresh),"刷新"],()=>{if(!scan.current)discover()},"tonal discover"+(catalog.state==="loading"?" lg-working":"")),
    ),
    busy && h("section",{ref:tracker,className:"job-track","aria-label":"生图进度"},
      h("div",{className:"job-row"},
        h("strong",{role:"status"},note),
        act("停止等待",()=>current.current?.abort(),"tonal")),
      h("div",{className:"job-track-line",role:"progressbar","aria-label":steps?"当前节点进度":"生图状态",
          "aria-valuemin":0,"aria-valuemax":steps?steps.max:100,"aria-valuenow":steps?steps.value:undefined,
          "aria-valuetext":steps?steps.value+" / "+steps.max:note},
        h("i",{style:steps?{transform:"scaleX("+steps.value/steps.max+")"}:undefined})),
      h("div",{className:"job-row job-detail"},
        h("span",null,steps?steps.value+" / "+steps.max+" · "+Math.floor(steps.value/steps.max*100)+"%":workflows[workflow]),
        steps && h("span",null,Number.isSafeInteger(steps.eta)&&steps.eta>0&&steps.eta<86400?
          "本阶段约剩 "+(steps.eta>=90?Math.ceil(steps.eta/60)+" 分钟":steps.eta+" 秒"):"本阶段用时待估"))),
    !paired
      ? h(
          "article",
          {className:"studio-empty"},
          h("svg",{viewBox:"0 0 180 122","aria-hidden":true,fill:"none",stroke:"currentColor",strokeWidth:3,strokeLinecap:"round",strokeLinejoin:"round"},
            h("path",{fill:"var(--tint)",stroke:"none",d:"M17 74Q12 26 59 20T143 15Q180 32 154 79T80 112Q26 106 17 74Z"}),
            h("g",{transform:"rotate(-10 76 65)"},
              h("rect",{x:41,y:27,width:83,height:71,rx:12,fill:"var(--sheet)"}),
              h("circle",{cx:65,cy:49,r:8,fill:"var(--tint)"}),
              h("path",{d:"M43 80 66 63 79 73 98 55 122 78M56 85H98"})),
            h("path",{d:"m135 58 5 15 15 5-15 5-5 15-5-15-15-5 15-5Z",fill:"var(--sheet)"}),
            h("path",{d:"M146 28v16m-8-8h16M17 48v10m-5-5h10"})),
          h("h2",null,"在手机上使用 ComfyUI"),
          h("p", {role:"status"}, "先到「图库」配对电脑，再回来选择工作流，输入提示词开始生图。"),
        )
      : h(
          "div",
          { className: "studio-grid" },
          h(
            "div",
            null,
            h("h2", {className:"group-heading"}, "工作流"),
            h("div",{className:"catalog-state",role:"status"},catalog.notice,
              catalog.state==="error" && act("手动选择",()=>{select("turbo");setCatalog({items:legacyWorkflows,state:"legacy",notice:"手动模式 · 仅能提交已配置的模板"})})),
            Object.keys(workflows).length>0 && h(WorkflowCards,{workflows,workflow,select,busy:busy||catalog.state==="loading"}),
            ready&&spec&&h(ResolutionCard,{key:workflow,spec,value:fields,change:setSize,reset:resetSize,busy,invalid:sizeInvalid}),
            ready&&!spec&&h("p",{className:"help resolution-unavailable"},catalog.resolutionControl?"此模板未开放基础尺寸编辑，将按模板默认分辨率生成。":"更新电脑插件后刷新工作流，即可编辑支持的基础尺寸。"),
            h("div",{className:"studio-prompt-head"},
              h("label",{htmlFor:"studioPrompt"},"提示词"),
              h("button",{className:"tonal clear-prompt","aria-label":"清空提示词",disabled:busy||!prompt,onClick:()=>{write("");showToast("已清空提示词")}},
                symbol(glyphs.trash),"清空")),
            h(
              "div",
              {className:"studio-prompt-field"},
              tooLarge && h("span",{role:"alert",className:"danger"},"任务超过 1 MiB，内容已保留"),
              !tooLarge && needsExtension && h("span",{role:"alert",className:"danger"},"请更新电脑工作流扩展后刷新。原文已保留"),
              h("textarea", {
                id:"studioPrompt","aria-label":"提示词", rows: 5,
                disabled: busy,
                value: prompt,
                onChange: (e) => write(e.target.value),
                placeholder: "描述主体、光线和构图…",
              }),
            ),
            (catalog.extended || negative!=="") && h("div",{className:"negative-card"},
              h("button",{className:"resolution-summary negative-summary","aria-label":"展开或收起负面提示词","aria-expanded":negativeOpen,
                "aria-controls":"studioNegative",onClick:()=>setNegativeOpen(!negativeOpen)},
                h("span",{className:"resolution-label"},"负面提示词"),h("span",{className:"negative-state"},negative?"已填写":"选填"),symbol(glyphs.arrow)),
              h("div",{className:"negative-editor",id:"studioNegative",hidden:!negativeOpen},
                h("textarea",{"aria-label":"负面提示词",rows:3,disabled:busy,
                value:negative,onChange:e=>writeNegative(e.target.value),placeholder:"留空保留工作流默认设置"}))),
            h(
              "label",
              null,
              "种子",
              h("input", {
                inputMode: "numeric",
                disabled: busy,
                value: seed, "aria-invalid":invalid,
                onChange: (e) => setSeed(e.target.value),
                placeholder: "留空随机",
              }),
            ),
            invalid && h("p", { role:"alert", className: "danger" }, "请输入 0 至 2147483647 的整数"),
            !busy && act(retrying?"重试同一任务":"开始生成", generate, "filled wide", saving || invalid || sizeInvalid || !prompt.trim() || tooLarge || needsExtension || !ready),
            h("p", { className: "help" }, catalog.extended?"支持加密分片 · 每个任务最多 1 MiB，包含正负提示词和任务信息。":"旧电脑仅支持 12 KiB 加密请求，部分版本限 1600 字。长提示词请更新电脑扩展。"),
          ),
          h(
            "div",
            null,
            !busy && note &&
              h(
                "p",
                { role: "status", className: "note", ref:output },
                note,
              ),
            result &&
              h(
                "article",
                { className: "result" },
                h("img", { src: "data:image/jpeg;base64," + result.preview, alt: "生成结果预览" }),
                h("p", null, result.width + " × " + result.height + " · 种子 " + result.seed),
                act(saving ? "保存中…" : "保存原图", save, "filled", saving),
                act("打开图库", () => photos(true)),
                act("复制提示词", async () => {
                  try {
                    await navigator.clipboard.writeText(result.prompt);
                    say("提示词已复制");
                  } catch {
                    say("请长按提示词复制");
                  }
                }),
                h("p", null, "原图链接自提交起有效一小时，之后请从图库保存。"),
              ),
          ),
        ),
  );
}

class PanelBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    const error = this.state.error;
    if (error) {
      const text = error && error.message ? error.message : String(error);
      return h(
        "div",
        {
          className:"render-error", role:"alert",
        },
        "面板渲染出错：",
        h("br"),
        text,
        h("br"),
        h("br"),
        h("button", {onClick:()=>location.reload()}, "重新打开图库"),
      );
    }
    return this.props.children;
  }
}

function PanelShell() {
  return h(
    "div",
    { style: { height: "100%", minHeight: 0, position: "relative" } },
    h(PanelBoundary, null, h(Panel, null)),
  );
}

// 24-unit line family. Only individual parts move, never the hit target.
function symbol(d) {
  const path = (data, part) => h("path", { d:data, className:part });
  let layers;
  switch (d) {
    case icons.photos:
      layers = [
        path("M6 4h12q4 0 4 4v8q0 4-4 4H6q-4 0-4-4V8q0-4 4-4Z","frame"),
        path("M2.5 16.5 7 12q1-1 2 0l3 3 2-2q1-1 2 0l5 5","ridge"),
        h("circle",{cx:15.5,cy:8.5,r:1.6,className:"orb",fill:"currentColor",stroke:"none"})
      ]; break;
    case icons.draw:
      layers = [
        path("M10 4C11 10 12 11 18 12C12 13 11 14 10 20C9 14 8 13 2 12C8 11 9 10 10 4Z","spark"),
        path("M19 2v6m-3-3h6M19 16v4m-2-2h4","flecks")
      ]; break;
    case icons.prompt:
      layers=[
        path("M5 3h9l4 4v14H5Z","frame prompt-nav-doc"),
        path("M14 3v5h4M8 11h7M8 15h6M8 18h4","prompt-nav-lines"),
        path("M20 1.8v4.4m-2.2-2.2h4.4","prompt-nav-star")
      ];break;
    case icons.device:
      layers = [
        path("M5 4h14q3 0 3 3v7q0 3-3 3H5q-3 0-3-3V7q0-3 3-3ZM12 17v3M8 20h8","frame"),
        path("M7 13h10","power")
      ]; break;
    case glyphs.sun:
      layers = [
        h("circle", {cx:12,cy:12,r:4.25}),
        path("M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5","rays")
      ]; break;
    case glyphs.moon:
      layers = [path(d,"crescent"),path("M17 4v4m-2-2h4","star")]; break;
    case glyphs.auto:
      layers = [
        h("circle", {cx:12,cy:12,r:9}),
        path("M12 3a9 9 0 0 0 0 18Z","half")
      ]; break;
    case glyphs.check:
      layers = [path(d,"tick")]; break;
    case glyphs.external:
      layers = [path("M13 4h7v7M20 4 10 14","leave-app"),
        path("M9 5H6q-2 0-2 2v11q0 2 2 2h11q2 0 2-2v-3")]; break;
    case glyphs.save:
      layers = [path("M12 3v12m-5-5 5 5 5-5","download"),path("M4 15v3q0 2 2 2h12q2 0 2-2v-3","tray")]; break;
    case glyphs.refresh:
      layers = [path("M20 11a8 8 0 1 0-2.3 6M20 5v6h-6","reload")]; break;
    case glyphs.trash:
      layers = [path("M5 7l1 11q.2 3 3 3h6q2.8 0 3-3l1-11M10 11v6m4-6v6","bin"),
        path("M3 7h18M9 7V5q0-2 2-2h2q2 0 2 2v2","lid")]; break;
    default: layers = [path(d)];
  }
  return h("svg",{className:"line-icon",width:22,height:22,viewBox:"0 0 24 24",fill:"none",
      stroke:"currentColor",strokeWidth:1.8,strokeLinecap:"round",strokeLinejoin:"round",
      focusable:"false","aria-hidden":true}, ...layers);
}
function button(label, child, onClick, className = "") {
  return h("button", { type: "button", title: label, "aria-label": label, onClick, className }, child);
}
function Panel() {
  const [all, setItems] = useState([]);
  const [tab, go] = useState(0),
    [only, filter] = useState(false),
    [drawing, setDrawing] = useState(false);
  const [prefetch, setPrefetch] = useState(() => localStorage.prefetch !== "off");
  const [theme, changeTheme] = useState(() => themes.includes(localStorage.appearance) ? localStorage.appearance : themes[0]);
  const [revoke, setRevoke] = useState(false),
    [draft, reuse] = useState(null);
  const applyPrompt=useCallback(prompt=>{reuse({prompt,promptOnly:true});go(1)},[]);
  const promptOpened=useRef(false);
  if(tab===3)promptOpened.current=true;
  React.useLayoutEffect(() => {
    localStorage.appearance = theme;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    function apply() {
      const disabled = reduce.matches || (Phone.reduceMotion && Phone.reduceMotion());
      document.documentElement.dataset.motion = disabled ? "reduce" : "full";
      const dark = theme === "深色" || (theme === "跟随系统" && Phone.systemDark());
      document.documentElement.dataset.theme = dark ? "dark" : "light";
      Phone.tint(dark);
    }
    apply();
    reduce.addListener(apply);
    media.addListener(apply);
    window.addEventListener("appearance", apply);
    return () => {
      reduce.removeListener(apply);
      media.removeListener(apply);
      window.removeEventListener("appearance", apply);
    };
  }, [theme]);
  const [active, setActive] = useState(null);
  const [job, setJob] = useState(null);
  const [immersive, setImmersive] = useState(false);
  const [level,setLevel]=useState(0);
  const metaOpen=level>0;
  const setMetaOpen=open=>setLevel(open?1:0);
  const drag=useRef(null);
  const suppressClick=useRef(false);
  function dragStart(e){
    if(!e.isPrimary || e.button!==0)return;
    const sheet=e.currentTarget.parentElement;
    e.currentTarget.setPointerCapture(e.pointerId);
    suppressClick.current=false;
    drag.current={pointer:e.pointerId,y:e.clientY,start:sheet.offsetHeight,sheet};
  }
  function dragMove(e){
    const d=drag.current;
    if(!d || d.pointer!==e.pointerId)return;
    const delta=d.y-e.clientY;
    if(Math.abs(delta)<5&&!suppressClick.current)return;
    suppressClick.current=true;
    const room=d.sheet.parentElement.offsetHeight;
    d.sheet.style.setProperty("--drag-size",Math.min(room*.85,Math.max(108,d.start+delta))+"px");
    d.sheet.classList.add("dragging");
  }
  function dragEnd(e){
    const d=drag.current;
    if(!d||d.pointer!==e.pointerId)return;
    drag.current=null;
    d.sheet.classList.remove("dragging");
    d.sheet.style.removeProperty("--drag-size");
    if(e.type==="pointerup" && Math.abs(e.clientY-d.y)>32)
      setLevel(Math.max(0,Math.min(2,level+(e.clientY<d.y?1:-1))));
  }

  const [copied, setCopied] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [compact, setCompact] = useState(() => localStorage.getItem("lg-grid") !== "large");
  const [device, setDevice] = useState(null);
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [updates, showUpdates]=useState(false);
  const [available, setAvailable]=useState(null);
  const [appearance, showAppearance] = useState(false);
  const [closing, setClosing] = useState(false);
  const leaving = useRef(null);
  const modal = updates ? "updates" : appearance ? "appearance" : connecting ? "pair" : confirming ? "trash" : "";
  React.useLayoutEffect(()=>{clearPress()},[active,tab,level,modal,closing]);
  const trigger = useRef(null);
  const lastCell = useRef(null);
  const viewing = !!active;
  const [promptPending, setPromptPending]=useState(false);
  useEffect(()=>{
    let controller=null;
    async function inspect() {
      if (controller) controller.abort();
      const current=new AbortController();
      controller=current;
      try {
        const info=await request("/updates",{signal:current.signal});
        if (!current.signal.aborted) {
          setAvailable(info);
          setPromptPending(info.state==="new");
        }
      } catch (_) { /* Keep the gallery usable offline. Manual checks surface errors. */ }
    }
    inspect();
    window.addEventListener("foreground",inspect);
    return ()=>{window.removeEventListener("foreground",inspect);if(controller) controller.abort()};
  },[]);
  useEffect(()=>{
    if (!promptPending || !available || !device) return;
    if (updates) {setPromptPending(false);return;}
    if (modal || viewing || drawing || tab===1 || tab===3 || document.hidden) return;
    setPromptPending(false);
    showUpdates("offer");
  },[device,available,promptPending,modal,viewing,tab,drawing,updates]);
  React.useLayoutEffect(() => {
    if (viewing) document.querySelector(".lg-vbar button").focus({preventScroll:true});
    else if (lastCell.current) {
      const el = lastCell.current.isConnected ? lastCell.current : document.querySelector(".lg-head button");
      if (el && tab===0) el.focus({preventScroll:true});
      lastCell.current = null;
    }
  }, [viewing]);
  function dismiss() {
    if (busy || leaving.current || !modal) return;
    const finish = () => {
      leaving.current = null;
      setClosing(false);
      if (updates) showUpdates(false);
      else if (appearance) showAppearance(false);
      else if (connecting) closeSettings();
      else setConfirming(false);
    };
    if (document.documentElement.dataset.motion === "reduce") return finish();
    setClosing(true);
    leaving.current = setTimeout(finish, 155);
  }
  React.useLayoutEffect(() => {
    if (!modal) return;
    const dialog = document.querySelector(".lg-dialog");
    const layer = dialog.parentElement;
    const siblings = Array.from(layer.parentElement.children).filter(el => el !== layer);
    const previous = document.activeElement !== document.body ? document.activeElement : trigger.current;
    trigger.current = null;
    const initial = dialog.querySelector("#offerTitle,.updates .close-sheet") || dialog.querySelector('[aria-checked="true"],input,.acts button:not(.danger)');
    if (initial) initial.focus();
    siblings.forEach(s => { s.setAttribute("inert",""); s.setAttribute("aria-hidden","true"); });
    function trap(e) {
      if (e.key !== "Tab") return;
      const controls = Array.from(dialog.querySelectorAll("input,button:not([disabled])"))
        .filter(el => el.tabIndex >= 0);
      const first = controls[0], last = controls[controls.length-1];
      if (!dialog.contains(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        e.preventDefault();
        const target = e.shiftKey ? last : first;
        if (target) target.focus();
      }
    }
    document.addEventListener("keydown", trap, true);
    return () => {
      clearTimeout(leaving.current);
      leaving.current = null;
      document.removeEventListener("keydown", trap, true);
      siblings.forEach(s => { s.removeAttribute("inert"); s.removeAttribute("aria-hidden"); });
      if (previous && previous.isConnected && previous.focus) previous.focus({preventScroll:true});
    };
  }, [modal]);
  React.useLayoutEffect(() => {
    if (revoke) document.querySelector(".lg-dialog .acts button:not(.danger)").focus();
    if (!modal) setClosing(false);
  }, [revoke,modal]);
  const [zoom, setZoom] = useState({ x: 0, y: 0, k: 1 });
  const gesture = useRef(null);
  const refresh = useRef(null);
  const offline = useRef(false);
  const failedTiles = useRef(new Set());
  const [saved, setSaved] = useState(new Set());
  const [checked,setChecked]=useState(new Set());
  const [unavailable,setUnavailable]=useState(false);
  function offlineIndex(data){
    setSaved(new Set(data.saved));
    setChecked(new Set(data.verified||data.saved));
  }
  function lostTile(id){
    request("/recent").then(info=>{
      if(info.saved && !info.saved.includes(id)) {
        setSaved(old=>{const next=new Set(old);next.delete(id);return next});
        setChecked(old=>{const next=new Set(old);next.delete(id);return next});
      }
    }).catch(()=>{});
  }
  const items = React.useMemo(() => (only ? all.filter((x) => saved.has(x.id)) : all), [all, only, saved]);
  const activeIndex = items.findIndex((item) => item.id === active);
  const entering=useRef(null);
  function cancelEntry() {
    if (entering.current) {
      entering.current=null;
      Phone.viewerClosed();
    }
  }
  React.useLayoutEffect(()=>{
    if (!active) Phone.viewerClosed();
  },[active]);
  React.useLayoutEffect(()=>{if(tab!==0 || modal) cancelEntry()},[tab,modal]);
  async function enterPhoto(cell,id) {
    const ticket={};
    entering.current=ticket;
    try {
      await request("/protect");
      if (entering.current!==ticket) return;
      if (!cell.isConnected || !cell.offsetWidth) return cancelEntry();
      lastCell.current=cell;
      entering.current=null;
      openAt(id);
    } catch {
      if(entering.current===ticket) {
        cancelEntry();
        setError("未能开启看图保护，请重试");
      }
    }
  }
  const needsPair = device && !device.source && !device.paired;
  function closeSettings() {
    setRevoke(false);
    setCode("");
    setMessage("");
    setConnecting(false);
  }
  function settings() {
    if (!device || (!device.paired && (tab!==0 || !needsPair))) return;
    setCode("");
    setMessage("");
    setConnecting(true);
  }
  async function pair(action) {
    setBusy(true);
    setMessage("");
    try {
      if (action === "/pair" && !/^[a-f0-9]{32}$/i.test(code.replace(/[\s-]/g, "")))
        throw Error("请输入 32 位十六进制配对码");
      await request(action, {
        method: "POST",
        headers: { "x-gallery-action": "pair", "x-gallery-code": code.replace(/[\s-]/g, "") },
      });
      location.reload();
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  const [loaded, setLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [manual, setManual] = useState(false);
  const [ready, setReady] = useState(new Set());
  const [storageError, setStorageError] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const [progress, setProgress] = useState(0);
  const stageRef = useRef(null);
  const [preview, setPreview] = useState(null);
  const [imageState, setImageState] = useState("loading");
  const [jobError, setJobError] = useState(false);
  const [jobRetry, setJobRetry] = useState(0);
  const [viewRetry, setViewRetry] = useState(0);
  const bodyRef = useRef(null);
  const openId = useRef(null);
  const batchReady = useRef(new Set());
  const midRequest=useRef(null);
  // The grid stays mounted. Reuse the same local thumbnail URL without a JPEG re-encode.
  const viewSrc =
    active &&
    ((preview && preview.id) === active
      ? preview.src
      : !(device && device.batch) || ready.has(active) || saved.has(active)
        ? API + "/t/" + active + ".jpg"
        : "");
  function toggleZoom() {
    if (zoom.k !== 1) {
      setZoom({ x: 0, y: 0, k: 1 });
      return;
    }
    const stage = stageRef.current;
    const fit =
      preview && preview.full
        ? Math.max(preview.width / stage.clientWidth, preview.height / stage.clientHeight) /
          window.devicePixelRatio
        : 1;
    setZoom({ x: 0, y: 0, k: fit > 1.05 ? fit : 2 });
  }
  function press(e) {
    const control = e.target.closest("button,a,summary,[role=button]");
    if (!control || !e.isPrimary || e.button!==0 || control.disabled ||
        control.getAttribute("aria-disabled")==="true" || control.classList.contains("sheet-grip")) return;
    if (control.closest(".updates-row,.theme-row,.lg-vbar,.lg-head,.device-actions,.studio,.welcome,.connection"))
      trigger.current = control;
    pressed=control;
    control.classList.add("lg-push");
    if (document.documentElement.dataset.motion === "reduce" || control.tagName==="SUMMARY") return;
    const box = control.getBoundingClientRect();
    control.style.setProperty("--x", (e.clientX-box.left) + "px");
    control.style.setProperty("--y", (e.clientY-box.top) + "px");
    control.style.setProperty("--wave", Math.ceil(Math.hypot(box.width, box.height)*2) + "px");
  }
  function remember(ids) {
    const next = new Set(batchReady.current);
    for (const id of ids) next.add(id);
    batchReady.current = next;
    setReady(next);
  }
  useEffect(() => {
    let alive = true,
      running = false,
      again = false,
      timer,
      failures = 0,
      first = true;
    let last = null;
    function accept(data) {
      if (data.saved) {
        offlineIndex(data);
        setStorageError(data.storageError);
      }
      if (data.ready && data.ready.some((id) => !batchReady.current.has(id))) remember(data.ready);
      if (
        !last ||
        last.length !== data.items.length ||
        last.some(
          (v, i) =>
            v.id !== data.items[i].id || v.bytes !== data.items[i].bytes || v.mtime !== data.items[i].mtime,
        )
      ) {
        last = data.items;
        setItems(data.items);
      }
      if (openId.current && !data.items.some((x) => x.id === openId.current)) openAt(null);
      setLoaded(true);
    }
    async function load(event) {
      clearTimeout(timer);
      if (!alive || (document.hidden && !first)) return;
      if (running) {
        if (event === "pair") again = true;
        return;
      }
      if (openId.current && event !== "recover") {
        timer = setTimeout(load, POLL_MS);
        return;
      }
      running = true;
      setSyncing(true);
      try {
        const info = await request("/device");
        if (!alive) return;
        setDevice(info);
        if (info.source || info.paired) {
          if (info.batch && (first || failures)) {
            const recent = await request("/recent");
            if (!alive) return;
            if (recent.items.length) accept(recent);
          }
          const data = await request(info.batch && !last && !failures ? "/feed" : "/list");
          if (!alive) return;
          first = false;
          setUnavailable(false);
          accept(data);
          if (failures || offline.current) {
            for (const img of failedTiles.current) if (img.isConnected) img.src = img.src;
            failedTiles.current.clear();
            setRetry((n) => n + 1);
            offline.current = false;
          }
        } else {
          first = true;
          last = null;
          setSaved(new Set());
          batchReady.current = new Set();
          setReady(batchReady.current);
        }
        setError("");
        failures = 0;
        return info.paired;
      } catch {
        if (alive) {
          failures++;
          setUnavailable(true);
          if (!last || failures >= 2) setError(last && last.length ? "离线 · 正在重连" : "正在重连");
        }
      } finally {
        running = false;
        if (alive) {
          setSyncing(false);
          setManual(false);
        }
        if (alive && !document.hidden)
          timer = setTimeout(load, again ? 0 : failures ? Math.min(30000, 1000 * 2 ** failures) : POLL_MS);
        again = false;
      }
    }
    refresh.current = load;
    load();
    document.addEventListener("visibilitychange", load);
    window.addEventListener("online", load);
    window.addEventListener("pageshow", load);
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener("online", load);
      window.removeEventListener("focus", load);
      window.removeEventListener("pageshow", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, []);
  // 只取视口附近的缩略图。离开网格时终止未完成的批次，给当前大图让出带宽。
  useEffect(() => {
    if (tab !== 0 || !(device && device.batch) || active || !items.length || !bodyRef.current) return;
    const el = bodyRef.current;
    const controller = new AbortController();
    const signal = controller.signal;
    let timer,
      loading = false;
    async function run() {
      if (loading || signal.aborted || document.hidden) return;
      const area = el.getBoundingClientRect();
      const ids = [];
      for (const tile of el.querySelectorAll("[data-photo]")) {
        const id = tile.dataset.photo;
        if (saved.has(id) || batchReady.current.has(id)) continue;
        const pos = tile.getBoundingClientRect();
        if (pos.bottom >= area.top && pos.top < area.bottom + 60) ids.push(id);
        if (ids.length === 6) break;
      }
      if (!ids.length) return;
      loading = true;
      try {
        await request("/tiles/" + ids.join(","), { signal });
        if (!signal.aborted) {
          remember(ids);
          timer = setTimeout(run, 40);
        }
      } catch {
        if (!signal.aborted) {offline.current = true;setUnavailable(true);}
      } finally {
        loading = false;
      }
    }
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(run, 110);
    };
    el.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    document.addEventListener("visibilitychange", schedule);
    run();
    return () => {
      controller.abort();
      clearTimeout(timer);
      el.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [tab, active, items, compact, retry, device && device.batch,saved]);
  useEffect(() => {
    if (!active || job) return;
    const controller = new AbortController();
    setJobError(false);
    request("/j/" + active, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && openId.current===active) setJob(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setJobError(true);
      });
    return () => controller.abort();
  }, [active, jobRetry]);
  // 预取与前台共用同一个传输。切图时直接接管任务，避免重复跨网请求。
  const originals = useRef(new Map());
  const pending = useRef([]);
  const direction = useRef(0);
  const recoveryCount = useRef(0);
  function fillNeighbors() {
    // 当前图完成后最多同时预取两张。
    if (!(originals.current.get(openId.current)||{}).ready) return;
    while (
      !document.hidden &&
      pending.current.length &&
      [...originals.current.values()].filter((task) => !task.ready).length < 2
    ) {
      loadOriginal(pending.current.shift());
    }
  }
  function discard(id, task) {
    originals.current.delete(id);
    task.controller.abort();
    task.image.onload = task.image.onerror = null;
    task.image.removeAttribute("src");
  }
  useEffect(() => () => originals.current.forEach((task, id) => discard(id, task)), []);
  function loadOriginal(id) {
    const tasks = originals.current;
    if (tasks.has(id)) return;
    const controller = new AbortController(),
      original = new Image();
    const { signal } = controller;
    const task = { controller, image: original, percent: 0, ready: null, started: Date.now() };
    tasks.set(id, task);
    function fail(error) {
      if (signal.aborted) return;
      if (error && error.message && error.message.includes("剩余空间")) {
        setStorageError(true);
        setSaveMessage(error.message);
      }
      discard(id, task);
      // 后台失败不打断当前图。滑到该图时重新请求。
      if (openId.current === id) {setImageState("error");if(saved.has(id))lostTile(id);}
      else fillNeighbors();
    }
    original.onerror = fail;
    original.onload = () => {
      if(device && device.batch){
        setSaved(old=>old.has(id)?old:new Set([...old,id]));
        setChecked(old=>old.has(id)?old:new Set([...old,id]));
      }
      task.ready = {
        id,
        src: original.src,
        width: original.naturalWidth,
        height: original.naturalHeight,
        full: true,
      };
      if (openId.current === id) {
        if (midRequest.current) midRequest.current.abort();
        setPreview(task.ready);
        setImageState("ready");
        if (device && device.batch && !saved.has(id)) setError("");
      }
      fillNeighbors();
    };
    async function read() {
      if (device && device.batch) {
        await request("/part/" + id, {
          signal,
          progress(percent) {
            task.percent = percent;
            if (openId.current === id) setProgress(percent);
          },
        });
        if (signal.aborted) return;
      }
      original.src = API + "/i/" + id;
    }
    read().catch(fail);
  }
  useEffect(() => {
    if (!active || (originals.current.get(active) || {}).ready) return;
    setImageState("loading");
    loadOriginal(active);
    const mid=new AbortController();
    midRequest.current=mid;
    const item=items[activeIndex];
    const missing=!preview && !ready.has(active);
    const delay=setTimeout(async ()=>{
      const current=()=>originals.current.get(active);
      if (!device || !device.batch || !item || saved.has(active) || !current() || current().ready ||
          (!missing && (item.bytes<1024*1024 || current().percent>=30))) return;
      try {
        const data=await request("/preview/"+active,{signal:mid.signal});
        if (!mid.signal.aborted && openId.current===active && !(current()||{}).ready && data.src)
          setPreview({id:active,src:data.src,full:false});
      } catch (_) { /* A slow preview must not interrupt verified original chunks. */ }
    },missing ? 0 : 220);
    return ()=>{
      clearTimeout(delay);
      mid.abort();
      if (midRequest.current===mid) midRequest.current=null;
    };
  }, [active, viewRetry]);
  // 仅在用户还停留于这张图时，逐步延长检查间隔。短暂离线后不需要手动重试。
  useEffect(() => {
    if (!(device && device.batch) || !active || imageState !== "error") return;
    let cancelled = false,
      checking = false,
      timer;
    function schedule() {
      timer = setTimeout(recover, Math.min(30000, 3500 * 2 ** recoveryCount.current));
    }
    async function recover() {
      if (document.hidden || checking || cancelled) return;
      clearTimeout(timer);
      checking = true;
      recoveryCount.current++;
      const online = await refresh.current("recover");
      checking = false;
      if (cancelled || openId.current !== active || document.hidden) return;
      if (online) setViewRetry((n) => n + 1);
      else schedule();
    }
    schedule();
    window.addEventListener("online", recover);
    document.addEventListener("visibilitychange", recover);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("online", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, [active, imageState, device && device.batch, viewRetry]);
  useEffect(() => {
    if (imageState !== "ready") return;
    const timer = setTimeout(() => setImageState("idle"), 1400);
    return () => clearTimeout(timer);
  }, [active, imageState]);
  function neighbors(index) {
    const ids = new Set();
    const d = direction.current;
    for (const delta of d ? [d, 2 * d, -d, -2 * d] : [1, -1, 2, -2]) {
      const next = (index + delta + items.length) % items.length;
      if (next !== index) ids.add(items[next].id);
    }
    return ids;
  }
  useEffect(() => {
    if (!prefetch || !(device && device.batch) || !active || items.length < 2) return;
    let timer;
    function schedule() {
      clearTimeout(timer);
      pending.current = [];
      if (document.hidden) {
        originals.current.forEach((task, id) => {
          if (id !== active && !task.ready) discard(id, task);
        });
        return;
      }
      // 先显示当前原图，再补齐相邻缓存。
      const foreground = originals.current.get(active);
      if (!foreground || !foreground.ready) return;
      timer = setTimeout(
        () => {
          if (openId.current !== active || document.hidden) return;
          const keep = neighbors(activeIndex);
          originals.current.forEach((task, id) => {
            if (id !== active && !keep.has(id)) discard(id, task);
          });
          pending.current = [...keep].filter((id) => !originals.current.has(id) && (!error || saved.has(id)));
          fillNeighbors();
        },
        100,
      );
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      pending.current = [];
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [active, progress > 0, preview && preview.full, viewRetry, items, device && device.batch, error, saved]);
  useEffect(() => {
    if (!saveMessage) return;
    const timer = setTimeout(() => setSaveMessage(""), 3200);
    return () => clearTimeout(timer);
  }, [saveMessage]);
  async function saveOriginal() {
    if (!(preview && preview.full)) {
      setSaveMessage("请等原图加载完成");
      return;
    }
    setSaveMessage("正在保存…");
    try {
      const result = await request("/save/" + active, {
        method: "POST",
        headers: { "x-gallery-action": "save" },
      });
      if (openId.current === active) setSaveMessage(result.message);
    } catch (e) {
      if (openId.current === active) setSaveMessage(e.message);
    }
  }
  function openAt(id, delta = 0) {
    setSaveMessage("");
    direction.current = delta;
    recoveryCount.current = 0;
    openId.current = id;
    pending.current = [];
    const index = id ? items.findIndex((item) => item.id === id) : -1;
    const keep = prefetch && device && device.batch && index >= 0 ? neighbors(index) : new Set();
    const current = originals.current.get(id);
    const slots = current && current.ready ? 2 : 0;
    const next = [...keep]
      .filter((key) => !(originals.current.get(key) || {}).ready && (!error || saved.has(key)))
      .slice(0, slots);
    originals.current.forEach((task, key) => {
      if (key === id) return;
      if (task.ready ? keep.has(key) : next.includes(key)) return;
      discard(key, task);
    });
    const task = originals.current.get(id);
    setActive(id);
    setMetaOpen(false);
    setConfirming(false);
    setPreview((task && task.ready) || null);
    if (!id || !delta) setImmersive(false);
    setJob(null);
    setZoom({ x: 0, y: 0, k: 1 });
    setCopied("");
    setImageState(task && task.ready ? "idle" : "loading");
    setProgress((task && task.percent) || 0);
    setJobError(false);
    if (!id && device && device.batch) {
      request("/recent")
        .then((data) => {
          offlineIndex(data);
          setStorageError(data.storageError);
        })
        .catch(() => setStorageError(true));
      refresh.current();
    }
  }
  function step(delta) {
    if (items.length > 1) openAt(items[(activeIndex + delta + items.length) % items.length].id, delta);
  }
  function touchStart(e) {
    const [a, b] = e.touches;
    gesture.current = {
      x: a.clientX,
      y: a.clientY,
      zoom,
      d: b ? Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) : 0,
    };
  }
  function touchMove(e) {
    const g = gesture.current;
    if (!g) return;
    const [a, b] = e.touches;
    if (g.d && b) {
      const k = Math.min(
        10,
        Math.max(1, (g.zoom.k * Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)) / g.d),
      );
      setZoom({ x: 0, y: 0, k });
    } else if (g.zoom.k > 1) {
      const limit = (g.zoom.k - 1) / 2;
      const bound = (v, w) => Math.max(-w * limit, Math.min(w * limit, v));
      setZoom({
        x: bound(g.zoom.x + a.clientX - g.x, e.currentTarget.clientWidth),
        y: bound(g.zoom.y + a.clientY - g.y, e.currentTarget.clientHeight),
        k: g.zoom.k,
      });
    }
  }
  function touchEnd(e) {
    const g = gesture.current;
    gesture.current = null;
    if (!g || g.d || g.zoom.k > 1) return;
    const dx = e.changedTouches[0].clientX - g.x,
      dy = e.changedTouches[0].clientY - g.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.6) step(dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dx) < 50) openAt(null);
  }
  useEffect(() => {
    if (!active && !modal) return;
    const key = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (!e.repeat) window.goBack();
      }
      if (active && !modal && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
        step(e.key === "ArrowRight" ? 1 : -1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [active, items, modal, metaOpen]);
  const doDelete = async () => {
    setBusy(true);
    try {
      await request("/d/" + active, { method: "DELETE" });
      setItems((list) => list.filter((row) => row.id !== active));
      openAt(null);
      refresh.current();
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  };

  const kv = [];
  if (job) {
    if (job.width) kv.push(h("span", { key: "wh" }, h("i", null, "尺寸"), job.width + "×" + job.height));
    if (job.steps) kv.push(h("span", { key: "st" }, h("i", null, "步数"), String(job.steps)));
    if (job.cfg != null) kv.push(h("span", { key: "cfg" }, h("i", null, "CFG"), String(job.cfg)));
    if (metaOpen) {
      if (job.seed != null) kv.push(h("span", { key: "sd" }, h("i", null, "种子"), String(job.seed)));
      if (job.scheduler) kv.push(h("span", { key: "schedule" }, h("i", null, "调度"), String(job.scheduler)));
      if (job.sampler_name) kv.push(h("span", { key: "sp" }, h("i", null, "采样"), String(job.sampler_name)));
    }
  }

  const copyAll = useCallback(async (promptOnly=false) => {
    const lines = [];
    if (job && job.prompt) lines.push(String(job.prompt));
    if (job && job.negative_prompt) lines.push("", "Negative: " + job.negative_prompt);
    const facts = [];
    if (job && job.width) facts.push("尺寸 " + job.width + "×" + job.height);
    if (job && job.steps) facts.push("步数 " + job.steps);
    if (job && job.cfg != null) facts.push("CFG " + job.cfg);
    if (job && job.seed != null) facts.push("种子 " + job.seed);
    if (job && job.scheduler) facts.push("调度 " + job.scheduler);
    if (job && job.sampler_name) facts.push("采样 " + job.sampler_name);
    if (facts.length) lines.push("", facts.join(" · "));

    if (job && Array.isArray(job.lora_names) && job.lora_names.length) lines.push("LoRA "+job.lora_names.join(" · "));
    const text = promptOnly===true ? String(job.prompt) : lines.join("\n");
    if (!text) {
      setCopied("无参数");
      setTimeout(() => setCopied(""), 1600);
      return;
    }

    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      /* http 页面没有 clipboard API */
    }
    if (!ok) {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.top = "-1000px";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        ok = false;
      }
    }
    setCopied(ok ? "已复制" : "复制失败");
    setTimeout(() => setCopied(""), 1800);
  }, [job]);

  const sections = [];
  for (const row of items) {
    const date = new Date(row.mtime * 1000);
    const today = new Date();
    const label =
      date.toDateString() === today.toDateString()
        ? "今天"
        : date.toLocaleDateString("zh-CN", {
            month: "long",
            day: "numeric",
            ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
          });
    if (!sections.length || sections[sections.length - 1].label !== label) sections.push({ label, rows: [] });
    sections[sections.length - 1].rows.push(row);
  }
  const mode = compact ? "放大缩略图" : "紧凑网格";
  useEffect(() => {
    window.goBack = () => {
      clearPress();
      if (entering.current) cancelEntry();
      else if (modal) dismiss();
      else if (immersive) setImmersive(false);
      else if (metaOpen) setLevel(n=>n-1);
      else if (active) openAt(null);
      else if (tab !== 0) go(0);
      else if (only) filter(false);
      else return false;
      return true;
    };
  });
  const connection = "连接电脑";
  const status =
    error ||
    (storageError
      ? "离线缓存写入失败"
      : !device
        ? "读取本机图库…"
        : needsPair
          ? "等待配对"
          : !loaded
            ? "正在加载首屏…"
            : all.length +
              " 张 · 离线 " +
              saved.size +
              " 张" +
              (device.status ? " · " + device.status : manual && syncing ? " · 同步中" : ""));
  const title = revoke ? "解除配对？" : device && device.paired ? "管理配对" : "连接电脑";
  const grid = compact ? "lg-grid compact" : "lg-grid";
  return h(
    "div",
    { className: "lg-root" + (active ? " in-view" : ""), onPointerDownCapture: press },
    h(
      "div",
      { className: "pane gallery-pane", hidden: tab !== 0 || !!active },

      h(
        "div",
        { className: "lg-head", "aria-hidden": !!active },
        h(
          "div",
          { className: "lg-heading" },
          h("div", { className: "lg-name", role:"heading", "aria-level":1 }, "Dshgallery"),
          h("div", { role:"status", className: "lg-status" + (error ? " err" : "") }, status),
        ),
        !needsPair &&
          button(
            mode,
            symbol(
              compact
                ? "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"
                : "M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18",
            ),
            () => {
              localStorage.setItem("lg-grid", compact ? "large" : "compact");
              setCompact(!compact);
            },
          ),
        !needsPair &&
          button(
            "刷新",
            symbol(glyphs.refresh),
            () => {
              setManual(true);
              refresh.current();
            },
            manual && syncing ? "lg-working" : "",
          ),
        device && device.paired && button(connection, symbol(icons.link), settings, "on"),
      ),
      device &&
        device.paired &&
        h(
          "div",
          { className: "filters", role:"group", "aria-label":"图库筛选" },
          h("button", { "aria-pressed": !only, onClick: () => filter(false) }, "全部"),
          h(
            "button",
            { "aria-pressed": only, onClick: () => filter(true) },
            symbol(icons.cloud),
            "离线原图",
            saved.size ? " " + saved.size : "",
          ),
        ),
      h(
        "div",
        {
          className: "lg-body" + (device && device.paired ? " paired" : ""),
          ref: bodyRef,
          "aria-hidden": !!active,
        },
        needsPair
          ? h(Welcome, { settings, warning: device.warning })
          : only && !items.length
            ? h(
                "div",
                { className: "lg-center" },
                h("b", null, "还没有离线原图"),
                "打开图片后，完整原图会自动保存在此设备。",
              )
            : items.length
              ? sections.map(({ label, rows }) =>
                  h(
                    "section",
                    { key: label },
                    h("div", { className: "lg-section" }, label, h("small", null, rows.length + " 张")),
                    h(
                      "div",
                      { className: grid },
                      rows.map((item) => {
                        const time = new Date(item.mtime * 1000).toTimeString().slice(0, 5);
                        const canLoad = !(device && device.batch) || ready.has(item.id) || saved.has(item.id);
                        return h(
                          "button",
                          {
                            className: canLoad ? "lg-cell" : "lg-cell waiting",
                            key: item.id,
                            "data-photo": item.id,
                            onClick: (e) => enterPhoto(e.currentTarget,item.id),
                            "aria-label": label + " " + time + " 查看大图" + (checked.has(item.id) ? "，已离线" : ""),
                          },
                          !canLoad && h("span",{className:"tile-hint"},unavailable?"未缓存 · 等待重连":"正在获取预览"),
                          canLoad &&
                            h("img", {
                              src: API + "/t/" + item.id + ".jpg",
                              alt: "",
                              loading: "lazy",
                              decoding: "async",
                              fetchpriority: "low",
                              onLoad: e=>{
                                e.currentTarget.alt="";
                                if(saved.has(item.id)&&!checked.has(item.id))
                                  setChecked(old=>new Set([...old,item.id]));
                              },
                              onError: (e) => {
                                offline.current = true;
                                failedTiles.current.add(e.target);
                                e.target.alt = saved.has(item.id)?"预览不可用 · 点按重试":"等待重连";
                                if(saved.has(item.id))lostTile(item.id);
                              },
                            }),
                          h(
                            "span",
                            { className: "t" },
                            time,
                            checked.has(item.id) &&
                              h(
                                "span",
                                {
                                  style: { float: "right" },
                                  title: "原图可离线查看",
                                  "aria-label": "原图可离线查看",
                                },
                                "✓",
                              ),
                          ),
                        );
                      }),
                    ),
                  ),
                )
              : error
                ? h(
                    "div",
                    { className: "lg-center" },
                    h("b", null, "暂时连不上电脑"),
                    "请确认电脑上的 Harness 正在运行，网络恢复后会自动重连。",
                    button("立即重试", "立即重试", () => refresh.current(), "lg-save"),
                  )
                : !loaded
                  ? h(
                      "div",
                      { className: grid },
                      Array.from({ length: 9 }, (_, i) => h("div", { className: "lg-skel", key: i })),
                    )
                  : h(
                      "div",
                      { className: "lg-center" },
                      h("b", null, "还没有图片"),
                      "新生成的图片会自动出现在这里。",
                    ),
      ),
    ),
    h(
      "div",
      { className: "pane", hidden: tab !== 1 },
      h(Studio, {
        draft,
        visible: tab===1,
        paired: device && device.paired,
        setDrawing,
        photos: (open) => {
          if (open) {
            filter(false);
            go(0);
          }
          refresh.current();
        },
      }),
    ),
    h("div",{className:"pane prompt-pane",hidden:tab!==3 || !!active},
      h(MemoPromptAssistant,{visible:promptOpened.current,activeTab:tab===3,busy:drawing,apply:applyPrompt})),
    tab === 2 &&
      h(
        "div",
        { className: "pane" },
        h(Devices, {
          device,
          settings,
          status,
          count: all.length,
          saved: saved.size,
          prefetch,
          toggle: () => {
            localStorage.prefetch = prefetch ? "off" : "on";
            setPrefetch(!prefetch);
          },
          theme,
          openTheme: () => showAppearance(true),
          openUpdates: () => showUpdates(true),
          refresh: () => {
            setManual(true);
            refresh.current();
          },
        }),
      ),
    !active && h(Navigation, { tab, go, busy: drawing }),
    h(JellyToast),
    active
      ? h(
          "div",
          { role:"region", "aria-label":"图片查看器", className: "lg-view" + (metaOpen ? " details" : "") + (immersive ? " immersive" : "") },
          h(
            "div",
            { className: "lg-vbar" },
            button("返回图库", symbol("M15 5l-7 7 7 7"), () => openAt(null)),
            h("div",{className:"view-index"},
              h("span",{className:"lg-idx","aria-live":"polite"},activeIndex+1+" / "+items.length),
              h("span",{className:"lg-resolution"},preview && preview.full
                ? preview.width+" × "+preview.height : imageState==="error"?"等待重连":progress?progress+"%":"载入原图")),
            button(
              zoom.k === 1 ? "放大" : "适应屏幕",
              symbol(
                zoom.k === 1
                  ? "M3 10V4h6m6 0h6v6m0 4v6h-6M9 20H3v-6"
                  : "M9 4v6H3m18 0h-6V4M3 14h6v6m6 0v-6h6",
              ),
              toggleZoom,
              "lg-fit",
            ),
            button("保存原图", symbol(glyphs.save), saveOriginal),
            button(
              "移到回收目录",
              symbol(glyphs.trash),
              () => {
                setMessage("");
                setConfirming(true);
              },
              "danger",
            ),
          ),
          h(
            "div",
            {
              className: "lg-stage",
              ref: stageRef,
              onTouchStart: touchStart,
              onTouchMove: touchMove,
              onTouchEnd: touchEnd,
              onTouchCancel: () => {
                gesture.current = null;
              },
              tabIndex:0,
              "aria-label":immersive?"显示操作栏":"轻触隐藏操作栏，双击缩放",
              onKeyDown:e=>{
                if (e.target===e.currentTarget && ["Enter"," "].includes(e.key)) {
                  e.preventDefault();
                  if (metaOpen) setMetaOpen(false); else setImmersive(v=>!v);
                }
              },
              onDoubleClick: toggleZoom,
              onClick: () => {
                if (metaOpen) setMetaOpen(false);
                else setImmersive(v=>!v);
              },
            },
            viewSrc
              ? h("img", {
                  key: active,
                  src: viewSrc,
                  alt: "第 " + (activeIndex + 1) + " 张图片" + (preview && preview.full ? "，原图" : "，预览"),
                  draggable: false,
                  style: { transform: "translate(" + zoom.x + "px," + zoom.y + "px) scale(" + zoom.k + ")" },
                })
              : null,
            saveMessage
              ? h("div", { role: "status", className: "lg-progress" }, saveMessage)
              : imageState !== "idle" &&
                  h(
                    "div",
                    { role: "status", className: "lg-progress" + (imageState === "error" ? " failure" : "") },
                    imageState === "error"
                      ? button(
                          "重新载入图片",
                          syncing
                            ? "正在检查连接…"
                            : device && device.batch
                              ? (progress > 0 && progress < 100 ? progress + "% · " : "") +
                                "等待重连 · 点按重试"
                              : "未能读取原图 · 重试",
                          (e) => {
                            e.stopPropagation();
                            setViewRetry((n) => n + 1);
                          },
                        )
                      : imageState === "loading"
                        ? h(
                            React.Fragment,
                            null,
                            h("span", { className: "lg-spinner" }),
                            progress > 0
                              ? "正在加载原图 " + progress + "%"
                              : preview
                                ? "预览 · 正在加载原图"
                                : "正在加载原图",
                          )
                        : "已显示原图",
                  ),
          ),
          h(
            "div",
            { className: "lg-meta" + (metaOpen ? " open" : "") + (level===2?" expanded":""),key:active },
            metaOpen && h("button",{className:"sheet-grip","aria-expanded":level===2,"aria-controls":"parameters",
              "aria-label":level===2?"缩回半屏":"展开参数面板",
              onPointerDown:dragStart,onPointerMove:dragMove,onPointerUp:dragEnd,onPointerCancel:dragEnd,
              onLostPointerCapture:dragEnd,
              onKeyDown:e=>{if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();setLevel(e.key==="ArrowUp"?2:level-1)}},
              onClick:e=>{if(!e.detail||!suppressClick.current)setLevel(level===2?1:2);suppressClick.current=false}},
              h("i",{"aria-hidden":true}),level===2?"下滑收起":"上滑展开"),
            h(
              "div",
              { className: "lg-tools" },
              button("上一张", symbol("M15 5l-7 7 7 7"), () => step(-1)),
              h(
                "button",
                {
                  type: "button",
                  className: "accent",
                  "aria-label": "生成参数",
                  "aria-expanded": metaOpen,
                  "aria-controls":metaOpen?"parameters":undefined,
                  onClick: () => setMetaOpen(!metaOpen),
                },
                metaOpen ? "收起参数" : "生成参数",
                symbol("M6 15l6-6 6 6"),
              ),
              button("下一张", symbol("M9 5l7 7-7 7"), () => step(1)),
            ),
            metaOpen &&
              h(
                "div",
                { className:"lg-info", id:"parameters", role:"region","aria-label":"图片生成参数",key:active },
                h("div",{className:"lg-caption"},
                  h("span",null,new Date(items[activeIndex].mtime*1000).toLocaleString("zh-CN")),
                  job && Object.keys(job).length>0 && button("复制参数",copied||"复制参数",copyAll)),
                jobError ? button("重试参数","读取失败，点此重试",()=>setJobRetry(n=>n+1))
                  : !job ? h("span",{role:"status"},"正在读取生成参数…")
                  : !Object.keys(job).length ? "未找到生成参数" : null,
                job && job.prompt && h("section",{className:"prompt-block"},
                  h("div",{className:"prompt-head"},h("h3",null,"提示词"),
                    button("复制提示词",copied||"复制",()=>copyAll(true),"copy-prompt")),h("p",null,String(job.prompt)),
                  !drawing && button("用此提示词生图","用此提示词生图",()=>{
                    reuse({prompt:String(job.prompt),negative:job.negative_prompt,seed:job.seed});
                    openAt(null);go(1);
                  },"tonal reuse")),
                job && job.negative_prompt && h("details",null,
                  h("summary",null,"负面提示词"),h("p",null,String(job.negative_prompt))),
                kv.length>0 && h("details",null,h("summary",null,"尺寸与采样"),
                  h("div",{className:"lg-facts"},kv)),
                job && Array.isArray(job.lora_names) && job.lora_names.length>0 &&
                  h("details",null,h("summary",null,"LoRA · "+job.lora_names.length),
                    h("ol",{className:"lora-list"},...job.lora_names.map((name,i)=>h("li",{key:i},h("span",null,String(name)))))),
              ),
          ),
        )
      : null,
    updates && h(UpdateSheet,{version:device && device.version ? "v"+device.version : "Android",initial:available,compact:updates==="offer",close:dismiss,closing}),
    appearance && h(Appearance, { theme, choose:changeTheme, close:dismiss, closing }),
    connecting &&
      h(
        "div",
        { className: "lg-scrim" + (closing ? " closing" : "") },
        h(
          "div",
          { className: "lg-dialog", role: "dialog", "aria-modal":true, "aria-label": title, "aria-describedby":"pairHint", "aria-busy":busy },
          h("div",{className:"dialog-badge"},symbol(icons.link)),
          h("h3", null, title),
          revoke
            ? h("p", {id:"pairHint"}, "将移除此设备上的配对、缩略图和离线原图。电脑和已导出的文件不受影响。")
            : h(
                React.Fragment,
                null,
                h(
                  "p",
                  {id:"pairHint"},
                  device && device.paired
                    ? "更换电脑后会清除旧缓存和本次生图记录。继续使用当前电脑无需重复输入。"
                    : "在电脑端启用跨网，等待就绪后粘贴配对码。请勿分享给他人。",
                ),
                h("input", {
                  type: "password",
                  value: code,
                  onChange: (e) => setCode(e.target.value),
                  placeholder: "32 位配对码",
                  autoComplete: "off",
                  spellCheck: false,
                  maxLength: 80,
                  "aria-label": "配对码",
                  "aria-invalid":!!message, "aria-describedby":"pairHint",
                }),
                button(
                  "连接并保存",
                  busy ? "正在连接…" : device && device.paired ? "确认更换" : "连接并保存",
                  () => !busy && !closing && pair("/pair"),
                  "lg-save",
                ),
              ),
          message && h("p", { role: "alert" }, message),
          h(
            "div",
            { className: "acts" },
            device &&
              device.paired &&
              button(
                revoke ? "确认解除" : "解除配对",
                revoke ? "确认解除" : "解除配对",
                () => !busy && !closing && (revoke ? pair("/disconnect") : setRevoke(true)),
                "danger",
              ),
            button("关闭", "关闭", dismiss),
          ),
        ),
      ),
    confirming &&
      h(
        "div",
        { className: "lg-scrim" + (closing ? " closing" : "") },
        h(
          "div",
          { className: "lg-dialog", role: "dialog", "aria-modal":true, "aria-label":"移到回收目录", "aria-describedby":"trashWarning", "aria-busy":busy },
          h("div",{className:"dialog-badge danger"},symbol(glyphs.trash)),
          h("h3", null, "移到回收目录？"),
          h("p", {id:"trashWarning"}, "这张原图会从电脑的图库移到回收目录，可在电脑上恢复。"),
          message && h("p", {role:"alert"}, message),
          h(
            "div",
            { className: "acts" },
            button("取消", "取消", dismiss),
            button("确认移走", busy ? "移动中…" : "确认移走", () => !busy && !closing && doDelete(), "danger"),
          ),
        ),
      ),
  );
}

ReactDOM.createRoot(document.getElementById("app")).render(h(PanelShell));

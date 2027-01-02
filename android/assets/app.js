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
  // The native reference picker owns one in-memory image token, shared by
  // both chat engines and quick optimization. Never replace a referenced
  // payload while an earlier send is still in flight or unconfirmed.
  if((path==="/prompt/choose-image"||path==="/prompt/clear-image")&&pendingDesktopPhoto())
    return Promise.reject(Error("待确认的参考图已保留，请在原会话核对后结束待确认。"));
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const cancel = () => {
      Phone.cancel(id);
      window.reply(id, "请求已停止");
    };
    if (signal && signal.aborted) return reject(Error("已停止"));
    signal && signal.addEventListener("abort", cancel, { once: true });
    const timer = (progress && path!=="/chat") || delta || path === "/storage/choose" || path.startsWith("/prompt/choose-") ? null : setTimeout(cancel, path === "/device" ? 30000 : 155000);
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
// The application root is independent of transient overlays. Android
// adjustResize and edge-to-edge IME padding shrink the actual WebView, so
// bottom:0 by itself would lift the navigation bar above the keyboard.
// Hide mobile navigation while occluded and give that space to the editor.
(function installNavigationViewport(){
  let lastWidth=0,baseHeight=0,hidden=false,releaseTimer=0;
  function editable(){
    const el=document.activeElement;
    return !!(el&&!el.disabled&&!el.readOnly&&(el.isContentEditable||
      el.matches('textarea,input[type="text"],input[type="password"],input[type="search"],input[type="email"],input[type="url"],input[type="tel"],input[type="number"],input:not([type])')));
  }
  function nativeOcclusion(){
    try{
      const value=window.Phone?.imeBottomOccluded?.();
      return value===0||value===1?value:-1;
    }catch{return -1;}
  }
  function update(release=false){
    const width=window.innerWidth,height=window.innerHeight;
    if(!width||!height)return;
    const changedWidth=Math.abs(width-lastWidth)>2;
    if(changedWidth||!baseHeight){lastWidth=width;baseHeight=height;}
    const native=nativeOcclusion(),editing=editable(),vv=window.visualViewport;
    const unzoomed=vv&&Math.abs(vv.scale-1)<.02;
    const visualGap=unzoomed?Math.max(0,height-vv.height):0;
    const bottom=unzoomed?Math.min(height,Math.max(0,vv.offsetTop)+vv.height):height;
    const visualIme=visualGap>20&&(editing||hidden||native===1);
    const resizedGap=Math.max(0,baseHeight-height);
    // On Android 10/older WebViews the native IME inset is unavailable.
    // A focused editor plus vertical-only shrinking identifies the same
    // condition. Ordinary resize, orientation and pinch-zoom are not IME.
    let obscured=native===1||visualIme||native<0&&!changedWidth&&(editing||hidden)&&resizedGap>4;
    // A native closing notification can precede the final resize. On the
    // older fallback, once editing truly ends there may instead be a
    // permanent shorter split window. Allow a bounded blur settle only if
    // the visual viewport no longer shows IME overlap; otherwise retain the
    // hidden bar until the occlusion actually clears.
    const settling=hidden&&!changedWidth&&!visualIme&&
      (native===0&&resizedGap>12||native<0&&!editing&&resizedGap>4);
    if(settling){
      obscured=!release;
      if(!release&&!releaseTimer)releaseTimer=setTimeout(()=>{
        releaseTimer=0;update(true)
      },native===0?350:550);
    }else if(releaseTimer){
      clearTimeout(releaseTimer);releaseTimer=0;
    }
    // Rotate/re-window while not editing: start a fresh baseline.
    if(!obscured&&(!editing||native===0||changedWidth||height>baseHeight))baseHeight=height;
    if(obscured!==hidden){
      hidden=obscured;
      rootUI.dataset.imeOccluded=String(obscured);
    }
    const resized=obscured&&(resizedGap>1||visualGap>1||changedWidth);
    if(rootUI.dataset.imeResized!==String(resized))rootUI.dataset.imeResized=String(resized);
    // Most Android WebViews resize their layout viewport. If only the visual
    // viewport shrinks instead, stop the pane at its actual visible bottom.
    const limit=obscured&&bottom<height-1?Math.floor(bottom)+"px":"";
    if(rootUI.style.getPropertyValue("--ime-visible-height")!==limit){
      if(limit)rootUI.style.setProperty("--ime-visible-height",limit);
      else rootUI.style.removeProperty("--ime-visible-height");
    }
  }
  window.imeOcclusionChanged=()=>update();
  for(const type of ["resize","orientationchange","foreground","pageshow"])
    window.addEventListener(type,()=>update(),{passive:true});
  for(const type of ["resize","scroll"])window.visualViewport?.addEventListener(type,()=>update(),{passive:true});
  document.addEventListener("focusin",()=>update(),true);
  document.addEventListener("focusout",()=>requestAnimationFrame(()=>update()),true);
  update();
})();
// Transient input feedback has one owner. Never let the next page inherit it.
let pressed=null;
function clearPress(){
  if (!pressed) return;
  const {el}=pressed;
  pressed=null;
  el.classList.remove("lg-push");
  for(const property of ["--x","--y","--wave"]) el.style.removeProperty(property);
}
window.releaseFeedback=clearPress;
document.addEventListener("pointerdown",e=>{
  rootUI.dataset.input=e.pointerType==="mouse"?"mouse":"touch";
  clearPress();
},true);
// Touch capture keeps targeting the original control even outside its bounds.
// Reuse the down-event geometry so moving a finger never forces layout.
window.addEventListener("pointermove",e=>{
  if(!pressed||pressed.id!==e.pointerId)return;
  const {box}=pressed;
  if(!e.buttons||e.clientX<box.left-8||e.clientX>box.right+8||e.clientY<box.top-8||e.clientY>box.bottom+8)
    clearPress();
},{capture:true,passive:true});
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
function InstallNow({offer,compact,close,beginInstall}) {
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
    // A passive config read would advance the attempt token and leave the
    // current download stuck at "verifying" after returning from Settings.
    const resume=()=>{if(submitted.current&&!task.current)refresh()};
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
    const release=beginInstall(attempt);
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
    finally{task.current=null;release()}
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
function UpdateSheet({version, initial, close, closing, compact, lookup, holdOffer}) {
  const [installing,setInstalling]=useState(false);
  function beginInstall(attempt){
    const release=holdOffer(attempt);
    setInstalling(true);
    return ()=>{release();setInstalling(false)};
  }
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
    if (controller.current || closing || installing) return;
    controller.current=new AbortController();
    setResult({state:"busy"});
    setFailure("");
    showToast("正在检查更新…","pending","update-check");
    try {
      const data=await lookup(controller.current,true);
      setResult(data);
      showToast(data.state==="new"?"发现新版本 "+data.version:data.state==="current"?"暂未发现新版本":"暂无可用发布","ok","update-check");
    } catch(e) {
      if(controller.current.signal.aborted)return;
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
      h(InstallNow,{key:result.code,beginInstall,offer:result,compact:true,close})));
  const logs=[
    ["v0.7.3","图文传输与下载反馈","发送即时反馈，优化图文上传与离线补齐；修复底部导航浮动。"],
    ["v0.7.2","离线保全与响应优化","保留待核验旧图，新增主动批量离线缓存，优化缩略图、生图状态和线路刷新。"],
    ["v0.7.1","会话与预览优化","会话列表对齐电脑端，顶部操作和图库查看过渡更流畅。"],
    ["v0.7.0","可信设备远控","电脑端一次明确授权后可在手机端选择原生会话、新建和切换模型；保留电脑端原生审批。"],
    ["v0.6.6","更新、远控与离线图库","手动检查补查原始清单，原生远控断线后恢复同一会话，已替换的旧图不再沿用。"],
    ["v0.6.5","失效历史结果收纳","已完成但原图不可用的历史任务结束等待，默认折叠。"],
    ["v0.6.4","长任务、原生会话及输入法修正","修复消息关联和微信输入法；新增原生上下文继承，电脑 DSH 纯远控。"],
    ["v0.6.3","电脑会话与更新可靠性","新建真实电脑会话、选择模型、同步电脑原生交付图片。比较更新源并延后前台自动安装。"],
    ["v0.6.2","独立生图结果与参数兼容","电脑 DSH 对话和生图结果分栏，加载预览使用简洁动效。修复多保存节点、重新编码和放大工作流中历史图的提示词与生成参数读取。需同步更新电脑插件。"],
    ["v0.6.1","电脑原生会话与批量生图","手机原样收发电脑 DSH 会话；可选本机工具支持同轮多图及工作流实际配置核验。真实进度、授权结果、完整生成提示词和断线恢复；工具记录折叠及微信输入法兼容。"],
    ["v0.6.0","双引擎对话工作台","API 直连多轮对话、加密历史、流式输出、图文参考；电脑 DSH 明确授权会话联动，复制、编辑和用于生图；改进 API 错误诊断。"],
    ["v0.5.5","尺寸控制与下载加速","支持基础宽高、常用画幅、一键清空和折叠负面提示词。下载进度与镜像回退，API 入口去重。"],
    ["v0.5.4","AI 提示词优化","支持自定义多模态 API、Markdown 总纲、三种输入方式与结果确认。"],
    ["v0.5.3.1","精简更新提醒","支持前台直接更新，授权与安装确认分开处理。"],
    ["v0.5.3","长提示词与分片续传","修复断网重启后部分已缓存原图白屏。电脑插件支持 1 MiB 任务、负面提示词和节点进度。修复生图原图保存，仅看图详情限制截屏和录屏。修复触控跳转残影。"],
    ["v0.5.2","新版图标、可拖动参数面板与工作流发现","改善主题与点击反馈。支持完整编辑和复制长提示词，自动读取电脑已授权的工作流。"],
    ["v0.5.1","独立图库与生图","支持加密配对、离线原图、预览与参数并行加载、导出目录和更新检测。"]
  ];
  const currentNotes={
    "v0.7.3":["发送后输入框立即恢复，未确认图文消息单独显示状态。","优化参考图分片上传，兼容旧版电脑插件。","批量补齐主动为当前查看和发送操作让路，显示实际校验下载量及速度。","修复底部导航随键盘和布局上浮，保留原生 DSH 远控与缓存。"],
    "v0.7.2":["异常图库列表或图片版本变化时保留旧加密缓存，准确匹配并通过校验后才恢复。","新增用户主动发起的前台批量离线缓存；支持暂停、恢复和取消，检查网络、图像身份与空间。","区分已保存、已验证、损坏及暂不可核验的缓存；优化离线缩略图。","生图状态更快同步，已经认证的有效线路续期不阻塞操作。","保留原签名、原生 DSH 权限和工作流；未恢复的旧图片不计为已恢复。"],
    "v0.7.1":["会话目录不再混入电脑端隐藏的空白会话。","优化历史、模型和新会话弹层，点击后即时响应。","图库查看器从缩略图自然过渡，支持减少动效。"],
    "v0.7.0":["通过电脑确认的设备身份连接 DSH，可在手机选择会话或新建独立对话。","显示原生会话标题及状态，模型与历史按会话区分。","电脑端保留原生工具权限及审批；可撤销设备授权。"],
    "v0.6.6":["手动检查更新会核对原始清单，恢复网络后可继续查看图片参数。","电脑 DSH 断线后重连同一会话，未收到确认时不会自动重发。","改进长草稿输入、离线图替换检查和自动安装选项的无障碍操作。"],
    "v0.6.5":["历史生图已完成但原图被删除、移动或替换时，不再无限等待。","默认收纳失效记录，允许查看或隐藏，不删除原图、聊天和任务历史。","电脑 DSH 仍为纯远控，独立生图不受影响。"],
    "v0.6.4":["修复 DSH 长任务生图消息关联和任务恢复。","电脑 DSH 原样中继，不注入生图工具，不改变原有插件与渠道。","新增原生会话分支，明确选择继承上下文或新建空会话。","优化微信输入法重新进入会话时的输入连接。"],
    "v0.6.3":["电脑 DSH 新建真实会话并选择已授权模型。","同步电脑会话实际交付的图库图片。","比较更新清单，防止旧缓存误判；自动安装在退到后台后进行。"],
    "v0.6.2":["独立生图结果栏目，切换保留草稿。","优化采样卡片、清空按钮和预览加载。","修复历史原图多保存节点生成参数缺失。"],
    "v0.6.1":["原生电脑 DSH 远控、工具过程折叠。","可选批量本机任务、真实进度及完整提示词。","优化输入法、短屏布局及断线恢复。"]
  };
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
          h("button",{className:"check-now","aria-label":"检查更新","aria-disabled":!!checking||installing,onClick:check},
            symbol(glyphs.refresh),checking?"检查中":"检查更新")),
        h("div",{role:"status","aria-live":"polite",className:"update-status"},
          result && h("strong",null,checking?"正在检查…":newer?"发现新版本"+(result.version?" · "+result.version:""):
              result.state==="current"?"暂未发现新版本":"暂无可用的 Android 发布"),
          !result && !failure && h("span",null,"随时检查 GitHub 最新版本"),
          config.message && h("p",null,config.message)),
        failure && h("p",{role:"alert"},failure),
        newer && h("div",{className:"available-notes"},
          h("ul",null,...updateItems(result.notes).map((item,i)=>h("li",{key:i},item))),
          h(InstallNow,{key:result.code,beginInstall,offer:result}),
          button("查看发布页",["查看发布页",symbol(glyphs.external)],
            ()=>request("/releases").catch(e=>setFailure(e.message)),"release-link"))),
      h("div",{className:"version-log"},
        h("div",{className:"version-log-head"},h("h3",null,"本次更新")),
        h("ul",null,...(currentNotes[version]||logs.find(row=>row[0]===version)?.[2].split("。").filter(Boolean)||["当前版本的更新记录请查看历史更新。"]).map((line,i)=>h("li",{key:i},line)))) ,
      h("div",{className:"more-updates"},
        h("button",{className:"disclosure-row","aria-expanded":showOptions,"aria-controls":"updateOptions",onClick:()=>setShowOptions(!showOptions)},
          productIcon("sliders"),h("span",{className:"more-title"},"更新设置",h("small",null,(config.auto?"自动安装开启":"自动安装关闭")+" · "+(config.notify?"通知已允许":"通知未开启"))),symbol(glyphs.arrow)),
        // Mount expanded controls as a fresh named region. Some WebViews
        // retain a collapsed accessibility subtree when only hidden changes.
        h("div",{id:"updateOptions",hidden:!showOptions,role:"region","aria-label":"更新选项"},
          showOptions&&h(React.Fragment,null,
          h("div",{className:"update-controls"},
            h("label",{className:"auto-setting","data-on":!!config.auto},
              h("input",{type:"checkbox",className:"auto-update","aria-label":"自动安装更新",
                "aria-describedby":"autoHint",checked:!!config.auto,disabled:authorizing,
                onChange:()=>preferences(config.auto?"/update/disable":"/update/enable")}),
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
          detail("help","检查与安装说明","打开或返回应用时对比 GitHub 和备用镜像。手动检查未发现新版时还会核对原始清单。重试后台调度只会重新注册系统任务，不会重复下载。下载自动回退，校验原签名后才会安装。后台任务约每 6 小时一次，执行时间由系统和网络决定。通知需单独授权。自动安装仅接受同包名、同签名的更高版本，可能需要系统确认。手动安装时请核对来源并保留旧应用。"))),
        h("button",{className:"disclosure-row","aria-expanded":showHistory,"aria-controls":"updateHistory",onClick:()=>setShowHistory(!showHistory)},
          productIcon("history"),h("span",{className:"more-title"},"历史更新",h("small",null,"查看此前版本的更新内容")),symbol(glyphs.arrow)),
        h("div",{id:"updateHistory",hidden:!showHistory,role:"region","aria-label":"历史版本"},
          showHistory&&logs.slice(1).map(([label,summary,text])=>detail(label.replace(/\./g,""),label,text,summary))))));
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
        productIcon("folder-open"),
        h("span",{className:"row-title"},"保存位置",
          h("small",{id:"folderValue"},state ? state.label : failed ? "暂时无法读取" : "正在读取…")),
        h("span",{className:"choose-text"},working==="/storage/choose"?"选择中…":"更改"),symbol(glyphs.arrow)),
      h("p",{id:"folderHint"},"图库和生图的原图都存到这里。更改位置只影响之后的保存，不移动旧文件和离线缓存。"),
      state && state.custom && h("button",{className:"reset-folder",disabled:!!working,
          onClick:()=>run("/storage/default")},productIcon("rotate-ccw"),"恢复默认位置"),
      !failed && !working && notice && h("p",{className:"feedback",role:"status"},notice),
      (failed || state && state.warning) && h("p",{className:"feedback danger",role:"alert"},failed || state.warning)
    ),
    h("h2",{className:"group-heading"},"关于"),
    h("article",{className:"preferences"},
      h("button",{className:"row updates-row","aria-label":"版本与更新","aria-haspopup":"dialog",
        "aria-describedby":"versionLabel",onClick:openUpdates},
        productIcon("download"),h("span",{className:"row-title"},"版本与更新",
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
const offlineBatchStates=new Set(["idle","running","paused","complete","cancelled","failed"]);
const offlineBatchReasons={
  scanning:"正在核对电脑图库…",
  waiting:"正在连接电脑或等待下一个数据分片…",
  priority:"正在优先处理查看原图或发送消息，稍后自动继续。",
  transferring:"正在下载并校验数据分片。",
  user:"已暂停，可随时继续。",
  network:"连接暂不可用，请联网后继续。",
  metered:"当前网络按流量计费。连接 Wi-Fi，或明确允许移动数据后继续。",
  storage:"手机存储空间不足，请释放空间后继续。",
  changed:"电脑图库内容已变化，本批已结束。重新核对后可手动开始新批。",
  background:"应用进入后台，已暂停。在此手动继续。",
  error:"本批未能完成，请检查连接与存储后再试。",
  cancelled:"已取消补齐，已保存的原图和分片保留。"
};
function parseOfflineBatch(value){
  if(!value||!offlineBatchStates.has(value.state)||!Number.isSafeInteger(value.total)||value.total<0||
      !Number.isSafeInteger(value.done)||value.done<0||value.done>value.total)throw Error("无法读取任务状态");
  const missingBytes=Number.isSafeInteger(value.missingBytes)&&value.missingBytes>=0?value.missingBytes:0;
  const validBytes=Number.isSafeInteger(value.totalBytes)&&value.totalBytes>0&&
    Number.isSafeInteger(value.receivedBytes)&&value.receivedBytes>=0&&value.receivedBytes<=value.totalBytes;
  return {state:value.state,total:value.total,done:value.done,remaining:value.total-value.done,missingBytes,
    totalBytes:validBytes?value.totalBytes:0,receivedBytes:validBytes?value.receivedBytes:0,
    speedBps:Number.isFinite(value.speedBps)&&value.speedBps>0?value.speedBps:0,
    metered:value.metered===true,allowMobile:value.allowMobile===true,
    reason:typeof value.reason==="string"&&Object.prototype.hasOwnProperty.call(offlineBatchReasons,value.reason)?value.reason:""};
}
function offlineBatchSize(bytes){
  return bytes>=1073741824?(bytes/1073741824).toFixed(1)+" GiB":bytes>=1048576?Math.ceil(bytes/1048576)+" MiB":Math.ceil(bytes/1024)+" KiB";
}
function offlineBatchAmount(bytes){
  if(bytes>=1073741824)return (bytes/1073741824).toFixed(2)+" GiB";
  if(bytes>=1048576)return (bytes/1048576).toFixed(1)+" MiB";
  if(bytes>=1024)return (bytes/1024).toFixed(bytes<10240?1:0)+" KiB";
  return Math.round(bytes)+" B";
}
function OfflineBatch({count,saved,onCacheProgress,onSheet}){
  const [opened,setOpened]=useState(false),[state,setState]=useState(null),[mobile,setMobile]=useState(false);
  const [busy,setBusy]=useState(false),[blocked,setBlocked]=useState(false),[notice,setNotice]=useState("");
  const owner=useRef(null),cacheCallback=useRef(onCacheProgress),sheetCallback=useRef(onSheet),savedNow=useRef(saved);
  cacheCallback.current=onCacheProgress;sheetCallback.current=onSheet;savedNow.current=saved;
  function openSheet(){
    if(owner.current)return;
    clearPress();setState(null);setMobile(false);setBusy(false);setBlocked(false);setNotice("");
    sheetCallback.current?.(true);setOpened(true);
  }
  function closeSheet(){
    const scope=owner.current;
    if(scope){scope.alive=false;scope.stopRead();scope.command?.abort();owner.current=null}
    clearPress();sheetCallback.current?.(false);setOpened(false);
  }
  React.useLayoutEffect(()=>{
    if(!opened)return;
    const scope={alive:true,read:null,command:null,timer:null,frame:0,failures:0,blocked:false,state:null,lastDone:savedNow.current};
    owner.current=scope;
    const valid=()=>scope.alive&&owner.current===scope;
    scope.valid=valid;
    scope.stopRead=()=>{
      clearTimeout(scope.timer);scope.timer=null;cancelAnimationFrame(scope.frame);
      const read=scope.read;scope.read=null;read?.abort();
    };
    const schedule=ms=>{
      clearTimeout(scope.timer);
      if(valid()&&!document.hidden&&!scope.command)scope.timer=setTimeout(scope.readNow,ms);
    };
    scope.apply=value=>{
      const next=parseOfflineBatch(value),previous=scope.state;
      scope.state=next;scope.blocked=false;scope.failures=0;
      setState(next);setBlocked(false);setNotice("");
      // Refresh the local index only when a full original is finished, not
      // when individual verified byte counters change.
      if(next.total>0&&next.done!==scope.lastDone){
        scope.lastDone=next.done;cacheCallback.current?.();
      }
      if(!previous||previous.state!==next.state&&(["complete","cancelled","failed","idle","paused"].includes(next.state))){
        setMobile(["running","paused"].includes(next.state)&&next.allowMobile);
      }
      if(next.state==="running")schedule(1300);
    };
    scope.readNow=async()=>{
      clearTimeout(scope.timer);scope.timer=null;cancelAnimationFrame(scope.frame);
      if(!valid()||document.hidden||scope.read||scope.command)return;
      const controller=scope.read=new AbortController();
      try{
        const value=await request("/offline-batch",{signal:controller.signal,data:{op:"status"}});
        if(valid()&&!controller.signal.aborted&&scope.read===controller)scope.apply(value);
      }catch(e){
        if(!valid()||controller.signal.aborted||scope.read!==controller)return;
        if(scope.state?.state==="running"&&!scope.blocked&&++scope.failures<=3){
          setNotice("连接暂不可用，正在查询原任务状态…");schedule([1500,3000,6000][scope.failures-1]);
        }else{
          scope.blocked=true;setBlocked(true);setNotice("暂时无法读取任务状态，请重试。");
        }
      }finally{if(scope.read===controller)scope.read=null}
    };
    const foreground=()=>{if(document.hidden)scope.stopRead();else scope.readNow()};
    const back=()=>{closeSheet();return true};
    window.backFromOfflineBatch=back;
    window.addEventListener("foreground",foreground);
    window.addEventListener("online",foreground);
    document.addEventListener("visibilitychange",foreground);
    // Paint the bottom sheet first, then ask native for a status. Never start
    // a job simply by opening or reopening the sheet.
    scope.frame=requestAnimationFrame(()=>{if(valid())schedule(0)});
    return()=>{
      scope.alive=false;scope.stopRead();scope.command?.abort();
      if(owner.current===scope)owner.current=null;
      if(window.backFromOfflineBatch===back)delete window.backFromOfflineBatch;
      window.removeEventListener("foreground",foreground);window.removeEventListener("online",foreground);
      document.removeEventListener("visibilitychange",foreground);sheetCallback.current?.(false);
    };
  },[opened]);
  function operate(op){
    const scope=owner.current;
    if(!scope?.valid()||scope.blocked||scope.command||!scope.state||document.hidden)return;
    const kind=scope.state.state;
    if(op==="start"?!["idle","complete","cancelled","failed"].includes(kind):
        op==="pause"?kind!=="running":op==="resume"?kind!=="paused":op==="cancel"?!["running","paused"].includes(kind):true)return;
    scope.stopRead();clearPress();
    const controller=scope.command=new AbortController();setBusy(true);setNotice("");
    const data={op};if(op==="start"||op==="resume")data.mobile=mobile===true;
    request("/offline-batch",{signal:controller.signal,data}).then(value=>{
      if(!scope.valid()||controller.signal.aborted||scope.command!==controller)return;
      // Apply only the confirmed response. An uncertain mutation is never
      // replayed; the user first re-reads the native status.
      scope.command=null;scope.apply(value);setBusy(false);
      if(["start","resume"].includes(op)&&["running","paused"].includes(scope.state.state))setMobile(scope.state.allowMobile);
    }).catch(()=>{
      if(!scope.valid()||controller.signal.aborted)return;
      scope.command=null;scope.blocked=true;setBusy(false);setBlocked(true);
      setNotice("没有收到操作确认。请重新读取状态，不会自动重复操作。");
    });
  }
  const kind=state?.state,known=!!state&&state.total>0;
  const showConsent=!!state&&!blocked&&kind!=="running";
  const headline=kind==="running"?(state.reason==="scanning"?"正在核对图库":
    state.reason==="priority"?"优先处理当前操作":state.reason==="waiting"?"等待数据传输":"正在补齐离线原图"):
    kind==="paused"?"补齐已暂停":kind==="complete"?"补齐完成":kind==="cancelled"?"已取消补齐":kind==="failed"?"补齐未完成":"准备补齐";
  const byteProgress=known&&state.totalBytes>0;
  const meterMax=byteProgress?state.totalBytes:state?.total;
  const meterNow=byteProgress?state.receivedBytes:state?.done;
  const meterText=byteProgress?"本批已校验 "+offlineBatchAmount(meterNow)+" / "+offlineBatchAmount(meterMax):known?state.done+" / "+state.total+" 张已保存":"";
  return h(React.Fragment,null,
    h("button",{type:"button",className:"row offline-batch-entry","aria-label":"补齐离线原图","aria-haspopup":"dialog",onClick:openSheet},
      productIcon("folder-open"),h("span",{className:"row-title"},"补齐离线原图",h("small",null,"手动下载缺失原图")),symbol(glyphs.arrow)),
    opened&&h(ChatSheet,{title:"补齐离线原图",close:closeSheet},
      h("div",{className:"offline-batch-body"},
        !state&&!blocked&&h("div",{className:"offline-batch-loading",role:"status"},h("span",{className:"lg-spinner","aria-hidden":true}),"正在读取离线任务状态…"),
        state&&h("section",{className:"offline-batch-summary","aria-label":"离线补齐状态"},
          h("div",{className:"offline-batch-headline"},h("strong",{role:"status"},headline),
            known&&h("strong",{className:"offline-batch-number"},state.done+" / "+state.total)),
          known?h(React.Fragment,null,
            h("div",{className:"offline-batch-meter",role:"progressbar","aria-label":"离线原图保存进度","aria-valuemin":0,"aria-valuemax":meterMax,"aria-valuenow":meterNow,"aria-valuetext":meterText},
              h("i",{style:{transform:"scaleX("+meterNow/meterMax+")"}})),
            byteProgress&&h("div",{className:"offline-batch-byte-line"},h("small",null,meterText),
              kind==="running"&&state.reason==="transferring"&&state.speedBps>0&&h("small",null,offlineBatchAmount(state.speedBps)+"/s")),
            h("small",null,state.remaining+" 张待补齐",state.missingBytes>0?" · 预计需空间 "+offlineBatchSize(state.missingBytes):"")):
            h("small",null,"当前已离线 "+saved+" / "+count+" 张 · 约 "+Math.max(0,count-saved)+" 张待补齐",
              state.missingBytes>0?" · 预计需空间 "+offlineBatchSize(state.missingBytes):"",
              kind==="running"?" · 正在核对":" · 开始后核对电脑图库"),
          state.reason&&state.reason!=="scanning"&&state.reason!=="transferring"&&h("p",{className:"offline-batch-reason"},offlineBatchReasons[state.reason]),
          state.metered&&!mobile&&kind!=="running"&&state.reason!=="metered"&&h("small",null,"当前网络按流量计费，未授权移动数据时不会下载。"),
          kind==="running"&&h("small",null,state.allowMobile?"本批已允许移动数据":"本批不使用计费网络")),
        showConsent&&h("button",{type:"button",className:"offline-batch-switch",role:"switch","aria-label":"允许使用移动数据","aria-checked":mobile,disabled:busy,onClick:()=>setMobile(!mobile)},
          h("span",null,"允许使用移动数据",h("small",null,"默认关闭，建议使用 Wi-Fi。")),h("span",{className:"track","aria-hidden":true},h("i",null,symbol(glyphs.check)))),
        h("p",{className:"offline-batch-help"},"只补齐当前配对图库的缺失原图。暂停或取消不会删除已下载的原图或分片。"),
        notice&&h("p",{className:"offline-batch-reason",role:"status"},notice),
        busy&&h("p",{className:"offline-batch-loading",role:"status"},h("span",{className:"lg-spinner","aria-hidden":true}),"正在确认操作…"),
        h("div",{className:"offline-batch-actions"},
          blocked?h("button",{type:"button",className:"tonal",onClick:()=>owner.current?.readNow()},"重新读取状态"):
          state&&(kind==="running"?h(React.Fragment,null,
            h("button",{type:"button",className:"tonal",disabled:busy,onClick:()=>operate("cancel")},"取消补齐"),
            h("button",{type:"button",className:"filled",disabled:busy,onClick:()=>operate("pause")},"暂停")):
          kind==="paused"?h(React.Fragment,null,
            h("button",{type:"button",className:"tonal",disabled:busy,onClick:()=>operate("cancel")},"取消补齐"),
            h("button",{type:"button",className:"filled",disabled:busy,onClick:()=>operate("resume")},"继续补齐")):
          h("button",{type:"button",className:"filled",disabled:busy,onClick:()=>operate("start")},"开始补齐"))))));
}
function Devices({ device, settings, status, count, saved, heldCache, prefetch, toggle, theme, openTheme, openUpdates, refresh, onCacheProgress, onOfflineSheet }) {
  const paired = device && device.paired;
  const cacheHints=paired&&heldCache?[heldCache.held>0?"另保留 "+heldCache.held+" 项旧图缓存，当前不可访问":null,
    heldCache.unindexed>0?"另有 "+heldCache.unindexed+" 项未索引缓存，暂无法核验":null].filter(Boolean):[];
  return h("div", {className:"page devices"},
    h("h1", null, "设备"),
    h("article", {className:"connection"+(paired?"":" disconnected")},
      h("div", {className:"device-summary"},
        h("div", {className:"avatar"}, productIcon("monitor")),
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
        productIcon("palette"), h("span", {className:"row-title"}, "外观"),
        h("span", {id:"themeValue"}, theme), symbol(glyphs.arrow)),
      h("button", {className:"row", role:"switch", "aria-label":"相邻原图预取",
          "aria-describedby":"preloadHint", "aria-checked":prefetch, onClick:toggle},
        productIcon("layers"),
        h("span", {className:"row-title"}, "相邻原图预取",
          h("small", {id:"preloadHint",key:String(prefetch),className:"prefetch-detail","aria-live":"polite"},
            prefetch ? "预取前后各两张，会使用移动数据。" : "只载入当前原图，节省流量。")),
        h("span", {className:"track","aria-hidden":true}, h("i",null,symbol(glyphs.check)))),
      h("div", {className:"row"},
        productIcon("cloud-download"),
        h("div", {className:"row-title"}, "离线原图",
          h("small",null,"解除配对会清除缓存，已导出的图片会保留。"),
          cacheHints.length>0&&h("small",{className:"offline-cache-note"},cacheHints.join("；")+"。")),
        h("strong",{className:"offline-total","aria-label":"已离线 "+saved+" 张，共 "+count+" 张"},saved+" / "+count)),
      paired&&h(OfflineBatch,{count,saved,onCacheProgress,onSheet:onOfflineSheet})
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
// Avoid plaintext persistence in localStorage. Each confirmed device and native
// session owns its own in-process draft and lost-response receipt.
const desktopDrafts=new Map(), desktopReceipts=new Map();
function remoteDraftKey(r){
  return r?.available&&r?.session?
    (r.deviceMode?"device:"+(r.deviceFingerprint||"")+":"+r.session:"legacy:"+r.session+":"+r.grant):null;
}
function sessionRequest(r){
  return r?.deviceMode?{session:r.session,grant:r.grant}:{grant:r?.grant};
}
function newChatTask(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");}
function clearDesktopDrafts(){desktopDrafts.clear();desktopReceipts.clear();}
function pendingDesktopPhoto(){
  return [...desktopReceipts.values()].some(r=>r.token&&r.phase!=="accepted");
}
function pendingScope(record,r){
  return !!(record&&r?.available&&record.key===remoteDraftKey(r)&&record.grant===r.grant);
}
// A matching history row is presentation reconciliation, never proof that a
// request was delivered. Only the exact submit response or task receipt is proof.
function receivedChatRow(record,rows){
  return rows.some(m=>m.role==="user"&&Number.isSafeInteger(m.id)&&m.id>record.cursor&&
    (m.text===record.text.slice(0,130000)||m.text===""&&!record.text.trim())&&!!m.hasImage===!!record.token);
}
function nextSendFrame(){
  return new Promise(resolve=>{
    let frame,timer,finished=false;
    const done=()=>{if(finished)return;finished=true;cancelAnimationFrame(frame);clearTimeout(timer);resolve()};
    frame=requestAnimationFrame(()=>setTimeout(done,0));
    // An intentional send must also continue if the app goes to background
    // before the browser's first paint.
    timer=setTimeout(done,80);
  });
}
function rememberDesktop(map,key,value){
  if(!key)return;
  map.delete(key);
  if(value){
    map.set(key,value);
    while(map.size>50){
      // The singleton native image token must remain protected until its
      // uncertain message is explicitly resolved; evict older text receipts.
      const oldest=map===desktopReceipts?[...map].find(([,r])=>!r.token||r.phase==="accepted")?.[0]:map.keys().next().value;
      if(!oldest)break;
      map.delete(oldest);
    }
  }
}
let apiChatSelection; // undefined: first visit; null: intentionally new conversation
// Lucian UX/UI Prompt #028 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#028
function sizeChatDraft(node){
  if(!node||!node.isConnected)return;
  // Once the draft is scrollable, don't collapse and expand it on every edit.
  // Re-measure as soon as it might fit again, including after a paste/delete.
  if(node.style.height==="144px"&&node.style.overflowY==="auto"&&node.scrollHeight>144)return;
  const previous=node.offsetHeight;
  node.style.transition="none";node.style.height="auto";
  const natural=node.scrollHeight,need=Math.max(48,Math.min(144,natural));
  node.style.overflowY=natural>144?"auto":"hidden";
  if(Math.abs(need-previous)<2){node.style.height=need+"px";node.style.transition="";return}
  node.style.height=previous+"px";void node.offsetHeight;node.style.transition="";node.style.height=need+"px";
}
function ChatSheet({title,close,children}){
  const ref=useRef(null);
  // Open in the same committed frame, before the async management read starts.
  React.useLayoutEffect(()=>{
    const el=ref.current,previous=document.activeElement;if(!el)return;
    clearPress();el.showModal();
    return()=>{clearPress();if(el.open)el.close();if(previous?.isConnected&&!previous.disabled&&document.activeElement!==previous)previous.focus({preventScroll:true})};
  },[]);
  return h("dialog",{ref,className:"chat-sheet","aria-label":title,onCancel:e=>{e.preventDefault();close()},onClick:e=>{if(e.target===e.currentTarget)close()}},
    h("div",{className:"chat-sheet-body"},h("span",{className:"chat-sheet-handle","aria-hidden":true}),
      h("header",{className:"chat-sheet-head"},h("h2",null,title),h("button",{type:"button",className:"chat-round","aria-label":"关闭弹层",onClick:close},symbol(glyphs.close))),children));
}
function ChatBubble({text,hasImage}){
  return h("div",{className:"chat-bubble"},
    hasImage&&h("span",{className:"chat-attachment"},productIcon("image"),"参考图"),
    h("div",{className:"chat-message-text"},text));
}
// Only the three public tool events from the desktop bridge are displayable.
// A snapshot can begin mid-turn. Never infer call/result pairs or expose payloads.
function chatRows(messages,running){
  const rows=[];
  let tools=null,turn="partial";
  for(const [index,m] of messages.entries()){
    if(m.role==="user"||m.role==="assistant"){
      if(m.role==="user"){turn=m.id??index;tools=null}
      rows.push({message:m,index});
      continue;
    }
    if(m.role!=="tool"||typeof m.text!=="string")continue;
    const failed=m.text==="工具执行失败",done=m.text==="工具执行完成";
    if(!failed&&!done&&!/^正在调用工具：[\p{L}\p{N}_.:/-]{1,100}$/u.test(m.text))continue;
    if(!tools){
      tools={turn,events:[],errors:0,pending:0};
      rows.push({tools});
    }
    tools.events.push(m);
    if(failed)tools.errors++;
    if(done||failed)tools.pending=Math.max(0,tools.pending-1);
    else tools.pending++;
  }
  if(tools&&running&&tools.pending)tools.running=true;
  return rows;
}
function ChatTools({tools}){
  const [open,setOpen]=useState(false),id=React.useId(),group=useRef(null);
  React.useLayoutEffect(()=>{
    if(!open)return;
    const node=group.current,pane=node.parentElement;
    const box=node.getBoundingClientRect(),bounds=pane.getBoundingClientRect();
    // Reveal the list without scrolling the toggle out of a short viewport.
    pane.scrollTop+=Math.max(0,Math.min(box.top-bounds.top,box.bottom-bounds.bottom));
  },[open]);
  const {events,errors,running}=tools;
  const summary=[running?"正在调用工具":"工具记录",events.length+" 条",errors?errors+" 条失败":""].filter(Boolean).join(" · ");
  return h("div",{className:"chat-tools",ref:group,"data-running":!!running,"data-error":!!errors},
    h("button",{type:"button","aria-expanded":open,"aria-controls":id,onClick:()=>setOpen(!open)},
      productIcon("workflow"),h("span",{"aria-live":"polite","aria-atomic":true},summary),symbol(glyphs.arrow)),
    h("ol",{id,hidden:!open,"aria-label":"工具执行记录",tabIndex:0},
      open&&events.map(m=>h("li",{key:m.id,className:m.text==="工具执行失败"?"danger":undefined},m.text))));
}
// Only explicitly registered Dshgallery jobs from the current grant arrive here.
// A tool return is not an image completion. Keep preview requests in this view,
// never in localStorage or the independent API conversation.
const chatJobTerminal=new Set(["done","failed","cancelled"]);
function ChatDrawJob({job,grant,session,auto,waiting=false,settled}){
  const [preview,setPreview]=useState(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
  const active=useRef(null);
  const {task,state,phase,code}=job;
  const load=useCallback(async()=>{
    if(active.current||state!=="done")return;
    const controller=new AbortController();active.current=controller;setLoading(true);setError("");
    try{
      const r=await request("/chat",{signal:controller.signal,data:{op:"draw_result",grant,task,...(session?{session}:{})}});
      if(controller.signal.aborted)return;
      if(r.task!==task||r.state!=="done"||typeof r.preview!=="string"||r.preview.length>23000||
         !/^[A-Za-z0-9+/]+={0,2}$/.test(r.preview)||
         !Number.isSafeInteger(r.width)||!Number.isSafeInteger(r.height)||r.width<1||r.height<1){
        setError("暂时无法读取预览，请重试或前往图库。");return;
      }
      setPreview({data:r.preview,width:r.width,height:r.height});
    }catch(_){if(!controller.signal.aborted)setError("预览连接中断，请重试。")}
    finally{if(active.current===controller){active.current=null;if(!controller.signal.aborted){setLoading(false);settled?.(task)}}}
  },[grant,session,task,state,settled]);
  useEffect(()=>()=>{active.current?.abort();active.current=null},[grant,session,task,state]);
  useEffect(()=>{if(auto&&state==="done"&&!preview)load()},[auto,state,load]);
  const measured=state==="running"&&phase==="steps"&&Number.isSafeInteger(job.value)&&Number.isSafeInteger(job.max)&&job.max>0&&job.value>=0&&job.value<=job.max;
  const label=state==="done"?"生成完成":state==="failed"?(job.completed&&code==="result_unavailable"?"原图已不可用":job.submitted===false?"未提交":"生成失败"):state==="cancelled"?"已取消":
    state==="accepted"?"已受理":state==="queued"?(Number.isSafeInteger(job.position)&&job.position>0?"排队中 · 第 "+job.position+" 位":"排队中"):
    state==="checking"?(code==="offline"?"连接中断，等待恢复":code==="result_unavailable"?"等待结果可用":"正在核实原任务"):
    phase==="saving"?"正在保存结果":phase==="preparing"?"正在准备工作流":measured?"当前节点进度":"正在生成";
  return h("article",{className:"chat-draw-job","data-state":state},
    h("div",{className:"chat-draw-heading"},productIcon("image"),h("strong",{role:"status"},job.batch&&state==="done"?"第 "+job.index+" 张":label),!(job.batch&&state==="done")&&h("small",{title:"#"+task.slice(-8)},job.batch?job.index+" / "+job.count:"#"+task.slice(-8))),
    !chatJobTerminal.has(state)&&h("div",{className:"job-track-line",role:"progressbar","aria-label":measured?"当前节点进度":"生图状态",
      "aria-valuemin":0,"aria-valuemax":measured?job.max:100,"aria-valuenow":measured?job.value:undefined,
      "aria-valuetext":measured?job.value+" / "+job.max:label},
      h("i",{style:measured?{transform:"scaleX("+job.value/job.max+")"}:undefined})),
    measured&&h("small",{className:"chat-draw-detail"},job.value+" / "+job.max+" · "+Math.floor(job.value/job.max*100)+"%",
      Number.isSafeInteger(job.eta)&&job.eta>0&&job.eta<86400?" · 本阶段约剩 "+(job.eta>=90?Math.ceil(job.eta/60)+" 分钟":job.eta+" 秒"):""),
    state==="checking"&&h("small",{className:"chat-draw-detail"},"原任务保留，不会重复提交。"),
    state==="failed"&&job.completed&&code==="result_unavailable"&&h("small",{className:"chat-draw-detail"},"原任务已结束，图片已移动、删除或变更。"),
    state==="done"&&!waiting&&(preview?h("div",{className:"chat-draw-preview"},
      h("img",{src:"data:image/jpeg;base64,"+preview.data,alt:"生成结果预览",
        style:{width:Math.max(24,Math.min(280,Math.round(228*preview.width/preview.height)))+"px"}}),
      h("small",null,preview.width+" × "+preview.height)):
      h("button",{className:"tonal chat-preview-action",disabled:loading,onClick:load,"aria-label":loading?"正在加载预览":undefined},loading?h("span",{className:"lg-spinner","aria-hidden":true}):error?"重试预览":"查看预览")),
    error&&h("small",{className:"chat-draw-detail",role:"status"},error));
}
function ChatDrawBatch({rows,grant,session,autoTasks,settled}){
  const count=rows[0].count,finished=rows.filter(j=>chatJobTerminal.has(j.state)).length;
  const complete=finished===count,done=rows.filter(j=>j.state==="done");
  const unavailable=rows.filter(j=>j.state==="failed"&&j.completed&&j.code==="result_unavailable").length;
  const failed=rows.filter(j=>j.state==="failed").length-unavailable;
  return h("section",{className:"chat-draw-batch","data-complete":complete,"aria-label":"批量生图"},
    h("div",{className:"chat-draw-batch-title"},productIcon("image"),h("strong",{role:"status"},complete?
      "本批已结束 · 成功 "+done.length+" · 失败 "+failed+" · 取消 "+(count-done.length-failed-unavailable)+(unavailable?" · 原图不可用 "+unavailable:" "):
      "批量生图 · 已结束 "+finished+" / "+count+" · 全部结束后展示结果")),
    h("div",{className:"chat-draw-batch-grid"},...rows.map(job=>h(ChatDrawJob,{key:job.task,job,grant,session,waiting:!complete,settled,auto:autoTasks.includes(job.task)}))));
}
function chatDrawGroups(jobs){
  const valid=Array.isArray(jobs)?jobs.filter(j=>j?.source==="dshgallery"&&/^[a-f0-9]{32}$/.test(j.task)&&
    ["accepted","queued","running","checking","done","failed","cancelled"].includes(j.state)).slice(-16):[];
  const groups=new Map();
  for(const job of valid){
    const key=job.batch||job.task;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(job);
  }
  const units=[...groups.values()].map(rows=>rows.sort((a,b)=>a.index-b.index)).filter(rows=>{
    const first=rows[0];
    return !first.batch?rows.length===1:first.batch===first.task&&first.count===rows.length&&rows.length>=2&&rows.length<=8&&
      rows.every((j,i)=>j.index===i+1&&j.count===rows.length&&j.batch===first.batch);
  });
  return units;
}
function ChatDelivered({rows,visible}){
  const signature=rows.map(r=>r.id).join(",");
  const [ready,setReady]=useState(""),[retry,setRetry]=useState(0),[error,setError]=useState(false);
  useEffect(()=>{
    if(!visible||ready===signature)return;
    const c=new AbortController();setError(false);
    request("/list",{signal:c.signal}).then(async()=>{
      if(c.signal.aborted)return;
      // One encrypted thumbnail batch for the most recent six results, then
      // let WebView lazily fetch historical cards only when they are visible.
      const ids=rows.slice(-6).map(r=>r.id);
      if(ids.length)try{await request("/tiles/"+ids.join(","),{signal:c.signal})}catch{}
      if(!c.signal.aborted)setReady(signature);
    }).catch(()=>{if(!c.signal.aborted)setError(true)});
    return()=>c.abort();
  },[signature,visible,retry]);
  const groups=new Map();
  for(const row of rows){if(!groups.has(row.turn))groups.set(row.turn,[]);groups.get(row.turn).push(row)}
  return h("section",{className:"chat-delivered","aria-label":"电脑会话交付图片"},
    ...[...groups.values()].reverse().map((images,index)=>h("section",{key:images[0].turn,className:"chat-draw-batch"},
      h("div",{className:"chat-draw-batch-title"},productIcon("image"),h("strong",null,index===0?"最近交付":"历史交付"),h("small",null,images.length+" 张")),
      h("div",{className:"chat-native-grid"},...images.map((row,i)=>h(ChatDeliveredImage,{key:row.id,row,index:i,visible:visible&&ready===signature}))))),
    error&&h("button",{className:"tonal",onClick:()=>setRetry(x=>x+1)},"重试图片同步"));
}
function ChatDeliveredImage({row,index,visible}){
  const [failed,setFailed]=useState(false),[retry,setRetry]=useState(0);
  return h("div",{className:"chat-native-image"},visible&&!failed?
    h("img",{key:retry,loading:"lazy",src:API+"/t/"+row.id+".jpg",alt:"交付图片 "+(index+1),onError:()=>setFailed(true)}):
    failed?h("button",{className:"tonal",onClick:()=>{setFailed(false);setRetry(x=>x+1)}},"重试预览"):null,
    h("small",null,"第 "+(index+1)+" 张"));
}
function ChatDrawJobs({units,grant,session,visible,delivered=[]}){
  // This pane is not mounted before the user opens it. Keep the previews only
  // in the current grant and limit automatic preview requests across all jobs.
  const [loaded,setLoaded]=useState([]);
  const [showUnavailable,setShowUnavailable]=useState(false);
  const settled=useCallback(task=>setLoaded(old=>old.includes(task)?old:[...old,task]),[]);
  const isUnavailable=j=>j.state==="failed"&&j.completed&&j.code==="result_unavailable";
  const hidden=units.filter(rows=>rows.every(isUnavailable));
  const visibleUnits=showUnavailable?units:units.filter(rows=>!rows.every(isUnavailable));
  const valid=visibleUnits.flat(),shown=[...visibleUnits].reverse();
  const ready=shown.filter(rows=>rows.every(j=>chatJobTerminal.has(j.state))).flat().filter(j=>j.state==="done");
  const autoTasks=visible?ready.filter(j=>!loaded.includes(j.task)).slice(0,2).map(j=>j.task):[];
  if(!valid.length&&!delivered.length&&!hidden.length)return h("div",{className:"chat-empty chat-results-empty"},h("span",{className:"chat-empty-art"},productIcon("image")),
    h("h2",null,"还没有生图结果"),h("p",null,"当前授权会话的生图任务会在这里显示，原图仍会自动保存至图库。"));
  return h(React.Fragment,null,delivered.length>0&&h(ChatDelivered,{rows:delivered,visible}),hidden.length>0&&h("button",{className:"tonal",onClick:()=>setShowUnavailable(v=>!v),"aria-expanded":showUnavailable},showUnavailable?"隐藏失效记录":"查看已隐藏的失效记录（"+hidden.flat().length+" 项）"),valid.length>0&&h("section",{className:"chat-draw-jobs","aria-label":"Dshgallery 本地生图任务","data-grid":shown.filter(r=>r.length===1&&r[0].state==="done").length>1},
    h("div",{className:"chat-draw-title"},h("span",null,"本机生图"),h("small",null,valid.filter(j=>j.state==="done").length+" 张完成 · "+valid.length+" 项")),
    ready.length>0&&h("p",{className:"chat-results-note"},"原图已自动入图库"),
    ...shown.map(rows=>rows.length>1?h(ChatDrawBatch,{key:grant+rows[0].task,rows,grant,session,autoTasks,settled}):
      h(ChatDrawJob,{key:grant+rows[0].task,job:rows[0],grant,session,settled,auto:autoTasks.includes(rows[0].task)}))));
}
// WebView handles normal focus and composition. After a genuine composer tap,
// check only if the same editor is still idle after the native keyboard has
// had time to connect. Invalidate delayed work on input, navigation or pause.
function useChatIme(enabled){
  const timer=useRef(0),fieldRef=useRef(null),lastTap=useRef(null),lastEdit=useRef(-Infinity);
  const composing=useRef(false),live=useRef(enabled);live.current=enabled;
  function cancel(){clearTimeout(timer.current);timer.current=0}
  function reset(){cancel();lastTap.current=null;lastEdit.current=-Infinity}
  function editing(){cancel();lastTap.current=null;lastEdit.current=performance.now()}
  function eligible(field){
    return live.current&&field===fieldRef.current&&field===document.activeElement&&field.isConnected&&
      !field.disabled&&!field.readOnly&&field.getClientRects().length!==0&&
      field.selectionStart===field.selectionEnd&&!composing.current&&!document.hidden&&document.hasFocus();
  }
  React.useLayoutEffect(()=>{
    if(!enabled){reset();const field=fieldRef.current;if(field&&field===document.activeElement)field.blur()}
    return cancel;
  },[enabled]);
  useEffect(()=>{
    const invalidate=()=>{reset()};
    const outside=e=>{if(e.target!==fieldRef.current)cancel()};
    for(const name of ["visibilitychange","pagehide","foreground","blur"])window.addEventListener(name,invalidate);
    document.addEventListener("pointerdown",outside,true);
    return()=>{cancel();document.removeEventListener("pointerdown",outside,true);for(const name of ["visibilitychange","pagehide","foreground","blur"])window.removeEventListener(name,invalidate)};
  },[]);
  return {
    onFocus:e=>{reset();fieldRef.current=e.currentTarget;composing.current=false},
    onBlur:()=>{reset();fieldRef.current=null;composing.current=false},
    onCompositionStart:()=>{editing();composing.current=true},
    onCompositionEnd:()=>{composing.current=false;editing()},
    onInput:editing,
    onClick:e=>{
      const field=e.currentTarget,now=performance.now();
      if(!e.isTrusted||e.detail!==1||!eligible(field)||now-lastEdit.current<550)return;
      const previous=lastTap.current;
      const repeat=previous?.field===field&&now-previous.time>=550&&now-previous.time<=3000;
      lastTap.current={field,time:now};
      cancel();
      const value=field.value,caret=field.selectionStart;
      timer.current=setTimeout(()=>{
        timer.current=0;
        if(eligible(field)&&field.value===value&&field.selectionStart===caret&&performance.now()-lastEdit.current>=550)
          window.Phone?.retryChatIme?.(repeat);
      },600);
    }
  };
}
const ChatMessageRow=React.memo(function ChatMessageRow({message:m,busy,apply,setEdit,setNote,entryDelay}){
  return h("article",{className:"chat-message "+m.role+(entryDelay!=null?" outgoing":""),style:entryDelay!=null?{"--entry-delay":entryDelay+"ms"}:undefined},
    m.role==="assistant"&&h("small",{className:"chat-role"},h("i",null,productIcon("bot-message-square")),"助手"),
    h(ChatBubble,{text:m.text,hasImage:m.hasImage}),
    m.role==="assistant"&&h("div",{className:"chat-reply-actions"},
      h("button",{className:"tonal",onClick:()=>navigator.clipboard.writeText(m.text).then(()=>showToast("已复制")).catch(()=>setNote("复制失败，请长按文字"))},productIcon("copy"),"复制"),
      h("button",{className:"tonal",onClick:()=>setEdit({text:m.text})},productIcon("pencil"),"编辑"),
      h("button",{className:"tonal",disabled:busy,onClick:()=>{apply(m.text);showToast("已带入生图提示词")}},productIcon("file-input"),"用于生图")));
});
// Independent API conversations and one desktop-authorized live DSH session.
function ChatModelCatalog({models,working,changeModel}){
  const groups=new Map();
  for(const m of models){
    if(!m||!/^([a-f0-9]{32})$/.test(m.id)||typeof m.label!=="string"||typeof m.provider!=="string")continue;
    const label=m.provider||"电脑模型";
    if(!groups.has(label))groups.set(label,[]);
    groups.get(label).push(m);
  }
  return h("div",{className:"chat-model-catalog"},groups.size===0?h("p",{className:"help"},"电脑暂未提供可用模型。"):
    [...groups.entries()].map(([provider,rows])=>h("section",{key:provider,className:"chat-model-group","aria-label":provider},
      h("h3",null,provider),
      h("div",{className:"chat-model-options"},rows.map(m=>h("button",{className:"chat-model-row",key:m.id,disabled:working,onClick:()=>changeModel(m.id),"aria-pressed":!!m.selected,"aria-label":m.label+" "+provider},
        h("span",null,m.label),m.selected?h("span",{className:"chat-model-selected","aria-hidden":true},"✓"):symbol(glyphs.arrow)))))));
}
function nativeSessionName(label,id,blank=false){
  const value=typeof label==="string"?label.trim():"";
  // Older hosts appended an implementation ID to an unnamed placeholder.
  // Keep genuine user titles and never display a raw ID as a title.
  if(!value||value===id||/^(?:空会话|未命名会话|新会话)(?:\s*·\s*(?:session-)?[a-z0-9_-]{0,16})?$/i.test(value)||/^session-[a-z0-9_-]+$/i.test(value))
    return blank||value.startsWith("新会话")?"新会话":"未命名会话";
  return value;
}
const nativeSessionTime=new Intl.DateTimeFormat("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
function nativeSessionRows(input){
  if(!Array.isArray(input))return [];
  const seen=new Map(),unique=new Set();
  const rows=input.filter(row=>row&&typeof row.id==="string"&&!unique.has(row.id)&&unique.add(row.id)).map(row=>{
    const name=nativeSessionName(row.label,row.id,row.blank===true);
    const updated=Number(row.updatedAt);
    let date="";
    if(Number.isFinite(updated)&&updated>0&&Number.isFinite(new Date(updated).getTime()))
      date=nativeSessionTime.format(new Date(updated));
    return {...row,name,date};
  });
  const totals=new Map();
  for(const row of rows)totals.set(row.name,(totals.get(row.name)||0)+1);
  return rows.map(row=>{
    const ordinal=(seen.get(row.name)||0)+1;seen.set(row.name,ordinal);
    return {...row,ordinal:totals.get(row.name)>1||(!row.date&&["未命名会话","新会话"].includes(row.name))?"第 "+ordinal+" 项":""};
  });
}
function ChatManagementContent({type,state,retry,children}){
  const label=type==="models"?"模型":"会话";
  return h("div",{className:"chat-management-content","data-loading":!!state.loading},
    state.loading?h("div",{className:"chat-management-placeholder",role:"status"},
      h("p",null,h("span",{className:"lg-spinner","aria-hidden":true}),"正在获取电脑"+label+"…"),
      h("div",{className:"chat-management-skeleton","aria-hidden":true},...[0,1,2].map(i=>h("div",{key:i},h("i"),h("span"),h("b"))))):
    state.error?h("div",{className:"chat-management-error"},h("p",{role:"status"},state.error),h("button",{className:"tonal",onClick:retry},"重试")):children);
}
function ChatWorkbench({engine,activeTab,cfg,busy,apply,openSettings,style,onBusy}){
  const [sessions,setSessions]=useState([]),[current,setCurrent]=useState(null),[history,setHistory]=useState(false),[historyReady,setHistoryReady]=useState(false);
  const [remote,setRemote]=useState(null),[note,setNote]=useState(""),[working,setWorking]=useState(false),[generating,setGenerating]=useState(false);
  const draftBuffer=useRef(engine==="dsh"?"":chatDrafts[engine]||""),draftField=useRef(null),draftFlag=useRef(!!draftBuffer.current.trim()),draftKey=useRef(null);
  const [hasDraft,setHasDraft]=useState(draftFlag.current),[sendingDraft,setSendingDraft]=useState("");
  const [pendingSend,setPendingSend]=useState(null);
  const [image,setImageState]=useState(null),imageRef=useRef(null),[live,setLive]=useState("");
  function setImage(value){imageRef.current=value;setImageState(value)}
  const attachDraft=useCallback(node=>{draftField.current=node;if(node){node.value=draftBuffer.current;requestAnimationFrame(()=>sizeChatDraft(node))}},[]);
  const [guide,setGuide]=useState(true),[edit,setEdit]=useState(null),[remove,setRemove]=useState(false);
  const [online,setOnline]=useState(null),pending=useRef(null),remoteRef=useRef(null),sendTask=useRef(null),liveRef=useRef(""),frame=useRef(0);
  const mounted=useRef(true),pollAbort=useRef(null),scrollNear=useRef(true),pane=useRef(null),entry=useRef(null);
  const [resultGrant,setResultGrant]=useState(null),[openedGrant,setOpenedGrant]=useState(null),[management,setManagement]=useState(null);
  const managementRead=useRef(null);
  function cancelManagementRead(){
    const job=managementRead.current;
    if(!job)return;
    managementRead.current=null;cancelAnimationFrame(job.frame);clearTimeout(job.timer);job.controller.abort();
  }
  function closeManagement(){cancelManagementRead();clearPress();setManagement(null)}
  // A successful read clears connectivity errors, never an uncertain command.
  const [pollError,setPollError]=useState("");
  const savedScroll=useRef(0);
  const remoteMode=engine==="dsh";
  const showResults=!!(remoteMode&&online&&remote?.available&&resultGrant===remote.grant);
  const ime=useChatIme(activeTab&&!showResults);
  React.useLayoutEffect(()=>{
    const field=draftField.current,page=field?.closest(".chat-page");
    if(!activeTab||showResults||!page||!window.ResizeObserver)return;
    function fit(){
      if(document.activeElement===field&&page.scrollHeight>page.clientHeight)
        page.scrollTop=page.scrollHeight;
    }
    const observer=new ResizeObserver(fit);
    observer.observe(page);observer.observe(field.parentElement);
    field.addEventListener("focus",fit);
    return()=>{observer.disconnect();field.removeEventListener("focus",fit)};
  },[activeTab,showResults]);
  const inputDraft=value=>{
    if(remoteMode)rememberDesktop(desktopDrafts,draftKey.current,value);
    else chatDrafts[engine]=value;
    draftBuffer.current=value;
    const next=!!value.trim();if(next!==draftFlag.current){draftFlag.current=next;setHasDraft(next)}
  };
  const setDraft=value=>{inputDraft(value);if(draftField.current){draftField.current.value=value;sizeChatDraft(draftField.current)}};
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;cancelManagementRead();pending.current?.abort();pollAbort.current?.abort();cancelAnimationFrame(frame.current)}},[]);
  function updateSend(record){
    sendTask.current=record;
    rememberDesktop(desktopReceipts,record.key,record);
    setPendingSend(record);
  }
  function clearSend(record){
    if(desktopReceipts.get(record.key)?.task===record.task)rememberDesktop(desktopReceipts,record.key,null);
    if(sendTask.current?.task===record.task){sendTask.current=null;setPendingSend(null)}
  }
  function settleSend(r,messages,acceptedTask){
    const record=sendTask.current;
    if(!pendingScope(record,r))return;
    if(record.phase!=="accepted"&&r.receipt!==record.task&&acceptedTask!==record.task)return;
    // A late authenticated receipt may arrive after a lost response restored
    // the composer. Do not clear an edited draft or a different reference.
    if(record.phase==="uncertain"&&draftBuffer.current===record.text&&
        (imageRef.current?.token||"")===record.token){
      setDraft("");setImage(null);
    }
    if(record.phase==="uncertain")setNote("");
    if(receivedChatRow(record,messages))clearSend(record);
    else if(record.phase!=="accepted")updateSend({...record,phase:"accepted"});
  }
  function acceptRemote(r,full=false,acceptedTask=null){
    if(!mounted.current||!r||typeof r!=="object")return;
    // Never paint a transcript from a malformed or unauthorised device-mode reply.
    if(r.deviceMode&&r.trusted!==true)r={deviceMode:true,trusted:false,available:false,deviceFingerprint:r.deviceFingerprint,message:r.message};
    if(r.deviceMode&&r.available&&(typeof r.grant!=="string"||typeof r.session!=="string"||!/^[a-f0-9]{32}$/.test(r.grant)||!/^[A-Za-z0-9_-]{1,100}$/.test(r.session)))
      r={deviceMode:true,trusted:false,available:false,deviceFingerprint:r.deviceFingerprint};
    const old=remoteRef.current;
    const identity=r.deviceFingerprint||old?.deviceFingerprint;
    if(old?.deviceMode&&old.deviceFingerprint&&r.deviceFingerprint&&old.deviceFingerprint!==r.deviceFingerprint)clearDesktopDrafts();
    if(r.deviceMode&&r.trusted!==true)clearDesktopDrafts();
    const nextBase=r.deviceMode&&r.trusted?{
      ...r,deviceFingerprint:identity,
      directoryGrant:r.directoryGrant??old?.directoryGrant,
      sessionList:r.sessionList??old?.sessionList??[],
      workspaces:r.workspaces??old?.workspaces??[],
      presets:r.presets??old?.presets??[]
    }:r;
    const nextKey=remoteDraftKey(nextBase),sessionChanged=old?.session!==r.session||old?.grant!==r.grant;
    // The legacy client preserved its last local draft while awaiting the same
    // explicit session. It remains disabled until that exact session returns.
    const keepLegacyDraft=!r.available&&!r.deviceMode&&!old?.deviceMode&&draftKey.current?.startsWith("legacy:");
    if(sessionChanged||old?.trusted!==r.trusted||old?.deviceFingerprint!==nextBase.deviceFingerprint){
      setResultGrant(null);setOpenedGrant(null);closeManagement();setEdit(null);setNote("");
      sendTask.current=null;entry.current=null;scrollNear.current=true;savedScroll.current=0;
      setImage(null);setSendingDraft("");setPendingSend(null);
      if(!keepLegacyDraft&&nextKey!==draftKey.current){
        // A single-session legacy grant cannot be recovered after a different
        // authenticated grant replaces it. Old text stays private, and its
        // irrecoverable token may no longer block the shared image picker.
        if(nextKey&&draftKey.current?.startsWith("legacy:"))rememberDesktop(desktopReceipts,draftKey.current,null);
        draftKey.current=nextKey;
        setDraft(desktopDrafts.get(nextKey)||"");
      }
      if(r.available){
        const record=sendTask.current=desktopReceipts.get(nextKey)||null;
        if(record?.phase==="uncertain"&&record.key===nextKey)setPendingSend(record);
        if(record&&pendingScope(record,nextBase)){
          setPendingSend(record);
          if(record.phase==="uncertain"){
            if(draftBuffer.current===record.text)setImage(record.attachment);
            setNote(record.error);
          }
        }
      }
    }
    if(!r.available){
      remoteRef.current=r.deviceMode?nextBase:null;setRemote(r.deviceMode?nextBase:null);return;
    }
    const same=old?.grant===r.grant&&old?.session===r.session&&!full;
    const messages=same?[...(old.messages||[])]:[];
    const ids=new Set(messages.map(m=>m.id));
    for(const m of r.messages||[])if(!ids.has(m.id)){messages.push(m);ids.add(m.id)}
    const next={...nextBase,messages:messages.slice(-80)};
    remoteRef.current=next;setRemote(next);
    settleSend(next,messages,acceptedTask);
  }
  // Keep the incremental cursor privately, but never paint a previous grant
  // on tab re-entry before the desktop has confirmed it is still authorized.
  React.useLayoutEffect(()=>{
    if(remoteMode&&(!activeTab||document.hidden)&&(remote||online!==null)){
      closeManagement();setRemote(null);setOnline(null);
    }
  },[remoteMode,activeTab,remote,online]);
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
      if(!alive||controller||document.hidden)return;
      clearTimeout(timer);
      if(pending.current||managementRead.current){timer=setTimeout(poll,800);return;}
      controller=new AbortController();pollAbort.current=controller;
      const old=remoteRef.current;
      try{
        const receipt=sendTask.current;
        const r=await request("/chat",{signal:controller.signal,data:old?.available?{op:"snapshot",...sessionRequest(old),after:old.cursor,
          ...(pendingScope(receipt,old)?{receipt:receipt.task}:{})}:{op:"ping"}});
        if(!alive||controller.signal.aborted||remoteRef.current!==old)return;
        acceptRemote(r,!old);setOnline(true);setPollError("");
      }catch(e){
        if(!alive||controller.signal.aborted||remoteRef.current!==old)return;
        if(grantLost(e)){acceptGrantLoss(e);setOnline(true);setPollError("")}
        else{
          // Hide stale data but keep the last confirmed cursor for a read-only retry.
          setRemote(null);setOnline(false);closeManagement();setEdit(null);setPollError(e.message);
        }
      }finally{
        if(alive){
          controller=pollAbort.current=null;
          const last=remoteRef.current;
          timer=setTimeout(poll,last?.status==="running"||last?.jobs?.some(j=>!chatJobTerminal.has(j.state))?1200:4000);
        }
      }
    }
    function visibility(){
      if(document.hidden){
        clearTimeout(timer);controller?.abort();closeManagement();setRemote(null);setOnline(null);
      }else poll();
    }
    poll();
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("online",poll);
    window.addEventListener("foreground",poll);
    return()=>{alive=false;clearTimeout(timer);controller?.abort();cancelManagementRead();pollAbort.current=null;
      document.removeEventListener("visibilitychange",visibility);
      window.removeEventListener("online",poll);window.removeEventListener("foreground",poll)};
  },[remoteMode,activeTab]);
  useEffect(()=>{
    const node=pane.current;
    if(!showResults&&scrollNear.current&&node&&!node.querySelector(".chat-tools:focus-within"))
      node.scrollTop=node.scrollHeight;
  },[live,current,remote?.cursor,remote?.stream,showResults,pendingSend?.task]);
  React.useLayoutEffect(()=>{
    if(!showResults&&pane.current&&!scrollNear.current)pane.current.scrollTop=savedScroll.current;
  },[showResults]);
  // The shipped desktop reports a revoked snapshot as a 409 via the text bridge.
  function deviceRevoked(e){
    return e.message==="设备未授权或授权已撤销"||e.message==="请在电脑插件里核对设备指纹并允许远控";
  }
  function acceptGrantLoss(e){
    const old=remoteRef.current;
    acceptRemote(deviceRevoked(e)&&old?.deviceMode?{deviceMode:true,trusted:false,available:false,deviceFingerprint:old.deviceFingerprint}:{available:false});
  }
  function grantLost(e){
    return deviceRevoked(e)||e.message==="会话未授权或已更换，请重新连接"||e.message==="会话授权已变化"||e.message==="设备未授权或授权已撤销"||e.message==="会话授权已变化，请重新选择"||e.message==="会话列表已过期，请刷新"||e.message==="电脑拒绝了请求"||e.message==="授权已变化，请重新连接";
  }
  async function doAction(work){
    if(pending.current||managementRead.current)return;
    const c=pending.current=new AbortController();setWorking(true);onBusy(true);setNote("");
    // A delayed snapshot must not overwrite a completed submit or session change.
    pollAbort.current?.abort();
    try{await work(c.signal)}catch(e){
      if(!mounted.current)return;
      if(remoteMode&&grantLost(e)){acceptGrantLoss(e);setOnline(true)}
      setNote(e.message);
    }
    finally{if(pending.current===c){pending.current=null;if(mounted.current){setWorking(false);onBusy(false)}}}
  }
  async function open(id){return doAction(async signal=>{
    const r=await request("/prompt/chat-open",{signal,data:{session:id}});apiChatSelection=r.id;setCurrent(r);setHistory(false);setRemove(false);setLive("");scrollNear.current=true;
  })}
  function newDraft(){apiChatSelection=null;setCurrent(null);setHistory(false);setRemove(false);setLive("");setNote("");scrollNear.current=true}
  async function deleteCurrent(){if(!current)return;return doAction(async signal=>{
    const r=await request("/prompt/chat-delete",{signal,data:{session:current.id}});setSessions(r.sessions||[]);newDraft();
  })}
  function loadManagement(type){
    if(pending.current||managementRead.current||!mounted.current||!activeTab||!online)return;
    const original=remoteRef.current;
    if(type==="directory"?!original?.trusted:!original?.available||!original.management?.models||original.status==="running")return;
    clearPress();
    const base={type,grant:original.grant,loading:true};
    const job={controller:new AbortController(),frame:0,timer:null,retries:0};
    managementRead.current=job;
    // Read-only requests must not disable the entire workbench. The native
    // modal isolates interaction while its own loading/error state is visible.
    pollAbort.current?.abort();
    setManagement(base);
    const current=()=>mounted.current&&managementRead.current===job&&!job.controller.signal.aborted&&!document.hidden&&remoteRef.current===original;
    const run=async()=>{
      let retrying=false;
      try{
        if(!current())return;
        const r=await request("/chat",{signal:job.controller.signal,data:type==="models"?{op:"models",...sessionRequest(original)}:{op:"directory",directoryGrant:original.directoryGrant}});
        if(!current())return;
        if(type==="directory"){
          if(!r.trusted||Boolean(r.available)!==Boolean(original.available)||
              r.available&&(r.session!==original.session||r.grant!==original.grant)||
              r.deviceFingerprint&&original.deviceFingerprint&&r.deviceFingerprint!==original.deviceFingerprint){
            // A genuine reconnect response may reset or replace the selected
            // native scope. Discard the old transcript and sheet immediately.
            acceptRemote(r,true);return;
          }
          // Merge only directory metadata, never a stale selected transcript.
          const next={...original,...Object.fromEntries(["sessionList","workspaces","presets","directoryGrant"].filter(k=>r[k]!==undefined).map(k=>[k,r[k]]))};
          remoteRef.current=next;setRemote(next);
          setManagement({...base,loading:false});
        }else{
          if(r.deviceMode&&(!r.trusted||r.grant!==original.grant||r.session!==original.session)){acceptRemote({available:false});return;}
          setManagement({...base,loading:false,models:Array.isArray(r.models)?r.models:[]});
        }
      }catch(e){
        if(!current())return;
        // Cancelled Java polling can still be finishing on the desktop. Retry
        // only this exact known busy error for read-only operations, bounded
        // to three short delays under the original validated scope.
        if(e.message==="正在同步，请稍候"&&job.retries<3){
          retrying=true;job.timer=setTimeout(run,[150,300,600][job.retries++]);return;
        }
        if(grantLost(e)){acceptGrantLoss(e);setOnline(true);setNote(e.message)}
        else setManagement({...base,loading:false,error:e.message||"连接暂时不可用"});
      }finally{if(!retrying&&managementRead.current===job)managementRead.current=null}
    };
    // Yield a frame so the bottom sheet and skeleton paint before accessing
    // the native bridge; dismissing it before that frame sends nothing.
    job.frame=requestAnimationFrame(()=>{job.timer=setTimeout(run,0)});
  }
  function chooseModel(){loadManagement("models")}
  function changeModel(id){
    const grant=management?.grant;
    if(!grant||remoteRef.current?.grant!==grant)return;
    return doAction(async signal=>{
      const original=remoteRef.current;
      const r=await request("/chat",{signal,data:{op:"model_select",...sessionRequest(original),...(original?.deviceMode?{model:id,task:newChatTask()}:{task:id})}});
      if(signal.aborted||!r.available||r.session!==original.session||r.grant!==original.grant)throw Error("模型切换尚未确认，请在电脑查看");
      acceptRemote(r,true);setManagement(null);showToast("电脑会话模型已切换");
    })
  }
  function selectRemote(target){
    const original=remoteRef.current;
    if(!original?.deviceMode||!original.trusted)return;
    return doAction(async signal=>{
      const r=await request("/chat",{signal,data:{op:"select_session",target,directoryGrant:original.directoryGrant}});
      if(signal.aborted)return;
      if(!r.available||r.session!==target)throw Error("会话尚未确认，请重新查看列表");
      acceptRemote(r,true);setManagement(null);setOnline(true);
      showToast("已连接电脑会话");
    });
  }
  function openDirectory(){loadManagement("directory")}
  function openNew(){
    if(pending.current||managementRead.current)return;
    clearPress();setManagement({type:"new",grant:remoteRef.current?.grant});
  }
  function newRemote(inherit=false){
    const original=remoteRef.current,grant=management?.grant;
    if(!original?.deviceMode&&(!grant||original?.grant!==grant))return;
    if(original?.deviceMode&&!original.trusted)return;
    const task=newChatTask(),choices=management;
    setManagement(null);
    return doAction(async signal=>{
      const selected=inherit||!original.deviceMode?sessionRequest(original):{};
      const data={op:inherit?"fork_session":"new_session",...selected,task};
      if(original.deviceMode)data.directoryGrant=original.directoryGrant;
      if(!inherit&&original.deviceMode){
        if(choices?.workspace)data.workspace=choices.workspace;
        if(choices?.preset)data.preset=choices.preset;
      }
      const r=await request("/chat",{signal,data});
      if(signal.aborted)return;
      if(!r.available||r.session===original.session||r.grant===grant)throw Error("新会话尚未确认，请在电脑查看");
      acceptRemote(r,true);setOnline(true);showToast(inherit?"已继承原会话上下文":"已新建电脑会话");
    });
  }
  function send(){
    if(working||pending.current||managementRead.current||(!draftBuffer.current.trim()&&!image))return;
    const text=draftBuffer.current,token=image?.token||"";scrollNear.current=true;
    if(remoteMode){
      if(!remoteRef.current?.available||!online||remoteRef.current.status!=="idle")return;
      const original=remoteRef.current;
      const existing=sendTask.current;
      if(existing&&existing.phase!=="accepted"&&(!pendingScope(existing,original)||existing.text!==text||existing.token!==token)){
        setNote("上一条消息尚未确认。请先在电脑核对，不会重复发送。");return;
      }
      const record={...(existing&&existing.phase!=="accepted"?existing:{
        text,token,...sessionRequest(original),task:newChatTask(),key:draftKey.current,
        cursor:original.cursor??-1,attachment:image
      }),phase:"sending",error:"",percent:null};
      updateSend(record);
      entry.current={start:performance.now(),cursor:record.cursor,text:record.text};
      // Clear the actual DOM textarea synchronously, before crossing the
      // native bridge. The pending bubble owns the exact text and reference.
      setDraft("");setImage(null);
      const data={op:"submit",text:record.text,token:record.token,...sessionRequest(original),task:record.task};
      return doAction(async signal=>{
        try{
          await nextSendFrame();
          if(signal.aborted||!pendingScope(record,remoteRef.current))throw Error("会话状态尚未确认，请在电脑查看");
          const r=await request("/chat",{signal,data,progress:p=>{
            const current=sendTask.current;
            if(!mounted.current||signal.aborted||current?.task!==record.task||current.phase!=="sending"||
                !pendingScope(current,remoteRef.current)||!Number.isFinite(p))return;
            const percent=Math.max(current.percent||0,Math.min(100,Math.max(0,Math.floor(p))));
            if(percent!==current.percent)updateSend({...current,percent});
          }});
          if(signal.aborted)throw Error("会话状态尚未确认，请在电脑查看");
          if(original.deviceMode&&r.deviceMode&&r.trusted!==true)throw Error("设备未授权或授权已撤销");
          if(!pendingScope(record,r)||r.session!==original.session||
              (original.deviceMode&&r.trusted!==true))throw Error("会话授权已变化");
          acceptRemote(r,true,record.task);setOnline(true);
        }catch(e){
          // No automatic retransmit: retain exactly the same task, text and
          // native image token. Restore the composer only in its own scope.
          const saved=desktopReceipts.get(record.key);
          if(saved?.task===record.task){
            const failed={...saved,phase:"uncertain",error:e.message};
            rememberDesktop(desktopReceipts,record.key,failed);
            // A session grant may rotate without revoking the device. Keep
            // locally-authored text under its old key, but do not display it
            // until that exact session is authorized again; never retry with
            // the new grant. A definitive device revoke clears everything.
            if(!deviceRevoked(e))rememberDesktop(desktopDrafts,record.key,record.text);
            if(mounted.current&&pendingScope(record,remoteRef.current)&&!grantLost(e)){
              updateSend(failed);setDraft(record.text);setImage(record.attachment);
            }
          }
          throw e;
        }
      });
    }
    if(!cfg?.configured)return openSettings();
    entry.current={start:performance.now(),count:current?.messages?.length||0,text};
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
  const visiblePending=remoteMode&&activeTab&&available&&pendingScope(pendingSend,remote)?pendingSend:null;
  const uncertain=remoteMode&&activeTab&&available&&pendingSend?.key===remoteDraftKey(remote)&&pendingSend.phase==="uncertain"?pendingSend:null;
  function clearUncertain(){
    if(!uncertain||working||sendTask.current?.task!==uncertain.task)return;
    if(draftBuffer.current===uncertain.text&&(imageRef.current?.token||"")===uncertain.token){
      setDraft("");setImage(null);
    }
    clearSend(uncertain);setNote("");
  }
  const trustedDevice=!!(remoteMode&&online&&remote?.deviceMode&&remote?.trusted);
  const canCreate=(trustedDevice||available)&&remote?.management?.create===true;
  const units=remoteMode&&available?chatDrawGroups(remote.jobs):[],drawJobs=units.flat();
  const delivered=remoteMode&&available&&Array.isArray(remote.delivered)?remote.delivered.filter(r=>/^[a-f0-9]{32}$/.test(r?.id)&&Number.isSafeInteger(r.turn)&&Number.isSafeInteger(r.seq)).slice(-64):[];
  // Android 10/11 may have an older WebView without Array.prototype.at.
  const latestTurn=delivered[delivered.length-1]?.turn;
  const finished=delivered.length?delivered.filter(r=>r.turn===latestTurn).length:drawJobs.filter(j=>j.state==="done").length,activeDraw=drawJobs.filter(j=>!chatJobTerminal.has(j.state)).length;
  useEffect(()=>{
    if(!showResults||!activeTab)return;
    const back=()=>{setResultGrant(null);return true};
    window.backFromChatResults=back;
    return()=>{if(window.backFromChatResults===back)delete window.backFromChatResults};
  },[showResults,activeTab]);
  function switchResults(open){
    if(open===showResults)return;
    clearPress();
    if(open){if(!available)return;savedScroll.current=pane.current?.scrollTop||0;setOpenedGrant(remote.grant);setResultGrant(remote.grant)}
    else setResultGrant(null);
  }
  const replyText=remoteMode?remote?.stream:live;
  const stamp=entry.current;
  const sentIndex=stamp?rows.findIndex((m,i)=>m.role==="user"&&m.text===stamp.text&&(remoteMode?m.id>stamp.cursor:i>=stamp.count)):-1;
  const elapsed=stamp?Math.max(0,Math.round(performance.now()-stamp.start)):320;
  const entryDelay=sentIndex>=0&&elapsed<320?-elapsed:null;
  const directoryRows=React.useMemo(()=>nativeSessionRows(remote?.sessionList),[remote?.sessionList,remote?.sessionList?.length]),selectedRow=directoryRows.find(s=>s.id===remote?.session);
  const selectedName=remote?.title?nativeSessionName(remote.title,remote.session,selectedRow?.blank):selectedRow?.name;
  const connection=available?(trustedDevice?(selectedName||"电脑 DSH 已连接"):"电脑 DSH 已授权"):trustedDevice?"电脑 DSH 已授权":online===null?"正在连接电脑":online?"电脑在线 · 待授权":"电脑暂时不可达";
  const hint=online===null?"正在核对会话状态":!online?"请检查配对和网络，将自动重试":!available?(trustedDevice?"选择或新建电脑会话":remote?.deviceFingerprint?"在电脑确认设备 "+remote.deviceFingerprint:"请在电脑图库中授权会话"):
    remote.waiting?"DSH 等待电脑端确认或回答":remoteRunning?"会话正在执行"+(trustedDevice&&remote.management?.model?" · "+remote.management.model:""):remote.management?.model?"电脑执行 · "+remote.management.model:"原会话 · 电脑执行";
  return h("section",{className:"chat-workbench","data-engine":engine},
    h("div",{className:"chat-status-bar"},
      h("span",{className:"chat-status-dot","data-online":!!available}),
      h("div",{className:"chat-status-text",role:"status"},h("strong",null,remoteMode?connection:cfg?.configured?cfg.model:"尚未配置模型"),
        h("small",null,remoteMode?hint:"API 直连 · 本机加密历史")),
      !remoteMode&&h("button",{className:"tonal chat-round","aria-label":"历史对话",disabled:working,onClick:()=>setHistory(!history)},productIcon("history")),
      !remoteMode&&h("button",{className:"tonal chat-round","aria-label":"新建对话",disabled:working,onClick:newDraft},productIcon("message-square-plus")),
      trustedDevice&&h("button",{className:"tonal chat-round","aria-label":"选择电脑会话",disabled:working,"aria-haspopup":"dialog",onClick:openDirectory},productIcon("history")),
      remoteMode&&available&&remote.management?.models&&h("button",{className:"tonal chat-round","aria-label":"选择电脑模型",disabled:working||remoteRunning,"aria-haspopup":"dialog",onClick:chooseModel},productIcon("sliders")),
      remoteMode&&canCreate&&h("button",{className:"tonal chat-round","aria-label":"新建电脑会话",disabled:working||(!trustedDevice&&remoteRunning),"aria-haspopup":"dialog",onClick:openNew},productIcon("message-square-plus"))),
    trustedDevice&&management?.type==="directory"&&h(ChatSheet,{title:"电脑会话",close:closeManagement},
      h(ChatManagementContent,{type:"directory",state:management,retry:openDirectory},
        h("div",{className:"chat-history desktop-chat-history"},
          !directoryRows.length&&h("p",{className:"help"},"还没有可访问的会话。"),
          ...directoryRows.map(s=>h("button",{key:s.id,className:"chat-history-row desktop-session-row",disabled:working,onClick:()=>selectRemote(s.id),"aria-pressed":s.id===remote.session},
            h("div",{className:"desktop-session-copy"},h("span",null,s.name),h("small",null,[s.state==="running"?"运行中":s.state==="history"?"历史会话":s.blank?"新会话":"",s.model||"",s.date,s.ordinal].filter(Boolean).join(" · "))),
            s.id===remote.session?h("b",{className:"chat-model-selected"},"✓"):symbol(glyphs.arrow)))))),
    (available||trustedDevice)&&management?.type==="new"&&h(ChatSheet,{title:"新建电脑会话",close:closeManagement},h("div",{className:"chat-edit"},h("p",null,trustedDevice?"新会话由电脑 DSH 创建，原会话不会停止。":"两种方式都沿用电脑工作目录、Agent 预设与模型，旧会话保留在电脑。"),
      trustedDevice&&!!remote.workspaces?.length&&h("label",{className:"desktop-session-field"},"工作区",h("select",{value:management.workspace||"",onChange:e=>setManagement({...management,workspace:e.target.value})},h("option",{value:""},"电脑默认"),...remote.workspaces.map(w=>h("option",{key:w.id,value:w.id},w.label||w.id)))),
      trustedDevice&&!!remote.presets?.length&&h("label",{className:"desktop-session-field"},"Agent 预设",h("select",{value:management.preset||"",onChange:e=>setManagement({...management,preset:e.target.value})},h("option",{value:""},"电脑默认"),...remote.presets.map(w=>h("option",{key:w.id,value:w.id},w.label||w.id)))),h("div",{className:"chat-edit"},h("p",null,"全新会话：不带历史，减少上下文消耗。"),h("button",{className:"filled",disabled:working,onClick:()=>newRemote(false)},"新建并连接"),available&&remote?.management?.fork&&!remoteRunning&&h(React.Fragment,null,h("p",null,"继承上下文：使用 DSH 原生分支，保留已完成的聊天历史；仍占用模型上下文。"),h("button",{className:"tonal",disabled:working,onClick:()=>newRemote(true)},"继承并连接"))))),
    available&&management?.type==="models"&&h(ChatSheet,{title:"选择电脑模型",close:closeManagement},h(ChatManagementContent,{type:"models",state:management,retry:chooseModel},h(ChatModelCatalog,{models:management.models||[],working,changeModel}))),
    remoteMode&&available&&h("div",{className:"chat-view-tabs",role:"group","aria-label":"电脑 DSH 栏目"},
      h("button",{type:"button","aria-pressed":!showResults,onClick:()=>switchResults(false)},productIcon("bot-message-square"),"对话"),
      h("button",{type:"button","aria-pressed":showResults,onClick:()=>switchResults(true),"aria-label":"生图结果"+(finished?"，"+finished+" 张完成":"")+(activeDraw?"，"+activeDraw+" 项进行中":"")},
        productIcon("image"),"生图结果",finished>0&&h("span",{className:"chat-result-count","aria-hidden":true},finished),
        activeDraw>0&&h("i",{className:"chat-result-live","aria-hidden":true}))),
    history&&!remoteMode&&h(ChatSheet,{title:"本机对话",close:()=>{setHistory(false);setRemove(false)}},h("section",{className:"chat-history"},sessions.length===0?h("p",{className:"help"},"还没有历史对话。"):
      sessions.map(s=>h("button",{className:"chat-history-row",key:s.id,disabled:working,onClick:()=>open(s.id)},h("span",null,s.title),h("small",null,s.model),symbol(glyphs.arrow))),
      current&&h("button",{className:"tonal",disabled:working,onClick:()=>setRemove(!remove)},remove?"取消删除":"删除当前对话"),
      remove&&h("button",{className:"tonal",disabled:working,onClick:deleteCurrent},"确认删除该对话"))),
    !remoteMode&&!current&&h("button",{className:"chat-guide",role:"switch","aria-checked":guide,disabled:working,onClick:()=>setGuide(!guide)},productIcon("book-open"),h("span",null,"使用生图总纲"),h("i",{className:guide?"on":""}),guide?"开启":"关闭"),
    h("div",{className:"chat-transcript",ref:pane,hidden:showResults,onScroll:e=>{if(showResults)return;const x=e.currentTarget;scrollNear.current=x.scrollHeight-x.scrollTop-x.clientHeight<160;savedScroll.current=x.scrollTop}},
      !rows.length&&!replyText&&(!visiblePending||visiblePending.phase==="uncertain")&&h("div",{className:"chat-empty"},h("span",{className:"chat-empty-art"},symbol(remoteMode?icons.device:icons.prompt)),
        h("h2",null,remoteMode?(available?"新会话已连接":online?"把电脑 DSH 带在身边":"电脑 DSH"):"从一句灵感开始"),h("p",null,remoteMode?(available?"发送消息即可使用电脑当前模型开始对话。旧会话不会被删除。":!online?"连接后将同步电脑会话，不会自动发送草稿。":(trustedDevice?"从上方选择已有会话，或新建独立会话。":remote?.deviceMode?"请在电脑图库确认此手机的设备授权。":"在电脑图库的配对面板选中并授权一个空闲 DSH 会话。")):"发送文字或参考图，接着追问、调整构图、细节和风格。"),
        !remoteMode&&!cfg?.configured&&h("p",{className:"help"},"使用右上角 API 设置后即可开始。")),
      ...chatRows(rows,remoteRunning).map(({tools,message:m,index:i})=>tools?
        h(ChatTools,{key:"tools-"+remote?.session+"-"+tools.turn,tools}):
        h(ChatMessageRow,{key:m.id??i,message:m,busy,apply,setEdit,setNote,entryDelay:i===sentIndex?entryDelay:null})),
      sentIndex<0&&sending&&(sendingDraft||image)&&h("article",{className:"chat-message user outgoing"},h(ChatBubble,{text:sendingDraft,hasImage:!!image})),
      visiblePending&&visiblePending.phase!=="uncertain"&&h("article",{key:visiblePending.task,className:"chat-message user chat-pending"+(visiblePending.phase==="sending"?" outgoing":""),"data-phase":visiblePending.phase},
        h(ChatBubble,{text:visiblePending.text,hasImage:!!visiblePending.token}),
        h("small",{className:"chat-pending-status",role:"status"},visiblePending.phase==="accepted"?"电脑已确认":
          visiblePending.percent===100?"上传完成 · 等待电脑确认":visiblePending.percent!=null?"正在发送 · "+visiblePending.percent+"%":"正在发送…")),
      replyText&&h("article",{className:"chat-message assistant live"},h("small",{className:"chat-role"},h("i",null,productIcon("bot-message-square")),"助手 · 回复中"),h(ChatBubble,{text:replyText})),
      (sending||remoteRunning)&&!replyText&&h("p",{className:"chat-wait",role:"status"},remote?.waiting?"等待电脑端确认或回答":"正在处理…")),
    remoteMode&&available&&activeTab&&openedGrant===remote.grant&&h("div",{className:"chat-results-pane",hidden:!showResults,role:"region","aria-label":"生图结果列表"},
      h(ChatDrawJobs,{key:remote.grant,grant:remote.grant,session:remote.deviceMode?remote.session:undefined,units,visible:showResults,delivered})),
    !uncertain&&(note||pollError)&&h("p",{className:"prompt-note",role:"status"},note||pollError),
    uncertain&&h("div",{className:"chat-confirmation-note"},
      h("small",{role:"status"},note||pollError||(pendingScope(uncertain,remote)?"原消息未确认；重试沿用原提交。":"旧连接的消息未确认，请先在电脑核对。")),
      h("button",{className:"tonal",disabled:working,onClick:clearUncertain,"aria-label":"已在电脑核对，清除待确认草稿"},"核对后清除")),
    edit&&(!remoteMode||available)&&h(ChatSheet,{title:"编辑提示词",close:()=>setEdit(null)},h("div",{className:"chat-edit"},h("textarea",{"aria-label":"编辑提示词",value:edit.text,rows:6,onChange:e=>setEdit({text:e.target.value})}),h("div",{className:"prompt-actions"},h("button",{className:"tonal",onClick:()=>setEdit(null)},"取消"),h("button",{className:"filled",disabled:busy||!edit.text.trim(),onClick:()=>{apply(edit.text);setEdit(null);showToast("已带入生图提示词")}},"用于生图")))),
    h("div",{className:"chat-composer",hidden:showResults},
      image&&h("div",{className:"chat-image-preview"},image.preview&&h("img",{src:"data:image/jpeg;base64,"+image.preview,alt:"待发送参考图"}),h("span",null,"参考图已就绪"),h("button",{className:"tonal chat-round","aria-label":"移除参考图",disabled:working||!!uncertain,onClick:()=>doAction(async signal=>{await request("/prompt/clear-image",{signal});setImage(null)})},symbol(glyphs.close))),
      h("textarea",{"aria-label":"对话消息",ref:attachDraft,...ime,rows:1,disabled:working||remoteRunning||(remoteMode&&!available),placeholder:remoteMode?"输入消息，发送到电脑原会话…":"输入消息，继续修改提示词…",onChange:e=>{inputDraft(e.target.value);sizeChatDraft(e.target)}}),
      h("div",{className:"chat-composer-actions"},
        h("button",{className:"tonal chat-round","aria-label":"添加参考图",disabled:working||remoteRunning||!!uncertain||(remoteMode&&!remote?.image),onClick:()=>doAction(async signal=>{const r=await request("/prompt/choose-image",{signal});if(r.token)setImage(r)})},productIcon("image-plus")),
        h("small",null,remoteMode?"原文加密发送到电脑":cfg?.configured?((current?.guide??guide)?"发送对话与所选总纲":"发送对话至已配置 API"):"配置 API 后可发送"),
        sending?h("button",{className:"tonal",onClick:()=>pending.current?.abort()},"停止"):
        remoteRunning&&remote?.task&&!remote?.deviceMode?h("button",{className:"tonal",disabled:working,onClick:()=>doAction(async signal=>{const r=await request("/chat",{signal,data:{op:"stop",...sessionRequest(remote),task:remote.task}});acceptRemote(r,true)})},"停止"):
        h("button",{className:"filled chat-send","aria-label":"发送",disabled:working||remoteRunning||!available||(!hasDraft&&!image),onClick:send},productIcon("arrow-up")))));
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
      !settings&&engine==="api"&&h("button",{className:"tonal prompt-settings-button","aria-label":"API 设置",disabled:working||chatWorking,onClick:openSettings},productIcon("settings"))),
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
        h("label",null,h("span",{className:"config-label"},productIcon("link"),"API 地址"),h("input",{type:"url",value:cfg.url,disabled:working,onChange:e=>edit("url",e.target.value),placeholder:"https://api.example.com/v1",autoCapitalize:"none",autoComplete:"off"})),
        h("label",null,h("span",{className:"config-label"},productIcon("workflow"),"模型名称"),h("input",{value:cfg.model,disabled:working,onChange:e=>edit("model",e.target.value),placeholder:"服务商提供的模型 ID",autoCapitalize:"none",spellCheck:false,autoComplete:"off"})),
        h("label",null,h("span",{className:"config-label"},productIcon("key"),"API Key"),h("input",{type:"password",value:key,disabled:working,onChange:e=>setKey(e.target.value),placeholder:cfg.configured?"留空沿用；输入新 Key 以替换":"输入原始 API Key",autoCapitalize:"none",autoComplete:"off",spellCheck:false})),
        cfg.configured&&h("p",{className:"help prompt-key-saved",role:"status"},"Key 已加密保存，不会回显。测试使用当前填写的配置。"),
        h("label",null,h("span",{className:"config-label"},productIcon("book-open"),"生图总纲（Markdown / 文本）"),h("textarea",{ref:attachGuide,rows:7,spellCheck:false,autoCorrect:"off",disabled:working,onChange:e=>{guideBuffer.current=e.target.value}})),
        h("p",{className:"help"},"支持最大 256 KiB 文本，可先精简历史配置和不必要的个人信息。"),
        h("div",{className:"prompt-actions"},h("button",{className:"tonal",disabled:working,onClick:()=>action("/prompt/choose-guide",{},r=>{if(typeof r.guide==="string"){guideBuffer.current=r.guide;if(guideField.current)guideField.current.value=r.guide}})},"导入 .md"),
          h("button",{className:"filled",disabled:working||!cfg.url.trim()||!cfg.model.trim(),onClick:()=>action("/prompt/save",{url:cfg.url,model:cfg.model,key,guide:guideBuffer.current},r=>{setConfig(r);setKey("");setNote("配置已加密保存");setSettings(false)})},"保存配置")),
        h("div",{className:"prompt-actions"},
          h("button",{className:"tonal",disabled:working||!cfg.url.trim()||!cfg.model.trim()||(!cfg.configured&&!key.trim()),onClick:()=>action("/prompt/test",{url:cfg.url,model:cfg.model,key},r=>setNote(r.message+" · 测试不会保存修改"))},"测试当前连接"),
          cfg.configured&&h("button",{className:"tonal",disabled:working,onClick:()=>setConfirmReset(!confirmReset)},confirmReset?"取消清除":"清除配置"),
          cfg.configured&&confirmReset&&h("button",{className:"tonal",disabled:working,onClick:()=>action("/prompt/reset",{},r=>{setConfig(r);setKey("");setImage(null);setConfirmReset(false);setNote("配置已清除")})},"确认清除")))
    :!quick?h(ChatWorkbench,{key:engine,engine,activeTab,cfg,busy,apply,openSettings,style,onBusy:setChatWorking}):h(React.Fragment,null,
      h("section",{className:"prompt-model-card"},h("span",{className:"prompt-model-icon"},productIcon("key")),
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
          image?.preview?h("img",{alt:"已选择的参考图",src:"data:image/jpeg;base64,"+image.preview}):productIcon("image-plus"),
          h("span",null,image?"更换参考图":"选择参考图",h("small",null,image?image.width+" × "+image.height+" · "+Math.ceil(image.bytes/1024)+" KiB":"从手机选择一张图片"))),
        needImage&&image&&h("button",{className:"tonal",disabled:working,onClick:()=>action("/prompt/clear-image",{},()=>setImage(null))},"移除参考图"),
        cfg?.configured&&h("p",{className:"help privacy-note"},symbol("M4 11V8a8 8 0 0 1 16 0v3M4 11h16v10H4ZM12 15v2"),"仅在点击优化时发送"+(needText?"初稿":"")+(needImage?(needText?"、参考图":"参考图"):"")+"和总纲至 "+configuredHost()+"。"),
        h("div",{className:"prompt-actions primary-action"},
          h("button",{className:"filled",disabled:!canRun,onClick:()=>action("/prompt/rewrite",{prompt:needText?inputBuffer.current:"",token:needImage?(image?.token||""):"",style},r=>acceptResult(r.text))},
            productIcon("wand-sparkles"),working?"处理中…":"优化提示词"),
          working&&h("button",{className:"tonal",onClick:()=>active.current?.abort()},"取消"))),
      result&&h("section",{className:"prompt-card prompt-result",ref:resultRef},
        h("div",{className:"prompt-toolbar"},h("h2",null,"优化结果"),h("span",{className:"help",ref:resultCount},resultBuffer.current.length+" 字符")),
        h("label",null,"可编辑结果",h("textarea",{key:result,ref:attachResult,rows:12,spellCheck:false,autoCorrect:"off",disabled:working,onChange:e=>resultChanged(e.target.value)})),
        h("div",{className:"prompt-actions primary-action"},
          h("button",{className:"filled",disabled:working||busy||!hasResultText,onClick:()=>{apply(resultBuffer.current);showToast("已带入生图提示词")}},productIcon("file-input"),"用于生图"),
          h("button",{className:"tonal",disabled:working,onClick:async()=>{try{await navigator.clipboard.writeText(resultBuffer.current);setNote("已复制");showToast("已复制提示词")}catch{setNote("复制失败，请长按选择文本")}}},productIcon("copy"),"复制结果")),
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

const EMPTY_STUDIO_PARAMS=Object.freeze({});
function Studio({ visible, paired, photos, setDrawing, draft }) {
  const [workflow, select] = useState("turbo"),
    [prompt, write] = useState(""),
    [negative, writeNegative] = useState(""),
    [seed, setSeed] = useState("");
  const [negativeOpen,setNegativeOpen]=useState(false);
  const [busy, working] = useState(false),
    [note, say] = useState(""),
    [result, show] = useState(null);
  const [saving, setSaving] = useState(false),saveLock=useRef(false);
  const [steps,setSteps]=useState(null);
  const visibleNow=useRef(visible),wakeStatus=useRef(null);
  visibleNow.current=visible;
  useEffect(()=>{
    const wake=()=>{if(visibleNow.current&&!document.hidden)wakeStatus.current?.()};
    for(const event of ["foreground","online"])window.addEventListener(event,wake);
    document.addEventListener("visibilitychange",wake);
    return()=>{for(const event of ["foreground","online"])window.removeEventListener(event,wake);document.removeEventListener("visibilitychange",wake)};
  },[]);
  useEffect(()=>{if(visible&&!document.hidden)wakeStatus.current?.()},[visible]);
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
      const sizes=data.resolutionControl===1&&!legacy?Object.fromEntries(data.workflows.filter(x=>x&&Object.prototype.hasOwnProperty.call(items,x.id)&&validResolution(x.resolution)).map(x=>[x.id,x.resolution])):{};
      select(old=>ids.includes(old)?old:ids[0]||"");
      editSizes(old=>Object.fromEntries(Object.entries(old).filter(([id,fields])=>sizes[id]&&validSize(sizes[id],fields))));
      const skipped=(data.unavailable||0)+(data.omitted||0);
      const notice=legacy?"电脑已连接 · 旧版插件，请手动选择已配置的模板":
        (ids.length?"已连接 · "+ids.length+" 个已授权工作流":"已连接 · 暂无可用工作流，请检查电脑端 comfy-go.json")+
        (skipped?" · "+skipped+" 项未加载":"");
      const controls=Object.fromEntries((data.workflows||[]).filter(x=>x&&Object.prototype.hasOwnProperty.call(items,x.id)&&x.controls).map(x=>[x.id,x.controls]));
      setCatalog({items,sizes,controls,jobs:data.jobs===2,resolutionControl:data.resolutionControl===1,live:data.progress===1,state:legacy?"legacy":"ready",notice,extended:data.upload && data.upload.version===1 && data.upload.part===8192 && data.upload.max>=1048576});
    }catch(e){
      if(scan.current===c && !c.signal.aborted)setCatalog({items:{},state:"error",notice:e.message+" · 可重试或手动选择旧版模板"});
    }finally{if(scan.current===c)scan.current=null}
  }
  useEffect(()=>{
    if(visible && paired && !busy)discover();
    return ()=>{if(scan.current)scan.current.abort();scan.current=null};
  },[visible,paired]);
  const retryTask=useRef(null);
  const [resume,setResume]=useState(()=>/^[a-f0-9]{32}$/.test(localStorage.drawTask)?localStorage.drawTask:"");
  function remember(task){
    if(task)localStorage.drawTask=task;else localStorage.removeItem("drawTask");
    setResume(task);
  }
  const [parameters,edit]=useState({});
  const controls=catalog.controls?.[workflow];
  const params=parameters[workflow]||EMPTY_STUDIO_PARAMS;
  function setParam(key,value){
    const next={...params};
    if(value==="")delete next[key];else next[key]=value;
    edit({...parameters,[workflow]:next});
  }
  const optionsInvalid=Object.entries(params).some(([key,v])=>{
    const rule=controls?.[key];
    if(!rule)return true;
    if(key==="reference_task")return !/^[a-f0-9]{32}$/.test(v);
    return rule.choices?!rule.choices.includes(v):
      !Number.isFinite(Number(v))||Number(v)<rule.min||Number(v)>rule.max||key==="steps"&&!Number.isInteger(Number(v));
  })||!!negative&&controls?.negative_prompt===false;
  const spec=catalog.sizes?.[workflow];
  const fields=spec?(sizeEdits[workflow]||{width:String(spec.width),height:String(spec.height)}):null;
  const sizeInvalid=!!spec&&!validSize(spec,fields);
  const changedSize=spec&&!sizeInvalid&&(fields.width!==String(spec.width)||fields.height!==String(spec.height));
  const setSize=value=>editSizes(old=>({...old,[workflow]:value}));
  const resetSize=()=>editSizes(old=>{const next={...old};delete next[workflow];return next});
  // Progress and queue updates don't change the exact UTF-8 task payload.
  // Re-encode only after the user edits a submission field (including advanced controls).
  const [submission,encoded,totalBytes]=React.useMemo(()=>{
    const value={op:"submit",workflow,prompt,...Object.fromEntries(Object.entries(params).map(([k,v])=>[k,k==="steps"||k==="cfg"?Number(v):v])),...(negative!==""?{negative_prompt:negative}:{}),...(seed!==""?{seed:Number(seed)}:{}),
      ...(changedSize?{width:Number(fields.width),height:Number(fields.height)}:{})};
    const json=JSON.stringify(value);
    return [value,json,new TextEncoder().encode(json).length+42];
  },[workflow,prompt,params,negative,seed,changedSize,fields?.width,fields?.height]);
  const tooLarge=totalBytes>1048576;
  const needsExtension=!catalog.extended && (negative!==""||totalBytes>12288);
  const retrying=retryTask.current && retryTask.current.encoded===encoded;
  const invalid = seed !== "" && (!/^\d+$/.test(seed) || Number(seed) > 2147483647);
  async function generate(recover=false) {
    if (busy || current.current || (!recover&&(invalid || optionsInvalid || sizeInvalid || !prompt.trim() || tooLarge || needsExtension || !ready))) return;
    const task = recover?resume:retrying ? retryTask.current.task : Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
    const control = new AbortController(),
      signal = control.signal;
    current.current = control;
    const durable=!!catalog.jobs||recover;
    const timer = durable?null:setTimeout(() => control.abort(), 900000);
    setSteps(null);
    working(true);
    setDrawing(true);
    say("正在连接电脑…");
    show(null);
    const send = (data) => request("/draw", { data: { ...data, task }, signal,
      progress:data.op==="submit"?pct=>say("正在加密上传 · "+pct+"%"):undefined });
    let submitted=recover||!!(retrying && retryTask.current.submitted);
    if(!recover)retryTask.current={task,encoded,submitted};
    try {
      if(durable)remember(task);
      if(!submitted)await send(submission);
      submitted=true;
      if(!recover)retryTask.current.submitted=true;
      say(recover?"正在恢复原任务…":"电脑已接收任务");
      let failures=0,uncertainRuns=0,missingRuns=0,wait=0,claim=recover;
      // Query the actual queue immediately after a confirmed submission (or
      // the user's explicit recovery), then poll one request at a time.
      const delay=ms=>new Promise(resolve=>{
        if(signal.aborted)return resolve();
        const done=()=>{clearTimeout(delayTimer);signal.removeEventListener("abort",done);if(wakeStatus.current===done)wakeStatus.current=null;resolve()};
        const delayTimer=setTimeout(done,ms);
        wakeStatus.current=done;signal.addEventListener("abort",done,{once:true});
      });
      const ordinary=catalog.live?950:3500;
      while (!signal.aborted) {
        if(wait)await delay(visibleNow.current&&!document.hidden?wait:Math.max(wait,6000));
        if(signal.aborted)break;
        let r;
        const op=claim?"claim":"status";claim=false;
        try {
          r=await send(op==="claim"?{op}:durable?{op,detail:true}:{op});
          failures=0;
        } catch(e){
          setSteps(null);
          // The legacy status endpoint reports a confirmed execution failure as
          // HTTP 400 rather than a typed terminal state. It is not lost ACK.
          if(!durable&&!signal.aborted&&e.message==="工作流执行失败"){
            remember("");retryTask.current=null;say(e.message);return;
          }
          if(signal.aborted || !/连接|网络|中断|暂不可用|超时|fetch failed/.test(e.message) || ++failures>3)throw e;
          say("连接中断，正在恢复任务状态…");
          wait=Math.min(8000,1000*2**failures);
          continue;
        }
        if(r.state==="cancelled"||r.state==="failed"){
          remember("");retryTask.current=null;say(r.error||"任务已结束");return;
        }
        if(["offline","history_missing","submission_unknown","result_unavailable","awaiting_output","submitting"].includes(r.code)||
            durable&&!["queued","running","done"].includes(r.state)){
          setSteps(null);uncertainRuns++;
          missingRuns=r.code==="result_unavailable"?missingRuns+1:0;
          // No definitive failure/ACK is inferred: pause only observation and
          // retain the original opaque task for explicit same-ID recovery.
          if(durable&&(missingRuns>=3||uncertainRuns>=8)){
            say(missingRuns>=3?"原图暂不可用，原任务已保留，可恢复查询或前往电脑图库。":"暂未确认任务状态，原任务已保留，可恢复查询。");
            return;
          }
          say(r.code==="offline"?"电脑暂时离线，正在重新查询…":r.code==="result_unavailable"?"暂时无法读取结果，请检查电脑图库。":r.code==="submitting"?"电脑正在提交原任务…":"正在核实原任务，不会重复提交…");
          wait=Math.min(12000,(r.code==="submitting"?950:2000)*2**Math.min(uncertainRuns-1,3));
          continue;
        }
        uncertainRuns=missingRuns=0;
        if (r.state === "done") {
          remember("");localStorage.drawResult=task;
          edit(old=>Object.fromEntries(Object.entries(old).map(([id,{reference_task,...rest}])=>[id,rest])));
          retryTask.current=null;
          show({ ...r, task, prompt:recover?"":prompt, workflow });
          say(recover?"已取回原任务结果":"已生成 · " + workflows[workflow]);
          photos(false);
          return;
        }
        const measured=r.state==="running" && r.phase==="steps" && Number.isSafeInteger(r.value) &&
          Number.isSafeInteger(r.max) && r.value>=0 && r.value<=r.max && r.max>0;
        setSteps(old=>measured?(old&&old.node===r.node&&old.value===r.value&&old.max===r.max&&old.eta===r.eta?old:r):null);
        // Queued/unknown status needs fewer round trips than active node progress.
        wait=r.state==="queued"?Math.max(ordinary,1800):measured?ordinary:Math.max(ordinary,1300);
        say(r.state==="queued" ? (Number.isSafeInteger(r.position)&&r.position>0?"排队中 · 第 "+r.position+" 位":"排队中") :
          r.state!=="running" ? "正在确认结果…" :
          measured ? "当前节点进度" : r.phase==="saving" ? "正在保存结果…" :
          r.phase==="preparing" ? "正在准备工作流…" : "正在生成…");
      }
      if(signal.aborted)throw Error("已停止");
    } catch (e) {
      if(!signal.aborted&&!recover&&!submitted&&(!catalog.jobs||/工作流|参数|种子|分辨率|提示词|任务冲突|未提交/.test(e.message))&&!/连接|网络|中断|分片未确认|已停止|超时|fetch failed/.test(e.message)){
        retryTask.current=null;
        if(catalog.jobs)remember("");
      }
      say(control.cancelled?"任务已取消":signal.aborted ? (submitted?"已停止等待，已提交的电脑任务仍会继续。":"已停止传输。若电脑已接收，重试会沿用同一任务。") : e.message);
    } finally {
      clearTimeout(timer);
      wakeStatus.current=null;
      current.current = null;
      working(false);
      setDrawing(false);
    }
  }
  async function save() {
    if (saveLock.current||!result?.task) return;
    saveLock.current=true;
    setSaving(true);
    say("正在获取并保存原图…");
    try {
      say((await request("/original", { data: { task: result.task } })).message);
    } catch (e) {
      say(e.message);
    } finally {
      saveLock.current=false;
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
        act("停止等待",()=>current.current?.abort(),"tonal"),
        resume&&act("取消任务",async()=>{
          const control=current.current;
          try{
            const data=await request("/draw",{data:{op:"cancel",task:resume}});
            if(current.current!==control)return;
            if(data.state==="cancelled"){remember("");retryTask.current=null;control.cancelled=true;control.abort()}
            else showToast("尚未确认取消，继续查询");
          }catch(e){showToast(e.message,"error")}
        })),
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
            resume&&!busy&&h("div",null,
              act("恢复上次任务",()=>generate(true)),
              act("只移除记录",()=>{remember("");retryTask.current=null;say("已移除手机记录，电脑任务可能仍在运行。")})),
            ready&&controls&&h("details",{className:"sampling-card",key:"sampling-"+workflow},
              h("summary",{className:"resolution-summary sampling-summary"},
                productIcon("sliders"),h("span",{className:"resolution-label"},"基础采样参数"),
                h("span",{className:"resolution-value"},controls.stages.map(n=>n??"?").join("+")+" 步"),symbol(glyphs.arrow)),
              h("div",{className:"sampling-editor"},
              ...Object.entries({steps:"步数",cfg:"CFG",sampler_name:"采样器",scheduler:"调度器"}).map(([key,label])=>{
                const rule=controls[key];
                if(!rule)return h("p",{key,className:"help"},label+" · 不可编辑");
                const props={disabled:busy,value:params[key]??"",onChange:e=>setParam(key,e.target.value)};
                return h("label",{key},label,rule.choices?
                  h("select",props,h("option",{value:""},"模板 · "+rule.default),...rule.choices.map(v=>h("option",{value:v,key:v},v))):
                  h("input",{...props,type:"number",min:rule.min,max:rule.max,step:key==="steps"?1:"any",placeholder:"模板 · "+rule.default}));
              }),
              controls.reference_task&&localStorage.drawResult&&h("label",null,
                h("input",{type:"checkbox",disabled:busy,checked:!!params.reference_task,
                  onChange:e=>setParam("reference_task",e.target.checked?localStorage.drawResult:"")}),"以上次生图结果为参考"),
              act("恢复采样默认值",()=>edit({...parameters,[workflow]:{}}),"tonal",busy))),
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
            controls?.negative_prompt===false&&h("p",{className:"help"},"此模板没有独立负向节点。"),
            (catalog.extended&&controls?.negative_prompt!==false || negative!=="") && h("div",{className:"negative-card"},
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
            optionsInvalid&&h("p",{role:"alert"},"请清除不支持的参数或修正超出范围的数值。"),
            !busy && act(retrying?"重试同一任务":"开始生成", ()=>generate(), "filled wide", !!resume||optionsInvalid||saving || invalid || sizeInvalid || !prompt.trim() || tooLarge || needsExtension || !ready),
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
                typeof result.preview==="string"&&result.preview&&h("img", { src: "data:image/jpeg;base64," + result.preview, alt: "生成结果预览" }),
                h("p", null, result.width + " × " + result.height + " · 种子 " + result.seed),
                act(saving ? "保存中…" : "保存原图", save, "filled", saving),
                act("打开图库", () => photos(true)),
                result.prompt&&act("复制提示词", async () => {
                  try {
                    await navigator.clipboard.writeText(result.prompt);
                    say("提示词已复制");
                  } catch {
                    say("请长按提示词复制");
                  }
                }),
                h("p", null, catalog.jobs?"原图保存在电脑图库。":"原图链接自提交起有效一小时，之后请从图库保存。"),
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
// Product-only static exports from Kubai Icons (see Kubai-Icons.LICENSE).
const productIcons = {"sliders":[["defs",{},[["mask",{"id":"sliders-m0","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M13.5 6A3 3 0 1 1 19.5 6A3 3 0 1 1 13.5 6Z","fill":"#000","stroke":"#000","strokeWidth":"5.5","strokeLinejoin":"round"},[]],["path",{"d":"M4.5 18A3 3 0 1 1 10.5 18A3 3 0 1 1 4.5 18Z","fill":"#000","stroke":"#000","strokeWidth":"5.5","strokeLinejoin":"round"},[]]]],["mask",{"id":"sliders-m1","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M13.5 6A3 3 0 1 1 19.5 6A3 3 0 1 1 13.5 6Z","fill":"#000","stroke":"#000","strokeWidth":"5.5","strokeLinejoin":"round"},[]],["path",{"d":"M4.5 18A3 3 0 1 1 10.5 18A3 3 0 1 1 4.5 18Z","fill":"#000","stroke":"#000","strokeWidth":"5.5","strokeLinejoin":"round"},[]]]],["mask",{"id":"sliders-m2","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M4.5 18A3 3 0 1 1 10.5 18A3 3 0 1 1 4.5 18Z","fill":"#000","stroke":"#000","strokeWidth":"5.5","strokeLinejoin":"round"},[]]]]]],["g",{"mask":"url(#sliders-m0)"},[["path",{"d":"M3 6L21 6","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]],["g",{"mask":"url(#sliders-m1)"},[["path",{"d":"M3 18L21 18","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]],["g",{"mask":"url(#sliders-m2)"},[["path",{"d":"M13.5 6A3 3 0 1 1 19.5 6A3 3 0 1 1 13.5 6Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]],["path",{"d":"M4.5 18A3 3 0 1 1 10.5 18A3 3 0 1 1 4.5 18Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"history":[["path",{"d":"M12 13L12 8.75","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M12 13L15.825 13","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M4.281 10.865A8.25 8.25 0 1 1 6.416 18.834","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M2.93 7.26L4.281 10.865L7.886 9.514","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"folder-open":[["path",{"d":"M2 6.06C2 4.797 2 3.996 2.498 3.498C2.996 3 3.797 3 5.06 3L7.602 3C8.138 3 8.521 3 8.829 3.148C9.137 3.296 9.376 3.595 9.711 4.013L10.76 5.324C10.983 5.603 11.142 5.803 11.347 5.901C11.553 6 11.808 6 12.165 6L14.95 6C16.622 6 17.682 6 18.341 6.659C19 7.318 19 8.378 19 10.05L19 11L19.823 11C20.721 11 21.243 11 21.512 11.363C21.782 11.726 21.633 12.225 21.374 13.086L19.77 18.434C19.452 19.493 19.237 20.209 18.706 20.605C18.174 21 17.427 21 16.321 21L7.85 21C5.435 21 3.904 21 2.952 20.048C2 19.096 2 17.565 2 15.15Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M19 11H5L2.47 19.433","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"rotate-ccw":[["path",{"d":"M4.484 9.966A8.25 8.25 0 1 0 7.518 5.992","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M11.148 7.274L7.518 5.992L8.8 2.362","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"download":[["path",{"d":"M12 3L12 16.2","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M6.5 10.7L12 16.2L17.5 10.7","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M3 14L3 15C3 16.591 3.632 18.117 4.757 19.243C5.883 20.368 7.409 21 9 21L15 21C16.591 21 18.117 20.368 19.243 19.243C20.368 18.117 21 16.591 21 15L21 14","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"monitor":[["path",{"d":"M2 7.5C2 5.643 2 4.464 2.732 3.732C3.464 3 4.643 3 6.5 3L17.5 3C19.357 3 20.536 3 21.268 3.732C22 4.464 22 5.643 22 7.5L22 11.5C22 13.357 22 14.536 21.268 15.268C20.536 16 19.357 16 17.5 16L6.5 16C4.643 16 3.464 16 2.732 15.268C2 14.536 2 13.357 2 11.5Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M12 16L12 21M8 21L16 21","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"palette":[["path",{"d":"M5.778 12.418A1.44 1.44 0 1 1 8.658 12.418A1.44 1.44 0 1 1 5.778 12.418Z","fill":"var(--icon-secondary)"},[]],["path",{"d":"M7.807 8.068A1.44 1.44 0 1 1 10.687 8.068A1.44 1.44 0 1 1 7.807 8.068Z","fill":"var(--icon-secondary)"},[]],["path",{"d":"M12.589 7.65A1.44 1.44 0 1 1 15.469 7.65A1.44 1.44 0 1 1 12.589 7.65Z","fill":"var(--icon-secondary)"},[]],["path",{"d":"M14.419 21.703A10 10 0 1 1 21.703 14.419A5.356 5.356 0 0 0 14.419 21.703Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"layers":[["path",{"d":"M3 17.04L12 20.82L21 17.04","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M3 12.44L12 16.22L21 12.44","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M6.265 9.211C4.308 8.389 3.423 8.018 3.423 7.22C3.423 6.422 4.308 6.051 6.265 5.229L10.954 3.259C11.386 3.078 11.698 2.947 12 2.947C12.302 2.947 12.614 3.078 13.046 3.259L17.735 5.229C19.692 6.051 20.577 6.422 20.577 7.22C20.577 8.018 19.692 8.389 17.735 9.211L13.046 11.181C12.614 11.362 12.302 11.493 12 11.493C11.698 11.493 11.386 11.362 10.954 11.181Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"cloud-download":[["path",{"d":"M12 14L12 20M8.8 16.8L12 20L15.2 16.8","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M5.226 15.6A6.425 6.425 0 1 1 15.296 8H16.5A4.625 4.625 0 0 1 18.951 16.547","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"image":[["defs",{},[["mask",{"id":"image-c1-0","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M2 9.85C2 7.435 2 5.904 2.952 4.952C3.904 4 5.435 4 7.85 4L16.15 4C18.565 4 20.096 4 21.048 4.952C22 5.904 22 7.435 22 9.85L22 14.15C22 16.565 22 18.096 21.048 19.048C20.096 20 18.565 20 16.15 20L7.85 20C5.435 20 3.904 20 2.952 19.048C2 18.096 2 16.565 2 14.15Z","fill":"none","stroke":"#000","strokeWidth":"4.5","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M2 9.85C2 7.435 2 5.904 2.952 4.952C3.904 4 5.435 4 7.85 4L16.15 4C18.565 4 20.096 4 21.048 4.952C22 5.904 22 7.435 22 9.85L22 14.15C22 16.565 22 18.096 21.048 19.048C20.096 20 18.565 20 16.15 20L7.85 20C5.435 20 3.904 20 2.952 19.048C2 18.096 2 16.565 2 14.15Z","fill":"#fff","fillRule":"evenodd"},[]]]]]],["g",{"mask":"url(#image-c1-0)"},[["path",{"d":"M6.589 20A12.8 12.8 0 0 1 22 13.641","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]],["path",{"d":"M5.6 9.44A1.84 1.84 0 1 1 9.28 9.44A1.84 1.84 0 1 1 5.6 9.44Z","fill":"var(--icon-secondary)"},[]],["path",{"d":"M2 9.85C2 7.435 2 5.904 2.952 4.952C3.904 4 5.435 4 7.85 4L16.15 4C18.565 4 20.096 4 21.048 4.952C22 5.904 22 7.435 22 9.85L22 14.15C22 16.565 22 18.096 21.048 19.048C20.096 20 18.565 20 16.15 20L7.85 20C5.435 20 3.904 20 2.952 19.048C2 18.096 2 16.565 2 14.15Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"bot-message-square":[["path",{"d":"M9 12L9 16M15 12L15 16","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M12 3.5L12 6","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M10.5 2.5A1.5 1.5 0 1 1 13.5 2.5A1.5 1.5 0 1 1 10.5 2.5Z","fill":"currentColor"},[]],["path",{"d":"M2 14.2C2 11.228 2 9.343 3.172 8.172C4.343 7 6.228 7 9.2 7L15 7C17.772 7 19.657 7 20.828 8.172C22 9.343 22 11.228 22 14L22 14C22 16.772 22 18.657 20.828 19.828C19.657 21 17.772 21 15 21L2 21Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"copy":[["defs",{},[["mask",{"id":"copy-m0","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M9 13.5C9 11.643 9 10.464 9.732 9.732C10.464 9 11.643 9 13.5 9L16.5 9C18.357 9 19.536 9 20.268 9.732C21 10.464 21 11.643 21 13.5L21 16.5C21 18.357 21 19.536 20.268 20.268C19.536 21 18.357 21 16.5 21L13.5 21C11.643 21 10.464 21 9.732 20.268C9 19.536 9 18.357 9 16.5Z","fill":"#000","stroke":"#000","strokeWidth":"5.5","strokeLinejoin":"round"},[]]]]]],["g",{"mask":"url(#copy-m0)"},[["path",{"d":"M3 7.5C3 5.643 3 4.464 3.732 3.732C4.464 3 5.643 3 7.5 3L10.5 3C12.357 3 13.536 3 14.268 3.732C15 4.464 15 5.643 15 7.5L15 10.5C15 12.357 15 13.536 14.268 14.268C13.536 15 12.357 15 10.5 15L7.5 15C5.643 15 4.464 15 3.732 14.268C3 13.536 3 12.357 3 10.5Z","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]],["path",{"d":"M9 13.5C9 11.643 9 10.464 9.732 9.732C10.464 9 11.643 9 13.5 9L16.5 9C18.357 9 19.536 9 20.268 9.732C21 10.464 21 11.643 21 13.5L21 16.5C21 18.357 21 19.536 20.268 20.268C19.536 21 18.357 21 16.5 21L13.5 21C11.643 21 10.464 21 9.732 20.268C9 19.536 9 18.357 9 16.5Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"pencil":[["defs",{},[["mask",{"id":"pencil-c1-0","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M4.637 21.425C3.334 21.877 2.701 22.096 2.302 21.698C1.904 21.299 2.123 20.666 2.575 19.363L3.884 15.59L15.799 3.676C16.716 2.758 17.316 2.158 18.062 2.158C18.807 2.158 19.407 2.758 20.324 3.676L20.324 3.676C21.242 4.593 21.842 5.193 21.842 5.938C21.842 6.684 21.242 7.284 20.324 8.201L8.41 20.116Z","fill":"none","stroke":"#000","strokeWidth":"4.5","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M4.637 21.425C3.334 21.877 2.701 22.096 2.302 21.698C1.904 21.299 2.123 20.666 2.575 19.363L3.884 15.59L15.799 3.676C16.716 2.758 17.316 2.158 18.062 2.158C18.807 2.158 19.407 2.758 20.324 3.676L20.324 3.676C21.242 4.593 21.842 5.193 21.842 5.938C21.842 6.684 21.242 7.284 20.324 8.201L8.41 20.116Z","fill":"#fff","fillRule":"evenodd"},[]]]]]],["g",{"mask":"url(#pencil-c1-0)"},[["path",{"d":"M15.375 4.1L19.9 8.625","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]],["path",{"d":"M4.637 21.425C3.334 21.877 2.701 22.096 2.302 21.698C1.904 21.299 2.123 20.666 2.575 19.363L3.884 15.59L15.799 3.676C16.716 2.758 17.316 2.158 18.062 2.158C18.807 2.158 19.407 2.758 20.324 3.676L20.324 3.676C21.242 4.593 21.842 5.193 21.842 5.938C21.842 6.684 21.242 7.284 20.324 8.201L8.41 20.116Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"file-input":[["defs",{},[["mask",{"id":"file-input-m0","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M2 12L15 12M12 9L15 12L12 15","fill":"none","stroke":"#000","strokeWidth":"5.5","strokeLinecap":"round","strokeLinejoin":"round"},[]]]]]],["path",{"d":"M2 12L15 12M12 9L15 12L12 15","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["g",{"mask":"url(#file-input-m0)"},[["path",{"d":"M6 7.85C6 5.435 6 3.904 6.952 2.952C7.904 2 9.435 2 11.85 2L16.15 2C18.565 2 20.096 2 21.048 2.952C22 3.904 22 5.435 22 7.85L22 16.15C22 18.565 22 20.096 21.048 21.048C20.096 22 18.565 22 16.15 22L11.85 22C9.435 22 7.904 22 6.952 21.048C6 20.096 6 18.565 6 16.15","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]]],"message-square-plus":[["path",{"d":"M12 8L12 16M8 12L16 12","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M2 11.2C2 8.228 2 6.343 3.172 5.172C4.343 4 6.228 4 9.2 4L14.8 4C17.772 4 19.657 4 20.828 5.172C22 6.343 22 8.228 22 11.2L22 12.8C22 15.772 22 17.657 20.828 18.828C19.657 20 17.772 20 14.8 20L2 20Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"book-open":[["defs",{},[["mask",{"id":"book-open-c1-0","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M12 8A3 3 0 0 1 15 5L20.25 5C20.714 5 21.159 5.184 21.487 5.513C21.816 5.841 22 6.286 22 6.75L22 16.25C22 16.714 21.816 17.159 21.487 17.487C21.159 17.816 20.714 18 20.25 18L15 18A3 3 0 0 0 12 21A3 3 0 0 0 9 18L3.75 18C3.286 18 2.841 17.816 2.513 17.487C2.184 17.159 2 16.714 2 16.25L2 6.75C2 6.286 2.184 5.841 2.513 5.513C2.841 5.184 3.286 5 3.75 5L9 5A3 3 0 0 1 12 8Z","fill":"none","stroke":"#000","strokeWidth":"4.5","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M12 8A3 3 0 0 1 15 5L20.25 5C20.714 5 21.159 5.184 21.487 5.513C21.816 5.841 22 6.286 22 6.75L22 16.25C22 16.714 21.816 17.159 21.487 17.487C21.159 17.816 20.714 18 20.25 18L15 18A3 3 0 0 0 12 21A3 3 0 0 0 9 18L3.75 18C3.286 18 2.841 17.816 2.513 17.487C2.184 17.159 2 16.714 2 16.25L2 6.75C2 6.286 2.184 5.841 2.513 5.513C2.841 5.184 3.286 5 3.75 5L9 5A3 3 0 0 1 12 8Z","fill":"#fff","fillRule":"evenodd"},[]]]]]],["g",{"mask":"url(#book-open-c1-0)"},[["path",{"d":"M12 8L12 21","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]],["path",{"d":"M12 8A3 3 0 0 1 15 5L20.25 5C20.714 5 21.159 5.184 21.487 5.513C21.816 5.841 22 6.286 22 6.75L22 16.25C22 16.714 21.816 17.159 21.487 17.487C21.159 17.816 20.714 18 20.25 18L15 18A3 3 0 0 0 12 21A3 3 0 0 0 9 18L3.75 18C3.286 18 2.841 17.816 2.513 17.487C2.184 17.159 2 16.714 2 16.25L2 6.75C2 6.286 2.184 5.841 2.513 5.513C2.841 5.184 3.286 5 3.75 5L9 5A3 3 0 0 1 12 8Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"image-plus":[["path",{"d":"M5.6 9.44A1.84 1.84 0 1 1 9.28 9.44A1.84 1.84 0 1 1 5.6 9.44Z","fill":"var(--icon-secondary)"},[]],["path",{"d":"M13.75 20L7.85 20C5.435 20 3.904 20 2.952 19.048C2 18.096 2 16.565 2 14.15L2 9.85C2 7.435 2 5.904 2.952 4.952C3.904 4 5.435 4 7.85 4L16.15 4C18.565 4 20.096 4 21.048 4.952C22 5.904 22 7.435 22 9.85","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M6.589 20A12.8 12.8 0 0 1 15.287 13.291","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M19 14L19 20M16 17L22 17","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"arrow-up":[["path",{"d":"M12 20.7L12 4.7M4.5 12.2L12 4.7L19.5 12.2","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"settings":[["path",{"d":"M9.125 12A2.875 2.875 0 1 1 14.875 12A2.875 2.875 0 1 1 9.125 12Z","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M9.191 5.218C9.063 5.271 8.933 5.146 8.981 5.016L9.716 3.034C9.819 2.758 9.954 2.394 10.237 2.197C10.52 2 10.909 2 11.203 2L12.797 2C13.091 2 13.48 2 13.763 2.197C14.046 2.394 14.181 2.758 14.284 3.034L15.019 5.016C15.067 5.146 14.937 5.271 14.809 5.218L14.809 5.218C14.681 5.165 14.678 4.985 14.804 4.927L16.725 4.045C16.992 3.923 17.346 3.761 17.685 3.822C18.025 3.883 18.3 4.157 18.507 4.365L19.635 5.493C19.843 5.7 20.117 5.975 20.178 6.315C20.239 6.654 20.077 7.008 19.955 7.275L19.073 9.196C19.015 9.322 18.835 9.319 18.782 9.191L18.782 9.191C18.729 9.063 18.854 8.933 18.984 8.981L20.966 9.716C21.242 9.819 21.606 9.954 21.803 10.237C22 10.52 22 10.909 22 11.203L22 12.797C22 13.091 22 13.48 21.803 13.763C21.606 14.046 21.242 14.181 20.966 14.284L18.984 15.019C18.854 15.067 18.729 14.937 18.782 14.809L18.782 14.809C18.835 14.681 19.015 14.678 19.073 14.804L19.955 16.725C20.077 16.992 20.239 17.346 20.178 17.685C20.117 18.025 19.843 18.3 19.635 18.507L18.507 19.635C18.3 19.843 18.025 20.117 17.685 20.178C17.346 20.239 16.992 20.077 16.725 19.955L14.804 19.073C14.678 19.015 14.681 18.835 14.809 18.782L14.809 18.782C14.937 18.729 15.067 18.854 15.019 18.984L14.284 20.966C14.181 21.242 14.046 21.606 13.763 21.803C13.48 22 13.091 22 12.797 22L11.203 22C10.909 22 10.52 22 10.237 21.803C9.954 21.606 9.819 21.242 9.716 20.966L8.981 18.984C8.933 18.854 9.063 18.729 9.191 18.782L9.191 18.782C9.319 18.835 9.322 19.015 9.196 19.073L7.275 19.955C7.008 20.077 6.654 20.239 6.315 20.178C5.975 20.117 5.7 19.843 5.493 19.635L4.365 18.507C4.157 18.3 3.883 18.025 3.822 17.685C3.761 17.346 3.923 16.992 4.045 16.725L4.927 14.804C4.985 14.678 5.165 14.681 5.218 14.809L5.218 14.809C5.271 14.937 5.146 15.067 5.016 15.019L3.034 14.284C2.758 14.181 2.394 14.046 2.197 13.763C2 13.48 2 13.091 2 12.797L2 11.203C2 10.909 2 10.52 2.197 10.237C2.394 9.954 2.758 9.819 3.034 9.716L5.016 8.981C5.146 8.933 5.271 9.063 5.218 9.191L5.218 9.191C5.165 9.319 4.985 9.322 4.927 9.196L4.045 7.275C3.923 7.008 3.761 6.654 3.822 6.315C3.883 5.975 4.157 5.7 4.365 5.493L5.493 4.365C5.7 4.157 5.975 3.883 6.315 3.822C6.654 3.761 7.008 3.923 7.275 4.045L9.196 4.927C9.322 4.985 9.319 5.165 9.191 5.218Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"link":[["path",{"d":"M10.25 6H8A6 6 0 0 0 8 18H10.25","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M13.75 6H16A6 6 0 0 1 16 18H13.75","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M7.5 12L16.5 12","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"workflow":[["defs",{},[["mask",{"id":"workflow-c1-0","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M3 7A4 4 0 1 1 11 7A4 4 0 1 1 3 7Z","fill":"none","stroke":"#000","strokeWidth":"4.5","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M-12 -12H36V36H-12ZM3 7A4 4 0 1 1 11 7A4 4 0 1 1 3 7Z","fill":"#fff","fillRule":"evenodd"},[]]]],["mask",{"id":"workflow-c1-1","maskUnits":"userSpaceOnUse","x":"-6","y":"-6","width":"36","height":"36"},[["rect",{"x":"-6","y":"-6","width":"36","height":"36","fill":"#fff"},[]],["path",{"d":"M13 15.7C13 14.585 13 13.879 13.439 13.439C13.879 13 14.585 13 15.7 13L18.3 13C19.415 13 20.121 13 20.561 13.439C21 13.879 21 14.585 21 15.7L21 18.3C21 19.415 21 20.121 20.561 20.561C20.121 21 19.415 21 18.3 21L15.7 21C14.585 21 13.879 21 13.439 20.561C13 20.121 13 19.415 13 18.3Z","fill":"none","stroke":"#000","strokeWidth":"4.5","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M-12 -12H36V36H-12ZM13 15.7C13 14.585 13 13.879 13.439 13.439C13.879 13 14.585 13 15.7 13L18.3 13C19.415 13 20.121 13 20.561 13.439C21 13.879 21 14.585 21 15.7L21 18.3C21 19.415 21 20.121 20.561 20.561C20.121 21 19.415 21 18.3 21L15.7 21C14.585 21 13.879 21 13.439 20.561C13 20.121 13 19.415 13 18.3Z","fill":"#fff","fillRule":"evenodd"},[]]]]]],["g",{"mask":"url(#workflow-c1-1)"},[["g",{"mask":"url(#workflow-c1-0)"},[["path",{"d":"M7 11L7 14C7 14.796 7.316 15.559 7.879 16.121C8.441 16.684 9.204 17 10 17L13 17","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]]]],["path",{"d":"M3 7A4 4 0 1 1 11 7A4 4 0 1 1 3 7Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M13 15.7C13 14.585 13 13.879 13.439 13.439C13.879 13 14.585 13 15.7 13L18.3 13C19.415 13 20.121 13 20.561 13.439C21 13.879 21 14.585 21 15.7L21 18.3C21 19.415 21 20.121 20.561 20.561C20.121 21 19.415 21 18.3 21L15.7 21C14.585 21 13.879 21 13.439 20.561C13 20.121 13 19.415 13 18.3Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"key":[["path",{"d":"M3 15.6A5.4 5.4 0 1 1 13.8 15.6A5.4 5.4 0 1 1 3 15.6Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M12.218 11.782L21.729 2.271M19.572 4.428L21.269 6.125M17.31 6.69L19.007 8.388","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]],"wand-sparkles":[["path",{"d":"M2.3 21.7L13.75 10.25M16.25 7.75L21.7 2.3","fill":"none","stroke":"var(--icon-secondary)","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M5.16 4.347C5.713 2.945 5.956 2.33 6.5 2.33C7.044 2.33 7.287 2.945 7.84 4.347L8.07 4.93L8.653 5.16C10.055 5.713 10.67 5.956 10.67 6.5C10.67 7.044 10.055 7.287 8.653 7.84L8.07 8.07L7.84 8.653C7.287 10.055 7.044 10.67 6.5 10.67C5.956 10.67 5.713 10.055 5.16 8.653L4.93 8.07L4.347 7.84C2.945 7.287 2.33 7.044 2.33 6.5C2.33 5.956 2.945 5.713 4.347 5.16L4.93 4.93Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]],["path",{"d":"M16.897 16.897C17.213 16.095 17.456 15.48 18 15.48C18.544 15.48 18.787 16.095 19.103 16.897L19.103 16.897L19.103 16.897C19.905 17.213 20.52 17.456 20.52 18C20.52 18.544 19.905 18.787 19.103 19.103L19.103 19.103L19.103 19.103C18.787 19.905 18.544 20.52 18 20.52C17.456 20.52 17.213 19.905 16.897 19.103L16.897 19.103L16.897 19.103C16.095 18.787 15.48 18.544 15.48 18C15.48 17.456 16.095 17.213 16.897 16.897L16.897 16.897Z","fill":"none","stroke":"currentColor","strokeWidth":"2","strokeLinecap":"round","strokeLinejoin":"round"},[]]]};
function ProductIcon({name}){
  const uid="dsh-icon-"+React.useId().replace(/[^a-z0-9_-]/gi,"");
  function element(node,index){
    const [tag,attributes,children]=node,props={key:index};
    for(const [key,value] of Object.entries(attributes)){
      props[key]=key==="id"?uid+"-"+value:value.replace(/url\(#([^)]*)\)/g,(_m,id)=>"url(#"+uid+"-"+id+")");
    }
    return h(tag,props,...children.map(element));
  }
  return h("svg",{className:"line-icon config-icon",width:22,height:22,viewBox:"0 0 24 24",fill:"none",focusable:"false","aria-hidden":true},...(productIcons[name]||[]).map(element));
}
function productIcon(name){return h(ProductIcon,{name})}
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
  const [offlineSheetOpen,setOfflineSheetOpen]=useState(false);
  const lookupOwner=useRef(null);
  // A foreground event from the permissions screen must not replace the
  // accepted offer and unmount its transfer. Release on any terminal path.
  function holdOffer(controller){
    lookupOwner.current?.controller.abort();
    const owner={controller,installing:true};
    lookupOwner.current=owner;
    return ()=>{if(lookupOwner.current===owner)lookupOwner.current=null};
  }
  async function lookupUpdate(controller,manual){
    const previous=lookupOwner.current;
    if(previous?.installing||(!manual&&previous?.manual))return;
    previous?.controller.abort();
    lookupOwner.current={controller,manual};
    if(manual)setPromptPending(false);
    try{
      const info=await request("/updates",{signal:controller.signal,data:manual?{manual:true}:{}});
      if(!controller.signal.aborted){
        setAvailable(info);
        if(!manual)setPromptPending(info.state==="new");
      }
      return info;
    }finally{
      if(lookupOwner.current?.controller===controller)lookupOwner.current=null;
    }
  }
  useEffect(()=>{
    // One foreground owner: never let a late launch lookup overwrite an explicit check.
    const inspect=()=>lookupUpdate(new AbortController(),false).catch(()=>{});
    inspect();
    window.addEventListener("foreground",inspect);
    return ()=>{window.removeEventListener("foreground",inspect);lookupOwner.current?.controller.abort()};
  },[]);
  useEffect(()=>{
    if (!promptPending || !available || !device) return;
    if (updates) {setPromptPending(false);return;}
    if (modal || offlineSheetOpen || viewing || drawing || tab===1 || tab===3 || document.hidden) return;
    setPromptPending(false);
    showUpdates("offer");
  },[device,available,promptPending,modal,offlineSheetOpen,viewing,tab,drawing,updates]);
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
    const initial = dialog.querySelector("#offerTitle,.updates .close-sheet") || dialog.querySelector('[aria-checked="true"],.acts button:not(.danger)') || dialog.querySelector("button:not([disabled])");
    if (initial) initial.focus({preventScroll:true});
    siblings.forEach(s => { s.setAttribute("inert",""); s.setAttribute("aria-hidden","true"); });
    function trap(e) {
      if (e.key !== "Tab") return;
      const controls = Array.from(dialog.querySelectorAll("input,button:not([disabled])"))
        .filter(el => el.tabIndex >= 0);
      const first = controls[0], last = controls[controls.length-1];
      if (!dialog.contains(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        e.preventDefault();
        const target = e.shiftKey ? last : first;
        if (target) target.focus({preventScroll:true});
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
    if (revoke) document.querySelector(".lg-dialog .acts button:not(.danger)").focus({preventScroll:true});
    if (!modal) setClosing(false);
  }, [revoke,modal]);
  const [zoom, setZoom] = useState({ x: 0, y: 0, k: 1 });
  const gesture = useRef(null);
  const refresh = useRef(null);
  const offline = useRef(false);
  const failedTiles = useRef(new Set());
  const [saved, setSaved] = useState(new Set());
  const [checked,setChecked]=useState(new Set());
  const [damaged,setDamaged]=useState(new Set());
  const [heldCache,setHeldCache]=useState({held:0,unindexed:0});
  const [unavailable,setUnavailable]=useState(false);
  // "Saved" is an authenticated marker plus all expected part lengths.
  // Only a native full-original verification may award the solid check.
  const cacheRows=useRef(null);
  const cacheRefresh=useRef({timer:null,controller:null,dirty:false,alive:true});
  function offlineIndex(data){
    if(!Array.isArray(data.saved))return;
    // Avoid tearing down the viewport loader on identical periodic snapshots.
    const merge=ids=>previous=>previous.size===ids.length&&ids.every(id=>previous.has(id))?previous:new Set(ids);
    const savedIds=new Set(data.saved);
    const verified=Array.isArray(data.verified)?data.verified.filter(id=>savedIds.has(id)):[];
    setSaved(merge(data.saved));
    setChecked(merge(verified));
    setDamaged(merge(Array.isArray(data.damaged)?data.damaged:[]));
    // Native snapshot counts only. Older snapshots omit them; never scan
    // storage here or treat preserved, inaccessible cache as saved originals.
    const count=value=>Number.isSafeInteger(value)&&value>=0?value:0;
    const held=count(data.held),unindexed=count(data.unindexed);
    setHeldCache(old=>old.held===held&&old.unindexed===unindexed?old:{held,unindexed});
  }
  function queueCacheStatus(){
    const state=cacheRefresh.current;
    if(!state.alive)return;
    state.dirty=true;
    if(state.timer||state.controller)return;
    // Coalesce neighboring original completions. This is the local index,
    // not a network list, and never runs once for each loaded grid thumbnail.
    state.timer=setTimeout(async()=>{
      state.timer=null;
      if(!state.alive)return;
      state.dirty=false;
      const controller=new AbortController();
      state.controller=controller;
      try{
        const data=await request("/recent",{signal:controller.signal});
        const rows=cacheRows.current;
        // The full-image verification may finish while a network list replaces
        // a same-ID image. Never attach old markers to a new revision.
        if(!controller.signal.aborted&&state.alive&&rows&&Array.isArray(data.items)&&
          rows.length===data.items.length&&rows.every((v,i)=>{
            const next=data.items[i];return next&&v.id===next.id&&v.bytes===next.bytes&&v.mtime===next.mtime&&v.rev===next.rev;
          })){
          offlineIndex(data);
          setStorageError(data.storageError);
        }
      }catch{}finally{
        if(state.controller===controller)state.controller=null;
        if(state.dirty&&state.alive)queueCacheStatus();
      }
    },70);
  }
  useEffect(()=>{
    const state=cacheRefresh.current;state.alive=true;
    return()=>{state.alive=false;clearTimeout(state.timer);state.timer=null;state.dirty=false;state.controller?.abort();state.controller=null};
  },[]);
  function lostTile(){queueCacheStatus()}
  // Keep an invalidated original in the viewer while it can still be retried.
  // Closing or moving away immediately restores the offline-only filter.
  const items = React.useMemo(() => (only ? all.filter(x=>saved.has(x.id)||x.id===active) : all), [all,only,saved,active]);
  const activeIndex = items.findIndex((item) => item.id === active);
  const entering=useRef(null);
  const [photoEntry,setPhotoEntry]=useState(null);
  const photoOverlay=useRef(null),seamlessEntry=useRef(false);
  // The source geometry belongs to the protected, loaded thumbnail at this
  // moment; a lazy or clipped-away thumbnail uses the ordinary viewer fade.
  function thumbnailEntry(cell,id){
    if(document.documentElement.dataset.motion==="reduce"||matchMedia("(prefers-reduced-motion: reduce)").matches||
      !Element.prototype.animate)return null;
    const img=cell.querySelector("img");
    if(!img?.complete||!img.naturalWidth||!img.naturalHeight)return null;
    const rect=img.getBoundingClientRect(),viewport=bodyRef.current?.getBoundingClientRect();
    if(!viewport||rect.width<8||rect.height<8)return null;
    const clip={left:Math.max(rect.left,viewport.left,0),top:Math.max(rect.top,viewport.top,0),
      right:Math.min(rect.right,viewport.right,window.innerWidth),bottom:Math.min(rect.bottom,viewport.bottom,window.innerHeight)};
    if(clip.right-clip.left<8||clip.bottom-clip.top<8)return null;
    return {id,src:img.currentSrc||img.src,w:img.naturalWidth,h:img.naturalHeight,
      rect,clip,radius:parseFloat(getComputedStyle(cell).borderTopLeftRadius)||0};
  }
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
      // Protection must be enabled before capturing or showing any image layer.
      const motion=thumbnailEntry(cell,id);
      lastCell.current=cell;
      entering.current=null;
      openAt(id,0,motion);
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
      localStorage.removeItem("drawTask");localStorage.removeItem("drawResult");clearDesktopDrafts();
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
  // Shared-element transition: preserve the cropped thumbnail's aspect and
  // actual onscreen rect while moving into the fitted view; independent of
  // original download/preview swapping and the user's later zoom transform.
  React.useLayoutEffect(()=>{
    if(!photoEntry||photoEntry.id!==active)return;
    const host=photoOverlay.current,stage=stageRef.current,view=host?.parentElement;
    const end=()=>setPhotoEntry(old=>old===photoEntry?null:old);
    if(!host||!stage||!view||document.documentElement.dataset.motion==="reduce"||
      matchMedia("(prefers-reduced-motion: reduce)").matches){end();return;}
    const bounds=stage.getBoundingClientRect(),container=view.getBoundingClientRect();
    const {rect,clip,w,h,radius}=photoEntry;
    if(bounds.width<8||bounds.height<8){end();return;}
    const fit=Math.min(bounds.width/w,bounds.height/h);
    const tw=w*fit,th=h*fit,tx=bounds.left+(bounds.width-tw)/2,ty=bounds.top+(bounds.height-th)/2;
    const k=Math.max(rect.width/tw,rect.height/th);
    const ow=tw*k,oh=th*k,ox=rect.left+(rect.width-ow)/2,oy=rect.top+(rect.height-oh)/2;
    const inset=[(clip.top-oy)/k,(ox+ow-clip.right)/k,(oy+oh-clip.bottom)/k,(clip.left-ox)/k].map(n=>Math.max(0,n));
    const ghost=document.createElement("img");
    ghost.src=photoEntry.src;ghost.alt="";ghost.draggable=false;
    Object.assign(ghost.style,{left:(tx-container.left)+"px",top:(ty-container.top)+"px",width:tw+"px",height:th+"px"});
    host.appendChild(ghost);
    let motion;
    try{
      motion=ghost.animate([
        {transform:"translate("+(ox-tx)+"px,"+(oy-ty)+"px) scale("+k+")",
         clipPath:"inset("+inset.map(n=>n+"px").join(" ")+" round "+radius/k+"px)"},
        {transform:"translate(0px,0px) scale(1)",clipPath:"inset(0px 0px 0px 0px round 8px)"}
      ],{duration:258,easing:"cubic-bezier(.2,.72,.25,1)",fill:"both"});
    }catch{ghost.remove();end();return;}
    // Resize, rotation, visibility changes or an accessibility preference flip
    // simply land at the real viewer. Never retain a transition image on close.
    const preference=matchMedia("(prefers-reduced-motion: reduce)");
    const settle=()=>end();
    window.addEventListener("resize",settle);
    window.addEventListener("appearance",settle);
    document.addEventListener("visibilitychange",settle);
    preference.addListener(settle);
    motion.onfinish=end;
    const timeout=setTimeout(end,340);
    return ()=>{
      clearTimeout(timeout);motion.onfinish=null;motion.cancel();ghost.remove();
      window.removeEventListener("resize",settle);window.removeEventListener("appearance",settle);
      document.removeEventListener("visibilitychange",settle);preference.removeListener(settle);
    };
  },[active,photoEntry]);
  React.useLayoutEffect(()=>{
    if(photoEntry&&(immersive||metaOpen||zoom.k!==1))setPhotoEntry(null);
  },[immersive,metaOpen,zoom.k,photoEntry]);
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
    const box=control.getBoundingClientRect();
    pressed={el:control,id:e.pointerId,box};
    control.classList.add("lg-push");
    if (document.documentElement.dataset.motion === "reduce" || control.tagName==="SUMMARY") return;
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
      cacheRows.current=data.items;
      if (data.saved) {
        offlineIndex(data);
        setStorageError(data.storageError);
      }
      if (
        !last ||
        last.length !== data.items.length ||
        last.some(
          (v, i) =>
            v.id !== data.items[i].id || v.bytes !== data.items[i].bytes || v.mtime !== data.items[i].mtime || v.rev !== data.items[i].rev,
        )
      ) {
        if(last){
          // An in-flight sync can finish after the user opens a cached photo.
          // Never expose old parameters or actions for its same-ID replacement.
          const next=new Map(data.items.map(item=>[item.id,item]));
          let ready;
          for(const row of last){
            const current=next.get(row.id);
            if(current&&current.mtime===row.mtime&&current.bytes===row.bytes&&current.rev===row.rev)continue;
            const task=originals.current.get(row.id);
            if(task)discard(row.id,task);
            if(batchReady.current.has(row.id)){
              if(!ready)ready=new Set(batchReady.current);
              ready.delete(row.id);
            }
            if(current&&openId.current===row.id){
              openAt(null);
              showToast("图片已更换，请重新打开","error");
            }
          }
          if(ready){batchReady.current=ready;setReady(ready)}
        }
        last = data.items;
        setItems(data.items);
      }
      if (data.ready && data.ready.some((id) => !batchReady.current.has(id))) remember(data.ready);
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
          cacheRows.current=null;
          setSaved(new Set());
          setChecked(new Set());
          setDamaged(new Set());
          setHeldCache(old=>old.held||old.unindexed?{held:0,unindexed:0}:old);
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
  useEffect(()=>{
    if(!active||!jobError)return;
    const retry=()=>{if(!document.hidden&&openId.current===active)setJobRetry(n=>n+1)};
    window.addEventListener("online",retry);
    window.addEventListener("foreground",retry);
    return()=>{window.removeEventListener("online",retry);window.removeEventListener("foreground",retry)};
  },[active,jobError]);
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
      if (openId.current === id) {setImageState("error");if(device&&device.batch)queueCacheStatus();}
      else fillNeighbors();
    }
    original.onerror = fail;
    original.onload = () => {
      if(signal.aborted||tasks.get(id)!==task)return;
      if(device && device.batch)queueCacheStatus();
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
  function displayedVersion(){
    const row=items[activeIndex];
    return {bytes:row?.bytes,mtime:row?.mtime,rev:row?.rev};
  }
  const exporting=useRef(new Set());
  async function saveOriginal() {
    if(exporting.current.has(active))return;
    if (!(preview && preview.full)) {
      setSaveMessage("请等原图加载完成");
      return;
    }
    exporting.current.add(active);
    setSaveMessage("正在保存…");
    try {
      const result = await request("/save/" + active, {
        data: displayedVersion(),
        method: "POST",
        headers: { "x-gallery-action": "save" },
      });
      if (openId.current === active) setSaveMessage(result.message);
    } catch (e) {
      if (openId.current === active) setSaveMessage(e.message);
    } finally { exporting.current.delete(active); }
  }
  function openAt(id, delta = 0, motion = null) {
    if(!id)seamlessEntry.current=false;else if(motion)seamlessEntry.current=true;
    setPhotoEntry(motion);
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
      queueCacheStatus();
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
      await request("/d/" + active, { method: "DELETE", data: displayedVersion() });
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
    if (job.steps) kv.push(h("span", { key: "st" }, h("i", null, "步数"), job.stage_steps?.join(" + ")||String(job.steps)));
    if (job.cfg != null) kv.push(h("span", { key: "cfg" }, h("i", null, "CFG"), String(job.cfg)));
    if (metaOpen) {
      if (job.workflow) kv.push(h("span",{key:"workflow"},h("i",null,"工作流"),String(job.workflow)));
      if (job.model) kv.push(h("span",{key:"model"},h("i",null,"模型"),String(job.model)));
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
    if (job && job.steps) facts.push("步数 " + (job.stage_steps?.join(" + ")||job.steps));
    if (job && job.cfg != null) facts.push("CFG " + job.cfg);
    if (job && job.workflow) facts.push("工作流 " + job.workflow);
    if (job && job.model) facts.push("模型 " + job.model);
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
      else if (tab === 2 && window.backFromOfflineBatch?.()) return true;
      else if (tab === 3 && window.backFromChatResults?.()) return true;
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
      { className: "pane gallery-pane", hidden: tab !== 0 || (!!active&&!photoEntry), inert:active?"":undefined, "aria-hidden":!!active },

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
                        const isSaved=saved.has(item.id),isVerified=isSaved&&checked.has(item.id),isDamaged=damaged.has(item.id);
                        const cacheLabel=isDamaged?"原图校验失败，需重新载入":isVerified?"原图已校验，可离线查看":isSaved?"原图已保存·待校验":"";
                        const canLoad = !(device && device.batch) || ready.has(item.id) || isSaved;
                        return h(
                          "button",
                          {
                            className: canLoad ? "lg-cell" : "lg-cell waiting",
                            key: [item.id,item.mtime,item.bytes,item.rev].join("-"),
                            "data-photo": item.id,
                            onClick: (e) => enterPhoto(e.currentTarget,item.id),
                            "aria-label": label + " " + time + " 查看大图" + (cacheLabel ? "，"+cacheLabel : ""),
                          },
                          !canLoad && (unavailable?h("span",{className:"tile-hint"},"未缓存 · 等待重连"):h("span",{className:"tile-hint tile-loading",role:"status","aria-label":"正在获取预览"},h("span",{className:"lg-spinner","aria-hidden":true}))),
                          canLoad &&
                            h("img", {
                              src: API + "/t/" + item.id + ".jpg",
                              alt: "",
                              loading: "lazy",
                              decoding: "async",
                              fetchpriority: "low",
                              onLoad: e=>{
                                e.currentTarget.alt="";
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
                            (isSaved||isDamaged) &&
                              h(
                                "span",
                                {
                                  className:"lg-cache-badge",
                                  "data-verified":isVerified&&!isDamaged?"true":"false",
                                  "data-damaged":isDamaged?"true":"false",
                                  title:cacheLabel,
                                  "aria-hidden":true,
                                },
                                isDamaged?"需重载":isVerified?"✓":"已存",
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
          heldCache,
          onCacheProgress:queueCacheStatus,
          onOfflineSheet:setOfflineSheetOpen,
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
    !active ? h(Navigation, { tab, go, busy: drawing }) : photoEntry&&h("div",{className:"photo-nav",inert:"","aria-hidden":true},h(Navigation,{tab,go,busy:drawing})),
    h(JellyToast),
    active
      ? h(
          "div",
          { role:"region", "aria-label":"图片查看器", className: "lg-view" + (metaOpen ? " details" : "") + (immersive ? " immersive" : "") + (photoEntry?" photo-opening":"") + (seamlessEntry.current?" photo-seamless":"") },
          h("div",{className:"photo-entry-layer",ref:photoOverlay,"aria-hidden":true}),
          h(
            "div",
            { className: "lg-vbar" },
            button("返回图库", symbol("M15 5l-7 7 7 7"), () => openAt(null)),
            h("div",{className:"view-index"},
              h("span",{className:"lg-idx","aria-live":"polite"},activeIndex+1+" / "+items.length),
              h("span",{className:"lg-resolution"},preview && preview.full
                ? preview.width+" × "+preview.height : imageState==="error"?(damaged.has(active)?"原图校验失败":"等待重连"):progress?progress+"%":"载入原图")),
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
                            : damaged.has(active)?"原图校验失败 · 点按重新载入"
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
                  h("span",null,items[activeIndex]&&new Date(items[activeIndex].mtime*1000).toLocaleString("zh-CN")),
                  job && Object.keys(job).length>0 && button("复制参数",copied||"复制参数",copyAll)),
                jobError ? button("重试参数","读取失败，点此重试",()=>setJobRetry(n=>n+1))
                  : !job ? h("span",{role:"status"},"正在读取生成参数…")
                  : !Object.keys(job).length ? "生成参数未知，未找到可核验的记录" : null,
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
    updates && h(UpdateSheet,{lookup:lookupUpdate,holdOffer,version:device && device.version ? "v"+device.version : "Android",initial:available,compact:updates==="offer",close:dismiss,closing}),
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

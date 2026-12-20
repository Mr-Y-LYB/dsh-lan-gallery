window.__ModuleLoader__.load({
  id: "dsh-lan-gallery",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;

    const API = "/api/lan-gallery";
    const POLL_MS = 7500;
    const STYLE_ID = "dsh-lan-gallery-style";
    const CSS = `
      .lg-root{position:relative;height:100%;min-height:0;overflow:hidden;--fg:var(--dsw-alias-label-primary,#292824);--muted:var(--dsw-alias-label-secondary,#6c6962);
        --line:var(--dsw-alias-border-l1,#deddd9);--box:var(--dsw-alias-bg-layer-2,#efeeeb);
        --card:var(--dsh-claude-card,var(--dsw-alias-bg-layer-1,#fff));
        --accent:var(--dsh-tone-accent,var(--dsw-alias-brand-primary,#4265cb));
        --hover:var(--dsh-claude-hover-bg,var(--dsw-alias-interactive-bg-hover,#80808018));
        --pad:clamp(12px,2.2vw,28px);font-family:inherit;font-size:14px;line-height:1.5;color:var(--fg);
        background:transparent;container-type:inline-size;-webkit-font-smoothing:antialiased;isolation:isolate}
      .lg-root *{box-sizing:border-box}
      .lg-root button,.lg-root a{display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:44px;min-height:44px;background:none;color:inherit;border:0;padding:0 9px;cursor:pointer;font:inherit;border-radius:14px;text-decoration:none;touch-action:manipulation}
      .lg-root button:active,.lg-root a:active{background:#ffffff1f}
      .lg-root button:focus-visible,.lg-root a:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
      .lg-head,.lg-vbar,.lg-tools,.lg-row{display:flex;align-items:center;gap:6px}
      .lg-head{padding:8px var(--pad);height:66px}
      .lg-heading{flex:1;min-width:0}
      .lg-name{font-size:17px;font-weight:600;letter-spacing:.03em}
      .lg-status{display:flex;align-items:center;color:var(--muted);font-size:12px;gap:6px;white-space:nowrap}
      .lg-status:before{content:"";width:6px;height:6px;background:var(--accent);border-radius:50%}
      .lg-status.err:before{background:#ffb375}
      .lg-head button{color:var(--muted);background:transparent;border-radius:var(--dsw-radius-xl,12px)}
      .lg-head button.on{background:var(--hover);color:var(--accent)}
      .lg-body{position:absolute;top:66px;left:0;right:0;bottom:0;overflow:auto;overscroll-behavior:contain;padding:0 var(--pad) 28px;padding-bottom:max(28px,env(safe-area-inset-bottom))}
      .lg-section{display:flex;align-items:center;gap:9px;padding:12px 0 9px;font-size:14px;font-weight:600;letter-spacing:.02em}
      .lg-section small{font-weight:400;color:var(--muted);font-size:12px}
      .lg-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(154px,1fr));gap:7px}
      .lg-grid.compact{grid-template-columns:repeat(auto-fill,minmax(105px,1fr));gap:4px}
      @media(max-width:540px){.lg-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.lg-grid.compact{grid-template-columns:repeat(3,minmax(0,1fr))}}
      .lg-grid .lg-cell,.lg-skel{display:block;position:relative;width:100%;padding:0 0 122%;overflow:hidden;border-radius:11px;background:var(--box)}
      .compact .lg-cell{border-radius:6px;padding-bottom:100%}
      .lg-cell img{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover}
      .lg-cell .t{position:absolute;left:0;bottom:0;right:0;text-align:left;padding:21px 10px 7px;color:white;font-size:11px;font-variant-numeric:tabular-nums;background:linear-gradient(transparent,#0009)}
      .compact .t{display:none}
      .lg-center{margin:12% auto 0;max-width:360px;text-align:center;padding:26px 10px;color:var(--muted)}
      .lg-center b,.lg-dialog h3{display:block;color:var(--fg);font-size:19px;font-weight:600;margin:0 0 9px}
      .lg-root .lg-save{background:var(--accent);color:var(--dsh-tone-on-accent,var(--dsw-alias-label-primary-inverted,#fff));font-weight:600;margin-top:16px;width:100%}
      .lg-view,.lg-scrim{position:absolute;top:0;left:0;right:0;bottom:0;z-index:4;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#faf9f7)}
      .lg-vbar,.lg-tools{flex:none;padding:5px 10px;background:var(--card);backdrop-filter:blur(24px)}
      .lg-idx{flex:1;text-align:center;font-variant-numeric:tabular-nums;color:var(--muted);font-size:13px}
      .lg-vbar .danger,.lg-dialog .danger{color:var(--dsw-alias-state-error-primary,#ca5044)}
      .lg-stage{position:relative;min-height:0;flex:1;overflow:hidden;display:flex;align-items:center;justify-content:center;touch-action:none}
      .lg-stage img{display:block;width:100%;height:100%;object-fit:contain;user-select:none;-webkit-user-select:none}
      .lg-meta{flex:none;display:flex;flex-direction:column;min-height:0;background:var(--card);backdrop-filter:blur(24px)}
      .lg-meta.open{height:45%}
      .lg-tools{justify-content:space-between;padding-bottom:max(5px,env(safe-area-inset-bottom))}
      .lg-tools button{gap:6px;font-size:13px}
      .lg-tools .accent{color:var(--accent);background:var(--hover)}
      .lg-info{padding:10px 18px 20px;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere;white-space:pre-wrap;line-height:1.8;user-select:text}
      .lg-info small{display:block;color:var(--muted);margin:12px 0 5px}
      .lg-facts{display:flex;flex-wrap:wrap;gap:6px}
      .lg-facts span{border-radius:7px;padding:4px 8px;font-size:12px;background:var(--box)}
      .lg-facts i{color:var(--muted);font-style:normal;margin-right:6px}
      .lg-scrim{z-index:8;background:#15151766;justify-content:center;align-items:center;padding:12px;backdrop-filter:blur(7px)}
      .lg-dialog{width:100%;max-width:398px;max-height:100%;overflow:auto;padding:22px;border:1px solid var(--line);border-radius:22px;background:var(--card);backdrop-filter:blur(36px) saturate(140%);box-shadow:0 15px 60px #0005}
      .lg-dialog p{color:var(--muted);line-height:1.75;margin:10px 0;white-space:pre-wrap;overflow-wrap:anywhere}
      .lg-dialog .acts{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}
      .lg-dialog input,.lg-dialog code{display:block;background:var(--box);border:1px solid var(--line);color:var(--fg);padding:13px;border-radius:10px;font-size:16px;width:100%;overflow-wrap:anywhere;user-select:text}
      .lg-dialog code{color:var(--accent);font:16px/1.6 monospace;text-align:center}
      @container(max-width:540px){.lg-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.lg-grid.compact{grid-template-columns:repeat(3,minmax(0,1fr))}}
      .lg-head button:hover,.lg-tools button:hover{background:var(--hover)}
      .lg-info{background:var(--card)}
      .lg-dialog button:disabled{opacity:.6}
      @media(orientation:landscape) and (min-width:550px){
        .lg-view.details{padding-right:38%}.lg-view.details .lg-meta{position:absolute;right:0;top:0;bottom:0;width:38%;height:auto}
        .details .lg-tools{flex-wrap:wrap;gap:0}.lg-info{padding:8px 14px}
      }
      @media(max-height:480px){.lg-center{margin-top:0}.lg-vbar,.lg-tools{padding-top:0;padding-bottom:0}.lg-head{height:60px}.lg-body{top:60px}}
      @media(hover:hover){.lg-root button:hover,.lg-root a:hover{filter:brightness(1.2);box-shadow:inset 0 0 0 1px var(--line)}}
    `;
    function ensureStyle() {
      if (typeof document === "undefined") return;
      const existing=document.getElementById(STYLE_ID);
      if (existing) {if(existing.textContent!==CSS) existing.textContent=CSS;return}
      const tag = document.createElement("style");
      tag.id = STYLE_ID;
      tag.textContent = CSS;
      document.head.appendChild(tag);
    }

    function RefreshIcon({ size = 22 }) {
      return h(
        "svg",
        {
          width: size, height: size, viewBox: "0 0 24 24", fill: "none",
          stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round",
        },
        h("path", { d: "M20 11a8 8 0 10-2.3 5.7" }),
        h("path", { d: "M20 4v7h-7" }),
      );
    }

    function TrashIcon({ size = 22 }) {
      return h(
        "svg",
        {
          width: size, height: size, viewBox: "0 0 24 24", fill: "none",
          stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round",
        },
        h("path", { d: "M4 7h16" }),
        h("path", { d: "M10 11v6M14 11v6" }),
        h("path", { d: "M6 7l1 13h10l1-13" }),
        h("path", { d: "M9 7V4h6v3" }),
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
              style: {
                padding: "16px",
                font: "13px/1.7 -apple-system,sans-serif",
                color: "#FFB4AB",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              },
            },
            "面板渲染出错：",
            h("br"),
            text,
            h("br"),
            h("br"),
            h("span", { style: { opacity: 0.6 } }, "把这段文字发给助手即可定位。"),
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


    function symbol(d) {
      return h("svg",{width:21,height:21,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:1.8,strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":true},h("path",{d}));
    }
    function button(label,child,onClick,className="") {
      return h("button",{type:"button",title:label,"aria-label":label,onClick,className},child);
    }
    async function request(path,options={}) {
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),path==="/list"||path==="/pair"?32000:62000);
      try {
        const result=await fetch(API+path,{...options,cache:"no-store",signal:controller.signal});
        if(!result.ok) throw Error((await result.json()).error||"连接失败");
        return await result.json();
      } finally {clearTimeout(timeout)}
    }
    function Panel() {
      ensureStyle();
      const [items,setItems]=useState([]);
      const [active,setActive]=useState(null);
      const [job,setJob]=useState(null);
      const [metaOpen,setMetaOpen]=useState(false);
      const [copied,setCopied]=useState("");
      const [confirming,setConfirming]=useState(false);
      const [showOriginal,setShowOriginal]=useState(true);
      const [viewSrc,setViewSrc]=useState("");
      const [compact,setCompact]=useState(()=>localStorage.getItem("lg-grid")!=="large");
      const [device,setDevice]=useState(null);
      const [error,setError]=useState("");
      const [connecting,setConnecting]=useState(false);
      const [code,setCode]=useState("");
      const [busy,setBusy]=useState(false);
      const [message,setMessage]=useState("");
      const [reload,setReload]=useState(0);
      const [zoom,setZoom]=useState({x:0,y:0,k:1});
      const gesture=useRef(null);
      const refresh=useRef(null);
      const offline=useRef(false);
      const activeIndex=items.findIndex(item=>item.id===active);
      const needsPair=device&&!device.source&&!device.paired;
      function closeSettings(){setCode("");setMessage("");setConnecting(false)}
      function settings(){setCode("");setMessage("");setConnecting(true)}
      async function pair(action) {
        setBusy(true);setMessage("");
        try {
          const data=await request(action,{method:"POST",headers:{"x-gallery-action":"pair","x-gallery-code":code.replace(/[\s-]/g,"")}});
          if(action==="/disconnect"){closeSettings();if(!device.source) setItems([])}
          else if(device.source) {
            const result=action==="/code"?data:await request("/code",{method:"POST",headers:{"x-gallery-action":"pair"}});
            setCode(result.code || "");
          } else {setItems([]);closeSettings()}
          refresh.current();
        } catch(e){setMessage(e.message)}
        finally {setBusy(false)}
      }
      useEffect(()=>{
        localStorage.removeItem("lan-gallery-source");
        localStorage.removeItem("lan-gallery-token");
        let alive=true,running=false,again=false,timer,failures=0;
        async function load(){
          clearTimeout(timer);
          if(!alive || document.hidden) return;
          if(running){again=true;return}
          running=true;
          try {
            const info=await request("/device");
            if(!alive) return;
            setDevice(info);
            if(info.source || info.paired){
              const data=await request("/list");
              if(!alive) return;
              setItems(data.items);
              setActive(old=>old&&data.items.some(row=>row.id===old)?old:null);
              if(offline.current || failures) setReload(n=>n+1);
              offline.current=false;
            }
            setError("");failures=0;
          } catch(e) {
            if(alive){setError("正在重连");failures++}
          } finally {
            running=false;
            if(alive&&!document.hidden) timer=setTimeout(load,again?0:failures?Math.min(30000,1500*2**failures):POLL_MS);
            again=false;
          }
        }
        refresh.current=load;
        load();
        document.addEventListener("visibilitychange",load);
        window.addEventListener("online",load);
        return ()=>{alive=false;clearTimeout(timer);window.removeEventListener("online",load);document.removeEventListener("visibilitychange",load)};
      },[]);
      useEffect(()=>{
        if(!active) return;
        let cancelled=false;
        setJob(null);setCopied("");setZoom({x:0,y:0,k:1});
        request("/j/"+active).then(data=>{if(!cancelled)setJob(data)}).catch(()=>{if(!cancelled){setJob({});offline.current=true}});
        return ()=>{cancelled=true};
      },[active,reload]);
      useEffect(()=>{
        if(!active) {setViewSrc("");return}
        setViewSrc(API+"/t/"+active+".jpg");
        if(!showOriginal) return;
        const pre=new Image();
        pre.onload=()=>setViewSrc(pre.src);
        pre.onerror=()=>{offline.current=true};
        pre.src=API+(device?.source?"/i/":"/v/")+active;
        return ()=>{pre.onload=pre.onerror=null;pre.removeAttribute("src")};
      },[active,showOriginal,reload]);
      function openAt(id){
        setActive(id);setMetaOpen(false);setConfirming(false);setViewSrc("");setJob(null);
      }
      function step(delta){
        if(items.length>1) openAt(items[(activeIndex+delta+items.length)%items.length].id);
      }
      function touchStart(e){
        const [a,b]=e.touches;
        gesture.current={x:a.clientX,y:a.clientY,zoom,d:b?Math.hypot(b.clientX-a.clientX,b.clientY-a.clientY):0};
      }
      function touchMove(e){
        const g=gesture.current;
        if(!g)return;
        const [a,b]=e.touches;
        if(g.d && b){
          const k=Math.min(5,Math.max(1,g.zoom.k*Math.hypot(b.clientX-a.clientX,b.clientY-a.clientY)/g.d));
          setZoom({x:0,y:0,k});
        } else if(g.zoom.k>1){
          const limit=(g.zoom.k-1)/2;
          const bound=(v,w)=>Math.max(-w*limit,Math.min(w*limit,v));
          setZoom({x:bound(g.zoom.x+a.clientX-g.x,e.currentTarget.clientWidth),y:bound(g.zoom.y+a.clientY-g.y,e.currentTarget.clientHeight),k:g.zoom.k});
        }
      }
      function touchEnd(e){
        const g=gesture.current;
        gesture.current=null;
        if(!g||g.d||g.zoom.k>1)return;
        const dx=e.changedTouches[0].clientX-g.x,dy=e.changedTouches[0].clientY-g.y;
        if(Math.abs(dx)>48 && Math.abs(dx)>Math.abs(dy)*1.6)step(dx<0?1:-1);
        else if(dy>90 && Math.abs(dx)<50) openAt(null);
      }
      useEffect(()=>{
        if(!active&&!connecting)return;
        const key=e=>{
          if(e.key==="Escape"){if(confirming)setConfirming(false);else if(connecting)closeSettings();else if(metaOpen)setMetaOpen(false);else openAt(null)}
          if(active&&!confirming && (e.key==="ArrowLeft"||e.key==="ArrowRight")) step(e.key==="ArrowRight"?1:-1);
        };
        window.addEventListener("keydown",key);
        return ()=>window.removeEventListener("keydown",key);
      },[active,items,connecting,confirming,metaOpen]);
      const doDelete = async ()=>{
        setBusy(true);
        try {
          await request("/d/"+active,{method:"DELETE"});
          setItems(list=>list.filter(row=>row.id!==active));
          openAt(null);refresh.current();
        }catch(e){setMessage(e.message)}
        finally{setBusy(false)}
      };

      const kv = [];
      if (job) {
        if (job.width) kv.push(h("span", { key: "wh" }, h("i", null, "尺寸"), job.width + "×" + job.height));
        if (job.steps) kv.push(h("span", { key: "st" }, h("i", null, "步数"), String(job.steps)));
        if (job.cfg != null) kv.push(h("span", { key: "cfg" }, h("i", null, "CFG"), String(job.cfg)));
        if (metaOpen) {
          if (job.seed != null) kv.push(h("span", { key: "sd" }, h("i", null, "种子"), String(job.seed)));
          if (job.scheduler) kv.push(h("span",{key:"schedule"},h("i",null,"调度"),String(job.scheduler)));
          if (job.sampler_name) kv.push(h("span", { key: "sp" }, h("i", null, "采样"), String(job.sampler_name)));
        }
      }

      const copyAll = useCallback(async () => {
        const lines = [];
        if (job && job.prompt) lines.push(String(job.prompt));
        if (job && job.negative_prompt) lines.push("", "Negative: " + job.negative_prompt);
        const facts = [];
        if (job && job.width) facts.push("尺寸 " + job.width + "×" + job.height);
        if (job && job.steps) facts.push("步数 " + job.steps);
        if (job && job.cfg != null) facts.push("CFG " + job.cfg);
        if (job && job.seed != null) facts.push("种子 " + job.seed);
        if (job && job.sampler_name) facts.push("采样 " + job.sampler_name);
        if (facts.length) lines.push("", facts.join(" · "));

        const text = lines.join("\n").trim();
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

      const sections=[];
      for(const row of items){
        const date=new Date(row.mtime*1000);
        const today=new Date();
        const label=date.toDateString()===today.toDateString()?"今天":date.toLocaleDateString("zh-CN",{month:"long",day:"numeric",...(date.getFullYear()===today.getFullYear()?{}:{year:"numeric"})});
        if(!sections.length||sections[sections.length-1].label!==label) sections.push({label,rows:[]});
        sections[sections.length-1].rows.push(row);
      }
      const mode=compact?"放大缩略图":"紧凑网格";
      const connection=device?.source?"连接手机":"连接电脑";
      const status=error||(!device?"连接中":needsPair?"等待配对":items.length+" 张"+(device.status?" · "+device.status:""));
      const title=device?.source?"手机配对":"连接电脑";
      const grid=compact?"lg-grid compact":"lg-grid";
      return h("div",{className:"lg-root"},
        h("div",{className:"lg-head"},
          h("div",{className:"lg-heading"},h("div",{className:"lg-name"},"电脑图库"),h("div",{className:"lg-status"+(error?" err":"")},status)),
          button(mode,symbol(compact?"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z":"M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18"),()=>{localStorage.setItem("lg-grid",compact?"large":"compact");setCompact(!compact)}),
          button("刷新",h(RefreshIcon),()=>{setReload(n=>n+1);refresh.current()}),
          device&&button(connection,symbol("M8 8V6a4 4 0 0 1 8 0v2M6 8h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM12 13v3"),settings,"on")
        ),
        h("div",{className:"lg-body"},
          needsPair?h("div",{className:"lg-center"},h("b",null,"把电脑图库带到手机上"),"在电脑端打开「电脑图库」，点右上角的锁，获取配对码。",button("配对电脑","配对电脑",settings,"lg-save")):
          items.length?sections.map(({label,rows})=>h("section",{key:label},
            h("div",{className:"lg-section"},label,h("small",null,rows.length+" 张")),
            h("div",{className:grid},rows.map(item=>{
              const time=new Date(item.mtime*1000).toTimeString().slice(0,5);
              return h("button",{className:"lg-cell",key:item.id,onClick:()=>openAt(item.id),"aria-label":label+" "+time+" 查看大图"},
                h("img",{src:API+"/t/"+item.id+".jpg",key:reload,alt:"",loading:"lazy",decoding:"async",fetchpriority:"low",
                  onError:e=>{offline.current=true;e.target.alt="等待重连"}}),
                h("span",{className:"t"},time));
            }))
          )) :error?h("div",{className:"lg-center"},h("b",null,"暂时连不上电脑"),"请确认电脑上的 Harness 正在运行，网络恢复后会自动重连。",button("立即重试","立即重试",()=>refresh.current(),"lg-save")):
          !device?h("div",{className:grid},Array.from({length:9},(_,i)=>h("div",{className:"lg-skel",key:i}))):
          h("div",{className:"lg-center"},h("b",null,"还没有图片"),"新生成的图片会自动出现在这里。")
        ),
        active?h("div",{className:"lg-view"+(metaOpen?" details":"")},
          h("div",{className:"lg-vbar"},
            button("返回图库",symbol("M15 5l-7 7 7 7"),()=>openAt(null)),
            h("span",{className:"lg-idx"},(activeIndex+1)+" / "+items.length),
            button(showOriginal?"切换省流":"加载原图",showOriginal?"省流":"高清",()=>setShowOriginal(!showOriginal)),
            h("a",{href:API+"/i/"+active,download:"gallery-"+active,title:"保存原图","aria-label":"保存原图"},symbol("M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5")),
            button("移到回收目录",h(TrashIcon),()=>{setMessage("");setConfirming(true)},"danger")
          ),
          h("div",{className: "lg-stage",onTouchStart:touchStart,onTouchMove:touchMove,onTouchEnd:touchEnd,onTouchCancel:()=>{gesture.current=null},
            onDoubleClick:()=>setZoom({x:0,y:0,k:zoom.k===1?2.5:1}),
            onClick:()=>{if(metaOpen)setMetaOpen(false)}},
            viewSrc ? h("img",{src:viewSrc,alt:"图片加载中",draggable:false,style:{transform:"translate("+zoom.x+"px,"+zoom.y+"px) scale("+zoom.k+")"}}):null
          ),
          h("div",{className: "lg-meta"+(metaOpen?" open":"")},
            h("div",{className:"lg-tools"},
              button("上一张",symbol("M15 5l-7 7 7 7"),()=>step(-1)),
              button("生成参数",metaOpen?"收起参数":"生成参数",()=>setMetaOpen(!metaOpen),"accent"),
              button("复制参数",copied||"复制",copyAll),
              button("下一张",symbol("M9 5l7 7-7 7"),()=>step(1))
            ),
            metaOpen&&h("div",{className:"lg-info"},
              h("div",{className:"lg-facts"},kv),
              !job?"正在读取…":!Object.keys(job).length?"未找到生成参数":null,
              job?.prompt&&h("small",null,"提示词"),job?.prompt,
              job?.negative_prompt&&h("small",null,"负面提示词"),job?.negative_prompt)
          )
        ):null,
        connecting&&h("div",{className:"lg-scrim"},h("div",{className:"lg-dialog",role:"dialog","aria-label":title},
          h("h3",null,title),
          device.source?h(React.Fragment,null,
            h("p",null,device.status||"启用后，电脑会在 Harness 运行期间保持加密连接。"),
            code?h("code",null,code.match(/.{4}/g).join(" ")):null,
            h("p",null,"手机 DSH Go → 本机引擎 → 电脑图库，输入配对码。请勿分享给他人。"),
            !code&&button("获取配对码",busy?"请稍候…":device.paired?"显示配对码":"启用跨网并生成配对码",()=>!busy&&pair(device.paired?"/code":"/pair"),"lg-save")
          ):h(React.Fragment,null,
            h("p",null,"输入电脑「电脑图库」右上角锁形按钮里的配对码，只需配对一次。"),
            h("input",{type:"password",value:code,onChange:e=>setCode(e.target.value),placeholder:"32 位配对码",autoComplete:"off","aria-label":"配对码"}),
            button("连接并保存",busy?"正在连接…":"连接并保存",()=>!busy&&pair("/pair"),"lg-save")
          ),
          message&&h("p",{role:"alert"},message),
          h("div",{className:"acts"},device.paired&&button("断开配对",device.source?"停用跨网":"解除配对",()=>!busy&&pair("/disconnect"),"danger"),button("关闭","关闭",closeSettings))
        )),
        confirming&&h("div",{className:"lg-scrim"},h("div",{className:"lg-dialog",role:"dialog"},
          h("h3",null,"移到回收目录？"),h("p",null,message||"这张原图会从电脑的图库移到回收目录，可在电脑上恢复。"),
          h("div",{className:"acts"},button("取消","取消",()=>!busy&&setConfirming(false)),button("确认移走",busy?"移动中…":"确认移走",()=>!busy&&doDelete(),"danger"))
        ))
      );
    }


    function Icon(props) {
      const size = (props && props.size) || 16;
      return h(
        "svg",
        {
          width: size, height: size, viewBox: "0 0 24 24", fill: "none",
          stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round",
          "aria-hidden": "true",
        },
        h("rect", { x: 3, y: 4, width: 18, height: 13, rx: 2 }),
        h("path", { d: "M3 13.5l4.2-3.6 3.4 3 3-2.4 4.4 3.8" }),
        h("circle", { cx: 8.2, cy: 8.4, r: 1.2 }),
        h("path", { d: "M7 20.5h10" }),
      );
    }

    const inject = ["slots"];

    function apply(ctx) {
      try {
        ensureStyle();
        ctx.slots.inject("main", () =>
          ctx.slots.register({ name: "main", key: "lan-gallery", inject: () => ({}) }, PanelShell),
        );
        ctx.slots.inject("sidebar.panellist", () =>
          ctx.slots.register(
            { name: "sidebar.panellist", id: "lan-gallery", order: 11, label: "电脑图库" },
            Icon,
          ),
        );
      } catch (error) {
        console.warn("[lan-gallery] panel registration failed:", error);
      }
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.__Panel = Panel;
    exports.__Shell = PanelShell;
    return module.exports;
  },
});

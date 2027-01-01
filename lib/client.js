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
    const POLL_MS = 12000;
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
      .lg-head button.on{color:var(--accent)}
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
      
      .lg-tools{justify-content:space-between;padding-bottom:max(5px,env(safe-area-inset-bottom))}
      .lg-tools button{gap:6px;font-size:13px}

      .lg-info{padding:10px 18px 20px;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere;white-space:pre-wrap;line-height:1.8;user-select:text}
      .lg-info small{display:block;color:var(--muted);margin:12px 0 5px}
      .lg-facts{display:flex;flex-wrap:wrap;gap:6px}
      .lg-facts span{border-radius:7px;padding:4px 8px;font-size:12px;background:var(--box)}
      .lg-facts i{color:var(--muted);font-style:normal;margin-right:6px}
      .lg-scrim{z-index:8;background:#15151766;justify-content:center;align-items:center;padding:12px;backdrop-filter:blur(7px)}
      .lg-dialog{width:100%;max-width:398px;max-height:100%;overflow:auto;padding:22px;border:1px solid var(--line);border-radius:22px;background:var(--card);backdrop-filter:blur(36px) saturate(140%);box-shadow:0 15px 60px #0005}
      .lg-dialog p{color:var(--muted);line-height:1.75;margin:10px 0;white-space:pre-wrap;overflow-wrap:anywhere}
      .lg-pair-dialog{max-width:540px;padding:0;display:flex;flex-direction:column;overflow:hidden;animation:lg-in .18s ease-out;border-radius:20px}
      .lg-pair-dialog .lg-pair-header,.lg-pair-dialog .lg-pair-footer{padding:10px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex:none}
      .lg-pair-header{border-bottom:1px solid var(--line)}.lg-pair-header h3{margin:0;font-size:20px;letter-spacing:.01em}
      .lg-pair-header small,.lg-pair-section small{color:var(--muted);font-size:12px;line-height:1.5}
      .lg-pair-body{padding:12px 16px 14px;display:grid;gap:10px;min-height:0;overflow:auto;overscroll-behavior:contain}
      .lg-pair-footer{border-top:1px solid var(--line)}.lg-pair-footer .lg-pair-primary{margin-left:auto}
      .lg-pair-section{border:1px solid var(--line);border-radius:14px;padding:12px;display:grid;gap:8px;min-width:0}
      .lg-pair-section h4{font-size:14px;font-weight:650;margin:0;color:var(--fg);line-height:1.4}
      .lg-pair-section p{font-size:12px;line-height:1.6;margin:0;white-space:normal}
      .lg-pair-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
      .lg-pair-section-title{display:flex;align-items:center;gap:9px;min-width:0}
      .lg-pair-icon{height:32px;width:32px;border-radius:9px;background:var(--box);color:var(--accent);display:grid;place-items:center;flex:none}
      .lg-pair-icon svg{width:18px;height:18px}
      .lg-pair-badge{display:inline-flex;gap:5px;align-items:center;flex:none;padding:4px 8px;border-radius:999px;background:var(--box);color:var(--muted);font-size:11px;white-space:nowrap}
      .lg-pair-badge:before{content:"";width:6px;height:6px;background:currentColor;border-radius:50%}
      .lg-pair-badge[data-active=true]{color:var(--accent)}
      .lg-pair-code{border:1px solid var(--line);border-radius:12px;background:var(--box);padding:10px;display:grid;gap:5px;min-width:0}
      .lg-pair-dialog .lg-pair-code code{background:none;border:0;margin:0;padding:5px;line-height:1.6;font-size:14px;word-spacing:4px;overflow-wrap:anywhere;text-align:left}
      .lg-root .lg-pair-primary{background:var(--accent);color:var(--dsh-tone-on-accent,var(--dsw-alias-label-primary-inverted,#fff));font-weight:600;padding:0 16px;border-radius:11px}
      .lg-root .lg-pair-secondary{background:var(--box);color:var(--fg);padding:0 13px;border-radius:11px;font-weight:500}
      .lg-root .lg-pair-primary:hover{background-color:var(--accent);filter:brightness(.96)}.lg-root .lg-pair-secondary:hover{background-color:var(--box);filter:brightness(.96)}
      .lg-root .lg-pair-dialog button:disabled{opacity:.48;cursor:not-allowed;transform:none;filter:none}
      .lg-pair-form{display:grid;gap:8px;min-width:0}.lg-pair-form label{font-size:12px;font-weight:600}
      .lg-pair-form select{width:100%;min-width:0;min-height:44px;background:var(--box);color:var(--fg);border:1px solid var(--line);font:inherit;font-size:13px;border-radius:10px;padding:8px 10px;line-height:1.4;text-overflow:ellipsis}
      .lg-pair-form select:focus-visible,.lg-pair-toggle input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
      .lg-pair-options{border:1px solid var(--line);border-radius:12px;overflow:hidden;display:grid;min-width:0}
      .lg-pair-toggle{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:48px;padding:7px 10px;cursor:pointer;font-size:13px}
      .lg-pair-toggle+.lg-pair-toggle{border-top:1px solid var(--line)}
      .lg-pair-toggle strong{display:block;line-height:1.3;font-weight:550}
      .lg-pair-toggle small{display:block;font-size:11px;margin-top:3px;color:var(--muted);font-weight:400}
      .lg-pair-dialog .lg-pair-toggle input[type=checkbox]{appearance:none;position:relative;width:36px;height:20px;min-width:36px;flex:none;margin:0;padding:0;border-radius:999px;background:var(--box);border:1px solid var(--line);cursor:pointer;transition:background .16s,border-color .16s}
      .lg-pair-dialog .lg-pair-toggle input[type=checkbox]:before{content:"";position:absolute;width:12px;height:12px;left:3px;top:3px;background:var(--muted);border-radius:50%;transition:transform .18s ease,background .18s ease}
      .lg-pair-dialog .lg-pair-toggle input[type=checkbox]:checked{background:var(--accent);border-color:var(--accent)}
      .lg-pair-dialog .lg-pair-toggle input[type=checkbox]:checked:before{background:var(--dsh-tone-on-accent,var(--dsw-alias-label-primary-inverted,#fff));transform:translateX(16px)}
      .lg-pair-dialog .lg-pair-toggle input[type=checkbox]:disabled{opacity:.45;cursor:not-allowed}
      @media(prefers-reduced-motion:reduce){.lg-pair-toggle input,.lg-pair-toggle input:before{transition:none!important}}
      .lg-pair-route-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.lg-pair-route-row p{flex:1;min-width:130px}
      .lg-pair-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
      .lg-pair-status{display:flex;align-items:center;gap:7px;color:var(--muted);font-size:12px;min-width:0}
      .lg-pair-status span{min-width:0;overflow-wrap:anywhere}.lg-pair-status .lg-pair-badge{flex:none}
      .lg-pair-notice{padding:9px 11px;background:var(--box);border-radius:10px}
      .lg-trusted-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;padding:9px 0;border-top:1px solid var(--line);flex-wrap:wrap}
      .lg-trusted-row aside{display:grid;gap:3px;min-width:0}
      .lg-trusted-row strong{font-size:13px;font-weight:600;overflow-wrap:anywhere}
      .lg-trusted-row samp{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;letter-spacing:.05em}
      .lg-trusted-row .lg-pair-actions{margin-left:auto}
      .lg-legacy-trust{border:0;padding:0;display:grid;gap:8px}
      .lg-legacy-trust summary{cursor:pointer;font-size:12px;color:var(--muted);padding:7px 0}
      .lg-legacy-trust[open] summary{margin-bottom:5px}
      .lg-legacy-trust[open] > div{margin-bottom:8px}
      @container(max-width:430px){.lg-pair-dialog .lg-pair-header,.lg-pair-dialog .lg-pair-footer{padding:12px 14px}.lg-pair-body{padding:12px 14px;gap:10px}.lg-pair-section{padding:12px}.lg-pair-section-title{gap:6px}.lg-pair-icon{width:28px;height:28px}}
      .lg-dialog .acts{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}
      .lg-dialog input,.lg-dialog code{display:block;background:var(--box);border:1px solid var(--line);color:var(--fg);padding:13px;border-radius:10px;font-size:16px;width:100%;overflow-wrap:anywhere;user-select:text}
      .lg-dialog code{color:var(--accent);font:16px/1.6 monospace;text-align:center}
      @container(max-width:540px){.lg-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.lg-grid.compact{grid-template-columns:repeat(3,minmax(0,1fr))}}
      .lg-root button,.lg-root a{-webkit-tap-highlight-color:transparent;appearance:none;-webkit-appearance:none;user-select:none;-webkit-user-select:none;transition:transform .14s ease,background-color .16s ease,opacity .14s ease}
      .lg-root :is(button,a):focus:not(:focus-visible){outline:none;box-shadow:none}
      @media(hover:hover) and (pointer:fine){.lg-root button:hover,.lg-root a:hover{background-color:var(--hover)}}
      .lg-root :is(button,a):active,.lg-root .lg-push{transform:scale(.92);opacity:.72}
      .lg-root .lg-cell:active,.lg-root .lg-cell.lg-push{transform:scale(.96)}
      .lg-root.in-view>.lg-body,.lg-root.in-view>.lg-head{opacity:0;visibility:hidden;pointer-events:none}
      .lg-view{--canvas:#f6f7fa;background:var(--canvas);overflow:hidden;animation:lg-in .17s ease-out}
      @media(prefers-color-scheme:dark){.lg-view{--canvas:#17181b}}
      [data-ds-dark-theme] .lg-view{--canvas:#17181b}
      .lg-vbar,.lg-tools,.lg-meta,.lg-info{background:var(--card);backdrop-filter:none}
      .lg-stage .lg-progress{z-index:1;max-width:92%;white-space:normal;text-align:center}
      .lg-stage{background:#101114;isolation:isolate}
      .lg-stage img{min-width:0;min-height:0;max-width:100%;max-height:100%}
      .lg-vbar{padding:4px 6px;gap:2px;border-bottom:1px solid var(--line)}
      .lg-vbar .lg-idx{white-space:nowrap;font-size:12px;text-align:left;padding-left:2px}
      .lg-vbar .lg-idx{text-align:center;padding-left:0;flex:none;min-width:62px}
      .lg-resolution{flex:1;min-width:0;white-space:nowrap;text-align:center;font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
      .lg-root .lg-vbar .lg-fit{font-size:13px;min-width:44px;padding:0 4px}
      .lg-progress{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:7px;border-radius:20px;background:#0b0c0eca;color:#fff;white-space:nowrap;font-size:12px;padding:6px 12px;pointer-events:none}
      .lg-progress.failure{pointer-events:auto;padding:0 5px}
      .lg-spinner,.lg-working svg{animation:lg-rotate 1s linear infinite}
      .lg-spinner{display:inline-block;width:14px;height:14px;border:2px solid #ffffff4d;border-top-color:currentColor;border-radius:50%}
      .lg-meta.open{height:auto;max-height:42%}
      .lg-meta{border-top:1px solid var(--line)}
      .lg-tools{gap:5px;justify-content:space-between;padding:5px 12px max(5px,env(safe-area-inset-bottom))}
      .lg-tools .accent{background:transparent;color:var(--fg);font-weight:500}
      .lg-tools .accent svg{width:16px;transition:transform .2s}
      .lg-meta.open .accent svg{transform:rotate(180deg)}
      .lg-info{padding:0 16px 16px;animation:lg-in .18s ease}
      .lg-caption{display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
      .lg-caption button{color:var(--accent);padding:0 6px}
      .lg-info small{font-size:12px}
      .lg-skel,.lg-cell.waiting{background:linear-gradient(105deg,var(--box) 25%,var(--hover) 45%,var(--box) 65%);background-size:250% 100%;animation:lg-load 1.5s linear infinite}
      .lg-grid .lg-cell img{animation:lg-in .2s ease-out}
      .compact .lg-skel{padding-bottom:100%}
      .lg-dialog{background:var(--dsw-alias-bg-layer-1,#fff);backdrop-filter:blur(36px)}
      @keyframes lg-in{from{opacity:.2;transform:translateY(3px)}to{opacity:1;transform:none}}
      @keyframes lg-rotate{to{transform:rotate(360deg)}}
      @keyframes lg-load{to{background-position:-250% 0}}
      @media(orientation:landscape) and (min-width:550px){
        .lg-view.details{padding-right:38%}
        .lg-view.details .lg-meta{position:absolute;right:0;top:0;bottom:0;width:38%;height:auto;max-height:none;border-top:0;border-left:1px solid var(--line)}
        .details .lg-tools{padding:1px 4px;gap:0}.lg-info{padding:0 12px 14px}
      }
      @media(max-height:480px){.lg-center{margin-top:0}.lg-vbar,.lg-tools{padding-top:0;padding-bottom:0}.lg-head{height:60px}.lg-body{top:60px}}
      @container(max-width:340px){.lg-vbar{padding:3px 0;gap:0}.lg-vbar .lg-idx{font-size:11px}.lg-resolution{font-size:11px}.lg-vbar .lg-idx{min-width:45px}}
      @media(prefers-reduced-motion:reduce){.lg-root *{transition:none!important;animation:none!important}}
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
      const cancel=()=>controller.abort();
      options.signal?.addEventListener("abort",cancel,{once:true});
      const timeout=setTimeout(cancel,path==="/device"||path==="/recent"?5000:path==="/list"||path==="/pair"?32000:65000);
      try {
        const result=await fetch(API+path,{...options,cache:"no-store",signal:controller.signal});
        if(!result.ok) throw Error((await result.json()).error||"连接失败");
        return await result.json();
      } finally {clearTimeout(timeout);options.signal?.removeEventListener("abort",cancel)}
    }
    function pairButton(label,child,onClick,className="",disabled=false) {
      return h("button",{type:"button",title:label,"aria-label":label,onClick,className,disabled},child);
    }
    function pairHeading(title,icon,active,badge){
      return h("div",{className:"lg-pair-section-head"},
        h("div",{className:"lg-pair-section-title"},h("span",{className:"lg-pair-icon"},symbol(icon)),h("h4",null,title)),
        badge&&h("span",{className:"lg-pair-badge","data-active":!!active},badge));
    }
    function ChatAccess({paired}){
      const [state,setState]=useState(null),[selected,setSelected]=useState(""),[note,setNote]=useState(""),[busy,setBusy]=useState(false),[create,setCreate]=useState(false),[models,setModels]=useState(false),[confirmDevice,setConfirmDevice]=useState("");
      const selectSession=id=>{
        setSelected(id);
        const same=state?.granted&&state.session===id;
        setCreate(!!(same&&state.permissions?.create));
        setModels(!!(same&&state.permissions?.models));
      };
      async function load(){
        setBusy(true);setNote("");
        try{
          const info=await request("/chat-access",{headers:{"x-gallery-action":"chat-list"}});
          setState(info);
          const id=info.sessions?.some(s=>s.id===selected)?selected:info.session||"";
          setSelected(id);
          setCreate(!!(info.granted&&id===info.session&&info.permissions?.create));
          setModels(!!(info.granted&&id===info.session&&info.permissions?.models));
        }catch(e){setNote(e.message)}
        finally{setBusy(false)}
      }
      useEffect(()=>{setConfirmDevice("");load()},[paired]);
      async function change(id){
        setBusy(true);setNote("");
        try{const info=await request("/chat-access",{method:"POST",headers:{"x-gallery-action":"chat-authorize","x-gallery-session":id,"x-gallery-chat-create":create?"1":"0","x-gallery-chat-model":models?"1":"0"}});
          setState(info);setNote(id?"已授权手机访问这一会话":"已撤销手机会话访问");
          if(!id){setCreate(false);setModels(false)}
        }catch(e){setNote(e.message)}
        finally{setBusy(false)}
      }
      async function deviceChange(id,approve){
        setBusy(true);setNote("");
        try{
          const info=await request("/chat-access",{method:"POST",headers:{"x-gallery-action":approve?"chat-device-approve":"chat-device-revoke","x-gallery-device":id}});
          setState(info);setConfirmDevice("");setNote(approve?"已授权此手机。现在可在手机自主选择会话。":"已撤销此手机远控授权。");
        }catch(e){setConfirmDevice("");setNote(e.message)}
        finally{setBusy(false)}
      }
      const remote=state?.deviceRemote,deviceSupported=remote?.supported===true;
      const trusted=Array.isArray(remote?.trusted)?remote.trusted:[],pending=Array.isArray(remote?.pending)?remote.pending:[];
      const granted=!!state?.granted,session=state?.sessions?.find(s=>s.id===state.session);
      const available=!!state?.sessions?.some(s=>s.id===selected&&s.state==="idle");
      const toggle=(label,description,value,set)=>h("label",{className:"lg-pair-toggle"},
        h("span",null,h("strong",null,label),h("small",null,description)),
        h("input",{type:"checkbox","aria-label":label,checked:value,disabled:busy||!available,onChange:e=>set(e.target.checked)}));
      const shortLabel=s=>{const suffix=s.id.slice(-8);return (s.label||"未命名会话")+(s.label?.endsWith(suffix)?"":" · "+suffix)+(s.state==="running"?"（运行中）":"")};
      const refreshButton=label=>pairButton(label,symbol("M20 7v5h-5M4 17v-5h5M5 10a8 8 0 0 1 14-4l1 2M19 14a8 8 0 0 1-14 4l-1-2"),load,"lg-pair-secondary",busy);
      const legacy=h(React.Fragment,null,
          h("p",null,"旧版手机仅访问所选会话，重启后需重新授权。"),
          granted&&selected!==state?.session&&h("div",{className:"lg-pair-status",role:"status"},h("span",null,"当前："+(session?.label||"已授权会话"))),
          h("div",{className:"lg-pair-form"},
            h("label",{htmlFor:"lg-authorized-session"},"选择电脑会话"),
            h("select",{id:"lg-authorized-session","aria-label":"选择要授权的 DSH 会话",value:selected,disabled:busy,onChange:e=>selectSession(e.target.value)},
              h("option",{value:""},"选择一个空闲会话"),
              ...(state?.sessions||[]).map(s=>h("option",{key:s.id,value:s.id,disabled:s.state!=="idle"},shortLabel(s))))),
          (state?.capabilities?.create||state?.capabilities?.models)&&h("div",{className:"lg-pair-form"},
            h("label",null,"额外权限（可选）"),
            h("div",{className:"lg-pair-options"},
              state.capabilities?.create&&toggle("允许手机新建同配置会话",state.capabilities?.fork?"可选择空会话或继承上下文，保留旧会话":"保留旧会话，从空上下文开始",create,setCreate),
              state.capabilities?.models&&toggle("允许手机选择电脑模型","只切换当前授权会话的模型",models,setModels))),
          h("div",{className:"lg-pair-actions"},
            !deviceSupported&&refreshButton("刷新会话列表"),
            granted&&pairButton("撤销旧版单会话授权","撤销授权",()=>change(""),"danger",busy),
            pairButton("授权所选会话",busy?"请稍候…":granted?"更新授权":"确认授权",()=>change(selected),"lg-pair-primary",busy||!available)));
      return h("section",{className:"lg-pair-section lg-chat-access","aria-label":"手机 DSH 远控授权"},
        pairHeading("手机 DSH 远控授权","M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM10 17h4",trusted.length>0||granted,trusted.length?trusted.length+" 台已授权":granted?"旧版已授权":"未授权"),
        !paired?h("p",{className:"lg-pair-notice"},"先完成设备配对，再授权远控。"):
        !state?h("div",{className:"lg-pair-status",role:"status"},busy?"正在加载授权状态…":pairButton("刷新设备授权","重新加载",load,"lg-pair-secondary")):
        deviceSupported?h(React.Fragment,null,
          h("p",null,"信任手机后，可在手机自主选择、新建 DSH 会话与模型。原生工具权限与审批仍由电脑 DSH 管理。"),
          h("small",null,"确认手机显示的设备指纹；切勿授权未知设备。重新配对会撤销全部授权。"),
          h("div",{className:"lg-pair-actions"},refreshButton("刷新设备授权")),
          !trusted.length&&!pending.length&&h("p",{className:"lg-pair-notice"},"在手机打开「电脑 DSH」发起远控请求，再刷新此处。"),
          ...pending.map(d=>h("div",{className:"lg-trusted-row",key:"pending-"+d.id},
            h("aside",null,h("strong",null,"待确认手机"),h("samp",null,d.fingerprint)),
            h("div",{className:"lg-pair-actions"},
              confirmDevice===d.id?pairButton("确认信任设备 "+d.fingerprint,"指纹一致，确认信任",()=>deviceChange(d.id,true),"lg-pair-primary",busy):pairButton("核对设备 "+d.fingerprint,"核对并授权",()=>setConfirmDevice(d.id),"lg-pair-secondary",busy),
              confirmDevice===d.id?pairButton("取消确认","取消",()=>setConfirmDevice(""),"lg-pair-secondary",busy):pairButton("拒绝设备 "+d.fingerprint,"拒绝",()=>deviceChange(d.id,false),"danger",busy)))),
          ...trusted.map(d=>h("div",{className:"lg-trusted-row",key:"trusted-"+d.id},
            h("aside",null,h("strong",null,"可信手机"),h("samp",null,d.fingerprint)),
            pairButton("撤销设备 "+d.fingerprint,"撤销",()=>deviceChange(d.id,false),"danger",busy))),
          state.supported&&h("details",{className:"lg-legacy-trust",open:granted||undefined},h("summary",null,"旧版单会话授权（兼容）"),legacy)):
        state.supported?h(React.Fragment,null,h("p",{className:"lg-pair-notice"},"当前 DSH 版本不支持设备级远控授权。"),legacy):
        h("p",{className:"lg-pair-notice"},"当前 DSH 版本缺少会话接口。"),
        note&&h("p",{role:"status",className:"lg-pair-notice"},note));
    }
    function Panel() {
      ensureStyle();
      const [items,setItems]=useState([]);
      const [active,setActive]=useState(null);
      const [job,setJob]=useState(null);
      const [metaOpen,setMetaOpen]=useState(false);
      const [copied,setCopied]=useState("");
      const [confirming,setConfirming]=useState(false);
      const [compact,setCompact]=useState(()=>localStorage.getItem("lg-grid")!=="large");
      const [device,setDevice]=useState(null);
      const [error,setError]=useState("");
      const [connecting,setConnecting]=useState(false);
      const [code,setCode]=useState("");
      const [busy,setBusy]=useState(false);
      const [message,setMessage]=useState("");
      const [zoom,setZoom]=useState({x:0,y:0,k:1});
      const gesture=useRef(null);
      const refresh=useRef(null);
      const offline=useRef(false);
      const failedTiles=useRef(new Set());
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
          } else {setItems([]);setLoaded(false);closeSettings()}
          refresh.current("pair");
        } catch(e){setMessage(e.message)}
        finally {setBusy(false)}
      }
      const [loaded,setLoaded]=useState(false);
      const [syncing,setSyncing]=useState(false);
      const [manual,setManual]=useState(false);
      const [ready,setReady]=useState(new Set());
      const [saved,setSaved]=useState(new Set());
      const [storageError,setStorageError]=useState(false);
      const [saveMessage,setSaveMessage]=useState("");
      const [retry,setRetry]=useState(0);
      const [progress,setProgress]=useState(0);
      const stageRef=useRef(null);
      const [preview,setPreview]=useState(null);
      const [imageState,setImageState]=useState("loading");
      const [jobError,setJobError]=useState(false);
      const [jobRetry,setJobRetry]=useState(0);
      const [viewRetry,setViewRetry]=useState(0);
      const bodyRef=useRef(null);
      const openId=useRef(null);
      const batchReady=useRef(new Set());
      const imageVersion=row=>row?.rev?"?rev="+encodeURIComponent(row.rev):"";
      const versionHeader=()=>items[activeIndex]?.rev?{"x-gallery-revision":items[activeIndex].rev}:{};
      const viewSrc=active && (preview?.id===active?preview.src:(!device?.batch||ready.has(active)?API+"/t/"+active+".jpg"+imageVersion(items[activeIndex]):""));
      function toggleZoom() {
        if(zoom.k!==1){setZoom({x:0,y:0,k:1});return}
        const stage=stageRef.current;
        const fit=preview?.full?Math.max(preview.width/stage.clientWidth,preview.height/stage.clientHeight)/window.devicePixelRatio:1;
        setZoom({x:0,y:0,k:fit>1.05?fit:2});
      }
      function press(e) {
        const control=e.target.closest("button,a");
        if(!control || e.pointerType==="mouse")return;
        control.classList.add("lg-push");
        clearTimeout(control.lgTimer);
        control.lgTimer=setTimeout(()=>control.classList.remove("lg-push"),155);
      }
      function remember(ids) {
        const next=new Set(batchReady.current);
        for(const id of ids)next.add(id);
        batchReady.current=next;
        setReady(next);
      }
      useEffect(()=>{
        localStorage.removeItem("lan-gallery-source");
        localStorage.removeItem("lan-gallery-token");
        let alive=true,running=false,again=false,timer,failures=0,first=true;
        let last=null;
        function accept(data) {
          if(data.saved){
            setSaved(new Set(data.saved));
            setStorageError(data.storageError);
          }
          const same=(a,b)=>a.id===b?.id&&a.bytes===b.bytes&&a.mtime===b.mtime&&a.rev===b.rev;
          if(!last||last.length!==data.items.length||last.some((row,i)=>!same(row,data.items[i]))){
            const next=new Map(data.items.map(row=>[row.id,row]));
            // A delayed first sync can replace an already open offline image.
            // Retire its parameters, pending actions and decoded neighbors together.
            const stale=new Set((last||[]).filter(row=>!same(row,next.get(row.id))).map(row=>row.id));
            if(stale.size){
              if(stale.has(openId.current))openAt(null);
              pending.current=pending.current.filter(id=>!stale.has(id));
              for(const id of stale){
                const task=originals.current.get(id);
                if(task)discard(id,task);
              }
              batchReady.current=new Set([...batchReady.current].filter(id=>!stale.has(id)));
              setReady(batchReady.current);
            }
            last=data.items;
            setItems(data.items);
          }
          if(data.ready?.some(id=>!batchReady.current.has(id)))remember(data.ready);
          setLoaded(true);
        }
        async function load(event){
          clearTimeout(timer);
          if(!alive || (document.hidden && !first && event))return;
          if(running){if(event==="pair")again=true;return}
          if(openId.current && event!=="recover"){timer=setTimeout(load,POLL_MS);return}
          running=true;
          setSyncing(true);
          try {
            const info=await request("/device");
            if(!alive)return;
            setDevice(info);
            if(info.source || info.paired){
              if(info.batch && (first || failures)) {
                const recent=await request("/recent");
                if(!alive)return;
                if(recent.items.length)accept(recent);
              }
              const data=await request(info.batch && !last && !failures?"/feed":"/list");
              if(!alive)return;
              first=false;
              accept(data);
              if(failures || offline.current){
                for (const img of failedTiles.current) if(img.isConnected)img.src=img.src;
                failedTiles.current.clear();setRetry(n=>n+1);offline.current=false;
              }
            }else{
              first=true;last=null;
              setSaved(new Set());
              batchReady.current=new Set();setReady(batchReady.current);
            }
            setError("");failures=0;
            return info.paired;
          }catch{
            if(alive){
              failures++;
              if(!last || failures>=2)setError(last?.length?"离线 · 正在重连":"正在重连");
            }
          }finally{
            running=false;
            if(alive){setSyncing(false);setManual(false)}
            if(alive&&!document.hidden)timer=setTimeout(load,again?0:failures?Math.min(30000,1000*2**failures):POLL_MS);
            again=false;
          }
        }
        refresh.current=load;
        load();
        document.addEventListener("visibilitychange",load);
        window.addEventListener("online",load);
        window.addEventListener("pageshow",load);
        window.addEventListener("focus",load);
        return ()=>{alive=false;clearTimeout(timer);window.removeEventListener("online",load);window.removeEventListener("focus",load);window.removeEventListener("pageshow",load);document.removeEventListener("visibilitychange",load)};
      },[]);
      // 只取视口附近的缩略图。离开网格时终止未完成的批次，给当前大图让出带宽。
      useEffect(()=>{
        if(!device?.batch || active || !items.length || !bodyRef.current)return;
        const el=bodyRef.current;
        const controller=new AbortController();
        const signal=controller.signal;
        let timer,loading=false;
        async function run(){
          if(loading||signal.aborted||document.hidden)return;
          const area=el.getBoundingClientRect();
          const ids=[];
          for(const tile of el.querySelectorAll("[data-photo]")){
            const id=tile.dataset.photo;
            if(batchReady.current.has(id))continue;
            const pos=tile.getBoundingClientRect();
            if(pos.bottom>=area.top && pos.top<area.bottom+60)ids.push(id);
            if(ids.length===6)break;
          }
          if(!ids.length)return;
          loading=true;
          try{
            await request("/tiles/"+ids.join(","),{signal});
            if(!signal.aborted){
              remember(ids);
              timer=setTimeout(run,40);
            }
          }catch{
            if(!signal.aborted)offline.current=true;
          }finally{loading=false}
        }
        const schedule=()=>{clearTimeout(timer);timer=setTimeout(run,110)};
        el.addEventListener("scroll",schedule,{passive:true});
        window.addEventListener("resize",schedule);
        document.addEventListener("visibilitychange",schedule);
        run();
        return ()=>{
          controller.abort();clearTimeout(timer);
          el.removeEventListener("scroll",schedule);window.removeEventListener("resize",schedule);
          document.removeEventListener("visibilitychange",schedule);
        };
      },[active,items,compact,retry,device?.batch]);
      useEffect(()=>{
        if(!active || !metaOpen || job)return;
        const controller=new AbortController();
        setJobError(false);
        request("/j/"+active,{signal:controller.signal,headers:versionHeader()}).then(data=>{
          if(!controller.signal.aborted)setJob(data);
        }).catch(()=>{if(!controller.signal.aborted)setJobError(true)});
        return ()=>controller.abort();
      },[active,metaOpen,jobRetry]);
      // 预取与前台共用同一个传输。切图时直接接管任务，避免重复跨网请求。
      const originals=useRef(new Map());
      const pending=useRef([]);
      const direction=useRef(0);
      const recoveryCount=useRef(0);
      function fillNeighbors(){
        // 当前图占一个下载位置，显示完整原图后两个位置都可用于预取。
        if(!originals.current.has(openId.current))return;
        while(!document.hidden && pending.current.length &&
              [...originals.current.values()].filter(task=>!task.ready).length<2){
          loadOriginal(pending.current.shift());
        }
      }
      function discard(id,task){
        originals.current.delete(id);
        task.controller.abort();
        task.image.onload=task.image.onerror=null;
        task.image.removeAttribute("src");
      }
      useEffect(()=>()=>originals.current.forEach((task,id)=>discard(id,task)),[]);
      function loadOriginal(id){
        const tasks=originals.current;
        if(tasks.has(id))return;
        const controller=new AbortController(),original=new Image();
        const {signal}=controller;
        const task={controller,image:original,percent:0,ready:null,started:Date.now()};
        tasks.set(id,task);
        function fail(){
          if(signal.aborted)return;
          discard(id,task);
          // 后台失败不打断当前图。滑到该图时重新请求。
          if(openId.current===id)setImageState("error");
          else fillNeighbors();
        }
        original.onerror=fail;
        original.onload=()=>{
          task.ready={id,src:original.src,width:original.naturalWidth,height:original.naturalHeight,full:true};
          if(openId.current===id){
            setPreview(task.ready);
            setImageState("ready");
            if(device?.batch && !saved.has(id))setError("");
          }
          fillNeighbors();
        };
        async function read(){
          if(device?.batch){
            const result=await fetch(API+"/part/"+id+"/0",{
              signal,cache:"no-store",headers:{"x-gallery-stream":"1","x-gallery-center":openId.current}
            });
            if(!result.ok)throw Error("原图读取失败");
            const reader=result.body.getReader();
            while(!signal.aborted){
              const {done,value}=await reader.read();
              if(done)break;
              const percent=value[value.length-1];
              if(percent===0)throw Error("原图传输中断");
              task.percent=percent;
              if(openId.current===id)setProgress(task.percent);
            }
            if(signal.aborted)return;
            if(task.percent!==100)throw Error("原图尚未收齐");
          }
          original.src=API+"/i/"+id+imageVersion(items.find(row=>row.id===id));
        }
        read().catch(fail);
      }
      useEffect(()=>{
        if(!active || originals.current.get(active)?.ready)return;
        setImageState("loading");
        const quick=new Image();
        quick.onload=()=>{
          if(openId.current===active && !originals.current.get(active)?.ready)
            setPreview({id:active,src:quick.src,width:quick.naturalWidth,height:quick.naturalHeight,full:false});
        };
        loadOriginal(active);
        const delay=setTimeout(()=>{
          const task=originals.current.get(active);
          if(device?.batch && !preview && !ready.has(active) && !saved.has(active) && task && !task.ready && !task.percent)
            quick.src=API+"/v/"+active+imageVersion(items[activeIndex]);
        },2500);
        return ()=>{clearTimeout(delay);quick.onload=null;quick.removeAttribute("src")};
      },[active,viewRetry]);
      // 仅在用户还停留于这张图时，逐步延长检查间隔。短暂离线后不需要手动重试。
      useEffect(()=>{
        if(!device?.batch || !active || imageState!=="error")return;
        let cancelled=false,checking=false,timer;
        function schedule(){
          timer=setTimeout(recover,Math.min(30000,3500*2**recoveryCount.current));
        }
        async function recover(){
          if(document.hidden || checking || cancelled)return;
          clearTimeout(timer);
          checking=true;
          recoveryCount.current++;
          const online=await refresh.current("recover");
          checking=false;
          if(cancelled || openId.current!==active || document.hidden)return;
          if(online)setViewRetry(n=>n+1);
          else schedule();
        }
        schedule();
        window.addEventListener("online",recover);
        document.addEventListener("visibilitychange",recover);
        return ()=>{
          cancelled=true;
          clearTimeout(timer);
          window.removeEventListener("online",recover);
          document.removeEventListener("visibilitychange",recover);
        };
      },[active,imageState,device?.batch,viewRetry]);
      useEffect(()=>{
        if(imageState!=="ready")return;
        const timer=setTimeout(()=>setImageState("idle"),1400);
        return ()=>clearTimeout(timer);
      },[active,imageState]);
      function neighbors(index){
        const ids=new Set();
        const d=direction.current;
        for(const delta of d?[d,2*d,-d,-2*d]:[1,-1,2,-2]){
          const next=(index+delta+items.length)%items.length;
          if(next!==index)ids.add(items[next].id);
        }
        return ids;
      }
      useEffect(()=>{
        if(!device?.batch || !active || items.length<2)return;
        let timer;
        function schedule(){
          clearTimeout(timer);
          pending.current=[];
          if(document.hidden){
            originals.current.forEach((task,id)=>{
              if(id!==active && !task.ready)discard(id,task);
            });
            return;
          }
          // 首片到达前不让相邻原图与当前原图争抢慢速线路。
          const foreground=originals.current.get(active);
          if(!foreground || (!foreground.ready && !foreground.percent))return;
          // 首片就要数秒时，第二个下载会和当前图争抢带宽。先显示原图，再补齐四张。
          if(!foreground.ready && Date.now()-foreground.started>3000)return;
          timer=setTimeout(()=>{
            if(openId.current!==active || document.hidden)return;
            const keep=neighbors(activeIndex);
            originals.current.forEach((task,id)=>{
              if(id!==active && !keep.has(id))discard(id,task);
            });
            pending.current=[...keep].filter(id=>!originals.current.has(id) && (!error||saved.has(id)));
            fillNeighbors();
          },foreground.ready?100:0);
        }
        schedule();
        document.addEventListener("visibilitychange",schedule);
        return ()=>{pending.current=[];clearTimeout(timer);document.removeEventListener("visibilitychange",schedule)};
      },[active,progress>0,preview?.full,viewRetry,items,device?.batch,error,saved]);
      useEffect(()=>{
        if(!saveMessage)return;
        const timer=setTimeout(()=>setSaveMessage(""),3200);
        return ()=>clearTimeout(timer);
      },[saveMessage]);
      async function saveOriginal(){
        if(!preview?.full){setSaveMessage("请等原图加载完成");return}
        setSaveMessage("正在保存…");
        try{
          const result=await request("/save/"+active,{method:"POST",headers:{"x-gallery-action":"save",...versionHeader()}});
          if(openId.current===active)setSaveMessage(result.message);
        }catch(e){if(openId.current===active)setSaveMessage(e.message)}
      }
      function openAt(id,delta=0){
        setSaveMessage("");
        direction.current=delta;
        recoveryCount.current=0;
        openId.current=id;
        pending.current=[];
        const index=id?items.findIndex(item=>item.id===id):-1;
        const keep=device?.batch && index>=0 ? neighbors(index) : new Set();
        const current=originals.current.get(id);
        const slots=current?.ready?2:current && Date.now()-current.started<3000?1:0;
        const next=[...keep].filter(key=>!originals.current.get(key)?.ready && (!error||saved.has(key))).slice(0,slots);
        originals.current.forEach((task,key)=>{
          if(key===id)return;
          if(task.ready?keep.has(key):next.includes(key))return;
          discard(key,task);
        });
        const task=originals.current.get(id);
        setActive(id);setMetaOpen(false);setConfirming(false);setPreview(task?.ready||null);setJob(null);
        setZoom({x:0,y:0,k:1});setCopied("");setImageState(task?.ready?"idle":"loading");
        setProgress(task?.percent||0);setJobError(false);
        if(!id && device?.batch){
          request("/recent").then(data=>{
            setSaved(new Set(data.saved));
            setStorageError(data.storageError);
          }).catch(()=>setStorageError(true));
          refresh.current();
        }
      }
      function step(delta){
        if(items.length>1) openAt(items[(activeIndex+delta+items.length)%items.length].id,delta);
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
          const k=Math.min(10,Math.max(1,g.zoom.k*Math.hypot(b.clientX-a.clientX,b.clientY-a.clientY)/g.d));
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
          await request("/d/"+active,{method:"DELETE",headers:versionHeader()});
          setItems(list=>list.filter(row=>row.id!==active));
          openAt(null);refresh.current();
        }catch(e){setMessage(e.message)}
        finally{setBusy(false)}
      };

      const kv = [];
      if (job) {
        if (job.width) kv.push(h("span", { key: "wh" }, h("i", null, "尺寸"), job.width + "×" + job.height));
        if (job.steps) kv.push(h("span", { key: "st" }, h("i", null, "步数"), job.stage_steps?.join(" + ")||String(job.steps)));
        if (job.cfg != null) kv.push(h("span", { key: "cfg" }, h("i", null, "CFG"), String(job.cfg)));
        if (metaOpen) {
          if (job.workflow) kv.push(h("span",{key:"workflow"},h("i",null,"工作流"),String(job.workflow)));
          if (job.lora_names?.length) kv.push(h("span",{key:"lora"},h("i",null,"LoRA"),job.lora_names.join(" · ")));
          if (job.model) kv.push(h("span",{key:"model"},h("i",null,"模型"),String(job.model)));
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
        if (job && job.steps) facts.push("步数 " + (job.stage_steps?.join(" + ")||job.steps));
        if (job && job.cfg != null) facts.push("CFG " + job.cfg);
        if (job && job.workflow) facts.push("工作流 " + job.workflow);
        if (job && job.model) facts.push("模型 " + job.model);
        if (job && job.seed != null) facts.push("种子 " + job.seed);
        if (job && job.scheduler) facts.push("调度 " + job.scheduler);
        if (job && job.lora_names?.length) facts.push("LoRA "+job.lora_names.join(" · "));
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
      const status=error||(storageError?"离线缓存写入失败":!device?"读取本机图库…":needsPair?"等待配对":!loaded?"正在加载首屏…":items.length+" 张"+(device.status?" · "+device.status:manual&&syncing?" · 同步中":""));
      const title=device?.source?"手机配对":"连接电脑";
      const grid=compact?"lg-grid compact":"lg-grid";
      return h("div",{className:"lg-root"+(active?" in-view":""),onPointerDownCapture:press},
        h("div",{className:"lg-head","aria-hidden":!!active},
          h("div",{className:"lg-heading"},h("div",{className:"lg-name"},"电脑图库"),h("div",{className:"lg-status"+(error?" err":"")},status)),
          button(mode,symbol(compact?"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z":"M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18"),()=>{localStorage.setItem("lg-grid",compact?"large":"compact");setCompact(!compact)}),
          button("刷新",h(RefreshIcon),()=>{setManual(true);refresh.current()},manual&&syncing?"lg-working":""),
          device&&button(connection,symbol("M8 8V6a4 4 0 0 1 8 0v2M6 8h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM12 13v3"),settings,"on")
        ),
        h("div",{className:"lg-body",ref:bodyRef,"aria-hidden":!!active},
          needsPair?h("div",{className:"lg-center"},h("b",null,"把电脑图库带到手机上"),"在电脑端打开「电脑图库」，点右上角的锁，获取配对码。",button("配对电脑","配对电脑",settings,"lg-save")):
          items.length?sections.map(({label,rows})=>h("section",{key:label},
            h("div",{className:"lg-section"},label,h("small",null,rows.length+" 张")),
            h("div",{className:grid},rows.map(item=>{
              const time=new Date(item.mtime*1000).toTimeString().slice(0,5);
              const canLoad=!device?.batch||ready.has(item.id);
              return h("button",{className:canLoad?"lg-cell":"lg-cell waiting",key:[item.id,item.bytes,item.mtime,item.rev].join("-"),"data-photo":item.id,onClick:()=>openAt(item.id),"aria-label":label+" "+time+" 查看大图"},
                canLoad&&h("img",{src:API+"/t/"+item.id+".jpg"+imageVersion(item),alt:"",loading:"lazy",decoding:"async",fetchpriority:"low",
                  onError:e=>{offline.current=true;failedTiles.current.add(e.target);e.target.alt="等待重连"}}),
                h("span",{className:"t"},time,saved.has(item.id)&&h("span",{style:{float:"right"},title:"原图可离线查看","aria-label":"原图可离线查看"},"✓")));
            }))
          )) :error?h("div",{className:"lg-center"},h("b",null,"暂时连不上电脑"),"请确认电脑上的 Harness 正在运行，网络恢复后会自动重连。",button("立即重试","立即重试",()=>refresh.current(),"lg-save")):
          !loaded?h("div",{className:grid},Array.from({length:9},(_,i)=>h("div",{className:"lg-skel",key:i}))):
          h("div",{className:"lg-center"},h("b",null,"还没有图片"),"新生成的图片会自动出现在这里。")
        ),
        active?h("div",{className:"lg-view"+(metaOpen?" details":"")},
          h("div",{className:"lg-vbar"},
            button("返回图库",symbol("M15 5l-7 7 7 7"),()=>openAt(null)),
            h("span",{className:"lg-idx"},(activeIndex+1)+" / "+items.length),
            h("span",{className:"lg-resolution"},preview?.full?preview.width+" × "+preview.height:imageState==="error"?"未完成":progress>0?progress+"%":"载入原图"),
            button(zoom.k===1?"放大":"适应屏幕",symbol(zoom.k===1?"M3 10V4h6m6 0h6v6m0 4v6h-6M9 20H3v-6":"M9 4v6H3m18 0h-6V4M3 14h6v6m6 0v-6h6"),toggleZoom,"lg-fit"),
            device?.canSave?button("保存原图",symbol("M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"),saveOriginal):
            h("a",{href:API+"/i/"+active+imageVersion(items[activeIndex]),download:"gallery-"+active,title:"保存原图","aria-label":"保存原图"},symbol("M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5")),
            button("移到回收目录",h(TrashIcon),()=>{setMessage("");setConfirming(true)},"danger")
          ),
          h("div",{className: "lg-stage",ref:stageRef,onTouchStart:touchStart,onTouchMove:touchMove,onTouchEnd:touchEnd,onTouchCancel:()=>{gesture.current=null},
            onDoubleClick:toggleZoom,
            onClick:()=>{if(metaOpen)setMetaOpen(false)}},
            viewSrc ? h("img",{key:active,src:viewSrc,alt:"图片加载中",draggable:false,style:{transform:"translate("+zoom.x+"px,"+zoom.y+"px) scale("+zoom.k+")"}}):null,
            saveMessage?h("div",{role:"status",className:"lg-progress"},saveMessage):
            imageState!=="idle"&&h("div",{role:"status",className:"lg-progress"+(imageState==="error"?" failure":"")},
              imageState==="error"?button("重新载入图片",syncing?"正在检查连接…":device?.batch?(progress>0&&progress<100?progress+"% · ":"")+"等待重连 · 点按重试":"未能读取原图 · 重试",e=>{e.stopPropagation();setViewRetry(n=>n+1)}):
              imageState==="loading"?h(React.Fragment,null,h("span",{className:"lg-spinner"}),progress>0?"正在加载原图 "+progress+"%":preview?"预览 · 正在加载原图":"正在加载原图"):
              "已显示原图")
          ),
          h("div",{className: "lg-meta"+(metaOpen?" open":"")},
            h("div",{className:"lg-tools"},
              button("上一张",symbol("M15 5l-7 7 7 7"),()=>step(-1)),
              h("button",{type:"button",className:"accent","aria-label":"生成参数","aria-expanded":metaOpen,onClick:()=>setMetaOpen(!metaOpen)},
                metaOpen?"收起参数":"生成参数",symbol("M6 15l6-6 6 6")),
              button("下一张",symbol("M9 5l7 7-7 7"),()=>step(1))
            ),
            metaOpen&&h("div",{className:"lg-info"},
              h("div",{className:"lg-caption"},
                h("span",null,new Date(items[activeIndex].mtime*1000).toLocaleString("zh-CN")),
                job&&Object.keys(job).length>0?button("复制参数",copied||"复制参数",copyAll):null),
              h("div",{className:"lg-facts"},kv),
              jobError?button("重试参数","读取失败，点此重试",()=>setJobRetry(n=>n+1)):
              !job?"正在读取生成参数…":!Object.keys(job).length?"生成参数未知，未找到可核验的记录":null,
              job?.prompt&&h("small",null,"提示词"),job?.prompt,
              job?.negative_prompt&&h("small",null,"负面提示词"),job?.negative_prompt)
          )
        ):null,
        connecting&&h("div",{className:"lg-scrim"},h("div",{className:"lg-dialog lg-pair-dialog",role:"dialog","aria-modal":true,"aria-label":title},
          h("header",{className:"lg-pair-header"},
            h("div",null,h("h3",null,device.source?"手机连接":"连接电脑"),h("small",null,device.source?"管理设备配对与会话授权":"连接你的电脑图库")),
            h("span",{className:"lg-pair-badge","data-active":!!device.paired},device.paired?"已配对":"未配对")),
          h("div",{className:"lg-pair-body"},device.source?h(React.Fragment,null,
            h("section",{className:"lg-pair-section","aria-label":"设备配对"},
              pairHeading("设备配对","M8 8V6a4 4 0 0 1 8 0v2M6 8h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM12 13v3",device.paired,null),
              code?h("div",{className:"lg-pair-code"},h("small",null,"配对码 · 请勿分享"),h("code",null,code.match(/.{1,4}/g).join(" "))):null,
              h("div",{className:"lg-pair-route-row"},h("p",null,device.status||"启用后保持加密连接。"),!code&&pairButton("获取配对码",busy?"请稍候…":device.paired?"显示配对码":"启用跨网并生成配对码",()=>pair(device.paired?"/code":"/pair"),device.paired?"lg-pair-secondary":"lg-pair-primary",busy),
                code&&pairButton("隐藏配对码","隐藏配对码",()=>setCode(""),"lg-pair-secondary",busy)),
              h("p",null,"Dshgallery → 图库 → 配对电脑；DSH Go → 本机引擎 → 电脑图库。")),
            h(ChatAccess,{paired:device.paired})
          ):h("section",{className:"lg-pair-section"},h("p",null,"在电脑图库打开「连接手机」，输入配对码。"),
            h("input",{type:"password",value:code,onChange:e=>setCode(e.target.value),placeholder:"32 位配对码",autoComplete:"off","aria-label":"配对码"}),
            pairButton("连接并保存",busy?"正在连接…":"连接并保存",()=>pair("/pair"),"lg-pair-primary",busy||!code.trim())),
          message&&h("p",{role:"alert",className:"lg-pair-notice"},message)),
          h("footer",{className:"lg-pair-footer"},device.paired&&pairButton("断开配对",device.source?"停用跨网":"解除配对",()=>pair("/disconnect"),"danger",busy),pairButton("关闭","完成",closeSettings,"lg-pair-primary",busy))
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
    exports.__ChatAccess = ChatAccess;
    return module.exports;
  },
});

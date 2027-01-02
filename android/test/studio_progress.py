"""Standalone Studio uses synthetic queue acknowledgements; no actual generation/model/device."""
import os
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock, serve
fixture = r"""
sessionStorage.paired=1;
window.drawOps=[]; window.queueState="queued"; window.lastTask=null; window.saveRequests=0; window.payloadEncodes=0;window.lastPayload=null; window.slowStatus=false; window.activeStatus=0; window.peakStatus=0;
const originalEncode=TextEncoder.prototype.encode;
TextEncoder.prototype.encode=function(value){
 if(typeof value==="string"&&value.startsWith('{"op":"submit"'))payloadEncodes++;
 return originalEncode.apply(this,arguments);
};
const prior=Phone.send.bind(Phone);
Phone.send=(id,path,value)=>{
 const d=JSON.parse(value);
 if(path==="/original"){saveRequests++;return setTimeout(()=>reply(id,"",{message:"已保存至合成图库"}),400);}
 if(path!=="/draw")return prior(id,path,value);
 drawOps.push({op:d.op,time:performance.now(),task:d.task});
 if(d.op==="ping")return reply(id,"",{state:"online",jobs:2,progress:1,
  workflows:[{id:"wf_"+"9".repeat(32),label:"Synthetic square",
    resolution:{width:512,height:512,min:64,max:4096,step:8,maxPixels:4194304},
    controls:{stages:[8,4],negative_prompt:true,steps:{min:1,max:100,default:8},cfg:{min:0,max:12,default:1},scheduler:{choices:["simple","normal"],default:"normal"}}}],
  resolutionControl:1,upload:{version:1,part:8192,max:1048576}});
 if(d.op==="submit"){window.lastPayload=d;window.lastTask=d.task;return reply(id,"",{state:"accepted",task:d.task});}
 if(d.op==="status"||d.op==="claim"){
   if(slowStatus){
     activeStatus++;peakStatus=Math.max(peakStatus,activeStatus);
     return setTimeout(()=>{activeStatus--;reply(id,"",{state:"running",phase:"steps",value:4,max:8,eta:8})},1200);
   }
   if(queueState==="network")return reply(id,"fetch failed");
   if(queueState==="queued")return reply(id,"",{state:"queued",position:2});
   if(queueState==="missing")return reply(id,"",{state:"checking",code:"result_unavailable"});
   if(queueState==="done")return reply(id,"",{state:"done",task:d.task,width:512,height:512,seed:0,preview:""});
   return reply(id,"",{state:"running",phase:"steps",value:4,max:8,eta:8});
 }
 if(d.op==="cancel")return reply(id,"",{state:"cancelled",task:d.task});
};
"""
with sync_playwright() as pw:
 b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
 p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
 def source(route):
  if os.getenv("STUDIO_BASELINE_JS") and route.request.url.endswith("/app.js"):
   return route.fulfill(path=os.environ["STUDIO_BASELINE_JS"])
  return serve(route)
 p.route("**/*",source);p.add_init_script(mock+fixture);p.goto("https://gallery.invalid/index.html")
 def button(name):return p.get_by_role("button",name=name,exact=True)
 button("生图").tap()
 prompt=" 蓝色正方形 🌿  合成背景\n"*512
 p.get_by_label("提示词",exact=True).fill(prompt)
 button("展开或收起负面提示词").click()
 p.get_by_label("负面提示词",exact=True).fill("合成测试\n保持原文🙂")
 p.get_by_placeholder("留空随机").fill("0")
 p.get_by_text("基础采样参数",exact=False).click()
 p.get_by_label("步数",exact=True).fill("7")
 p.get_by_label("CFG",exact=True).fill("2.5")
 p.get_by_label("调度器",exact=False).select_option("simple")
 button("基础分辨率").click()
 p.get_by_role("button",name="3:4",exact=True).click()
 p.get_by_role("button",name="完成",exact=True).click()
 expect(button("开始生成")).to_be_enabled()
 before=p.evaluate("payloadEncodes")
 button("开始生成").tap()
 expect(p.get_by_text("排队中 · 第 2 位")).to_be_visible()
 first=p.evaluate("""()=>{const s=drawOps.find(x=>x.op==='submit'),q=drawOps.find(x=>x.op==='status');return Math.round(q.time-s.time)}""")
 print("First real queue probe (ms):",first,flush=True)
 if os.getenv("STUDIO_BASELINE_JS"):
   button("图库").tap()
   initial=p.evaluate("drawOps.filter(x=>x.op==='status').length")
   p.wait_for_timeout(3200)
   hidden=p.evaluate("drawOps.filter(x=>x.op==='status').length")-initial
   print("Baseline hidden samples/3.2s:",hidden,flush=True)
   b.close(); raise SystemExit(0)
 assert first < 400,first
 sent=p.evaluate("lastPayload")
 assert sent["prompt"]==prompt and sent["negative_prompt"]=="合成测试\n保持原文🙂" and sent["seed"]==0
 assert (sent["steps"],sent["cfg"],sent["scheduler"],sent["width"],sent["height"])==(7,2.5,"simple",864,1152)
 # A hidden page may continue the existing job, but sends fewer requests.
 button("图库").tap()
 initial=p.evaluate("drawOps.filter(x=>x.op==='status').length")
 p.wait_for_timeout(3200)
 hidden=p.evaluate("drawOps.filter(x=>x.op==='status').length")-initial
 assert hidden<=1,hidden
 p.evaluate("queueState='running';window.returnedAt=performance.now()")
 button("生图").tap()
 expect(p.get_by_text("当前节点进度")).to_be_visible(timeout=3500)
 # Foreground wake interrupts backoff while preserving one in-flight status.
 resumed=p.evaluate("Math.round(drawOps.filter(x=>x.op==='status').slice(-1)[0].time-returnedAt)")
 print("Foreground probe delay (ms):",resumed,"hidden samples/3.2s:",hidden,flush=True)
 assert resumed<1000,resumed
 expect(p.get_by_role("progressbar")).to_have_attribute("aria-valuenow","4")
 p.evaluate("queueState='network'")
 expect(p.get_by_text("连接中断，正在恢复任务状态…")).to_be_visible(timeout=3500)
 p.evaluate("queueState='running'")
 expect(p.get_by_text("当前节点进度")).to_be_visible(timeout=4500)
 assert p.evaluate("payloadEncodes")==before, "unchanged prompt encoded again on state updates"
 assert p.evaluate("drawOps.filter(x=>x.op==='submit').length")==1
 # A real in-flight slow status must not spawn parallel requests on rapid foreground events.
 p.evaluate("slowStatus=true")
 p.wait_for_function("activeStatus===1",timeout=3000)
 p.evaluate("for(let i=0;i<10;i++)window.dispatchEvent(new Event('foreground'));slowStatus=false;")
 p.wait_for_function("activeStatus===0",timeout=3000)
 assert p.evaluate("peakStatus===1")
 # Actual document visibility, separate from switching app tabs.
 p.evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));")
 old_count=p.evaluate("drawOps.filter(x=>x.op==='status').length")
 p.wait_for_timeout(3200)
 assert p.evaluate("drawOps.filter(x=>x.op==='status').length")-old_count<=1
 p.evaluate("delete document.hidden;window.visibleAt=performance.now();document.dispatchEvent(new Event('visibilitychange'))")
 p.wait_for_function("drawOps.some(x=>x.op==='status'&&x.time>=visibleAt)",timeout=1800)
 assert p.evaluate("peakStatus===1")
 p.evaluate("queueState='missing'")
 expect(button("恢复上次任务")).to_be_visible(timeout=20000)
 assert p.evaluate("localStorage.drawTask===lastTask&&drawOps.filter(x=>x.op==='submit').length===1")
 count=p.evaluate("drawOps.length")
 p.wait_for_timeout(1100);assert p.evaluate("drawOps.length")==count
 p.evaluate("queueState='running'")
 button("恢复上次任务").tap()
 expect(p.get_by_text("当前节点进度")).to_be_visible()
 p.evaluate("queueState='done'")
 expect(p.get_by_text("已取回原任务结果")).to_be_visible()
 assert p.evaluate("drawOps.filter(x=>x.op==='claim').length")==1
 assert p.evaluate("drawOps.filter(x=>x.op==='submit').length===1&&!localStorage.drawTask")
 assert p.locator(".result img").count()==0
 expect(button("保存原图")).to_be_visible()
 button("保存原图").evaluate("b=>{b.click();b.click()}")
 expect(p.get_by_text("已保存至合成图库")).to_be_visible()
 assert p.evaluate("saveRequests")==1
 # Repeating export intentionally after completion is still supported.
 button("保存原图").click()
 expect(p.get_by_text("已保存至合成图库")).to_be_visible()
 assert p.evaluate("saveRequests")==2
 print("PASS immediate queue, hidden cadence, foreground wake, exact Unicode/advanced payload, one claim, status error recovery, paused missing result and in-flight save dedupe",flush=True)
 b.close()

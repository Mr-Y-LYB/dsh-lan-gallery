"""Desktop DSH plugin pairing and scoped authorization: actual shipped UI."""
import os,json
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
root=Path("..").resolve()
html="""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>
html,body,#mount{margin:0;height:100%;font-family:system-ui,sans-serif;background:#f7f8fa}
body.dark{--dsw-alias-bg-layer-1:#24262a;--dsw-alias-bg-layer-2:#30343a;--dsw-alias-bg-base:#191b20;--dsw-alias-label-primary:#f0f1f3;--dsw-alias-label-secondary:#b8bdc5;--dsw-alias-border-l1:#41454d;--dsw-alias-brand-primary:#a2b9ff;--dsw-alias-label-primary-inverted:#161b27;background:#191b20}
</style><div id=mount></div><script src="/react.js"></script><script src="/react-dom.js"></script>
<script>window.requests=[]; window.__ModuleLoader__={load(x){window.bundle=x.factory(()=>React)}};</script>
<script src="/client.js"></script><script>ReactDOM.createRoot(document.getElementById('mount')).render(React.createElement(bundle.__Panel));</script>"""
def serve(route):
 path=route.request.url.split("desktop.invalid")[-1]
 if path=="/":return route.fulfill(content_type="text/html",body=html)
 if path.startswith(("/api/lan-gallery/t/","/api/lan-gallery/i/")):
  return route.fulfill(content_type="image/svg+xml",body='<svg xmlns="http://www.w3.org/2000/svg" width="60" height="50"><rect width="60" height="50" fill="#547ad6"/></svg>')
 if path=="/client.js":return route.fulfill(path=root/"lib/client.js")
 if path in ("/react.js","/react-dom.js"):return route.fulfill(path=root/"android/assets"/path[1:])
 return route.fulfill(status=404)
mock="""
let grant=null,permissions=null,paired=true;
const sessions=[{id:"session-one",label:"独立普通联调会话",state:"idle"},{id:"session-two",label:"另一个空闲会话",state:"idle"},{id:"session-busy",label:"正在生图",state:"running"}];
window.fetch=async (url,options={})=>{
 const path=url.replace("/api/lan-gallery",""), headers=options.headers||{};
 requests.push({path,method:options.method||"GET",headers});
 let value={};
 if(path==="/device")value={source:true,paired,status:paired?"跨网已就绪":"等待连接",batch:false};
 else if(path==="/list"||path==="/feed"||path==="/recent")value={items:[]};
 else if(path==="/code")value={code:"abcdef0123456789abcdef0123456789"};
 else if(path==="/disconnect"){paired=false;grant=null;permissions=null}
 else if(path==="/pair"){paired=true}
 else if(path==="/chat-access"){
  if(options.method==="POST"){grant=headers["x-gallery-session"]||null;permissions=grant?{create:headers["x-gallery-chat-create"]==="1",models:headers["x-gallery-chat-model"]==="1"}:null}
  value={supported:true,granted:!!grant,session:grant,permissions,capabilities:{create:true,models:true},sessions};
 }
 return new Response(JSON.stringify(value),{status:200,headers:{"Content-Type":"application/json"}});
};
"""
with sync_playwright() as pw:
 browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
 page=browser.new_page(viewport={"width":980,"height":850})
 errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
 page.route("**/*",serve);page.add_init_script(mock)
 page.goto("https://desktop.invalid/")
 page.get_by_role("button",name="连接手机").click()
 dialog=page.get_by_role("dialog",name="手机配对")
 expect(dialog).to_be_visible()
 expect(page.get_by_label("选择要授权的 DSH 会话")).to_be_visible()
 expect(page.get_by_role("button",name="授权所选会话")).to_be_disabled()
 page.get_by_label("选择要授权的 DSH 会话").select_option("session-one")
 for label in ["允许手机新建同配置会话","允许手机选择电脑模型"]:
  box=page.get_by_role("checkbox",name=label)
  expect(box).not_to_be_checked()
  dims=box.bounding_box();assert dims["width"]==36 and dims["height"]==20,dims
  box.check()
 assert page.evaluate("requests.filter(x=>x.path==='/chat-access'&&x.method==='POST').length")==0
 page.get_by_role("button",name="授权所选会话").click()
 expect(page.get_by_text("已授权手机访问这一会话")).to_be_visible()
 assert page.evaluate("requests.filter(x=>x.path==='/chat-access'&&x.method==='POST').at(-1).headers")["x-gallery-chat-model"]=="1"
 assert page.evaluate("requests.filter(x=>x.path==='/chat-access'&&x.method==='POST').at(-1).headers")["x-gallery-chat-create"]=="1"
 # A different session never inherits optional grants until explicitly enabled.
 page.get_by_label("选择要授权的 DSH 会话").select_option("session-two")
 expect(page.get_by_role("checkbox",name="允许手机新建同配置会话")).not_to_be_checked()
 expect(page.get_by_role("checkbox",name="允许手机选择电脑模型")).not_to_be_checked()
 page.get_by_label("选择要授权的 DSH 会话").select_option("session-one")
 expect(page.get_by_role("checkbox",name="允许手机新建同配置会话")).to_be_checked()
 page.get_by_role("button",name="获取配对码").click()
 expect(page.locator(".lg-pair-code code")).to_be_visible()
 page.wait_for_timeout(200)
 page.locator(".lg-pair-body").evaluate("x=>x.scrollTop=0")
 page.screenshot(path="build/desktop-pair-light.png")
 page.get_by_role("button",name="隐藏配对码").click()
 expect(page.locator(".lg-pair-code code")).to_have_count(0)
 page.get_by_role("button",name="关闭").click()
 expect(dialog).to_have_count(0)
 page.get_by_role("button",name="连接手机").click()
 expect(page.get_by_role("checkbox",name="允许手机选择电脑模型")).to_be_checked()
 page.evaluate("document.body.classList.add('dark')")
 page.set_viewport_size({"width":980,"height":780})
 page.wait_for_timeout(250)
 assert page.locator(".lg-pair-dialog").evaluate("x=>x.scrollWidth<=x.clientWidth")
 page.screenshot(path="build/desktop-pair-dark.png")
 page.get_by_role("button",name="撤销旧版单会话授权").click()
 expect(page.get_by_text("已撤销手机会话访问")).to_be_visible()
 expect(page.get_by_role("button",name="撤销旧版单会话授权")).to_have_count(0)
 page.set_viewport_size({"width":430,"height":620})
 assert page.locator(".lg-pair-dialog").evaluate("x=>x.scrollWidth<=x.clientWidth")
 page.set_viewport_size({"width":320,"height":440})
 assert page.locator(".lg-pair-dialog").evaluate("x=>x.scrollWidth<=x.clientWidth")
 page.get_by_role("button",name="关闭").click()
 assert not errors,errors
 print("PASS desktop modal, scoped opt-in, switch/reopen/reset/revoke, masked pairing code, 320/430/950px, light/dark")
 # Simulate opening a cached image while a newer list is still in flight.
 page=browser.new_page(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
 page.on("pageerror",lambda e:errors.append(str(e)))
 page.route("**/*",serve)
 page.add_init_script("""
 const id='a'.repeat(32);
 window.revision=1;
 window.fetch=async url=>{
   const path=url.replace('/api/lan-gallery','');
   if(path==='/device')return Response.json({paired:true,batch:true,canSave:true});
   if(path==='/list')await new Promise(resolve=>window.syncNow=()=>{revision=2;resolve()});
   if(path==='/list'||path==='/recent')return Response.json({
     items:[{id,bytes:128,mtime:1700000000,rev:String(revision).repeat(32)}],ready:[id],saved:revision===1?[id]:[]});
   if(path.startsWith('/j/'))return Response.json({prompt:'合成参数'+revision});
   if(path.startsWith('/part/'))return new Response(new Uint8Array([100]));
   return Response.json({});
 };
 """)
 page.goto("https://desktop.invalid/")
 page.locator(".lg-cell").tap()
 page.get_by_role("button",name="生成参数").tap()
 expect(page.locator(".lg-info")).to_contain_text("合成参数1")
 page.wait_for_function('document.querySelector(".lg-stage img")?.naturalWidth===60')
 page.evaluate("syncNow()")
 expect(page.locator(".lg-stage")).to_have_count(0,timeout=2500)
 expect(page.get_by_label("原图可离线查看")).to_have_count(0)
 page.locator(".lg-cell").tap()
 page.get_by_role("button",name="生成参数").tap()
 expect(page.locator(".lg-info")).to_contain_text("合成参数2")
 assert not errors,errors
 print("PASS plugin gallery closes replaced cached detail and shows only the new metadata on reopen")
 browser.close()

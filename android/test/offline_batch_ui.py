"""Explicit Device-page completion of offline originals against synthetic native counts."""
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
import os
fixture=r"""
sessionStorage.paired=1;
window.bulkOps=[];window.bulkSaved=207;window.dropStart=false;window.networkPause=false;
window.bulk={state:"idle",total:0,done:0,remaining:0,missingBytes:0,metered:true,allowMobile:false,reason:""};
const rows=Array.from({length:216},(_,n)=>({mtime:1700000000-3600*n,bytes:1024,id:n.toString(16).padStart(32,"0")}));
const original=Phone.send.bind(Phone);
const current=()=>({...bulk});
function update(state,reason,allowMobile=bulk.allowMobile){
 bulk={state,total:216,done:bulkSaved,remaining:216-bulkSaved,missingBytes:(216-bulkSaved)*7340032,metered:reason==="metered",allowMobile,reason};
}
Phone.send=(id,path,value)=>{
 const d=JSON.parse(value);
 if(["/recent","/feed","/list"].includes(path)){
  calls.push([path,d]);const ready=rows.map(r=>r.id);
  return reply(id,"",{items:rows.map(r=>({...r})),ready,saved:ready.slice(0,bulkSaved),held:2,unindexed:1});
 }
 if(path!=="/offline-batch")return original(id,path,value);
 bulkOps.push(d);
 if(d.op==="status")return setTimeout(()=>reply(id,"",current()),40);
 if(d.op==="start"){
  bulk={state:"running",total:0,done:0,remaining:0,missingBytes:0,metered:true,allowMobile:d.mobile===true,reason:"scanning"};
  if(dropStart){dropStart=false;return setTimeout(()=>{update("running","",d.mobile===true);reply(id,"fetch failed")},120);}
  setTimeout(()=>reply(id,"",current()),90);
  setTimeout(()=>update("paused","metered",false),650);return;
 }
 if(d.op==="resume"){
  update("running","",d.mobile===true);
  setTimeout(()=>reply(id,"",current()),80);
  if(networkPause){networkPause=false;setTimeout(()=>update("paused","network"),500);}
  else setTimeout(()=>{bulkSaved=208;update("running","")},200);
  return;
 }
 if(d.op==="pause"){update("paused","user");return reply(id,"",current());}
 if(d.op==="cancel"){update("cancelled","cancelled");return reply(id,"",current());}
 return reply(id,"unsupported fixture");
};
"""
with sync_playwright() as pw:
 browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
 p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,color_scheme="dark",reduced_motion="reduce")
 errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
 p.route("**/*",serve);p.add_init_script(mock+fixture);p.goto("https://gallery.invalid/index.html")
 def button(name):return p.get_by_role("button",name=name,exact=True)
 dialog=p.get_by_role("dialog",name="补齐离线原图")
 entry=button("补齐离线原图")
 button("设备").tap()
 expect(p.locator(".offline-total")).to_have_text("207 / 216")
 assert entry.count()==1 and not button("开始补齐").count()
 assert p.evaluate("bulkOps.length")==0, "opened Device auto-started or scanned"
 entry.tap()
 expect(dialog).to_be_visible()
 expect(dialog.get_by_text("当前已离线 207 / 216 张",exact=False)).to_be_visible()
 expect(dialog.get_by_text("约 9 张待补齐",exact=False)).to_be_visible()
 expect(dialog.get_by_role("switch",name="允许使用移动数据")).to_have_attribute("aria-checked","false")
 assert p.evaluate("bulkOps.every(x=>x.op==='status')")
 assert p.evaluate("document.documentElement.dataset.theme==='dark' && document.documentElement.dataset.motion==='reduce'")
 assert dialog.locator(".chat-sheet-body").evaluate("e=>e.getAnimations().length===0")
 for width in (320,390):
  p.set_viewport_size({"width":width,"height":844})
  assert dialog.locator(".offline-batch-body").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
  assert dialog.locator("button:visible").evaluate_all("es=>es.every(e=>e.offsetHeight>=48&&e.offsetWidth>=48)")
 # Closing before start must not start, and Back must close this sheet instead of leaving Device.
 assert p.evaluate("window.goBack()")
 expect(dialog).to_have_count(0);expect(entry).to_be_visible()
 assert p.evaluate("bulkOps.every(x=>x.op==='status')")
 before=p.evaluate("bulkOps.length");p.wait_for_timeout(1500);assert p.evaluate("bulkOps.length")==before
 entry.tap()
 expect(button("开始补齐")).to_be_visible()
 # The synchronous native command guard also covers two clicks before a React render.
 button("开始补齐").evaluate("b=>{b.click();b.click()}")
 expect(dialog.get_by_text("正在核对图库")).to_be_visible()
 expect(dialog.get_by_text("补齐已暂停")).to_be_visible(timeout=4500)
 assert p.evaluate("bulkOps.filter(x=>x.op==='start').length")==1
 assert p.evaluate("bulkOps.find(x=>x.op==='start').mobile===false")
 expect(dialog.get_by_text("9 张待补齐",exact=False)).to_be_visible()
 expect(dialog.get_by_text("预计需空间 63 MiB",exact=False)).to_be_visible()
 expect(dialog.get_by_role("progressbar")).to_have_attribute("aria-valuenow","207")
 expect(dialog.get_by_role("progressbar")).to_have_attribute("aria-valuemax","216")
 expect(dialog.get_by_text("当前网络按流量计费",exact=False)).to_be_visible()
 paused_calls=p.evaluate("bulkOps.length");p.wait_for_timeout(1700)
 assert p.evaluate("bulkOps.length")==paused_calls, "paused task kept polling"
 toggle=dialog.get_by_role("switch",name="允许使用移动数据")
 toggle.tap();expect(toggle).to_have_attribute("aria-checked","true")
 button("继续补齐").tap()
 expect(dialog.get_by_text("正在补齐离线原图",exact=True)).to_be_visible()
 expect(dialog.get_by_role("progressbar")).to_have_attribute("aria-valuenow","208",timeout=4500)
 assert p.evaluate("bulkOps.filter(x=>x.op==='resume').length")==1
 assert p.evaluate("bulkOps.find(x=>x.op==='resume').mobile===true")
 # Verified byte progress must update without pretending a whole image finished.
 p.evaluate("Object.assign(bulk,{totalBytes:10485760,receivedBytes:2621440,speedBps:524288,reason:'transferring'})")
 expect(dialog.get_by_role("progressbar")).to_have_attribute("aria-valuenow","2621440",timeout=4500)
 expect(dialog.get_by_role("progressbar")).to_have_attribute("aria-valuemax","10485760")
 expect(dialog.locator(".offline-batch-number")).to_have_text("208 / 216")
 expect(dialog.get_by_text("本批已校验 2.5 MiB / 10.0 MiB",exact=True)).to_be_visible()
 expect(dialog.get_by_text("512 KiB/s",exact=True)).to_be_visible()
 p.evaluate("Object.assign(bulk,{receivedBytes:3145728,speedBps:0,reason:'waiting'})")
 expect(dialog.get_by_text("等待数据传输",exact=True)).to_be_visible(timeout=4500)
 expect(dialog.get_by_role("progressbar")).to_have_attribute("aria-valuenow","3145728")
 expect(dialog.get_by_text("512 KiB/s",exact=True)).to_have_count(0)
 p.evaluate("Object.assign(bulk,{reason:'priority'})")
 expect(dialog.get_by_text("优先处理当前操作",exact=True)).to_be_visible(timeout=4500)
 expect(button("暂停")).to_be_enabled();expect(button("取消补齐")).to_be_enabled()
 expect(dialog.locator(".offline-batch-number")).to_have_text("208 / 216")
 p.set_viewport_size({"width":320,"height":844})
 assert dialog.locator(".offline-batch-body").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
 # A running priority yield remains controllable; only an explicit pause changes state.
 button("暂停").tap();expect(dialog.get_by_text("补齐已暂停")).to_be_visible()
 expect(dialog.get_by_text("已暂停，可随时继续。")).to_be_visible()
 expect(toggle).to_have_attribute("aria-checked","true")
 toggle.tap();expect(toggle).to_have_attribute("aria-checked","false")
 p.evaluate("networkPause=true")
 button("继续补齐").tap()
 expect(dialog.get_by_text("连接暂不可用，请联网后继续。")).to_be_visible(timeout=4500)
 assert p.evaluate("bulkOps.filter(x=>x.op==='resume').slice(-1)[0].mobile===false")
 # Foreground only asks status, never silently resumes paused work.
 p.evaluate("window.dispatchEvent(new Event('foreground'))")
 p.wait_for_timeout(180)
 assert p.evaluate("bulkOps.filter(x=>x.op==='resume').length")==2
 button("取消补齐").tap();expect(dialog.get_by_text("已取消补齐",exact=True)).to_be_visible()
 expect(dialog.get_by_text("已取消补齐，已保存的原图和分片保留。")).to_be_visible()
 button("关闭弹层").tap();expect(dialog).to_have_count(0)
 expect(p.locator(".offline-total")).to_have_text("208 / 216")
 # On an actually dispatched command whose reply is lost, require read-only
 # status reconciliation; the start is not replayed even after reopen.
 p.evaluate("bulk.allowMobile=true") # old consent from a finished job must not authorize a new one
 entry.tap();expect(button("开始补齐")).to_be_visible()
 expect(dialog.get_by_role("switch",name="允许使用移动数据")).to_have_attribute("aria-checked","false")
 p.evaluate("dropStart=true")
 button("开始补齐").tap()
 expect(dialog.get_by_text("没有收到操作确认",exact=False)).to_be_visible()
 expect(button("重新读取状态")).to_be_visible()
 assert not button("开始补齐").count()
 assert p.evaluate("bulkOps.filter(x=>x.op==='start').length")==2
 assert p.evaluate("bulkOps.filter(x=>x.op==='start').slice(-1)[0].mobile===false")
 button("重新读取状态").tap()
 expect(button("暂停")).to_be_visible()
 button("关闭弹层").tap()
 closed=p.evaluate("bulkOps.length");p.wait_for_timeout(1600)
 assert p.evaluate("bulkOps.length")==closed
 entry.tap();expect(button("暂停")).to_be_visible()
 assert p.evaluate("bulkOps.filter(x=>x.op==='start').length")==2
 button("取消补齐").tap();expect(dialog.get_by_text("已取消补齐",exact=True)).to_be_visible()
 assert p.evaluate("bulkSaved===208")
 assert not errors,errors
 print("PASS 207/216 Device touch, no auto-start, explicit mobile consent, progress, pause/network recovery/cancel, closed scope, no duplicate or lost-ACK replay, dark/reduced motion")
 browser.close()

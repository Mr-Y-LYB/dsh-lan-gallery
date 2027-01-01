"""Independent guard regression of viewer shared element with deferred native protection.
Tests WebView bridge ordering; native Android FLAG_SECURE behavior remains a device-level test.
"""
import os
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
extra=r"""
sessionStorage.paired=1;localStorage.prefetch='off';
window.protectQueue=[];window.protectionEvents=[];
const baseSend=Phone.send.bind(Phone);
Phone.viewerClosed=()=>{
 protectionEvents.push({event:'closed',visible:!!document.querySelector('.lg-view,.photo-entry-layer img')});
};
Phone.send=(id,path,value)=>{
 if(path!=='/protect')return baseSend(id,path,value);
 protectionEvents.push({event:'protect-request',visible:!!document.querySelector('.lg-view,.photo-entry-layer img')});
 protectQueue.push(allow=>{
  protectionEvents.push({event:allow?'protect-granted':'protect-denied',visible:!!document.querySelector('.lg-view,.photo-entry-layer img')});
  reply(id,allow?'':'fixture protection denied',{});
 });
};
window.respondProtect=allow=>protectQueue.shift()(allow);
"""
with sync_playwright() as pw:
 b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM") or "/usr/bin/chromium")
 p=b.new_page(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,locale="zh-CN")
 errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
 p.route("**/*",serve);p.add_init_script(mock+extra);p.goto("https://gallery.invalid/index.html")
 tile=p.locator(".lg-cell").first
 expect(tile).to_be_visible();tile.locator("img").evaluate("img=>img.decode()")
 # Old thumbnail remains normal gallery; the protected full viewer and ghost
 # must not exist until authenticated native bridge grants protection.
 tile.tap();p.wait_for_function("protectQueue.length===1")
 expect(p.locator(".lg-view,.photo-entry-layer img")).to_have_count(0)
 p.wait_for_timeout(400)
 expect(p.locator(".lg-view,.photo-entry-layer img")).to_have_count(0)
 p.evaluate("respondProtect(false)")
 expect(p.get_by_text("未能开启看图保护，请重试")).to_be_visible()
 expect(p.locator(".lg-view,.photo-entry-layer img")).to_have_count(0)
 tile.tap();p.wait_for_function("protectQueue.length===1")
 p.evaluate("respondProtect(true)")
 expect(p.locator(".lg-view")).to_be_visible()
 expect(p.locator(".lg-stage img")).to_be_visible()
 p.get_by_role("button",name="返回图库").tap()
 expect(p.locator(".lg-view,.photo-entry-layer img")).to_have_count(0)
 # Close native secure flag is requested only after all protected DOM layers vanish.
 events=p.evaluate("protectionEvents")
 assert not any(e["visible"] for e in events),events
 # Navigation away while protection pending invalidates that entry ticket.
 tile.tap();p.wait_for_function("protectQueue.length===1")
 p.get_by_role("button",name="设备",exact=True).tap()
 p.evaluate("respondProtect(true)")
 p.wait_for_timeout(350)
 expect(p.locator(".lg-view,.photo-entry-layer img")).to_have_count(0)
 assert not errors,errors
 print("PASS protected viewer absent before native confirmation/denial, DOM removed before viewerClosed, late native confirmation cannot mount abandoned viewer")
 b.close()

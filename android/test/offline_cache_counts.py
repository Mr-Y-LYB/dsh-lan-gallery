"""Count-only diagnostics from existing native snapshots, no scan or raw identifiers."""
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
import os
fixture=r"""
sessionStorage.paired=1;
window.cacheCounts={held:7,unindexed:3};
const original=Phone.send.bind(Phone);
Phone.send=(id,path,value)=>{
 if(!["/recent","/list","/feed"].includes(path))return original(id,path,value);
 calls.push([path,JSON.parse(value)]);
 const items=Array.from({length:12},(_,n)=>({mtime:1700000000-3600*n,bytes:1024,id:n.toString(16).padStart(32,"0")}));
 const ready=items.map(i=>i.id);
 return reply(id,"",{items,ready,saved:ready.slice(0,2),...window.cacheCounts});
};
"""
with sync_playwright() as pw:
 browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
 p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
 errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
 p.route("**/*",serve);p.add_init_script(mock+fixture);p.goto("https://gallery.invalid/index.html")
 def button(name):return p.get_by_role("button",name=name,exact=True)
 button("设备").tap()
 diagnostic=p.locator(".offline-cache-note")
 expect(diagnostic).to_contain_text("另保留 7 项旧图缓存，当前不可访问")
 expect(diagnostic).to_contain_text("另有 3 项未索引缓存，暂无法核验")
 expect(p.locator(".offline-total")).to_have_text("2 / 12")
 expect(p.locator(".offline-total")).to_have_attribute("aria-label","已离线 2 张，共 12 张")
 assert not p.locator(".offline-cache-note button").count()
 assert not any(s in diagnostic.inner_text() for s in ("已恢复","恢复成功","旧图原图"))
 for width in (320,390,800):
  p.set_viewport_size({"width":width,"height":844})
  assert p.locator(".offline-cache-note").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
  expect(p.locator(".offline-total")).to_be_visible()
 # Only existing sync requests update the diagnostic; missing/malformed counts
 # from older snapshots never invent recoveries or preserve stale claims.
 p.evaluate("cacheCounts={}")
 button("同步图库").tap()
 expect(diagnostic).to_have_count(0)
 p.evaluate("cacheCounts={held:2,unindexed:-1}")
 button("同步图库").tap()
 expect(diagnostic).to_have_text("另保留 2 项旧图缓存，当前不可访问。")
 expect(p.locator(".offline-total")).to_have_text("2 / 12")
 p.evaluate("cacheCounts={held:0,unindexed:5}")
 button("同步图库").tap()
 expect(diagnostic).to_have_text("另有 5 项未索引缓存，暂无法核验。")
 assert not errors,errors
 print("PASS count-only held/unindexed diagnostic, saved total unchanged, optional/malformed counters, compact responsive layout")
 browser.close()

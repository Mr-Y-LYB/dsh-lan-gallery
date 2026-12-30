"""The packaged UI must render /recent without waiting for /feed, /list or /tiles."""
import os
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
 p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN")
 p.route("**/*",serve)
 p.add_init_script(mock+"""
 sessionStorage.paired=1;
 const orig=Phone.send,rows=Array.from({length:133},(_,i)=>({id:i.toString(16).padStart(32,'0'),bytes:1024,mtime:1700000000-i}));
 window.unavailable=true;window.outbound=[];
 Phone.send=(id,path,v)=>{
   if(path==='/recent')return setTimeout(()=>reply(id,'',{items:rows,ready:rows.slice(3,123).map(i=>i.id),saved:rows.slice(0,3).map(i=>i.id)}),5);
   if(path==='/feed'||path==='/list'||path.startsWith('/tiles/')){
     if(unavailable){outbound.push(path);return}
     if(path==='/list'||path==='/feed')return setTimeout(()=>reply(id,'',{items:rows,ready:rows.map(i=>i.id),saved:rows.slice(0,3).map(i=>i.id)}),5);
   }
   orig(id,path,v)
 };
 """)
 p.goto("https://gallery.invalid/index.html")
 expect(p.locator(".lg-cell")).to_have_count(133)
 p.wait_for_timeout(600)
 print("Grid offline tick / rendered / attempted fetch",p.evaluate("[...document.querySelectorAll('.lg-cell')].slice(0,3).map(e=>[e.innerText.includes('✓'),!!e.querySelector('img')?.naturalWidth])"),p.evaluate("outbound.map(x=>x.split('/')[1])"),flush=True)
 assert p.evaluate("[...document.querySelectorAll('.lg-cell')].slice(0,3).every(e=>e.querySelector('img')?.naturalWidth>0)")
 assert not p.evaluate("outbound.some(x=>x.startsWith('/tiles/'))")
 p.locator(".filters button").nth(1).tap()
 expect(p.locator(".lg-cell")).to_have_count(3)
 p.locator(".lg-cell").first.tap()
 expect(p.locator(".lg-stage img")).to_have_attribute("alt",__import__('re').compile("原图"))
 for label in ["下一张","放大","适应屏幕","返回图库"]:
    p.get_by_role("button",name=label,exact=True).tap()
 expect(p.locator(".lg-cell")).to_have_count(3)
 print("PASS cold start, 133 items, full cache without thumbnails, no successful host requests")
 b.close()

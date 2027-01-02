"""Browser-level warm cached gallery regression over signed 0.7.0, signed 0.7.1, and the unpublished candidate assets.
The synthetic bridge stands for authenticated native saved originals; this
does not claim to test Android encrypted files or the user's pairing.
"""
import os, subprocess, re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock, serve

signed_sources={"70000":"d7798c01f1f5aee41ed159a534d724bef9d80ca0",
                "70100":"dc318956ce5e5e858547d9311d11a56f9444afac"}
baselines={version:{f:subprocess.check_output(["git","show",commit+":android/assets/"+f])
                    for f in ("app.js","app.css")} for version,commit in signed_sources.items()}
script=mock+r"""
sessionStorage.paired=1;localStorage.prefetch="off";
const n=204,m=166;
const rows=Array.from({length:n},(_,i)=>({id:i.toString(16).padStart(32,"0"),bytes:4194304,
    mtime:1700000000-i*30,rev:(i+1000).toString(16).padStart(32,"0")}));
const ids=rows.map(row=>row.id),saved=ids.slice(0,m),verified=new Set(),damaged=new Set();
window.cacheFixture={rows,saved,network:0,listWaiting:[],localParts:[],suppressVerify:false};
function snapshot(){return {items:rows,ready:saved,saved,verified:[...verified],damaged:[...damaged],storageError:false}}
const send=Phone.send.bind(Phone);
Phone.send=(id,path,value)=>{
  if(path==="/recent"){calls.push([path,{}]);return setTimeout(()=>reply(id,"",snapshot()),20)}
  if(path==="/list"||path==="/feed"){calls.push([path,{}]);cacheFixture.network++;cacheFixture.listWaiting.push(id);return}
  if(path.startsWith("/tiles/")){calls.push([path,{}]);const requested=path.slice(7).split(",");if(requested.some(i=>saved.includes(i)))throw Error("cached tile requested from network");return reply(id,"offline",{})}
  if(path.startsWith("/part/")){
    const photo=path.slice(6);
    if(saved.includes(photo)){cacheFixture.localParts.push(photo);calls.push([path,{}]);if(!cacheFixture.suppressVerify)verified.add(photo);return reply(id,"",{})}
  }
  return send(id,path,value);
};
window.failList=()=>{for(const id of cacheFixture.listWaiting.splice(0))reply(id,"synthetic VPN unreachable",{})};
window.succeedList=()=>{for(const id of cacheFixture.listWaiting.splice(0))reply(id,"",snapshot())};
window.markDamaged=()=>{const id=rows[0].id;saved.splice(saved.indexOf(id),1);verified.delete(id);damaged.add(id)};
"""
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM") or "/tmp/chromium",headless=True,args=["--no-sandbox"])
 for theme in ("light","dark"):
  revision=["70000"]
  p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,color_scheme=theme,locale="zh-CN")
  errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
  def route(r):
   name=r.request.url.rsplit("/",1)[-1]
   assets=baselines.get(revision[0],{})
   if name in assets:
    return r.fulfill(body=assets[name],content_type="application/javascript" if name.endswith(".js") else "text/css")
   return serve(r)
  p.route("**/*",route)
  p.add_init_script(script+"localStorage.appearance="+('"深色"' if theme=="dark" else '"浅色"')+";")
  p.goto("https://gallery.invalid/index.html")
  for stage in ("70000","70100","candidate"):
   # A hanging remote list must not block cached index, image load, filter, or viewer.
   expect(p.get_by_role("button",name=re.compile(r"离线原图\s*166"))).to_be_visible()
   expect(p.locator(".lg-cell")).to_have_count(204)
   p.wait_for_function("document.querySelector('.lg-cell img')?.naturalWidth>0")
   assert p.evaluate("cacheFixture.listWaiting.length")>0
   if stage=="candidate":
    expect(p.locator(".lg-cache-badge[data-verified=false]")).to_have_count(166)
    expect(p.locator(".lg-cache-badge[data-verified=true]")).to_have_count(0)
    assert p.locator(".lg-cell").first.get_attribute("aria-label").endswith("原图已保存·待校验")
    assert p.evaluate("calls.filter(([path])=>path==='/recent').length")==1
    p.evaluate("cacheFixture.suppressVerify=true")
   p.get_by_role("button",name=re.compile(r"离线原图\s*166")).tap()
   expect(p.locator(".lg-cell")).to_have_count(166)
   assert not p.locator(".lg-cell.waiting").count()
   p.locator(".lg-cell").first.tap()
   expect(p.locator(".lg-stage img")).to_be_visible()
   assert p.evaluate("cacheFixture.localParts.length")>=1
   p.get_by_role("button",name="返回图库").tap()
   expect(p.locator(".lg-cell")).to_have_count(166)
   if stage=="candidate":
    # A synthetic native snapshot deliberately has no verified bit after
    # decoding: a successful image onLoad alone cannot award a checkmark.
    p.wait_for_timeout(180)
    expect(p.locator(".lg-cache-badge[data-verified=true]")).to_have_count(0)
    assert p.evaluate("calls.filter(([path])=>path==='/recent').length")<=3
    p.evaluate("cacheFixture.suppressVerify=false")
    p.locator(".lg-cell").first.tap()
    expect(p.locator(".lg-stage img")).to_be_visible()
    p.get_by_role("button",name="返回图库").tap()
    expect(p.locator(".lg-cache-badge[data-verified=true]")).to_have_count(1)
    expect(p.locator(".lg-cache-badge[data-verified=false]")).to_have_count(165)
    assert p.locator(".lg-cell").first.get_attribute("aria-label").endswith("原图已校验，可离线查看")
   p.evaluate("failList()")
   expect(p.get_by_role("button",name=re.compile(r"离线原图\s*166"))).to_be_visible()
   expect(p.locator(".lg-cell")).to_have_count(166)
   p.wait_for_timeout(2300)
   p.evaluate("succeedList()")
   expect(p.locator(".lg-cell")).to_have_count(166)
   assert p.evaluate("calls.filter(([path])=>path.startsWith('/tiles/')).every(([path])=>path.slice(7).split(',').every(id=>!cacheFixture.saved.includes(id)))")
   print("PASS",theme,stage,"166 saved originals / 204 total, pending and failed feed, offline viewer and reconnect; no cached network tile")
   if stage=="candidate":
    p.evaluate("markDamaged()")
    p.get_by_role("button",name="刷新",exact=True).tap()
    p.wait_for_function("cacheFixture.listWaiting.length>0")
    p.evaluate("succeedList()")
    expect(p.get_by_role("button",name=re.compile(r"离线原图\s*165"))).to_be_visible()
    p.get_by_role("button",name="全部",exact=True).tap()
    expect(p.locator(".lg-cache-badge[data-damaged=true]")).to_have_count(1)
    expect(p.locator(".lg-cell").first).to_have_attribute("aria-label",re.compile("原图校验失败，需重新载入$"))
    print("PASS",theme,"saved pending vs verified, snapshot-only promotion, coalesced local status, native-confirmed failed original")
   if stage!="candidate":
    revision[0]="70100" if stage=="70000" else "candidate";p.reload()
  assert not errors,errors
  p.close()
 browser.close()

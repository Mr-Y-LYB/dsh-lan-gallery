"""Real browser regression and optional GIF of the protected thumbnail-to-viewer transition."""
import os, math, io, base64
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from PIL import Image
from ui_fixture import mock, serve

CAPTURE=os.environ.get("VIEWER_MOTION_GIF")
# Pause only our three entry animations at creation so even a heavily loaded host
# captures all actual keyframes. Production duration, easing and DOM are untouched.
FREEZE=r"""
window.viewerFrames=[];
const tmo=window.setTimeout;
window.setTimeout=function(fn,delay,...args){
  if(delay===340&&document.querySelector(".photo-entry-layer img"))return tmo(fn,30000,...args);
  return tmo(fn,delay,...args);
};
const animate=Element.prototype.animate;
Element.prototype.animate=function(frames,options){
  const a=animate.call(this,frames,options);
  if(this.parentNode?.classList.contains("photo-entry-layer")){
    a.pause();a.currentTime=0;
    window.viewerFrames=[a];
    for(const entry of document.querySelector(".lg-view").getAnimations({subtree:true})){
      if(entry.animationName?.startsWith("photo-entry-")){entry.pause();entry.currentTime=0;viewerFrames.push(entry)}
    }
  }
  return a;
};
window.viewerSeek=t=>{for(const a of viewerFrames)a.currentTime=t};
"""
def near(a,b,e=3.5):
    assert abs(a-b)<e,(a,b)

def move(p,selector=".lg-cell"):
    cell=p.locator(selector).first
    expect(cell).to_be_visible()
    cell.locator("img").evaluate("img=>img.decode()")
    r=cell.locator("img").bounding_box()
    cell.tap()
    expect(p.locator(".photo-entry-layer img")).to_have_count(1)
    p.wait_for_function("viewerFrames.length>0")
    assert p.evaluate("calls.some(([path])=>path==='/protect')")
    # The animation image uses the same already-loaded thumbnail, uniform scale
    # and crop; inspect its source-rect mapping at t=0 and fit at t=end.
    p.evaluate("viewerSeek(0)")
    initial=p.locator(".photo-entry-layer img").evaluate(r"""el=>{
      const r=el.getBoundingClientRect(), c=getComputedStyle(el).clipPath;
      const a=c.match(/inset\((.*?) round/)[1].match(/[\d.]+(?=px)/g).map(Number);
      const i=[a[0],a[1]??a[0],a[2]??a[0],a[3]??a[1]??a[0]];
      const k=r.width/parseFloat(el.style.width);
      return {x:r.x+i[3]*k,y:r.y+i[0]*k,w:r.width-(i[3]+i[1])*k,h:r.height-(i[0]+i[2])*k}
    }""")
    near(initial["x"],r["x"]);near(initial["y"],r["y"]);near(initial["w"],r["width"]);near(initial["h"],r["height"])
    p.evaluate("viewerSeek(257)")
    dest=p.locator(".photo-entry-layer img").bounding_box()
    end=p.locator(".lg-stage").bounding_box()
    near(dest["x"]+dest["width"]/2,end["x"]+end["width"]/2)
    near(dest["y"]+dest["height"]/2,end["y"]+end["height"]/2)
    assert dest["width"]<=end["width"]+2 and dest["height"]<=end["height"]+2
    p.evaluate("viewerSeek(0)")

def finish(p):
    p.evaluate("()=>{for(const a of viewerFrames){try{a.finish()}catch{}}}")
    expect(p.locator(".photo-entry-layer img")).to_have_count(0)
    expect(p.locator(".lg-stage img")).to_be_visible()
    assert not p.locator(".lg-view").evaluate("el=>el.classList.contains('photo-opening')")
    assert p.locator(".lg-view").evaluate("el=>getComputedStyle(el).animationName")=="none", "viewer must not restart the ordinary fade at transition completion"

def page_for(browser,theme="light",reduced="no-preference",freeze=True,height=844):
    p=browser.new_page(viewport={"width":390,"height":height},device_scale_factor=1,has_touch=True,is_mobile=True,
      color_scheme=theme,reduced_motion=reduced,locale="zh-CN")
    p.route("**/*",serve)
    p.add_init_script(mock+";sessionStorage.paired=1;localStorage.prefetch='off';localStorage.appearance='"+("深色" if theme=="dark" else "浅色")+"';"+(FREEZE if freeze else "")+
      ";window.closedView=0;Phone.viewerClosed=()=>window.closedView++;")
    p.goto("https://gallery.invalid/index.html")
    expect(p.locator(".lg-cell")).to_have_count(12)
    p.wait_for_timeout(450)
    return p

with sync_playwright() as pw:
    b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM") or "/usr/bin/chromium",args=["--no-sandbox"])
    frames=[]
    def frame(p,copies=1):
        if not CAPTURE:return
        image=Image.open(io.BytesIO(p.screenshot(animations="allow"))).convert("RGB")
        frames.extend([image]*copies)
    for theme in ("light","dark"):
        p=page_for(b,theme);errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
        frame(p,26)
        move(p)
        for t in range(0,258,20):
            p.evaluate("t=>viewerSeek(t)",t);frame(p)
        finish(p);frame(p,50)
        assert p.locator(".lg-stage img").count()==1
        # Zoom after settle; closing restores current grid and its original focus.
        p.get_by_role("button",name="放大",exact=True).tap()
        expect(p.get_by_role("button",name="适应屏幕",exact=True)).to_be_visible()
        p.get_by_role("button",name="返回图库").tap()
        expect(p.locator(".lg-view")).to_have_count(0)
        expect(p.locator(".lg-cell")).to_have_count(12)
        assert p.evaluate("document.activeElement.dataset.photo") is not None
        assert p.evaluate("closedView")>=2
        p.locator(".lg-cell").first.locator("img").evaluate("img=>img.decode()")
        move(p)
        p.get_by_role("button",name="返回图库").tap()
        expect(p.locator(".photo-entry-layer img")).to_have_count(0)
        # No layer survives a fast close.
        assert not errors,errors
        p.close()
        print("PASS",theme,"source crop/fit, single real viewer image, zoom, secure close, quick close")
    p=page_for(b,reduced="reduce")
    p.locator(".lg-cell").first.tap()
    expect(p.locator(".lg-stage img")).to_be_visible()
    assert p.locator(".photo-entry-layer img").count()==0
    assert p.evaluate("viewerFrames.length")==0
    p.get_by_role("button",name="返回图库").tap()
    assert p.evaluate("closedView")>=2
    p.close()
    print("PASS reduced motion avoids the shared element, protection remains")
    p=page_for(b,freeze=False)
    p.locator(".lg-cell").first.tap()
    expect(p.locator(".lg-stage img")).to_be_visible()
    expect(p.locator(".photo-entry-layer img")).to_have_count(0)
    p.close()
    print("PASS production animation settles naturally")
    p=page_for(b,freeze=False,height=500)
    grid=p.locator(".gallery-pane .lg-body")
    grid.evaluate("el=>el.scrollTop=el.scrollHeight")
    before=grid.evaluate("el=>el.scrollTop")
    assert before>0
    selected=p.locator(".lg-cell").last
    selected.locator("img").evaluate("img=>img.decode()")
    selected.tap()
    expect(p.locator(".lg-stage img")).to_be_visible()
    p.get_by_role("button",name="返回图库").tap()
    near(grid.evaluate("el=>el.scrollTop"),before)
    assert p.evaluate("document.activeElement.dataset.photo")=="0000000000000000000000000000000b"
    p.close()
    print("PASS scrolled gallery preserves exact scroll position and selected thumbnail focus")
    p=page_for(b)
    # Thumbnail is lazy/broken: don't create a ghost from unavailable pixels.
    p.locator(".lg-cell").first.locator("img").evaluate("img=>{img.src='data:image/png;base64,INVALID'}")
    p.wait_for_function("document.querySelector('.lg-cell img').naturalWidth===0")
    p.locator(".lg-cell").first.tap()
    expect(p.locator(".lg-stage img")).to_be_visible()
    assert p.evaluate("viewerFrames.length")==0
    p.get_by_role("button",name="返回图库").tap()
    p.evaluate("""()=>{const send=Phone.send;Phone.send=(id,path,value)=>path==='/protect'?reply(id,'denied',{}):send.call(Phone,id,path,value)}""")
    p.locator(".lg-cell").first.tap()
    expect(p.get_by_text("未能开启看图保护，请重试")).to_be_visible()
    assert not p.locator(".lg-view,.photo-entry-layer img").count()
    p.close()
    print("PASS unresolved thumbnail falls back; denied protection never shows viewer or ghost")
    if CAPTURE:
        Path(CAPTURE).parent.mkdir(parents=True,exist_ok=True)
        # A full dark and light sequence, all frames rendered by the actual app.
        frames[0].save(CAPTURE,save_all=True,append_images=frames[1:],duration=20,loop=0,optimize=True)
        print("GIF",CAPTURE,len(frames),"frames")
    b.close()

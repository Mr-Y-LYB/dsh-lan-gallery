"""Optional motion proof, using actual DOM, CSS animation keyframes and synthetic UI fixtures."""
import os
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock, serve
import base64
import subprocess


with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN")
    p.route("**/*",serve)
    p.add_init_script(mock+";sessionStorage.paired='1';")
    p.goto("https://gallery.invalid/index.html")
    expect(p.locator(".lg-cell")).to_have_count(12)
    p.wait_for_timeout(650)
    cdp=p.context.new_cdp_session(p)
    movie=subprocess.Popen(["ffmpeg","-y","-v","error","-framerate","20","-f","image2pipe","-i","-",
        "-an","-vcodec","libx264","-threads","1","-crf","16","-preset","fast","-pix_fmt","yuv420p",
        "-movflags","+faststart","build/motion.mp4"],stdin=subprocess.PIPE)
    def frame():
        return base64.b64decode(cdp.send("Page.captureScreenshot",{"format":"png"})["data"])
    def pause(n):
        movie.stdin.write(frame()*n)
    # Scrub animations at 50 ms intervals so a busy host cannot drop frames.
    p.evaluate("""() => {
      const nativeTimeout=window.setTimeout;
      window.pending=[];
      window.setTimeout=(f,t,...a)=> {
        if (t===155||t===340) { pending.push([t,f]); return; }
        return nativeTimeout(f,t,...a)
      };
      window.freeze=()=>{
        window.framesToSeek=document.getAnimations();
        for (let a of framesToSeek) {a.pause();a.currentTime=0}
      };
    }""")
    def step(selector,n=8,hold=9):
        p.evaluate("""async selector=>{
          const btn=document.querySelector(selector);
          if(!btn)throw Error(selector);
          const r=btn.getBoundingClientRect();
          btn.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,pointerType:"touch",
            clientX:r.left+r.width/2,clientY:r.top+r.height/2}));
          btn.click();
          await Promise.resolve();
          await new Promise(requestAnimationFrame);
          freeze();
        }""",selector)
        for i in range(n):
            p.evaluate("t=>{for (let a of framesToSeek) a.currentTime=t}",50*i)
            movie.stdin.write(frame())
        p.evaluate("""async ()=>{
            for(let a of framesToSeek) {
              try {a.finish()} catch (_) {}
            }
            for(let [_,f] of pending.splice(0))f();
            await new Promise(requestAnimationFrame);
        }""")
        p.wait_for_timeout(70)
        pause(hold)
    pause(13)
    step("nav button:nth-child(2)")
    step(".choices button:nth-child(4)")
    step("nav button:nth-child(3)")
    step(".theme-row",hold=15)
    step(".appearance [role=radio]:nth-child(3)",4,14)
    step(".theme-row",hold=14)
    step(".close-sheet",4,5)
    step(".preferences [role=switch]")
    p.locator(".devices").evaluate("el=>el.scrollTop=el.scrollHeight")
    p.wait_for_timeout(150)
    pause(28)
    step(".updates-row",hold=20)
    step(".close-sheet",4,5)
    step("nav button:first-child",hold=15)
    step(".lg-cell",hold=14)
    step(".lg-tools .accent",hold=22)
    step(".lg-tools .accent",hold=8)
    step(".lg-stage",hold=13)
    step(".lg-stage",hold=10)
    movie.stdin.close()
    assert movie.wait()==0
    browser.close()

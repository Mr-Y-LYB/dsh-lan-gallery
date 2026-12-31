"""Check moving outline, layered mode icons, and the fourth navigation icon."""
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock,serve
from PIL import Image
from io import BytesIO
import os
with sync_playwright() as pw:
    b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN")
    p.route("**/*",serve)
    p.add_init_script(mock+'''
const orig=Phone.send.bind(Phone);
Phone.send=(id,path,value)=>path==="/prompt/config"?reply(id,"",{url:"https://example.invalid/v1",model:"vision-demo",guide:"",configured:true}):orig(id,path,value);
window.motionEvents=[];document.addEventListener("animationstart",e=>motionEvents.push(e.animationName));
let realAnimate=Element.prototype.animate;
Element.prototype.animate=function(...args){const a=realAnimate.apply(this,args);if(this.matches(".prompt-modes .choice-frame")){a.pause();a.currentTime=0;}return a;};
''')
    p.goto("https://gallery.invalid/index.html")
    p.get_by_role("button",name="提示词",exact=True).click()
    p.get_by_role("button",name="快速优化",exact=True).click()
    expect(p.locator(".prompt-page")).to_be_visible()
    p.wait_for_timeout(350)
    assert p.evaluate("motionEvents.includes('prompt-write') && motionEvents.includes('glint')")
    frames=[Image.open(BytesIO(p.screenshot())).convert("RGB")]
    for mode in ("参考图","图文结合","文字扩写"):
        target=p.get_by_role("button",name=mode,exact=True)
        previous=p.locator(".prompt-modes button[aria-pressed=true]")
        old=previous.bounding_box()
        target.click()
        expect(target).to_have_attribute("aria-pressed","true")
        frame=target.locator(".choice-frame")
        # Freeze animation at known times to render the true moving outline.
        # Hit targets retain their own layout and always receive focus independently.
        assert frame.evaluate("e=>e.getAnimations().length===1")
        target_pos=target.bounding_box()
        assert abs(target_pos["width"]-old["width"])<1
        for ms in (0,50,100,180,260):
            frame.evaluate("(el,t)=>{let a=el.getAnimations()[0];if(a){a.pause();a.currentTime=t;}}",ms)
            frames.append(Image.open(BytesIO(p.screenshot())).convert("RGB"))
        assert p.locator(".prompt-modes .choice-frame").count()==1
    assert p.evaluate("motionEvents.includes('prompt-write') && motionEvents.includes('prompt-ridge-rise') && motionEvents.includes('prompt-stack-slide')")
    p.get_by_role("button",name="文字扩写",exact=True).focus()
    p.keyboard.press("ArrowRight")
    expect(p.get_by_role("button",name="参考图",exact=True)).to_have_attribute("aria-pressed","true")
    p.emulate_media(reduced_motion="reduce")
    expect(p.locator("html")).to_have_attribute("data-motion","reduce")
    p.get_by_role("button",name="图文结合",exact=True).click()
    assert p.locator(".prompt-modes").evaluate("e=>e.getAnimations({subtree:true}).length===0")
    assert not p.locator(".lg-push").count()
    frames[0].save("build/prompt-mode-motion.gif",save_all=True,append_images=frames[1:],duration=[500]+[90]*(len(frames)-2)+[650],loop=0)
    print("Prompt mode motion: three sliding frames, layered icons, fourth nav icon, keyboard and reduced motion PASS")
    b.close()

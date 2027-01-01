"""Exercise actual bottom feedback and reduced-motion behavior."""
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock,serve
from PIL import Image
from io import BytesIO
import os
with sync_playwright() as pw:
    b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    p.route("**/*",serve);p.add_init_script(mock)
    p.goto("https://gallery.invalid/index.html")
    p.get_by_role("button",name="设备",exact=True).click()
    p.get_by_role("button",name="版本与更新",exact=True).click()
    p.wait_for_timeout(300)
    p.evaluate("""() => {
     let old=Phone.send.bind(Phone);
     Phone.send=(id,path,value)=>{if(path==='/updates'){window.completeCheck=()=>{window.completeCheck=null;reply(id,'',{state:'current'})};return;}return old(id,path,value);};
    }""")
    p.get_by_role("button",name="检查更新",exact=True).click()
    expect(p.locator(".jelly-toast")).to_contain_text("正在检查")
    frames=[]
    for _ in range(8):
        frames.append(Image.open(BytesIO(p.screenshot())).convert("RGB"))
        p.wait_for_timeout(55)
    p.wait_for_function("typeof window.completeCheck==='function'")
    p.evaluate("window.completeCheck()")
    expect(p.locator(".jelly-toast")).to_contain_text("暂未发现新版本")
    assert p.locator(".jelly-toast").count()==1
    for _ in range(3):
        frames.append(Image.open(BytesIO(p.screenshot())).convert("RGB"))
        p.wait_for_timeout(90)
    frames[0].save("build/jelly-feedback.gif",save_all=True,append_images=frames[1:],duration=[90]*(len(frames)-1)+[1000],loop=0)
    p.screenshot(path="build/jelly-light.png")
    p.evaluate("document.documentElement.dataset.theme='dark'")
    p.screenshot(path="build/jelly-dark.png")
    p.emulate_media(reduced_motion="reduce")
    p.evaluate("document.documentElement.dataset.motion='reduce'")
    p.get_by_role("button",name="检查更新",exact=True).click()
    expect(p.locator(".jelly-toast")).to_contain_text("正在检查")
    assert p.locator(".jelly-toast").evaluate("el=>el.getAnimations({subtree:true}).length===0")
    p.wait_for_function("typeof window.completeCheck==='function'")
    p.evaluate("window.completeCheck()")
    expect(p.locator(".jelly-toast")).to_contain_text("暂未发现新版本")
    assert not p.locator(".lg-push").count()
    print("Jelly feedback: immediate pending, single replaced result, dark and reduced motion PASS")
    b.close()

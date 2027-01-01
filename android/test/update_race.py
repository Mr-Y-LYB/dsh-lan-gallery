"""A slow launch lookup cannot replace a later explicit result in the update sheet."""
import os
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve

with sync_playwright() as pw:
    b=pw.chromium.launch(headless=True,executable_path=os.getenv("CHROMIUM"))
    p=b.new_page(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    p.route("**/*",serve)
    p.add_init_script(mock+"""
    const base=Phone.send.bind(Phone);
    window.n=0;window.cancelled=[];
    Phone.cancel=id=>cancelled.push(id);
    Phone.send=(id,path,value)=>{
      if(path!=='/updates')return base(id,path,value);
      n++;
      if(JSON.parse(value).manual){
        window.finishCheck=()=>reply(id,'',{state:'new',version:'v0.6.5',code:60500,notes:'合成测试'});
      }else{
        window.launchId=id;
        window.stale=()=>reply(id,'',{state:'current',code:60401});
      }
    };
    """)
    p.goto("https://gallery.invalid/index.html")
    def button(label):return p.get_by_role("button",name=label,exact=True)
    button("设备").tap()
    button("版本与更新").tap()
    button("检查更新").tap()
    p.wait_for_function("typeof finishCheck==='function'")
    p.evaluate("window.dispatchEvent(new Event('foreground'));finishCheck()")
    expect(button("立即更新")).to_be_visible()
    p.evaluate("stale()")
    p.wait_for_timeout(350)
    expect(p.locator(".update-status")).to_contain_text("v0.6.5")
    assert p.evaluate("n===2&&cancelled.includes(launchId)")
    button("关闭版本与更新").tap()
    expect(p.locator(".updates")).to_have_count(0)
    button("版本与更新").tap()
    expect(button("立即更新")).to_be_visible()
    print("PASS late passive lookup ignored, foreground coalesced and explicit result retained on reopen")
    b.close()

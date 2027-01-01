"""Offline filter with an invalidated original, lost metadata and a slow export."""
import os,re
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
fixture=r"""
sessionStorage.paired=1;localStorage.prefetch="off";
const base=Phone.send.bind(Phone);
window.saves=window.meta=0;window.broken=true;
Phone.send=(id,path,value)=>{
 if(path==='/recent'&&window.invalid)return reply(id,'',{saved:['1'.padStart(32,'0')]});
 if(path.startsWith('/part/')&&broken){window.failPart=()=>{window.invalid=true;reply(id,'原图损坏')};return}
 if(path.startsWith('/j/')){meta++;if(broken)return reply(id,'网络暂不可用')}
 if(path.startsWith('/save/')){saves++;window.savedOk=()=>reply(id,'',{message:'合成原图已保存'});return}
 base(id,path,value)
}
"""
with sync_playwright() as pw:
    b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=b.new_page(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",serve)
    p.add_init_script(mock+fixture)
    p.goto("https://gallery.invalid/index.html")
    def button(name):return p.get_by_role("button",name=name,exact=True)
    p.locator(".filters button").nth(1).tap()
    expect(p.locator(".lg-cell")).to_have_count(2)
    p.locator(".lg-cell").first.tap()
    button("生成参数").tap()
    expect(button("重试参数")).to_be_visible()
    p.wait_for_function("typeof failPart==='function'")
    p.evaluate("failPart()")
    p.wait_for_timeout(250)
    assert not errors,errors
    expect(p.locator(".lg-idx")).to_have_text("1 / 2")
    expect(button("重新载入图片")).to_be_visible()
    p.evaluate("window.invalid=window.broken=false;window.dispatchEvent(new Event('online'))")
    expect(p.locator(".lg-stage img")).to_have_attribute("alt",re.compile("原图"))
    expect(p.get_by_text("橙色山丘",exact=True)).to_be_visible()
    p.evaluate("window.dispatchEvent(new Event('online'))")
    assert p.evaluate("meta")==2
    button("生成参数").tap()
    save=button("保存原图")
    save.evaluate("el=>{el.click();el.click()}")
    p.wait_for_function('saves>0')
    assert p.evaluate("saves")==1
    p.evaluate("savedOk()")
    expect(p.get_by_text("合成原图已保存")).to_be_visible()
    expect(save).to_be_enabled()
    button("返回图库").tap()
    expect(p.locator(".lg-cell")).to_have_count(2)
    assert not errors,errors
    print("PASS offline viewer retains position after corruption, reconnect restores metadata and original, repeated save creates one export")
    b.close()

"""Offline filter with an invalidated original, lost metadata and a slow export."""
import os,re
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
fixture=r"""
sessionStorage.paired=1;localStorage.prefetch="off";
const base=Phone.send.bind(Phone);
window.saves=window.meta=0;window.broken=true;
Phone.send=(id,path,value)=>{
 if(path==='/recent'&&window.invalid){
  const items=Array.from({length:12},(_,n)=>({mtime:1700000000-3600*n,bytes:1024,id:n.toString(16).padStart(32,"0")}));
  return reply(id,'',{items,ready:items.map(i=>i.id),saved:[items[1].id],verified:[],damaged:[items[0].id],storageError:false})
 }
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
    expect(button("重新载入图片")).to_contain_text("原图校验失败")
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

# A slow startup list may replace an item after its cached original is open.
with sync_playwright() as pw:
    b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=b.new_page(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",serve)
    p.add_init_script(mock+r"""
    sessionStorage.paired=1;localStorage.prefetch="off";
    const base=Phone.send.bind(Phone),photo="1".repeat(32);
    window.generation=0;
    function rows(){return {items:[{id:photo,mtime:1700000000,rev:String(generation).repeat(32),bytes:1024}],
      ready:[photo],saved:[photo],verified:[photo]}}
    Phone.send=(id,path,value)=>{
      if(path==="/recent")return reply(id,"",rows());
      if(path==="/list"||path==="/feed"){
        if(generation)return reply(id,"",rows());
        window.replacePhoto=()=>{generation=1;reply(id,"",rows())};return;
      }
      if(path==="/j/"+photo)return reply(id,"",{prompt:generation?"替换后的合成参数":"替换前的合成参数"});
      base(id,path,value)
    };
    """)
    p.goto("https://gallery.invalid/index.html")
    p.wait_for_function("typeof replacePhoto==='function'")
    p.locator(".lg-cell").first.tap()
    expect(p.locator(".lg-stage img")).to_have_attribute("alt",re.compile("原图"))
    p.get_by_role("button",name="生成参数").tap()
    expect(p.get_by_text("替换前的合成参数",exact=True)).to_be_visible()
    p.evaluate("replacePhoto()")
    p.wait_for_timeout(450)
    assert not p.locator(".lg-stage, .lg-info").count(),"viewer still offers old metadata and export after replacement"
    expect(p.get_by_text("图片已更换，请重新打开",exact=True)).to_be_visible()
    p.locator(".lg-cell").first.tap()
    expect(p.locator(".lg-stage img")).to_have_attribute("alt",re.compile("原图"))
    p.get_by_role("button",name="生成参数").tap()
    expect(p.get_by_text("替换后的合成参数",exact=True)).to_be_visible()
    assert p.evaluate("calls.filter(([x])=>x.startsWith('/part/')).length")==2
    assert not errors,errors
    print("PASS late same-ID replacement drops previous metadata and export, fresh re-open reads the new item")
    b.close()

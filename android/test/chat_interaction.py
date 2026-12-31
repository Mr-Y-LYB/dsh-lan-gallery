"""Offline phone entry-point checks. No device, model, real IME or gateway."""
import os
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock, serve

fixture = r"""
const prior = Phone.send.bind(Phone);
window.retries = [];
Phone.retryChatIme = repeat => { retries.push(repeat) };
const events = [];
function add(role,text) {
  events.push({id:events.length,role,text,reasoning:"PRIVATE",result:"PRIVATE"});
}
for(let i=0;i<100;i++)add("tool","工具执行完成");
add("user","第一轮");
add("tool","正在调用工具：query");
add("assistant","进度说明");
add("tool","工具执行完成");
add("tool","正在调用工具：write");
add("tool","工具执行失败");
add("assistant","第一轮答复");
add("user","第二轮");
add("system","PRIVATE");
add("developer","PRIVATE");
add("reasoning","PRIVATE");
add("tool",'正在调用工具：{"args":"PRIVATE"}');
for(let i=0;i<27;i++){
  add("tool","正在调用工具："+"a".repeat(100));
  add("tool","工具执行完成");
}
add("tool","正在调用工具：last");
let running=true;
window.finish=()=>{add("tool","工具执行失败");add("assistant","第二轮答复");running=false};
Phone.send=(id,path,value)=>{
  if(path==="/prompt/config")return reply(id,"",{model:"mock",configured:true});
  if(path==="/prompt/chat-list")return reply(id,"",{sessions:[]});
  if(path!=="/chat")return prior(id,path,value);
  const after=JSON.parse(value).after??-1;
  reply(id,"",{available:true,session:"sample",grant:"a".repeat(32),
    status:running?"running":"idle",stream:"",cursor:events.length-1,
    messages:events.filter(m=>m.id>after)});
};
"""

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN")
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",serve)
    p.add_init_script(mock+fixture)
    p.goto("https://gallery.invalid/index.html")
    def button(name):
        return p.get_by_role("button",name=name,exact=True)
    button("提示词").tap()
    field=p.get_by_label("对话消息")
    field.tap()
    expect(field).to_be_focused()
    p.wait_for_function("retries.length===1")
    assert p.evaluate("retries")==[False]
    field.evaluate("e=>e.click()")
    p.wait_for_timeout(650)
    assert p.evaluate("retries")==[False]
    field.tap()
    p.wait_for_function("retries.length===2")
    assert p.evaluate("retries")==[False,True]
    field.dispatch_event("compositionstart")
    field.tap()
    p.wait_for_timeout(650)
    assert p.evaluate("retries")==[False,True]
    field.dispatch_event("compositionend")
    draft="中文草稿\n"*12
    field.fill(draft)
    # Simulate the WebView bounds after IME insets, including short landscape.
    for w,h in [(320,400),(320,320),(568,250),(800,280),(390,480),(390,844)]:
        p.set_viewport_size(dict(width=w,height=h))
        p.wait_for_function("""()=>{const b=document.querySelector('.chat-composer').getBoundingClientRect(),
          page=document.querySelector('.chat-page');
          return b.top>=0&&b.bottom<=page.getBoundingClientRect().bottom+1&&page.scrollWidth<=page.clientWidth+1}""",timeout=3000)
        expect(field).to_have_value(draft)
        expect(field).to_be_focused()
    assert p.evaluate("retries")==[False,True]
    # Re-enter the app's tab multiple times. Leaving must cancel an armed check,
    # no keyboard request can occur on resume alone, and the next trusted tap
    # must recheck the native connection even when this is a first tap.
    for _ in range(2):
        button("图库").tap()
        button("提示词").tap()
        expect(field).to_have_value(draft)
        expect(field).not_to_be_focused()
        before=p.evaluate("retries.length")
        p.evaluate("window.dispatchEvent(new Event('foreground'))")
        p.wait_for_timeout(650)
        assert p.evaluate("retries.length")==before
        field.tap()
        p.wait_for_function("n=>retries.length===n+1",arg=before)
        assert p.evaluate("retries.at(-1)")==False
        expect(field).to_have_value(draft)
        field.tap()
        button("图库").tap()
        p.wait_for_timeout(650)
        assert p.evaluate("retries.length")==before+1
        button("提示词").tap()
    button("电脑 DSH").tap()
    expect(field).to_be_disabled()
    groups=p.locator(".chat-tools button")
    expect(groups).to_have_count(3) # truncated head, first turn, live turn
    expect(groups.nth(1)).to_have_text("工具记录 · 4 条 · 1 条失败")
    expect(groups.last).to_have_text("正在调用工具 · 55 条")
    assert p.locator(".chat-tools li").count()==0
    assert groups.evaluate_all("xs=>xs.every(x=>x.offsetHeight>=48&&x.offsetHeight<=64)")
    groups.nth(1).focus()
    p.keyboard.press("Enter")
    expect(groups.nth(1)).to_have_attribute("aria-expanded","true")
    assert p.locator(".chat-tools li").all_text_contents()==[
        "正在调用工具：query","工具执行完成","正在调用工具：write","工具执行失败"]
    expect(p.get_by_text("进度说明",exact=True)).to_be_visible()
    p.keyboard.press("Space")
    expect(groups.nth(1)).to_have_attribute("aria-expanded","false")
    groups.last.tap()
    expect(p.locator(".chat-tools li")).to_have_count(55)
    assert groups.last.evaluate("""e=>{const b=e.parentElement.getBoundingClientRect(),
        v=e.closest('.chat-transcript').getBoundingClientRect();return b.top>=v.top-1&&b.bottom<=v.bottom+1}""")
    assert "PRIVATE" not in p.locator(".chat-transcript").evaluate("e=>e.textContent")
    p.evaluate("finish()")
    expect(groups.last).to_have_text("工具记录 · 56 条 · 1 条失败")
    expect(groups.last).to_have_attribute("aria-expanded","true")
    expect(p.get_by_text("第二轮答复",exact=True)).to_be_visible()
    expect(field).to_be_enabled()
    expect(field).not_to_be_focused()
    for w,h,theme in [(320,640,"light"),(390,844,"dark"),(800,600,"light")]:
        p.set_viewport_size(dict(width=w,height=h))
        p.emulate_media(color_scheme=theme,reduced_motion="reduce")
        p.evaluate("theme=>document.documentElement.dataset.theme=theme",theme)
        groups.last.scroll_into_view_if_needed()
        assert p.locator(".chat-tools ol:visible").evaluate("""e=>e.scrollHeight>e.clientHeight
            &&e.offsetHeight<=241&&e.scrollWidth<=e.clientWidth+1""")
        assert p.locator(".chat-transcript").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert groups.last.evaluate("e=>!e.getAnimations({subtree:true}).length")
        p.screenshot(path=f"build/chat-tools-{w}-{theme}.png")
    groups.last.tap()
    expect(groups.last).to_have_attribute("aria-expanded","false")
    field.tap()
    expect(field).to_be_focused()
    button("API 直连").tap()
    expect(field).to_have_value(draft)
    expect(field).not_to_be_focused()
    p.wait_for_timeout(650)
    assert p.evaluate("retries")==[False,True,False,False]
    assert not errors,errors
    print("PASS chat re-tap, composition, draft, short screens, 169 events, live/error folding, themes, privacy")
    browser.close()

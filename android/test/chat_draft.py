"""Typing must break the previous tap sequence, even if the editor keeps focus."""
import os
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    p.route("**/*",serve)
    p.add_init_script(mock+"window.events=[];Phone.retryChatIme=repeat=>events.push(repeat)")
    p.goto("https://gallery.invalid/index.html")
    p.get_by_role("button",name="提示词",exact=True).tap()
    field=p.get_by_label("对话消息")
    field.tap()
    p.wait_for_function("events.length===1")
    field.fill("长行与输入法测试\n"*240)
    p.wait_for_timeout(750)
    field.evaluate("""e=>{
      window.changes=0;
      new MutationObserver(a=>changes+=a.length).observe(e,{attributes:true,attributeFilter:['style']});
      e.setSelectionRange(e.value.length,e.value.length)
    }""")
    for text in "🌿abc":p.keyboard.insert_text(text)
    p.wait_for_timeout(750)
    print("Style mutations at maximum height:",p.evaluate("changes"),flush=True)
    field.tap()
    p.wait_for_function("events.length>=2",timeout=3500)
    assert p.evaluate("events")==[False,False],p.evaluate("events")
    assert p.evaluate("changes")==0
    field.fill("短句")
    p.wait_for_function("document.querySelector('.chat-composer textarea').offsetHeight<=50")
    expect(field).to_have_value("短句")
    print("PASS 240 lines, no repeated style resets, shrink after deletion, new IME gesture after edits")
    browser.close()

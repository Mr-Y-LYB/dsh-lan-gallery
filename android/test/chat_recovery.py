"""Packaged React entry point, synthetic desktop. Never retry a user action on reconnect."""
import os,re
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
fixture=r"""
const baseSend=Phone.send.bind(Phone);
window.trace=[];window.link='ready';
Phone.send=(id,path,value)=>{
 const d=JSON.parse(value);
 if(path==='/prompt/chat-send')trace.push({op:'api'});
 if(path!=='/chat')return baseSend(id,path,value);
 trace.push(d);
 if(link==='hold'){window.resumeSnapshot=()=>reply(id,'会话未授权或已更换，请重新连接');return}
 if(link==='offline')return reply(id,'连接中断，请检查网络后重试');
 if(link==='revoked')return d.op==='snapshot'?reply(id,'会话未授权或已更换，请重新连接'):reply(id,'',{available:false});
 if(link==='legacy'&&d.op==='submit')return reply(id,'未收到电脑确认，请核对会话。操作不会自动重发');
 if(d.op==='submit')window.sent=true;
 const messages=[{id:1,role:'assistant',text:'模拟回复一'}];
 if(sent)messages.push({id:2,role:'user',text:trace.find(x=>x.op==='submit').text});
 if(link==='back')messages.push({id:3,role:'assistant',text:'模拟回复二'});
 return reply(id,'',{available:true,grant:'a'.repeat(32),session:'synthetic',status:sent&&link!=='back'?'running':'idle',
  task:sent?'b'.repeat(32):null,cursor:messages.length,messages:messages.filter(m=>m.id>(d.after??0)),
  delivered:[{id:'1'.repeat(32),turn:1,seq:1}],jobs:[]});
};
window.sent=false;
"""
with sync_playwright() as pw:
    b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=b.new_page(viewport={"width":360,"height":740},is_mobile=True,has_touch=True)
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",serve)
    p.add_init_script(mock+fixture)
    p.goto("https://gallery.invalid/index.html")
    def button(name):return p.get_by_role("button",name=name,exact=True)
    button("提示词").tap()
    button("电脑 DSH").tap()
    expect(p.get_by_text("模拟回复一")).to_be_visible()
    text="  合成  α\n第二行 🏞️  "
    p.get_by_label("对话消息").fill(text)
    button("发送").tap()
    expect(button("停止")).to_be_visible()
    p.evaluate("window.link='offline'")
    p.wait_for_function("trace.some(x=>x.op==='snapshot')",timeout=8000)
    p.evaluate("window.link='back';window.dispatchEvent(new Event('online'))")
    expect(p.get_by_text("模拟回复二")).to_be_visible(timeout=8000)
    t=p.evaluate("trace")
    assert [x['op'] for x in t if x['op']!='snapshot']==['ping','submit'],t
    assert all(x['after']==2 and x['grant']=='a'*32 for x in t if x['op']=='snapshot'),t
    assert next(x for x in t if x['op']=='submit')['text']==text
    expect(p.get_by_text("模拟回复一")).to_have_count(1)
    print("PASS same grant and cursor, one verbatim submit, no ping/reset, stop or API fallback",flush=True)
    p.get_by_label("对话消息").fill("未发送草稿")
    p.get_by_role("button",name=re.compile("^生图结果")).tap()
    expect(p.locator(".chat-native-image img")).to_have_count(1)
    p.evaluate("window.link='offline';window.dispatchEvent(new Event('foreground'))")
    expect(p.get_by_text("电脑暂时不可达")).to_be_visible(timeout=6500)
    expect(p.locator(".chat-native-image img")).to_have_count(0)
    expect(button("发送")).to_be_disabled()
    p.evaluate("window.link='back';window.dispatchEvent(new Event('online'))")
    expect(p.locator(".chat-native-image img")).to_have_count(1)
    p.evaluate("""()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    expect(p.locator(".chat-native-image, .chat-message, .chat-results-pane")).to_have_count(0)
    p.evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
    expect(p.locator(".chat-native-image img")).to_have_count(1)
    button("图库").tap()
    p.evaluate("window.link='hold'")
    button("提示词").tap()
    p.wait_for_function("typeof resumeSnapshot==='function'")
    assert p.locator(".chat-native-image, .chat-message, .chat-results-pane").count()==0, "stale results before revalidation"
    p.evaluate("window.link='revoked';resumeSnapshot()")
    expect(p.get_by_text("电脑在线 · 待授权")).to_be_visible(timeout=6500)
    expect(p.locator(".chat-native-image, .chat-message, .chat-results-pane")).to_have_count(0)
    expect(p.get_by_label("对话消息")).to_have_value("未发送草稿")
    expect(button("电脑 DSH")).to_have_attribute("aria-pressed","true")
    assert not errors,errors
    print("PASS unavailable vs authorization revoked, stale content hidden and local draft retained")
    p.evaluate("window.sent=false;window.link='legacy';window.dispatchEvent(new Event('online'))")
    expect(button("发送")).to_be_enabled(timeout=6500)
    button("发送").tap()
    warning=p.get_by_text("未收到电脑确认，请核对会话。操作不会自动重发",exact=True)
    expect(warning).to_be_visible()
    p.evaluate("window.dispatchEvent(new Event('foreground'))")
    p.wait_for_function("trace.at(-1).op==='snapshot'&&trace.at(-1).after===1")
    p.wait_for_timeout(150)
    assert warning.is_visible(),"poll erased an uncertain delivery warning"
    assert p.evaluate("trace.filter(x=>x.op==='submit').length")==2
    expect(p.get_by_label("对话消息")).to_have_value("未发送草稿")
    assert not errors,errors
    print("PASS uncertain delivery remains visible after polling without replay")
    b.close()

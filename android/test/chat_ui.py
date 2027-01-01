"""Synthetic UI exercise: multi-turn stream, local history, remote authorization and no data leak."""
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
import os
extra=r"""
const old=Phone.send.bind(Phone);
let rows=[],sessions=[],seq=0,allowed=false,remoteRows=[],remoteCursor=-1;
const cfg={url:"https://fixture.invalid/chat/completions",model:"deepseek-flash",guide:"synthetic guide",configured:true};
window.chatCalls=[];
Phone.send=(id,path,value)=>{
 let d=JSON.parse(value);if(!path.startsWith("/prompt/")&&path!=="/chat")return old(id,path,value);
 chatCalls.push([path,d]);
 if(path==="/prompt/config")return reply(id,"",cfg);
 if(path==="/prompt/chat-list")return reply(id,"",{sessions:sessions.map(({messages,...r})=>r)});
 if(path==="/prompt/chat-new"){
  let row={id:"local-"+(++seq),title:"新对话",model:cfg.model,guide:d.guide,messages:[]};sessions.push(row);return reply(id,"",row);
 }
 if(path==="/prompt/chat-open")return reply(id,"",sessions.find(s=>s.id===d.session));
 if(path==="/prompt/chat-delete"){sessions=sessions.filter(s=>s.id!==d.session);return reply(id,"",{sessions});}
 if(path==="/prompt/chat-send"){
  let row=sessions.find(s=>s.id===d.session),response=row.messages.length?"已调整为暖色光线，保留构图。":"晨光下的山峦，云雾层叠，写实摄影。";
  setTimeout(()=>chatDelta(id,response.slice(0,6)),30);
  window.completeChat=()=>{window.completeChat=null;chatDelta(id,response.slice(6));row.messages.push({role:"user",text:d.text,hasImage:!!d.token},{role:"assistant",text:response});row.title="山景设计";reply(id,"",row)};return;
 }
 if(path==="/chat"){
  if(!window.allowHost)return reply(id,"",{available:false});
  if(d.op==="submit"){remoteRows.push({id:++remoteCursor,role:"user",text:d.text},{id:++remoteCursor,role:"assistant",text:"来自电脑真实会话的模拟回复"});}
  return reply(id,"",{available:true,session:"fixture-session",grant:"a".repeat(32),status:"idle",waiting:false,task:null,image:true,stream:"",cursor:remoteCursor,messages:remoteRows.filter(m=>d.op!=="snapshot"||m.id>d.after)});
 }
 reply(id,"",{});
};
"""
with sync_playwright() as pw:
 b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
 p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN",reduced_motion="no-preference")
 errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
 p.route("**/*",serve);p.add_init_script(mock+extra);p.goto("https://gallery.invalid/index.html")
 def button(n):return p.get_by_role("button",name=n,exact=True)
 button("提示词").click()
 expect(button("API 直连")).to_have_attribute("aria-pressed","true")
 expect(p.get_by_text("deepseek-flash",exact=True)).to_be_visible()
 expect(p.get_by_label("对话消息")).to_be_visible()
 p.get_by_label("对话消息").fill("帮我写一个自然光山景的提示词")
 button("发送").click()
 expect(p.locator(".chat-message.outgoing .chat-bubble")).to_be_visible()
 assert p.locator(".chat-message.outgoing .chat-bubble").evaluate("e=>getComputedStyle(e).animationName")=="chat-send-pop"
 p.evaluate("completeChat()")
 expect(p.get_by_text("晨光下的山峦，云雾层叠，写实摄影。",exact=True)).to_be_visible()
 p.emulate_media(reduced_motion="reduce")
 p.get_by_label("对话消息").fill("再把光线改成暖色")
 button("发送").click()
 expect(p.locator(".chat-message.outgoing .chat-bubble")).to_be_visible()
 assert p.locator(".chat-message.outgoing .chat-bubble").evaluate("e=>getComputedStyle(e).animationName")=="none"
 p.evaluate("completeChat()")
 p.emulate_media(reduced_motion="no-preference")
 expect(p.get_by_text("已调整为暖色光线，保留构图。",exact=True)).to_be_visible()
 assert p.evaluate("chatCalls.filter(([p])=>p==='/prompt/chat-send').every(([p,d])=>d.session==='local-1')")
 assert p.locator(".chat-message.user .chat-bubble").count()==2
 assert p.locator(".chat-message.assistant .chat-bubble").count()==2
 assert p.locator("svg.config-icon [id]").evaluate_all("els=>new Set(els.map(e=>e.id)).size===els.length")
 assert p.locator(".chat-message.user .chat-bubble").first.evaluate("e=>getComputedStyle(e,'::after').right==='-7px'")
 assert p.locator(".chat-message.assistant .chat-bubble").first.evaluate("e=>getComputedStyle(e,'::after').left==='-7px'")
 p.screenshot(path="build/chat-api-light.png")
 button("历史对话").click();expect(p.get_by_text("山景设计")).to_be_visible()
 button("关闭弹层").click()
 p.emulate_media(color_scheme="dark");p.evaluate("document.documentElement.dataset.theme='dark'")
 p.wait_for_timeout(500)
 p.screenshot(path="build/chat-api-dark.png")
 button("电脑 DSH").click()
 expect(p.get_by_text("电脑在线 · 待授权")).to_be_visible()
 p.evaluate("window.allowHost=true")
 expect(p.get_by_text("电脑 DSH 已授权")).to_be_visible(timeout=8000)
 p.get_by_label("对话消息").fill("继续修改构图")
 button("发送").click()
 expect(p.get_by_text("来自电脑真实会话的模拟回复")).to_be_visible()
 p.screenshot(path="build/chat-dsh-dark.png")
 for width in (320,390,800):
  p.set_viewport_size({"width":width,"height":844})
  assert p.locator(".prompt-page").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
  assert p.locator(".chat-composer").evaluate("e=>{let b=e.getBoundingClientRect();return b.bottom<=innerHeight&&b.top>=0}")
  assert p.locator(".chat-workbench button:visible").evaluate_all("es=>es.every(e=>e.offsetHeight>=48&&e.offsetWidth>=48)")
 p.set_viewport_size({"width":390,"height":844})
 button("API 直连").click()
 expect(p.get_by_text("已调整为暖色光线，保留构图。",exact=True)).to_be_visible()
 assert not p.get_by_text("来自电脑真实会话的模拟回复").count()
 button("新建对话").click()
 p.get_by_label("对话消息").fill("这是新的独立对话")
 button("电脑 DSH").click()
 button("API 直连").click()
 expect(p.get_by_label("对话消息")).to_have_value("这是新的独立对话")
 expect(p.get_by_text("从一句灵感开始")).to_be_visible()
 assert not p.get_by_text("已调整为暖色光线，保留构图。",exact=True).count()
 button("历史对话").click()
 expect(p.get_by_text("山景设计")).to_be_visible()
 assert not errors,errors
 print("PASS dual engine UI, multi-turn, local history, streaming, remote isolation, accessibility dimensions")
 b.close()

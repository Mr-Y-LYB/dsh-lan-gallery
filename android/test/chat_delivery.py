"""Native delivered results plus session/model controls, using synthetic art."""
import os,re
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
fixture=r"""
const prior=Phone.send.bind(Phone);
let grant="a".repeat(32),session="original",model="Model 1";
const ids=Array.from({length:5},(_,n)=>n.toString(16).padStart(32,"0"));
Phone.send=(id,path,value)=>{
 const d=JSON.parse(value);
 if(path==="/prompt/config")return reply(id,"",{configured:true,model:"fixture"});
 if(path==="/prompt/chat-list")return reply(id,"",{sessions:[]});
 if(path!=="/chat")return prior(id,path,value);
 if(d.op==="models")return reply(id,"",{models:[{id:"1".repeat(32),label:"Model 1",provider:"Fixture",selected:model==="Model 1"},{id:"2".repeat(32),label:"Model 2",provider:"Fixture",selected:model==="Model 2"},{id:"3".repeat(32),label:"Model 2",provider:"Plugin with a very long provider label",selected:false}]});
 if(d.op==="model_select")model="Model 2";
 if(d.op==="new_session"){grant="b".repeat(32);session="fresh"}
 if(d.op==="fork_session"){grant="c".repeat(32);session="fork"}
 return reply(id,"",{available:true,session,grant,status:"idle",cursor:7,stream:"",management:{create:true,fork:true,models:true,model},
  delivered:session!=="fresh"?ids.map((id,seq)=>({id,seq:seq+1,turn:0})):[],jobs:session!=="fresh"?[1,2,3].map(n=>({source:"dshgallery",task:("f"+n).padStart(32,"f"),state:"failed",code:"result_unavailable",completed:true})):[],
  messages:session!=="fresh"?[{role:"assistant",id:7,text:"五张风景已交付"}]:[]});
};
"""
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",serve)
    p.add_init_script("Array.prototype.at=undefined;Object.hasOwn=undefined;"+mock+fixture)
    p.goto("https://gallery.invalid/index.html")
    p.get_by_role("button",name="提示词",exact=True).tap()
    p.get_by_role("button",name="电脑 DSH",exact=True).tap()
    expect(p.get_by_text("五张风景已交付")).to_be_visible()
    result=p.get_by_role("button",name=re.compile("^生图结果"))
    expect(result).to_have_attribute("aria-label","生图结果，5 张完成")
    assert p.locator(".chat-native-image").count()==0
    p.get_by_label("对话消息").fill("未发送的草稿")
    result.tap()
    expect(p.get_by_role("region",name="生图结果列表")).to_be_visible()
    expect(p.locator(".chat-native-image img")).to_have_count(5)
    expect(p.get_by_text("最近交付")).to_be_visible()
    expect(p.get_by_role("button",name="查看已隐藏的失效记录（3 项）")).to_be_visible()
    expect(p.locator(".chat-draw-job")).to_have_count(0)
    p.get_by_role("button",name="查看已隐藏的失效记录（3 项）").tap()
    expect(p.get_by_text("原图已不可用",exact=True)).to_have_count(3)
    expect(p.locator(".chat-draw-job [role=progressbar]")).to_have_count(0)
    p.get_by_role("button",name="隐藏失效记录").tap()
    expect(p.locator(".chat-draw-job")).to_have_count(0)
    assert p.locator(".chat-transcript img").count()==0
    p.screenshot(path="build/chat-native-delivery.png")
    p.get_by_role("button",name="对话",exact=True).tap()
    expect(p.get_by_label("对话消息")).to_have_value("未发送的草稿")
    p.get_by_role("button",name="选择电脑模型").tap()
    expect(p.get_by_role("button",name="Model 2 Fixture")).to_be_visible()
    expect(p.get_by_role("button",name="Model 2 Plugin with a very long provider label")).to_be_visible()
    expect(p.get_by_role("heading",name="Fixture",exact=True)).to_be_visible()
    expect(p.get_by_role("heading",name="Plugin with a very long provider label")).to_be_visible()
    p.wait_for_timeout(450)
    p.screenshot(path="build/chat-native-models.png")
    p.get_by_role("button",name="Model 2 Fixture").tap()
    expect(p.get_by_text("电脑执行 · Model 2")).to_be_visible()
    p.get_by_role("button",name="新建电脑会话").tap()
    p.wait_for_timeout(650)
    p.screenshot(path="build/chat-native-new.png")
    p.get_by_role("button",name="继承并连接").tap()
    expect(p.get_by_text("已继承原会话上下文",exact=True)).to_be_visible()
    expect(p.get_by_text("五张风景已交付")).to_be_visible()
    # A native fork inherits committed conversation history, not unsent local text.
    expect(p.get_by_label("对话消息")).to_have_value("")
    p.get_by_label("对话消息").fill("分支独有草稿")
    p.get_by_role("button",name="新建电脑会话").tap()
    p.get_by_role("button",name="新建并连接").tap()
    expect(p.get_by_text("五张风景已交付")).to_have_count(0)
    expect(p.get_by_text("新会话已连接")).to_be_visible()
    expect(p.get_by_label("对话消息")).to_have_value("")
    result.tap()
    expect(p.get_by_text("还没有生图结果")).to_be_visible()
    assert not errors,errors
    print("PASS five native deliveries in separate pane, model selection, new original DSH grant and draft isolated")
    browser.close()

"""Authorized chat job states advance independently of message cursor."""
import base64, io, os
from PIL import Image
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock, serve

buf=io.BytesIO()
Image.new("RGB",(24,32),"#78aadd").save(buf,"JPEG")
jpeg=base64.b64encode(buf.getvalue()).decode()
fixture=r"""
const prior=Phone.send.bind(Phone), task="1".repeat(32);
let state="running", authorized=true, grant="a".repeat(32);
window.chatJobState=(value)=>state=value;
window.revokeChatJob=()=>authorized=false;
window.newGrant=()=>{authorized=true;grant="b".repeat(32);state="empty"};
window.previewCalls=[];
Phone.send=(id,path,value)=>{
  const d=JSON.parse(value);
  if(path==="/prompt/config")return reply(id,"",{configured:true,model:"fixture"});
  if(path==="/prompt/chat-list")return reply(id,"",{sessions:[]});
  if(path!=="/chat")return prior(id,path,value);
  if(d.op==="draw_result"){
    previewCalls.push([d.grant,d.task]);
    if(!authorized||d.grant!==grant||d.task!==task)return reply(id,"unauthorized");
    return reply(id,"",{task,state:"done",width:864,height:1152,preview:"__JPEG__"});
  }
  if(!authorized)return reply(id,"",{available:false});
  const jobs=state==="empty"?[]:[{source:"dshgallery",task,state,phase:"steps",value:4,max:8,
       code:state==="checking"?"offline":undefined,eta:9},
       {source:"qwen_image",task:"2".repeat(32),state:"done",secret:"PRIVATE"}];
  return reply(id,"",{available:true,session:grant,grant,status:"idle",cursor:7,stream:"",localDraw:true,
    messages:d.op==="ping"?[{role:"assistant",id:7,text:"已受理本机任务"}]:[],jobs});
};
""".replace("__JPEG__",jpeg)
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",serve)
    p.add_init_script(mock+fixture)
    p.goto("https://gallery.invalid/index.html")
    p.get_by_role("button",name="提示词",exact=True).tap()
    p.get_by_role("button",name="电脑 DSH",exact=True).tap()
    expect(p.get_by_text("已受理本机任务",exact=True)).to_be_visible()
    field=p.get_by_label("对话消息")
    field.fill("合成蓝色立方体")
    p.get_by_role("button",name="使用本机工作流").tap()
    expect(field).to_have_value("请使用 Dshgallery 本机工作流生图，先确认可用模板和实际参数，不调用第三方网关。\n合成蓝色立方体")
    p.get_by_role("button",name="使用本机工作流").tap()
    assert "请使用" in field.input_value() and field.input_value().count("请使用")==1
    expect(p.get_by_role("progressbar",name="当前节点进度")).to_have_attribute("aria-valuenow","4")
    assert p.locator(".chat-draw-job").count()==1
    assert "PRIVATE" not in p.locator(".chat-transcript").inner_text()
    p.evaluate("chatJobState('checking')")
    expect(p.get_by_text("连接中断，等待恢复")).to_be_visible(timeout=7000)
    expect(p.get_by_text("原任务保留，不会重复提交。")).to_be_visible()
    p.evaluate("chatJobState('done')")
    expect(p.get_by_text("生成完成")).to_be_visible(timeout=7000)
    expect(p.get_by_role("img",name="生成结果预览")).to_be_visible()
    expect(p.get_by_text("864 × 1152 · 原图可到图库保存")).to_be_visible()
    assert p.evaluate("previewCalls.length")==1
    p.get_by_role("img",name="生成结果预览").scroll_into_view_if_needed()
    p.screenshot(path="build/chat-job-preview.png")
    p.evaluate("revokeChatJob()")
    expect(p.get_by_text("电脑 DSH 未连接")).to_be_visible(timeout=7000)
    assert p.get_by_role("img",name="生成结果预览").count()==0
    assert p.evaluate("!JSON.stringify(localStorage).includes('base64')")
    p.evaluate("newGrant()")
    expect(p.get_by_text("电脑 DSH 已授权")).to_be_visible(timeout=7000)
    assert p.locator(".chat-draw-job").count()==0
    assert p.evaluate("previewCalls.length")==1
    assert not errors,errors
    print("PASS chat jobs live progress, unchanged cursor, same-grant preview, no foreign-job or stale preview after revocation")
    browser.close()

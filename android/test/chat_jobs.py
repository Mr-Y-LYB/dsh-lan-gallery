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
const tasks=Array.from({length:8},(_,i)=>(i+1).toString().repeat(32));
window.decoding=0;window.peak=0;

Phone.send=(id,path,value)=>{
  const d=JSON.parse(value);
  if(path==="/prompt/config")return reply(id,"",{configured:true,model:"fixture"});
  if(path==="/prompt/chat-list")return reply(id,"",{sessions:[]});
  if(path!=="/chat")return prior(id,path,value);
  if(d.op==="draw_result"){
    previewCalls.push([d.grant,d.task]);
    if(!authorized||d.grant!==grant||!tasks.includes(d.task))return reply(id,"unauthorized");
    if(state==="complete"){
      peak=Math.max(peak,++decoding);
      return setTimeout(()=>{
        decoding--;
        if(d.task===tasks[1]&&previewCalls.filter(c=>c[1]===d.task).length===1)return reply(id,"offline");
        return reply(id,"",{task:d.task,state:"done",width:864+tasks.indexOf(d.task),height:1152,preview:"__JPEG__"});
      },75);
    }
    return reply(id,"",{task,state:"done",width:864,height:1152,preview:"__JPEG__"});
  }
  if(!authorized)return reply(id,"",{available:false});
  if(d.op==="submit")window.sentOriginal=d.text;
  const batch=state==="partial"||state==="complete";
  const jobs=batch?tasks.map((task,i)=>({task,index:i+1,count:8,batch:tasks[0],source:"dshgallery",
    state:i===4?"failed":i===7?"cancelled":state==="partial"&&i===2?"running":"done",
    phase:"steps",value:6,max:8})).reverse():state==="empty"?[]:[{source:"dshgallery",task,state,phase:"steps",value:4,max:8,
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
    original="  合成蓝色立方体\n红色球体  "
    field.fill(original)
    expect(p.get_by_role("button",name="使用本机工作流")).to_have_count(0)
    expect(field).to_have_value(original)
    p.get_by_role("button",name="发送",exact=True).tap()
    p.wait_for_function("window.sentOriginal === "+__import__("json").dumps(original,ensure_ascii=False))
    expect(field).to_have_value("")
    print("PASS remote composer sends original text without inserting local workflow instructions")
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
    p.evaluate("chatJobState('partial')")
    expect(p.get_by_text("批量生图 · 已结束 7 / 8 · 全部结束后展示结果")).to_be_visible(timeout=7000)
    expect(p.locator(".chat-draw-job")).to_have_count(8)
    expect(p.get_by_role("progressbar",name="当前节点进度")).to_have_attribute("aria-valuenow","6")
    assert p.evaluate("previewCalls.length")==1
    expect(p.get_by_role("img",name="生成结果预览")).to_have_count(0)
    expect(p.get_by_role("button",name="查看预览")).to_have_count(0)
    p.evaluate("chatJobState('complete')")
    expect(p.get_by_text("本批已结束 · 成功 6 · 失败 1 · 取消 1")).to_be_visible(timeout=7000)
    expect(p.get_by_role("img",name="生成结果预览")).to_have_count(5)
    assert p.evaluate("peak")==2
    assert p.evaluate("previewCalls.length")==7
    p.get_by_role("button",name="重试预览").tap()
    expect(p.get_by_role("img",name="生成结果预览")).to_have_count(6)
    assert [t.split()[0] for t in p.locator(".chat-draw-preview small").all_inner_texts()]==["864","865","866","867","869","870"]
    # Compact cards must stay within the transcript on small screens and both themes.
    for w,h,theme in [(320,640,"light"),(390,844,"dark"),(800,600,"light")]:
        p.set_viewport_size(dict(width=w,height=h))
        p.emulate_media(color_scheme=theme,reduced_motion="reduce")
        p.evaluate("theme=>document.documentElement.dataset.theme=theme",theme)
        assert p.locator(".chat-draw-batch").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert p.locator(".chat-draw-batch-grid").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert p.locator(".chat-draw-batch .chat-draw-job").evaluate_all("xs=>xs.every(e=>e.scrollWidth<=e.clientWidth+1)")
        assert p.locator(".chat-draw-batch .chat-draw-heading strong").evaluate_all("xs=>xs.every(e=>e.clientWidth>=55)")
    p.set_viewport_size(dict(width=390,height=844))
    p.locator(".chat-draw-batch").evaluate("e=>e.scrollIntoView({block:'start'})")
    p.screenshot(path="build/chat-batch-preview.png")
    print("PASS compact batch responsive layout in narrow, dark and wide views")
    assert p.evaluate("previewCalls.slice(1).every(c=>c[0]==='b'.repeat(32))")
    p.evaluate("revokeChatJob()")
    expect(p.get_by_text("电脑 DSH 未连接")).to_be_visible(timeout=7000)
    expect(p.get_by_role("img",name="生成结果预览")).to_have_count(0)
    assert p.evaluate("!JSON.stringify(localStorage).includes('base64')")
    print("PASS 8 ordered phone cards, wait for all, failure/cancel summary, bounded concurrent previews, preview-only retry and revoke")
    assert not errors,errors
    print("PASS chat jobs live progress, unchanged cursor, same-grant preview, no foreign-job or stale preview after revocation")
    browser.close()

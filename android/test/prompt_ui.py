"""Exercise the actual React UI in a mobile viewport, stubbing the native bridge only."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock, serve
import os
prompt_mock = """
let originalSend=Phone.send.bind(Phone), savedCfg={url:"",model:"",guide:"默认写作总纲",configured:false};
window.promptCalls=[];
Phone.send=(id,path,value)=>{
 if(!path.startsWith("/prompt/"))return originalSend(id,path,value);
 let data=JSON.parse(value);promptCalls.push([path,data]);
 setTimeout(()=>{
  let r={},error="";
  if(path==="/prompt/config")r=savedCfg;
  if(path==="/prompt/chat-list")r={sessions:[]};
  if(path==="/prompt/save"){
    savedCfg={url:data.url,model:data.model,guide:data.guide,configured:true};r=savedCfg;
  }
  if(path==="/prompt/choose-guide")r={guide:"自定义 Markdown 总纲：构图与光线"};
  if(path==="/prompt/choose-image")r={token:"synthetic-reference",width:512,height:384,bytes:40960,preview:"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"};
  if(path==="/prompt/reset"){savedCfg={url:"",model:"",guide:"默认写作总纲",configured:false};r=savedCfg;}
  if(path==="/prompt/test")r={message:"连接成功（文字请求）"};
  if(path==="/prompt/rewrite"){
    if(window.apiFailure)error="API 限流或额度不足，请稍后重试";
    else r={text:"优化结果："+(data.prompt||"参考图")+(data.token?" / 图片":"")};
  }
  reply(id,error,r);
 },35);
};
"""
with sync_playwright() as pw:
    b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN")
    p.set_default_timeout(10000)
    errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",serve);p.add_init_script(mock+prompt_mock)
    p.goto("https://gallery.invalid/index.html")
    def button(name):return p.get_by_role("button",name=name,exact=True)
    button("提示词").click()
    expect(p.get_by_role("heading",name="提示词",exact=True)).to_be_visible()
    expect(p.get_by_text("尚未配置模型")).to_be_visible()
    expect(button("API 设置")).to_have_count(1)
    expect(p.locator(".prompt-model-card button")).to_have_count(0)
    p.screenshot(path="build/prompt-unconfigured.png")
    button("API 设置").click()
    expect(button("API 设置")).to_have_count(0)
    expect(p.get_by_label("API 地址")).to_be_visible()
    p.get_by_label("API 地址").fill("https://mock.invalid/v1")
    p.get_by_label("模型名称").fill("vision-example")
    p.get_by_label("API Key").fill("fake-key-never-sent")
    button("导入 .md").click()
    expect(p.get_by_label("生图总纲（Markdown / 文本）")).to_have_value("自定义 Markdown 总纲：构图与光线")
    p.locator(".prompt-page").evaluate("e=>e.scrollTop=0")
    p.wait_for_timeout(200)
    p.screenshot(path="build/prompt-page-settings.png")
    button("测试当前连接").click()
    expect(p.get_by_text("连接成功（文字请求） · 测试不会保存修改")).to_be_visible()
    assert p.evaluate("promptCalls.filter(([x])=>x==='/prompt/test').at(-1)[1].key")=="fake-key-never-sent"
    assert not p.evaluate("promptCalls.some(([x])=>x==='/prompt/save')")
    button("保存配置").click()
    expect(p.get_by_text("vision-example")).to_be_visible()
    button("快速优化").click()
    expect(p.get_by_label("初始提示词")).to_be_visible()
    assert button("优化提示词").is_disabled()
    p.get_by_label("初始提示词").fill("黄昏山脉")
    p.evaluate("window.apiFailure=true")
    button("优化提示词").click()
    expect(p.locator(".prompt-note")).to_contain_text("API 限流或额度不足")
    expect(p.get_by_label("初始提示词")).to_have_value("黄昏山脉")
    p.evaluate("window.apiFailure=false")
    button("优化提示词").click()
    expect(p.get_by_label("可编辑结果")).to_have_value("优化结果：黄昏山脉")
    assert p.evaluate("promptCalls.filter(([x])=>x==='/prompt/rewrite').at(-1)[1].style")=="krea"
    button("参考图").click()
    expect(p.get_by_label("初始提示词")).to_be_hidden()
    p.get_by_role("button",name="选择参考图",exact=False).click()
    expect(p.get_by_alt_text("已选择的参考图")).to_be_visible()
    button("优化提示词").click()
    expect(p.get_by_label("可编辑结果")).to_have_value("优化结果：参考图 / 图片")
    assert p.evaluate("promptCalls.filter(([x])=>x==='/prompt/rewrite').at(-1)[1].prompt")==""
    button("图文结合").click()
    p.get_by_label("初始提示词").fill("柔和自然光")
    button("优化提示词").click()
    expect(p.get_by_label("可编辑结果")).to_have_value("优化结果：柔和自然光 / 图片")
    assert not p.evaluate("calls.some(([path,data])=>path==='/draw'&&data.op==='submit')")
    p.locator(".prompt-page").evaluate("e=>{e.scrollTop=0;e.scrollLeft=0}")
    p.wait_for_timeout(250)
    p.wait_for_timeout(3500)
    p.screenshot(path="build/prompt-page-light.png")
    p.get_by_label("可编辑结果").fill("一句话定调：9:16 竖幅自然风光照片，黄昏山脉。\n构图：近处山脊沿画面下缘延伸，远山逐层消隐，地平线位于上三分之一。\n场景：淡蓝天空、暖金色夕阳与灰蓝山影形成层次。\n光线：柔和侧逆光，薄雾在山谷间弥散，高光保留细节。\n质感：自然胶片色彩、细腻颗粒，清晰而不生硬。")
    button("用于生图").scroll_into_view_if_needed()
    p.screenshot(path="build/prompt-page-result.png")
    p.emulate_media(color_scheme="dark");p.evaluate("document.documentElement.dataset.theme='dark'")
    p.locator(".prompt-page").evaluate("e=>{e.scrollTop=0;e.scrollLeft=0}")
    p.wait_for_timeout(250)
    p.screenshot(path="build/prompt-page-dark.png")
    for width in (320,390,800):
        p.set_viewport_size({"width":width,"height":844})
        assert p.locator(".prompt-page").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        assert p.locator("nav button").evaluate_all("els=>els.every(el=>{const r=el.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1})")
        assert p.locator(".prompt-page button:visible").evaluate_all("els=>els.every(el=>el.offsetHeight>=48&&el.offsetWidth>=48)")
    p.set_viewport_size({"width":390,"height":844})
    p.get_by_label("可编辑结果").fill("手动校对后的提示词")
    button("用于生图").click()
    expect(p.get_by_role("heading",name="生图",exact=True)).to_be_visible()
    expect(p.get_by_role("button",name="提示词",exact=True)).to_be_visible()
    button("提示词").click()
    expect(p.get_by_label("可编辑结果")).to_have_value("手动校对后的提示词")
    button("API 设置").click()
    expect(p.get_by_label("API Key")).to_have_value("")
    expect(p.get_by_text("Key 已加密保存，不会回显。测试使用当前填写的配置。")).to_be_visible()
    button("测试当前连接").click()
    expect(p.get_by_text("连接成功（文字请求） · 测试不会保存修改")).to_be_visible()
    assert p.evaluate("promptCalls.filter(([x])=>x==='/prompt/test').at(-1)[1].key")==""
    button("关闭 API 设置").click()
    button("生图").click()
    assert not p.locator(".prompt-page:visible").count()
    p.evaluate("sessionStorage.paired=1")
    p.reload()
    button("生图").click()
    expect(p.get_by_label("提示词",exact=True)).to_be_visible()
    assert not errors,errors
    print("Standalone prompt UI: four tabs, import, key, three modes, style, errors, apply, dark/width checks PASS")
    b.close()

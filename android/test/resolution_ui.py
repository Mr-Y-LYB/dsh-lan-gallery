"""Exercise paired Studio against synthetic authorized resolution metadata."""
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock,serve
import os
fixture="""
window.resMode="new";
const orig=Phone.send.bind(Phone);
const rows=[["自然光",864,1152],["人像",640,832],["A 模板",832,1472],["B 模板",832,1472],["细节控制",768,1360],["动作控制",768,1360]];
Phone.send=(id,path,value)=>{
 const data=JSON.parse(value);
 if(path==="/draw"&&data.op==="ping"){
  calls.push([path,data]);
  const workflows=rows.map(([label,width,height],n)=>({id:"wf_"+n.toString(16).padStart(32,"0"),label,
    ...(window.resMode==="new"&&n!==5?{resolution:{width,height,min:64,max:4096,step:8,maxPixels:4194304}}:{}),
    ...(window.resMode==="new"?{controls:{stages:[8,4],negative_prompt:true,cfg:{min:0,max:12,default:1},steps:{min:1,max:150,default:8},scheduler:{choices:["simple","normal"],default:"normal"}}}:{})}));
  return setTimeout(()=>reply(id,"",{state:"online",progress:1,workflows,upload:{version:1,part:8192,max:1048576},
      ...(window.resMode==="new"?{resolutionControl:1}:{})}),10);
 }
 return orig(id,path,value);
}
sessionStorage.paired=1;
"""
with sync_playwright() as pw:
 b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
 p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN")
 p.route("**/*",serve);p.add_init_script(mock+fixture)
 p.goto("https://gallery.invalid/index.html")
 def btn(name):return p.get_by_role("button",name=name,exact=True)
 btn("生图").click()
 expect(btn("基础分辨率")).to_have_attribute("aria-expanded","false")
 sampling=p.locator(".sampling-card summary")
 expect(sampling).to_contain_text("基础采样参数")
 expect(sampling).to_contain_text("8+4 步")
 assert sampling.evaluate("e=>e.offsetHeight>=48&&getComputedStyle(e).listStyleType==='none'")
 assert p.locator(".sampling-card").evaluate("e=>!e.open")
 def check_clear_gap():
  p.wait_for_function("""()=>{const b=document.querySelector('.clear-prompt')?.getBoundingClientRect(),t=document.querySelector('#studioPrompt')?.getBoundingClientRect();return b&&t&&t.top-b.bottom>=8&&b.height>=48}""",timeout=4000)
  assert p.evaluate("""()=>{const b=document.querySelector('.clear-prompt').getBoundingClientRect(),t=document.querySelector('#studioPrompt').getBoundingClientRect();return t.top-b.bottom>=8&&b.height>=48}""")
 check_clear_gap()
 p.screenshot(path="build/studio-60200-layout-light.png")
 sampling.click()
 expect(p.get_by_label("CFG",exact=True)).to_be_visible()
 p.get_by_label("CFG",exact=True).fill("2")
 btn("恢复采样默认值").click()
 expect(p.get_by_label("CFG",exact=True)).to_have_value("")
 sampling.click()
 assert p.locator(".sampling-card").evaluate("e=>!e.open")
 print("PASS matching sampling disclosure, effective 48dp target and prompt-clear spacing")
 btn("基础分辨率").click()
 expect(p.get_by_label("宽度",exact=True)).to_have_value("864")
 expect(p.get_by_label("高度",exact=True)).to_have_value("1152")
 btn("9:16").click()
 expect(p.get_by_label("宽度",exact=True)).to_have_value("720")
 expect(p.get_by_label("高度",exact=True)).to_have_value("1280")
 p.get_by_label("宽度",exact=True).fill("768")
 p.get_by_label("高度",exact=True).fill("1360")
 p.get_by_label("提示词",exact=True).fill("自然光的山景，柔和胶片质感")
 expect(btn("展开或收起负面提示词")).to_have_attribute("aria-expanded","false")
 expect(p.get_by_label("负面提示词",exact=True)).to_be_hidden()
 btn("展开或收起负面提示词").click()
 p.get_by_label("负面提示词",exact=True).fill("低清晰度")
 p.get_by_label("种子",exact=True).fill("123")
 btn("清空提示词").click()
 expect(p.get_by_label("提示词",exact=True)).to_have_value("")
 expect(p.get_by_label("负面提示词",exact=True)).to_have_value("低清晰度")
 btn("展开或收起负面提示词").click()
 expect(p.get_by_label("负面提示词",exact=True)).to_be_hidden()
 expect(p.locator(".negative-state")).to_have_text("已填写")
 expect(p.get_by_label("种子",exact=True)).to_have_value("123")
 expect(p.get_by_label("宽度",exact=True)).to_have_value("768")
 expect(p.get_by_label("高度",exact=True)).to_have_value("1360")
 assert btn("开始生成").is_disabled()
 p.get_by_label("提示词",exact=True).fill("自然光的山景，柔和胶片质感")
 p.get_by_label("宽度",exact=True).fill("721")
 assert btn("开始生成").is_disabled()
 expect(p.locator(".resolution-card [role=alert]")).to_be_visible()
 p.get_by_label("宽度",exact=True).fill("768")
 p.evaluate("document.activeElement.blur()")
 p.locator(".resolution-card").scroll_into_view_if_needed()
 p.wait_for_timeout(3500)
 p.screenshot(path="build/resolution-light.png")
 p.emulate_media(color_scheme="dark");p.evaluate("document.documentElement.dataset.theme='dark'")
 p.wait_for_timeout(300);p.screenshot(path="build/resolution-dark.png")
 btn("完成").click()
 expect(btn("基础分辨率")).to_have_attribute("aria-expanded","false")
 p.locator(".resolution-card").scroll_into_view_if_needed()
 p.wait_for_timeout(300)
 p.screenshot(path="build/resolution-compact-dark.png")
 p.emulate_media(color_scheme="light");p.evaluate("document.documentElement.dataset.theme='light'")
 p.wait_for_timeout(250)
 p.screenshot(path="build/resolution-compact-light.png")
 btn("开始生成").click()
 p.wait_for_function("calls.some(([path,data])=>path==='/draw'&&data.op==='submit'&&data.width===768&&data.height===1360&&data.negative_prompt==='低清晰度')")
 expect(p.get_by_text("已生成",exact=False).first).to_be_visible(timeout=10000)
 btn("人像").click()
 btn("基础分辨率").click()
 expect(p.get_by_label("宽度",exact=True)).to_have_value("640")
 expect(p.get_by_label("高度",exact=True)).to_have_value("832")
 btn("1:1").click();btn("恢复模板尺寸").click()
 expect(p.get_by_label("宽度",exact=True)).to_have_value("640")
 expect(p.get_by_label("高度",exact=True)).to_have_value("832")
 btn("动作控制").click()
 expect(p.locator(".resolution-card")).to_have_count(0)
 expect(p.get_by_text("此模板未开放基础尺寸编辑",exact=False)).to_be_visible()
 btn("自然光").click()
 btn("基础分辨率").click()
 expect(p.get_by_label("宽度",exact=True)).to_have_value("768")
 for width in (320,390,800):
  p.set_viewport_size({"width":width,"height":844})
  check_clear_gap()
  assert sampling.evaluate("e=>e.scrollWidth<=e.clientWidth+1&&e.offsetHeight>=48")
  assert p.locator(".resolution-card").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
  assert p.locator(".resolution-card button:visible").evaluate_all("els=>els.every(e=>e.offsetWidth>=48&&e.offsetHeight>=48)")
 p.set_viewport_size({"width":390,"height":844})
 p.evaluate("window.resMode='old'")
 btn("刷新工作流").click()
 expect(p.locator(".resolution-card")).to_have_count(0)
 expect(p.get_by_text("更新电脑插件后刷新工作流",exact=False)).to_be_visible()
 btn("开始生成").click()
 p.wait_for_function("calls.filter(([p,d])=>p==='/draw'&&d.op==='submit').length===2")
 assert p.evaluate("(()=>{const v=calls.filter(([p,d])=>p==='/draw'&&d.op==='submit').at(-1)[1];return !('width' in v)&&!('height' in v)})()")
 print("PASS 6-workflow resolution discovery, manual size/preset/default, clear positive only, submit dimensions, unsupported and old compatibility, themes and responsive touch targets")
 b.close()

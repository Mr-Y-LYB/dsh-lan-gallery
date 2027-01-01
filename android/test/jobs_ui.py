"""Studio v2 only saves an opaque task ID across WebView restart."""
import os
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock, serve

fixture = r"""
sessionStorage.paired=1;
window.fullText="  合成🌙\n".repeat(12000)+"完整结尾  ";
window.negative="第一行\n第二行";
Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copiedText=text}}});
const orig=Phone.send.bind(Phone);
Phone.send=(id,path,value)=>{
 const d=JSON.parse(value);
 if(path.startsWith("/j/"))return reply(id,"",window.missing?{}:{prompt:fullText,negative_prompt:negative,workflow:"turbo",model:"test.safetensors",steps:8,stage_steps:[8,4],seed:"18446744073709551614",cfg:1.5});
 if(path!=="/draw")return orig(id,path,value);
 calls.push([path,d]);
 if(d.op==="ping")return reply(id,"",{state:"online",jobs:2,progress:1,
   workflows:[{id:"wf_"+"1".repeat(32),label:"turbo",controls:{
     stages:[8,4],negative_prompt:false,cfg:{min:0,max:12,default:1},steps:{min:1,max:150,default:8},
     scheduler:{choices:["simple","normal"],default:"normal"}}}],
   upload:{version:1,part:8192,max:1048576}});
 if(d.op==="submit"){
   if(!sessionStorage.firstTask){sessionStorage.firstTask=d.task;return reply(id,"fetch failed");}
   return reply(id,"",{state:"accepted",task:d.task});
 }
 if(d.op==="claim"&&d.task===sessionStorage.firstTask)
   return reply(id,"",{state:"done",task:d.task,width:864,height:1152,seed:0,preview:""});
 if(d.op==="cancel")return reply(id,"",{state:"cancelled",task:d.task});
 return reply(id,"",{state:"running",phase:"steps",node:"4",value:6,max:8});
};
"""
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True, executable_path=os.environ.get("CHROMIUM"))
    p = b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    p.route("**/*",serve)
    p.add_init_script(mock+fixture)
    p.goto("https://gallery.invalid/index.html")
    def button(name):
        return p.get_by_role("button",name=name,exact=True)
    button("生图").click()
    p.get_by_text("基础采样参数",exact=False).click()
    p.get_by_label("提示词",exact=True).fill("private synthetic")
    p.get_by_label("CFG",exact=True).fill("13")
    assert button("开始生成").is_disabled()
    p.get_by_label("CFG",exact=True).fill("2.5")
    p.get_by_label("步数",exact=True).fill("7")
    p.get_by_label("调度器",exact=False).select_option("simple")
    button("开始生成").click()
    expect(button("恢复上次任务")).to_be_visible()
    assert p.evaluate("calls.some(([k,d])=>k==='/draw'&&d.op==='submit'&&d.cfg===2.5&&d.steps===7&&d.scheduler==='simple')")
    assert p.evaluate("localStorage.drawTask===sessionStorage.firstTask&&!JSON.stringify(localStorage).includes('private synthetic')")
    p.reload()
    button("生图").click()
    button("恢复上次任务").click()
    expect(p.get_by_text("已取回原任务结果")).to_be_visible()
    assert p.evaluate("!localStorage.drawTask&&!calls.some(([k,d])=>d.op==='submit')")
    p.get_by_label("提示词",exact=True).fill("second")
    button("开始生成").click()
    expect(p.get_by_text("当前节点进度")).to_be_visible()
    button("取消任务").click()
    expect(button("开始生成")).to_be_enabled()
    assert p.evaluate("!localStorage.drawTask&&calls.some(([k,d])=>d.op==='cancel'&&d.task!==sessionStorage.firstTask)")
    button("图库").click()
    p.locator(".lg-cell").first.click()
    button("生成参数").click()
    expect(button("复制提示词")).to_be_visible()
    assert p.evaluate('document.querySelector(".prompt-block p").textContent===fullText')
    button("复制提示词").click()
    p.wait_for_function("window.copiedText===fullText")
    button("复制参数").click()
    p.wait_for_function('window.copiedText.startsWith(fullText+"\\n\\nNegative: "+negative)')
    assert p.evaluate('copiedText.includes("种子 18446744073709551614")')
    p.locator("summary").filter(has_text="负面提示词").click()
    assert p.evaluate('document.querySelector(".lg-info details[open] p").textContent===negative')
    print("PASS full long prompt rendering, exact clipboard payloads, multiline negative")
    p.locator("summary").filter(has_text="尺寸与采样").click()
    for value in ["turbo","test.safetensors","8 + 4","18446744073709551614"]:
        expect(p.locator(".lg-facts")).to_contain_text(value)
    p.evaluate("window.missing=true")
    button("下一张").click()
    button("生成参数").click()
    expect(p.locator(".lg-info")).to_contain_text("生成参数未知")
    expect(button("复制提示词")).to_have_count(0)
    print("PASS viewer generation details, stage counts, model, exact seed and explicit unknown")
    b.close()
    print("PASS Studio controls, fetch failed, WebView reload, same-ID claim with zero resubmits, node and scoped cancel")

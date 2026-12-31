"""Mobile Chromium responsiveness benchmark; no private images, account or real API."""
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock,serve
import json,os,statistics
with sync_playwright() as pw:
    b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    p.route("**/*",serve)
    p.add_init_script(mock+'''
const prior=Phone.send.bind(Phone);
Phone.send=(id,path,value)=>{
 if(path==="/prompt/config")return reply(id,"",{url:"https://fixture.invalid/v1",model:"fixture-vision",guide:"",configured:true});
 if(path==="/prompt/rewrite")return setTimeout(()=>reply(id,"",{text:"合成测试结果：自然光与山景。".repeat(600)}),3500);
 return prior(id,path,value);
};
window.samples=[];window.longTasks=[];
try{new PerformanceObserver(list=>longTasks.push(...list.getEntries().map(e=>e.duration))).observe({entryTypes:["longtask"]})}catch(e){}
window.trackFrames=ms=>new Promise(resolve=>{
 let start=performance.now(),last=start;const a=[];const from=longTasks.length;
 function frame(t){if(t>=start){a.push(t-last);last=t;}if(t-start<ms)requestAnimationFrame(frame);else resolve({frames:a.slice(1),long:longTasks.slice(from)})}
 requestAnimationFrame(frame);
});
''')
    p.goto("https://gallery.invalid/index.html")
    p.get_by_role("button",name="提示词",exact=True).click()
    p.get_by_role("button",name="快速优化",exact=True).click()
    expect(p.get_by_text("fixture-vision")).to_be_visible()
    p.wait_for_timeout(350)
    cdp=p.context.new_cdp_session(p)
    results=[]
    for rate in (1,4):
        cdp.send("Emulation.setCPUThrottlingRate",{"rate":rate})
        for case in ("idle","rapid mode","long text edits","incremental typing","API pending + navigation"):
            if case=="idle":
                raw=p.evaluate("trackFrames(1600)")
            elif case=="rapid mode":
                raw=p.evaluate("""async()=>{
                    let samples=trackFrames(2000),buttons=[...document.querySelectorAll('.prompt-modes button')];
                    for(let i=0;i<18;i++){buttons[i%3].click();await new Promise(r=>setTimeout(r,75))}
                    return await samples
                }""")
            elif case=="long text edits":
                p.get_by_role("button",name="文字扩写",exact=True).click()
                raw=p.evaluate("""async()=>{
                  let samples=trackFrames(2000),t=document.querySelector('.prompt-page textarea');
                  const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
                  for(let i=0;i<14;i++){set.call(t,'山脉自然光，'.repeat(4500)+i);t.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,75))}
                  return await samples
                }""")
            elif case=="incremental typing":
                p.get_by_label("初始提示词").fill("山脉自然光，"*4500)
                el=p.get_by_label("初始提示词");el.focus()
                p.keyboard.press("End")
                p.evaluate("window.typingSample=trackFrames(1800)")
                for c in "sunsetlandscape":
                    p.keyboard.insert_text(c);p.wait_for_timeout(45)
                raw=p.evaluate("window.typingSample")
            else:
                p.get_by_label("初始提示词").fill("自然光山景")
                p.get_by_role("button",name="优化提示词",exact=True).click()
                expect(p.locator(".jelly-toast")).to_contain_text("正在优化")
                raw=p.evaluate("""async()=>{
                   let samples=trackFrames(2600),nav=[...document.querySelectorAll('nav button')];
                   for(let i=0;i<12;i++){nav[i%4].click();await new Promise(r=>setTimeout(r,125))}
                   nav[2].click();return await samples
                }""")
                expect(p.get_by_label("可编辑结果")).to_be_visible(timeout=8000)
            frames=raw["frames"];sort=sorted(frames)
            result=dict(cpu=rate,case=case,n=len(frames),median=round(statistics.median(frames),2),
               p95=round(sort[int(.95*(len(sort)-1))],2),max=round(max(frames),2),
               over50=sum(x>50 for x in frames),longtasks=len(raw["long"]),maxlong=round(max(raw["long"],default=0),2))
            results.append(result)
            assert not p.locator(".lg-push").count()
            print(json.dumps(result,ensure_ascii=False),flush=True)
    cdp.send("Emulation.setCPUThrottlingRate",{"rate":1})
    print("Completed synthetic frame timing; actual phone GPU and WebView may differ.")
    b.close()

"""Offline-only bridge and landscape fixtures shared by tests and motion capture."""
from pathlib import Path
from urllib.parse import urlparse

mock = """
window.calls=[];
window.Phone={systemDark(){return matchMedia("(prefers-color-scheme:dark)").matches},viewerClosed(){},tint(){},cancel(){},send(id,path,value){
  const data=JSON.parse(value);
  const items=Array.from({length:12},(_,n)=>({mtime:1700000000-3600*n,bytes:1024,id:n.toString(16).padStart(32,"0")}));
  const ids=items.map(i=>i.id);
  const recent={items,ready:ids,saved:ids.slice(0,2)};
  const paired=!!sessionStorage.paired;
  calls.push([path,data]);
  if(path==="/update/install"&&window.mockTransfer){
    const emit=(source,phase,bytes,total,speed)=>window.dispatchEvent(new CustomEvent("updateprogress",{detail:{code:data.code,source,phase,bytes,total,speed}}));
    // Drive each native event upon test acknowledgement so a busy runner
    // cannot skip a short-lived phase between DOM observations.
    const phases=[
      ()=>emit("mirror","connecting",0,200000,0),
      ()=>emit("mirror","downloading",70000,200000,51000),
      ()=>emit("github","connecting",0,200000,0),
      ()=>emit("github","downloading",170000,200000,80000),
      ()=>emit("github","verifying",200000,200000,0),
      ()=>reply(id,"",{ok:true})
    ];
    window.nextTransfer=()=>{if(phases.length)phases.shift()()};
    window.nextTransfer();
    return;
  }
  setTimeout(()=>{
    let r={},error="";
    if(path.startsWith("/storage")) {
      if(path==="/storage/choose" && window.pick==="denied")error="未更改保存位置，请选择允许读写并可长期授权的文件夹";
      else if(path==="/storage/choose" && window.pick==="ok")localStorage.tree="合成图库";
      if(path==="/storage/default")localStorage.removeItem("tree");
      r={custom:!!localStorage.tree,label:localStorage.tree||"Download/DSH Gallery",
         message: path==="/storage/default"?"已恢复默认保存位置":window.pick==="ok"?"保存位置已更新":"已取消，保存位置未改变",
         warning:localStorage.tree && window.revoked?"授权已失效，请重新选择":""};
    }
    if(path==="/update/schedule"&&window.scheduleFixture){
      const result={auto:true,allowed:true,notify:true,scheduled:window.scheduleFixture==="success",restricted:false,
        scheduleReason:window.scheduleFixture==="success"?"":"系统暂未接受后台任务，请稍后重试"};
      window.completeSchedule=()=>{window.completeSchedule=null;reply(id,"",result)};return;
    }
    if(path.startsWith("/update/")){
      if(path==="/update/enable")localStorage.install="yes";
      if(path==="/update/disable")localStorage.install="no";
      if(path==="/update/notify")localStorage.notify="yes";
      r={auto:localStorage.install==="yes",allowed:!!window.authorized,notify:localStorage.notify==="yes",scheduled:!window.noSchedule,restricted:!!window.restricted};
    }
    if(path==="/updates"){
      if(window.updateMode==="error")error="无法读取 GitHub 发布信息";
      r={state:window.updateMode||"empty",code:50302,version:"v0.5.3.2",notes:"• 调整图片浏览体验。\\n• 改善更新提醒。\\n[下载](https://example.org)\\n• SHA-256 50302"};
    }
    if(path==="/project" && window.noBrowser)error="未找到可打开 GitHub 的浏览器";
    if(path==="/device")r={version:"0.5.3.1",build:50301,paired,batch:true,canSave:true,source:false};
    if(path==="/pair"){
      if(data.code==="a".repeat(32))sessionStorage.paired=1;
      else error="配对码无效";
    }
    if(path==="/disconnect")sessionStorage.removeItem("paired");
    if(["/recent","/list","/feed"].includes(path))r=recent;
    if(sessionStorage.offline&&["/list","/feed"].includes(path))error="模拟离线";
    if(path.startsWith("/part/")){progress(id,12);progress(id,100)}
    if(path.startsWith("/j/"))r={prompt:"橙色山丘",negative_prompt:"低清晰度",steps:24,cfg:5.5,scheduler:"normal",sampler_name:"Euler",lora_names:["示例模型","风景 / 蓝色山丘","Glass-reflections-Soft-Long-Model-Name-0002.safetensors"],seed:0,width:640,height:480};
    if(path.startsWith("/save/")||path==="/original")r={message:"已保存至 "+(localStorage.tree||"Download/DSH Gallery")};
    if(path==="/draw"&&data.op==="ping"){
      const names=["自然光","人像","A 模板","B 模板","细节控制","动作控制"];
      r={state:"online",progress:1,workflows:names.map((label,i)=>({label,id:"wf_"+ids[i]}))};
      if(window.discovery==="legacy")delete r.workflows;else r.upload={version:1,part:8192,max:1048576,negative:true};
      if(window.discovery==="empty")r.workflows=[];
      if(window.discovery==="error")error="无法连接 ComfyUI";
    }
    if(path==="/draw"&&data.op==="submit"&&window.failFirst){window.failFirst=false;error="连接中断"}
    if(path==="/draw"&&data.op==="status")r={state:"done",width:640,height:480,seed:0,preview:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lJ0AAAAASUVORK5CYII="};
    if(path==="/draw" && data.op==="status" && window.timeline?.length){
      r=window.holdTimeline ? window.timeline[0] : window.timeline.shift();error=r.error||"";
    }
    reply(id,error,r);
  },15)
}};
"""
def serve(route):
    url=urlparse(route.request.url)
    assert url.netloc=="gallery.invalid",url
    if url.path.startswith("/api/"):
        n=int(url.path.split("/")[-1][:32],16)
        # Procedural landscape fixtures with no network or photos.
        import math
        palette=[("7052a9","fac9c1","fee2a3","6b5497","2c2553"),
                 ("ed805a","fce3ae","fff7d7","cb6355","763857"),
                 ("264286","e9a1ba","fff3cd","5862a2","192b59"),
                 ("5289a2","f3e5bb","fef7e7","338785","17475d"),
                 ("37306b","b26f9f","fee9a3","604980","201841"),
                 ("de9b80","fff1cc","ffffdf","a56457","5f434e")]
        a,b,c,d,e=palette[(n*5+n//3)%6]
        x=195+((n*71)%240)
        y=110+((n*43)%110)
        svg=f'''<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">
        <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#{a}"/><stop offset=".75" stop-color="#{b}"/></linearGradient></defs>
        <rect width="640" height="480" fill="url(#sky)"/><circle cx="{x}" cy="{y}" r="{44+11*(n%4)}" fill="#{c}"/>'''
        for k in range(32):
            svg+=f'<circle cx="{(k*997+n*91)%640}" cy="{(k*k*241+n*61)%226}" r="{1+k%3*.5}" fill="#{c}" opacity=".68"/>'
        for i,color in enumerate([d,d,e,e]):
            ridge=" ".join(f"{u},{252+i*56+46*math.sin(u/88+n+i*2)+21*math.sin(u/36+i*n)+7*math.sin(u/9+n)}" for u in range(0,650,10))
            svg+=f'<polygon points="0,480 {ridge} 640,480" fill="#{color}" opacity="{.54 if i%2==0 else .93}"/>'
        svg+='</svg>'
        route.fulfill(content_type="image/svg+xml",body=svg)
    else:
        f=Path("assets")/url.path[1:]
        if f.is_file():route.fulfill(path=f)
        else:route.fulfill(status=404)

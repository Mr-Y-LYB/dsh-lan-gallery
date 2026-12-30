"""Read two exact APKs. The Android bridge and network are deterministic, not device timings."""
from zipfile import ZipFile
from playwright.sync_api import sync_playwright,expect
from PIL import Image
from io import BytesIO
from urllib.parse import urlparse
from statistics import median
import sys,json,os,base64

def jpg(w):
    out=BytesIO()
    Image.new("RGB",(w,3*w//4),(99,82,135)).save(out,"JPEG")
    return out.getvalue()
thumb,medium,original=[jpg(x) for x in (256,1200,2048)]
mock=r"""
const item={id:"a".repeat(32),mtime:1700000000,bytes:2*1024*1024};
const rows={items:[item],ready:hot?[item.id]:[],saved:[]};
const timers=new Map();
const link=(bytes)=>150+Math.ceil(bytes*8/6000);
const loss=300; // deterministic stall for a retransmission, same absolute offset for both clients
const time=(ms)=>ms+loss;
window.trace={};
window.Phone={systemDark:()=>false,tint(){},viewerClosed(){},reduceMotion:()=>false,
 cancel(id){(timers.get(id)||[]).forEach(clearTimeout)},
 send(id,path){
  const later=(fn,ms)=>{const a=timers.get(id)||[];a.push(setTimeout(fn,ms));timers.set(id,a)};
  const done=(value,ms=2)=>later(()=>reply(id,"",value),ms);
  if(path==="/device")return done({paired:true,batch:true,canSave:true});
  if(["/feed","/list","/recent"].includes(path))return done(rows);
  if(path.startsWith("/tiles/"))return done({},10000);
  if(path.startsWith("/part/")){
   trace.originalStart=Math.round(performance.now()-start);
   for(let n=1;n<=8;n++)later(()=>progress(id,Math.floor(n*12.5)),time(link(n*262144)));
   return done({},time(link(item.bytes))+4);
  }
  if(path.startsWith("/j/")){
   trace.metaStart=Math.round(performance.now()-start);
   return done({prompt:"synthetic prompt",seed:0},time(link(2048))+6);
  }
  if(path.startsWith("/preview/"))return done({src:mid},time(link(98304)));
  done({});
 }};
window.measure=()=>new Promise(resolve=>{
  window.start=performance.now();
  document.querySelector(".lg-cell").click();
  setTimeout(()=>{trace.expand=Math.round(performance.now()-start);document.querySelector(".lg-tools .accent").click()},200);
  function sample(){
    const t=Math.round(performance.now()-start);
    const img=document.querySelector(".lg-stage img");
    if(img && img.complete && img.naturalWidth){
      if(trace.first==null)trace.first=t;
      if(img.naturalWidth>=1200 && trace.clear==null)trace.clear=t;
      if(img.naturalWidth===2048)trace.full=t;
    }
    if(trace.meta==null && document.querySelector(".lg-info")?.textContent.includes("synthetic prompt"))trace.meta=t;
    if((trace.full && trace.meta)||t>9000)return resolve(trace);
    requestAnimationFrame(sample);
  } requestAnimationFrame(sample);
});
"""
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
    results={}
    for hot in (True,False):
        for repeat in range(3):
            for label,filename in zip(("R2","R3"),sys.argv[1:]):
                with ZipFile(filename) as archive:
                    p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
                    errors=[]
                    p.on("pageerror",lambda e:errors.append(str(e)))
                    def serve(route):
                        u=urlparse(route.request.url)
                        assert u.netloc=="gallery.invalid"
                        if u.path.startswith("/api/"):
                            kind=u.path.split("/")[3]
                            if kind=="v": p.wait_for_timeout(582)
                            return route.fulfill(content_type="image/jpeg",body={"t":thumb,"v":medium,"i":original}[kind])
                        mime={"html":"text/html","css":"text/css","js":"application/javascript"}[u.path.split('.')[-1]]
                        route.fulfill(body=archive.read("assets"+u.path),content_type=mime+"; charset=utf-8",
                          headers={"X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'"})
                    p.route("**/*",serve)
                    p.add_init_script("const hot="+json.dumps(hot)+", mid='data:image/jpeg;base64,"+base64.b64encode(medium).decode()+"';"+mock)
                    p.goto("https://gallery.invalid/index.html")
                    expect(p.locator(".lg-cell")).to_have_count(1)
                    if hot:p.wait_for_function("document.querySelector('.lg-cell img')?.naturalWidth===256")
                    p.wait_for_timeout(100)
                    row=p.evaluate("measure()")
                    assert not errors and all(k in row for k in ['first','meta','clear','full']), (row,errors)
                    row["wait"]=row["meta"]-row["expand"]
                    key=label+("-grid" if hot else "-missing")
                    results.setdefault(key,[]).append(row)
                    print(key,row,flush=True)
                    p.close()
    b.close()
    for key,rows in results.items():
        print(key,"median ms",{k:median([r[k] for r in rows]) for k in rows[0]})

"""Render an original four-colour gallery aperture as Android vectors and mask samples."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
res=root/"res"
(res/"mipmap-anydpi-v26").mkdir(exist_ok=True)
(res/"mipmap-anydpi-v33").mkdir(exist_ok=True)
(res/"mipmap-anydpi").mkdir(exist_ok=True)
base=[]
lens=[]
def layer(group,path,colors,angle=0,coords=(24,20,75,78),alpha=1,stroke=0):
    group.append((path,colors.split(),angle,coords,alpha,stroke))
# Opposing curved edges share the same control points at each 90-degree seam.
blade="M54,54 C34,45 37,15 60,-6 L-6,-6 L-6,48 C15,71 45,74 54,54 Z"
for i,colors in enumerate(["1750CD 2E7CF5 94D6FF","B51A45 F53C46 FF916D","EA7800 FFBB14 FFF39C","00775D 14BA75 99E47B"]):
    layer(base,blade,colors,90*i,(45,54,23,12))
    layer(base,"M54,54 C34,45 37,15 60,-6 L38,-6 Q13,35 54,54 Z","092152 FFFFFF",90*i,(52,54,34,12),.18)
    layer(base,"M54,54 C34,45 37,15 60,-6 Q30,22 54,54 Z","102259 232951",90*i,(54,54,50,2),.14)
frame="M49,35 Q54,30 59,35 L73,49 Q78,54 73,59 L59,73 Q54,78 49,73 L35,59 Q30,54 35,49 Z"
for w,a in [(13,.06),(11,.12),(9,.26)]:
    layer(lens,"M49,37 Q54,32 59,37 L73,51 Q78,56 73,61 L59,75 Q54,80 49,75 L35,61 Q30,56 35,51 Z","0A1648",0,(0,0,0,0),a,w)
layer(lens,frame,"EBFDFF",alpha=.19)
layer(lens,frame,"FFFFFF",alpha=.77,stroke=8.8)
layer(lens,frame,"58B8FF 3F8AF4 FF6473 FFC733 FFF38E",0,(36,50,72,58),1,8)
layer(lens,"M34,56 L50,72 Q54,76 58,72 L72,58","39A5FA 42D9A2 A2F077 FFE66D",0,(34,53,68,68),1,7.8)
layer(lens,frame,"FFFFFF",alpha=.23,stroke=5)
layer(lens,"M33,49 L49,33 Q54,28 59,33 L74,48","FFFFFF",alpha=.77,stroke=.9)
layer(lens,"M36,58 L50,72 Q54,76 58,72 L72,58","FFFFFF",alpha=.65,stroke=.85)
mono=[(frame,["FFFFFF"],0,(0,0,0,0),1,8)]
def vector(layers,legacy=False):
    svg=[];xml=[]
    for i,(path,colors,angle,(x,y,u,v),alpha,w) in enumerate(layers):
        role="stroke" if w else "fill"
        other="fill" if w else "stroke"
        attr=f'android:{role}Alpha="{alpha}"'
        if w:attr+=f' android:strokeWidth="{w}" android:strokeLineJoin="round" android:strokeLineCap="round"'
        paint=""
        if len(colors)==1:
            fill="#"+colors[0]
            attr+=f' android:{role}Color="{fill}"'
        else:
            stops="".join(f'<item android:color="#{c}" android:offset="{j/(len(colors)-1):.3f}"/>' for j,c in enumerate(colors))
            paint=f'<aapt:attr name="android:{role}Color"><gradient android:type="linear" android:startX="{x}" android:startY="{y}" android:endX="{u}" android:endY="{v}">{stops}</gradient></aapt:attr>'
            stops="".join(f'<stop stop-color="#{c}" offset="{j/(len(colors)-1):.3f}"/>' for j,c in enumerate(colors))
            svg.append(f'<linearGradient id="g{i}" gradientUnits="userSpaceOnUse" x1="{x}" y1="{y}" x2="{u}" y2="{v}">{stops}</linearGradient>')
            fill=f"url(#g{i})"
        xml.append(f'<group android:pivotX="54" android:pivotY="54" android:rotation="{angle}"><path android:pathData="{path}" {attr}>{paint}</path></group>')
        svg.append(f'<path d="{path}" transform="rotate({angle} 54 54)" {role}="{fill}" {other}="none" stroke-width="{w}" opacity="{alpha}" stroke-linecap="round" stroke-linejoin="round"/>')
    body="\n".join(xml)
    if legacy:
        body=f'<clip-path android:pathData="M26,3H82Q105,3 105,26V82Q105,105 82,105H26Q3,105 3,82V26Q3,3 26,3Z"/><group android:pivotX="54" android:pivotY="54" android:scaleX="1.42" android:scaleY="1.42">{body}</group>'
    return '<vector xmlns:android="http://schemas.android.com/apk/res/android" xmlns:aapt="http://schemas.android.com/aapt" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">\n'+body+'\n</vector>\n',"".join(svg)
for name,data in [("glass",lens),("petals",base),("mono",mono)]:
    (res/"drawable"/(name+".xml")).write_text(vector(data)[0])
(res/"mipmap-anydpi/gallery.xml").write_text(vector(base+lens,True)[0])
for api in [26,33]:
    extra='<monochrome android:drawable="@drawable/mono"/>' if api>=33 else ""
    (res/f"mipmap-anydpi-v{api}/gallery.xml").write_text('<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@drawable/petals"/><foreground android:drawable="@drawable/glass"/>'+extra+'</adaptive-icon>\n')
if __name__=="__main__":
    (root/"build").mkdir(exist_ok=True)
    preview=vector(base+lens)[1]
    def icon(size,radius,view="18 18 72 72"):
        return f'<svg style="border-radius:{radius}%" width="{size}" height="{size}" viewBox="{view}">{preview}</svg>'
    with sync_playwright() as api:
        browser=api.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        page=browser.new_page(viewport={"width":1080,"height":578})
        page.set_content("""<style>body{margin:0;padding:54px;background:#f6f4fc;font:22px sans-serif;color:#282335}header,section,footer{display:flex;align-items:center;justify-content:space-between}header{margin-bottom:48px}b{font-size:33px}footer{margin-top:46px;background:#201e2a;color:white;border-radius:24px;padding:16px 32px}</style><header><b>Dshgallery</b>v0.5.2　 /　启动图标裁切预览</header><section>"""+icon(258,24)+icon(258,50)+icon(258,16,"16 16 76 76")+"</section><footer>48 · 64 · 80 px"+icon(48,25)+icon(64,50)+icon(80,25)+"</footer>")
        page.screenshot(path=str(root/"build/icon.png"))
        browser.close()

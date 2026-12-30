"""Render an original folded landscape as Android vectors and mask samples."""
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
# B · Folded landscape. The visible 72-unit square has 18 units of bleed.
layer(base,"M0 0H108V108H0Z","FFFCF5 FFF2DF FFF5E7",0,(30,8,91,74))
sun="M52,39.5 A10,10 0 1,1 32,39.5 A10,10 0 1,1 52,39.5 Z"
layer(lens,sun,"FF7336 FF5728",0,(37,30,49,49))
ridge="M0,108 L0,86 L44,64 L69.2,38.8 Q70.6,37.3 72,38.9 L108,78 L108,108Z"
layer(lens,ridge,"0054B6 00C2DB 00D9B4",0,(44,73,86,61))
layer(lens,"M22,91 L44,64 L69.2,38.8 Q70,38 70.8,38.2 L88,57 L82,95 L22,105Z",
      "FF003974 00008391",0,(60,65,75,71),.46)
fold="M43.5,64.8 L69.2,38.8 Q70,38 70.8,38.2 L62.2,67.8 Q61.6,69.9 60.3,70.6Z"
layer(lens,fold,"00DCBE 0BE5D2 85F2FF",0,(56,41,64,70))
wave="M0,87 L21,68 Q31,58 42,62 L60.6,70.35 Q60.2,71.1 58,72.3 L0,102Z"
layer(lens,wave,"02AEFF 008BFC 0646A9",0,(20,81,59,65))
mono=[]
layer(mono,sun,"FFFFFF")
layer(mono,"M30,71 Q36,62 43,65 L56,70 L38,79 Q32,76 30,71 Z","FFFFFF")
layer(mono,"M45,62 L69,39 Q70,38 71,40 L61,68Z","FFFFFF")
layer(mono,"M74,44 L81,55 Q79,78 56,82 Q49,82 43,80 L64,71Z","FFFFFF")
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
            stops="".join(f'<stop stop-color="#{c[-6:]}" stop-opacity="{int(c[:2],16)/255 if len(c)==8 else 1}" offset="{j/(len(colors)-1):.3f}"/>' for j,c in enumerate(colors))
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
    images=root.parent/"docs"/"images"
    images.mkdir(parents=True,exist_ok=True)
    (images/"mark.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72" width="512" height="512"><title>Dshgallery · 折纸山景</title><clipPath id="mask"><rect x="18" y="18" width="72" height="72" rx="18"/></clipPath><g clip-path="url(#mask)">'+preview+'</g></svg>\n')
    def icon(size,radius,view="18 18 72 72"):
        return f'<svg style="border-radius:{radius}%" width="{size}" height="{size}" viewBox="{view}">{preview}</svg>'
    with sync_playwright() as api:
        browser=api.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        page=browser.new_page(viewport={"width":1080,"height":578})
        page.set_content("""<style>body{margin:0;padding:54px;background:#f6f4fc;font:22px sans-serif;color:#282335}header,section,footer{display:flex;align-items:center;justify-content:space-between}header{margin-bottom:48px}b{font-size:33px}footer{margin-top:46px;background:#201e2a;color:white;border-radius:24px;padding:16px 32px}</style><header><b>Dshgallery</b>v0.5.3　 /　启动图标裁切预览</header><section>"""+icon(258,24)+icon(258,50)+icon(258,16,"16 16 76 76")+"</section><footer>48 · 64 · 80 px"+icon(48,25)+icon(64,50)+icon(80,25)+'<svg width="80" height="80" viewBox="18 18 72 72">'+vector(mono)[1]+"</svg></footer>")
        page.screenshot(path=str(root/"build/icon.png"))
        browser.close()

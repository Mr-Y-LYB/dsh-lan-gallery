"""Install the genuine prior Release and new owner-signed APK on a disposable AVD.

No instrumentation/private app data, signing key, personal pairing or network
credentials are required. The stronger seeded migration test uses a separate
disposable shared signer and is an independent mandatory gate.
"""
import hashlib
import io
import os
from pathlib import Path
import re
import subprocess as sp
import time
import xml.etree.ElementTree as ET
from PIL import Image

serial=os.environ["ANDROID_SERIAL"]
assert os.environ.get("DSH_DISPOSABLE_AVD")=="yes" and re.fullmatch(r"emulator-[0-9]+",serial)
pkg="cn.dsh.gallery.mobile"
old=Path(os.environ["BASELINE_SIGNED_APK"])
new=Path(os.environ["CANDIDATE_SIGNED_APK"])
candidate=int(os.environ["CODE"])
assert candidate>70100
prior_sha="aa5d40b9a7fb885910017d33f6d4e604260c73c496c98af5b01d6b511a6819bf"
cert_sha="648bb80e18d3a07da6873abe88086b79202ffa8669cc06931bc000a4970f510d"
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
assert sha(old)==prior_sha
assert re.fullmatch("[0-9a-f]{64}",os.environ["CANDIDATE_DIGEST"])
assert sha(new)==os.environ["CANDIDATE_DIGEST"]
bt=Path(os.environ["ANDROID_HOME"])/"build-tools/35.0.0"
for path,code in [(old,70100),(new,candidate)]:
    result=sp.check_output([str(bt/"apksigner"),"verify","--print-certs",str(path)],text=True)
    assert re.findall(r"^Signer #[0-9]+ certificate SHA-256 digest: ([0-9a-f]{64})$",result,re.M)==[cert_sha]
    badging=sp.check_output([str(bt/"aapt"),"dump","badging",str(path)],text=True)
    assert re.search(r"package: name='cn\.dsh\.gallery\.mobile' versionCode='"+str(code)+r"'",badging)
print("PASS public baseline and candidate byte hashes, identical production original signer, package and versions",flush=True)

def adb(*args,timeout=45):
    return sp.check_output(["adb","-s",serial,*map(str,args)],timeout=timeout).decode(errors="replace")
assert adb("shell","getprop","ro.kernel.qemu").strip()=="1"
assert pkg not in adb("shell","pm","list","packages",pkg)
adb("shell","cmd","connectivity","airplane-mode","enable")
adb("shell","svc","wifi","disable")
adb("shell","svc","data","disable")
assert adb("shell","settings","get","global","airplane_mode_on").strip()=="1"
# Disposable AVD only: start from visible system light so dark is a genuine
# application preference, not inferred from the OS default.
adb("shell","cmd","uimode","night","no")
def version(code):
    d=adb("shell","dumpsys","package",pkg)
    assert re.search(r"\bversionCode="+str(code)+r"\b",d)
    assert (m:=re.search(r"firstInstallTime=([^\r\n]+)",d))
    return m.group(1)
def launch():
    result=adb("shell","am","start","-W","-n",pkg+"/cn.dsh.gallery.MainActivity")
    assert "Status: ok" in result
def xml():
    # File exists solely on an isolated AVD. Never touch any user device.
    file="/sdcard/dsh-production-smoke.xml"
    try:
        adb("shell","uiautomator","dump","--compressed",file,timeout=20)
        raw=adb("exec-out","cat",file)
        return ET.fromstring(raw)
    except (sp.SubprocessError,ET.ParseError):
        return None
    finally:
        try:adb("shell","rm","-f",file)
        except sp.SubprocessError:pass
def label(node,v):
    values=[node.get("text","").strip(),node.get("content-desc","").strip()]
    return any(x==v or x.splitlines()[0:1]==[v] or
        (x.startswith(v+", ") or x.startswith(v+"，")) for x in values)
def target(v):
    tree=xml()
    if tree is None:return None
    candidates=[n for n in tree.iter("node") if label(n,v)]
    for n in candidates:
        bounds=list(map(int,re.findall(r"\d+",n.get("bounds",""))))
        if len(bounds)==4 and bounds[2]>bounds[0] and bounds[3]>bounds[1]:
            return (bounds[0]+bounds[2])//2,(bounds[1]+bounds[3])//2
    return None
def synthetic_ui_summary():
    tree=xml()
    if tree is None:return "no accessibility tree"
    # A clean emulator has no user content. Log only the synthetic launcher's
    # labels and selection flags to make any native picker failure actionable.
    labels=[]
    for n in tree.iter("node"):
        if n.get("package")!=pkg:continue
        value=n.get("text") or n.get("content-desc") or ""
        if value:labels.append((value[:90],n.get("checked"),n.get("selected")))
    return repr(labels[:35])
def wait_label(text,seconds=60):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        found=target(text)
        if found:return found
        time.sleep(0.5)
    raise AssertionError("Expected app accessibility label not available: "+text+"; "+synthetic_ui_summary())
def click(text):
    x,y=wait_label(text)
    adb("shell","input","tap",x,y)
# Concrete RGB tokens from the shipped default-purple CSS palette in BOTH
# official 70100 and candidate 70200. Evaluate only app content, not OS status
# or navigation bars, labels' antialiasing, dialog scrim, or system dark mode.
PALETTES={
    "light":((251,248,255),(241,237,248),(255,251,255)),
    "dark":((20,19,27),(35,33,44),(43,40,52)),
}
def screenshot():
    raw=sp.check_output(["adb","-s",serial,"exec-out","screencap","-p"],timeout=30)
    return Image.open(io.BytesIO(raw)).convert("RGB")
def color_fraction(image,regions,palette):
    # Downsample by integer steps, without interpolating rendered RGB pixels.
    # 6-channel tolerance accommodates framebuffer color conversion/rounding;
    # the full light/dark palettes are separated by >200 RGB values.
    w,h=image.size
    pixels=image.load()
    matched=total=0
    for l,t,r,b in regions:
        for y in range(int(h*t),int(h*b),max(1,h//180)):
            for x in range(int(w*l),int(w*r),max(1,w//180)):
                sample=pixels[x,y]
                total+=1
                if any(max(abs(v-c) for v,c in zip(sample,ref))<=6 for ref in palette):
                    matched+=1
    return matched/max(1,total)
def theme_colors(mode):
    image=screenshot()
    assert image.width>=320 and image.height>=480,"actual device screenshot expected"
    # Device content gutters are page background, while its central settings
    # area is mostly background and surface cards. Exclude system bars and
    # bottom navigation. The old APK's actual CSS colors must match on both
    # independent regions, not an arbitrary global brightness threshold.
    gutters=((.025,.17,.05,.78),(.95,.17,.975,.78))
    body=((.12,.18,.88,.78),)
    palette=PALETTES[mode]
    opposite=PALETTES["dark" if mode=="light" else "light"]
    values=(color_fraction(image,gutters,palette[:1]),color_fraction(image,body,palette),
            color_fraction(image,gutters,opposite),color_fraction(image,body,opposite))
    # Majority of blank page gutters must have the precise bg token and
    # majority of the settings region must have its expected bg/surface tokens.
    return values,values[0]>=.70 and values[1]>=.50 and values[2]<=.05 and values[3]<=.05
def visible_theme(mode,stage,seconds=40):
    end=time.monotonic()+seconds
    seen=None
    while time.monotonic()<end:
        # Catch a late native surface frame or modal dismissal, then read real
        # output. UIAutomator radio checked flags are not an assertion here:
        # Android15 reported all three false even for the genuine old APK.
        if target("关闭外观设置") is None and target("外观") is not None:
            try:
                seen,matched=theme_colors(mode)
                if matched:
                    print(f"PASS {stage} visible {mode} on Device screen; CSS background gutter={seen[0]:.3f}, body surfaces={seen[1]:.3f}, opposite={seen[2]:.3f}/{seen[3]:.3f}",flush=True)
                    return True
            except (OSError,sp.SubprocessError):pass
        time.sleep(.5)
    print("Theme visual evidence mismatch",stage,mode,seen,synthetic_ui_summary(),flush=True)
    return False
def running():
    return bool(adb("shell","pidof",pkg).strip())

assert "Success" in adb("install",old,timeout=150)
first_install=version(70100)
launch()
wait_label("配对电脑")
click("设备")
wait_label("外观")
assert visible_theme("light","official 70100 initial system-light")
# Tap real old-version UI; verify its rendered setting in the same page
# outside the sheet. If one tap arrived during animation, the exact old UI
# may be retried once; no JS or app-private storage writes are permitted.
selected=False
for _ in range(2):
    if target("关闭外观设置") is None:click("外观")
    click("深色")
    time.sleep(1.0)
    if visible_theme("dark","official 70100 after explicit dark tap",seconds=20):
        selected=True
        break
assert selected,"real old-version theme preference must visibly change before upgrade"
assert running()
adb("shell","am","force-stop",pkg)
assert "Success" in adb("install","-r",new,timeout=150)
assert version(candidate)==first_install,"not an in-place install"
launch()
wait_label("配对电脑")
click("设备")
wait_label("外观")
# No write to appearance preferences on the new installed APK. Verifying the
# same visible dark palette on Device proves the old user setting survived.
assert visible_theme("dark","owner-signed candidate retained dark theme")
assert running()
print("PASS actual original-certificate in-place APK upgrade, unchanged first-install timestamp, retained offline public theme preference and launch on both versions",flush=True)

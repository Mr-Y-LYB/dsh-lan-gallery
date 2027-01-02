"""Install the genuine prior Release and new owner-signed APK on a disposable AVD.

No instrumentation/private app data, signing key, personal pairing or network
credentials are required. The stronger seeded migration test uses a separate
disposable shared signer and is an independent mandatory gate.
"""
import hashlib
import os
from pathlib import Path
import re
import subprocess as sp
import time
import xml.etree.ElementTree as ET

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
assert adb("shell","settings","get","global","airplane_mode_on").strip()=="1"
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
def dark_selected():
    click("外观")
    end=time.monotonic()+40
    while time.monotonic()<end:
        tree=xml()
        if tree is not None and any(label(n,"深色") and
              (n.get("checked")=="true" or n.get("selected")=="true")
              for n in tree.iter("node")):
            click("关闭外观设置")
            return
        time.sleep(.5)
    raise AssertionError("Stored dark theme radio is not selected; "+synthetic_ui_summary())
def running():
    return bool(adb("shell","pidof",pkg).strip())

assert "Success" in adb("install",old,timeout=150)
first_install=version(70100)
launch()
wait_label("配对电脑")
click("设备")
click("外观")
click("深色")
# The M3 mode selection auto-closes. Reopen and verify its selected state.
time.sleep(1.2)
dark_selected()
assert running()
adb("shell","am","force-stop",pkg)
assert "Success" in adb("install","-r",new,timeout=150)
assert version(candidate)==first_install,"not an in-place install"
launch()
wait_label("配对电脑")
click("设备")
dark_selected()
assert running()
print("PASS actual original-certificate in-place APK upgrade, unchanged first-install timestamp, retained offline public theme preference and launch on both versions",flush=True)

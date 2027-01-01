"""On a disposable emulator, exercise two copies of the preview through PackageInstaller.
Only temporary test builds trust this ephemeral localhost certificate and endpoint.
No production signing keys, network overrides on the real device, or GitHub writes.
"""
from pathlib import Path
import ssl,tempfile,shutil,hashlib,json,threading,http.server,os
import subprocess as sp,re,time,xml.etree.ElementTree as ET
pkg="cn.dsh.gallery.preview"
root=Path(__file__).resolve().parents[2]
manifest=ET.parse(root/"AndroidManifest.xml").getroot()
ns="{http://schemas.android.com/apk/res/android}"
BASE_CODE=int(manifest.attrib[ns+"versionCode"])
BASE_VERSION=manifest.attrib[ns+"versionName"]
NEXT_CODE=BASE_CODE+1
NEXT_VERSION=BASE_VERSION+".1" if BASE_VERSION.count(".")==2 else BASE_VERSION.rsplit(".",1)[0]+"."+str(int(BASE_VERSION.rsplit(".",1)[1])+1)
def adb(*args):
 return sp.check_output(["adb",*map(str,args)],timeout=35).decode(errors="replace").strip()
def sh(*args):return adb('shell',*args)
assert sh("getprop","ro.kernel.qemu")=="1"
def launch():
 print(sh('am','start','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-n',pkg+'/cn.dsh.gallery.MainActivity')[:300])
def dump():
 try:
  if "dumped" not in sh("uiautomator","dump","/sdcard/page.xml"):return []
  root=ET.fromstring(adb("exec-out","cat","/sdcard/page.xml"))
  return [(n.get('text') or n.get('content-desc') or n.get("resource-id") or '',n.get("bounds"),n.get("package"),n.get("clickable"),n.get("checked")) for n in root.iter('node')]
 except Exception:return []
def diag(nodes):
 print([(x[:42],b,p.split('.')[-1],c,k) for x,b,p,c,k in nodes if x and 'systemui' not in p][:32])
def swipe():sh('input','swipe',530,1500,530,690,400)
def visible_bounds(bounds):
 # Android 15 WebView reports some offscreen nodes with inverted coordinates.
 coords=list(map(int,re.findall(r"-?\d+",bounds or "")))
 return len(coords)==4 and 0<=coords[0]<coords[2] and 0<=coords[1]<coords[3]
def find(q,who=pkg,timeout=18,scroll=False):
 end=time.time()+timeout;nodes=[]
 while time.time()<end:
  nodes=dump()
  for x,b,p,c,k in nodes:
   if (not who or who in p) and re.search(q,x,re.I) and visible_bounds(b):print("FOUND",x[:55],b,p,k);return b
  if scroll and nodes:swipe()
  time.sleep(.35)
 diag(nodes)
 raise AssertionError(q)
def tap(q,who=pkg,timeout=18,scroll=False):
 b=find(q,who,timeout,scroll);x,y,u,v=map(int,re.findall(r'\d+',b));sh("input","tap",(x+u)//2,(y+v)//2)
def back():sh("input","keyevent",4)
def error():
 diag(dump())
 print([l[:180] for l in sh("dumpsys","jobscheduler").splitlines() if pkg in l][-15:])
 print([l[:240] for l in sh("logcat","-d","-t","2500").splitlines() if re.search("PackageInstaller|PackageManager.*gallery|FATAL EXCEPTION|UpdateJob|INSTALL_FAILED|SSLHandshake",l)][-25:])

def run(*args,cwd=None):
 sp.run(args,cwd=cwd,check=True,stdout=sp.DEVNULL)
class HTTPS(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  global attempts, mirror_hits, raw_hits
  raw=self.path.endswith("/android-mirror/releases.json")
  if raw or self.path.startswith("/repos/Mr-Y-LYB/dsh-lan-gallery/releases?") or self.path.endswith("@android-mirror/releases.json"):
   if self.path.startswith("/repos/") and api_blocked:
    self.send_error(503);return
   if raw:raw_hits+=1
   current=feed=="aligned" or (feed=="lag" and not raw)
   code,version,apk=(BASE_CODE,BASE_VERSION,previous) if current else (NEXT_CODE,NEXT_VERSION,blob)
   data=json.dumps([dict(name=f"Dshgallery v{version}",tag_name=f"android-{code}",draft=False,
    prerelease=False,body="• 新版提醒测试\n• 更新确认测试",assets=[dict(name=f"DSH-Gallery-{code}.apk",
    state="uploaded",size=len(apk),digest="sha256:"+hashlib.sha256(apk).hexdigest())])]).encode()
  elif "@android-mirror/" in self.path:
   mirror_hits+=1
   if attempts<2:
    self.send_error(404);return
   data=blob
  elif self.path.endswith(f"/DSH-Gallery-{NEXT_CODE}.apk"):
   attempts+=1
   self.send_response(302)
   self.send_header("Location","https://release-assets.githubusercontent.com/update.apk")
   self.end_headers();return
  elif self.path=="/update.apk":
   data=(b"X"+blob[1:]) if attempts==1 else blob
  else:self.send_error(404);return
  self.send_response(200);self.send_header("Content-Length",str(len(data)));self.end_headers()
  self.wfile.write(data)
assert os.getenv('ANDROID_SERIAL','').startswith("emulator-")
assert not sh("pm","list","packages",pkg)
assert sh("settings","get","global","airplane_mode_on")=="1"
root=Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory() as td:
 d=Path(td)
 a=d/'android'
 shutil.copytree(root,a,ignore=shutil.ignore_patterns("build",".git"))
 shutil.copyfile(root.parent/'LICENSE',d/'LICENSE')
 (a/'res/raw').mkdir(exist_ok=True);(a/'res/xml').mkdir(exist_ok=True)
 cert=a/'res/raw/localhost.pem'
 run("openssl","req","-x509","-newkey","ec","-pkeyopt","ec_paramgen_curve:prime256v1","-noenc","-days","1",
  "-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost","-keyout",d/"loop.key","-out",cert)
 (a/'res/xml/testnet.xml').write_text('<network-security-config><domain-config cleartextTrafficPermitted="false"><domain>localhost</domain><trust-anchors><certificates src="@raw/localhost"/></trust-anchors></domain-config></network-security-config>')
 def change(name,x,y):
  f=a/name;s=f.read_text();assert x in s;f.write_text(s.replace(x,y))
 change("AndroidManifest.xml","<application ",'<application android:networkSecurityConfig="@xml/testnet" ')
 change("src/UpdateJob.java","new URL(url).openConnection()", 'new URL("https://localhost:18443"+new URL(url).getFile()).openConnection()')
 run("bash","build.sh","preview",cwd=a)
 old=a/f"build/DSH-Gallery-{BASE_CODE}-preview.apk"
 change("AndroidManifest.xml",f'versionCode="{BASE_CODE}"',f'versionCode="{NEXT_CODE}"')
 change("AndroidManifest.xml",f'versionName="{BASE_VERSION}"',f'versionName="{NEXT_VERSION}"')
 change("assets/app.js",f'["v{BASE_VERSION}"',f'["v{NEXT_VERSION}"')
 (a/f"releases/{NEXT_CODE}.md").write_text(f"v{NEXT_VERSION}\n")
 run("bash","build.sh","preview",cwd=a)
 blob=(a/f"build/DSH-Gallery-{NEXT_CODE}-preview.apk").read_bytes()
 previous=old.read_bytes()
 attempts=0;mirror_hits=0;raw_hits=0;api_blocked=True;feed="new"
 server=http.server.ThreadingHTTPServer(("127.0.0.1",18443),HTTPS)
 ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.load_cert_chain(cert,d/"loop.key")
 server.socket=ctx.wrap_socket(server.socket,server_side=True)
 threading.Thread(target=server.serve_forever,daemon=True).start()
 assert "Success" in adb("install",old)
 reversed_port=False
 try:
  launch()
  find("配对电脑")
  tap("^设备$");tap("版本与更新",scroll=True);tap("检查更新");find("无法读取")
  print("PASS no network, manual retry")
  adb("reverse","tcp:18443","tcp:18443");reversed_port=True
  tap("检查更新");find("发现新版本")
  print("PASS unavailable GitHub metadata, discovery using CDN feed")
  assert raw_hits==0,"new release should keep the fast path"
  api_blocked=False;feed="aligned"
  tap("^检查更新$");find("暂未发现新版本")
  assert raw_hits==1
  # The next explicit tap must bypass the passive freshness window.
  feed="lag"
  tap("^检查更新$");find("发现新版本")
  assert raw_hits==2
  print("PASS manual check bypasses passive cache with HTTP 200 from both stale feeds and a newer raw manifest")
  feed="new"
  tap("关闭版本与更新")
  sh("am","force-stop",pkg)
  launch();find("发现新版本");find("v"+re.escape(NEXT_VERSION))
  tap("立即更新")
  find("Allow from this source|switch_widget","settings")
  back();find("尚未允许")
  assert attempts==0
  print("PASS permission refused without download")
  tap("重试更新");pid=sh("pidof",pkg)
  tap("Allow from this source|switch_widget","settings");time.sleep(.8);back()
  time.sleep(2)
  print("Grant return, process changed:",pid!=sh("pidof",pkg),"downloads",attempts)
  find("校验或安装授权失败",timeout=25)
  assert attempts==1
  print("PASS corrupt bytes refused")
  tap("重试更新")
  tap("^Cancel$|^取消$","packageinstaller",25)
  find("已取消安装|系统未完成安装")
  assert f"versionCode={BASE_CODE} " in sh("dumpsys","package",pkg)
  print(f"PASS system cancellation retains {BASE_CODE}")
  # A resumed WebView may expose the original accessible action name until
  # it gets focus again. Both labels are the same primary install action.
  tap("^(重试更新|立即更新)$")
  tap("^Update$|^Install$|^安装$|^更新$","packageinstaller",25)
  for i in range(35):
   if f"versionCode={NEXT_CODE} " in sh("dumpsys","package",pkg):break
   time.sleep(1)
  assert f"versionCode={NEXT_CODE} " in sh("dumpsys","package",pkg)
  assert mirror_hits>=3 and attempts==2
  print("PASS upgraded package visible via package manager; final APK served by CDN fixture")
  # Package metadata changes before the replacing transaction and the
  # installer transition finish. Synchronize on the launcher, not am -W.
  for turn in range(8):
   if any("launcher" in package for _,_,package,_,_ in dump()):break
   time.sleep(.6)
  for turn in range(2):
   launch()
   try:find("配对电脑",timeout=15);break
   except AssertionError:
    if turn:raise
  tap("^设备$");tap("版本与更新",scroll=True)
  find("v"+re.escape(NEXT_VERSION))
  find("自动安装关闭",scroll=True)
  tap("更新设置",scroll=True)
  if int(sh("getprop","ro.build.version.sdk"))>=35:
   # Keep a single accessibility session through expansion, and independently
   # verify the installed preview's native preference and visible WebView control.
   change("test/android/AndroidManifest.xml",'package="cn.dsh.gallery.probe"','package="cn.dsh.gallery.previewprobe"')
   change("test/android/AndroidManifest.xml",'android:name=".Probe"','android:name="cn.dsh.gallery.probe.Probe"')
   run("bash","test/android/build-probe.sh",cwd=a)
   assert "Success" in adb("install",a/"build/probe.apk")
   status=sp.check_output(["adb","shell","am","instrument","-w","-e","stage","preview-settings",
       "cn.dsh.gallery.previewprobe/cn.dsh.gallery.probe.Probe"],timeout=180).decode()
   print(status)
   assert "PASS accessible automatic install switch is off" in status and "FAIL" not in status
  else:
   find("自动安装更新",scroll=True)
   assert any(x=="自动安装更新" and k=="false" for _ in range(3) for x,b,p,c,k in dump())
  print("PASS foreground install, real PackageInstaller, matching signer, entry point and no auto opt-in")
 except:
  print("attempts",attempts);error();raise
 finally:
  if reversed_port:adb("reverse","--remove","tcp:18443")
  server.shutdown()

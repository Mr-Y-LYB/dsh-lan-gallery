import subprocess as sp, re, time, xml.etree.ElementTree as ET,sys
pkg="cn.dsh.gallery.mobile"
def adb(*args):
 return sp.check_output(["adb",*map(str,args)],timeout=35).decode(errors="replace").strip()
def sh(*args):return adb('shell',*args)
assert sh("getprop","ro.kernel.qemu")=="1"
def launch():
 print(sh('am','start','-W','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-n',pkg+'/cn.dsh.gallery.MainActivity')[:300])
def dump():
 try:
  if "dumped" not in sh("uiautomator","dump","/sdcard/page.xml"):return []
  root=ET.fromstring(adb("exec-out","cat","/sdcard/page.xml"))
  return [(n.get('text') or n.get('content-desc') or n.get("resource-id") or '',n.get("bounds"),n.get("package"),n.get("clickable"),n.get("checked")) for n in root.iter('node')]
 except Exception:return []
def diag(nodes):
 print([(x[:42],b,p.split('.')[-1],c,k) for x,b,p,c,k in nodes if x and ('systemui' not in p or '更新' in x or 'DSH' in x)][:32])
def swipe():sh('input','swipe',530,1500,530,690,400)
def find(q,who=pkg,timeout=18,scroll=False):
 end=time.time()+timeout;nodes=[]
 while time.time()<end:
  nodes=dump()
  for x,b,p,c,k in nodes:
   if (not who or who in p) and re.search(q,x,re.I) and b!='[0,0][0,0]':print("FOUND",x[:55],b,p,k);return b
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
 print([l[:240] for l in sh("logcat","-d","-t","2500").splitlines() if re.search("PackageInstaller|PackageManager.*gallery|FATAL EXCEPTION|UpdateJob|INSTALL_FAILED",l)][-25:])
try:
 launch()
 find('发现新版本',timeout=36);diag(dump())
 tap("关闭版本与更新");tap("^设备$");tap("版本与更新",scroll=True);tap("检查更新")
 find("发现新版本")
 print("PASS startup and manual check. Now using real automatic installation control")
 tap("管理更新通知",scroll=True)
 tap("switch_widget|Show notifications|All Dshgallery notifications","settings")
 time.sleep(.7);back()
 find("允许更新通知",scroll=True)
 tap("自动安装更新",scroll=True)
 find("Allow from this source|允许来自此来源|switch_widget","settings")
 back()
 find("等待安装授权|允许安装此来源")
 print("PASS refused install source")
 tap("允许安装此来源",scroll=True)
 tap("Allow from this source|允许来自此来源|switch_widget","settings")
 time.sleep(1);back()
 print("Installation source state",sh("cmd","appops","get",pkg,"REQUEST_INSTALL_PACKAGES"))
 assert "allow" in sh("cmd","appops","get",pkg,"REQUEST_INSTALL_PACKAGES")
 time.sleep(9)
 assert "versionCode=50200 " in sh("dumpsys","package",pkg)
 assert "更新已验证" not in sh("dumpsys","notification","--noredact")
 sh("am","force-stop",pkg);launch()
 find("发现新版本")
 find("请允许通知|更新未完成|未能下载或验证更新",scroll=True)
 print("PASS notification off blocks automatic confirmation. Re-enable and retry")
 tap("允许更新通知",scroll=True)
 tap("switch_widget|Show notifications|All Dshgallery notifications","settings")
 time.sleep(.7);back()
 find("管理更新通知",scroll=True)
 for i in range(45):
  if "更新已验证" in sh("dumpsys","notification","--noredact"):break
  if "未能下载" in sh("dumpsys","notification","--noredact"):break
  time.sleep(1)
 print([x[:130] for x in sh("dumpsys","notification","--noredact").splitlines() if "更新" in x][-8:])
 sh("cmd","statusbar","expand-notifications")
 tap("更新已验证","systemui")
 tap("^Update$|^Install$|^安装$|^更新$","packageinstaller",25)
 for i in range(30):
  if "versionCode=50300 " in sh("dumpsys","package",pkg):break
  time.sleep(1)
 assert "versionCode=50300 " in sh("dumpsys","package",pkg)
 launch();find("配对电脑")
 print("PASS public APK self-upgrade 50200 to 50300 via Android notification and installer")
except:
 error();raise

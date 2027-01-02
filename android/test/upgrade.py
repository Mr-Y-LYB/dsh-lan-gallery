"""Test the exact Actions signing commands with disposable identities. No GitHub writes."""
import base64
import hashlib
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess as sp
import tempfile
import yaml

root = Path(__file__).resolve().parents[1]
os.chdir(root)
bt = Path(os.getenv("BUILD_TOOLS") or os.environ["ANDROID_HOME"]+"/build-tools/35.0.0").resolve()
sdk = Path(os.getenv("ANDROID_JAR") or os.environ["ANDROID_HOME"]+"/platforms/android-35/android.jar").resolve()
code = int(sp.check_output(["python3", "ci/version.py"]))
identity = "cn.dsh.gallery.mobile"
flow = yaml.safe_load((root.parent/".github/workflows/android.yml").read_text())
sign = next(s["run"] for s in flow["jobs"]["sign"]["steps"] if s.get("id")=="sign")
assert "secrets." not in sign and "${{" not in sign

def run(*args, env=None, cwd=None, reject=False, input=None):
    p = sp.run(args, input=input, cwd=cwd, env=dict(os.environ, **(env or {})),
               stdout=sp.PIPE, stderr=sp.STDOUT)
    if (p.returncode == 0) == reject:
        if not env or "PIN" not in env:
            print(p.stdout[-1400:].decode(errors="replace"))
        raise RuntimeError("unexpected result: "+str(args[0]))
    return p.stdout

def signer(key):
    pwd = secrets.token_hex(24)
    opts = ["-keystore",key,"-storepass:env","PIN","-alias","dshgallery"]
    run("keytool","-genkeypair","-storetype","PKCS12","-keyalg","RSA","-keysize","2048",
        "-dname","CN=Disposable Fixture","-validity","30",*opts,env={"PIN":pwd})
    der=run("keytool","-exportcert",*opts,env={"PIN":pwd})
    return dict(PIN=pwd, STORE=base64.b64encode(key.read_bytes()).decode(),
                EXPECTED=hashlib.sha256(der).hexdigest())

def verify(path, version, digest):
    meta=run(bt/"aapt","dump","badging",path).decode()
    assert "package: name='%s' versionCode='%s'"%(identity,version) in meta
    assert "application-label:'Dshgallery'" in meta
    cert=run(bt/"apksigner","verify","--print-certs",path).decode()
    assert re.findall(r"certificate SHA-256 digest: ([a-f0-9]+)",cert)==[digest]
    print("Verified",identity,"versionCode",version,"temporary certificate SHA-256",digest,flush=True)

def mock_publish(d,apk):
    # Only a local stand-in may handle the gh calls, including "release create".
    exe=d/"gh"
    exe.write_text("""#!/bin/bash
set -eu
case "$*" in
  *commits/main*) echo "$TIP";;
  api*/tags?*) echo "android-$PREV";;
  api*/releases?*) [[ "$API" == ok ]] || exit 1;;
  "release create "*) echo "$*" > publish-called;;
  "release view "*) exit 0;;
  *) exit 2;;
esac
""")
    exe.chmod(0o700)
    (d/"android").symlink_to(root,target_is_directory=True)
    (d/"signed").mkdir()
    shutil.copyfile(apk,d/"signed"/apk.name)
    env=dict(GITHUB_REPOSITORY="Mr-Y-LYB/dsh-lan-gallery",GITHUB_REF="refs/heads/main",
             GH_TOKEN="",GITHUB_SHA="a"*40,CODE=str(code),TIP="a"*40,API="ok",PREV=str(code-1),
             EXPECTED_DIGEST=hashlib.sha256(apk.read_bytes()).hexdigest(),PATH=str(d)+":"+os.environ["PATH"])
    assert shutil.which("gh",path=env["PATH"]) == str(exe)
    marker=d/"publish-called"
    for change in [dict(PREV=str(code)),dict(PREV=str(code+1)),dict(API="fail"),dict(TIP="b"*40),
                   dict(EXPECTED_DIGEST="0"*64),dict(GITHUB_REF="refs/heads/test"),{}]:
        run("bash",root/"ci/publish.sh",env={**env,**change},cwd=d,reject=bool(change))
        if change:
            assert not marker.exists()
        else:
            assert marker.read_text().startswith("release create android-%s signed/%s "%(code,apk.name))
    print("PASS mock release, duplicate, downgrade, API error, stale head, tamper and branch guard")

def emulator(d,first,second,other,probe):
    serial=os.environ["ANDROID_SERIAL"]
    assert re.fullmatch("emulator-[0-9]+",serial)
    def adb(*args,reject=False):
        return run("adb","-s",serial,*args,reject=reject).decode()
    assert adb("shell","getprop","ro.kernel.qemu").strip()=="1"
    assert identity not in adb("shell","pm","list","packages",identity)
    # A clean disposable AVD can remember Wi-Fi on some Android releases;
    # make the actual system network unavailable, not merely a mocked fetch.
    adb("shell","cmd","connectivity","airplane-mode","enable")
    adb("shell","svc","wifi","disable")
    adb("shell","svc","data","disable")
    assert adb("shell","settings","get","global","airplane_mode_on").strip()=="1"
    previous_code=int(os.environ.get("BASELINE_CODE","0"))
    assert previous_code in (70000,70100,70200), "populated upgrade gate requires the pinned 0.7.0/0.7.1/0.7.2 baselines"
    assert "Success" in adb("install",first)
    assert "versionCode="+str(previous_code)+" " in adb("shell","dumpsys","package",identity)
    assert "Success" in adb("install",probe)
    def exercise(stage):
        result=adb("shell","am","instrument","-w","-e","stage",stage,"cn.dsh.gallery.probe/.Probe")
        print(result,flush=True)
        if "PASS upgrade "+stage not in result:
            log=adb("logcat","-d","-t","2000")
            print("\n".join(line for line in log.splitlines() if "chromium" in line or "AndroidRuntime" in line or "Uncaught" in line)[-12000:],flush=True)
        assert "PASS upgrade "+stage in result
    exercise("before")
    adb("shell","am","force-stop",identity)
    assert "INSTALL_FAILED_UPDATE_INCOMPATIBLE" in adb("install","-r",other,reject=True)
    assert "versionCode="+str(previous_code)+" " in adb("shell","dumpsys","package",identity)
    assert "Success" in adb("install","-r",second)
    assert "versionCode="+str(code)+" " in adb("shell","dumpsys","package",identity)
    adb("shell","am","force-stop",identity)
    assert adb("shell","settings","get","global","airplane_mode_on").strip()=="1"
    exercise("cold")
    adb("shell","am","force-stop",identity)
    exercise("after")
    adb("shell","am","force-stop",identity)
    exercise("chat-cold")
    print("PASS actual pinned "+str(previous_code)+"→"+str(code)+" same-test-signer upgrade, 166/207 sealed originals, all original/cipher/marker digests, SAF byte equality, old native proof, partial/full authenticated reconnect, explicit disconnect and retained independent WebView/API state")

def schedule_regression(first,second):
    """Android 15 specifically enforces ACCESS_NETWORK_STATE on network jobs."""
    import time
    serial=os.environ["ANDROID_SERIAL"]
    assert re.fullmatch("emulator-[0-9]+",serial)
    def adb(*args):return run("adb","-s",serial,*args).decode()
    assert adb("shell","getprop","ro.kernel.qemu").strip()=="1"
    assert int(adb("shell","getprop","ro.build.version.sdk").strip())>=34
    assert identity not in adb("shell","pm","list","packages",identity)
    def launch():
        adb("shell","am","start","-W","-n",identity+"/cn.dsh.gallery.MainActivity")
        time.sleep(2)
    def registered():
        dump=adb("shell","dumpsys","jobscheduler")
        return any(re.search(r"/501:\s+.*"+re.escape(identity)+r"/cn\.dsh\.gallery\.UpdateJob",line)
                   for line in dump.splitlines() if "JOB #" in line)
    assert "Success" in adb("install",first)
    launch()
    assert not registered(),"baseline unexpectedly registered missing-permission job"
    print("PASS old APK on Android 14+ reproduces absent registered job",flush=True)
    assert "Success" in adb("install","-r",second)
    launch()
    for _ in range(15):
        if registered():break
        time.sleep(1)
    assert registered(),"candidate failed to register periodic network job"
    print("PASS new APK on Android 14+ registers periodic job with ACCESS_NETWORK_STATE",flush=True)

with tempfile.TemporaryDirectory() as tmp:
    d=Path(tmp)
    (d/"build-tools").mkdir()
    (d/"build-tools/35.0.0").symlink_to(bt,target_is_directory=True)
    (d/"incoming").mkdir()
    # Use the actual previous stable-channel sources. Only the test signer is shared.
    unsigned = root/"build/unsigned.apk"
    previous = Path(os.environ["BASELINE_APK"])
    baseline = int(os.environ.get("BASELINE_CODE","50400"))
    assert baseline < code and previous.is_file()
    first, second = [d/("DSH-Gallery-%d.apk"%v) for v in [baseline,code]]
    a,b=signer(d/"a.p12"),signer(d/"b.p12")
    def sign_apk(src,version,s,fail=False):
        shutil.copyfile(src,d/"incoming/unsigned.apk")
        run("bash","-e","-o","pipefail","-c",sign,cwd=d,reject=fail,
            env=dict(s,ANDROID_HOME=str(d),CODE=str(version),RUNNER_TEMP=str(d),GITHUB_OUTPUT=str(d/"output")))
        assert not list(d.glob("key.*"))
    sign_apk(previous,baseline,a)
    verify(first,baseline,a["EXPECTED"])
    sign_apk(unsigned,code,{**b,"EXPECTED":a["EXPECTED"]},True)
    sign_apk(unsigned,code,b)
    other=d/"other.apk"
    second.rename(other)
    verify(other,code,b["EXPECTED"])
    sign_apk(unsigned,code,a)
    verify(second,code,a["EXPECTED"])
    print("PASS signed upgrade pair and wrong-key rejection")
    mock_publish(d,second)
    run("bash","test/android/build-probe.sh",env={"TEST_OUTPUT":str(d/"probe-unsigned.apk")})
    probe=d/"probe.apk"
    run(bt/"apksigner","sign","--ks",d/"a.p12","--ks-pass","env:PIN","--out",probe,
        d/"probe-unsigned.apk",env={"PIN":a["PIN"]})
    if os.environ.get("DSH_SCHEDULE_ONLY")=="yes":
        schedule_regression(first,second)
    elif os.environ.get("DSH_DISPOSABLE_AVD")=="yes":
        emulator(d,first,second,other,probe)

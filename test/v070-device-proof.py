"""Actual Android Keystore/bridge check on a disposable, disconnected emulator.

The preview build uses a new disposable debug identity. No user's pairing
material is read, transmitted or logged. No changes to a production APK.
"""
from pathlib import Path
import os, re, shutil, subprocess as sp, tempfile
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
serial = os.environ.get("ANDROID_SERIAL", "")
assert os.environ.get("DSH_DISPOSABLE_AVD") == "yes" and re.fullmatch(r"emulator-\d+", serial)
pkg, probe = "cn.dsh.gallery.preview", "cn.dsh.gallery.deviceproofprobe"
def adb(*args):
    return sp.check_output(["adb","-s",serial,*map(str,args)], timeout=220).decode(errors="replace")
assert adb("shell","getprop","ro.kernel.qemu").strip() == "1"
assert pkg not in adb("shell","pm","list","packages",pkg)
assert probe not in adb("shell","pm","list","packages",probe)
def command(*args, cwd=None):
    sp.run(list(map(str,args)), cwd=cwd, check=True)
bt = Path(os.getenv("BUILD_TOOLS", os.environ["ANDROID_HOME"]+"/build-tools/35.0.0"))
sdk = Path(os.getenv("ANDROID_JAR", os.environ["ANDROID_HOME"]+"/platforms/android-35/android.jar"))
src = """
package cn.dsh.gallery.deviceproofprobe;
import android.app.*;
import android.content.*;
import android.os.*;
import android.webkit.WebView;
import android.view.*;
import java.io.*;
import java.lang.reflect.*;
import java.nio.file.Files;
import java.security.*;
import java.util.Arrays;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import org.json.*;

public final class ProofProbe extends Instrumentation {
  private String stage;
  private Activity activity;
  private static void check(boolean b,String what){if(!b)throw new AssertionError(what);}
  @Override public void onCreate(Bundle b){super.onCreate(b);stage=b.getString("stage");start();}
  static Object field(Object target,String name) throws Exception {
    Field f=target.getClass().getDeclaredField(name);f.setAccessible(true);return f.get(target);
  }
  static Object call(Object target,String name,Object... args) throws Exception {
    for(Method m:target.getClass().getDeclaredMethods())if(m.getName().equals(name)&&m.getParameterTypes().length==args.length){
      m.setAccessible(true);return m.invoke(target,args);
    }
    throw new NoSuchMethodException(name);
  }
  static byte[] sha(String proof)throws Exception{
    check(proof!=null&&proof.matches("[a-f0-9]{64}"),"native proof format");
    return MessageDigest.getInstance("SHA-256").digest(proof.getBytes("UTF-8"));
  }
  static String proof(Object w)throws Exception{return (String)field(w,"chatDeviceProof");}
  static WebView find(View v){if(v instanceof WebView)return (WebView)v;
    if(v instanceof ViewGroup)for(int i=0;i<((ViewGroup)v).getChildCount();i++){WebView child=find(((ViewGroup)v).getChildAt(i));if(child!=null)return child;}
    return null;}
  String eval(WebView w,String js)throws Exception{
    CountDownLatch done=new CountDownLatch(1);AtomicReference<String> value=new AtomicReference<>();
    runOnMainSync(()->w.evaluateJavascript(js,v->{value.set(v);done.countDown();}));
    check(done.await(15,TimeUnit.SECONDS),"WebView callback");return value.get();
  }
  @Override public void onStart(){
    Bundle result=new Bundle();
    try{
      Intent in=getTargetContext().getPackageManager().getLaunchIntentForPackage(getTargetContext().getPackageName());
      check(in!=null,"preview launcher");in.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);activity=startActivitySync(in);
      AtomicReference<WebView> ref=new AtomicReference<>();runOnMainSync(()->ref.set(find(activity.getWindow().getDecorView())));
      WebView w=ref.get();check(w!=null,"WebView");
      long deadline=SystemClock.elapsedRealtime()+45000;
      while(!"true".equals(eval(w,"typeof request==='function'"))&&SystemClock.elapsedRealtime()<deadline)Thread.sleep(300);
      check("true".equals(eval(w,"typeof request==='function'")),"loaded native client");
      File dir=getTargetContext().getNoBackupFilesDir(),expected=new File(dir,"v070-fixture-proof-hash");
      File pair=(File)field(activity,"pairFile");byte[] key=new byte[16];Arrays.fill(key,(byte)0x5a);
      Object wire=call(activity,"wire",key);
      if("seed".equals(stage)){
        check(!pair.exists(),"isolated fresh preview");
        // Migration from a previously paired installation: seed only synthetic legacy encrypted pairing.
        Files.write(pair.toPath(),(byte[])call(activity,"wrap",key,true));
        call(activity,"enableChatIdentity",wire,false);
        byte[] fingerprint=sha(proof(wire));
        Files.write(expected.toPath(),fingerprint);
        Object second=call(activity,"wire",key);
        call(activity,"enableChatIdentity",second,false);
        check(Arrays.equals(fingerprint,sha(proof(second))),"same pairing stable");
        byte[] other=key.clone();other[0]^=1;
        Object otherWire=call(activity,"wire",other);call(activity,"enableChatIdentity",otherWire,false);
        check(!Arrays.equals(fingerprint,sha(proof(otherWire))),"other pairing differs");
        // Native frame ignores sender-supplied identity; never echo it to the WebView.
        JSONObject frame=(JSONObject)call(wire,"chatFrame",new JSONObject().put("op","ping").put("deviceProof","fake"));
        check(proof(wire).equals(frame.getString("deviceProof")),"native identity replaces forged field");
      }else{
        check("cold".equals(stage),"expected stage");
        Object g=field(activity,"gallery");check(g!=null,"paired startup restored");
        Object restored=field(g,"wire");byte[] fingerprint=Files.readAllBytes(expected.toPath());
        check(Arrays.equals(fingerprint,sha(proof(restored))),"native startup uses stable identity");
        check(!eval(w,"JSON.stringify([Object.keys(Phone),Object.keys(localStorage),Object.keys(sessionStorage)])").contains(proof(restored)),"proof not exposed to client metadata");
        eval(w,"request('/disconnect',{data:{}}).then(()=>window.fixtureDisconnect='ok').catch(()=>window.fixtureDisconnect='error')");
        deadline=SystemClock.elapsedRealtime()+20000;
        while(!"\"ok\"".equals(eval(w,"window.fixtureDisconnect"))&&SystemClock.elapsedRealtime()<deadline)Thread.sleep(200);
        check("\"ok\"".equals(eval(w,"window.fixtureDisconnect")),"actual client bridge disconnect succeeds");
        check(field(activity,"gallery")==null&&!pair.exists(),"disconnect clears pairing");
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        check(!ks.containsAlias("gallery.chat.device.v1"),"disconnect removes identity");
        call(activity,"enableChatIdentity",wire,false);
        check(!Arrays.equals(fingerprint,sha(proof(wire))),"re-pair does not reuse identity");
        Files.deleteIfExists(expected.toPath());
      }
      result.putString("stream","\\nPASS v070 device proof "+stage+"\\n");finish(Activity.RESULT_OK,result);
    }catch(Throwable e){
      // Never print data-bearing exception details or secret values.
      result.putString("stream","\\nFAIL v070 device proof "+stage+": "+e.getClass().getSimpleName()+" / "+(e instanceof AssertionError?e.getMessage():"native setup")+"\\n");
      finish(Activity.RESULT_CANCELED,result);
    }
  }
}
"""
# Fix the Java JSON string spelling without relying on the host shell.
src = src.replace('""ok""', '"\\"ok\\""')
with tempfile.TemporaryDirectory() as t:
    d = Path(t)
    a = d/"android"
    shutil.copytree(root/"android",a,ignore=shutil.ignore_patterns("build",".git"))
    command("bash","build.sh","preview",cwd=a)
    code=ET.parse(a/"AndroidManifest.xml").getroot().attrib["{http://schemas.android.com/apk/res/android}versionCode"]
    apk=a/"build"/f"DSH-Gallery-{code}-preview.apk"
    # Sign test instrumentation with only the disposable debug certificate.
    (d/"ProofProbe.java").write_text(src)
    (d/"manifest.xml").write_text(f'<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="{probe}"><uses-sdk android:minSdkVersion="29" android:targetSdkVersion="35"/><instrumentation android:name=".ProofProbe" android:targetPackage="{pkg}"/><application android:allowBackup="false"/></manifest>')
    (d/"classes").mkdir(); (d/"dex").mkdir()
    command(bt/"aapt2","link","-I",sdk,"--manifest",d/"manifest.xml","-o",d/"probe.apk")
    command("java","-m","jdk.compiler/com.sun.tools.javac.Main","-Xlint:-options","-source","8","-target","8","-bootclasspath",str(bt/"core-lambda-stubs.jar")+":"+str(sdk),"-d",d/"classes",d/"ProofProbe.java")
    command(bt/"d8","--min-api","29","--lib",sdk,"--output",d/"dex",*sorted((d/"classes"/"cn/dsh/gallery/deviceproofprobe").glob("*.class")))
    command("zip","-q","-0",d/"probe.apk","classes.dex",cwd=d/"dex")
    command(bt/"zipalign","-f","4",d/"probe.apk",d/"aligned.apk")
    command(bt/"apksigner","sign","--ks",a/"build/debug.jks","--ks-pass","pass:android","--out",d/"signed.apk",d/"aligned.apk")
    installed=[]
    try:
        for name,path in [(pkg,apk),(probe,d/"signed.apk")]:
            assert "Success" in adb("install",path);installed.append(name)
        for stage in ("seed","cold"):
            adb("shell","am","force-stop",pkg)
            report=adb("shell","am","instrument","-w","-e","stage",stage,probe+"/.ProofProbe")
            print(report,flush=True)
            assert "PASS v070 device proof "+stage in report and "FAIL" not in report
    finally:
        for name in reversed(installed): adb("uninstall",name)

package cn.dsh.gallery.probe;

import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.view.*;
import android.webkit.*;
import java.io.*;
import java.lang.reflect.*;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

/** Run only on a clean disposable emulator. No pairing codes or remote workflow access. */
public final class Probe extends Instrumentation {
  private Activity activity;
  private String stage;
  private WebView web;
  private byte[] testKey, wrapped;
  private static final String ROOT = "https://gallery.invalid/";

  @Override
  public void onCreate(Bundle b) {
    super.onCreate(b);
    stage = b == null ? null : b.getString("stage");
    start();
  }

  private void note(String s) {
    Bundle message = new Bundle();
    message.putString("stream", "\n" + s + "\n");
    sendStatus(0, message);
    android.util.Log.i("GalleryProbe", s);
  }

  private static void check(boolean value, String what) {
    if (!value) throw new AssertionError(what);
  }

  private WebView find(View v) {
    if (v instanceof WebView) return (WebView) v;
    if (v instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) v;
      for (int i = 0; i < group.getChildCount(); i++) {
        WebView child = find(group.getChildAt(i));
        if (child != null) return child;
      }
    }
    return null;
  }

  private String eval(String js) throws Exception {
    CountDownLatch done = new CountDownLatch(1);
    AtomicReference<String> value = new AtomicReference<>();
    runOnMainSync(
        () ->
            web.evaluateJavascript(
                js,
                result -> {
                  value.set(result);
                  done.countDown();
                }));
    check(done.await(110, TimeUnit.SECONDS), "JS callback timeout");
    return value.get();
  }

  private void expect(String js, String name) throws Exception {
    long until = SystemClock.elapsedRealtime() + 135000;
    while (SystemClock.elapsedRealtime() < until) {
      if ("true".equals(eval("!!(" + js + ")"))) {
        note("PASS " + name);
        return;
      }
      Thread.sleep(600);
    }
    note(
        "DOM status "
            + eval(
                "[location.pathname,document.readyState,typeof Phone,typeof"
                    + " React,!!document.querySelector('.lg-root'),!!document.querySelector('.welcome')]"));
    throw new AssertionError(name);
  }

  private void open() throws Exception {
    Intent launch =
        getTargetContext().getPackageManager().getLaunchIntentForPackage(getTargetContext().getPackageName());
    check(launch != null, "no launcher");
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    activity = startActivitySync(launch);
    runOnMainSync(() -> web = find(activity.getWindow().getDecorView()));
    check(web != null, "no WebView");
    expect(
        "document.querySelector('.welcome') && typeof Phone.send==='function'",
        "launcher, local scripts, native device reply, unpaired welcome");
  }

  private static Object call(Object target, String name, Object... args) throws Exception {
    for (Method m : target.getClass().getDeclaredMethods())
      if (m.getName().equals(name) && m.getParameterTypes().length == args.length) {
        m.setAccessible(true);
        return m.invoke(target, args);
      }
    throw new NoSuchMethodException(name);
  }

  private void boundaries() throws Exception {
    AtomicReference<WebViewClient> ref = new AtomicReference<>();
    runOnMainSync(() -> ref.set(web.getWebViewClient()));
    for (String url :
        new String[] {
          "https://other.invalid/app.js",
          ROOT + "app.js?x=1",
          ROOT + "index.html",
          "file:///android_asset/index.html",
          ROOT + "%61pp.js",
          ROOT + "api/lan-gallery/device"
        }) {
      WebResourceResponse r =
          ref.get()
              .shouldInterceptRequest(
                  web,
                  new WebResourceRequest() {
                    public Uri getUrl() {
                      return Uri.parse(url);
                    }

                    public boolean isForMainFrame() {
                      return false;
                    }

                    public boolean isRedirect() {
                      return false;
                    }

                    public boolean hasGesture() {
                      return false;
                    }

                    public String getMethod() {
                      return "GET";
                    }

                    public Map<String, String> getRequestHeaders() {
                      return Collections.emptyMap();
                    }
                  });
      check(r != null && r.getStatusCode() == 404, "untrusted asset not blocked");
    }
    note("PASS rejected external, encoded, file, nested and non-image API requests");
    eval(
        "window.invalidRejected=false;request('/pair',{headers:{'x-gallery-code':'bad'}}).catch(()=>window.invalidRejected=true)");
    expect("window.invalidRejected", "invalid pairing rejected locally");
    eval("document.querySelector('.welcome button').click()");
    expect("document.querySelector('input[type=password]')", "pair dialog");
    runOnMainSync(
        () -> check(
            (activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE)
                != 0,
            "pair code window not protected"));
    note("PASS secure pairing window");
    Method repository=Class.forName("cn.dsh.gallery.ExportDocuments").getDeclaredMethod("repository");
    repository.setAccessible(true);
    Intent target=(Intent)repository.invoke(null);
    check(Intent.ACTION_VIEW.equals(target.getAction()) && target.hasCategory(Intent.CATEGORY_BROWSABLE)
        && "https://github.com/Mr-Y-LYB/dsh-lan-gallery".equals(target.getDataString())
        && target.getExtras()==null && target.getClipData()==null, "fixed external intent");
    note("PASS fixed project URL, no intent extras");
    eval("window.goBack()");
    expect("!document.querySelector('[role=dialog]')", "return from dialog");
    eval("document.querySelectorAll('nav button')[1].click()");
    expect("document.querySelector('.studio').offsetHeight>0", "studio tab");
    eval("document.querySelectorAll('nav button')[2].click()");
    expect("document.querySelector('.devices').offsetHeight>0", "device tab");
    expect("document.querySelector('#folderValue').innerText.includes('Download/DSH Gallery')",
        "default folder label");
    expect("!document.querySelector('select') && document.querySelector('.theme-row').offsetHeight>=48",
        "no platform selector, theme target");
    expect("document.documentElement.dataset.motion === (Phone.reduceMotion() ? 'reduce' : 'full')",
        "system animator scale and web preference");
    for (int i : new int[] {2,1,0}) {
      eval("document.querySelector('.theme-row').click()");
      expect("document.querySelectorAll('.appearance [role=radio]').length===3", "custom appearance panel");
      eval("document.querySelectorAll('.appearance [role=radio]')[" + i + "].click()");
      String expected = i == 2 ? "'dark'" : i == 1 ? "'light'" : "(Phone.systemDark() ? 'dark' : 'light')";
      expect("!document.querySelector('.appearance') && document.documentElement.dataset.theme===" + expected,
          i == 2 ? "dark mode" : i == 1 ? "light mode" : "system mode");
      if (i == 2) {
        eval("document.querySelector('.theme-row').click()");
        expect("document.querySelectorAll('.appearance [role=radio]')[2].getAttribute('aria-checked')==='true'",
            "reopen theme, selection retained");
        runOnMainSync(() -> activity.onBackPressed());
        expect("!document.querySelector('.appearance') && !!document.querySelector('.devices')",
            "Android back dismisses panel before device tab");
      }
    }
    eval("window.goBack()");
    expect("document.querySelector('.welcome').offsetWidth>0", "gallery tab");
  }

  private void storage() throws Exception {
    byte[] clear = new byte[16];
    new SecureRandom().nextBytes(clear);
    byte[] packet = (byte[]) call(activity, "wrap", clear, true);
    check(packet.length == 44 && !Arrays.equals(packet, clear), "wrapped key size");
    check(Arrays.equals(clear, (byte[]) call(activity, "wrap", packet, false)), "keystore");
    testKey = clear;
    wrapped = packet.clone();
    packet[15] ^= 1;
    try {
      call(activity, "wrap", packet, false);
      throw new AssertionError("bad tag");
    } catch (InvocationTargetException expected) {
      check(expected.getCause() instanceof java.security.GeneralSecurityException, "tag mismatch");
    }
    note("PASS Android Keystore round-trip and corrupt tag rejection");
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    Bitmap image = Bitmap.createBitmap(6, 5, Bitmap.Config.ARGB_8888);
    image.eraseColor(0xff656590);
    image.compress(Bitmap.CompressFormat.PNG, 100, out);
    byte[] png = out.toByteArray();
    String stem = "Synthetic-" + UUID.randomUUID();
    Constructor<?> ic = Class.forName("cn.dsh.gallery.Gallery$Image").getDeclaredConstructors()[0];
    Constructor<?> cc = Class.forName("cn.dsh.gallery.Wire$Call").getDeclaredConstructor();
    ic.setAccessible(true);
    cc.setAccessible(true);
    Object photo = ic.newInstance("image/png", new ByteArrayInputStream(png));
    call(activity, "save", photo, stem, cc.newInstance());
    ContentResolver cr = getTargetContext().getContentResolver();
    Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
    try (Cursor c =
        cr.query(
            collection,
            new String[] {"_id", "is_pending"},
            "_display_name LIKE ?",
            new String[] {stem + "-%"},
            null)) {
      check(c != null && c.moveToFirst() && c.getInt(1) == 0, "published download missing");
      Uri row = ContentUris.withAppendedId(collection, c.getLong(0));
      try (InputStream in = cr.openInputStream(row)) {
        byte[] actual = new byte[png.length];
        new DataInputStream(in).readFully(actual);
        check(Arrays.equals(actual, png) && in.read() == -1, "export bytes");
      } finally {
        cr.delete(row, null, null);
      }
    }
    note("PASS MediaStore export, original PNG bytes, fixture cleanup");
  }

  @Override
  public void onStart() {
    Bundle result = new Bundle();
    try {
      check(
          Build.FINGERPRINT.contains("generic") || Build.MODEL.contains("sdk"),
          "disposable emulator required");
      check(
          !new File(getTargetContext().getNoBackupFilesDir(), "pair").exists(),
          "must start unpaired");
      note("Opening real launcher");
      open();
      if (stage != null) {
        if (stage.equals("after")) {
          // Exercise the packaged bridge. No paired service exists on the disposable device.
          eval("(()=>{const body={op:'submit',task:'a'.repeat(32),workflow:'turbo',prompt:''};"+
              "body.prompt='a'.repeat(1048576-JSON.stringify(body).length);"+
              "request('/draw',{data:body}).catch(e=>window.longResult=e.message);"+
              "request('/draw',{data:{...body,prompt:body.prompt+'x'}}).catch(e=>window.tooLargeResult=e.message);})()");
          expect("window.longResult==='请先配对电脑' && window.tooLargeResult.includes('1 MiB')",
              "1 MiB through WebView bridge and over-limit rejection without pairing");
          android.graphics.drawable.Drawable icon = getTargetContext().getPackageManager()
              .getApplicationIcon(getTargetContext().getPackageName());
          check(icon instanceof android.graphics.drawable.AdaptiveIconDrawable, "adaptive icon");
          for (int size : new int[]{48,72,108}) {
            android.graphics.Bitmap bitmap = android.graphics.Bitmap.createBitmap(size,size,android.graphics.Bitmap.Config.ARGB_8888);
            icon.setBounds(0,0,size,size);
            icon.draw(new android.graphics.Canvas(bitmap));
            check((bitmap.getPixel(size/2,size/2)>>>24)>230,"icon center");
            bitmap.recycle();
          }
        }
        File f = new File(getTargetContext().getNoBackupFilesDir(), "synthetic-upgrade");
        check("cn.dsh.gallery.mobile".equals(getTargetContext().getPackageName()), "stable package");
        expect("document.querySelector('.lg-name').textContent==='Dshgallery' && " +
            "document.querySelectorAll('.welcome button').length===1 && " +
            "!document.querySelector('.lg-head button')", "Dshgallery and unique pair action");
        byte[] synthetic = "upgrade-fixture!".getBytes("US-ASCII");
        if (stage.equals("before")) {
          check(!f.exists(), "fresh test storage");
          try (FileOutputStream out = new FileOutputStream(f)) {
            out.write((byte[])call(activity, "wrap", synthetic, true));
          }
          eval("localStorage.setItem('upgrade-test','stored')");
          expect("localStorage.getItem('upgrade-test')==='stored'", "saved synthetic preference");
          Thread.sleep(1800);
        } else {
          check(stage.equals("after"), "unknown stage");
          byte[] blob = java.nio.file.Files.readAllBytes(f.toPath());
          check(Arrays.equals(synthetic, (byte[])call(activity, "wrap", blob, false)), "keystore retained");
          expect("localStorage.getItem('upgrade-test')==='stored'", "WebView state retained");
          eval("document.querySelectorAll('nav button')[2].click()");
          expect("document.querySelector('.updates-row')", "device settings");
          eval("document.querySelector('.updates-row').click()");
          expect("document.querySelector('.updates .check-now')", "update controls");
          expect("/^v[0-9]+[.][0-9]+[.][0-9]+$/.test(document.querySelector('.build-line small').textContent)",
              "public version in the update panel");
          runOnMainSync(() -> activity.onBackPressed());
          expect("!document.querySelector('.updates')", "back dismisses update panel");
        }
        result.putString("stream", "\nPASS upgrade " + stage + "\n");
        finish(Activity.RESULT_OK, result);
        return;
      }
      boundaries();
      storage();
      runOnMainSync(() -> activity.finish());
      waitForIdleSync();
      File file = new File(getTargetContext().getNoBackupFilesDir(), "pair");
      check(file.createNewFile(), "unexpected existing pairing");
      try {
        byte[] broken = wrapped.clone();
        broken[broken.length - 1] ^= 1;
        try (FileOutputStream stream = new FileOutputStream(file)) {
          stream.write(broken);
        }
        open();
        expect("document.querySelector('.welcome').innerText.includes('请重新配对')",
            "corrupt pairing shows recovery instead of activating a session");
        check(Arrays.equals(testKey, (byte[]) call(activity, "wrap", wrapped, false)),
            "keystore after relaunch");
        byte[] fresh = (byte[]) call(activity, "wrap", testKey, true);
        check(Arrays.equals(testKey, (byte[]) call(activity, "wrap", fresh, false)),
            "replacement wrapping key");
        note("PASS Activity relaunch, persistent Keystore access and replacement");
      } finally {
        check(file.delete(), "fixture cleanup");
      }
      result.putString("stream", "\nPASS complete\n");
      finish(Activity.RESULT_OK, result);
    } catch (Throwable failure) {
      result.putString("stream", "\nFAIL " + android.util.Log.getStackTraceString(failure));
      finish(Activity.RESULT_CANCELED, result);
    }
  }
}

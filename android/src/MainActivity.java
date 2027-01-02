package cn.dsh.gallery;

import static cn.dsh.gallery.Wire.*;

import android.app.Activity;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.*;
import android.security.keystore.*;
import android.view.*;
import android.view.accessibility.AccessibilityManager;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.*;
import java.io.*;
import java.net.*;
import java.nio.file.Files;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;

/** A packaged UI. No localhost listener, remote pages, file access or remote JavaScript. */
public final class MainActivity extends Activity {
  static final String ORIGIN = "https://gallery.invalid", ALIAS = "gallery.pair.v1";
  private static final String CHAT_IDENTITY_ALIAS="gallery.chat.device.v1";
  static final String API = "/api/lan-gallery/";
  private WebView view;
  private PromptApi promptApi;
  static java.lang.ref.WeakReference<MainActivity> current=new java.lang.ref.WeakReference<>(null);
  private volatile JSONObject updateOffer;
  private Request installPermission;
  // Changing the install-source grant may restart this Activity or its process.
  // Resume a recent, explicit one-shot request for the identical offer only.
  private boolean recoveringGrant;
  private void clearGrant(){
    UpdateJob.prefs(this).edit().remove("onceCode").remove("onceAt").remove("onceDigest").apply();
    recoveringGrant=false;
  }
  private synchronized boolean recoverGrant(JSONObject offer){
    if(!recoveringGrant || installPermission!=null)return false;
    SharedPreferences p=UpdateJob.prefs(this);
    long age=System.currentTimeMillis()-p.getLong("onceAt",0);
    boolean resume=age>=0 && age<180000 && getPackageManager().canRequestPackageInstalls() &&
        p.getLong("onceCode",-1)==offer.optLong("code",0) && "new".equals(offer.optString("state")) &&
        p.getString("onceDigest","").equals(offer.optString("digest",""));
    clearGrant();
    return resume;
  }
  private int permissionId;
  boolean confirmInstall(Intent confirmation) {
    if(paused || destroyed || isFinishing() || !trusted)return false;
    try {startActivity(confirmation);return true;} catch(RuntimeException unavailable){return false;}
  }
  void installChanged(){js("window.dispatchEvent(new Event('installstatus'))");}
  private final ExecutorService cached = Executors.newFixedThreadPool(2);
  private final ExecutorService offlineControls=Executors.newSingleThreadExecutor();
  private final ExecutorService details = Executors.newFixedThreadPool(2);
  private final ExecutorService chatActions = Executors.newFixedThreadPool(2);
  private final ExecutorService cancels = Executors.newSingleThreadExecutor();
  private final ExecutorService pool = Executors.newFixedThreadPool(6);
  private final ConcurrentMap<Integer, Request> calls = new ConcurrentHashMap<>();
  private final Set<Call> images = ConcurrentHashMap.newKeySet();
  private volatile Gallery gallery;
  private volatile boolean destroyed;
  private volatile int page;
  private volatile boolean trusted;
  // -1 = older Android/initial layout; 0/1 = actual bottom IME overlap.
  // Read-only WebView layout signal, populated only by native window insets.
  private volatile int bottomImeOccluded=-1;
  private static final String ENTRY = ORIGIN + "/index.html";

  private final class Request extends Call {
    final int owner = page;
    final Gallery session = gallery;
    ExportTargets.Lease target;

    boolean active() {
      return !destroyed && trusted && owner == page && !stopped;
    }
  }

  private final Object pairing = new Object();
  private File pairFile, cache;
  private PairingCleanup pairingCleanup;
  private OfflineBatch offlineBatch;
  private ConnectivityManager bulkConnectivity;
  private ConnectivityManager.NetworkCallback bulkCallback;
  private volatile boolean bulkNetworkObserved;
  private void initOfflineBatch(){
    bulkConnectivity=(ConnectivityManager)getSystemService(Context.CONNECTIVITY_SERVICE);
    offlineBatch=new OfflineBatch(new OfflineBatch.Host(){
      public boolean current(Gallery selected){return !destroyed&&gallery==selected;}
      public boolean foreground(){return !destroyed&&!paused&&trusted;}
      public OfflineBatch.Network network(){
        try{
          if(bulkConnectivity==null||!bulkNetworkObserved)return null;
          Network active=bulkConnectivity.getActiveNetwork();
          NetworkCapabilities capabilities=active==null?null:bulkConnectivity.getNetworkCapabilities(active);
          if(capabilities==null||!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED))return null;
          return new OfflineBatch.Network(active,!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED));
        }catch(RuntimeException unavailable){return null;}
      }
      public long free(Gallery selected){
        File dir=selected.root;
        while(dir!=null&&!dir.exists())dir=dir.getParentFile();
        try{return dir==null?0:new StatFs(dir.getAbsolutePath()).getAvailableBytes();}
        catch(RuntimeException unavailable){return 0;}
      }
    });
    if(bulkConnectivity!=null){
      bulkCallback=new ConnectivityManager.NetworkCallback(){
        @Override public void onAvailable(Network ignored){offlineBatch.environmentChanged();}
        @Override public void onLost(Network ignored){offlineBatch.environmentChanged();}
        @Override public void onCapabilitiesChanged(Network ignored,NetworkCapabilities capabilities){offlineBatch.environmentChanged();}
      };
      try{bulkConnectivity.registerDefaultNetworkCallback(bulkCallback);bulkNetworkObserved=true;}
      catch(RuntimeException unavailable){bulkCallback=null;}
    }
  }
  private volatile String restoreError = "";

  private Wire wire(byte[] key) {
    return new Wire(key, url -> (javax.net.ssl.HttpsURLConnection) new URL(url).openConnection());
  }

  // A secret generated and held by AndroidKeyStore, never stored in the WebView.
  // Pairing-code changes cannot reuse this authenticated phone identity.
  private void enableChatIdentity(Wire connection,boolean renew) throws Exception {
    KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
    if(renew&&ks.containsAlias(CHAT_IDENTITY_ALIAS))ks.deleteEntry(CHAT_IDENTITY_ALIAS);
    if(!ks.containsAlias(CHAT_IDENTITY_ALIAS)){
      KeyGenerator generator=KeyGenerator.getInstance("HmacSHA256","AndroidKeyStore");
      generator.init(new KeyGenParameterSpec.Builder(CHAT_IDENTITY_ALIAS,KeyProperties.PURPOSE_SIGN)
          .setKeySize(256).setDigests(KeyProperties.DIGEST_SHA256).build());
      generator.generateKey();
    }
    Mac mac=Mac.getInstance("HmacSHA256");
    mac.init(ks.getKey(CHAT_IDENTITY_ALIAS,null));
    mac.update("dsh-gallery/chat-device/v1/".getBytes(java.nio.charset.StandardCharsets.UTF_8));
    connection.setChatDeviceProof(hex(mac.doFinal(connection.key)));
  }

  private Key pairingKey(KeyStore ks,boolean save)throws Exception{
    if (!ks.containsAlias(ALIAS) && save) {
      KeyGenerator gen = KeyGenerator.getInstance("AES", "AndroidKeyStore");
      gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .setKeySize(256).build());
      gen.generateKey();
    }
    return ks.getKey(ALIAS,null);
  }
  private byte[] wrap(byte[] data, boolean save) throws Exception {
    KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
    ks.load(null);
    Key key=pairingKey(ks,save);
    Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
    if (save) {
      try{cipher.init(Cipher.ENCRYPT_MODE,key);}
      catch(KeyPermanentlyInvalidatedException invalid){
        // This branch is reached only during a user-confirmed and remotely
        // validated re-pair. Do not delete a usable alias due to a cache error.
        ks.deleteEntry(ALIAS);
        key=pairingKey(ks,true);
        cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key);
      }
      ByteArrayOutputStream b = new ByteArrayOutputStream();
      b.write(cipher.getIV());b.write(cipher.doFinal(data));
      return b.toByteArray();
    }
    if (data.length != 44) throw new IOException();
    cipher.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,data,0,12));
    return cipher.doFinal(data,12,data.length-12);
  }

  private void stopOldPairRequests(Request owner){
    if(offlineBatch!=null)offlineBatch.reset();
    for(Call other:calls.values())if(other!=owner)other.stop();
    for(Call other:images)other.stop();
  }
  private void finishConfirmedDisconnect()throws Exception{
    PairingCleanup.Intent intent=pairingCleanup.read();
    if(intent==null||!intent.disconnect)throw new IOException("Missing confirmed disconnect");
    Gallery old=gallery;
    // Stop serving the old namespace even if cleanup is interrupted.
    gallery=null;
    if(old!=null){old.wire.setChatDeviceProof(null);old.close(false);}
    Files.deleteIfExists(pairFile.toPath());
    pairingCleanup.eraseDisconnected();
    KeyStore ks=KeyStore.getInstance("AndroidKeyStore");
    ks.load(null);
    if(ks.containsAlias(ALIAS))ks.deleteEntry(ALIAS);
    if(ks.containsAlias(CHAT_IDENTITY_ALIAS))ks.deleteEntry(CHAT_IDENTITY_ALIAS);
    pairingCleanup.clear();
  }

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    promptApi=new PromptApi(this);
    recoveringGrant=UpdateJob.prefs(this).contains("onceCode");
    UpdateJob.schedule(this,false);
    pairFile = new File(getNoBackupFilesDir(), "pair");
    cache = new File(getNoBackupFilesDir(), "images");
    pairingCleanup=new PairingCleanup(cache,new File(getNoBackupFilesDir(),"pair.cleanup"));
    initOfflineBatch();
    getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
    try {
      view = new GalleryWebView(this);
    } catch (RuntimeException unavailable) {
      android.widget.TextView help = new android.widget.TextView(this);
      help.setText("无法打开系统 WebView，请在系统中启用或更新 Android System WebView 后重试。");
      styleRecovery(help);
      setContentView(help);
      return;
    }
    android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
    frame.addView(view);
    setContentView(frame);
    if (Build.VERSION.SDK_INT >= 30) {
      getWindow().setDecorFitsSystemWindows(false);
      frame.setOnApplyWindowInsetsListener(
          (v, insets) -> {
            android.graphics.Insets safe=insets.getInsets(
                WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            int occluded=insets.getInsets(WindowInsets.Type.ime()).bottom>safe.bottom?1:0;
            if(bottomImeOccluded!=occluded){
              bottomImeOccluded=occluded;
              // Notify before resizing so the web layout can hide navigation
              // rather than lifting its visible buttons above the keyboard.
              js("window.imeOcclusionChanged && window.imeOcclusionChanged()");
            }
            android.graphics.Insets p =
                insets.getInsets(
                    WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout()
                        | WindowInsets.Type.ime());
            v.setPadding(p.left, p.top, p.right, p.bottom);
            return WindowInsets.CONSUMED;
          });
    }
    WebSettings settings = view.getSettings();
    settings.setTextZoom(Math.round(100 * getResources().getConfiguration().fontScale));
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setSaveFormData(false);
    settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setSupportMultipleWindows(false);
    settings.setJavaScriptCanOpenWindowsAutomatically(false);
    view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
    view.setWebViewClient(new Client());
    view.addJavascriptInterface(new Bridge(), "Phone");
    pool.execute(
        () -> {
          exports = ExportDocuments.get(MainActivity.this);
          try {
            PairingCleanup.Intent pending=pairingCleanup.read();
            if(pending!=null&&pending.disconnect){
              // A durable, explicit disconnect must finish before any old
              // pairing can be restored, even if the process died midway.
              finishConfirmedDisconnect();
            }else if(PairingCleanup.present(pairFile)){
              Gallery restored=new Gallery(wire(wrap(Files.readAllBytes(pairFile.toPath()),false)),cache);
              // No blanket cleanup at boot. Only a committed explicit pair switch
              // with an authenticated matching current key may delete other roots.
              pairingCleanup.finishPair(restored.root.getName());
              try{enableChatIdentity(restored.wire,false);}catch(Exception unavailable){/* Gallery remains usable; chat fails closed. */}
              gallery=restored;
            }else if(pairingCleanup.hasRetainedCache()){
              restoreError="未读取到本机配对信息，原加密缓存已保留。请勿清除应用数据或重新配对，需先确认恢复方式。";
            }
          } catch (Exception e) {
            restoreError = "本机配对密钥、缓存或清理状态暂无法读取，已暂停访问并保留未清理的加密缓存。";
          }
          runOnUiThread(
              () -> {
                if (!destroyed && view != null) view.loadUrl(ENTRY);
              });
        });
  }

  private void styleRecovery(android.widget.TextView text) {
    boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
        == Configuration.UI_MODE_NIGHT_YES;
    int pad = Math.round(24 * getResources().getDisplayMetrics().density);
    text.setPadding(pad, pad, pad, pad);
    text.setTextSize(17);
    text.setGravity(Gravity.CENTER);
    text.setTextColor(Color.parseColor(dark ? "#ede7f6" : "#331663"));
    text.setBackgroundColor(Color.parseColor(dark ? "#14131b" : "#fbf8ff"));
  }

  private void abort(Call call) {
    call.stopped = true;
    try {
      cancels.execute(call::stop);
    } catch (RejectedExecutionException ignored) {
      /* Activity disposed. */
    }
  }

  private final class Client extends WebViewClient {
    @Override
    public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
      trusted = false;
      if(offlineBatch!=null)offlineBatch.reset();
      page++;
      for (Request r : calls.values()) abort(r);
      for (Call r : images) abort(r);
      trusted = ENTRY.equals(url);
      if (!trusted) {
        v.stopLoading();
        v.removeJavascriptInterface("Phone");
      }
    }

    @Override
    public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
      trusted = false;
      if(offlineBatch!=null)offlineBatch.reset();
      page++;
      for (Request r : calls.values()) abort(r);
      for (Call r : images) abort(r);
      if (v.getParent() instanceof ViewGroup) ((ViewGroup) v.getParent()).removeView(v);
      v.destroy();
      view = null;
      ++privacyEpoch;
      getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
      if (!isFinishing() && !destroyed) {
        android.widget.Button retry = new android.widget.Button(MainActivity.this);
        styleRecovery(retry);
        retry.setText("页面进程已结束，点此重新打开图库");
        retry.setOnClickListener(button -> recreate());
        setContentView(retry);
      }
      return true;
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
      return !req.isForMainFrame() || !ENTRY.equals(req.getUrl().toString());
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
      Uri uri = req.getUrl();
      Call call = new Call();
      try {
        if (!"GET".equals(req.getMethod())
            || !"https".equals(uri.getScheme())
            || !"gallery.invalid".equals(uri.getEncodedAuthority())
            || uri.getEncodedQuery() != null
            || uri.getEncodedFragment() != null
            || !uri.getEncodedPath().equals(uri.getPath())
            || req.isForMainFrame() != ENTRY.equals(uri.toString())) throw new IOException();
        String path = uri.getPath(), mime;
        InputStream stream;
        if (path.matches("/(index\\.html|app\\.css|(?:app|react|react-dom)\\.js)")) {
          mime =
              path.endsWith(".html")
                  ? "text/html"
                  : path.endsWith(".css") ? "text/css" : "application/javascript";
          stream = getAssets().open(path.substring(1));
        } else if (!req.isForMainFrame() && path.matches(API + "[itv]/" + ID + "(\\.jpg)?")) {
          images.add(call);
          String[] pieces = path.substring(API.length()).split("/");
          Gallery source=gallery;
          String id=pieces[1].substring(0,32);
          Gallery.Image image=pieces[0].equals("t")
              ? source.thumbnail(call,id,MainActivity::thumbnail)
              : source.image(call,pieces[0],id);
          mime = image.mime;
          stream = image.stream;
        } else throw new IOException();
        Map<String, String> headers = new HashMap<>();
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; img-src 'self' data:; style-src 'self'"
                + " 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src 'none';"
                + " frame-ancestors 'none'; object-src 'none'");
        return new WebResourceResponse(
            mime, mime.startsWith("image/") ? null : "UTF-8", 200, "OK", headers, stream);
      } catch (Exception e) {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Missing", null, null);
      } finally {
        images.remove(call);
      }
    }
  }

  // Decode from authenticated streams only. Two passes avoid a plaintext temp file.
  private static byte[] thumbnail(Gallery owner,String id) throws Exception {
    android.graphics.BitmapFactory.Options opt=new android.graphics.BitmapFactory.Options();
    opt.inJustDecodeBounds=true;
    try(InputStream in=owner.original(id).stream){
      android.graphics.BitmapFactory.decodeStream(in,null,opt);
    }
    if(opt.outWidth<=0 || opt.outHeight<=0 || Math.max(opt.outWidth,opt.outHeight)>65536 ||
        (long)opt.outWidth*opt.outHeight>134217728L)throw new IOException("图片尺寸超过本机缩略图上限");
    opt.inJustDecodeBounds=false;
    opt.inSampleSize=1;
    while(Math.max(opt.outWidth,opt.outHeight)>384*opt.inSampleSize)opt.inSampleSize*=2;
    opt.inPreferredConfig=android.graphics.Bitmap.Config.RGB_565;
    try(InputStream in=owner.original(id).stream){
      android.graphics.Bitmap bitmap=android.graphics.BitmapFactory.decodeStream(in,null,opt);
      if(bitmap==null)throw new IOException();
      try{
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        for(int quality:new int[]{82,58,34,16}){
          out.reset();
          if(bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG,quality,out)
              && out.size()<=65536)return out.toByteArray();
        }
        throw new IOException();
      }finally{bitmap.recycle();}
    }
  }

  private void js(String code) {
    runOnUiThread(
        () -> {
          if (!destroyed && trusted && view != null) view.evaluateJavascript(code, null);
        });
  }

  private void respond(Request call, int id, String error, JSONObject result) {
    // Quote the complete JSON payload. Never execute a server-provided fragment.
    String payload = JSONObject.quote(result == null ? "{}" : result.toString());
    runOnUiThread(
        () -> {
          if (call.active() && view != null)
            view.evaluateJavascript(
                "window.reply && window.reply("
                    + id
                    + ","
                    + JSONObject.quote(error)
                    + ",JSON.parse("
                    + payload
                    + "))",
                null);
        });
  }

  // Main thread only. A stale visual-state callback cannot unlock a newer viewer.
  private long privacyEpoch;

  // WebView normally owns the input connection. A settled, real composer tap
  // can request this narrow fallback, never resume, polling or page load.
  private void retryChatIme(int owner, boolean repeat) {
    if (Build.VERSION.SDK_INT < 30 || owner != page || !trusted || destroyed || paused
        || isFinishing() || view == null || !view.isAttachedToWindow() || !view.isShown()
        || !view.hasWindowFocus()) return;
    try {
      WindowInsets insets = view.getRootWindowInsets();
      if (insets == null) return;
      int base = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()).bottom;
      int overlap = Math.max(0, insets.getInsets(WindowInsets.Type.ime()).bottom - base);
      InputMethodManager imm = getSystemService(InputMethodManager.class);
      AccessibilityManager accessibility = getSystemService(AccessibilityManager.class);
      if (imm == null || accessibility == null) return;
      String imePackage;
      if (Build.VERSION.SDK_INT >= 34) {
        InputMethodInfo ime = imm.getCurrentInputMethodInfo();
        imePackage = ime == null ? null : ime.getPackageName();
      } else {
        String id = android.provider.Settings.Secure.getString(getContentResolver(),
            android.provider.Settings.Secure.DEFAULT_INPUT_METHOD);
        android.content.ComponentName ime = id == null ? null : android.content.ComponentName.unflattenFromString(id);
        imePackage = ime == null ? null : ime.getPackageName();
      }
      Configuration config = getResources().getConfiguration();
      ChatIme.Action action = ChatIme.action(imePackage,
          insets.isVisible(WindowInsets.Type.ime()), overlap,
          config.keyboard != Configuration.KEYBOARD_NOKEYS
              && config.hardKeyboardHidden != Configuration.HARDKEYBOARDHIDDEN_YES,
          accessibility.isTouchExplorationEnabled(), view.hasFocus() && imm.isActive(view),
          imm.isAcceptingText(), repeat);
      if (action == ChatIme.Action.NONE) return;
      if (!view.hasFocus() && !view.requestFocus()) return;
      if (action == ChatIme.Action.RECONNECT) imm.restartInput(view);
      imm.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT);
    } catch (RuntimeException ignored) {
      // A switching IME or detached window must not interrupt native editing.
    }
  }

  final class Bridge {
    @JavascriptInterface
    public int imeBottomOccluded() {
      return bottomImeOccluded;
    }

    @JavascriptInterface
    public void retryChatIme(boolean repeat) {
      int owner = page;
      if (trusted && !destroyed) runOnUiThread(() -> MainActivity.this.retryChatIme(owner, repeat));
    }

    @JavascriptInterface
    public void cancel(int id) {
      Call call = calls.get(id);
      if (call != null) abort(call);
    }

    @JavascriptInterface
    public void send(int id, String path, String value) {
      if (destroyed || !trusted) return;
      Request call = new Request();
      if (value == null || path == null || value.length() > ("/draw".equals(path) || path.startsWith("/prompt/") || path.equals("/chat") ? 1048576 : 16000) || path.length() > 300) {
        respond(call, id, "/draw".equals(path) ? "任务超过 1 MiB，原文已保留" : "输入无效或过长", null);
        return;
      }
      if (calls.putIfAbsent(id, call) != null) return;
      if (path.equals("/protect")) {
        runOnUiThread(() -> {
          if (!call.active() || view==null) { calls.remove(id,call); return; }
          ++privacyEpoch;
          getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
          // Wait for a window traversal before permitting React to mount the viewer.
          WebView source=view;
          source.postOnAnimation(() -> source.postOnAnimation(() -> {
            if (calls.remove(id,call)) respond(call,id,"",null);
          }));
        });
        return;
      }
      if(path.equals("/update/authorize")){
        afterRelease(id,call,()->{
          try {
            if(installPermission!=null)throw new IllegalStateException();
            if(getPackageManager().canRequestPackageInstalls()){
              respond(call,id,"",UpdateJob.settings(MainActivity.this));
              calls.remove(id,call);
              return;
            }
            JSONObject offer=updateOffer;
            if(offer==null || offer.getLong("code")!=new JSONObject(value).getLong("code"))
              throw new IllegalStateException();
            UpdateJob.prefs(MainActivity.this).edit().putLong("onceCode",offer.getLong("code"))
                .putLong("onceAt",System.currentTimeMillis())
                .putString("onceDigest",offer.optString("digest","")).apply();
            installPermission=call;
            permissionId=id;
            startActivityForResult(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:"+getPackageName())),94);
          } catch(Exception e){
            if(installPermission==call){installPermission=null;clearGrant();}
            respond(call,id,"请在系统设置中允许安装此来源的应用，再重试",null);
            calls.remove(id,call);
          }
        });
        return;
      }
      if (path.equals("/update/enable") || path.equals("/update/notify") || path.equals("/update/background")) {
        afterRelease(id,call,()->{
          try {
            if (!call.active() || isFinishing()) return;
            if (path.equals("/update/background")) {
              startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                  Uri.parse("package:"+getPackageName())));
            } else if (path.equals("/update/enable")) {
              if (!getPackageManager().canRequestPackageInstalls()) {
                startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:"+getPackageName())));
              }
              if(path.equals("/update/enable")){
                UpdateJob.prefs(MainActivity.this).edit().putBoolean("auto",true).apply();
                UpdateJob.requestAutomatic(MainActivity.this);
              }
            } else if (Build.VERSION.SDK_INT>=33 &&
                  checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=
                    android.content.pm.PackageManager.PERMISSION_GRANTED &&
                    !UpdateJob.prefs(MainActivity.this).getBoolean("asked",false)) {
              UpdateJob.prefs(MainActivity.this).edit().putBoolean("asked",true).apply();
              requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},93);
            } else {
              startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                  .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName()));
            }
            respond(call,id,"",UpdateJob.settings(MainActivity.this));
          } catch(Exception e) {
            respond(call,id,"无法打开设置，请在系统的应用信息中授权",null);
          } finally { calls.remove(id,call); }
        });
        return;
      }
      if (path.equals("/prompt/choose-image") || path.equals("/prompt/choose-guide")) {
        promptPicker(id,call,path.equals("/prompt/choose-image"));
        return;
      }
      if (path.equals("/project") || path.equals("/releases") || path.equals("/storage/choose")) {
        external(id,call,path);
        return;
      }
      if (path.startsWith("/save/") || path.equals("/original")) call.target=exports.acquire();
      boolean interactive=OfflineBatch.interactiveRequest(path,value);
      // Acquire before queueing: otherwise a bulk stream keeps competing while
      // an explicit message/original request waits for a generic network worker.
      OfflineBatch.Priority priority=interactive&&offlineBatch!=null?
          offlineBatch.prioritize(call.session):null;
      try {
        boolean local=path.equals("/recent") || path.startsWith("/save/") ||
            (path.startsWith("/part/") && call.session!=null && call.session.local(path.substring(6)));
        ExecutorService queue=path.equals("/offline-batch")?offlineControls:
            interactive&&path.equals("/chat")?chatActions:local?cached:
            path.startsWith("/j/") || path.startsWith("/preview/") ? details : pool;
        queue.execute(
            () -> {
              try {
                call.check();
                JSONObject result = dispatch(id, path, new JSONObject(value), call);
                respond(call, id, "", result);
              } catch (Exception e) {
                String error =
                    e instanceof Gallery.StorageFailure
                        ? "离线缓存写入失败，请检查手机剩余空间"
                        : e instanceof RemoteError
                            ? e.getMessage()
                            : e instanceof GeneralSecurityException
                                ? "数据校验失败，请检查配对和缓存"
                                : path.equals("/pair")
                                    ? "连接失败，请核对 32 位配对码、跨网状态和系统时间"
                                    : path.startsWith("/save/") || path.equals("/original")
                                        ? "保存失败，请检查空间或到图库重新获取"
                                        : path.startsWith("/prompt/") ? "提示词服务未响应，请检查网络和 API 配置"
                                        : path.equals("/draw")
                                            ? "无法连接，请检查电脑生图配置和 ComfyUI"
                                            : "连接中断，请检查网络后重试";
                respond(call, id, error, null);
              } finally {
                if(priority!=null)priority.close();
                if (call.target!=null) call.target.close();
                calls.remove(id, call);
              }
            });
      } catch (RejectedExecutionException ignored) {
        if(priority!=null)priority.close();
        if (call.target!=null) call.target.close();
        calls.remove(id, call);
      }
    }

    @JavascriptInterface
    public void viewerClosed() {
      int owner=page;
      runOnUiThread(() -> {
        if (destroyed || !trusted || page!=owner || view==null) return;
        long epoch=++privacyEpoch;
        if ((getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE)==0) return;
        // Drop the flag only after the non-viewer frame has replaced the protected pixels.
        view.postVisualStateCallback(epoch,new WebView.VisualStateCallback() {
          public void onComplete(long id) {
            if(view==null || destroyed || epoch!=privacyEpoch) return;
            view.postOnAnimation(() -> {
              if(!destroyed && trusted && page==owner && epoch==privacyEpoch)
                getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            });
          }
        });
      });
    }

    @JavascriptInterface
    public boolean reduceMotion() {
      return !android.animation.ValueAnimator.areAnimatorsEnabled()
          || android.provider.Settings.Global.getFloat(getContentResolver(),
              android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f;
    }

    @JavascriptInterface
    public boolean systemDark() {
      return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
          == Configuration.UI_MODE_NIGHT_YES;
    }

    @JavascriptInterface
    public void tint(boolean dark) {
      runOnUiThread(
          () -> {
            if (destroyed || !trusted || view == null || view.getParent() == null) return;
            int bg = Color.parseColor(dark ? "#14131b" : "#fbf8ff");
            view.setBackgroundColor(bg);
            ((View) view.getParent()).setBackgroundColor(bg);
            getWindow().setStatusBarColor(bg);
            getWindow().setNavigationBarColor(bg);
            if (Build.VERSION.SDK_INT >= 30) {
              int mask =
                  WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                      | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
              getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : mask, mask);
            } else
              view.setSystemUiVisibility(
                  dark
                      ? 0
                      : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                          | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
          });
    }
  }

  private JSONObject dispatch(int id, String path, JSONObject input, Request call)
      throws Exception {
    Gallery g = call.session;
    if (!call.active() || g != gallery) throw new InterruptedIOException();
    JSONObject ok = new JSONObject().put("ok", true);
    if(path.equals("/offline-batch")){
      // No path, image identifiers or storage permission passed to WebView.
      if(offlineBatch==null)throw new RemoteError("离线缓存暂不可用");
      return offlineBatch.action(g,input,()->call.active()&&call.session==gallery);
    }
    if(path.startsWith("/prompt/")) return promptApi.dispatch(path,input,call,chunk->{if(call.active())js("window.chatDelta && window.chatDelta("+id+","+JSONObject.quote(chunk)+")");});
    if (path.equals("/update/config") || path.equals("/update/schedule")) return UpdateJob.settings(this);
    if (path.equals("/update/disable")) {
      UpdateJob.disable(this);
      return UpdateJob.settings(this);
    }
    if(path.equals("/update/install")){
      JSONObject offer=updateOffer;
      if(offer==null || offer.getLong("code")!=input.optLong("code",-1))
        throw new RemoteError("版本信息已变化，请重新检查");
      try {
        clearGrant();
        UpdateJob.install(getApplicationContext(),offer,call,true,(source,phase,bytes,total,speed)->{
          if(!call.active())return;
          String payload;
          try {payload=new JSONObject().put("code",offer.optLong("code")).put("source",source)
              .put("phase",phase).put("bytes",bytes).put("total",total).put("speed",speed).toString();}
          catch(Exception impossible){return;}
          js("window.dispatchEvent(new CustomEvent('updateprogress',{detail:"+payload+"}))");
        });
        return ok;
      } catch(SecurityException bad){throw new RemoteError("更新校验或安装授权失败，请重新检查");}
      catch(java.net.SocketTimeoutException timeout){throw new RemoteError("下载超时，请检查网络后重试");}
      catch(IOException unavailable){throw new RemoteError("未能下载或写入完整安装包，请检查网络和存储空间后重试");}
    }
    if (path.equals("/updates")) {
      try {
        JSONObject info=UpdateJob.lookup(this,call,input.optBoolean("manual"));
        if (!call.active()) throw new InterruptedIOException();
        if ("new".equals(info.getString("state")) && UpdateJob.allowed(this))
          UpdateJob.requestAutomatic(this);
        updateOffer="new".equals(info.optString("state"))?new JSONObject(info.toString()):null;
        if(call.active() && recoverGrant(info))info.put("resumeGrant",true);
        info.remove("file");
        info.remove("digest");
        return info;
      } catch (RemoteError e) {
        throw e;
      } catch (Exception e) {
        throw new RemoteError("无法读取更新信息，请检查网络后重试");
      }
    }
    if (path.equals("/storage")) return storageInfo("");
    if (path.equals("/storage/default")) {
      exports.change(ExportTargets.DEFAULT,call);
      return storageInfo("已恢复默认保存位置");
    }
    if (path.equals("/device"))
      return ok.put("version", getPackageManager().getPackageInfo(getPackageName(), 0).versionName)
          .put("build", getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode())
          .put("source", false)
          .put("batch", true)
          .put("canSave", true)
          .put("paired", g != null)
          .put("partSize", PART)
          .put("warning", restoreError);
    if (path.equals("/pair") || path.equals("/disconnect"))
      synchronized (pairing) {
        call.check();
        if (gallery != g) throw new IOException();
        Wire next = null;
        if (path.equals("/pair")) {
          next = wire(parseKey(input.getString("code")));
          if (!next.request(call, "/meta", null).json().getBoolean("ok")) throw new IOException();
        }
        call.check();
        if (!call.active()) throw new IOException();
        if (next != null) {
          // Do not let a new pair overwrite an earlier, unfinished revocation.
          PairingCleanup.Intent pending=pairingCleanup.read();
          if(pending!=null&&pending.disconnect){stopOldPairRequests(call);finishConfirmedDisconnect();}
          else if(pending!=null&&g!=null)pairingCleanup.finishPair(g.root.getName());
          // Ordinary pairing is not consent to recover inaccessible old data.
          // In particular, a missing pre-journal pair file may be the result of
          // an older interrupted disconnect. Preserve any orphan without opening it.
          String nextRoot=hex(next.derive("offline"));
          try{pairingCleanup.ensureOrdinaryPair(g!=null,PairingCleanup.present(pairFile),
              g!=null&&Arrays.equals(next.key,g.wire.key),nextRoot);}
          catch(IOException retained){throw new RemoteError(retained.getMessage());}
          Gallery replacement = new Gallery(next, cache);
          byte[] wrapped=wrap(next.key,true);
          call.check();
          if(!call.active())throw new IOException();
          pairingCleanup.beginPair(replacement.root.getName());
          PairingCleanup.atomic(pairFile,wrapped);
          // After committing, the old account is no longer exposed, even if
          // process death or an I/O failure interrupts directory cleanup.
          gallery=null;
          stopOldPairRequests(call);
          if(g!=null){g.wire.setChatDeviceProof(null);g.close(false);}
          pairingCleanup.finishPair(replacement.root.getName());
          try{enableChatIdentity(next,true);}catch(Exception unavailable){/* Gallery remains usable; chat fails closed. */}
          gallery=replacement;
        } else {
          pairingCleanup.beginDisconnect();
          stopOldPairRequests(call);
          finishConfirmedDisconnect();
        }
        restoreError = "";
        return ok;
      }
    if (g == null) throw new RemoteError("请先配对电脑");
    if (gallery != g) throw new IOException();
    if (path.matches("/(?:recent|list|feed|tiles/" + ID + "(?:," + ID + "){0,5}|[jd]/" + ID + ")"))
      return g.fetch(call, path, input);
    if (path.matches("/preview/"+ID)) {
      Gallery.Image image=g.image(call,"v",path.substring(9));
      try (InputStream in=image.stream) {
        byte[] bytes=read(in,768*1024);
        call.check();
        return new JSONObject().put("src","data:"+Gallery.imageType(image.mime)+";base64,"
            +Base64.getEncoder().encodeToString(bytes));
      }
    }
    if (path.matches("/part/" + ID)) {
      g.prepare(
          call,
          path.substring(6),
          p ->
              runOnUiThread(
                  () -> {
                    if (call.active() && view != null)
                      view.evaluateJavascript(
                          "window.progress && window.progress(" + id + "," + p + ")", null);
                  }));
      return ok;
    }
    if (path.matches("/save/" + ID))
      return save(g.forExport(path.substring(6), input), "Gallery-" + path.substring(6), call);
    // The result card sends only a task ID. Never accept a filename, URL or operation from it.
    if (path.equals("/original")) {
      String task=input.optString("task","");
      if (!task.matches(ID)) throw new RemoteError("任务编号无效，请从图库保存原图");
      Reply r;
      try {
        r=g.wire.request(call,"/draw",new JSONObject().put("op","original").put("task",task));
      } catch (RemoteError remote) {
        throw remote;
      } catch (IOException unavailable) {
        throw new RemoteError("未取到原图，请检查电脑连接后重试，或到图库保存");
      }
      android.graphics.BitmapFactory.Options info=new android.graphics.BitmapFactory.Options();
      info.inJustDecodeBounds=true;
      android.graphics.BitmapFactory.decodeByteArray(r.data,0,r.data.length,info);
      // Older hosts advertise PNG even for other supported output formats.
      if (!r.type.matches("image/(png|jpeg|webp)") || info.outWidth<=0 || info.outHeight<=0
          || info.outMimeType==null || !info.outMimeType.matches("image/(png|jpeg|webp)"))
        throw new RemoteError("原图格式异常，请重试或从图库保存");
      call.check();
      if (gallery!=g) throw new RemoteError("连接已更改，请重新打开图库");
      return save(new Gallery.Image(info.outMimeType,new ByteArrayInputStream(r.data)), "Comfy-"+task,call);
    }
    if(path.equals("/chat")){
      String op=input.optString("op");
      if(!g.wire.hasChatDeviceIdentity())throw new RemoteError("手机安全身份不可用，请重新配对");
      input.remove("deviceProof");
      if(!op.matches("ping|directory|select_session|snapshot|submit|stop|draw_result|models|model_select|new_session|fork_session"))throw new RemoteError("不支持的会话操作");
      if(!op.matches("ping|directory|select_session|new_session")&&!input.optString("grant").matches(ID))throw new RemoteError("请先在电脑授权会话");
      if(input.has("grant")&&!input.optString("grant").matches(ID))throw new RemoteError("会话授权无效");
      if(input.has("session")&&!input.optString("session").matches("[A-Za-z0-9_-]{1,100}"))throw new RemoteError("会话编号无效");
      if(op.equals("select_session")&&!input.optString("target").matches("[A-Za-z0-9_-]{1,100}"))throw new RemoteError("会话编号无效");
      if(input.has("directoryGrant")&&!input.optString("directoryGrant").matches(ID))throw new RemoteError("设备授权无效");
      if(input.has("model")&&!input.optString("model").matches(ID))throw new RemoteError("模型编号无效");
      if(op.equals("new_session"))for(String field:new String[]{"workspace","preset"})
        if(input.has(field)&&!input.optString(field).matches("[A-Za-z0-9_-]{1,100}"))throw new RemoteError("工作区或预设无效");
      if(op.equals("submit")||op.equals("stop")||op.equals("draw_result")||op.equals("model_select")||op.equals("new_session")||op.equals("fork_session")){
        if(!input.optString("task").matches(ID))throw new RemoteError("会话任务编号无效");
      }
      if(op.equals("submit")){
        call.uploading=pct->runOnUiThread(()->{
          if(call.active()&&gallery==g&&view!=null&&calls.get(id)==call)
            view.evaluateJavascript("window.progress && window.progress("+id+","+pct+")",null);
        });
        PromptWire.limited(input.optString("text"),ChatWire.MAX_TEXT);
        byte[] photo=promptApi.remotePhoto(input.optString("token"));
        input.remove("token");input.remove("image");
        if(photo!=null)input.put("image",Base64.getEncoder().encodeToString(photo));
        if(input.optString("text").trim().isEmpty()&&photo==null)throw new RemoteError("请输入消息或选择参考图");
      }
      return g.wire.request(call,"/chat",input).json();
    }
    if (path.equals("/draw")) {
      String op = input.getString("op");
      if (!op.equals("ping") && !input.getString("task").matches(ID)) throw new IOException();
      if (!op.matches("ping|status|claim|cancel|submit")) throw new IOException();
      if (op.equals("submit")) {
        call.uploading=pct->runOnUiThread(()->{
          if(call.active() && view!=null && calls.get(id)==call)
            view.evaluateJavascript("window.progress && window.progress("+id+","+pct+")",null);
        });
        String p = input.getString("prompt");
        if (p.trim().isEmpty()
            || !input.getString("workflow").matches("turbo|portrait|a|b|detail|action|wf_[0-9a-f]{32}"))
          throw new IOException();
        if (input.has("seed")
            && (input.getDouble("seed") != input.getInt("seed") || input.getInt("seed") < 0))
          throw new IOException();
        if(input.has("width")||input.has("height")){
          int w=input.getInt("width"),h=input.getInt("height");
          if(input.getDouble("width")!=w||input.getDouble("height")!=h||
             w<64||h<64||w>4096||h>4096||w%8!=0||h%8!=0||(long)w*h>4194304L)
            throw new RemoteError("分辨率须为 64–4096 的 8 倍数，总像素不超过 4194304");
        }
      }
      return g.wire.request(call, "/draw", input).json();
    }
    throw new IOException();
  }

  private volatile ExportTargets exports;
  private static final int PICK_FOLDER = 31, PICK_PROMPT_IMAGE=32, PICK_PROMPT_GUIDE=33;
  private Request promptPicking;
  private int promptPickId;
  private void promptPicker(int id,Request call,boolean image){
    afterRelease(id,call,()->{
      try{
        if(promptPicking!=null||picker!=null)throw new IllegalStateException();
        Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
          .setType(image?"image/*":"*/*");
        startActivityForResult(pick,image?PICK_PROMPT_IMAGE:PICK_PROMPT_GUIDE);
        promptPicking=call;promptPickId=id;
      }catch(RuntimeException e){calls.remove(id,call);respond(call,id,"无法打开文件选择器，请重试",null);}
    });
  }
  private Request picker;
  private int pickerId;

  private JSONObject storageInfo(String message) throws Exception {
    String tree=exports.current();
    JSONObject state=new JSONObject().put("custom",!tree.isEmpty()).put("message",message);
    try { return state.put("label",exports.label(tree)); }
    catch (RemoteError unavailable) {
      return state.put("label","所选文件夹不可用").put("warning",unavailable.getMessage());
    }
  }

  // Don't let Android snapshot the last pressed frame for an external Activity.
  // Wait for the released DOM to reach WebView and then the window's frame queue.
  private Runnable pendingLaunch;
  private volatile boolean paused;
  private void afterRelease(int id,Request call,Runnable launch) {
    runOnUiThread(()->{
      WebView source=view;
      if(pendingLaunch!=null || paused || !call.active() || isFinishing() || source==null) {
        calls.remove(id,call);
        respond(call,id,"操作未完成，请返回应用重试",null);
        return;
      }
      class Handoff implements Runnable {
        public void run(){
          if(pendingLaunch!=this)return;
          pendingLaunch=null;
          calls.remove(id,call);
          respond(call,id,"页面已切换，请重试",null);
        }
        boolean current(){
          if(pendingLaunch!=this)return false;
          if(!call.active() || view!=source || paused || isFinishing() || !source.isAttachedToWindow()){
            run();
            return false;
          }
          return true;
        }
        void ready(){
          if(!current())return;
          source.removeCallbacks(this);
          pendingLaunch=null;
          launch.run();
        }
      }
      Handoff handoff=new Handoff();
      pendingLaunch=handoff;
      source.postDelayed(handoff,3000); // Fail closed on a detached or unresponsive renderer.
      source.evaluateJavascript("window.releaseFeedback && window.releaseFeedback()",value->{
        if(!handoff.current())return;
        source.postVisualStateCallback(id,new WebView.VisualStateCallback(){
          public void onComplete(long token){
            if(!handoff.current())return;
            if(source.isHardwareAccelerated()){
              // A committed buffer may still be queued behind the pressed
              // frame. Submit a second draw on a later vsync, then yield
              // to the compositor before launching the external activity.
              source.getViewTreeObserver().registerFrameCommitCallback(()->source.postOnAnimation(()->{
                if(!handoff.current())return;
                source.getViewTreeObserver().registerFrameCommitCallback(
                    ()->source.postOnAnimation(handoff::ready));
                source.invalidate();
              }));
            } else {
              source.postOnAnimation(()->source.postOnAnimation(handoff::ready));
            }
            source.invalidate();
          }
        });
      });
    });
  }

  // Native-only actions: no URLs, intent extras, paths or URI grants supplied by the web UI.
  private void external(int id,Request call,String path) {
    boolean choose=path.equals("/storage/choose");
    afterRelease(id,call,() -> {
      try {
        if (!call.active() || call.session!=gallery || isFinishing()) return;
        if (choose) {
          if (picker!=null || promptPicking!=null) {
            respond(call,id,"正在选择文件夹",null);
            return;
          }
          startActivityForResult(ExportDocuments.choose(),PICK_FOLDER);
          picker=call;
          pickerId=id;
        } else {
          Intent intent = ExportDocuments.repository();
          if (path.equals("/releases")) intent.setData(Uri.parse(ExportTargets.PROJECT + "/releases"));
          startActivity(intent);
          respond(call,id,"",new JSONObject());
        }
      } catch (RuntimeException unavailable) {
        respond(call,id,choose?"无法打开系统文件夹选择器":"未找到可打开 GitHub 的浏览器",null);
      } finally {
        if (picker!=call) calls.remove(id,call);
      }
    });
  }

  @Override
  protected void onActivityResult(int code,int result,Intent data) {
    super.onActivityResult(code,result,data);
    if(code==PICK_PROMPT_IMAGE||code==PICK_PROMPT_GUIDE){
      Request call=promptPicking;int id=promptPickId;promptPicking=null;
      if(call==null)return;
      if(result!=RESULT_OK||data==null){calls.remove(id,call);respond(call,id,"",new JSONObject());return;}
      final Uri uri=data.getData();
      try{pool.execute(()->{
        try{call.check();if(!call.active())return;
          respond(call,id,"",promptApi.pick(uri,code==PICK_PROMPT_IMAGE,call));
        }catch(Exception e){respond(call,id,e instanceof RemoteError?e.getMessage():"无法读取所选文件",null);}
        finally{calls.remove(id,call);}
      });}catch(RejectedExecutionException e){calls.remove(id,call);}
      return;
    }
    if(code==94 && installPermission!=null){
      if(!getPackageManager().canRequestPackageInstalls())clearGrant();
      Request pending=installPermission;
      installPermission=null;
      calls.remove(permissionId,pending);
      try{respond(pending,permissionId,"",UpdateJob.settings(this));}
      catch(Exception e){respond(pending,permissionId,"无法确认安装权限，请重试",null);}
      return;
    }
    if (code!=PICK_FOLDER || picker==null) return;
    final Request call=picker;
    final int id=pickerId;
    picker=null;
    try {
      pool.execute(() -> {
        try {
          if (!call.active() || call.session!=gallery) return;
          boolean cancelled=result!=RESULT_OK;
          if (!cancelled) exports.change(ExportDocuments.result(data),call);
          respond(call,id,"",storageInfo(cancelled?"已取消，保存位置未改变":"保存位置已更新"));
        } catch (Exception failure) {
          respond(call,id,"未更改保存位置，请选择允许读写并可长期授权的文件夹",null);
        } finally {
          calls.remove(id,call);
        }
      });
    } catch (RejectedExecutionException closed) {
      calls.remove(id,call);
    }
  }

  private JSONObject save(Gallery.Image image, String stem, Call call) throws Exception {
    ExportTargets.Lease target=call instanceof Request ? ((Request)call).target : null;
    try (ExportTargets.Lease lease=target==null?exports.acquire():target) {
      return new JSONObject().put("message",lease.write(image,stem,call));
    }
  }
  @Override
  public void onBackPressed() {
    if(pendingLaunch!=null){pendingLaunch.run();return;}
    if (view == null) {
      finish();
      return;
    }
    view.evaluateJavascript(
        "!!(window.goBack && window.goBack())",
        r -> {
          if (!"true".equals(r)) moveTaskToBack(true);
        });
  }

  @Override
  public void onConfigurationChanged(Configuration next) {
    super.onConfigurationChanged(next);
    if (view != null) view.getSettings().setTextZoom(Math.round(100 * next.fontScale));
    js("window.dispatchEvent(new Event('appearance'))");
  }

  @Override
  public void onWindowFocusChanged(boolean focused) {
    super.onWindowFocusChanged(focused);
    if (!focused) js("window.releaseFeedback && window.releaseFeedback()");
  }

  @Override
  protected void onStart() {
    super.onStart();
    UpdateJob.activityStarted();
  }

  @Override
  protected void onStop() {
    super.onStop();
    UpdateJob.activityStopped(this);
  }

  @Override
  protected void onPause() {
    if(current.get()==this)current.clear();
    paused=true;
    if(offlineBatch!=null)offlineBatch.environmentChanged();
    if(pendingLaunch!=null)pendingLaunch.run();
    js("window.releaseFeedback && window.releaseFeedback()");
    super.onPause();
    if (view != null) view.onPause();
  }

  private boolean resumed;
  @Override
  protected void onResume() {
    super.onResume();
    paused=false;
    current=new java.lang.ref.WeakReference<>(this);
    if (view != null) view.onResume();
    if (resumed) js("window.dispatchEvent(new Event('foreground'))");
    resumed=true;
    js("window.dispatchEvent(new Event('appearance'))");
  }

  @Override
  protected void onDestroy() {
    if(promptApi!=null)promptApi.clearPhoto();
    destroyed = true;
    bulkNetworkObserved=false;
    if(bulkConnectivity!=null&&bulkCallback!=null)try{bulkConnectivity.unregisterNetworkCallback(bulkCallback);}catch(RuntimeException ignored){}
    if(offlineBatch!=null)offlineBatch.close();
    for (Call c : calls.values()) c.stopped = true;
    for (Call c : images) c.stopped = true;
    if (gallery != null) gallery.close(false);
    // Queued work must run its cancellation checks and release its snapshot.
    pool.shutdown();
    cached.shutdown();
    offlineControls.shutdown();
    details.shutdown();
    chatActions.shutdown();
    cancels.shutdown();
    if (view != null) {
      view.removeJavascriptInterface("Phone");
      if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
      view.destroy();
      view = null;
    }
    super.onDestroy();
  }
}

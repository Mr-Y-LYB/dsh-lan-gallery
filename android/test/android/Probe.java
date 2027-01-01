package cn.dsh.gallery.probe;

import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.provider.DocumentsContract;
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
                    + " React,!!document.querySelector('.lg-root'),!!document.querySelector('.welcome'),document.querySelectorAll('.lg-cell').length,document.getElementById('app')?.childElementCount,document.body.innerText.slice(0,300)]"));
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
    if("cold".equals(stage)){
      expect("document.querySelectorAll('.lg-cell').length===127","cold offline grid from old index");
      return;
    }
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
    capture(false,"pair dialog");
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
    eval("Array.from(document.querySelectorAll('nav button')).find(b=>b.innerText.trim()==='设备').click()");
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

  private void capture(boolean secure, String screen) throws Exception {
    Thread.sleep(700);
    runOnMainSync(()->check(((activity.getWindow().getAttributes().flags
        & WindowManager.LayoutParams.FLAG_SECURE)!=0)==secure,"flag: "+screen));
    Bitmap frame=getUiAutomation().takeScreenshot();
    boolean visible=false;
    if(frame!=null){
      for(int y=frame.getHeight()/4;y<frame.getHeight()*3/4;y+=15)
        for(int x=frame.getWidth()/4;x<frame.getWidth()*3/4;x+=15)
          if((frame.getPixel(x,y)&0xffffff)!=0) visible=true;
      frame.recycle();
    }
    check(visible!=secure,"screenshot: "+screen);
    note("PASS screenshot "+screen+" protected="+secure);
  }

  private static void setField(Object object,String name,Object value) throws Exception {
    Field f=object.getClass().getDeclaredField(name);
    f.setAccessible(true);
    f.set(object,value);
  }

  // Only the instrumented process sees the fake transport. Exercise the production
  // JS, dispatch, encryption, offline part cache, Android image decoder and storage.
  private final String photoId="1234567890abcdef1234567890abcdef";
  private byte[] original;
  private Object wire;
  private volatile String generatedTask;
  private volatile int requests,parts,polls,submittedCount;
  private final class Synthetic extends java.net.HttpURLConnection {
    ByteArrayOutputStream payload=new ByteArrayOutputStream();
    Synthetic() throws Exception {super(new java.net.URL("https://gallery.invalid/v1"));}
    public void connect(){}
    public void disconnect(){}
    public boolean usingProxy(){return false;}
    public int getResponseCode(){return 200;}
    public String getContentType(){return "application/octet-stream";}
    public OutputStream getOutputStream(){return payload;}
    public InputStream getInputStream() throws IOException {
      try {
        org.json.JSONObject req=new org.json.JSONObject(new String(
            (byte[])call(wire,"crypt","request",payload.toByteArray(),false),"UTF-8"));
        String path=req.getString("path"),type="application/json";
        int code=200;
        String text="{}";
        String img=android.util.Base64.encodeToString(original,android.util.Base64.NO_WRAP);
        if(path.equals("/feed")||path.equals("/list")){
          text="{\"items\":[{\"id\":\""+photoId+"\",\"bytes\":"+original.length+
              ",\"mtime\":1700000000}],\"tiles\":{\""+photoId+"\":\""+img+"\"}}";
          if("before".equals(stage)){
            org.json.JSONArray rows=new org.json.JSONArray();
            org.json.JSONObject tiles=new org.json.JSONObject();
            for(int i=0;i<127;i++){
              rows.put(new org.json.JSONObject().put("id",coldId(i)).put("mtime",1700000000-i).put("bytes",original.length));
              if(i>=4)tiles.put(coldId(i),img);
            }
            text=new org.json.JSONObject().put("items",rows).put("tiles",tiles).toString();
          }
        }else if(path.equals("/draw")){
          org.json.JSONObject input=req.getJSONObject("input");
          String op=input.getString("op");
          if(op.equals("ping")) text="{\"state\":\"online\",\"progress\":1}";
          else if(op.equals("submit")) {generatedTask=input.getString("task");submittedCount++;}
          else if(op.equals("status")&&generatedTask.equals(input.getString("task"))){
            switch(++polls){
              case 1: text="{\"state\":\"queued\",\"position\":2}";break;
              case 2: code=400;text="{\"error\":\"连接中断\"}";break;
              case 3: case 4: text="{\"state\":\"running\",\"phase\":\"steps\",\"value\":4,\"max\":8,\"eta\":9}";break;
              case 5: text="{\"state\":\"running\",\"phase\":\"saving\"}";break;
              case 7: code=400;text="{\"error\":\"工作流执行失败\"}";break;
              case 8: case 9: case 10: text="{\"state\":\"running\"}";break;
              default: text="{\"state\":\"done\",\"width\":60,\"height\":50,\"seed\":0,\"preview\":\""+img+"\"}";
            }
          }
          else if(op.equals("original") && generatedTask.equals(input.getString("task"))){
            type="image/png";
            requests++;
          }else throw new AssertionError("unexpected draw");
        }else if(path.startsWith("/part/")){
          type="image/png"; parts++;
        }else if(path.startsWith("/j/"))text="{\"prompt\":\"synthetic\"}";
        ByteArrayOutputStream reply=new ByteArrayOutputStream();
        reply.write(("{\"status\":"+code+",\"type\":\""+type+"\"}\n").getBytes("UTF-8"));
        reply.write(type.equals("image/png") ? original : text.getBytes("UTF-8"));
        return new ByteArrayInputStream((byte[])call(wire,"crypt","reply/"+req.getString("id"),reply.toByteArray(),true));
      }catch(Exception e){throw new IOException(e);}
    }
  }

  private void verifyFiles(String prefix,int expected) throws Exception {
    ContentResolver cr=getTargetContext().getContentResolver();
    Uri root=MediaStore.Downloads.EXTERNAL_CONTENT_URI;
    Set<String> names=new HashSet<>();
    try(Cursor c=cr.query(root,new String[]{"_id","_display_name","is_pending","mime_type","relative_path"},
        "_display_name LIKE ?",new String[]{prefix+"-%"},null)){
      check(c!=null && c.getCount()==expected,"published file count "+expected);
      while(c.moveToNext()){
        String name=c.getString(1);
        check(names.add(name) && name.endsWith(".png") && c.getInt(2)==0 &&
            "image/png".equals(c.getString(3)) && "Download/DSH Gallery/".equals(c.getString(4)),"download metadata");
        Uri row=ContentUris.withAppendedId(root,c.getLong(0));
        try(InputStream stream=cr.openInputStream(row)){
          byte[] bytes=new byte[original.length];
          new DataInputStream(stream).readFully(bytes);
          check(Arrays.equals(bytes,original) && stream.read()==-1,"original bytes");
          Bitmap decoded=android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.length);
          check(decoded!=null && decoded.getWidth()==60 && decoded.getHeight()==50,"decodable export");
          decoded.recycle();
        }finally{cr.delete(row,null,null);}
      }
    }
  }

  private void touch(long down, int action,int x,int y) {
    MotionEvent e=MotionEvent.obtain(down,SystemClock.uptimeMillis(),action,x,y,0);
    e.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    try{
      if(Build.VERSION.SDK_INT>=35)check(getUiAutomation().injectInputEvent(e,false),"touch injection");
      else sendPointerSync(e);
    }finally{e.recycle();}
  }

  private static int pixels(Bitmap first, Bitmap next, int[] box){
    int changed=0;
    for(int y=box[1]+4;y<box[3]-4;y+=2)
      for(int x=box[0]+10;x<box[2]-10;x+=2)
        if(first.getPixel(x,y)!=next.getPixel(x,y))changed++;
    return changed;
  }

  // Copy just the target row. Full display capture can turn a short tap into a
  // long press on a software renderer. Screen coordinates include window offsets.
  private Bitmap rowSurface(int[] box) throws Exception {
    int[] origin=new int[2];
    runOnMainSync(()->activity.getWindow().getDecorView().getLocationOnScreen(origin));
    android.graphics.Rect src=new android.graphics.Rect(box[0],box[1],box[2],box[3]);
    src.offset(-origin[0],-origin[1]);
    Bitmap out=Bitmap.createBitmap(src.width(),src.height(),Bitmap.Config.ARGB_8888);
    CountDownLatch copied=new CountDownLatch(1);
    int[] code={-1};
    PixelCopy.request(activity.getWindow(),src,out,status->{code[0]=status;copied.countDown();},
        new Handler(Looper.getMainLooper()));
    check(copied.await(2,TimeUnit.SECONDS)&&code[0]==PixelCopy.SUCCESS,"copy project row");
    return out;
  }

  private void projectHandoff() throws Exception {
    eval("if(!window.contactLog)for(const type of ['pointerdown','pointerup','click','contextmenu','pointercancel'])"+
        "document.addEventListener(type,e=>window.contactLog.push([type,!!e.target.closest('.project'),Math.round(e.timeStamp)]),true);window.contactLog=[];");
    eval("document.querySelector('.project').scrollIntoView({block:'center'})");
    Thread.sleep(850);
    org.json.JSONArray rect=new org.json.JSONArray(eval("(()=>{const b=document.querySelector('.project').getBoundingClientRect();"+
        "return [b.left,b.top,b.right,b.bottom,innerWidth]})()"));
    int[] origin=new int[2],box=new int[4],width=new int[1];
    runOnMainSync(()->{web.getLocationOnScreen(origin);width[0]=web.getWidth();});
    for(int i=0;i<4;i++)box[i]=origin[i%2]+(int)Math.round(rect.getDouble(i)*width[0]/rect.getDouble(4));
    int x=(box[2]+box[0])/2,y=(box[3]+box[1])/2;
    AtomicReference<Bitmap> transition=new AtomicReference<>();
    CountDownLatch intercepted=new CountDownLatch(1);
    ActivityMonitor monitor=new ActivityMonitor(){
      @Override public ActivityResult onStartActivity(Intent intent){
        if(!Intent.ACTION_VIEW.equals(intent.getAction()))return null;
        if("https://github.com/Mr-Y-LYB/dsh-lan-gallery".equals(intent.getDataString()) &&
            intent.getExtras()==null && intent.getClipData()==null){
          transition.set(getUiAutomation().takeScreenshot());
          intercepted.countDown();
        }
        return new ActivityResult(Activity.RESULT_CANCELED,null); // never contact an external browser
      }
    };
    addMonitor(monitor);
    try{
      Bitmap before=getUiAutomation().takeScreenshot();
      boolean crop=Build.VERSION.SDK_INT>=35;
      Bitmap idle=crop?rowSurface(box):before;
      int[] sample=crop?new int[]{0,0,idle.getWidth(),idle.getHeight()}:box;
      // A slow GPU readback must never extend a tap into the long-press menu.
      // Release on its own clock, independent of the instrumentation thread.
      long down=SystemClock.uptimeMillis();
      int held=0;
      touch(down,MotionEvent.ACTION_DOWN,x,y);
      FutureTask<Long> release=new FutureTask<>(()->{
        long elapsed=SystemClock.uptimeMillis()-down;
        if(crop&&elapsed<310)Thread.sleep(310-elapsed);
        long duration=SystemClock.uptimeMillis()-down;
        touch(down,MotionEvent.ACTION_UP,x,y);
        return duration;
      });
      if(crop)new Thread(release,"probe-release").start();
      try{
        Thread.sleep(crop?80:120);
        do{
          Bitmap pressed=crop?rowSurface(box):getUiAutomation().takeScreenshot();
          held=pixels(idle,pressed,sample);
          pressed.recycle();
          if(!crop || held>100)break;
          Thread.sleep(20);
        }while(SystemClock.uptimeMillis()-down<280);
      }finally{
        if(!crop)release.run();
      }
      long duration=release.get(2,TimeUnit.SECONDS);
      boolean launched=intercepted.await(8,TimeUnit.SECONDS);
      note("Project probe heldMs="+duration);
      note("Project diagnostic "+eval("[contactLog,document.querySelector('.project')?.getAttribute('aria-disabled'),document.querySelector('.preferences .feedback')?.textContent]")+" held="+held);
      check(launched,"project handoff");
      Bitmap frame=transition.get();
      int released=pixels(before,frame,box);
      note("Project row changed samples during press="+held+" at ACTION_VIEW="+released);
      check(held>100,"press not sampled");
      check(released==0,"pressed frame visible at handoff");
      if(idle!=before)idle.recycle();
      before.recycle();frame.recycle();
      expect("!document.querySelector('.lg-push') && document.querySelector('.project').getAttribute('aria-disabled')==='false'",
          "real touch release before external intent, no extras");
    }finally{removeMonitor(monitor);}
  }

  private void previewSettings() throws Exception {
    check("cn.dsh.gallery.preview".equals(getTargetContext().getPackageName()),"preview only");
    // Keep accessibility connected for the entire expansion. Separate shell
    // dumps attach a new service on every invocation.
    UiAutomation automation=getUiAutomation();
    open();
    eval("Array.from(document.querySelectorAll('nav button')).find(b=>b.innerText.trim()==='设备').click()");
    expect("document.querySelector('.updates-row')","preview device settings");
    eval("document.querySelector('.updates-row').click()");
    expect("document.querySelector('[aria-controls=updateOptions]')","preview update controls");
    eval("document.querySelector('[aria-controls=updateOptions]').click();request('/update/config').then(s=>window.autoSetting=s.auto)");
    expect("window.autoSetting===false","native automatic installation disabled");
    expect("(()=>{let b=document.querySelector('#updateOptions input[type=checkbox]');return b && !b.disabled && "+
        "b.getAttribute('aria-label')==='自动安装更新' && !b.checked && b.offsetHeight>=48})()",
        "preview automatic installation switch off");
    eval("document.querySelector('.auto-update').scrollIntoView({block:'center'})");
    boolean toggled=false;
    for(boolean checked:new boolean[]{false,true,false}){
      AccessibilityNodeInfo control=findAutomatic(automation,checked);
      check(control!=null,"no accessible "+(checked?"checked":"unchecked")+" preview switch");
      eval("window.autoSetting=null;request('/update/config').then(s=>window.autoSetting=s.auto)");
      expect("window.autoSetting==="+checked+" && document.querySelector('.auto-update').checked==="+checked,
          "accessible setting, actual checkbox and saved preference agree "+checked);
      if(checked||!toggled){
        check(control.performAction(AccessibilityNodeInfo.ACTION_CLICK),"activate automatic installation checkbox");
        toggled=true;
        expect("!document.querySelector('.auto-update').disabled && document.querySelector('.auto-update').checked==="+!checked,
            "accessible toggle "+!checked);
      }
    }
  }

  private AccessibilityNodeInfo findAutomatic(UiAutomation automation,boolean checked)throws Exception{
    for(int round=0;round<12;round++){
      if(round==6)eval("document.querySelector('.auto-update').focus()");
      Thread.sleep(300);
      AccessibilityNodeInfo root=automation.getRootInActiveWindow();
      if(root==null)continue;
      Deque<AccessibilityNodeInfo> pending=new ArrayDeque<>();
      pending.add(root);
      while(!pending.isEmpty()){
        AccessibilityNodeInfo n=pending.remove();
        if(String.valueOf(n.getText()).contains("自动安装更新") ||
            String.valueOf(n.getContentDescription()).contains("自动安装更新")){
          note("Switch class="+n.getClassName()+" clickable="+n.isClickable()+" visible="+n.isVisibleToUser()+" checkable="+n.isCheckable()+" checked="+n.isChecked()+" round="+round);
          if(n.isVisibleToUser() && n.isClickable() && n.isCheckable() && n.isChecked()==checked && n.isEnabled())return n;
        }
        for(int i=0;i<n.getChildCount();i++){
          AccessibilityNodeInfo child=n.getChild(i);
          if(child!=null)pending.add(child);
        }
      }
    }
    return null;
  }

  private boolean clickSystem(String label) throws Exception {
    for(int n=0;n<30;n++){
      Thread.sleep(250);
      AccessibilityNodeInfo root=getUiAutomation().getRootInActiveWindow();
      if(root==null || !String.valueOf(root.getPackageName()).endsWith(".documentsui"))continue;
      // AOSP uses upper case in some releases. Match the exact button, including styled text.
      Deque<AccessibilityNodeInfo> pending=new ArrayDeque<>();
      pending.add(root);
      while(!pending.isEmpty()){
        AccessibilityNodeInfo button=pending.remove();
        for(int i=0;i<button.getChildCount();i++){
          AccessibilityNodeInfo child=button.getChild(i);
          if(child!=null)pending.add(child);
        }
        if(!label.equalsIgnoreCase(String.valueOf(button.getText()).trim()))continue;
        while(button!=null&&!button.isClickable())button=button.getParent();
        if(button!=null&&button.isEnabled()&&button.performAction(AccessibilityNodeInfo.ACTION_CLICK)){
          note("PASS DocumentsUI "+label);
          return true;
        }
      }
    }
    return false;
  }

  // Only the ephemeral Actions device creates this folder. Suggest it with the official
  // picker extra so the test does not depend on the OEM's initial location or folder sorting.
  private void customFolder() throws Exception {
    ContentResolver resolver=getTargetContext().getContentResolver();
    ContentValues row=new ContentValues();
    row.put("_display_name","sample.png");
    row.put("mime_type","image/png");
    row.put("relative_path","Pictures/DSHProbe");
    Uri sample=resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,row);
    try(OutputStream stream=resolver.openOutputStream(sample)){stream.write(original);}
    ActivityMonitor monitor=new ActivityMonitor(){
      @Override public ActivityResult onStartActivity(Intent intent){
        if(Intent.ACTION_OPEN_DOCUMENT_TREE.equals(intent.getAction()))
          intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI,DocumentsContract.buildDocumentUri(
              "com.android.externalstorage.documents","primary:Pictures/DSHProbe"));
        return null;
      }
    };
    addMonitor(monitor);
    try{
      eval("window.picked=null;request('/storage/choose').then(v=>window.picked=v).catch(()=>window.picked={})");
      Thread.sleep(1100);
      AccessibilityNodeInfo root=getUiAutomation().getRootInActiveWindow();
      if(root==null || root.findAccessibilityNodeInfosByText("DSHProbe").isEmpty())
        check(clickSystem("Pictures") && clickSystem("DSHProbe"),"open synthetic folder");
      check(clickSystem("Use this folder"),"system folder action");
      check(clickSystem("Allow"),"system folder confirmation");
      expect("window.picked && picked.custom && !picked.warning && picked.label==='DSHProbe'","system SAF grant");
    }finally{
      removeMonitor(monitor);
      resolver.delete(sample,null,null);
    }
    UriPermission perm=resolver.getPersistedUriPermissions().get(0);
    check(perm.isReadPermission()&&perm.isWritePermission(),"persisted RW grant");
    Uri tree=perm.getUri();
    eval("document.querySelector('.result button').click()");
    expect("document.querySelector('.note')?.innerText.includes('已保存至 DSHProbe')","result saved to SAF");
    Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree));
    boolean found=false;
    try(Cursor c=resolver.query(children,new String[]{"document_id","_display_name"},null,null,null)){
      while(c!=null&&c.moveToNext()){
        if(!c.getString(1).startsWith("Comfy-"+generatedTask+"-"))continue;
        Uri file=DocumentsContract.buildDocumentUriUsingTree(tree,c.getString(0));
        try(InputStream in=resolver.openInputStream(file)){
          byte[] data=new byte[original.length];
          new DataInputStream(in).readFully(data);
          check(in.read()==-1 && Arrays.equals(data,original),"SAF bytes");
          found=true;
        }finally{DocumentsContract.deleteDocument(resolver,file);}
      }
    }
    check(found,"SAF output missing");
    resolver.releasePersistableUriPermission(tree,Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
    eval("document.querySelector('.result button').click()");
    expect("document.querySelector('.note')?.innerText.includes('授权已失效')","revoked SAF grant");
    verifyFiles("Comfy-"+generatedTask,0);
    eval("request('/storage/default').then(v=>window.resetFolder=!v.custom)");
    expect("window.resetFolder","reset folder");
    note("PASS system SAF, persisted RW permission, exact image, revoke, no silent fallback");
  }

  private Object fixture(byte[] ephemeral,File base) throws Exception {
    Bitmap bitmap=Bitmap.createBitmap(60,50,Bitmap.Config.ARGB_8888);
    bitmap.eraseColor(0xff22a88a);
    ByteArrayOutputStream out=new ByteArrayOutputStream();
    bitmap.compress(Bitmap.CompressFormat.PNG,100,out);
    original=out.toByteArray();
    Class<?> transport=Class.forName("cn.dsh.gallery.Wire$Transport");
    Object fake=Proxy.newProxyInstance(transport.getClassLoader(),new Class<?>[]{transport},
        (obj,method,args)->new Synthetic());
    Constructor<?> ctor=Class.forName("cn.dsh.gallery.Wire").getDeclaredConstructor(byte[].class,transport);
    ctor.setAccessible(true);

    wire=ctor.newInstance(ephemeral,fake);
    setField(wire,"address","https://gallery.invalid");
    setField(wire,"checked",System.currentTimeMillis());
    Constructor<?> gallery=Class.forName("cn.dsh.gallery.Gallery").getDeclaredConstructor(wire.getClass(),File.class);
    gallery.setAccessible(true);
    return gallery.newInstance(wire,base);
  }

  // Seed the previous release with authenticated parts returned by the synthetic PC.
  // The first two images have no thumbnail; the next two have missing/corrupt data.
  private static String coldId(int i){return String.format(Locale.ROOT,"%032x",i+1);}
  private void seedCold(byte[] key) throws Exception {
    File base=getTargetContext().getNoBackupFilesDir();
    Object g=fixture(key,new File(base,"images"));
    java.nio.file.Files.write(new File(base,"expected.png").toPath(),original);
    Constructor<?> ctor=Class.forName("cn.dsh.gallery.Wire$Call").getDeclaredConstructor();
    ctor.setAccessible(true);
    Object req=ctor.newInstance();
    call(g,"fetch",req,"/feed");
    Class<?> progress=Class.forName("cn.dsh.gallery.Gallery$Progress");
    Object sink=Proxy.newProxyInstance(progress.getClassLoader(),new Class<?>[]{progress},(a,b,c)->null);
    for(int i=0;i<4;i++)call(g,"prepare",req,coldId(i),sink);
    check(parts==4,"synthetic computer downloads");
    check(((File)call(g,"file",coldId(2)+"/0")).delete(),"inject missing part");
    File corrupt=(File)call(g,"file",coldId(3)+"/0");
    byte[] data=java.nio.file.Files.readAllBytes(corrupt.toPath());
    data[32]^=1;
    java.nio.file.Files.write(corrupt.toPath(),data);
    check(!((File)call(g,"file",coldId(0)+".jpg")).exists(),"unexpected tile");
    note("PASS old app downloaded encrypted originals; 123 ordinary tiles, missing and corrupt parts");
  }

  private void cold() throws Exception {
    File base=getTargetContext().getNoBackupFilesDir();
    original=java.nio.file.Files.readAllBytes(new File(base,"expected.png").toPath());
    expect("Array.from(document.querySelectorAll('.lg-cell')).slice(0,2).every(b=>b.querySelector('img')?.naturalWidth>0 && b.innerText.includes('✓'))","offline originals rendered with no matching tile");
    expect("document.querySelector('.filters button:last-child').innerText.includes('2')","missing part and corrupted ciphertext excluded");
    eval("document.querySelector('.filters button:last-child').click()");
    expect("document.querySelectorAll('.lg-cell').length===2","offline-only filter");
    eval("document.querySelector('.lg-cell').click()");
    expect("document.querySelector('.lg-stage img')?.alt.includes('原图')","first cached original");
    eval("document.querySelector('button[aria-label=下一张]').click()");
    expect("document.querySelector('.lg-idx')?.innerText.includes('2 / 2') && document.querySelector('.lg-stage img')?.alt.includes('原图')","offline next");
    eval("document.querySelector('button[aria-label=放大]').click()");
    expect("document.querySelector('button[aria-label=适应屏幕]')","offline zoom");
    eval("document.querySelector('button[aria-label=保存原图]').click()");
    expect("document.querySelector('.lg-view').innerText.includes('已保存至')","offline export");
    verifyFiles("Gallery-"+coldId(1),1);
    Field f=activity.getClass().getDeclaredField("gallery");f.setAccessible(true);
    Object g=f.get(activity);
    File tile=(File)call(g,"file",coldId(0)+".jpg");
    byte[] raw=java.nio.file.Files.readAllBytes(tile.toPath());
    check(raw.length<=65564 && android.graphics.BitmapFactory.decodeByteArray(raw,0,raw.length)==null,"encrypted at rest");
    byte[] clear=(byte[])call(g,"load",coldId(0)+".jpg");
    check(clear.length<=65536 && android.graphics.BitmapFactory.decodeByteArray(clear,0,clear.length)!=null,"local tile bytes");
    note("PASS cold cache after upgrade, encrypted local tile, offline zoom, navigation, original bytes");
  }

  private void saveFromUi() throws Exception {
    runOnMainSync(()->activity.onBackPressed());
    expect("document.querySelector('.welcome').offsetWidth>0","home");
    eval("document.querySelector('.welcome button').click()");
    expect("document.querySelector('input[type=password]')","pairing");
    capture(false,"pairing");
    eval("window.goBack()");
    expect("!document.querySelector('[role=dialog]')","pairing closed");
    byte[] ephemeral=new byte[16];new SecureRandom().nextBytes(ephemeral);
    setField(activity,"gallery",fixture(ephemeral,getTargetContext().getCacheDir()));
    eval("window.dispatchEvent(new Event('focus'))");
    expect("document.querySelector('.lg-cell')","synthetic encrypted feed");
    capture(false,"paired gallery");
    eval("document.querySelectorAll('nav button')[1].click()");
    expect("document.querySelector('.studio textarea')","studio prompt");
    eval("(()=>{const t=document.querySelector('.studio textarea');"+
        "Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'synthetic');"+
        "t.dispatchEvent(new Event('input',{bubbles:true}));})()");
    expect("Array.from(document.querySelectorAll('.studio button')).some(b=>b.innerText.includes('开始生成')&&!b.disabled)","ready to generate");
    eval("Array.from(document.querySelectorAll('.studio button')).find(b=>b.innerText.includes('开始生成')).click()");
    expect("document.querySelector('.job-track')?.innerText.includes('正在恢复')","status reconnect");
    expect("document.querySelector('.job-track')?.innerText.includes('约剩 9 秒') && document.querySelector('[role=progressbar]').getAttribute('aria-valuenow')==='4'","node progress and ETA");
    expect("document.querySelector('.result img')","generation result");
    check(submittedCount==1,"no resubmit on reconnect");
    capture(false,"generation result");
    for(int i=1;i<=2;i++){
      eval("document.querySelector('.result button').click()");
      Thread.sleep(850);
      expect("document.querySelector('.note').innerText.includes('已保存至') && !document.querySelector('.result button').disabled",
          "result card saved from UI");
      check(requests==i,"exactly one original request per save");
    }
    verifyFiles("Comfy-"+generatedTask,2);
    note("PASS generated originals, duplicate names, correct MediaStore path, MIME, decoded pixels and bytes");
    customFolder();
    String start="Array.from(document.querySelectorAll('.studio button')).find(b=>b.innerText.includes('开始生成')).click()";
    eval(start);
    expect("document.querySelector('.note')?.innerText.includes('工作流执行失败') && !document.querySelector('.job-track')","failed job clears progress");
    eval(start);
    expect("document.querySelector('.job-track')?.innerText.includes('正在生成')","unknown progress");
    eval("document.querySelector('.job-track button').click()");
    expect("document.querySelector('.note')?.innerText.includes('已停止等待') && !document.querySelector('.job-track')","stop waiting");
    eval("Array.from(document.querySelectorAll('.studio button')).find(b=>b.innerText.includes('重试同一任务')).click()");
    expect("document.querySelector('.result img')","resume polling");
    check(submittedCount==3,"retry must not submit accepted task");
    eval("document.querySelectorAll('nav button')[0].click()");
    expect("document.querySelector('.lg-cell').offsetWidth>0","return to gallery");
    eval("document.querySelector('.lg-cell').click()");
    expect("document.querySelector('.lg-stage img').alt.includes('原图')","cached full image");
    capture(true,"detail");
    runOnMainSync(()->activity.moveTaskToBack(true));
    Thread.sleep(700);
    Intent resume=getTargetContext().getPackageManager().getLaunchIntentForPackage(getTargetContext().getPackageName());
    resume.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    getTargetContext().startActivity(resume);
    Thread.sleep(900);
    expect("!document.hidden && document.querySelector('.lg-view')","resumed viewer");
    capture(true,"after resume");
    eval("document.querySelector('.lg-stage').click()");
    expect("document.querySelector('.lg-view.immersive')","fullscreen");
    capture(true,"fullscreen");
    runOnMainSync(()->activity.onBackPressed());
    expect("!document.querySelector('.lg-view.immersive')","back to detail");
    eval("document.querySelector('button[aria-label=\"生成参数\"]').click()");
    expect("document.querySelector('.lg-info')","metadata");
    capture(true,"parameters");
    runOnMainSync(()->activity.onBackPressed());
    expect("!document.querySelector('.lg-info')","close parameters");
    eval("document.querySelector('button[aria-label=\"保存原图\"]').click()");
    expect("document.querySelector('.lg-view').innerText.includes('已保存至')","gallery export");
    check(parts==1,"offline export reused original");
    verifyFiles("Gallery-"+photoId,1);
    note("PASS cached gallery original, single part fetched, byte-identical export");
    runOnMainSync(()->activity.onBackPressed());
    expect("!document.querySelector('.lg-view')","close viewer");
    capture(false,"back to gallery");
    runOnMainSync(()->activity.finish());
    waitForIdleSync();
    open();
    capture(false,"fresh Activity");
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
      if("preview-settings".equals(stage)){
        previewSettings();
        result.putString("stream","\nPASS accessible automatic install switch is off\n");
        finish(Activity.RESULT_OK,result);
        return;
      }
      if("cold".equals(stage)){
        File base=getTargetContext().getNoBackupFilesDir(),pair=new File(base,"pair");
        java.nio.file.Files.copy(new File(base,"synthetic-upgrade").toPath(),pair.toPath());
        try{open();cold();}finally{check(pair.delete(),"clear synthetic pairing");}
        result.putString("stream","\\nPASS upgrade cold\\n");
        finish(Activity.RESULT_OK,result);
        return;
      }
      note("Opening real launcher");
      open();
      if(stage!=null && stage.equals("chat-cold")){
        eval("request('/prompt/chat-list').then(r=>window.coldChatIndex=r)");
        expect("window.coldChatIndex?.sessions?.length===1","encrypted chat survives process restart");
        eval("request('/prompt/chat-open',{data:{session:window.coldChatIndex.sessions[0].id}}).then(r=>window.coldChat=r)");
        expect("window.coldChat?.messages?.length===2 && window.coldChat.messages[1].text==='fixture assistant answer' && !('image' in window.coldChat.messages[0])","native history readback after restart with no raw attachment");
        eval("request('/prompt/chat-delete',{data:{session:window.coldChat.id}}).then(r=>window.coldChatDeleted=r)");
        expect("window.coldChatDeleted?.sessions?.length===0","explicit chat deletion");
        result.putString("stream","\nPASS upgrade chat-cold\n");finish(Activity.RESULT_OK,result);return;
      }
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
          eval("request('/prompt/save',{data:{url:'https://fixture.invalid/v1',model:'fixture-vision',key:'fixture-api-key-123456',guide:'fixture-guide-text'}}).then(r=>window.preUpgradePrompt=r)");
          expect("window.preUpgradePrompt?.configured===true && !('key' in window.preUpgradePrompt)","saved API configuration on previous APK");
          seedCold(synthetic);
          Thread.sleep(1800);
        } else {
          check(stage.equals("after"), "unknown stage");
          byte[] blob = java.nio.file.Files.readAllBytes(f.toPath());
          check(Arrays.equals(synthetic, (byte[])call(activity, "wrap", blob, false)), "keystore retained");
          expect("localStorage.getItem('upgrade-test')==='stored'", "WebView state retained");
          // Read the existing previous-version encrypted config after upgrading and restarting.
          eval("request('/prompt/config').then(r=>window.promptSaved=r)");
          expect("window.promptSaved?.configured===true && !('key' in window.promptSaved) && window.promptSaved.url.endsWith('/chat/completions')","previous API configuration retained without key echo");
          File protectedConfig=new File(getTargetContext().getNoBackupFilesDir(),"prompt-api.enc");
          check(protectedConfig.isFile(),"encrypted API config file");
          String stored=new String(java.nio.file.Files.readAllBytes(protectedConfig.toPath()),"ISO-8859-1");
          check(!stored.contains("fixture-api-key-123456")&&!stored.contains("fixture-guide-text"),"no clear API key or guide in private file");
          eval("request('/prompt/config').then(r=>window.promptReload=r)");
          expect("window.promptReload?.guide==='fixture-guide-text' && !('key' in window.promptReload)","Keystore decrypt and native readback");
          eval("request('/prompt/save',{data:{url:'https://other.invalid/v1',model:'fixture-vision',key:'',guide:'fixture-guide-text'}}).catch(e=>window.hostRejected=e.message)");
          expect("window.hostRejected?.includes('重新输入')","key is never implicitly reused for a different endpoint");
          eval("request('/prompt/chat-new',{data:{guide:false,style:'general'}}).then(r=>window.nativeChat=r)");
          expect("window.nativeChat?.id && window.nativeChat.messages.length===0","new encrypted local chat via real WebView bridge");
          Field pf=activity.getClass().getDeclaredField("promptApi");pf.setAccessible(true);Object api=pf.get(activity);
          org.json.JSONArray chats=(org.json.JSONArray)call(api,"chats");
          org.json.JSONObject chat=chats.getJSONObject(0);
          chat.put("title","fixture chat title");
          chat.getJSONArray("messages").put(new org.json.JSONObject().put("role","user").put("text","fixture private prompt").put("image","AQID"))
            .put(new org.json.JSONObject().put("role","assistant").put("text","fixture assistant answer"));
          call(api,"saveChats",chats);
          File protectedChat=new File(getTargetContext().getNoBackupFilesDir(),"prompt-chat.enc");
          String chatBytes=new String(java.nio.file.Files.readAllBytes(protectedChat.toPath()),"ISO-8859-1");
          check(!chatBytes.contains("fixture private prompt")&&!chatBytes.contains("fixture assistant answer")&&!chatBytes.contains("AQID"),"encrypted message and image history");
          eval("request('/prompt/chat-open',{data:{session:window.nativeChat.id}}).then(r=>window.nativeChatRead=r)");
          expect("window.nativeChatRead?.messages?.length===2 && window.nativeChatRead.messages[0].hasImage && !('image' in window.nativeChatRead.messages[0])","chat history exposes text and attachment marker only");
          eval("request('/prompt/reset').then(r=>window.promptReset=r)");
          expect("window.promptReset?.configured===false","clear encrypted API config");
          check(!protectedConfig.exists(),"API private config removed");

          eval("Array.from(document.querySelectorAll('nav button')).find(b=>b.innerText.trim()==='设备').click()");
          expect("document.querySelector('.updates-row')", "device settings");
          eval("document.querySelector('.updates-row').click()");
          expect("document.querySelector('.updates .check-now')", "update controls");
          expect("/^v[0-9]+[.][0-9]+[.][0-9]+(?:[.][0-9]+)?$/.test(document.querySelector('.build-line small').textContent)",
              "public version in the update panel");
          capture(false,"updates");
          runOnMainSync(() -> activity.onBackPressed());
          expect("!document.querySelector('.updates')", "back dismisses update panel");
          capture(false,"device");
          for(int cycle=0;cycle<4;cycle++)projectHandoff();
          saveFromUi();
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

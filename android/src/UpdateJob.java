package cn.dsh.gallery;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.content.pm.*;
import android.os.*;
import java.io.*;
import java.net.URL;
import java.util.concurrent.*;
import org.json.JSONObject;

/** Periodic public version checks. No access to the paired service or its credentials. */
public final class UpdateJob extends JobService {
  private static final int PERIODIC=501, NOW=502, NOTICE=503;
  private static final String CHANNEL="versions";
  private static final ExecutorService WORK=Executors.newSingleThreadExecutor();
  private final ConcurrentMap<Integer,Wire.Call> running=new ConcurrentHashMap<>();
  // An opt-in background update must not replace a package while the owner is
  // using its visible Activity. Use a separate short commit gate, not the
  // long-running install lock (never block the UI on a download).
  private static final Object FOREGROUND_GATE=new Object();
  private static volatile boolean activityVisible;
  static void activityStarted(){synchronized(FOREGROUND_GATE){activityVisible=true;}}
  static void activityStopped(Context c){
    synchronized(FOREGROUND_GATE){activityVisible=false;}
    if(allowed(c)&&prefs(c).getBoolean("deferred",false))schedule(c,true);
  }
  static void requestAutomatic(Context c){
    if(!allowed(c))return;
    if(!deferWhileVisible(c))schedule(c,true);
  }
  private static boolean deferWhileVisible(Context c){
    if(!activityVisible)return false;
    prefs(c).edit().putBoolean("deferred",true).apply();
    return true;
  }

  static final Wire.Transport HTTPS=url ->
      (javax.net.ssl.HttpsURLConnection) new URL(url).openConnection();

  static SharedPreferences prefs(Context c) {
    return c.getSharedPreferences("updates",Context.MODE_PRIVATE);
  }

  static boolean allowed(Context c) {
    return prefs(c).getBoolean("auto",false) && c.getPackageManager().canRequestPackageInstalls();
  }

  private static final class ScheduleResult {
    final boolean registered;
    final String reason;
    ScheduleResult(boolean registered,String reason){this.registered=registered;this.reason=reason;}
  }
  static boolean schedule(Context c,boolean now) {
    return scheduleResult(c,now).registered;
  }
  private static ScheduleResult scheduleResult(Context c,boolean now) {
    try {
      JobScheduler jobs=c.getSystemService(JobScheduler.class);
      int id=now?NOW:PERIODIC;
      if(jobs==null)return new ScheduleResult(false,"系统任务服务不可用");
      if (jobs.getPendingJob(id)!=null) return new ScheduleResult(true,"");
      JobInfo.Builder b=new JobInfo.Builder(id,new ComponentName(c,UpdateJob.class))
          .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
      if (!now) b.setPersisted(true).setPeriodic(6*60*60*1000L);
      else b.setMinimumLatency(10000);
      boolean ok=jobs.schedule(b.build())==JobScheduler.RESULT_SUCCESS;
      return new ScheduleResult(ok,ok?"":"系统拒绝排入后台任务");
    } catch(SecurityException denied) {
      return new ScheduleResult(false,"系统拒绝联网任务权限，请更新应用或检查后台限制");
    } catch(RuntimeException unavailable) {
      return new ScheduleResult(false,"系统暂未接受后台任务，请稍后重试");
    }
  }

  static boolean notifyEnabled(Context c) {
    NotificationManager manager=c.getSystemService(NotificationManager.class);
    NotificationChannel channel=manager.getNotificationChannel(CHANNEL);
    return manager.areNotificationsEnabled() &&
        (channel==null || channel.getImportance()!=NotificationManager.IMPORTANCE_NONE);
  }

  static void disable(Context c) {
    SharedPreferences settings=prefs(c);
    settings.edit().putBoolean("auto",false).remove("deferred").apply();
    c.getSystemService(JobScheduler.class).cancel(NOW);
    if (!settings.getBoolean("manual",false) && settings.getBoolean("waiting",false)) {
      PackageInstaller installer=c.getPackageManager().getPackageInstaller();
      for (PackageInstaller.SessionInfo s:installer.getMySessions()) {
        if (c.getPackageName().equals(s.getAppPackageName())) {
          try {installer.abandonSession(s.getSessionId());} catch(RuntimeException ignored) {}
        }
      }
      settings.edit().remove("waiting").remove("status").apply();
      c.getSystemService(NotificationManager.class).cancel(NOTICE);
    }
  }

  static JSONObject settings(Context c) throws Exception {
    ScheduleResult schedule=scheduleResult(c,false);
    return new JSONObject().put("auto",prefs(c).getBoolean("auto",false))
        .put("allowed",c.getPackageManager().canRequestPackageInstalls())
        .put("restricted",c.getSystemService(ActivityManager.class).isBackgroundRestricted())
        .put("notify",notifyEnabled(c)).put("scheduled",schedule.registered).put("scheduleReason",schedule.reason)
        .put("message",prefs(c).getString("status",""));
  }

  private static final Updates.Freshness freshness=new Updates.Freshness();
  static JSONObject lookup(Context c,Wire.Call call,boolean manual) throws Exception {
    PackageInfo mine=c.getPackageManager().getPackageInfo(c.getPackageName(),0);
    long build=mine.getLongVersionCode();
    JSONObject info=Updates.check(call,build,HTTPS,manual||freshness.due(build,SystemClock.elapsedRealtime()));
    call.check();
    freshness.record(build,SystemClock.elapsedRealtime(),info);
    if (info.optBoolean("rawCurrent") && !prefs(c).getBoolean("waiting",false)) {
      prefs(c).edit().remove("status").remove("deferred").apply();
      c.getSystemService(NotificationManager.class).cancel(NOTICE);
    }
    return info;
  }

  @Override public boolean onStartJob(JobParameters params) {
    Wire.Call call=new Wire.Call();
    int id=params.getJobId();
    running.put(id,call);
    WORK.execute(()->{
      try {
        call.check();
        JSONObject info=lookup(this,call,false);
        call.check();
        if ("new".equals(info.getString("state"))) {
          long code=info.getLong("code");
          if (allowed(this)) {
            if(deferWhileVisible(this)){report(this,"发现新版，退出应用后自动更新，也可在应用内立即更新",null);return;}
            try { install(this,info,call,false); }
            catch(Exception failure) {
              if (!call.stopped) report(this,"未能下载或验证更新，请到版本与更新查看发布页",null);
            }
          } else if (id==PERIODIC) report(this,"发现新版 Dshgallery，点击查看",null);
        }
      } catch(Exception offline) { /* The next periodic run or foreground entry retries. */ }
      finally {
        new Handler(getMainLooper()).post(()->{
          if (running.remove(id,call)) jobFinished(params,false);
        });
      }
    });
    return true;
  }

  @Override public boolean onStopJob(JobParameters params) {
    Wire.Call call=running.remove(params.getJobId());
    if (call!=null) {
      call.stopped=true;
      new Thread(call::stop).start();
    }
    return false;
  }

  private static boolean permitted(Context app,boolean manual) {
    return manual ? app.getPackageManager().canRequestPackageInstalls() : allowed(app);
  }

  static synchronized void install(Context app,JSONObject info,Wire.Call call,boolean manual) throws Exception {
    install(app,info,call,manual,(a,b,c,d,e)->{});
  }
  static synchronized void install(Context app,JSONObject info,Wire.Call call,boolean manual,Updates.Progress progress) throws Exception {
    PackageManager pm=app.getPackageManager();
    PackageInstaller installer=pm.getPackageInstaller();
    long code=info.getLong("code");
    call.check();
    if(!permitted(app,manual))throw new Wire.RemoteError("请先允许安装此来源的应用");
    if(!manual && prefs(app).getBoolean("manual",false) && prefs(app).getInt("session",-1)>=0 &&
        installer.getSessionInfo(prefs(app).getInt("session",-1))!=null) return;
    for (PackageInstaller.SessionInfo pending:installer.getMySessions()) {
      if (!app.getPackageName().equals(pending.getAppPackageName())) continue;
      if (pending.isSealed()) {
        if(!prefs(app).getBoolean("waiting",false)){
          if(manual)throw new Wire.RemoteError("更新已提交，请稍候查看系统安装提示");
          return;
        }
        if(!manual) {
          for (android.service.notification.StatusBarNotification n :
                app.getSystemService(NotificationManager.class).getActiveNotifications())
            if(n.getId()==NOTICE)return;
        }
        // A user explicitly retrying can replace an unconfirmed session.
        app.getSystemService(NotificationManager.class).cancel(NOTICE);
      }
      installer.abandonSession(pending.getSessionId());
    }
    File apk=new File(app.getCacheDir(),"pending-update.apk");
    try {
      Updates.download(call,info,HTTPS,apk,progress);
      call.check();
      PackageInfo local=pm.getPackageInfo(app.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
      PackageInfo next=pm.getPackageArchiveInfo(apk.getPath(),PackageManager.GET_SIGNING_CERTIFICATES);
      if (next==null || next.signingInfo==null || local.signingInfo==null
          || !Updates.accepts(app.getPackageName(),local.getLongVersionCode(),
              local.signingInfo.getApkContentsSigners(),next.packageName,next.getLongVersionCode(),
              next.signingInfo.getApkContentsSigners(),code))
        throw new Wire.RemoteError("安装包签名、版本或应用身份不符，已停止安装");
      if (!permitted(app,manual))throw new Wire.RemoteError("安装授权已失效，请重新授权");
      if(!manual&&deferWhileVisible(app))return;
      progress.changed("","installing",apk.length(),apk.length(),0);
      PackageInstaller.SessionParams params=new PackageInstaller.SessionParams(
          PackageInstaller.SessionParams.MODE_FULL_INSTALL);
      params.setAppPackageName(app.getPackageName());
      params.setSize(apk.length());
      if (!manual && Build.VERSION.SDK_INT>=31)
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
      int id=installer.createSession(params);
      try (PackageInstaller.Session session=installer.openSession(id)) {
        try (InputStream in=new FileInputStream(apk);
             OutputStream out=session.openWrite("base.apk",0,apk.length())) {
          byte[] buf=new byte[32768];
          for (int n; (n=in.read(buf))!=-1;) {call.check();out.write(buf,0,n);}
          session.fsync(out);
        }
        call.check();
        if (!permitted(app,manual)) throw new IOException();
        Intent result=new Intent(app,Result.class).setAction(app.getPackageName()+".UPDATE_RESULT");
        int flags=PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT>=31?PendingIntent.FLAG_MUTABLE:0);
        synchronized(FOREGROUND_GATE){
          if(!manual&&deferWhileVisible(app)){installer.abandonSession(id);return;}
          prefs(app).edit().remove("waiting").remove("status").remove("deferred").putBoolean("manual",manual)
              .putInt("session",id).apply();
          session.commit(PendingIntent.getBroadcast(app,id,result,flags).getIntentSender());
        }
      } catch(Exception e) {
        installer.abandonSession(id);
        throw e;
      }
    } finally {apk.delete();}
  }

  static void report(Context c,String text,Intent confirm) {
    prefs(c).edit().putString("status",text).apply();
    if (!notifyEnabled(c)) return;
    try {
      NotificationManager nm=c.getSystemService(NotificationManager.class);
      nm.createNotificationChannel(new NotificationChannel(CHANNEL,"版本与更新",NotificationManager.IMPORTANCE_DEFAULT));
      Intent target=confirm!=null ? confirm : new Intent(c,MainActivity.class);
      PendingIntent tap=PendingIntent.getActivity(c,NOTICE,target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
          PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
      nm.notify(NOTICE,new Notification.Builder(c,CHANNEL).setSmallIcon(c.getApplicationInfo().icon)
          .setContentTitle("Dshgallery · 版本更新").setContentText(text).setContentIntent(tap)
          .setOnlyAlertOnce(true).setAutoCancel(true).build());
    } catch(RuntimeException unavailable) { /* Foreground checks still work. */ }
  }

  public static final class Result extends BroadcastReceiver {
    @Override public void onReceive(Context c,Intent intent) {
      int session=intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-1);
      if(session<0 || prefs(c).getInt("session",-1)!=session)return;
      boolean manual=prefs(c).getBoolean("manual",false);
      MainActivity foreground=MainActivity.current.get();
      int status=intent.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
      if (status==PackageInstaller.STATUS_PENDING_USER_ACTION) {
        Intent confirm=intent.getParcelableExtra(Intent.EXTRA_INTENT);
        if (confirm!=null && permitted(c,manual) && manual && foreground!=null) {
          prefs(c).edit().putBoolean("waiting",true).apply();
          if(foreground.confirmInstall(confirm))return;
        }
        if (confirm!=null && permitted(c,manual) && notifyEnabled(c)) {
          prefs(c).edit().putBoolean("waiting",true).apply();
          report(c,"更新已验证，点此在系统中确认安装",confirm);
        } else {
          int id=intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-1);
          try {c.getPackageManager().getPackageInstaller().abandonSession(id);}
          catch(RuntimeException ignored) {}
          prefs(c).edit().remove("session").remove("waiting").apply();
          report(c,manual?"请保持应用在前台并重试安装":"后台安装需要通知确认，也可以在应用内立即更新",null);
          if(foreground!=null)foreground.installChanged();
        }
        return;
      }
      prefs(c).edit().remove("session").remove("waiting").remove("manual").apply();
      if (status==PackageInstaller.STATUS_SUCCESS) {
        prefs(c).edit().remove("status").apply();
        c.getSystemService(NotificationManager.class).cancel(NOTICE);
      } else {
        String message=status==PackageInstaller.STATUS_FAILURE_ABORTED?"已取消安装，可重新尝试":
            status==PackageInstaller.STATUS_FAILURE_STORAGE?"空间不足，请清理后重试":
            status==PackageInstaller.STATUS_FAILURE_BLOCKED?"系统阻止了安装，请检查安装权限":
            "系统未完成安装，请重试";
        if(manual)prefs(c).edit().putString("status",message).apply();
        else report(c,message,null);
      }
      if(foreground!=null)foreground.installChanged();
    }
  }
}

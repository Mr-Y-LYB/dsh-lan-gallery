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
  static final Wire.Transport HTTPS=url ->
      (javax.net.ssl.HttpsURLConnection) new URL(url).openConnection();

  static SharedPreferences prefs(Context c) {
    return c.getSharedPreferences("updates",Context.MODE_PRIVATE);
  }

  static boolean allowed(Context c) {
    return prefs(c).getBoolean("auto",false) && c.getPackageManager().canRequestPackageInstalls();
  }

  static boolean schedule(Context c,boolean now) {
    try {
      JobScheduler jobs=c.getSystemService(JobScheduler.class);
      int id=now?NOW:PERIODIC;
      if (jobs.getPendingJob(id)!=null) return true;
      JobInfo.Builder b=new JobInfo.Builder(id,new ComponentName(c,UpdateJob.class))
          .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
      if (!now) b.setPersisted(true).setPeriodic(6*60*60*1000L);
      else b.setMinimumLatency(0);
      return jobs.schedule(b.build())==JobScheduler.RESULT_SUCCESS;
    } catch(RuntimeException unavailable) {return false;}
  }

  static boolean notifyEnabled(Context c) {
    NotificationManager manager=c.getSystemService(NotificationManager.class);
    NotificationChannel channel=manager.getNotificationChannel(CHANNEL);
    return manager.areNotificationsEnabled() &&
        (channel==null || channel.getImportance()!=NotificationManager.IMPORTANCE_NONE);
  }

  static void disable(Context c) {
    SharedPreferences settings=prefs(c);
    settings.edit().putBoolean("auto",false).apply();
    c.getSystemService(JobScheduler.class).cancel(NOW);
    if (settings.getBoolean("waiting",false)) {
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
    return new JSONObject().put("auto",prefs(c).getBoolean("auto",false))
        .put("allowed",c.getPackageManager().canRequestPackageInstalls())
        .put("restricted",c.getSystemService(ActivityManager.class).isBackgroundRestricted())
        .put("notify",notifyEnabled(c)).put("scheduled",schedule(c,false))
        .put("message",prefs(c).getString("status",""));
  }

  static JSONObject lookup(Context c,Wire.Call call) throws Exception {
    PackageInfo mine=c.getPackageManager().getPackageInfo(c.getPackageName(),0);
    JSONObject info=Updates.check(call,mine.getLongVersionCode(),HTTPS);
    if (!"new".equals(info.optString("state"))) {
      prefs(c).edit().remove("status").apply();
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
        JSONObject info=lookup(this,call);
        call.check();
        if ("new".equals(info.getString("state"))) {
          long code=info.getLong("code");
          if (allowed(this)) {
            try { install(info,call); }
            catch(Exception failure) {
              if (!call.stopped) report(this,"未能下载或验证更新，请到版本与更新查看发布页",null);
            }
          } else if (id==PERIODIC) report(this,"发现 Android 新版本 "+code+"，点击查看",null);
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

  private void install(JSONObject info,Wire.Call call) throws Exception {
    PackageManager pm=getPackageManager();
    PackageInstaller installer=pm.getPackageInstaller();
    long code=info.getLong("code");
    for (PackageInstaller.SessionInfo pending:installer.getMySessions()) {
      if (!getPackageName().equals(pending.getAppPackageName())) continue;
      if (pending.isSealed()) {
        // Never replace a committed session. Allow a dismissed confirmation to be offered again.
        if (!prefs(this).getBoolean("waiting",false)) return;
        for (android.service.notification.StatusBarNotification n :
              getSystemService(NotificationManager.class).getActiveNotifications())
          if (n.getId()==NOTICE) return;
      }
      installer.abandonSession(pending.getSessionId());
    }
    File apk=new File(getCacheDir(),"pending-update.apk");
    try {
      try (OutputStream out=new FileOutputStream(apk)) {
        Updates.download(call,info,HTTPS,out);
      }
      call.check();
      PackageInfo local=pm.getPackageInfo(getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
      PackageInfo next=pm.getPackageArchiveInfo(apk.getPath(),PackageManager.GET_SIGNING_CERTIFICATES);
      if (next==null || next.signingInfo==null || local.signingInfo==null
          || !Updates.accepts(getPackageName(),local.getLongVersionCode(),
              local.signingInfo.getApkContentsSigners(),next.packageName,next.getLongVersionCode(),
              next.signingInfo.getApkContentsSigners(),code))
        throw new IOException();
      if (!allowed(this)) return;
      PackageInstaller.SessionParams params=new PackageInstaller.SessionParams(
          PackageInstaller.SessionParams.MODE_FULL_INSTALL);
      params.setAppPackageName(getPackageName());
      params.setSize(apk.length());
      if (Build.VERSION.SDK_INT>=31)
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
        if (!allowed(this)) throw new IOException();
        Intent result=new Intent(this,Result.class).setAction(getPackageName()+".UPDATE_RESULT");
        int flags=PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT>=31?PendingIntent.FLAG_MUTABLE:0);
        prefs(this).edit().remove("waiting").apply();
        session.commit(PendingIntent.getBroadcast(this,id,result,flags).getIntentSender());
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
      int status=intent.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
      if (status==PackageInstaller.STATUS_PENDING_USER_ACTION) {
        Intent confirm=intent.getParcelableExtra(Intent.EXTRA_INTENT);
        if (confirm!=null && allowed(c) && notifyEnabled(c)) {
          prefs(c).edit().putBoolean("waiting",true).apply();
          report(c,"更新已验证，点此在系统中确认安装",confirm);
        } else {
          int id=intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-1);
          try {c.getPackageManager().getPackageInstaller().abandonSession(id);}
          catch(RuntimeException ignored) {}
          report(c,"系统要求确认安装，请允许通知后重新检查",null);
        }
      } else if (status==PackageInstaller.STATUS_SUCCESS) {
        prefs(c).edit().remove("status").apply();
        c.getSystemService(NotificationManager.class).cancel(NOTICE);
      } else report(c,"更新未完成，可在版本与更新中重试",null);
    }
  }
}

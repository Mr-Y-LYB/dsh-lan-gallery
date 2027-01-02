package cn.dsh.gallery;
import static cn.dsh.gallery.Wire.*;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import org.json.*;

public final class V072OfflineBatch {
  static void check(boolean value,String message){if(!value)throw new AssertionError(message);}
  interface Condition{boolean get()throws Exception;}
  static void waitFor(Condition condition,String message)throws Exception{
    long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(60);
    while(!condition.get()){if(System.nanoTime()>deadline)throw new AssertionError(message);Thread.sleep(20);}
  }
  static JSONObject control(String directory,String name)throws Exception{
    try(InputStream in=new URL(directory+"/control/"+name).openStream()){
      return new JSONObject(new String(read(in,65536),java.nio.charset.StandardCharsets.UTF_8));
    }
  }
  static final class Host implements OfflineBatch.Host{
    volatile Gallery current;volatile boolean foreground=true;
    volatile OfflineBatch.Network network=new OfflineBatch.Network("wifi-1",false);
    volatile long free=4L*1024*1024*1024;
    Host(Gallery gallery){current=gallery;}
    public boolean current(Gallery selected){return current==selected;}
    public boolean foreground(){return foreground;}
    public OfflineBatch.Network network(){return network;}
    public long free(Gallery selected){return free;}
  }
  static JSONObject act(OfflineBatch batch,Gallery gallery,String op,boolean mobile)throws Exception{
    return batch.action(gallery,new JSONObject().put("op",op).put("mobile",mobile));
  }
  static void state(OfflineBatch batch,String desired,String reason)throws Exception{
    waitFor(()->{
      JSONObject s=batch.status();
      if(!s.getString("state").equals(desired))return false;
      return reason==null||s.getString("reason").equals(reason);
    },"wanted "+desired+"/"+reason+" got "+batch.status());
  }
  static int parts(File root,Set<String> targets){
    int count=0;
    for(String id:targets){
      File[] files=new File(root,id).listFiles();
      if(files!=null)for(File file:files)if(file.getName().matches("[0-9]+"))count++;
    }
    return count;
  }
  static int complete(Gallery g)throws Exception{return g.snapshot().getJSONArray("saved").length();}
  static String digest(InputStream input)throws Exception{
    try(InputStream in=input){return hex(MessageDigest.getInstance("SHA-256").digest(in.readAllBytes()));}
  }
  public static void main(String[] args)throws Exception{
    String key=args[0],directory=args[1],source=args[2];
    File base=new File(args[3]);
    Wire wire=new Wire(parseKey(key),url->{
      URI u=URI.create(url);
      String dest=u.getHost().equals("ntfy.sh")?directory+u.getRawPath():source+u.getRawPath();
      return (HttpURLConnection)new URL(dest+(u.getRawQuery()==null?"":"?"+u.getRawQuery())).openConnection();
    });
    Gallery g=new Gallery(wire,base);
    JSONArray rows=g.fetch(new Call(),"/list").getJSONArray("items");
    check(rows.length()==216,"synthetic 216");
    Set<String> missing=new HashSet<>();
    for(int i=0;i<rows.length();i++){
      JSONObject row=rows.getJSONObject(i);
      if(row.getDouble("mtime")>=1700000207)missing.add(row.getString("id"));
      else g.prepare(new Call(),row.getString("id"),p->{});
    }
    check(missing.size()==9&&complete(g)==207,"seed exact 207");
    control(directory,"reset-seen");
    Host host=new Host(g);
    try(OfflineBatch batch=new OfflineBatch(host)){
      check(act(batch,g,"status",false).getString("state").equals("idle"),"no implicit start");
      check(control(directory,"stats").getInt("parts")==0,"idle no transfer");
      host.free=OfflineBatch.RESERVE+1024;
      act(batch,g,"start",false);state(batch,"paused","storage");
      JSONObject low=batch.status();
      check(low.getInt("total")==216&&low.getInt("done")==207&&low.getLong("missingBytes")>0,"space/counters exact");
      check(control(directory,"stats").getInt("parts")==0,"storage no transfer");
      host.free=4L*1024*1024*1024;
      host.network=new OfflineBatch.Network("cellular-1",true);
      act(batch,g,"resume",false);state(batch,"paused","metered");
      check(control(directory,"stats").getInt("parts")==0,"metered no unapproved transfer");
      control(directory,"slow");
      act(batch,g,"resume",true);
      waitFor(()->parts(g.root,missing)>0,"first encrypted part");
      act(batch,g,"pause",true);state(batch,"paused","user");
      int partial=parts(g.root,missing);
      check(partial>0,"pause preserves authenticated partial");
      Thread.sleep(700);
      check(parts(g.root,missing)>=partial,"pause does not erase downloaded bytes");
      act(batch,g,"resume",false);state(batch,"paused","metered");
      host.network=new OfflineBatch.Network("wifi-2",false);
      act(batch,g,"resume",false);
      waitFor(()->parts(g.root,missing)>partial,"resume advances partially saved chunks");
      host.network=new OfflineBatch.Network("wifi-3",false);batch.environmentChanged();
      state(batch,"paused","network");
      int afterNetwork=parts(g.root,missing);Thread.sleep(700);
      check(batch.status().getString("state").equals("paused"),"network cannot auto restart");
      control(directory,"changed");
      act(batch,g,"resume",false);state(batch,"failed","changed");
      check(parts(g.root,missing)>=afterNetwork,"revision mismatch preserves existing partial");
      control(directory,"restored");
      act(batch,g,"start",false);
      waitFor(()->batch.status().getString("state").equals("running")&&batch.status().getInt("total")==216,"explicit new snapshot");
      act(batch,g,"cancel",false);state(batch,"cancelled","cancelled");
      check(parts(g.root,missing)>=afterNetwork,"cancel preserves partial");
      control(directory,"fast");
      act(batch,g,"start",false);state(batch,"complete","");
      JSONObject done=batch.status();
      check(done.getInt("total")==216&&done.getInt("done")==216&&done.getInt("remaining")==0&&done.getLong("missingBytes")==0,"complete 216/216");
      check(complete(g)==216,"all 216 actual saved");
      JSONObject expected=new JSONObject(Files.readString(Path.of(args[4])));
      for(String id:missing)check(digest(g.original(id).stream).equals(expected.getString(id)),"exact full original");
      JSONObject stats=control(directory,"stats");
      check(stats.getInt("oldParts")==0,"207 old originals were never fetched again");
      check(stats.getInt("resumes")>0,"wire resumed at nonzero part offset");
      // Obsolete bridge commands cannot cancel another pairing's batch.
      host.current=null;
      try{act(batch,g,"start",true);throw new AssertionError("stale start");}catch(RemoteError accepted){}
      try{act(batch,g,"cancel",true);throw new AssertionError("stale cancel");}catch(RemoteError accepted){}
      batch.reset();check(batch.status().getString("state").equals("idle"),"pair reset");
      host.current=g;
    }
    try(OfflineBatch restarted=new OfflineBatch(host)){
      check(restarted.status().getString("state").equals("idle")&&complete(g)==216,"process restart no auto, originals remain");
      host.foreground=false;act(restarted,g,"start",false);state(restarted,"paused","background");
      host.foreground=true;
      Thread.sleep(100);check(restarted.status().getString("state").equals("paused"),"foreground no auto-start");
    }
    g.close(false);
    System.out.println("PASS native 207→216 bulk exact encrypted originals, no idle/unapproved network, reserve guard, pause/cancel/partial preservation, explicit resume, network change, snapshot-change refusal, stale pair guard, no auto restart");
  }
}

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
  static String cacheFingerprint(File folder)throws Exception{
    MessageDigest hash=MessageDigest.getInstance("SHA-256");
    File[] entries=folder.listFiles();check(entries!=null,"cache folder missing");
    Arrays.sort(entries,Comparator.comparing(File::getName));
    for(File file:entries){
      hash.update(file.getName().getBytes(java.nio.charset.StandardCharsets.UTF_8));
      hash.update(Files.readAllBytes(file.toPath()));
    }
    return hex(hash.digest());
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
    long initialMissingBytes=0;
    for(int i=0;i<rows.length();i++){
      JSONObject row=rows.getJSONObject(i);
      if(row.getDouble("mtime")>=1700000207){missing.add(row.getString("id"));initialMissingBytes+=row.getLong("bytes");}
      else g.prepare(new Call(),row.getString("id"),p->{});
    }
    check(missing.size()==9&&complete(g)==207,"seed exact 207");
    String firstMissing=missing.stream().sorted().findFirst().get();
    check(OfflineBatch.interactiveRequest("/part/"+firstMissing,"{}")&&
        OfflineBatch.interactiveRequest("/preview/"+firstMissing,"{}")&&
        OfflineBatch.interactiveRequest("/chat","{\"op\":\"submit\"}"),"foreground path classification");
    check(!OfflineBatch.interactiveRequest("/chat","{\"op\":\"snapshot\"}")&&
        !OfflineBatch.interactiveRequest("/chat","{\"op\":\"ping\"}")&&
        !OfflineBatch.interactiveRequest("/chat","{\"op\":\"draw_result\"}"),"polling cannot starve bulk");
    control(directory,"reset-seen");
    Host host=new Host(g);
    try(OfflineBatch batch=new OfflineBatch(host)){
      check(act(batch,g,"status",false).getString("state").equals("idle"),"no implicit start");
      check(control(directory,"stats").getInt("parts")==0,"idle no transfer");
      host.free=OfflineBatch.RESERVE+1024;
      act(batch,g,"start",false);state(batch,"paused","storage");
      JSONObject low=batch.status();
      check(low.getInt("total")==216&&low.getInt("done")==207&&low.getLong("missingBytes")>0,"space/counters exact");
      check(low.getLong("totalBytes")==initialMissingBytes&&low.getLong("receivedBytes")==0&&low.getLong("speedBps")==0,"byte denominator excludes cached originals");
      check(control(directory,"stats").getInt("parts")==0,"storage no transfer");
      host.free=4L*1024*1024*1024;
      host.network=new OfflineBatch.Network("cellular-1",true);
      act(batch,g,"resume",false);state(batch,"paused","metered");
      check(control(directory,"stats").getInt("parts")==0,"metered no unapproved transfer");
      control(directory,"slow");control(directory,"priority-stall");
      act(batch,g,"resume",true);
      waitFor(()->batch.status().getLong("receivedBytes")>=PART&&control(directory,"stats").getInt("priorityStalls")>0,"first authenticated chunk while next packet stalled");
      JSONObject inFlight=batch.status();
      check(inFlight.getInt("done")==207&&inFlight.getLong("receivedBytes")==PART&&inFlight.getLong("speedBps")>0,"byte progress precedes photo count");
      int listRequests=control(directory,"stats").getInt("lists");
      long start=System.nanoTime();
      OfflineBatch.Priority viewer=batch.prioritize(g),chat=batch.prioritize(g);
      state(batch,"running","priority");
      check(batch.status().getLong("speedBps")==0,"priority waiting has no invented speed");
      try {
        g.prepare(new Call(),firstMissing,p->{});
      } finally{viewer.close();}
      long priorityMs=(System.nanoTime()-start)/1000000;
      check(priorityMs<2500,"manual same-image request waited for stalled bulk: "+priorityMs+"ms");
      check(complete(g)==208,"interactive viewer saved exact image");
      check(batch.status().getString("reason").equals("priority"),"second interactive lease prevents resume");
      check(control(directory,"stats").getInt("committedFirstParts")==1,"resume never requested authenticated first chunk twice");
      // Wait until the formerly stalled old stream would have sent the
      // delayed packet. The encrypted bytes (not just decoded image hash)
      // must remain untouched: a stale writer must not re-encrypt/overwrite.
      String handedOff=cacheFingerprint(new File(g.root,firstMissing));
      Thread.sleep(3300);
      check(handedOff.equals(cacheFingerprint(new File(g.root,firstMissing))),"stale bulk stream rewrote foreground cache");
      control(directory,"priority-clear");
      // Even when the viewer has finished, a simultaneous chat action owns
      // its lease until it really completes. User pause must not be undone.
      act(batch,g,"pause",true);chat.close();state(batch,"paused","user");
      Thread.sleep(100);
      check(batch.status().getString("state").equals("paused"),"priority release cannot undo user pause");
      act(batch,g,"resume",true);
      waitFor(()->batch.status().getInt("done")>=208&&batch.status().getLong("receivedBytes")>PART,"manual result credited");
      check(batch.status().getLong("totalBytes")==initialMissingBytes,"byte denominator pinned across resume");
      check(control(directory,"stats").getInt("lists")>listRequests,"explicit resume revalidates remote snapshot");
      int autoLists=control(directory,"stats").getInt("lists");
      try(OfflineBatch.Priority automatic=batch.prioritize(g)){
        state(batch,"running","priority");
        long before=batch.status().getLong("receivedBytes");
        int heldParts=control(directory,"stats").getInt("parts");
        Thread.sleep(450);
        check(batch.status().getLong("receivedBytes")==before,"bulk does not advance under foreground lease");
        check(control(directory,"stats").getInt("parts")<=heldParts+1,"only already-issued stalled part may arrive");
      }
      waitFor(()->!batch.status().getString("reason").equals("priority")&&batch.status().getString("state").equals("running"),"automatic resume after final lease");
      check(control(directory,"stats").getInt("lists")==autoLists,"same pinned listing reused on automatic resume");
      try(OfflineBatch.Priority priority=batch.prioritize(g)){
        state(batch,"running","priority");
        host.network=new OfflineBatch.Network("wifi-priority",false);
        batch.environmentChanged();state(batch,"paused","network");
      }
      Thread.sleep(100);
      check(batch.status().getString("state").equals("paused"),"network change while yielding cannot auto-resume");
      host.network=new OfflineBatch.Network("cellular-1",true);
      act(batch,g,"resume",true);
      waitFor(()->batch.status().getString("state").equals("running")&&batch.status().getInt("done")>=208,"explicit resume after priority network change");
      System.out.println("PASS stalled bulk 3200ms vs priority same-image viewer "+priorityMs+"ms, unchanged ciphertext after stale socket drained, real byte progress before image completion, nested leases, user/network pause and automatic pinned resume");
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
      check(done.getLong("totalBytes")==done.getLong("receivedBytes")&&done.getLong("speedBps")==0,"byte progress complete, stopped speed");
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
    // Independent uncached gallery: the foreground starts first and owns the
    // per-ID lock; a queued bulk caller must not publish an active lease before
    // it owns that lock. Cancellation may only detach its own active writer.
    Gallery race=new Gallery(wire,new File(base,"lock-race"));
    JSONArray raceRows=race.fetch(new Call(),"/list").getJSONArray("items");
    JSONObject firstRow=null;
    for(int i=0;i<raceRows.length();i++)if(raceRows.getJSONObject(i).getString("id").equals(firstMissing))
      firstRow=raceRows.getJSONObject(i);
    check(firstRow!=null,"priority race row");
    final JSONObject pinned=firstRow;
    control(directory,"reset-seen");control(directory,"slow");control(directory,"priority-stall");
    java.util.concurrent.atomic.AtomicReference<Throwable> foregroundError=new java.util.concurrent.atomic.AtomicReference<>(),bulkError=new java.util.concurrent.atomic.AtomicReference<>();
    Call foreground=new Call(),waitingBulk=new Call();
    Thread foregroundThread=new Thread(()->{
      try{race.prepare(foreground,firstMissing,p->{});}
      catch(Throwable failure){foregroundError.set(failure);}
    });
    Thread bulkThread=new Thread(()->{
      try{race.prepare(waitingBulk,firstMissing,pinned,p->{},(bytes,network)->{});}
      catch(Throwable failure){bulkError.set(failure);}
    });
    foregroundThread.start();
    waitFor(()->control(directory,"stats").getInt("priorityStalls")>0&&parts(race.root,Set.of(firstMissing))==1,"foreground owns stalled stream");
    bulkThread.start();waitFor(()->bulkThread.getState()==Thread.State.BLOCKED,"bulk waiting behind foreground lock");
    waitingBulk.stopped=true;race.relinquishBulk(waitingBulk);
    foregroundThread.join(8000);bulkThread.join(8000);
    check(!foregroundThread.isAlive()&&!bulkThread.isAlive(),"both lock owners returned");
    check(foregroundError.get()==null,"waiting bulk detached foreground: "+foregroundError.get());
    check(bulkError.get() instanceof InterruptedIOException,"cancelled waiting bulk stops");
    check(digest(race.original(firstMissing).stream).equals(new JSONObject(Files.readString(Path.of(args[4]))).getString(firstMissing)),"foreground original exact");
    race.relinquishBulk(waitingBulk); // no stale lease can detach a later owner
    check(control(directory,"stats").getInt("committedFirstParts")==1,"waiting bulk did not duplicate completed chunk");
    race.close(false);
    System.out.println("PASS queued bulk lock cancellation leaves active foreground owner untouched");
    System.out.println("PASS native 207→216 bulk exact encrypted originals, no idle/unapproved network, reserve guard, pause/cancel/partial preservation, explicit resume, network change, snapshot-change refusal, stale pair guard, no auto restart");
  }
}

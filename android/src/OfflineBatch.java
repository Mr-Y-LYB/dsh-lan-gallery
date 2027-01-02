package cn.dsh.gallery;

import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

import static cn.dsh.gallery.Wire.*;

/** Explicit, foreground-only bulk caching. No persisted job or implicit restart. */
final class OfflineBatch implements AutoCloseable {
  static final long RESERVE=128L*1024*1024;
  static final class Network {
    final Object identity;final boolean metered;
    Network(Object identity,boolean metered){this.identity=identity;this.metered=metered;}
  }
  interface Host {
    boolean current(Gallery gallery);
    boolean foreground();
    Network network(); // null if absent/unvalidated/unknown
    long free(Gallery gallery);
  }
  private static final class Halt extends InterruptedIOException {
    final String reason;
    Halt(String reason){super(reason);this.reason=reason;}
  }
  private final Host host;
  private final ExecutorService worker=Executors.newSingleThreadExecutor(),aborts=Executors.newSingleThreadExecutor();
  private volatile long generation;
  private volatile String state="idle";
  private String reason="";
  private boolean allowMobile;
  private volatile Gallery owner;
  private volatile Network runningNetwork;
  private JSONArray target;
  private int total,done;
  private long missingBytes;
  private Call active;
  private boolean closed;

  OfflineBatch(Host host){this.host=host;}

  private String environment(Gallery gallery,Network expected,boolean mobile){
    if(gallery==null||!host.current(gallery))return "changed";
    if(!host.foreground())return "background";
    Network current=host.network();
    if(current==null||current.identity==null)return "network";
    if(current.metered&&!mobile)return "metered";
    if(expected!=null&&!Objects.equals(current.identity,expected.identity))return "network";
    return "";
  }
  private JSONObject snapshot()throws JSONException{
    Network current=host.network();
    return new JSONObject().put("state",state).put("total",total).put("done",done)
      .put("remaining",Math.max(0,total-done)).put("missingBytes",missingBytes)
      .put("reason",reason).put("metered",current!=null&&current.metered)
      .put("allowMobile",allowMobile);
  }
  synchronized JSONObject status()throws JSONException{return snapshot();}
  JSONObject action(Gallery gallery,JSONObject command)throws Exception{
    return action(gallery,command,()->true);
  }
  JSONObject action(Gallery gallery,JSONObject command,java.util.function.BooleanSupplier permitted)throws Exception{
    String op=command.getString("op");
    boolean mobile=Boolean.TRUE.equals(command.opt("mobile"));
    synchronized(this){
      if(!permitted.getAsBoolean()||!host.current(gallery))throw new RemoteError("配对或页面已变化");
      if(op.equals("status")||closed)return snapshot();
      if(op.equals("pause")||op.equals("cancel")){
        if(owner==gallery)halt(op.equals("pause")?"paused":"cancelled",op.equals("pause")?"user":"cancelled");
        return snapshot();
      }
      if(!op.equals("start")&&!op.equals("resume"))throw new RemoteError("不支持的离线缓存操作");
      if(state.equals("running"))return snapshot();
      if(op.equals("resume")){
        if(!state.equals("paused")&&!state.equals("failed"))return snapshot();
        if(owner!=gallery||"changed".equals(reason)){state="failed";reason="changed";return snapshot();}
      }else{
        generation++;
        target=null;total=done=0;missingBytes=0;
        owner=gallery;
      }
      allowMobile=mobile;
      String problem=environment(owner,null,mobile);
      if(!problem.isEmpty()){
        state=problem.equals("changed")?"failed":"paused";reason=problem;
        return snapshot();
      }
      Network network=host.network();
      if(network==null||network.identity==null||(network.metered&&!mobile)){
        state="paused";reason=network==null?"network":"metered";return snapshot();
      }
      long token=++generation;
      Gallery selected=owner;
      JSONArray pinned=target;
      runningNetwork=network;
      state="running";reason="scanning";
      worker.execute(()->run(token,selected,pinned,network,mobile));
      return snapshot();
    }
  }
  private void halt(String next,String why){
    Call old;
    synchronized(this){
      if(state.equals("idle")||state.equals("complete")||state.equals("cancelled"))return;
      if(next.equals("paused")&&!state.equals("running"))return;
      generation++;
      state=next;reason=why;runningNetwork=null;old=active;active=null;
    }
    stop(old);
  }
  void environmentChanged(){
    final Gallery gallery;final Network expected;final boolean mobile;final long token;
    synchronized(this){
      if(!state.equals("running"))return;
      gallery=owner;expected=runningNetwork;mobile=allowMobile;token=generation;
    }
    String problem=environment(gallery,expected,mobile);
    if(!problem.isEmpty())suspend(token,problem);
  }
  private void suspend(long token,String problem){
    Call old;
    synchronized(this){
      if(token!=generation||!state.equals("running"))return;
      generation++;
      state=problem.equals("changed")?"failed":"paused";reason=problem;
      runningNetwork=null;old=active;active=null;
    }
    stop(old);
  }
  void reset(){
    Call old;
    synchronized(this){
      generation++;state="idle";reason="";owner=null;target=null;total=done=0;missingBytes=0;
      allowMobile=false;runningNetwork=null;old=active;active=null;
    }
    stop(old);
  }
  @Override public void close(){
    synchronized(this){closed=true;}
    reset();worker.shutdownNow();aborts.shutdown();
  }

  private void stop(Call call){
    if(call==null)return;
    call.stopped=true;
    // Never block Android's lifecycle or ConnectivityManager callback thread
    // on a vendor HTTP disconnect. Worker checks the stop bit before writes.
    try{aborts.execute(call::stop);}catch(RejectedExecutionException ignored){}
  }
  private final class BatchCall extends Call {
    final long token;final Gallery gallery;final Network expected;final boolean mobile;
    boolean transferring;
    long epoch=-1;
    BatchCall(long token,Gallery gallery,Network expected,boolean mobile){
      this.token=token;this.gallery=gallery;this.expected=expected;this.mobile=mobile;
    }
    @Override boolean allowBackgroundRefresh(){return false;}
    @Override void check()throws InterruptedIOException{
      super.check();
      if(generation!=token||!state.equals("running"))throw new Halt("user");
      String problem=environment(gallery,expected,mobile);
      if(!problem.isEmpty())throw new Halt(problem);
      if(epoch>=0&&!gallery.batchEpochMatches(epoch))throw new Halt("changed");
      if(transferring&&host.free(gallery)<RESERVE+2L*PART+8192)throw new Halt("storage");
    }
  }
  private BatchCall guarded(long token,Gallery gallery,Network expected,boolean mobile)throws Exception{
    BatchCall call=new BatchCall(token,gallery,expected,mobile);
    synchronized(this){
      if(generation!=token||!state.equals("running"))throw new Halt("user");
      active=call;
    }
    call.check();return call;
  }
  // Immutable exact identities, canonicalized by ID. Reject weak/legacy rows
  // instead of guessing that a same-filename image is the authorized revision.
  private static JSONArray canonical(JSONArray input)throws Exception{
    if(input.length()>20000)throw new IOException("bulk list too large");
    TreeMap<String,JSONObject> rows=new TreeMap<>();
    for(int i=0;i<input.length();i++){
      JSONObject row=input.getJSONObject(i);
      String id=row.getString("id"),rev=row.getString("rev");
      long bytes=row.getLong("bytes");
      double mtime=row.getDouble("mtime");
      if(!id.matches(ID)||!rev.matches(ID)||bytes<=0||bytes>1000000L*PART||!Double.isFinite(mtime))
        throw new Halt("changed");
      if(rows.put(id,new JSONObject().put("id",id).put("rev",rev).put("bytes",bytes).put("mtime",mtime))!=null)
        throw new Halt("changed");
    }
    JSONArray output=new JSONArray();for(JSONObject row:rows.values())output.put(row);
    return output;
  }
  private static boolean identical(JSONArray left,JSONArray right)throws Exception{
    if(left.length()!=right.length())return false;
    for(int i=0;i<left.length();i++){
      JSONObject a=left.getJSONObject(i),b=right.getJSONObject(i);
      if(!a.getString("id").equals(b.getString("id"))||!a.getString("rev").equals(b.getString("rev"))||
         a.getLong("bytes")!=b.getLong("bytes")||Double.compare(a.getDouble("mtime"),b.getDouble("mtime"))!=0)return false;
    }
    return true;
  }
  static long budget(long bytes){
    // Conservative raw size + potential allocation overhead for ciphertext
    // chunks; interrupted partial files are reused by Gallery.prepare but
    // not counted as guaranteed free space until they are authenticated.
    return Math.addExact(bytes,Math.addExact(Math.multiplyExact((bytes+PART-1)/PART,8192L),8192L));
  }
  private void checkSpace(Gallery gallery,long required)throws Halt{
    long free=host.free(gallery);
    if(free<RESERVE||required>free-RESERVE)throw new Halt("storage");
  }
  private void counts(long token,JSONArray rows,int completed,long missing)throws Halt{
    synchronized(this){
      if(token!=generation||!state.equals("running"))throw new Halt("user");
      target=rows;total=rows.length();done=completed;missingBytes=missing;reason="";
    }
  }
  private void run(long token,Gallery gallery,JSONArray old,Network expected,boolean mobile){
    try{
      BatchCall call=guarded(token,gallery,expected,mobile);
      Gallery.BatchList scan=gallery.batchListing(call);
      JSONArray rows=canonical(scan.rows);
      call.epoch=scan.epoch;call.check();
      if(old!=null&&!identical(old,rows))throw new Halt("changed");
      if(!gallery.batchMatches(rows))throw new Halt("changed");
      // Pin immediately, including when an explicit pause arrives while
      // measuring local cache. A resumed worker must authenticate this set.
      synchronized(this){
        if(token!=generation||!state.equals("running"))throw new Halt("user");
        target=rows;total=rows.length();
      }
      long required=0;int completed=0;
      boolean[] accounted=new boolean[rows.length()];
      for(int i=0;i<rows.length();i++){
        call.check();JSONObject row=rows.getJSONObject(i);
        if(gallery.batchSaved(row)){accounted[i]=true;completed++;}
        else required=Math.addExact(required,budget(row.getLong("bytes")));
      }
      counts(token,rows,completed,required);
      if(required>0)checkSpace(gallery,required);
      for(int i=0;i<rows.length();i++){
        call.check();JSONObject row=rows.getJSONObject(i);
        long cost=budget(row.getLong("bytes"));
        if(gallery.batchSaved(row)){
          if(!accounted[i]){
            accounted[i]=true;completed++;required-=cost;
            counts(token,rows,completed,required);
          }
          continue;
        }
        if(accounted[i]){
          accounted[i]=false;completed--;required=Math.addExact(required,cost);
          counts(token,rows,completed,required);
        }
        checkSpace(gallery,cost);
        call.transferring=true;
        try{gallery.prepare(call,row.getString("id"),row,p->{});}
        finally{call.transferring=false;}
        call.check();
        if(!gallery.batchSaved(row))throw new Halt("changed");
        accounted[i]=true;completed++;required-=cost;
        counts(token,rows,completed,required);
      }
      call.check();
      // Recount once for concurrent saves or invalidation, never O(N²).
      completed=0;required=0;
      for(int i=0;i<rows.length();i++){
        call.check();JSONObject row=rows.getJSONObject(i);
        if(gallery.batchSaved(row))completed++;
        else required=Math.addExact(required,budget(row.getLong("bytes")));
      }
      counts(token,rows,completed,required);call.check();
      if(completed!=rows.length())throw new Halt("changed");
      synchronized(this){
        if(generation==token&&state.equals("running")){state="complete";reason="";runningNetwork=null;}
      }
    }catch(Halt halt){
      suspend(token,halt.reason);
    }catch(Gallery.StorageFailure failure){
      suspend(token,"storage");
    }catch(Exception failure){
      String problem=environment(gallery,expected,mobile);
      if(problem.isEmpty()&&failure instanceof RemoteError&&"图片已更换，请重新打开".equals(failure.getMessage()))problem="changed";
      // A remote revision failure is never silently retried as a new target.
      synchronized(this){
        if(generation==token&&state.equals("running")){
          state=problem.isEmpty()?"failed":problem.equals("changed")?"failed":"paused";
          reason=problem.isEmpty()?"error":problem;runningNetwork=null;
        }
      }
    }finally{
      synchronized(this){if(generation==token)active=null;}
    }
  }
}

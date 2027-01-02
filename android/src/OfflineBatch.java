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
  private long targetEpoch=-1;
  private int total,done;
  private long missingBytes,totalBytes,receivedBytes;
  // The byte denominator belongs to the initial exact missing-row plan, not
  // the whole gallery. It is pinned across both manual and priority resumes.
  private Map<String,Long> plan;
  private final Map<String,Long> received=new HashMap<>();
  private static final long SPEED_WINDOW=TimeUnit.SECONDS.toNanos(4);
  private static final class Sample {
    final long time,bytes;
    Sample(long time,long bytes){this.time=time;this.bytes=bytes;}
  }
  private final ArrayDeque<Sample> speedSamples=new ArrayDeque<>();
  private long lastNetworkAt,rateSince;
  private Call active;
  private boolean closed,priorityWaiting,reusableListing;
  private final Set<Priority> priorities=Collections.newSetFromMap(new IdentityHashMap<>());

  // Each lease lasts for one viewer/interactive command, including queueing.
  // It only pauses this exact Gallery instance; reset invalidates old leases.
  final class Priority implements AutoCloseable {
    final Gallery gallery;
    private Priority(Gallery gallery){this.gallery=gallery;}
    @Override public void close(){release(this);}
  }
  private boolean hasPriority(Gallery gallery){
    for(Priority lease:priorities)if(lease.gallery==gallery)return true;
    return false;
  }
  synchronized Priority prioritize(Gallery selected){
    Priority lease=new Priority(selected);
    if(closed||selected==null||!host.current(selected))return lease;
    priorities.add(lease);
    if(owner==selected&&state.equals("running")&&!priorityWaiting){
      priorityWaiting=true;
      ++generation; // Old worker cannot commit counts or start a retry.
      reason="priority";resetRate();
      Call old=active;active=null;
      stop(old);
    }
    return lease;
  }
  private synchronized void release(Priority lease){
    if(!priorities.remove(lease))return;
    if(!priorityWaiting||!state.equals("running")||owner!=lease.gallery||hasPriority(owner))return;
    String problem=environment(owner,runningNetwork,allowMobile);
    priorityWaiting=false;
    if(!problem.isEmpty()){
      suspend(generation,problem);return;
    }
    queueWorker(reusableListing);
  }
  private void queueWorker(boolean priorityResume){
    long token=++generation;
    Gallery selected=owner;JSONArray pinned=target;
    Network network=runningNetwork;boolean mobile=allowMobile;
    long epoch=priorityResume?targetEpoch:-1;
    if(!priorityResume)reusableListing=false;
    reason="scanning";resetRate();
    worker.execute(()->run(token,selected,pinned,epoch,network,mobile));
  }
  private void resetRate(){speedSamples.clear();lastNetworkAt=0;rateSince=0;}
  private void resetPlan(){
    target=null;targetEpoch=-1;reusableListing=false;plan=null;received.clear();
    total=done=0;missingBytes=totalBytes=receivedBytes=0;resetRate();
  }
  private long speed(long now){
    while(!speedSamples.isEmpty()&&now-speedSamples.peekFirst().time>SPEED_WINDOW)speedSamples.removeFirst();
    if(!state.equals("running")||!reason.equals("transferring")||lastNetworkAt==0||
       now-lastNetworkAt>SPEED_WINDOW||speedSamples.isEmpty())return 0;
    long bytes=0;for(Sample sample:speedSamples)bytes+=sample.bytes;
    // Use elapsed (at least one second) including the wait for the first
    // authenticated packet. Never imply zero-delay/instantaneous throughput.
    long elapsed=Math.max(TimeUnit.SECONDS.toNanos(1),Math.min(SPEED_WINDOW,now-rateSince));
    return (long)(bytes*1_000_000_000.0/elapsed);
  }

  OfflineBatch(Host host){this.host=host;}

  // Periodic chat snapshots/status polling must not starve a bulk job. Only
  // user actions, original/preview reads and the small bounded neighbor fetch
  // group receive the interactive lease. No new remote authority is granted.
  static boolean interactiveRequest(String path,String value){
    if(path.matches("/(?:part|preview)/"+ID))return true;
    if(!path.equals("/chat")&&!path.equals("/draw"))return false;
    try{
      String op=new JSONObject(value).optString("op");
      return path.equals("/chat")?
          op.matches("submit|stop|directory|models|model_select|select_session|new_session|fork_session"):
          op.matches("submit|cancel|original|claim");
    }catch(JSONException malformed){return false;}
  }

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
    long now=System.nanoTime();
    String phase=state.equals("running")&&reason.equals("transferring")&&
        now-lastNetworkAt>SPEED_WINDOW?"waiting":reason;
    return new JSONObject().put("state",state).put("total",total).put("done",done)
      .put("remaining",Math.max(0,total-done)).put("missingBytes",missingBytes)
      .put("totalBytes",totalBytes).put("receivedBytes",receivedBytes).put("speedBps",speed(now))
      .put("reason",phase).put("metered",current!=null&&current.metered)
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
        resetPlan();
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
      runningNetwork=network;
      state="running";
      reusableListing=false; // explicit start/resume always revalidates remote list
      priorityWaiting=hasPriority(owner);
      if(priorityWaiting){reason="priority";resetRate();}
      else queueWorker(false);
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
      priorityWaiting=false;resetRate();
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
      priorityWaiting=false;resetRate();
    }
    stop(old);
  }
  void reset(){
    Call old;
    synchronized(this){
      generation++;state="idle";reason="";owner=null;resetPlan();
      allowMobile=false;runningNetwork=null;old=active;active=null;
      priorityWaiting=false;priorities.clear();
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
    if(call instanceof BatchCall)((BatchCall)call).gallery.relinquishBulk(call);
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
      target=rows;total=rows.length();done=completed;missingBytes=missing;
    }
  }
  private void requireRunning(long token)throws Halt{
    if(token!=generation||!state.equals("running"))throw new Halt("user");
  }
  private synchronized void beginPlan(long token,Map<String,Long> missing,Set<String> saved)throws Halt{
    requireRunning(token);
    if(plan==null){
      plan=new HashMap<>(missing);totalBytes=0;
      for(long size:plan.values())totalBytes=Math.addExact(totalBytes,size);
    }else for(String id:missing.keySet()){
      // If an initially complete image later fails its cache marker, the
      // original denominator would be misleading. Require an explicit new
      // plan, without deleting any previously downloaded data.
      if(!plan.containsKey(id))throw new Halt("changed");
    }
    // A manually loaded image may finish while the bulk worker yields. That
    // exact row already has a valid full marker and belongs to this plan.
    for(Map.Entry<String,Long> row:plan.entrySet()){
      if(saved.contains(row.getKey()))credit(row.getKey(),row.getValue());
      else if(Objects.equals(received.get(row.getKey()),row.getValue()))
        credit(row.getKey(),0); // repair a previously completed, damaged row
    }
  }
  private void credit(String id,long value){
    Long size=plan==null?null:plan.get(id);
    if(size==null)return;
    value=Math.min(size,Math.max(0,value));
    Long old=received.put(id,value);
    receivedBytes+=value-(old==null?0:old);
  }
  private synchronized void record(long token,String id,long bytes,long network)throws Halt{
    requireRunning(token);
    credit(id,bytes);
    if(network>0){
      long now=System.nanoTime();
      if(rateSince==0)rateSince=now;
      lastNetworkAt=now;reason="transferring";
      speedSamples.addLast(new Sample(now,network));speed(now);
    }
  }
  private synchronized void waiting(long token)throws Halt{
    requireRunning(token);reason="waiting";
    if(rateSince==0)rateSince=System.nanoTime();
  }
  private boolean saved(BatchCall call,JSONObject row)throws Exception{
    boolean planned;
    synchronized(this){
      requireRunning(call.token);planned=plan!=null&&plan.containsKey(row.getString("id"));
    }
    return planned?call.gallery.batchVerified(call,row):call.gallery.batchSaved(row);
  }
  private void run(long token,Gallery gallery,JSONArray old,long oldEpoch,Network expected,boolean mobile){
    try{
      BatchCall call=guarded(token,gallery,expected,mobile);
      // Auto-yield is not a new user job. Reuse the pinned authoritative
      // listing if its generation is still current, avoiding a new slow list
      // request after every foreground command. Explicit resume still re-lists.
      JSONArray rows;
      if(old!=null&&oldEpoch>=0){rows=old;call.epoch=oldEpoch;}
      else {
        Gallery.BatchList scan=gallery.batchListing(call);
        rows=canonical(scan.rows);call.epoch=scan.epoch;
      }
      call.check();
      if(old!=null&&!identical(old,rows))throw new Halt("changed");
      if(!gallery.batchMatches(rows))throw new Halt("changed");
      // Pin immediately, including when an explicit pause arrives while
      // measuring local cache. A resumed worker must authenticate this set.
      synchronized(this){
        if(token!=generation||!state.equals("running"))throw new Halt("user");
        target=rows;targetEpoch=call.epoch;reusableListing=true;total=rows.length();
      }
      long required=0;int completed=0;
      boolean[] accounted=new boolean[rows.length()];
      Map<String,Long> missing=new HashMap<>();
      Set<String> completeIds=new HashSet<>();
      for(int i=0;i<rows.length();i++){
        call.check();JSONObject row=rows.getJSONObject(i);
        String id=row.getString("id");long bytes=row.getLong("bytes");
        if(saved(call,row)){accounted[i]=true;completed++;completeIds.add(id);}
        else {required=Math.addExact(required,budget(bytes));missing.put(id,bytes);}
      }
      beginPlan(token,missing,completeIds);counts(token,rows,completed,required);
      if(required>0)checkSpace(gallery,required);
      for(int i=0;i<rows.length();i++){
        call.check();JSONObject row=rows.getJSONObject(i);
        String id=row.getString("id");long bytes=row.getLong("bytes"),cost=budget(bytes);
        if(saved(call,row)){
          record(token,id,bytes,0);
          if(!accounted[i]){
            accounted[i]=true;completed++;required-=cost;
            counts(token,rows,completed,required);
          }
          continue;
        }
        if(accounted[i]){
          synchronized(this){requireRunning(token);if(!plan.containsKey(id))throw new Halt("changed");}
          accounted[i]=false;completed--;required=Math.addExact(required,cost);
          counts(token,rows,completed,required);
        }
        checkSpace(gallery,cost);
        waiting(token);
        call.transferring=true;
        try{gallery.prepare(call,id,row,p->{},(authenticated,network)->record(token,id,authenticated,network));}
        finally{call.transferring=false;}
        call.check();
        if(!saved(call,row))throw new Halt("changed");
        accounted[i]=true;completed++;required-=cost;
        counts(token,rows,completed,required);
      }
      call.check();
      // Recount once for concurrent saves or invalidation, never O(N²).
      completed=0;required=0;
      for(int i=0;i<rows.length();i++){
        call.check();JSONObject row=rows.getJSONObject(i);
        if(saved(call,row)){completed++;record(token,row.getString("id"),row.getLong("bytes"),0);}
        else required=Math.addExact(required,budget(row.getLong("bytes")));
      }
      counts(token,rows,completed,required);call.check();
      if(completed!=rows.length())throw new Halt("changed");
      synchronized(this){
        if(generation==token&&state.equals("running")){
          state="complete";reason="";runningNetwork=null;resetRate();
        }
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
          reason=problem.isEmpty()?"error":problem;runningNetwork=null;resetRate();
        }
      }
    }finally{
      synchronized(this){if(generation==token)active=null;}
    }
  }
}

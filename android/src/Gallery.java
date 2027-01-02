package cn.dsh.gallery;

import static cn.dsh.gallery.Wire.*;
import static java.nio.charset.StandardCharsets.UTF_8;

import java.io.*;
import java.nio.file.*;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** One pairing, one cache namespace. Files always contain authenticated ciphertext. */
final class Gallery {
  final Wire wire;
  final File root;
  private JSONArray items = new JSONArray();
  private final Map<String, Long> sizes = new HashMap<>();
  private final Map<String,String> revisions=new HashMap<>();
  private final Map<String, Double> timestamps = new HashMap<>();
  private final Set<String> saved = new HashSet<>();
  private final Set<String> verified = new HashSet<>();
  // Session-local evidence of a failed read for the current image revision.
  // Never mark on a transport error or a cancelled/stale reader.
  private final Set<String> damaged = new HashSet<>();
  private final Object localTiles=new Object();
  private final LinkedHashSet<String> tiles = new LinkedHashSet<>();
  private final ConcurrentMap<String, Object> locks = new ConcurrentHashMap<>();
  private static final class BulkTransfer {
    final String id;final Object lock;
    BulkTransfer(String id,Object lock){this.id=id;this.lock=lock;}
  }
  private final ConcurrentMap<Call,BulkTransfer> bulkTransfers=new ConcurrentHashMap<>();

  // On some HTTP implementations disconnect() cannot wake a blocked reader
  // immediately. Detach only the cancelled bulk writer's same-ID lock so a
  // foreground request can resume at the last authenticated chunk without
  // waiting for that socket. Every write/marker is still serialized by
  // Gallery.this and checked against the current lock and stopped call.
  // Taking the same monitor waits for any already-started atomic write, so
  // after this method returns no stale writer may overwrite the handoff.
  synchronized void relinquishBulk(Call call){
    if(!call.stopped)return;
    BulkTransfer transfer=bulkTransfers.remove(call);
    if(transfer!=null)locks.remove(transfer.id,transfer.lock);
  }
  // Short-lived, per-pairing memory only. The job file can change without a new image.
  private static final class Metadata {
    final String text;
    final long expires;
    Metadata(String text) {
      this.text=text;
      expires=System.nanoTime()+TimeUnit.MINUTES.toNanos(5);
    }
  }
  private final Map<String,Metadata> metadata=new LinkedHashMap<>(32,0.75f,true);
  private final Object[] jobGuards={new Object(),new Object(),new Object(),new Object()};
  private boolean closed, storageError;
  private boolean heldDirty=true;
  private int heldRows, unindexedRows;
  private final Set<File> heldCleanup=new HashSet<>();
  private String lastIndex = "";
  private final Object syncLock = new Object();

  Gallery(Wire wire, File base) throws Exception {
    this.wire = wire;
    root = new File(base, hex(wire.derive("offline")));
    if (file("index").exists())
      try {
        JSONObject value = new JSONObject(new String(load("index"), UTF_8));
        replace(value.getJSONArray("items"),true);
        JSONArray ids = value.getJSONArray("tiles");
        for (int i = 0; i < ids.length(); i++) {
          String id = ids.getString(i);
          if (sizes.containsKey(id) && file(id + ".jpg").exists()) tiles.add(id);
        }
      } catch (Exception e) {
        storageError = true;
      }
  }

  File file(String name) {
    return new File(root, name);
  }

  static void remove(File f) {
    File[] children = f.listFiles();
    if (children != null) for (File c : children) remove(c);
    f.delete();
  }

  synchronized void close(boolean erase) {
    batchEpoch++;
    closed = true;
    metadata.clear();
    if (erase) remove(root);
  }

  static void atomic(File f, byte[] data) throws IOException {
    File parent = f.getParentFile();
    if (!parent.isDirectory() && !parent.mkdirs() && !parent.isDirectory()) throw new IOException();
    File tmp = new File(parent, f.getName() + ".tmp");
    Files.write(tmp.toPath(), data);
    Files.move(
        tmp.toPath(),
        f.toPath(),
        StandardCopyOption.ATOMIC_MOVE,
        StandardCopyOption.REPLACE_EXISTING);
  }

  static class StorageFailure extends Exception {
    StorageFailure(IOException cause) {
      super(cause);
    }
  }

  private synchronized void store(String name, byte[] data) throws Exception {
    if (closed) throw new InterruptedIOException();
    try {
      atomic(file(name), wire.crypt("android/" + name, data, true));
    } catch (IOException e) {
      storageError = true;
      throw new StorageFailure(e);
    }
  }

  private byte[] load(String name) throws Exception {
    // Bound corrupted cache files before allocating. Originals are always read a part at a time.
    int limit = name.equals("index") ? 16 << 20 : name.endsWith(".jpg") ? 65536 + 28 : PART + 128;
    try (InputStream in = new FileInputStream(file(name))) {
      return wire.crypt("android/" + name, read(in, limit), false);
    }
  }

  private void clearRowMemory(String id) {
    metadata.remove(id);
    saved.remove(id);
    verified.remove(id);
    damaged.remove(id);
    tiles.remove(id);
    locks.remove(id);
  }

  // The authenticated index binds current bytes to an exact server row. A
  // successful but incomplete list (temporarily unavailable folders, unstable
  // files, a source alias change) is not permission to irreversibly delete
  // downloaded user data. Move old ciphertext out of the current namespace
  // instead. No uncertain identity is ever exposed as a current original.
  private String rowIdentity(String id,long size,double time,String rev) {
    return id+"\n"+size+"\n"+Long.toHexString(Double.doubleToLongBits(time))+"\n"+rev;
  }

  private String quarantineTag(String identity) throws Exception {
    return hex(MessageDigest.getInstance("SHA-256").digest(identity.getBytes(UTF_8)));
  }

  private String quarantineContext(String id,String tag) {
    return "android/quarantine-v1/"+id+"/"+tag;
  }

  private void moveCache(File src,File dest) throws IOException {
    if(!src.exists())return;
    try {
      File parent=dest.getParentFile();
      if(!parent.isDirectory()&&!parent.mkdirs()&&!parent.isDirectory())throw new IOException();
      // Never overwrite another retained copy. Failure leaves ciphertext intact
      // and aborts this list update, rather than adopting mismatched bytes.
      if(dest.exists())throw new IOException("离线缓存暂存冲突");
      Files.move(src.toPath(),dest.toPath(),StandardCopyOption.ATOMIC_MOVE);
    }catch(IOException failed){storageError=true;throw failed;}
  }

  // Ciphertext originally uses the id/part name as its AEAD context, not the
  // revision. Bind each held revision to the exact nonces/tags and lengths of
  // every stored frame, so valid ciphertext from another same-id generation
  // cannot be silently moved under the wrong authenticated row manifest.
  // Reading only the 28-byte AEAD header avoids full-library decryption.
  private String heldFileFingerprint(File file) throws Exception {
    if(!file.exists())return "";
    if(!Files.isRegularFile(file.toPath(),LinkOption.NOFOLLOW_LINKS))throw new IOException("离线暂存文件异常");
    MessageDigest digest=MessageDigest.getInstance("SHA-256");
    digest.update(Long.toString(file.length()).getBytes(UTF_8));
    digest.update((byte)0);
    try(InputStream in=new FileInputStream(file)){
      byte[] header=new byte[28];int at=0;
      while(at<header.length){
        int n=in.read(header,at,header.length-at);
        if(n<0)break;
        at+=n;
      }
      digest.update(header,0,at);
    }
    return hex(digest.digest());
  }

  private String heldOriginalFingerprint(File folder) throws Exception {
    if(!folder.exists())return "";
    if(!Files.isDirectory(folder.toPath(),LinkOption.NOFOLLOW_LINKS))throw new IOException("离线暂存目录异常");
    File[] entries=folder.listFiles();
    if(entries==null)throw new IOException("无法检查离线暂存目录");
    Arrays.sort(entries,Comparator.comparing(File::getName));
    MessageDigest digest=MessageDigest.getInstance("SHA-256");
    for(File entry:entries){
      String name=entry.getName();
      // A failed atomic write may leave a temp file. It never participates in
      // Gallery reads; preserve it in the bucket but do not interpret it.
      if(name.endsWith(".tmp"))continue;
      if(!name.matches("(?:[0-9]+|done)"))throw new IOException("离线暂存目录内容未知");
      digest.update(name.getBytes(UTF_8));digest.update((byte)0);
      digest.update(heldFileFingerprint(entry).getBytes(UTF_8));digest.update((byte)10);
    }
    return hex(digest.digest());
  }

  private JSONObject quarantineManifest(String identity,File original,File tile) throws Exception {
    return new JSONObject().put("identity",identity)
        .put("original",heldOriginalFingerprint(original)).put("tile",heldFileFingerprint(tile));
  }

  private boolean manifestMatches(JSONObject manifest,String identity,File original,File tile)throws Exception{
    return identity.equals(manifest.getString("identity"))
        &&heldOriginalFingerprint(original).equals(manifest.getString("original"))
        &&heldFileFingerprint(tile).equals(manifest.getString("tile"));
  }

  private void retire(String id,String identity) throws Exception {
    File original=file(id),tile=file(id+".jpg");
    if(!original.exists()&&!tile.exists()){clearRowMemory(id);return;}
    String tag=identity==null?"unknown-"+hex(random(16)):quarantineTag(identity);
    File bucket=file("quarantine/"+id+"/"+tag);
    if(identity!=null) {
      // Row identity comes only from an authenticated index or wire response.
      // Both the path-specific AEAD context and stored text must match before
      // the bucket can ever restore original files to their old cipher names.
      File manifest=new File(bucket,"row");
      File heldOriginal=new File(bucket,"original"),heldTile=new File(bucket,"tile");
      if(manifest.exists()&&(heldOriginal.exists()||heldTile.exists())){
        if(!manifestMatches(readQuarantineManifest(manifest,id,tag),identity,
            heldOriginal.exists()?heldOriginal:original,heldTile.exists()?heldTile:tile))
          throw new IOException("离线缓存身份不一致");
      }else{
        JSONObject record=quarantineManifest(identity,original,tile);
        atomic(manifest,wire.crypt(quarantineContext(id,tag),record.toString().getBytes(UTF_8),true));
      }
    }
    // Invalidate local serving/transfer locks before any rename, including
    // when a partially completed rename fails. Active maps are only published
    // after the whole reconciliation succeeds.
    clearRowMemory(id);
    heldDirty=true;
    heldCleanup.remove(bucket);
    moveCache(original,new File(bucket,"original"));
    moveCache(tile,new File(bucket,"tile"));
  }

  private JSONObject readQuarantineManifest(File row,String id,String tag) throws Exception {
    try(InputStream in=new FileInputStream(row)){
      return new JSONObject(new String(wire.crypt(quarantineContext(id,tag),read(in,4096),false),UTF_8));
    }
  }

  private boolean restoreRetired(String id,long size,double time,String rev) throws Exception {
    // Older sources lacking revisions can retain their current cache, but an
    // omitted/reappearing legacy row lacks a strong exact identity. Keep it
    // quarantined rather than guessing byte equality.
    if(rev.isEmpty())return false;
    String identity=rowIdentity(id,size,time,rev),tag=quarantineTag(identity);
    File bucket=file("quarantine/"+id+"/"+tag),manifest=new File(bucket,"row");
    if(!manifest.isFile())return false;
    File original=new File(bucket,"original"),tile=new File(bucket,"tile");
    try {
      JSONObject record=readQuarantineManifest(manifest,id,tag);
      // During interrupted restore, one file may already be back at its
      // active name. Check that exact frame too before completing the move.
      File activeOriginal=file(id),activeTile=file(id+".jpg");
      if(!manifestMatches(record,identity,original.exists()?original:activeOriginal,
          tile.exists()?tile:activeTile))return false;
      if(activeOriginal.exists()&&original.exists()
          &&!heldOriginalFingerprint(activeOriginal).equals(record.getString("original")))return false;
      if(activeTile.exists()&&tile.exists()
          &&!heldFileFingerprint(activeTile).equals(record.getString("tile")))return false;
    }catch(Exception invalid){return false;}
    heldDirty=true;
    if(!file(id).exists())moveCache(original,file(id));
    if(!file(id+".jpg").exists())moveCache(tile,file(id+".jpg"));
    if(file(id+".jpg").isFile())tiles.add(id);
    // Preserve the proof until the new active index is atomically persisted.
    // If the app stops between the renames and index write, the next feed can
    // recognize these exact active files instead of treating them as orphans.
    if(!original.exists()&&!tile.exists())heldCleanup.add(bucket);
    return true;
  }

  private void forget(String id) {
    clearRowMemory(id);
    remove(file(id));
    file(id + ".jpg").delete();
    // Explicit user-initiated delete is different from list reconciliation.
    remove(file("quarantine/"+id));
    heldDirty=true;
  }

  private long batchEpoch;
  private void replace(JSONArray rows,boolean trustedLocalIndex) throws Exception {
    Map<String, Long> next = new HashMap<>();
    Map<String, Double> times = new HashMap<>();
    Map<String,String> versions=new HashMap<>();
    for (int i = 0; i < rows.length(); i++) {
      JSONObject r = rows.getJSONObject(i);
      String id = r.getString("id");
      long size = r.getLong("bytes");
      if (!id.matches(ID) || size < 0 || size > 1000000L * PART) throw new IOException();
      if (next.put(id, size) != null) throw new IOException();
      double time=r.optDouble("mtime",0);
      if(!Double.isFinite(time))throw new IOException();
      times.put(id,time);
      String rev=r.optString("rev","");
      if(!rev.isEmpty()&&!rev.matches(ID))throw new IOException();
      versions.put(id,rev);
    }
    if(!sizes.equals(next)||!timestamps.equals(times)||!revisions.equals(versions))batchEpoch++;
    Set<String> unchanged=new HashSet<>();
    // All rows are validated before touching any cache files. A transiently
    // omitted row loses its current authorization/visibility, not its bytes.
    for (String id:sizes.keySet()) {
      if (Objects.equals(sizes.get(id),next.get(id)) && Objects.equals(timestamps.get(id),times.get(id))
          && Objects.equals(revisions.get(id),versions.get(id))){
        times.put(id,timestamps.get(id)); // Retain the identity token only for unchanged rows.
        unchanged.add(id);
      }else retire(id,rowIdentity(id,sizes.get(id),timestamps.get(id),revisions.get(id)));
    }
    for(String id:next.keySet()){
      if(unchanged.contains(id)){
        // Retry an interrupted retirement if the old authoritative row returns.
        if(!saved.contains(id)||!file(id+".jpg").isFile())
          restoreRetired(id,next.get(id),times.get(id),versions.get(id));
        continue;
      }
      // An orphan under the active name but not in an authenticated index
      // must not be assigned the incoming revision by filename alone.
      if(!trustedLocalIndex&&(file(id).exists()||file(id+".jpg").exists())){
        // A crash during an exact restore can leave its authenticated manifest
        // and some files at the active name but not yet in the old index.
        if(restoreRetired(id,next.get(id),times.get(id),versions.get(id)))continue;
        retire(id,null);
      }
      restoreRetired(id,next.get(id),times.get(id),versions.get(id));
    }
    revisions.clear();
    revisions.putAll(versions);
    timestamps.clear();
    timestamps.putAll(times);
    items = rows;
    boolean membershipChanged=sizes.size()!=next.size()||unchanged.size()!=next.size();
    sizes.clear();
    sizes.putAll(next);
    heldDirty|=membershipChanged;
    // Never trust a marker merely because its path exists. A cold index is only a
    // directory: check the encrypted marker and part lengths, then authenticate the
    // bytes lazily on first use instead of decrypting the entire library at launch.
    for (String id : next.keySet()) {
      if(saved.contains(id) || !file(id+"/done").isFile())continue;
      try {
        long size=next.get(id);
        String[] marker=new String(load(id+"/done"),UTF_8).split("\n",-1);
        if(size<=0 || marker.length!=2 || !marker[0].equals(Long.toString(size))) {
          damaged.add(id);
          continue;
        }
        int overhead=28+imageType(marker[1]).length()+1;
        long remaining=size;
        for(int i=0;remaining>0;i++){
          long chunk=Math.min(remaining,PART);
          if(file(id+"/"+i).length()!=chunk+overhead)break;
          remaining-=chunk;
        }
        if(remaining==0)saved.add(id);
        else damaged.add(id);
      } catch(InterruptedIOException ignored) {
        /* A cancelled local read is not evidence of corruption. */
      } catch(Exception ignored) {
        damaged.add(id); /* keep resumable parts for repair */
      }
    }
  }

  private void persist() {
    try {
      int excess = tiles.size() - 120;
      for (String id : saved) if (tiles.contains(id)) excess--;
      Iterator<String> it = tiles.iterator();
      while (excess > 0 && it.hasNext()) {
        String id = it.next();
        if (!saved.contains(id)) {
          it.remove();
          file(id + ".jpg").delete();
          excess--;
        }
      }
      String index =
          new JSONObject().put("items", items).put("tiles", new JSONArray(tiles)).toString();
      if (!index.equals(lastIndex)) {
        store("index", index.getBytes(UTF_8));
        lastIndex = index;
        storageError = false;
      }
      // Only after authenticated index persistence, discard empty metadata.
      // No image or partial-original bytes are deleted by this bookkeeping.
      for(File bucket:heldCleanup)
        if(!new File(bucket,"original").exists()&&!new File(bucket,"tile").exists())remove(bucket);
      heldCleanup.clear();
    } catch (Exception e) {
      storageError = true;
    }
  }

  // Count retained identities, not files or paths. This is an inexpensive
  // diagnostic (no image reads/decryption), recomputed only when reconciliation
  // changes metadata. These are not verified or necessarily recoverable images.
  private void countHeld(){
    if(!heldDirty)return;
    Set<String> identified=new HashSet<>(),unknown=new HashSet<>();
    File[] dirs=file("quarantine").listFiles();
    if(dirs!=null)for(File dir:dirs){
      String id=dir.getName();
      if(!id.matches(ID)||!dir.isDirectory())continue;
      File[] buckets=dir.listFiles();
      if(buckets==null)continue;
      for(File bucket:buckets){
        if(!(new File(bucket,"original").exists()||new File(bucket,"tile").exists()))continue;
        if(bucket.getName().matches("[a-f0-9]{64}")&&new File(bucket,"row").isFile())identified.add(id);
        else unknown.add(id);
      }
    }
    File[] active=root.listFiles();
    if(active!=null)for(File f:active){
      String name=f.getName(),id=name.endsWith(".jpg")?name.substring(0,name.length()-4):name;
      if(id.matches(ID)&&!sizes.containsKey(id))unknown.add(id);
    }
    heldRows=identified.size();
    unindexedRows=unknown.size();
    heldDirty=false;
  }

  synchronized JSONObject snapshot() throws Exception {
    countHeld();
    return new JSONObject()
        .put("items", new JSONArray(items.toString()))
        .put("ready", new JSONArray(tiles))
        .put("saved", new JSONArray(saved))
        .put("verified",new JSONArray(verified))
        .put("damaged",new JSONArray(damaged))
        .put("held",heldRows)
        .put("unindexed",unindexedRows)
        .put("storageError", storageError);
  }

  // Optional on the v1 wire. A legacy cache remains usable without a network
  // until a successful list confirms replacement or first supplies a revision.
  private synchronized JSONObject expected(String id) throws JSONException {
    String rev=revisions.get(id);
    return rev==null||rev.isEmpty()?null:new JSONObject().put("rev",rev);
  }

  private JSONObject job(Call call,String id) throws Exception {
    synchronized(jobGuards[id.hashCode() & 3]) {
      call.check();
      Double stamp;
      synchronized(this) {
        stamp=timestamps.get(id);
        if (closed || stamp==null) throw new InterruptedIOException();
        Metadata hit=metadata.get(id);
        if (hit!=null && System.nanoTime()-hit.expires<0) return new JSONObject(hit.text);
      }
      JSONObject data=wire.request(call,"/j/"+id,expected(id)).json();
      synchronized(this) {
        call.check();
        if (closed || stamp!=timestamps.get(id)) throw new InterruptedIOException();
        String text=data.toString();
        if (data.length()>0 && text.length()<=65536) {
          metadata.put(id,new Metadata(text));
          if (metadata.size()>24) metadata.remove(metadata.keySet().iterator().next());
        }
      }
      return data;
    }
  }

  // The bridge may queue a tap behind a newer index. Check the row that was
  // actually displayed before opening an export or forwarding a trash action.
  private synchronized void requireCurrent(String id, JSONObject row) throws RemoteError {
    if (closed || row == null || !sizes.containsKey(id)
        || sizes.get(id) != row.optLong("bytes", -1)
        || timestamps.get(id) != row.optDouble("mtime", 0)
        || !Objects.equals(revisions.get(id),row.optString("rev","")))
      throw new RemoteError("图片已更换，请重新打开");
  }

  synchronized Image forExport(String id, JSONObject row) throws Exception {
    requireCurrent(id, row);
    return original(id);
  }

  JSONObject fetch(Call call, String path) throws Exception {
    return fetch(call, path, null);
  }

  JSONObject fetch(Call call, String path, JSONObject row) throws Exception {
    if (path.equals("/recent")) return snapshot();
    if (path.startsWith("/j/")) return job(call,path.substring(3));
    synchronized (syncLock) {
      JSONObject version=null;
      if (path.startsWith("/d/")) {
        requireCurrent(path.substring(3),row);
        version=expected(path.substring(3));
      } else if(path.startsWith("/tiles/")){
        JSONObject revs=new JSONObject();
        for(String id:path.substring(7).split(",")){
          JSONObject match=expected(id);
          if(match!=null)revs.put(id,match.getString("rev"));
        }
        if(revs.length()>0)version=new JSONObject().put("revs",revs);
      }
      JSONObject data = wire.request(call, path, version).json();
      synchronized (this) {
        call.check();
        if (closed) throw new InterruptedIOException();
        if (path.startsWith("/d/")) {
          String id = path.substring(3);
          if (!data.optBoolean("ok")) throw new IOException();
          batchEpoch++;
          for (int i = items.length() - 1; i >= 0; i--)
            if (items.getJSONObject(i).getString("id").equals(id)) items.remove(i);
          sizes.remove(id);
          timestamps.remove(id);
          revisions.remove(id);
          forget(id);
          persist();
          return data;
        }
        if (data.has("items")) replace(data.getJSONArray("items"),false);
        JSONObject images = data.optJSONObject("tiles");
        if (images != null)
          for (Iterator<String> it = images.keys(); it.hasNext(); ) {
            String id = it.next();
            if (!sizes.containsKey(id)) continue;
            store(id + ".jpg", Base64.getDecoder().decode(images.getString(id)));
            tiles.remove(id);
            tiles.add(id);
          }
        persist();
        if (path.startsWith("/tiles/"))
          return new JSONObject().put("ready", images == null ? new JSONArray() : images.names());
        return snapshot();
      }
    }
  }

  // A bulk job must obtain a real authenticated full response, not mistake a
  // cached listing, /feed/preview or malformed response for a complete scan.
  static final class BatchList {
    final JSONArray rows;final long epoch;
    BatchList(JSONArray rows,long epoch){this.rows=rows;this.epoch=epoch;}
  }
  BatchList batchListing(Call call)throws Exception{
    synchronized(syncLock){
      JSONObject reply=wire.request(call,"/list",null).json();
      JSONArray rows=reply.getJSONArray("items");
      // Reject weak/legacy/incomplete identities before changing current
      // cache visibility; old plugins remain usable for ordinary single images.
      if(rows.length()>20000)throw new RemoteError("图片已更换，请重新打开");
      Set<String> seen=new HashSet<>();
      for(int i=0;i<rows.length();i++){
        call.check();
        JSONObject row=rows.getJSONObject(i);
        String id=row.optString("id",""),rev=row.optString("rev","");
        long size=row.optLong("bytes",-1);
        if(!id.matches(ID)||!rev.matches(ID)||!seen.add(id)||size<=0||size>1000000L*PART||
           !Double.isFinite(row.optDouble("mtime",Double.NaN)))
          throw new RemoteError("图片已更换，请重新打开");
      }
      synchronized(this){
        call.check();
        if(closed)throw new InterruptedIOException();
        replace(rows,false);persist();
        if(storageError)throw new StorageFailure(new IOException("无法写入离线索引"));
        return new BatchList(new JSONArray(items.toString()),batchEpoch);
      }
    }
  }
  synchronized boolean batchEpochMatches(long epoch){return !closed&&batchEpoch==epoch;}
  synchronized boolean batchMatches(JSONArray rows)throws Exception{
    if(closed||rows.length()!=items.length())return false;
    for(int i=0;i<rows.length();i++){
      JSONObject row=rows.getJSONObject(i);
      try{requireCurrent(row.getString("id"),row);}
      catch(RemoteError changed){return false;}
    }
    return true;
  }
  synchronized boolean batchSaved(JSONObject row)throws Exception{
    String id=row.getString("id");
    requireCurrent(id,row);
    return saved.contains(id)&&!damaged.contains(id)&&file(id+"/done").isFile();
  }

  boolean batchVerified(Call call,JSONObject row)throws Exception{
    String id=row.getString("id");
    synchronized(this){
      if(!batchSaved(row))return false;
      if(verified.contains(id))return true;
    }
    // Only previously missing planned rows can reach this path. If an exact
    // quarantined row reappeared, authenticate its recovered parts before
    // crediting their bytes. Existing complete-library rows stay lazy.
    // This local-only scan uses the ID lock to exclude simultaneous repair.
    // It never holds a remote stream, and checks cancellation per local read.
    Object lock=locks.computeIfAbsent(id,k->new Object());
    synchronized(lock){
      call.check();
      synchronized(this){
        if(locks.get(id)!=lock||!batchSaved(row))return false;
        if(verified.contains(id))return true;
      }
      try(InputStream in=original(id).stream){
        byte[] chunk=new byte[65536];
        for(;;){call.check();if(in.read(chunk)<0)break;}
      }catch(InterruptedIOException stale){throw stale;}
      catch(Exception corrupt){
        call.check();
        synchronized(this){requireCurrent(id,row);}
        return false;
      }
      call.check();
      synchronized(this){return locks.get(id)==lock&&batchSaved(row)&&verified.contains(id);}
    }
  }

  static String imageType(String t) throws IOException {
    if (!t.matches("image/(jpeg|png|webp)")) throw new IOException("不支持的图片格式");
    return t;
  }

  interface Progress {
    void report(int percent);
  }

  // Exact authenticated plaintext frontier and only newly received bytes.
  // A resumed local prefix is useful progress but never network throughput.
  interface ByteProgress {
    void report(long authenticated,long networkBytes)throws Exception;
  }

  void prepare(Call call, String id, Progress progress) throws Exception {
    prepare(call,id,null,progress);
  }
  void prepare(Call call,String id,JSONObject pinned,Progress progress)throws Exception{
    prepare(call,id,pinned,progress,null);
  }

  void prepare(Call call,String id,JSONObject pinned,Progress progress,ByteProgress bytes)throws Exception{
    Object lock = locks.computeIfAbsent(id, k -> new Object());
    synchronized (lock) {
      call.check();
      BulkTransfer transfer=bytes==null?null:new BulkTransfer(id,lock);
      try {
      long size;
      JSONObject version;
      boolean complete;
      synchronized (this) {
        call.check();
        if (closed || !sizes.containsKey(id)||locks.get(id)!=lock) throw new InterruptedIOException();
        // Register only while actually owning the ID lock. A cancelled bulk
        // caller waiting behind another reader must never detach that reader.
        // Publication and the stopped/current-lock check share the same
        // monitor as relinquishBulk; no network call can start unchecked.
        if(transfer!=null)bulkTransfers.put(call,transfer);
        call.check();
        if(pinned!=null)requireCurrent(id,pinned);
        size = sizes.get(id);
        version=expected(id);
        complete=saved.contains(id) && !damaged.contains(id) && file(id + "/done").isFile();
      }
      // No external progress callback while holding Gallery.this, preserving
      // the priority coordinator -> Gallery lock order during cancellation.
      if(complete){
        call.check();progress.report(100);
        if(bytes!=null)bytes.report(size,0);
        return;
      }
      if (size == 0) throw new IOException();
      final int total = (int) ((size + PART - 1) / PART);
      class Writer implements Sink {
        int index;
        String mime;

        void acceptBlock(byte[] packet) throws Exception {
          int end = split(packet);
          String t = imageType(new String(packet, 0, end, UTF_8));
          if ((mime != null && !mime.equals(t))
              || packet.length - end - 1 != Math.min(PART, size - (long) index * PART))
            throw new GeneralSecurityException("图片分片不完整");
          mime = t;
        }

        public void accept(Reply part) throws Exception {
          call.check();
          ByteArrayOutputStream packet = new ByteArrayOutputStream();
          packet.write((imageType(part.type) + "\n").getBytes(UTF_8));
          packet.write(part.data);
          byte[] data = packet.toByteArray();
          acceptBlock(data);
          synchronized (Gallery.this) {
            call.check();
            if (closed || locks.get(id) != lock || !Objects.equals(sizes.get(id), size))
              throw new InterruptedIOException();
            store(id + "/" + index, data);
          }
          index++;
          if(bytes!=null)bytes.report(Math.min(size,(long)index*PART),part.data.length);
          if (index < total) progress.report(Math.max(1, (int) (100L * index * PART / size)));
        }
      }
      Writer writer = new Writer();
      while (writer.index < total && file(id + "/" + writer.index).exists()) {
        call.check();
        try {
          writer.acceptBlock(load(id + "/" + writer.index));
          writer.index++;
        } catch (Exception e) {
          break;
        }
      }
      // Report the verified contiguous local prefix in one step (not a
      // percentage estimate). If a cached chunk has become damaged, the
      // reported frontier can be corrected before network recovery starts.
      if(bytes!=null)bytes.report(Math.min(size,(long)writer.index*PART),0);
      // The bulk worker must relinquish bandwidth promptly. Limit its request
      // window to 1 MiB; foreground single-image loading keeps the wider window.
      int maximum=bytes==null?32:4;
      int retries = 0, limit = writer.index > 0 ? 1 : size > 4 * 1024 * 1024 ? 4 : maximum;
      while (writer.index < total) {
        call.check();
        int from = writer.index;
        long start = System.nanoTime();
        try {
          wire.send(
              call,
              "/part/" + id + "/" + from,
              version,
              Math.min(limit, total - from),
              writer,
              retries < 3);
          retries = 0;
          long ms = (System.nanoTime() - start) / 1000000;
          if (ms < 2500) limit = maximum;
          else if (ms < 5000) limit = Math.min(maximum, 2 * limit);
          else if (ms > 10000) limit = Math.max(1, limit / 2);
        } catch (IOException e) {
          call.check();
          if (writer.index > from) retries = 0;
          if (retries++ >= 3) throw e;
          limit = Math.max(1, Math.min(4, writer.index - from));
        }
      }
      call.check();
      synchronized (this) {
        call.check();
        if (closed || locks.get(id) != lock || !Objects.equals(sizes.get(id), size))
          throw new InterruptedIOException();
        store(id + "/done", (size + "\n" + writer.mime).getBytes(UTF_8));
        saved.add(id);
        verified.add(id);
        damaged.remove(id);
        storageError = false;
      }
      progress.report(100);
      } finally {
        // Unregister before unlocking. A later owner that reuses this lock
        // cannot be detached by cancellation of the previous bulk caller.
        if(transfer!=null)bulkTransfers.remove(call,transfer);
      }
    }
  }

  static final class Image {
    final String mime;
    final InputStream stream;

    Image(String mime, InputStream stream) throws IOException {
      this.mime = imageType(mime);
      this.stream = stream;
    }
  }

  // replace() preserves the timestamp object only for an unchanged row.
  // A stale reader must neither mix generations nor erase a repaired replacement.
  private synchronized void checkRow(String id, Double stamp) throws IOException {
    if (closed || stamp != timestamps.get(id)) throw new InterruptedIOException();
  }

  private synchronized void invalidate(String id, Double stamp) {
    if (closed || stamp != timestamps.get(id)) return;
    saved.remove(id);
    verified.remove(id);
    damaged.add(id);
    file(id + "/done").delete();
  }

  Image original(String id) throws Exception {
    Double stamp;
    synchronized(this){
      if(closed || !saved.contains(id))throw new IOException();
      stamp=timestamps.get(id);
    }
    return originalAt(id,stamp);
  }

  private synchronized void completeRead(String id,Double stamp) throws IOException {
    checkRow(id,stamp);
    if(!saved.contains(id))throw new IOException("离线原图已失效");
    verified.add(id);
    damaged.remove(id);
  }

  private Image originalAt(String id,Double stamp) throws Exception {
    long size;
    synchronized(this){
      checkRow(id,stamp);
      if(!saved.contains(id))throw new IOException();
      size=sizes.get(id);
    }
    try {
      String[] done = new String(load(id + "/done"), UTF_8).split("\n",-1);
      checkRow(id,stamp);
      if (size<=0 || done.length!=2 || Long.parseLong(done[0]) != size) throw new IOException();
      imageType(done[1]);
      return new Image(
          done[1],
          new InputStream() {
            int index;
            ByteArrayInputStream block;

            private boolean failed,stopped;
            private long consumed;

            public int read(byte[] buf, int off, int len) throws IOException {
              if(buf==null)throw new NullPointerException();
              if(off<0||len<0||off>buf.length-len)throw new IndexOutOfBoundsException();
              if (failed || stopped) throw new IOException("离线原图已失效");
              if (len == 0) return 0;
              checkRow(id,stamp);
              if (block == null || block.available() == 0) {
                checkRow(id,stamp);
                long left = size - (long) index * PART;
                if (left <= 0) return -1;
                try {
                  byte[] frame = load(id + "/" + index);
                  checkRow(id,stamp);
                  int end = split(frame);
                  if (!new String(frame, 0, end, UTF_8).equals(done[1])
                      || frame.length - end - 1 != Math.min(left, PART)) throw new IOException();
                  block = new ByteArrayInputStream(frame, end + 1, frame.length - end - 1);
                  index++;
                } catch (InterruptedIOException e) {
                  failed=true;
                  throw e;
                } catch (Exception e) {
                  failed = true;
                  invalidate(id,stamp);
                  throw new IOException("离线原图损坏，请重新载入", e);
                }
              }
              int n=block.read(buf,off,len);
              checkRow(id,stamp);
              if(n>0){
                consumed+=n;
                // A decoder may stop before EOF. Only when the last byte was
                // consumed were all parts checked; a partial read/close does
                // not turn a cached thumbnail into a verified original.
                if(consumed==size)completeRead(id,stamp);
              }
              return n;
            }

            public void close(){stopped=true;}

            public int read() throws IOException {
              byte[] b = new byte[1];
              return read(b, 0, 1) < 0 ? -1 : b[0] & 255;
            }
          });
    } catch (InterruptedIOException e) {
      throw e;
    } catch (Exception e) {
      invalidate(id,stamp);
      throw e;
    }
  }

  interface Thumbnailer { byte[] decode(Gallery owner,String id) throws Exception; }

  synchronized boolean local(String id) { return !closed && saved.contains(id); }

  // An authenticated small JPEG tile is independent of the original bytes.
  // It can be displayed cold without decrypting every part of a huge original.
  // Keep same-revision checks on both sides of the small disk read.
  private Image cachedLocalTile(Call call,String id,Double stamp)throws Exception{
    synchronized(this){
      checkRow(id,stamp);
      if(!local(id)||!tiles.contains(id))return null;
    }
    byte[] tile;
    try{tile=load(id+".jpg");}
    catch(InterruptedIOException e){throw e;}
    catch(Exception e){return null;}
    call.check();
    synchronized(this){
      checkRow(id,stamp);
      if(!local(id))throw new IOException();
      if(tile.length==0||tile.length>65536)return null;
      return new Image("image/jpeg",new ByteArrayInputStream(tile));
    }
  }

  // Only missing/corrupt thumbnails are synthesized behind the local decode
  // lock. Cached small tiles don't wait for another photo's original scan.
  Image thumbnail(Call call,String id,Thumbnailer encoder) throws Exception {
    if(!local(id))return image(call,"t",id);
    final Double stamp;
    synchronized(this){
      if(!local(id))throw new IOException();
      stamp=timestamps.get(id);
    }
    call.check();
    Image hit=cachedLocalTile(call,id,stamp);
    if(hit!=null)return hit;
    synchronized(localTiles){
      call.check();
      hit=cachedLocalTile(call,id,stamp);
      if(hit!=null)return hit;
      // Synthesis is allowed only after authenticating every original part.
      // A decoder alone might not read to the end of the image.
      try(InputStream in=originalAt(id,stamp).stream){
        byte[] scratch=new byte[32768];
        while(in.read(scratch)!=-1)call.check();
      }
      call.check();
      byte[] tile=encoder.decode(this,id);
      call.check();
      if(tile==null||tile.length==0||tile.length>65536)throw new IOException();
      synchronized(this){
        checkRow(id,stamp);
        if(!local(id))throw new IOException();
        try{
          store(id+".jpg",tile);
          tiles.add(id);
          persist();
        }catch(StorageFailure ignored){ /* still serve the in-memory tile */ }
        return new Image("image/jpeg",new ByteArrayInputStream(tile));
      }
    }
  }

  Image image(Call call, String kind, String id) throws Exception {
    if (kind.equals("i")) return original(id);
    Double stamp;
    synchronized (this) {
      if (closed || !sizes.containsKey(id)) throw new IOException();
      stamp=timestamps.get(id);
      if (kind.equals("t") && tiles.contains(id)) {
        try {
          return new Image("image/jpeg", new ByteArrayInputStream(load(id + ".jpg")));
        } catch (Exception e) {
          tiles.remove(id);
        }
      }
      if (saved.contains(id)) {
        if(kind.equals("t"))throw new IOException();
        return original(id);
      }
    }
    Reply r = wire.request(call, "/" + kind + "/" + id, expected(id));
    synchronized (this) {
      call.check();
      checkRow(id,stamp);
      if (kind.equals("t") && r.data.length <= 65536) {
        store(id + ".jpg", r.data);
        tiles.add(id);
        persist();
      }
    }
    return new Image(r.type, new ByteArrayInputStream(r.data));
  }
}

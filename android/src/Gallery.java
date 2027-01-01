package cn.dsh.gallery;

import static cn.dsh.gallery.Wire.*;
import static java.nio.charset.StandardCharsets.UTF_8;

import java.io.*;
import java.nio.file.*;
import java.security.GeneralSecurityException;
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
  private final Object localTiles=new Object();
  private final LinkedHashSet<String> tiles = new LinkedHashSet<>();
  private final ConcurrentMap<String, Object> locks = new ConcurrentHashMap<>();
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
  private String lastIndex = "";
  private final Object syncLock = new Object();

  Gallery(Wire wire, File base) throws Exception {
    this.wire = wire;
    root = new File(base, hex(wire.derive("offline")));
    if (file("index").exists())
      try {
        JSONObject value = new JSONObject(new String(load("index"), UTF_8));
        replace(value.getJSONArray("items"));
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

  private void forget(String id) {
    metadata.remove(id);
    saved.remove(id);
    verified.remove(id);
    tiles.remove(id);
    locks.remove(id);
    remove(file(id));
    file(id + ".jpg").delete();
  }

  private void replace(JSONArray rows) throws Exception {
    Map<String, Long> next = new HashMap<>();
    Map<String, Double> times = new HashMap<>();
    Map<String,String> versions=new HashMap<>();
    for (int i = 0; i < rows.length(); i++) {
      JSONObject r = rows.getJSONObject(i);
      String id = r.getString("id");
      long size = r.getLong("bytes");
      if (!id.matches(ID) || size < 0 || size > 1000000L * PART) throw new IOException();
      if (next.put(id, size) != null) throw new IOException();
      times.put(id, r.optDouble("mtime", 0));
      String rev=r.optString("rev","");
      if(!rev.isEmpty()&&!rev.matches(ID))throw new IOException();
      versions.put(id,rev);
    }
    for (String id:sizes.keySet()) {
      if (Objects.equals(sizes.get(id),next.get(id)) && Objects.equals(timestamps.get(id),times.get(id))
          && Objects.equals(revisions.get(id),versions.get(id)))
        times.put(id,timestamps.get(id)); // Retain the identity token only for unchanged rows.
      else forget(id);
    }
    revisions.clear();
    revisions.putAll(versions);
    timestamps.clear();
    timestamps.putAll(times);
    items = rows;
    sizes.clear();
    sizes.putAll(next);
    // Never trust a marker merely because its path exists. A cold index is only a
    // directory: check the encrypted marker and part lengths, then authenticate the
    // bytes lazily on first use instead of decrypting the entire library at launch.
    for (String id : next.keySet()) {
      if(saved.contains(id) || !file(id+"/done").isFile())continue;
      try {
        long size=next.get(id);
        String[] marker=new String(load(id+"/done"),UTF_8).split("\n",-1);
        if(size<=0 || marker.length!=2 || !marker[0].equals(Long.toString(size)))continue;
        int overhead=28+imageType(marker[1]).length()+1;
        long remaining=size;
        for(int i=0;remaining>0;i++){
          long chunk=Math.min(remaining,PART);
          if(file(id+"/"+i).length()!=chunk+overhead)break;
          remaining-=chunk;
        }
        if(remaining==0)saved.add(id);
      } catch(Exception ignored) { /* keep resumable parts for repair */ }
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
    } catch (Exception e) {
      storageError = true;
    }
  }

  synchronized JSONObject snapshot() throws Exception {
    return new JSONObject()
        .put("items", new JSONArray(items.toString()))
        .put("ready", new JSONArray(tiles))
        .put("saved", new JSONArray(saved))
        .put("verified",new JSONArray(verified))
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
          for (int i = items.length() - 1; i >= 0; i--)
            if (items.getJSONObject(i).getString("id").equals(id)) items.remove(i);
          sizes.remove(id);
          timestamps.remove(id);
          revisions.remove(id);
          forget(id);
          persist();
          return data;
        }
        if (data.has("items")) replace(data.getJSONArray("items"));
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

  static String imageType(String t) throws IOException {
    if (!t.matches("image/(jpeg|png|webp)")) throw new IOException("不支持的图片格式");
    return t;
  }

  interface Progress {
    void report(int percent);
  }

  void prepare(Call call, String id, Progress progress) throws Exception {
    Object lock = locks.computeIfAbsent(id, k -> new Object());
    synchronized (lock) {
      call.check();
      long size;
      JSONObject version;
      synchronized (this) {
        if (closed || !sizes.containsKey(id)) throw new IOException();
        size = sizes.get(id);
        version=expected(id);
        if (saved.contains(id) && file(id + "/done").isFile()) {
          progress.report(100);
          return;
        }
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
            if (closed || locks.get(id) != lock || !Objects.equals(sizes.get(id), size))
              throw new InterruptedIOException();
            store(id + "/" + index, data);
          }
          index++;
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
      int retries = 0, limit = writer.index > 0 ? 1 : size > 4 * 1024 * 1024 ? 4 : 32;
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
          if (ms < 2500) limit = 32;
          else if (ms < 5000) limit = Math.min(32, 2 * limit);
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
        if (closed || locks.get(id) != lock || !Objects.equals(sizes.get(id), size))
          throw new InterruptedIOException();
        store(id + "/done", (size + "\n" + writer.mime).getBytes(UTF_8));
        saved.add(id);
        verified.add(id);
        storageError = false;
      }
      progress.report(100);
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
    file(id + "/done").delete();
  }

  Image original(String id) throws Exception {
    long size;
    Double stamp;
    synchronized (this) {
      if (closed || !saved.contains(id)) throw new IOException();
      size = sizes.get(id);
      stamp = timestamps.get(id);
    }
    try {
      String[] done = new String(load(id + "/done"), UTF_8).split("\n");
      checkRow(id,stamp);
      if (Long.parseLong(done[0]) != size) throw new IOException();
      return new Image(
          done[1],
          new InputStream() {
            int index;
            ByteArrayInputStream block;

            private boolean failed;

            public int read(byte[] buf, int off, int len) throws IOException {
              if (failed) throw new IOException("离线原图已失效");
              if (len == 0) return 0;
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
                } catch (Exception e) {
                  failed = true;
                  invalidate(id,stamp);
                  throw new IOException("离线原图损坏，请重新载入", e);
                }
              }
              return block.read(buf, off, len);
            }

            public int read() throws IOException {
              byte[] b = new byte[1];
              return read(b, 0, 1) < 0 ? -1 : b[0] & 255;
            }
          });
    } catch (Exception e) {
      invalidate(id,stamp);
      throw e;
    }
  }

  interface Thumbnailer { byte[] decode(Gallery owner,String id) throws Exception; }

  synchronized boolean local(String id) { return !closed && saved.contains(id); }

  // Every grid request for a saved item stays local. The network sync lock
  // may be held while the PC is offline, so never wait on it here.
  Image thumbnail(Call call,String id,Thumbnailer encoder) throws Exception {
    if(!local(id))return image(call,"t",id);
    synchronized(localTiles){
      call.check();
      Double stamp;
      boolean check,hasTile;
      synchronized(this){
        if(!local(id))throw new IOException();
        stamp=timestamps.get(id);
        check=!verified.contains(id);
        hasTile=tiles.contains(id);
      }
      byte[] tile=null;
      if(hasTile)try{tile=load(id+".jpg");}catch(Exception ignored){ }
      if(check){
        try(InputStream in=original(id).stream){
          byte[] scratch=new byte[32768];
          while(in.read(scratch)!=-1)call.check();
        }
      }
      boolean generated=tile==null;
      if(generated)tile=encoder.decode(this,id);
      call.check();
      if(tile==null||tile.length==0||tile.length>65536)throw new IOException();
      synchronized(this){
        if(!local(id)||stamp!=timestamps.get(id))throw new InterruptedIOException();
        verified.add(id);
        if(generated)try{
          store(id+".jpg",tile);
          tiles.add(id);
          persist();
        }catch(StorageFailure ignored){ /* still serve the in-memory tile */ }
      }
      return new Image("image/jpeg",new ByteArrayInputStream(tile));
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

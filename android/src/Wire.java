package cn.dsh.gallery;

import static java.nio.charset.StandardCharsets.UTF_8;

import java.io.*;
import java.net.*;
import java.security.*;
import java.util.*;
import java.util.zip.*;
import javax.crypto.*;
import javax.crypto.spec.*;
import org.json.*;

/** The PC's v1 protocol. Only the transport is substituted in loopback tests. */
final class Wire {
  static final int PART = 256 * 1024;
  static final String ID = "[a-f0-9]{32}";
  static final String HOST =
      "https://[a-z0-9-]+\\.(?:trycloudflare\\.com|free\\.pinggy\\.net|run\\.pinggy-free\\.link)";
  static final SecureRandom RNG = new SecureRandom();

  static byte[] random(int n) {
    byte[] b = new byte[n];
    RNG.nextBytes(b);
    return b;
  }

  static String hex(byte[] b) {
    StringBuilder s = new StringBuilder();
    for (byte x : b) s.append(Integer.toHexString(256 + (x & 255)).substring(1));
    return s.toString();
  }

  static byte[] parseKey(String s) throws IOException {
    s = s.replaceAll("[\\s-]", "").toLowerCase(Locale.ROOT);
    if (!s.matches(ID)) throw new IOException("请输入 32 位十六进制配对码");
    byte[] b = new byte[16];
    for (int i = 0; i < 16; i++) b[i] = (byte) Integer.parseInt(s.substring(2 * i, 2 * i + 2), 16);
    return b;
  }

  final byte[] key;

  interface Transport {
    HttpURLConnection connect(String url) throws IOException;
  }

  final Transport transport;
  // Native-only, derived from an AndroidKeyStore key for the active pairing.
  private volatile String chatDeviceProof;

  void setChatDeviceProof(String proof) {
    if(proof!=null&&!proof.matches("[a-f0-9]{64}"))throw new IllegalArgumentException("invalid identity");
    chatDeviceProof=proof;
  }

  boolean hasChatDeviceIdentity(){return chatDeviceProof!=null;}
  private JSONObject chatFrame(JSONObject source)throws JSONException {
    if(source==null)return null;
    JSONObject frame=new JSONObject(source.toString());
    // WebView never supplies its own authenticated principal.
    frame.remove("deviceProof");
    if(chatDeviceProof!=null)frame.put("deviceProof",chatDeviceProof);
    return frame;
  }

  Wire(byte[] key, Transport transport) {
    this.key = key;
    this.transport = transport;
  }

  byte[] derive(String purpose) throws Exception {
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(key, "HmacSHA256"));
    return mac.doFinal(("dsh-gallery/v1/" + purpose).getBytes(UTF_8));
  }

  // v1 stores nonce | tag | ciphertext. JCA expects ciphertext | tag.
  byte[] crypt(String purpose, byte[] src, boolean encrypt) throws Exception {
    if (!encrypt && src.length < 28) throw new GeneralSecurityException();
    byte[] nonce = encrypt ? random(12) : Arrays.copyOf(src, 12);
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(
        encrypt ? Cipher.ENCRYPT_MODE : Cipher.DECRYPT_MODE,
        new SecretKeySpec(derive(purpose), "AES"),
        new GCMParameterSpec(128, nonce));
    if (encrypt) {
      byte[] sealed = c.doFinal(src), out = new byte[src.length + 28];
      System.arraycopy(nonce, 0, out, 0, 12);
      System.arraycopy(sealed, src.length, out, 12, 16);
      System.arraycopy(sealed, 0, out, 28, src.length);
      return out;
    }
    byte[] combined = new byte[src.length - 12];
    System.arraycopy(src, 28, combined, 0, src.length - 28);
    System.arraycopy(src, 12, combined, src.length - 28, 16);
    return c.doFinal(combined);
  }

  static byte[] read(InputStream in, int max) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] b = new byte[32768];
    int n;
    while ((n = in.read(b)) != -1) {
      if (out.size() + n > max) throw new IOException("数据超过上限");
      out.write(b, 0, n);
    }
    return out.toByteArray();
  }

  static class Call {
    java.util.function.IntConsumer uploading;
    volatile boolean stopped;
    volatile HttpURLConnection running;

    // Foreground-only bulk jobs keep discovery/failover on their guarded call.
    // Ordinary interactive/gallery polling may still renew asynchronously.
    boolean allowBackgroundRefresh(){return true;}

    void check() throws InterruptedIOException {
      if (stopped || Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
    }

    void stop() {
      stopped = true;
      HttpURLConnection c = running;
      if (c != null) c.disconnect();
    }
  }

  interface Handler<T> {
    T receive(String type, DataInputStream in) throws Exception;
  }

  private <T> T http(Call call, String url, byte[] packet, int timeout, Handler<T> handler)
      throws Exception {
    return http(call,url,packet,timeout,null,handler);
  }

  private <T> T http(Call call,String url,byte[] packet,int timeout,String uploadProof,Handler<T> handler)
      throws Exception {
    call.check();
    HttpURLConnection c = transport.connect(url);
    call.running = c;
    boolean received=false;
    try {
      call.check();
      c.setUseCaches(false);
      c.setInstanceFollowRedirects(false);
      c.setConnectTimeout(Math.min(timeout, 12000));
      c.setReadTimeout(timeout);
      c.setRequestProperty("Accept-Encoding", "identity");
      if (packet != null) {
        c.setDoOutput(true);
        c.setRequestMethod("POST");
        c.setFixedLengthStreamingMode(packet.length);
        c.setRequestProperty("Content-Type", "application/octet-stream");
        if(uploadProof!=null)c.setRequestProperty("X-DSH-Chat-Upload",uploadProof);
        try (OutputStream o = c.getOutputStream()) {
          o.write(packet);
        }
      }
      if (c.getResponseCode() != 200) throw new IOException("通道暂不可用");
      try (DataInputStream in = new DataInputStream(c.getInputStream())) {
        T result=handler.receive(c.getContentType(), in);
        received=true;
        return result;
      }
    } finally {
      call.running = null;
      // A normally closed stream can return its connection to the platform pool.
      if (!received || call.stopped) c.disconnect();
    }
  }

  private static final long ADDRESS_REFRESH=60000, ADDRESS_VALIDITY=43200000L;
  // At most one opportunistic refresh for the whole app, no queued work. A
  // dropped refresh is merely deferred; an explicit cold/failure lookup remains synchronous.
  private static final java.util.concurrent.ThreadPoolExecutor ADDRESS_WORKER =
      new java.util.concurrent.ThreadPoolExecutor(0,1,10,java.util.concurrent.TimeUnit.SECONDS,
        new java.util.concurrent.SynchronousQueue<>(), task->{
          Thread t=new Thread(task,"dsh-address-refresh");t.setDaemon(true);return t;
        },new java.util.concurrent.ThreadPoolExecutor.AbortPolicy());
  private final java.util.concurrent.atomic.AtomicBoolean refreshing=new java.util.concurrent.atomic.AtomicBoolean();
  private static final class Route {
    final String address,backup; final long expiry;
    Route(String address,String backup,long expiry){this.address=address;this.backup=backup;this.expiry=expiry;}
  }
  private volatile Route route=new Route("","",0);
  private volatile long checked=0,routeRevision=0;
  private long coldRetryAfter=0;

  private static final class Announcement {
    final String first,second;
    final long expiry;
    Announcement(String first,String second,long expiry){this.first=first;this.second=second;this.expiry=expiry;}
  }

  private boolean addressValid(Route r){return !r.address.isEmpty()&&r.expiry-System.nanoTime()>0;}

  private Announcement discover(Call call,int timeout) throws Exception {
    String channel = "https://ntfy.sh/dsg-" + hex(derive("topic")).substring(0, 40);
    // Bound complete reads as well as socket-idle timeout. The response is
    // small; do not let a slow drip occupy the opportunistic worker indefinitely.
    final long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(timeout);
    JSONObject a = http(call,channel + "/json?poll=1&since=latest",null,timeout,(type,in)->{
      ByteArrayOutputStream out=new ByteArrayOutputStream();
      byte[] bytes=new byte[8192];int n;
      while((n=in.read(bytes))!=-1){
        call.check();
        if(System.nanoTime()>=deadline||out.size()+n>65536)throw new IOException("地址同步超时或超限");
        out.write(bytes,0,n);
      }
      if(System.nanoTime()>=deadline)throw new IOException("地址同步超时");
      String msgText=new String(out.toByteArray(), UTF_8).trim();
      if(msgText.isEmpty())throw new IOException("未找到电脑");
      String msg=new JSONObject(msgText.substring(msgText.lastIndexOf('\n')+1)).getString("message");
      return new JSONObject(new String(crypt("address",Base64.getUrlDecoder().decode(msg),false), UTF_8));
    });
    String first=a.getString("url"),second=a.optString("backup","");
    long t=a.getLong("time"),now=System.currentTimeMillis();
    if(!first.matches(HOST)||t<=now-ADDRESS_VALIDITY||t>now+ADDRESS_VALIDITY)
      throw new IOException("地址无效或已过期");
    if(!second.matches(HOST)||second.equals(first))second="";
    return new Announcement(first,second,System.nanoTime()+java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(Math.min(ADDRESS_VALIDITY,t+ADDRESS_VALIDITY-now)));
  }

  // Keep the functioning route if it is still in the renewed authenticated
  // announcement. A failed route is only replaced by the other permitted host.
  private void adopt(Announcement next,String failed) {
    String current=route.address,address;
    if(!current.isEmpty()&&!current.equals(failed)&&(current.equals(next.first)||current.equals(next.second)))
      address=current;
    else address=next.first.equals(failed)&&!next.second.isEmpty()?next.second:next.first;
    String alternate=address.equals(next.first)?next.second:next.first;
    route=new Route(address,alternate.equals(failed)?"":alternate,next.expiry);
    routeRevision++;
  }

  private void refreshIfDue(){
    long now=System.currentTimeMillis();
    if(now-checked<ADDRESS_REFRESH||!refreshing.compareAndSet(false,true))return;
    // Charge the attempt even when discovery is unavailable or the worker is
    // busy, so a fast list poll never floods the address service.
    checked=now;
    long revision=routeRevision;
    try {
      ADDRESS_WORKER.execute(()->{
        try{
          Announcement next=discover(new Call(),4500);
          synchronized(Wire.this){if(revision==routeRevision)adopt(next,null);}
        }catch(Exception unavailable){/* existing unexpired route remains usable */}
        finally{refreshing.set(false);}
      });
    }catch(java.util.concurrent.RejectedExecutionException busy){refreshing.set(false);}
  }

  synchronized String locate(Call call,String failed) throws Exception {
    call.check();
    Route old=route;
    if(addressValid(old)&&!old.address.equals(failed))return old.address;
    // A known backup is immediately selected on a failed route. Do not wait
    // for an unrelated address service refresh.
    if(addressValid(old)&&!old.backup.isEmpty()&&old.address.equals(failed)){
      route=new Route(old.backup,"",old.expiry);routeRevision++;return old.backup;
    }
    if(!addressValid(old)&&coldRetryAfter!=0&&coldRetryAfter-System.nanoTime()>0)
      throw new IOException("正在重新寻找电脑，请稍后再试");
    routeRevision++;checked=System.currentTimeMillis();
    try{adopt(discover(call,addressValid(old)?4500:12000),failed);coldRetryAfter=0;}
    catch(Exception e){
      if(!addressValid(route)){
        if(!call.stopped)coldRetryAfter=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(4);
        throw e;
      }
    }
    call.check();
    if(!addressValid(route))throw new IOException("电脑地址已过期，请重新连接");
    return route.address;
  }

  static int split(byte[] packet) throws IOException {
    for (int i = 0; i < packet.length && i < 1024; i++) if (packet[i] == 10) return i;
    throw new IOException("报文不完整");
  }

  static final class Reply {
    final String type;
    final byte[] data;

    Reply(String type, byte[] data) {
      this.type = type;
      this.data = data;
    }

    JSONObject json() throws JSONException {
      return new JSONObject(new String(data, UTF_8));
    }
  }

  static class RemoteError extends Exception {
    RemoteError(String message) {
      super(message);
    }
  }

  interface Sink {
    void accept(Reply part) throws Exception;
  }

  static final int DRAW_LIMIT=12288, UPLOAD_LIMIT=1<<20, PIECE=8192;
  static final int CHAT_FAST_PART=128*1024, CHAT_UPLOAD_LIMIT=192*1024;

  // Do not increase the unauthenticated HTTP body limit. Each v1 envelope is
  // measured after JSON encoding and authenticated separately with a fresh ID.
  private static boolean advancedDraw(JSONObject input) {
    return input.has("steps") || input.has("cfg") || input.has("sampler_name")
        || input.has("scheduler") || input.has("reference_task");
  }

  private Reply upload(Call call,JSONObject input) throws Exception {
    byte[] bytes=input.toString().getBytes(UTF_8);
    if(bytes.length>UPLOAD_LIMIT)throw new RemoteError("任务超过 1 MiB，已保留全部文本，请减少内容后提交");
    String task=input.getString("task");
    if(!task.matches(ID))throw new RemoteError("任务编号无效");
    JSONObject ping=request(call,"/draw",new JSONObject().put("op","ping").put("capabilities",true)).json();
    if(advancedDraw(input) && ping.optInt("jobs")!=2)
      throw new RemoteError("电脑插件不支持高级工作流参数，请更新后再试");
    JSONObject caps=ping.optJSONObject("upload");
    if(caps==null || caps.optInt("version")!=1 || caps.optInt("part")!=PIECE ||
        caps.optInt("max")<bytes.length || (input.has("negative_prompt")&&!caps.optBoolean("negative")))
      throw new RemoteError("电脑尚不支持长提示词或独立负面提示词，请更新电脑工作流扩展。原文已保留");
    String digest=hex(MessageDigest.getInstance("SHA-256").digest(bytes));
    JSONObject offer=new JSONObject().put("op","begin").put("task",task)
        .put("size",bytes.length).put("digest",digest);
    JSONObject ready=request(call,"/draw",offer).json();
    String sid=ready.getString("sid");
    int start=ready.getInt("next"), total=(bytes.length+PIECE-1)/PIECE;
    if(!"ready".equals(ready.optString("state")) || !sid.matches(ID) || start<0 || start>total)
      throw new RemoteError("电脑返回了无效上传会话");
    boolean finishing=false;
    try {
      for(int i=start;i<total;i++){
        call.check();
        byte[] part=Arrays.copyOfRange(bytes,i*PIECE,Math.min(bytes.length,(i+1)*PIECE));
        JSONObject message=new JSONObject().put("op","piece").put("task",task).put("sid",sid)
            .put("index",i).put("data",Base64.getUrlEncoder().withoutPadding().encodeToString(part));
        JSONObject reply=request(call,"/draw",message).json();
        if(!"received".equals(reply.optString("state")) || reply.optInt("next")!=i+1)
          throw new RemoteError("分片未确认，请重试");
        if(call.uploading!=null)call.uploading.accept((i+1)*100/total);
      }
      call.check();
      finishing=true;
      return request(call,"/draw",new JSONObject().put("op","finish").put("task",task).put("sid",sid));
    } finally {
      Arrays.fill(bytes,(byte)0);
      // Network interruptions keep the same resumable task. Explicit stop releases staging.
      if(!finishing && call.stopped)try{
        send(new Call(),"/draw",new JSONObject().put("op","cancel").put("task",task).put("sid",sid),0,null,false);
      }catch(Exception ignored){} // bounded server expiry if the device is offline
    }
  }

  private Reply chatUpload(Call call,JSONObject input)throws Exception {
    // The nested payload is independently scoped by session/grant and never carries a supplied credential.
    JSONObject nested=new JSONObject(input.toString());nested.remove("deviceProof");
    byte[] bytes=nested.toString().getBytes(UTF_8);
    if(bytes.length>4*1024*1024)throw new RemoteError("对话附件超过 4 MiB，请减少图片或文字");
    String task=input.getString("task"),grant=input.getString("grant");
    String session=input.optString("session","");
    try{
      JSONObject begin=new JSONObject().put("op","begin").put("task",task).put("grant",grant)
        .put("size",bytes.length).put("digest",hex(MessageDigest.getInstance("SHA-256").digest(bytes)));
      if(!session.isEmpty())begin.put("session",session);
      int preferred=CHAT_FAST_PART;
      for(;;){
        JSONObject ready=send(call,"/chat",begin.put("part",preferred),0,null,true).json();
        int partSize=ready.getInt("part");
        // Previous desktop versions ignore the proposed size and still
        // return 8 KiB. Never send a large envelope unless it opted in.
        if(partSize!=PIECE&&(partSize!=CHAT_FAST_PART||preferred!=CHAT_FAST_PART))
          throw new RemoteError("电脑返回无效上传状态");
        int total=(bytes.length+partSize-1)/partSize,start=ready.getInt("next");
        if(start<0||start>total)throw new RemoteError("电脑返回无效上传状态");
        if(call.uploading!=null)call.uploading.accept((int)(Math.min((long)bytes.length,(long)start*partSize)*100/bytes.length));
        boolean fallback=false;
        for(int i=start;i<total;i++){
          call.check();byte[] part=Arrays.copyOfRange(bytes,i*partSize,Math.min(bytes.length,(i+1)*partSize));
          JSONObject frame=new JSONObject().put("op","piece").put("task",task).put("grant",grant)
            .put("index",i).put("data",Base64.getUrlEncoder().withoutPadding().encodeToString(part));
          if(!session.isEmpty())frame.put("session",session);
          try{
            if(send(call,"/chat",frame,0,null,true).json().getInt("next")!=i+1)throw new RemoteError("对话分片未确认");
          }catch(IOException unavailable){
            call.check();
            if(partSize!=CHAT_FAST_PART)throw unavailable;
            // A relay may reject a larger authenticated request. Renegotiate
            // the SAME staged task once, never a second native submission.
            // Already verified bytes are returned as the legacy next index.
            preferred=PIECE;fallback=true;break;
          }
          if(call.uploading!=null)call.uploading.accept((int)(Math.min((long)bytes.length,(long)(i+1)*partSize)*100/bytes.length));
        }
        if(!fallback)break;
      }
      JSONObject finish=new JSONObject().put("op","finish").put("task",task).put("grant",grant);
      if(!session.isEmpty())finish.put("session",session);
      return send(call,"/chat",finish,0,null,true);
    }finally{Arrays.fill(bytes,(byte)0);}
  }

  Reply request(Call call, String path, JSONObject input) throws Exception {
    return send(call, path, input, 0, null, true);
  }

  Reply send(Call call, String path, JSONObject input, int count, Sink sink, boolean retry)
      throws Exception {
    Route selected=route;
    String current=selected.address;
    if(!addressValid(selected))current=locate(call,null);
    else if(call.allowBackgroundRefresh()&&(path.equals("/list")||path.equals("/feed")||path.equals("/meta")||path.equals("/draw")&&input!=null&&"ping".equals(input.optString("op"))))refreshIfDue();
    String id = hex(random(16));
    long time=System.currentTimeMillis();
    boolean delete = path.startsWith("/d/");
    JSONObject req =
        new JSONObject()
            .put("method", delete ? "DELETE" : path.equals("/chat") || path.equals("/draw") ? "POST" : "GET")
            .put("path", path)
            .put("time", time)
            .put("id", id)
            .put("input", path.equals("/chat") ? chatFrame(input) : input);
    if (count > 0) req.put("count", count);
    byte[] plainRequest = req.toString().getBytes(UTF_8);
    // AES-GCM envelope carries a 12-byte nonce and a 16-byte tag.
    boolean largeChatPiece=false;
    if(path.equals("/draw") && input!=null){
      if("submit".equals(input.optString("op")) && (plainRequest.length+28>DRAW_LIMIT || input.has("negative_prompt") || advancedDraw(input)))
        return upload(call,input);
      if(plainRequest.length+28>DRAW_LIMIT)throw new RemoteError("加密分片超过 12 KiB");
    }
    if(path.equals("/chat")&&input!=null){
      if("submit".equals(input.optString("op"))&&plainRequest.length+28>DRAW_LIMIT)return chatUpload(call,input);
      if(plainRequest.length+28>DRAW_LIMIT){
        if(!"piece".equals(input.optString("op"))||plainRequest.length+28>CHAT_UPLOAD_LIMIT)
          throw new RemoteError("对话加密分片超过上限");
        largeChatPiece=true;
      }
    }
    byte[] data = crypt("request", plainRequest, true);
    String uploadProof=null;
    if(largeChatPiece){
      String digest=hex(MessageDigest.getInstance("SHA-256").digest(data));
      Mac admission=Mac.getInstance("HmacSHA256");
      admission.init(new SecretKeySpec(derive("chat-upload-admission/v1"),"HmacSHA256"));
      String mac=hex(admission.doFinal(("POST /v1 /chat piece."+id+"."+time+"."+data.length+"."+digest).getBytes(UTF_8)));
      uploadProof=id+"."+time+"."+digest+"."+mac;
    }
    try {
      int timeout =
          input!=null && "cancel".equals(input.optString("op")) ? 4000 :
          count > 0 || path.equals("/list") || path.equals("/meta")
              ? 12000
              : path.equals("/feed") ? 20000 : 60000;
      return http(
          call,
          current + "/v1",
          data,
          timeout,
          uploadProof,
          (type, in) -> {
            if (sink != null && "application/x-dsh-gallery-parts".equals(type)) {
              for (int n = 0; n < count; n++) {
                call.check();
                int len = in.readInt();
                if (len < 29 || len > PART + 128) throw new IOException("分片长度异常");
                byte[] frame = new byte[len];
                in.readFully(frame);
                byte[] part = crypt("part/" + id + "/" + n, frame, false);
                int end = split(part);
                sink.accept(
                    new Reply(
                        new String(part, 0, end, UTF_8),
                        Arrays.copyOfRange(part, end + 1, part.length)));
              }
              return null;
            }
            int maxReply=path.equals("/chat")?2*1024*1024:path.startsWith("/v/") ? 768*1024 : 64 << 20;
            byte[] plain = crypt("reply/" + id, read(in, maxReply), false);
            int end = split(plain);
            JSONObject head = new JSONObject(new String(plain, 0, end, UTF_8));
            byte[] bytes = Arrays.copyOfRange(plain, end + 1, plain.length);
            if (head.optBoolean("compressed")) {
              Inflater z = new Inflater(true);
              try (InflaterInputStream stream =
                  new InflaterInputStream(new ByteArrayInputStream(bytes), z)) {
                bytes = read(stream, maxReply);
              } finally {
                z.end();
              }
            }
            Reply reply = new Reply(head.getString("type"), bytes);
            if (head.getInt("status") != 200)
              throw new RemoteError(reply.json().optString("error", "电脑拒绝了请求"));
            if (sink != null) sink.accept(reply);
            return reply;
          });
    } catch (IOException e) {
      call.check();
      // A lost response does not mean the desktop missed the command.
      // Only reads and the idempotent upload staging steps may be retried.
      if (path.equals("/chat") && input != null) {
        String op = input.optString("op");
        if (op.equals("submit") || op.equals("finish")) {
          String task = input.getString("task"), grant = input.getString("grant");
          try {
            JSONObject receipt=new JSONObject().put("op","snapshot").put("grant",grant).put("receipt",task);
            if(input.has("session"))receipt.put("session",input.getString("session"));
            Reply reply = request(call,path,receipt);
            JSONObject state = reply.json();
            if (!state.optBoolean("available") || !grant.equals(state.optString("grant")) ||
                input.has("session")&&!input.getString("session").equals(state.optString("session")))
              throw new RemoteError("会话授权已变化");
            if (task.equals(state.optString("receipt"))) return reply;
          } catch (IOException unavailable) {
            call.check();
          }
        }
        if (!op.matches("ping|directory|snapshot|models|draw_result|begin|piece"))
          throw new RemoteError("未收到电脑确认，请核对会话。操作不会自动重发");
      }
      if (retry && !delete && !path.startsWith("/v/")) {
        if (current.equals(route.address)) locate(call, current);
        if (sink == null) return send(call, path, input, 0, null, false);
      }
      throw e;
    }
  }
}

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
    volatile boolean stopped;
    volatile HttpURLConnection running;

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

  private volatile String address = "", backup = "";
  private volatile long checked = 0;

  synchronized String locate(Call call, String failed) throws Exception {
    if (!address.isEmpty()
        && !address.equals(failed)
        && System.currentTimeMillis() - checked < 60000) return address;
    if (!backup.isEmpty() && address.equals(failed)) {
      address = backup;
      backup = "";
      return address;
    }
    String channel = "https://ntfy.sh/dsg-" + hex(derive("topic")).substring(0, 40);
    try {
      JSONObject a =
          http(
              call,
              channel + "/json?poll=1&since=latest",
              null,
              address.isEmpty() ? 12000 : 4500,
              (type, in) -> {
                String s = new String(read(in, 65536), UTF_8).trim();
                if (s.isEmpty()) throw new IOException("未找到电脑");
                String msg =
                    new JSONObject(s.substring(s.lastIndexOf('\n') + 1)).getString("message");
                return new JSONObject(
                    new String(crypt("address", Base64.getUrlDecoder().decode(msg), false), UTF_8));
              });
      String first = a.getString("url"), second = a.optString("backup", "");
      long t = a.getLong("time"), now = System.currentTimeMillis();
      if (!first.matches(HOST) || t < now - 43200000L || t > now + 43200000L)
        throw new IOException("地址无效或已过期");
      if (!second.matches(HOST) || second.equals(first)) second = "";
      address = first.equals(failed) && !second.isEmpty() ? second : first;
      backup = second.equals(address) || second.equals(failed) ? "" : second;
      checked = now;
    } catch (Exception e) {
      if (address.isEmpty()) throw e;
    }
    return address;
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

  Reply request(Call call, String path, JSONObject input) throws Exception {
    return send(call, path, input, 0, null, true);
  }

  Reply send(Call call, String path, JSONObject input, int count, Sink sink, boolean retry)
      throws Exception {
    String current = address;
    if (current.isEmpty() || (path.equals("/list") && System.currentTimeMillis() - checked > 60000))
      current = locate(call, null);
    String id = hex(random(16));
    boolean delete = path.startsWith("/d/");
    JSONObject req =
        new JSONObject()
            .put("method", delete ? "DELETE" : input != null ? "POST" : "GET")
            .put("path", path)
            .put("time", System.currentTimeMillis())
            .put("id", id)
            .put("input", input);
    if (count > 0) req.put("count", count);
    byte[] plainRequest = req.toString().getBytes(UTF_8);
    // AES-GCM envelope carries a 12-byte nonce and a 16-byte tag.
    if (path.equals("/draw") && plainRequest.length + 28 > 12288)
      throw new RemoteError("请求超过 12 KiB 加密传输上限，内容已保留，请缩短后再提交");
    byte[] data = crypt("request", plainRequest, true);
    try {
      int timeout =
          count > 0 || path.equals("/list") || path.equals("/meta")
              ? 12000
              : path.equals("/feed") ? 20000 : 60000;
      return http(
          call,
          current + "/v1",
          data,
          timeout,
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
            int maxReply=path.startsWith("/v/") ? 768*1024 : 64 << 20;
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
      if (retry && !delete && !path.startsWith("/v/")) {
        if (current.equals(address)) locate(call, current);
        if (sink == null) return send(call, path, input, 0, null, false);
      }
      throw e;
    }
  }
}

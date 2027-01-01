package cn.dsh.gallery;

import static cn.dsh.gallery.Wire.*;

import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import org.json.*;

public class Regression {
  static String digest(InputStream stream) throws Exception {
    return hex(MessageDigest.getInstance("SHA-256").digest(read(stream, 10 << 20)));
  }

  public static void main(String[] args) throws Exception {
    File dir = Files.createTempDirectory("gallery-test").toFile();
    try {
      String id = args[3];
      byte[] secret = parseKey(args[0].toUpperCase().replaceFirst("(.{8})", " $1 - "));
      assert hex(secret).equals(args[0]);
      try {
        parseKey("1234");
        throw new AssertionError();
      } catch (IOException expected) {
      }
      boolean[] backup = {false}, offline = {false};
      Wire wire =
          new Wire(
              secret,
              url -> {
                if (offline[0]) throw new AssertionError("no network allowed");
                String local;
                if (url.startsWith("https://ntfy.sh/"))
                  local = url.replace("https://ntfy.sh", args[2]);
                else if (url.equals("https://a.trycloudflare.com/v1")
                    || url.equals("https://b.free.pinggy.net/v1")) {
                  if (url.contains("pinggy")) backup[0] = true;
                  local = args[1] + "/v1";
                } else throw new AssertionError(url);
                return (HttpURLConnection) new URL(local).openConnection(Proxy.NO_PROXY);
              });
      Call call = new Call();
      for (String mode : new String[] {"host", "stale", "damaged", "redirect", "wrongkey"}) {
        Wire invalid =
            new Wire(
                mode.equals("wrongkey") ? random(16) : secret,
                url -> {
                  if (!url.startsWith("https://ntfy.sh/"))
                    throw new AssertionError("invalid address accepted");
                  return (HttpURLConnection)
                      new URL(url.replace("https://ntfy.sh", args[2]) + "&case=" + mode)
                          .openConnection(Proxy.NO_PROXY);
                });
        try {
          invalid.request(call, "/meta", null);
          throw new AssertionError(mode);
        } catch (IOException | GeneralSecurityException expected) {
        }
      }
      System.out.println(
          "PASS wrong pairing, stale, corrupted and out-of-domain announcements, no redirects");
      assert wire.request(call, "/meta", null).json().getBoolean("ok");
      assert !"https://a.trycloudflare.com.example.com".matches(HOST);
      byte[] bad = wire.crypt("test", random(128), true);
      bad[12] ^= 1;
      try {
        wire.crypt("test", bad, false);
        throw new AssertionError();
      } catch (GeneralSecurityException expected) {
      }
      Gallery g = new Gallery(wire, dir);
      assert g.fetch(call, "/feed").getJSONArray("items").length() == 1;
      long start=System.nanoTime();
      assert g.fetch(call, "/j/" + id).getString("prompt").equals("测试");
      long fetched=System.nanoTime();
      offline[0]=true;
      assert g.fetch(call, "/j/" + id).getInt("seed")==0;
      System.out.println("metadata loopback us="+(fetched-start)/1000+" memory hit us="+(System.nanoTime()-fetched)/1000);
      offline[0]=false;
      byte[] block=random(PART);
      long crypto=System.nanoTime();
      for (int i=0;i<10;i++) assert Arrays.equals(block,wire.crypt("bench",wire.crypt("bench",block,true),false));
      System.out.println("256 KiB crypto roundtrip mean us="+(System.nanoTime()-crypto)/10000);
      assert Arrays.equals(g.image(call, "t", id).stream.readAllBytes(), "abc".getBytes());
      List<Integer> progress = new ArrayList<>();
      Call pause = new Call();
      try {
        g.prepare(
            pause,
            id,
            n -> {
              progress.add(n);
              if (n > 20) pause.stop();
            });
        throw new AssertionError();
      } catch (InterruptedIOException expected) {
      }
      assert backup[0];
      assert g.snapshot().getJSONArray("saved").length() == 0;
      g.close(false);
      g = new Gallery(wire, dir);
      g.prepare(call, id, progress::add);
      assert progress.get(progress.size() - 1) == 100;
      for (int n = 1; n < progress.size(); n++) assert progress.get(n) > progress.get(n - 1);
      assert !Files.readString(
              g.file("index").toPath(), java.nio.charset.StandardCharsets.ISO_8859_1)
          .contains(id);
      g.close(false);
      offline[0] = true;
      g = new Gallery(wire, dir);
      assert g.snapshot().getJSONArray("saved").length() == 1;
      assert g.snapshot().getJSONArray("ready").length() == 1;
      assert digest(g.original(id).stream).equals(args[4]);
      Path chunk = g.file(id + "/0").toPath();
      byte[] modified = Files.readAllBytes(chunk);
      modified[49] ^= 1;
      Files.write(chunk, modified);
      InputStream broken = g.original(id).stream;
      for (int attempt = 0; attempt < 2; attempt++) {
        try {
          broken.read();
          throw new AssertionError("a corrupt part must never be skipped");
        } catch (IOException expected) {
        }
      }
      assert g.snapshot().getJSONArray("saved").length() == 0;
      modified[49] ^= 1;
      Files.write(chunk, modified);
      g.prepare(call, id, p -> {});
      assert digest(g.original(id).stream).equals(args[4]);
      // A truncated completion marker can be rebuilt entirely from authenticated local parts.
      Files.write(g.file(id + "/done").toPath(), new byte[] {1, 2, 3});
      try {
        g.original(id);
        throw new AssertionError("marker");
      } catch (GeneralSecurityException expected) {
      }
      g.prepare(call, id, p -> {});
      assert digest(g.original(id).stream).equals(args[4]);
      offline[0] = false;
      assert g.fetch(call,"/j/"+id).getInt("seed")==0;
      offline[0]=true;
      assert g.fetch(call,"/j/"+id).getInt("seed")==0;
      offline[0]=false;
      // A save can still be reading the previous generation when sync replaces it.
      InputStream previous = g.original(id).stream;
      assert previous.readNBytes(PART).length==PART;
      JSONObject before = g.snapshot();
      g.fetch(call, "/list");
      assert !g.file(id).exists();
      assert g.fetch(call,"/j/"+id).getInt("seed")==1;
      System.out.println("PASS metadata cache refresh on mtime change");
      assert g.snapshot().getJSONArray("saved").length() == 0;
      assert before.getJSONArray("items").getJSONObject(0).getLong("mtime") == 1000;
      assert g.snapshot().getJSONArray("items").getJSONObject(0).getLong("mtime") == 1001;
      System.out.println(
          "PASS corrupt stream stops, repaired marker offline, same ID and size with newer mtime"
              + " invalidates cache");
      g.prepare(call,id,p->{});
      try {
        previous.read();
        throw new AssertionError("stale export silently continued with a replacement image");
      } catch(IOException expected) { previous.close(); }
      assert g.local(id) && digest(g.original(id).stream).equals(args[5]);
      System.out.println("PASS same-size replacement stops old export without invalidating fresh cache");
      JSONObject input =
          new JSONObject()
              .put("task", id)
              .put("op", "submit")
              .put("workflow", "a")
              .put("prompt", "星空🌿".repeat(800)+"完整结尾")
              .put("seed", 0);
      try {
        wire.request(call,"/draw",new JSONObject(input.toString()).put("prompt","画".repeat(5000)));
        throw new AssertionError("oversized prompt sent");
      } catch (Wire.RemoteError expected) {assert expected.getMessage().contains("更新电脑工作流扩展");}
      assert wire.request(call, "/draw", input).json().getString("state").equals("accepted");
      assert wire.request(call, "/draw", input.put("op", "status"))
          .json()
          .getString("state")
          .equals("done");
      assert digest(
              new ByteArrayInputStream(
                  wire.request(call, "/draw", input.put("op", "original")).data))
          .equals(args[4]);
      JSONObject stale=before.getJSONArray("items").getJSONObject(0);
      JSONObject fresh=g.snapshot().getJSONArray("items").getJSONObject(0);
      try {
        g.forExport(id,stale);
        throw new AssertionError("stale queued save exported a replacement");
      } catch (RemoteError expected) {}
      try {
        g.fetch(call,"/d/"+id,stale);
        throw new AssertionError("stale queued trash reached desktop");
      } catch (RemoteError expected) {}
      assert digest(g.forExport(id,fresh).stream).equals(args[5]);
      System.out.println("PASS queued stale save and trash refused, fresh export unchanged");
      g.close(false);
      offline[0]=true;
      g=new Gallery(wire,dir);
      assert digest(g.original(id).stream).equals(args[5]);
      offline[0]=false;
      g.fetch(call,"/list");
      JSONObject changed=g.snapshot().getJSONArray("items").getJSONObject(0);
      assert changed.getLong("mtime")==fresh.getLong("mtime") && changed.has("rev");
      assert !g.local(id) && g.fetch(call,"/j/"+id).getInt("seed")==2;
      g.prepare(call,id,p->{});
      try {g.forExport(id,fresh);throw new AssertionError("queued legacy save");}catch(RemoteError expected){}
      try {g.fetch(call,"/d/"+id,fresh);throw new AssertionError("queued legacy trash");}catch(RemoteError expected){}
      assert digest(g.forExport(id,changed).stream).equals(args[4]);
      System.out.println("PASS Android legacy offline restart, new revision with same size and mtime, old queued actions refused");
      g.fetch(call, "/d/" + id, changed);
      assert !g.file(id).exists() && g.snapshot().getJSONArray("items").length() == 0;
      assert before.getJSONArray("items").length() == 1;
      Gallery.atomic(g.file("index"), new byte[4]);
      g.close(false);
      g = new Gallery(wire, dir);
      assert g.snapshot().getBoolean("storageError");
      assert g.snapshot().getJSONArray("items").length() == 0;
      g.fetch(call, "/list");
      assert !g.snapshot().getBoolean("storageError");
      g.close(true);
      assert !g.root.exists();
      System.out.println(
          "PASS discovery, key normalization, integrity, fallback, resume after restart, offline"
              + " bytes, corruption, draw, trash, wipe");
    } finally {
      Gallery.remove(dir);
    }
  }
}

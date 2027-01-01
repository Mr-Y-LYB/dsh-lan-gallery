package cn.dsh.gallery;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

/** Only stable releases explicitly tagged for the standalone Android package. */
final class Updates {
  static final String FEED =
      "https://api.github.com/repos/Mr-Y-LYB/dsh-lan-gallery/releases?per_page=30";
  static final String MIRROR = "https://cdn.jsdelivr.net/gh/Mr-Y-LYB/dsh-lan-gallery@android-mirror/";
  static final String MIRROR_FEED = MIRROR + "releases.json";
  static final String RAW_FEED = "https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/android-mirror/releases.json";
  static final int LIMIT = 1024 * 1024;

  static JSONObject check(Wire.Call call, long current, Wire.Transport transport) throws Exception {
    return check(call,current,transport,true);
  }

  static JSONObject check(Wire.Call call,long current,Wire.Transport transport,boolean probeRaw) throws Exception {
    JSONObject primary=null, mirror=null, raw=null; Exception first=null;
    try { primary=readFeed(call,current,transport,FEED).put("source","github"); }
    catch(Exception e){call.check();first=e;}
    // A successful HTTP response can still be an older cached release list.
    // Verify the signed-release mirror even when GitHub responds successfully.
    try { mirror=trustedMirror(call,current,transport,MIRROR_FEED); }
    catch(Exception e){call.check();if(first==null)first=e;}
    JSONObject best=choose(primary,mirror);
    // Both endpoints may serve the same old cache. Only a recent successful
    // check of this installed build may suppress the passive tie-breaker.
    if((best==null||best.optLong("code",0)<=current)
        &&(probeRaw||primary==null||mirror==null||primary.optLong("code")!=current||mirror.optLong("code")!=current)){
      try {raw=trustedMirror(call,current,transport,RAW_FEED);}
      catch(Exception e){call.check();if(first==null)first=e;}
      best=choose(best,raw);
    }
    call.check();
    if(best==null){if(first!=null)throw first;throw new IOException("no update feed");}
    return best.put("rawCurrent",raw!=null&&raw.optLong("code")==current).put("sourcesChecked",(primary==null?0:1)+(mirror==null?0:1)+(raw==null?0:1));
  }

  static final class Freshness {
    private long build=-1, checkedAt;
    static final long WINDOW_MS=15*60*1000L;
    synchronized boolean due(long current,long now) {
      return current!=build||now<checkedAt||now-checkedAt>=WINDOW_MS;
    }
    synchronized void record(long current,long now,JSONObject info) {
      if(info.optBoolean("rawCurrent")){build=current;checkedAt=now;}
      else if("new".equals(info.optString("state")))build=-1;
    }
  }

  private static JSONObject trustedMirror(Wire.Call call,long current,Wire.Transport transport,String address) throws Exception {
    JSONObject data=readFeed(call,current,transport,address);
    if(!canonical(data))throw new IOException("invalid mirror metadata");
    return data.put("source","mirror");
  }

  private static JSONObject choose(JSONObject a,JSONObject b) throws Exception {
    if(a==null)return b;if(b==null)return a;
    long left=a.optLong("code"),right=b.optLong("code");
    if(left==right&&left>0&&canonical(a)&&canonical(b)&&
       (a.optLong("size")!=b.optLong("size")||!a.optString("digest").equals(b.optString("digest"))))
      throw new Wire.RemoteError("更新源安装包校验信息不一致，请稍后重试");
    if(left!=right)return left>right?a:b;
    return !canonical(a)&&canonical(b)?b:a;
  }

  private static JSONObject readFeed(Wire.Call call,long current,Wire.Transport transport,String address) throws Exception {
    call.check();
    HttpURLConnection connection = transport.connect(address);
    call.running = connection;
    try {
      connection.setInstanceFollowRedirects(false);
      connection.setUseCaches(false);
      connection.setConnectTimeout(address.equals(FEED)?5000:3500);
      connection.setReadTimeout(address.equals(FEED)?6500:4500);
      connection.setRequestProperty("Cache-Control","no-cache");
      connection.setRequestProperty("Pragma","no-cache");
      connection.setRequestProperty("User-Agent", "DSH-Gallery-Android");
      connection.setRequestProperty("Accept", "application/vnd.github+json");
      call.check();
      int status = connection.getResponseCode();
      if (status == 403 || status == 429)
        throw new Wire.RemoteError("GitHub 暂时限制了请求，请稍后再试");
      if (status != 200 || connection.getContentLengthLong() > LIMIT) throw new IOException();
      try (InputStream in = connection.getInputStream()) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] part = new byte[8192];
        for (int n; (n = in.read(part)) != -1; ) {
          call.check();
          if (bytes.size() + n > LIMIT) throw new IOException();
          bytes.write(part, 0, n);
        }
        return select(new JSONArray(new String(bytes.toByteArray(), StandardCharsets.UTF_8)), current);
      }
    } finally {
      connection.disconnect();
      call.running = null;
    }
  }

  static JSONObject select(JSONArray list, long current) throws Exception {
    long highest = 0;
    String notes = "", file = "", version = "", digest = ""; long size=0;
    for (int i = 0; i < list.length(); i++) {
      JSONObject release = list.getJSONObject(i);
      String tag = release.optString("tag_name");
      if (!tag.matches("android-[1-9][0-9]{0,9}") || release.optBoolean("draft", true)
          || release.optBoolean("prerelease", true)) continue;
      long code = Long.parseLong(tag.substring(8));
      if (code <= highest || code > 2100000000L) continue;
      JSONArray assets = release.getJSONArray("assets");
      for (int j = 0; j < assets.length(); j++) {
        JSONObject asset = assets.getJSONObject(j);
        if ("uploaded".equals(asset.optString("state")) && asset.optLong("size") > 0
            && asset.optString("name").matches("DSH-Gallery-[A-Za-z0-9._-]+\\.apk")) {
          highest = code;
          String title=release.optString("name","");
          version=title.matches("Dshgallery v[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}(?:\\.[0-9]{1,6})?") ? title.substring(11) : "";
          file = asset.getString("name");
          size=asset.getLong("size");
          digest=asset.optString("digest","");
          if ("null".equals(digest)) digest="";
          String body = release.isNull("body") ? "" : release.getString("body");
          notes = body.substring(0, Math.min(body.length(), 450)).trim();
          break;
        }
      }
    }
    return new JSONObject().put("state", highest == 0 ? "empty" : highest > current ? "new" : "current")
        .put("size",size).put("digest",digest).put("version",version).put("file", file).put("code", highest).put("notes", highest > current ? notes : "");
  }

  static boolean accepts(String currentId, long currentCode, Object[] signers, String incomingId,
      long incomingCode, Object[] incomingSigners, long announcedCode) {
    return currentId.equals(incomingId) && incomingCode > currentCode && incomingCode == announcedCode
        && signers != null && signers.length > 0 && java.util.Arrays.equals(signers,incomingSigners);
  }

  static final long MAX_APK = 32L * 1024 * 1024;
  interface Progress { void changed(String source,String phase,long bytes,long total,long speed); }
  private static boolean canonical(JSONObject item) {
    long code=item.optLong("code",0),size=item.optLong("size",0);
    return code>0 && code<=2100000000L && size>0 && size<=MAX_APK
        && ("DSH-Gallery-"+code+".apk").equals(item.optString("file"))
        && item.optString("digest").matches("sha256:[a-f0-9]{64}");
  }
  // Never mix bytes from two sources. Each attempt starts a fresh local file.
  static void download(Wire.Call call,JSONObject item,Wire.Transport transport,File target,Progress progress)
      throws Exception {
    Exception first=null;
    for(boolean mirror:canonical(item)? new boolean[]{true,false}:new boolean[]{false}) {
      call.check();
      try(OutputStream out=new BufferedOutputStream(new FileOutputStream(target,false))) {
        transfer(call,item,transport,out,mirror,progress);
        return;
      }catch(Exception e) {
        call.check();
        if(first==null)first=e;
        if(!mirror)throw e;
      }
    }
    throw first;
  }
  static void download(Wire.Call call, JSONObject item, Wire.Transport transport, OutputStream out)
      throws Exception {
    transfer(call,item,transport,out,false,(a,b,c,d,e)->{});
  }
  private static void transfer(Wire.Call call,JSONObject item,Wire.Transport transport,OutputStream out,
      boolean mirror,Progress progress) throws Exception {
    String file = item.getString("file");
    if (!file.matches("DSH-Gallery-[A-Za-z0-9._-]+\\.apk")) throw new IOException();
    String address = mirror?MIRROR+file:"https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-"
        + item.getLong("code") + "/" + file;
    long expected=item.optLong("size",0);
    if(expected>MAX_APK || mirror && !canonical(item))throw new IOException();
    String source=mirror?"mirror":"github";
    progress.changed(source,"connecting",0,expected,0);
    for (int hop = 0; hop < 3; hop++) {
      call.check();
      URI url = URI.create(address);
      String host = url.getHost();
      if (!"https".equals(url.getScheme()) || url.getRawUserInfo() != null || url.getPort()!=-1
          || !(mirror ? hop==0 && "cdn.jsdelivr.net".equals(host) : hop == 0 ? "github.com".equals(host) : "release-assets.githubusercontent.com".equals(host)
              || "objects.githubusercontent.com".equals(host))) throw new IOException();
      HttpURLConnection c = transport.connect(address);
      call.running = c;
      try {
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(mirror?5000:10000);
        c.setReadTimeout(mirror?6500:15000);
        c.setRequestProperty("Accept-Encoding","identity");
        c.setRequestProperty("User-Agent", "DSH-Gallery-Android");
        int status = c.getResponseCode();
        if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
          address = c.getHeaderField("Location");
          continue;
        }
        if (status != 200 || c.getContentLengthLong() > MAX_APK) throw new IOException();
        long announced=c.getContentLengthLong();
        if(expected>0 && announced>=0 && announced!=expected)throw new IOException("unexpected APK length");
        long length=expected>0?expected:announced;
        long start=System.nanoTime(), last=start, lastBytes=0;
        progress.changed(source,"downloading",0,length,0);
        java.security.MessageDigest sha=java.security.MessageDigest.getInstance("SHA-256");
        long total = 0;
        try (InputStream in = c.getInputStream()) {
          byte[] buf = new byte[32768];
          for (int n; (n = in.read(buf)) != -1;) {
            call.check();
            if ((total += n) > MAX_APK) throw new IOException();
            sha.update(buf,0,n);
            out.write(buf, 0, n);
            long now=System.nanoTime();
            if(mirror && now-start>8000000000L && total<length && total*1e9/(now-start)<16384)
              throw new SocketTimeoutException("slow mirror");
            if(now-last>=200000000L) {
              progress.changed(source,"downloading",total,length,(long)((total-lastBytes)*1e9/(now-last)));
              last=now;lastBytes=total;
            }
          }
        }
        if (total == 0 || (c.getContentLengthLong() >= 0 && total != c.getContentLengthLong()))
          throw new IOException();
        if(expected>0 && total!=expected)throw new IOException("incomplete APK");
        progress.changed(source,"verifying",total,length,0);
        String digest=item.optString("digest","");
        if(!digest.isEmpty() && !digest.equals("sha256:"+Wire.hex(sha.digest())))
          throw new SecurityException("APK digest mismatch");
        return;
      } finally {
        c.disconnect();
        call.running = null;
      }
    }
    throw new IOException();
  }
}

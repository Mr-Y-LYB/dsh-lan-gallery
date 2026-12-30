package cn.dsh.gallery;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

/** Only stable releases explicitly tagged for the standalone Android package. */
final class Updates {
  static final String FEED =
      "https://api.github.com/repos/Mr-Y-LYB/dsh-lan-gallery/releases?per_page=30";
  static final int LIMIT = 1024 * 1024;

  static JSONObject check(Wire.Call call, long current, Wire.Transport transport) throws Exception {
    call.check();
    HttpURLConnection connection = transport.connect(FEED);
    call.running = connection;
    try {
      connection.setInstanceFollowRedirects(false);
      connection.setUseCaches(false);
      connection.setConnectTimeout(7500);
      connection.setReadTimeout(9000);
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
  static void download(Wire.Call call, JSONObject item, Wire.Transport transport, OutputStream out)
      throws Exception {
    String file = item.getString("file");
    if (!file.matches("DSH-Gallery-[A-Za-z0-9._-]+\\.apk")) throw new IOException();
    String address = "https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-"
        + item.getLong("code") + "/" + file;
    for (int hop = 0; hop < 3; hop++) {
      call.check();
      URI url = URI.create(address);
      String host = url.getHost();
      if (!"https".equals(url.getScheme()) || url.getRawUserInfo() != null || url.getPort()!=-1
          || !(hop == 0 ? "github.com".equals(host) : "release-assets.githubusercontent.com".equals(host)
              || "objects.githubusercontent.com".equals(host))) throw new IOException();
      HttpURLConnection c = transport.connect(address);
      call.running = c;
      try {
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestProperty("User-Agent", "DSH-Gallery-Android");
        int status = c.getResponseCode();
        if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
          address = c.getHeaderField("Location");
          continue;
        }
        if (status != 200 || c.getContentLengthLong() > MAX_APK) throw new IOException();
        long expected=item.optLong("size",0);
        if (expected>MAX_APK) throw new IOException();
        java.security.MessageDigest sha=java.security.MessageDigest.getInstance("SHA-256");
        long total = 0;
        try (InputStream in = c.getInputStream()) {
          byte[] buf = new byte[32768];
          for (int n; (n = in.read(buf)) != -1;) {
            call.check();
            if ((total += n) > MAX_APK) throw new IOException();
            sha.update(buf,0,n);
            out.write(buf, 0, n);
          }
        }
        if (total == 0 || (c.getContentLengthLong() >= 0 && total != c.getContentLengthLong()))
          throw new IOException();
        if(expected>0 && total!=expected)throw new IOException("incomplete APK");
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

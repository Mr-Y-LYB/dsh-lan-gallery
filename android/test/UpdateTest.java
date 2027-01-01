package cn.dsh.gallery;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

public final class UpdateTest {
  static JSONObject entry(String tag) throws Exception {
    return new JSONObject().put("tag_name",tag).put("draft",false).put("prerelease",false)
        .put("body","<b>example</b>").put("assets",new JSONArray().put(
            new JSONObject().put("name","DSH-Gallery-android.apk").put("state","uploaded").put("size",10)));
  }
  static final class Fake extends HttpURLConnection {
    final byte[] bytes;
    boolean closed;
    Fake(int status, byte[] data) throws MalformedURLException {
      super(new URL(Updates.FEED)); responseCode=status; bytes=data;
    }
    String location;
    public String getHeaderField(String name) {return "Location".equals(name)?location:null;}
    public void connect() {}
    public void disconnect(){closed=true;}
    public boolean usingProxy(){return false;}
    public int getResponseCode() {return responseCode;}
    public InputStream getInputStream() {return new ByteArrayInputStream(bytes);}
  }
  static JSONObject check(Fake f) throws Exception {
    try {
      return Updates.check(new Wire.Call(),50106,url->{
        if(url.equals(Updates.MIRROR_FEED)||url.equals(Updates.RAW_FEED))throw new IOException("mirror unavailable");
        assert url.equals(Updates.FEED);
        return f;
      });
    } finally {
      assert f.closed && !f.getInstanceFollowRedirects() && !f.getDoOutput();
      assert f.getRequestProperty("Authorization")==null && f.getRequestProperty("Cookie")==null;
      assert f.getConnectTimeout()>0 && f.getReadTimeout()>0;
      assert "no-cache".equals(f.getRequestProperty("Cache-Control"));
    }
  }
  public static void main(String[] args) throws Exception {
    JSONArray list=new JSONArray().put(entry("v9.5.2")).put(entry("android-60000").put("draft",true))
        .put(entry("android-70000").put("prerelease",true)).put(entry("android-80000").put("assets",new JSONArray()));
    assert Updates.select(list,50106).getString("state").equals("empty");
    list.put(entry("android-50106"));
    assert Updates.select(list,50106).getString("state").equals("current");
    list.put(entry("android-50108").put("name","Dshgallery v0.5.2")).put(entry("android-50107"));
    JSONObject result=check(new Fake(200,list.toString().getBytes(StandardCharsets.UTF_8)));
    assert result.getString("version").equals("v0.5.2");
    assert result.getString("state").equals("new") && result.getLong("code")==50108;
    for (Fake f : new Fake[]{new Fake(429,new byte[0]),new Fake(302,new byte[0]),
        new Fake(200,new byte[Updates.LIMIT+1]), new Fake(200,new byte[0])}) {
      try {check(f); throw new AssertionError("invalid feed");}
      catch(IOException|JSONException|Wire.RemoteError expected) {}
    }
    String[] cert={"A"};
    assert Updates.accepts("app",2,cert,"app",3,cert,3);
    assert !Updates.accepts("app",2,cert,"oldApp",3,cert,3);
    assert !Updates.accepts("app",2,cert,"app",3,new String[]{"B"},3);
    assert !Updates.accepts("app",2,cert,"app",2,cert,2);
    assert !Updates.accepts("app",2,cert,"app",1,cert,1);
    assert !Updates.accepts("app",2,cert,"app",3,cert,4);
    Fake redirect=new Fake(302,new byte[0]);
    Fake apk=new Fake(200,new byte[]{1,2,3});
    Wire.Transport transport=url->{
      if (url.equals("https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-50108/DSH-Gallery-android.apk"))
        return redirect;
      if (url.equals("https://release-assets.githubusercontent.com/test")) return apk;
      throw new AssertionError("unexpected request");
    };
    for (String bad:new String[]{"http://release-assets.githubusercontent.com/a","https://example.com",
        "https://github.com@objects.githubusercontent.com/a","https://release-assets.githubusercontent.com:9999/test"}) {
      redirect.location=bad;
      try {Updates.download(new Wire.Call(),result,transport,new ByteArrayOutputStream());throw new AssertionError();}
      catch(IOException expected) {}
    }
    redirect.location="https://release-assets.githubusercontent.com/test";
    ByteArrayOutputStream copy=new ByteArrayOutputStream();
    result.put("size",3);
    Updates.download(new Wire.Call(),result,transport,copy);
    result.put("digest","sha256:"+"0".repeat(64));
    try { Updates.download(new Wire.Call(),result,transport,new ByteArrayOutputStream());throw new AssertionError(); }
    catch(SecurityException expected) {}
    result.put("digest","").put("size",4);
    try { Updates.download(new Wire.Call(),result,transport,new ByteArrayOutputStream());throw new AssertionError(); }
    catch(IOException expected) {}
    assert Updates.select(new JSONArray().put(entry("android-50301").put("name","Dshgallery v0.5.3.1")),50300)
        .getString("version").equals("v0.5.3.1");
    assert java.util.Arrays.equals(copy.toByteArray(),apk.bytes);

    JSONObject valid=entry("android-50500").put("name","Dshgallery v0.5.5");
    String hash="sha256:"+Wire.hex(java.security.MessageDigest.getInstance("SHA-256").digest(apk.bytes));
    valid.getJSONArray("assets").getJSONObject(0).put("name","DSH-Gallery-50500.apk").put("size",3).put("digest",hash);
    byte[] feed=new JSONArray().put(valid).toString().getBytes(StandardCharsets.UTF_8);
    JSONObject mirrored=Updates.check(new Wire.Call(),50400,url->url.equals(Updates.FEED)?new Fake(429,new byte[0]):new Fake(200,feed));
    assert mirrored.getString("source").equals("mirror") && mirrored.getLong("code")==50500;
    JSONObject old=entry("android-50400").put("name","Dshgallery v0.5.4");
    old.getJSONArray("assets").getJSONObject(0).put("name","DSH-Gallery-50400.apk").put("size",3).put("digest",hash);
    byte[] stale=new JSONArray().put(old).toString().getBytes(StandardCharsets.UTF_8);
    // Two HTTP 200s can agree with the installed version while raw already has the upgrade.
    byte[] installed=new String(stale,StandardCharsets.UTF_8).replace("50400","60401").getBytes(StandardCharsets.UTF_8);
    byte[] latest=new String(feed,StandardCharsets.UTF_8).replace("50500","60500").getBytes(StandardCharsets.UTF_8);
    Wire.Transport lag=url->new Fake(200,url.equals(Updates.RAW_FEED)?latest:installed);
    JSONObject caughtUp=Updates.check(new Wire.Call(),60401,lag);
    assert caughtUp.getLong("code")==60500 && caughtUp.getInt("sourcesChecked")==3 : caughtUp;
    Updates.Freshness clock=new Updates.Freshness();
    assert clock.due(60401,100);
    JSONObject aligned=Updates.check(new Wire.Call(),60401,url->new Fake(200,installed));
    clock.record(60401,100,aligned);
    assert !clock.due(60401,101) && clock.due(60401,99) && clock.due(60500,101);
    assert clock.due(60401,100+Updates.Freshness.WINDOW_MS);
    JSONObject fast=Updates.check(new Wire.Call(),60401,lag,clock.due(60401,101));
    assert fast.getInt("sourcesChecked")==2&&!fast.getBoolean("rawCurrent");
    clock.record(60401,101,fast);
    assert clock.due(60401,100+Updates.Freshness.WINDOW_MS); // no sliding expiry
    clock.record(60401,102,caughtUp);
    assert clock.due(60401,103);
    assert Updates.check(new Wire.Call(),60500,lag,false).getLong("code")==60500;
    JSONObject rawDown=Updates.check(new Wire.Call(),60401,url->{
      if(url.equals(Updates.RAW_FEED))throw new IOException();
      return new Fake(200,installed);
    });
    assert !rawDown.getBoolean("rawCurrent") && rawDown.getInt("sourcesChecked")==2;
    System.out.println("PASS HTTP 200/200 60401 + raw 60500, bounded passive retry, manual bypass, raw outage");
    JSONObject fromFreshMirror=Updates.check(new Wire.Call(),50400,url->url.equals(Updates.FEED)?new Fake(200,stale):new Fake(200,feed));
    assert fromFreshMirror.getLong("code")==50500&&fromFreshMirror.getString("source").equals("mirror")&&fromFreshMirror.getInt("sourcesChecked")==2;
    JSONObject fromFreshPrimary=Updates.check(new Wire.Call(),50400,url->url.equals(Updates.FEED)?new Fake(200,feed):new Fake(200,stale));
    assert fromFreshPrimary.getLong("code")==50500&&fromFreshPrimary.getString("source").equals("github");
    JSONObject fromRaw=Updates.check(new Wire.Call(),50400,url->url.equals(Updates.FEED)?new Fake(429,new byte[0]):url.equals(Updates.MIRROR_FEED)?new Fake(200,stale):new Fake(200,feed));
    assert fromRaw.getLong("code")==50500&&fromRaw.getInt("sourcesChecked")==2;
    JSONObject onlyOne=Updates.check(new Wire.Call(),50400,url->{if(url.equals(Updates.FEED))return new Fake(200,stale);throw new IOException("unavailable");});
    assert onlyOne.getLong("code")==50400&&onlyOne.getInt("sourcesChecked")==1;
    JSONObject conflict=new JSONObject(valid.toString());
    conflict.getJSONArray("assets").getJSONObject(0).put("digest","sha256:"+"0".repeat(64));
    byte[] wrong=new JSONArray().put(conflict).toString().getBytes(StandardCharsets.UTF_8);
    try{Updates.check(new Wire.Call(),50400,url->new Fake(200,url.equals(Updates.FEED)?feed:wrong));throw new AssertionError("conflicting signed metadata");}
    catch(Wire.RemoteError expected){}
    System.out.println("PASS stale success, both source orders, stale CDN with failed GitHub and current raw branch, one-source uncertainty, conflicting digest refusal");
    File temp=File.createTempFile("mirror-test",".apk");
    try {
      java.util.List<String> progress=new java.util.ArrayList<>();
      Updates.download(new Wire.Call(),mirrored,url->{
        if(url.equals(Updates.MIRROR+"DSH-Gallery-50500.apk"))return new Fake(200,new byte[]{9,9,9});
        if(url.startsWith("https://github.com/"))return new Fake(200,apk.bytes);
        throw new IOException("unexpected URL");
      },temp,(source,phase,bytes,total,speed)->progress.add(source+":"+phase+":"+bytes));
      assert java.util.Arrays.equals(java.nio.file.Files.readAllBytes(temp.toPath()),apk.bytes);
      assert progress.contains("mirror:connecting:0") && progress.contains("github:connecting:0") && progress.contains("github:verifying:3");
      progress.clear();
      Updates.download(new Wire.Call(),mirrored,url->{assert url.startsWith(Updates.MIRROR);return new Fake(200,apk.bytes);},temp,
            (source,phase,bytes,total,speed)->progress.add(source+":"+phase+":"+bytes));
      assert progress.contains("mirror:verifying:3") && !progress.contains("github:connecting:0");
      Wire.Call cancelled=new Wire.Call();
      try {
        Updates.download(cancelled,mirrored,url->new Fake(200,apk.bytes),temp,
          (source,phase,bytes,total,speed)->{if(phase.equals("downloading"))cancelled.stop();});
        throw new AssertionError("cancelled download");
      }catch(InterruptedIOException expected){}
    } finally {temp.delete();}
    System.out.println("PASS mirror metadata fallback, verified CDN, corrupted mirror retry, progress, cancellation");
    System.out.println("PASS update host, protocol, payload, package, version, signers, downgrade rejection");
    System.out.println("PASS update feed, version ordering, APK filter, redirect, rate limit, size and parse failures");
  }
}

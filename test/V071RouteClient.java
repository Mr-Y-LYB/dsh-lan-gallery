package cn.dsh.gallery;
import static cn.dsh.gallery.Wire.*;
import java.io.*;
import java.net.*;
import java.lang.reflect.Field;
import org.json.*;

public final class V071RouteClient {
  static String base;
  static JSONObject fixture(String path)throws Exception {
    HttpURLConnection c=(HttpURLConnection)new URL(base+"/fixture/"+path).openConnection(Proxy.NO_PROXY);
    c.setConnectTimeout(2000);c.setReadTimeout(2000);
    try(InputStream in=c.getInputStream()){return new JSONObject(new String(in.readAllBytes(),java.nio.charset.StandardCharsets.UTF_8));}finally{c.disconnect();}
  }
  static long now(){return System.nanoTime()/1000000;}
  static void due(Wire wire)throws Exception {
    Field f=Wire.class.getDeclaredField("checked");f.setAccessible(true);f.setLong(wire,0);
  }
  static Wire create(byte[] key){
    return new Wire(key,url->{
      String path;
      if(url.startsWith("https://ntfy.sh/"))path="/address";
      else if(url.equals("https://a.trycloudflare.com/v1"))path="/primary/v1";
      else if(url.equals("https://b.free.pinggy.net/v1"))path="/backup/v1";
      else throw new AssertionError("Unexpected allowed route");
      return (HttpURLConnection)new URL(base+path).openConnection(Proxy.NO_PROXY);
    });
  }
  static JSONObject read(Wire w,String op)throws Exception{
    return w.request(new Call(),"/draw",new JSONObject().put("op",op).put("task","0".repeat(32))).json();
  }
  static long list(Wire w)throws Exception{
    long start=now();assert w.request(new Call(),"/list",null).json().getBoolean("ok");return now()-start;
  }
  public static void main(String[] args)throws Exception{
    base=args[1];boolean candidate=args[2].equals("candidate");byte[] key=parseKey(args[0]);
    fixture("reset");Wire w=create(key);
    assert w.request(new Call(),"/meta",null).json().getBoolean("ok");
    assert fixture("stats").getString("last").equals("primary");
    fixture("block-primary");assert read(w,"status").getString("state").equals("running");
    assert fixture("stats").getString("last").equals("backup");
    fixture("unblock-primary");fixture("delay");due(w);
    long first=list(w);Thread.sleep(900);
    assert read(w,"ping").getString("state").equals("online");
    String retained=fixture("stats").getString("last");
    assert retained.equals(candidate?"backup":"primary"):retained;
    int announcements=fixture("stats").getInt("announcements");
    fixture("block-discovery");due(w);
    long firstFailure=list(w),secondFailure=list(w);Thread.sleep(900);
    int repeated=fixture("stats").getInt("announcements")-announcements;
    assert repeated==(candidate?1:2):repeated;
    // Restore the verified alternate before sampling lost ACK. Draw mutations
    // retain the existing same task-id retry contract (no new retry branch).
    fixture("allow-discovery");fixture("immediate");due(w);list(w);Thread.sleep(150);
    fixture("drop-submit");JSONObject submit=w.request(new Call(),"/draw",
        new JSONObject().put("op","submit").put("task","1".repeat(32)).put("prompt","blue cube")).json();
    assert submit.getString("state").equals("accepted");
    JSONObject stats=fixture("stats");
    assert stats.getInt("dispatches")==1;assert stats.getInt("submitRequests")==2;
    System.out.printf("METRICS %s refresh=%d unavailable_refresh=%d,%d announcements=%d retained=%s dispatches=%d%n",
        args[2],first,firstFailure,secondFailure,repeated,retained,stats.getInt("dispatches"));
    if(candidate){
      // In the current standalone app, /feed and studio capability checks
      // also renew the address behind the visible response.
      fixture("allow-discovery");fixture("delay");due(w);
      long feedStart=now();assert w.request(new Call(),"/feed",null).json().getBoolean("ok");
      long feedMs=now()-feedStart;Thread.sleep(900);due(w);
      long pingStart=now();assert read(w,"ping").getString("state").equals("online");
      long pingMs=now()-pingStart;Thread.sleep(900);
      assert feedMs<500&&pingMs<500:feedMs+","+pingMs;
      System.out.printf("PASS current feed/studio read responsiveness %dms/%dms with 750ms discovery%n",feedMs,pingMs);
      // A delayed background renewal cannot undo a more recent foreground switch.
      fixture("allow-discovery");fixture("delay");due(w);list(w);
      String active=fixture("stats").getString("last");
      fixture("block-"+active);assert read(w,"status").getString("state").equals("running");
      String alternate=fixture("stats").getString("last");assert !alternate.equals(active);
      fixture("unblock-"+active);Thread.sleep(900);assert read(w,"ping").getString("state").equals("online");
      assert fixture("stats").getString("last").equals(alternate);
      // Expiration is measured from the authenticated announcement, not the
      // time at which a cached route was last used. Discovery failure must fail closed.
      fixture("reset");fixture("short-expiry");Wire old=create(key);
      assert old.request(new Call(),"/meta",null).json().getBoolean("ok");
      Thread.sleep(1550);fixture("block-discovery");
      int accesses=fixture("stats").getInt("routeRequests");
      try{old.request(new Call(),"/meta",null);throw new AssertionError("expired cached route used");}
      catch(IOException expected){}
      assert fixture("stats").getInt("routeRequests")==accesses;
      int attempts=fixture("stats").getInt("announcements");
      try{old.request(new Call(),"/meta",null);throw new AssertionError("cold retry not throttled");}
      catch(IOException expected){}
      assert fixture("stats").getInt("announcements")==attempts;
      System.out.println("PASS Java expired route not used, cold rediscovery throttled, delayed refresh cannot undo failover");
    }
  }
}

package cn.dsh.gallery;

import static cn.dsh.gallery.Wire.*;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import org.json.*;

/** Actual production OfflineBatch/Gallery/Wire over disposable encrypted loopback. */
public class V072BulkNative {
  static final class Host implements OfflineBatch.Host {
    volatile Gallery owner;
    volatile boolean foreground=true;
    volatile OfflineBatch.Network route=new OfflineBatch.Network("wifi-a",false);
    volatile long free=Long.MAX_VALUE/8;
    public boolean current(Gallery g){return owner==g;}
    public boolean foreground(){return foreground;}
    public OfflineBatch.Network network(){return route;}
    public long free(Gallery g){return free;}
  }
  interface Check { boolean get()throws Exception; }
  static void waitFor(Check condition,String label)throws Exception{
    long start=System.nanoTime();
    while(!condition.get()){
      if(System.nanoTime()-start>25_000_000_000L)throw new AssertionError("timeout: "+label);
      Thread.sleep(15);
    }
  }
  static JSONObject op(OfflineBatch batch,Gallery g,String name,boolean mobile)throws Exception{
    return batch.action(g,new JSONObject().put("op",name).put("mobile",mobile));
  }
  static boolean is(OfflineBatch batch,String state,String reason)throws Exception{
    JSONObject value=batch.status();
    return state.equals(value.getString("state"))&&(reason==null||reason.equals(value.getString("reason")));
  }
  static void control(String url,String phase)throws Exception{
    try(InputStream in=new URL(url+"/"+phase).openStream()){in.readAllBytes();}
  }
  static String digest(InputStream stream)throws Exception{
    try(InputStream in=stream){return hex(MessageDigest.getInstance("SHA-256").digest(in.readAllBytes()));}
  }
  static Set<String> ids(JSONArray rows)throws Exception{
    Set<String> set=new TreeSet<>();for(int i=0;i<rows.length();i++)set.add(rows.getString(i));return set;
  }
  static void due(Wire wire)throws Exception{
    java.lang.reflect.Field checked=Wire.class.getDeclaredField("checked");
    checked.setAccessible(true);checked.setLong(wire,0);
  }
  static Wire wire(String key,String ntfy,String endpoint)throws Exception{
    return new Wire(parseKey(key),url->{
      String local;
      if(url.startsWith("https://ntfy.sh/"))local=url.replace("https://ntfy.sh",ntfy);
      else if(url.equals("https://bulk-fixture.trycloudflare.com/v1"))local=endpoint+"/v1";
      else throw new AssertionError("unexpected address");
      return (HttpURLConnection)new URL(local).openConnection(Proxy.NO_PROXY);
    });
  }
  static void noIds(JSONObject status,Set<String> ids,String key){
    for(String id:ids)assert !status.toString().contains(id):"status leaked raw ID";
    assert !status.toString().contains(key):"status leaked secret";
  }
  public static void main(String[] args)throws Exception{
    String key=args[0],ntfy=args[1],endpoint=args[2],control=args[3];
    File base=new File(args[4]);JSONObject hashes=new JSONObject(Files.readString(Path.of(args[5])));
    Set<String> ids=new TreeSet<>();for(Iterator<String> it=hashes.keys();it.hasNext();)ids.add(it.next());
    String first=ids.iterator().next();
    Host host=new Host();
    Gallery g=new Gallery(wire(key,ntfy,endpoint),new File(base,"clean"));
    host.owner=g;
    OfflineBatch batch=new OfflineBatch(host);
    try {
      control(control,"metered");
      host.route=new OfflineBatch.Network("mobile",true);
      assert "paused".equals(op(batch,g,"start",false).getString("state"));
      assert is(batch,"paused","metered");
      host.route=new OfflineBatch.Network("wifi-a",false);batch.environmentChanged();
      assert is(batch,"paused","metered"):"network recovery must not auto-resume";

      control(control,"lowspace");host.free=OfflineBatch.RESERVE-1;
      op(batch,g,"resume",false);
      waitFor(()->is(batch,"paused","storage"),"low space");
      assert g.snapshot().getJSONArray("saved").length()==0;

      control(control,"download");host.free=Long.MAX_VALUE/8;
      // Force only the normal opportunistic announcement refresh deadline due,
      // while the authenticated current route remains valid.
      due(g.wire);
      op(batch,g,"resume",false);
      waitFor(()->g.file(first+"/0").isFile(),"committed first part");
      host.route=new OfflineBatch.Network("wifi-b",false);batch.environmentChanged();
      waitFor(()->is(batch,"paused","network"),"route changed");
      assert g.file(first+"/0").isFile():"pause lost committed part";
      assert !g.file(first+"/done").exists():"fixture must be partial";
      host.route=new OfflineBatch.Network("wifi-c",false);batch.environmentChanged();
      assert is(batch,"paused","network");
      control(control,"resume");op(batch,g,"resume",false);
      waitFor(()->is(batch,"complete",null),"resume same exact plan");
      assert ids(g.snapshot().getJSONArray("saved")).equals(ids);
      for(String id:ids)assert digest(g.original(id).stream).equals(hashes.getString(id));
      noIds(batch.status(),ids,key);
      System.out.println("PASS native bulk denied metered/low disk; network change paused after authenticated partial; explicit resume completed exact originals; aggregate status only");

      // The previous authenticated route stays usable, but an ordinary list
      // still renews it when due. The batch run must not have renewed separately.
      control(control,"ordinary");due(g.wire);
      assert g.fetch(new Call(),"/list").getJSONArray("saved").length()==3;
      Thread.sleep(600);
      control(control,"fault");
      op(batch,g,"start",false);
      waitFor(()->is(batch,"failed",null)||is(batch,"paused",null),"503 scan rejection");
      assert ids(g.snapshot().getJSONArray("saved")).equals(ids);
      for(String id:ids)assert digest(g.original(id).stream).equals(hashes.getString(id));
      System.out.println("PASS native bulk fresh authenticated 503 refused; all prior saved bytes intact");
    }finally{batch.close();g.close(false);}

    // A new plan's selected image changes while paused. No old partial may be
    // treated as the new revision, and no replacement may be fetched silently.
    control(control,"replacement");
    Gallery changed=new Gallery(wire(key,ntfy,endpoint),new File(base,"changed"));
    host.owner=changed;host.route=new OfflineBatch.Network("wifi-d",false);host.free=Long.MAX_VALUE/8;
    OfflineBatch next=new OfflineBatch(host);
    try{
      op(next,changed,"start",false);
      waitFor(()->changed.file(first+"/0").isFile(),"replacement fixture partial");
      op(next,changed,"pause",false);
      assert is(next,"paused","user");
      control(control,"changed");
      op(next,changed,"resume",false);
      waitFor(()->is(next,"failed","changed"),"changed exact target refused");
      assert changed.snapshot().getJSONArray("saved").length()==0;
      assert changed.snapshot().optInt("held",0)>=1:"old exact-version partial not retained";
      assert !changed.file(first+"/0").exists():"stale part available as new revision";
      noIds(next.status(),ids,key);
      System.out.println("PASS changed source revision rejects resume and retains old partial outside active identity");
    }finally{next.close();changed.close(false);}
  }
}

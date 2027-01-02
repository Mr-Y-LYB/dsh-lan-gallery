package cn.dsh.gallery;
import static cn.dsh.gallery.Wire.*;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import org.json.*;

public class V071CacheReconnect {
  static Set<String> keys(JSONArray a)throws Exception{
    Set<String> result=new HashSet<>();for(int i=0;i<a.length();i++)result.add(a.getString(i));return result;
  }
  static String digest(InputStream input)throws Exception {
    try(InputStream in=input){return hex(MessageDigest.getInstance("SHA-256").digest(in.readAllBytes()));}
  }
  static void verify(Gallery g,JSONObject hashes,Set<String> ids)throws Exception {
    for(String id:ids)assert digest(g.original(id).stream).equals(hashes.getString(id)):"image "+id;
  }
  static byte[] thumbnail(Gallery g,String id)throws Exception {
    try(InputStream in=g.original(id).stream){
      BufferedImage bitmap=ImageIO.read(in);
      if(bitmap==null)throw new IOException("invalid original");
      ByteArrayOutputStream out=new ByteArrayOutputStream();
      BufferedImage small=new BufferedImage(56,56,BufferedImage.TYPE_INT_RGB);
      java.awt.Graphics2D graphics=small.createGraphics();graphics.drawImage(bitmap,0,0,56,56,null);graphics.dispose();
      if(!ImageIO.write(small,"jpeg",out))throw new IOException("jpeg encoder");
      return out.toByteArray();
    }
  }
  static Map<String,String> encryptedFiles(File root)throws Exception{
    Map<String,String> result=new TreeMap<>();
    try(java.util.stream.Stream<Path> walk=Files.walk(root.toPath())){
      for(Path file:(Iterable<Path>)walk.filter(Files::isRegularFile)::iterator)
        result.put(root.toPath().relativize(file).toString(),digest(Files.newInputStream(file)));
    }
    return result;
  }
  static void exportSwitch(Gallery g,File base,Call call,Set<String> all)throws Exception{
    // The production export-target setter only changes a separate app-private
    // preference + provider grant. Verify every actual persisted cache file
    // across both switches, including the old encrypted index and full parts.
    File export=new File(base.getParentFile(),"export-tree");
    Set<String> grants=new HashSet<>();
    ExportTargets.Provider mock=new ExportTargets.Provider(){
      public void retain(String tree){grants.add(tree);}
      public String describe(String tree)throws IOException{
        if(!grants.contains(tree))throw new IOException();
        return "synthetic-folder";
      }
      public void release(String tree){grants.remove(tree);}
      public String create(String tree,String mime,String name){throw new AssertionError("not exporting");}
      public OutputStream open(String document){throw new AssertionError("not exporting");}
      public void publish(String tree,String document){throw new AssertionError("not exporting");}
      public void discard(String tree,String document){throw new AssertionError("not exporting");}
    };
    Map<String,String> before=encryptedFiles(g.root);
    ExportTargets targets=new ExportTargets(export,mock);
    targets.change("content://synthetic/tree/alternate",call);
    assert targets.current().equals("content://synthetic/tree/alternate");
    assert encryptedFiles(g.root).equals(before);
    targets.change(ExportTargets.DEFAULT,call);
    assert targets.current().equals(ExportTargets.DEFAULT)&&grants.isEmpty()&&!export.exists();
    assert encryptedFiles(g.root).equals(before);
    assert keys(g.snapshot().getJSONArray("saved")).equals(all);
    System.out.println("PASS actual export path change/restore: "+all.size()+" original entries and every encrypted index/part/tile byte unchanged");
  }
  public static void main(String[] args)throws Exception {
    byte[] key=parseKey(args[0]);File base=new File(args[3]);
    JSONObject hashes=new JSONObject(Files.readString(Path.of(args[4])));
    Set<String> all=new HashSet<>();for(Iterator<String> it=hashes.keys();it.hasNext();)all.add(it.next());
    boolean[] offline={false};int[] accesses={0};
    Wire wire=new Wire(key,url->{
      if(offline[0])throw new AssertionError("unexpected network on offline cache read");
      accesses[0]++;
      String local;
      if(url.startsWith("https://ntfy.sh/"))local=url.replace("https://ntfy.sh",args[1]);
      else if(url.equals("https://a.trycloudflare.com/v1"))local=args[2]+"/v1";
      else throw new AssertionError("unexpected endpoint");
      return (HttpURLConnection)new URL(local).openConnection(Proxy.NO_PROXY);
    });
    // Chat identity is independent of the gallery namespace, same synthetic
    // pairing, new phone process. Never derive the cache key from the proof.
    wire.setChatDeviceProof(hex(random(32)));
    Call call=new Call();
    Gallery g=new Gallery(wire,base);
    if(args[5].equals("seed")){
      JSONObject data=g.fetch(call,"/feed");
      assert data.getJSONArray("items").length()==207;
      for(String id:all){
        g.prepare(call,id,n->{});
        try(InputStream in=g.thumbnail(call,id,V071CacheReconnect::thumbnail).stream){
          assert ImageIO.read(in)!=null;
        }
      }
      assert keys(g.snapshot().getJSONArray("saved")).equals(all);
      verify(g,hashes,all);
      g.close(false);System.out.println("70000 phone seed: real encrypted originals, local tiles and index written");
      return;
    }
    offline[0]=true;
    JSONObject cold=g.snapshot();
    boolean fast=args[7].equals("fast");
    if(args[5].equals("corruption")){
      String corrupt=args[6];
      assert keys(cold.getJSONArray("saved")).size()==206;
      byte[] bytes=Files.readAllBytes(g.file(corrupt+"/0").toPath());bytes[40]^=1;
      Files.write(g.file(corrupt+"/0").toPath(),bytes);
      boolean returned=false;
      try(InputStream thumb=g.thumbnail(call,corrupt,V071CacheReconnect::thumbnail).stream){returned=ImageIO.read(thumb)!=null;}catch(Exception expected){}
      assert returned==fast:"only authenticated tile fast path may return independent preview";
      assert !keys(g.snapshot().getJSONArray("verified")).contains(corrupt):"corrupt original falsely verified";
      if(fast){assert g.local(corrupt):"independent authenticated preview need not preemptively delete unknown original";}
      try(InputStream input=g.original(corrupt).stream){input.readAllBytes();throw new AssertionError("corrupt original was readable");}
      catch(Exception expected){}
      assert !g.local(corrupt):"corruption invalidates original saved marker on attempted authenticated read";
      if(fast){
        assert keys(g.snapshot().getJSONArray("damaged")).contains(corrupt);
        offline[0]=false;
        g.prepare(call,corrupt,n->{});
        assert g.local(corrupt)&&keys(g.snapshot().getJSONArray("verified")).contains(corrupt);
        assert !keys(g.snapshot().getJSONArray("damaged")).contains(corrupt);
        assert digest(g.original(corrupt).stream).equals(hashes.getString(corrupt));
        System.out.println("PASS repaired same ID restores saved+verified and clears damaged");
      }
      g.close(false);System.out.println("PASS same-length corruption: authentic tile alone never verifies corrupted original, full original fails");
      return;
    }
    assert keys(cold.getJSONArray("saved")).equals(all);
    assert cold.getJSONArray("verified").length()==0:"cold RAM checkmarks really start empty";
    System.out.println("70100 phone cold: saved="+all.size()+" verified=0 (UI uses verified checkmarks)");
    JSONArray items=cold.getJSONArray("items");
    long start=System.nanoTime();
    for(int n=0;n<12;n++){
      String id=items.getJSONObject(n).getString("id");
      try(InputStream in=g.thumbnail(call,id,V071CacheReconnect::thumbnail).stream){assert ImageIO.read(in)!=null;}
    }
    int measuredVerified=g.snapshot().getJSONArray("verified").length();
    System.out.printf(Locale.ROOT,"%s first 12 cached 768x768 originals with authentic tiles: %.2fms, verified=%d, network=%d%n",fast?"Candidate":"70100",(System.nanoTime()-start)/1e6,measuredVerified,accesses[0]);
    assert measuredVerified==(fast?0:12);
    if(fast){
      String missing=items.getJSONObject(13).getString("id");
      String partial=items.getJSONObject(14).getString("id");
      assert g.file(missing+".jpg").delete();
      try(InputStream in=g.thumbnail(call,missing,V071CacheReconnect::thumbnail).stream){assert ImageIO.read(in)!=null;}
      assert keys(g.snapshot().getJSONArray("verified")).contains(missing):"missing tile must verify actual original";
      try(InputStream in=g.original(partial).stream){assert in.readNBytes(8).length==8;}
      assert !keys(g.snapshot().getJSONArray("verified")).contains(partial):"partial close cannot verify original";
      assert digest(g.original(partial).stream).equals(hashes.getString(partial));
      assert keys(g.snapshot().getJSONArray("verified")).contains(partial):"full authenticated read must verify original";
      System.out.println("PASS missing tile, partial read and full read distinct verification states");
    }
    verify(g,hashes,all);
    exportSwitch(g,base,call,all);
    assert accesses[0]==0;
    offline[0]=false;
    g.fetch(call,"/feed");
    if(args[5].equals("one-changed"))all.remove(args[6]);
    assert keys(g.snapshot().getJSONArray("saved")).equals(all);
    verify(g,hashes,all);
    g.close(false);
  }
}

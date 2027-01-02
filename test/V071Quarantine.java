// Synthetic loopback only. Compile against the real historical and candidate
// Gallery/Wire classes, with no Android device, signing identity or user data.
package cn.dsh.gallery;
import static cn.dsh.gallery.Wire.*;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import org.json.*;
public class V071Quarantine {
  static int size(Gallery g)throws Exception{return g.snapshot().getJSONArray("saved").length();}
  static boolean has(Gallery g,String id)throws Exception{return g.local(id);}
  static int held(Gallery g)throws Exception{return g.snapshot().getInt("held");}
  static int unknown(Gallery g)throws Exception{return g.snapshot().getInt("unindexed");}
  static void original(Gallery g,String id,JSONObject hashes)throws Exception{
    try(InputStream in=g.original(id).stream){
      assert hex(MessageDigest.getInstance("SHA-256").digest(in.readAllBytes())).equals(hashes.getString(id)):"wrong original";
    }
  }
  static void unavailable(Gallery g,String id)throws Exception{
    assert !g.local(id);
    try(InputStream in=g.original(id).stream){in.readAllBytes();throw new AssertionError("stale original exposed");}
    catch(IOException expected){}
  }
  static void checkAll(Gallery g,JSONObject hashes)throws Exception{
    for(Iterator<String> it=hashes.keys();it.hasNext();)original(g,it.next(),hashes);
  }
  public static void main(String[] a)throws Exception{
    byte[] key=parseKey(a[0]);File base=new File(a[3]);
    JSONObject hashes=new JSONObject(Files.readString(Path.of(a[4])));
    String stage=a[5],id=a[6];
    Wire wire=new Wire(key,url->{
      String local=url.startsWith("https://ntfy.sh/")?url.replace("https://ntfy.sh",a[1]):
        url.equals("https://a.trycloudflare.com/v1")?a[2]+"/v1":null;
      if(local==null)throw new AssertionError("unexpected endpoint");
      return (HttpURLConnection)new URL(local).openConnection(Proxy.NO_PROXY);
    });
    Call call=new Call();
    Gallery g=new Gallery(wire,base);
    if("seed".equals(stage)){
      JSONObject data=g.fetch(call,"/feed");
      for(int i=0;i<data.getJSONArray("items").length();i++){
        String v=data.getJSONArray("items").getJSONObject(i).getString("id");
        g.prepare(call,v,p->{});
      }
      assert size(g)==4;
      checkAll(g,hashes);
    }else if("partial".equals(stage)||"crash".equals(stage)){
      assert size(g)==4;
      byte[] lastTrustedIndex=Files.readAllBytes(g.file("index").toPath());
      g.fetch(call,"/feed");
      assert size(g)==3&&held(g)==1;
      unavailable(g,id);
      assert !g.file(id).exists()&&g.file("quarantine/"+id).isDirectory();
      if("crash".equals(stage)){
        // Simulate the old encrypted index surviving a crash after the move,
        // before replacing the index. Only this exact old authorized row can
        // recover its moved ciphertext during cold startup.
        Gallery.atomic(g.file("index"),lastTrustedIndex);
        g.close(false);
        g=new Gallery(wire,base);
        assert size(g)==4&&held(g)==0;
        original(g,id,hashes);
      }
    }else if("conflict".equals(stage)){
      assert size(g)==4;
      JSONObject row=new JSONObject(a[7]);
      String identity=id+"\n"+row.getLong("bytes")+"\n"+Long.toHexString(Double.doubleToLongBits(row.getDouble("mtime")))+"\n"+row.getString("rev");
      String tag=hex(MessageDigest.getInstance("SHA-256").digest(identity.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
      File bucket=g.file("quarantine/"+id+"/"+tag);
      Files.createDirectories(new File(bucket,"original").toPath());
      byte[] conflict={1,2,3,4};
      Files.write(new File(bucket,"row").toPath(),conflict);
      Files.write(new File(bucket,"original/0").toPath(),conflict);
      byte[] index=Files.readAllBytes(g.file("index").toPath());
      try{g.fetch(call,"/feed");throw new AssertionError("conflicting held identities accepted");}catch(Exception expected){}
      assert Arrays.equals(index,Files.readAllBytes(g.file("index").toPath())):"failed reconciliation rewrote index";
      assert Arrays.equals(conflict,Files.readAllBytes(new File(bucket,"original/0").toPath())):"conflicting held bytes overwritten";
      original(g,id,hashes);
    }else if("restore-crash".equals(stage)){
      assert size(g)==3&&held(g)==1;
      JSONObject row=new JSONObject(a[7]);
      // Exercise only the real file-move portion, then stop before the index
      // write. Reflection is limited to this disposable regression fixture.
      java.lang.reflect.Method move=Gallery.class.getDeclaredMethod("restoreRetired",String.class,long.class,double.class,String.class);
      move.setAccessible(true);
      assert Boolean.TRUE.equals(move.invoke(g,id,row.getLong("bytes"),row.getDouble("mtime"),row.getString("rev")));
      assert g.file(id).exists();
      g.close(false);
      g=new Gallery(wire,base);
      assert size(g)==3:"old index has not yet admitted restored row";
      g.fetch(call,"/feed");
      assert size(g)==4&&held(g)==0&&unknown(g)==0:"exact proof survives interrupted restore";
      original(g,id,hashes);
    }else if("restore".equals(stage)){
      g.fetch(call,"/feed");
      assert size(g)==4&&held(g)==0;
      checkAll(g,hashes);
    }else if("replacement".equals(stage)){
      assert size(g)==4;
      g.fetch(call,"/feed");
      assert size(g)==3&&held(g)==1;
      unavailable(g,id);
      g.prepare(call,id,p->{});
      assert size(g)==4&&held(g)==1;
      original(g,id,hashes);
    }else if("empty".equals(stage)){
      assert size(g)==4;
      g.fetch(call,"/feed");
      assert size(g)==0&&held(g)==4;
      unavailable(g,id);
    }else if("restore-new".equals(stage)){
      assert size(g)==0&&held(g)==4;
      g.fetch(call,"/feed");
      assert size(g)==4&&held(g)==1:"old different revision must stay held";
      checkAll(g,hashes);
    }else if("swap".equals(stage)){
      // Both old and new revisions of this same ID are held. The AEAD part
      // labels are the same across these legacy cache generations.
      assert size(g)==0&&held(g)==4;
      JSONObject oldRow=new JSONObject(a[7]);
      String identity=id+"\n"+oldRow.getLong("bytes")+"\n"+Long.toHexString(Double.doubleToLongBits(oldRow.getDouble("mtime")))+"\n"+oldRow.getString("rev");
      String tag=hex(MessageDigest.getInstance("SHA-256").digest(identity.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
      File[] buckets=g.file("quarantine/"+id).listFiles();
      assert buckets!=null&&buckets.length==2;
      File oldBucket=Arrays.stream(buckets).filter(b->b.getName().equals(tag)).findFirst().orElseThrow();
      File newBucket=Arrays.stream(buckets).filter(b->!b.equals(oldBucket)).findFirst().orElseThrow();
      byte[] validDifferentGeneration=Files.readAllBytes(new File(newBucket,"original/0").toPath());
      // The replacement ciphertext authenticates under its old id-only part
      // purpose, but must not satisfy the older revision's held manifest.
      assert wire.crypt("android/"+id+"/0",validDifferentGeneration,false).length>0;
      Files.write(new File(oldBucket,"original/0").toPath(),validDifferentGeneration);
      g.fetch(call,"/feed");
      assert size(g)==3&&held(g)==1;
      unavailable(g,id);
      assert new File(oldBucket,"original").isDirectory();
      System.out.println("PASS valid ciphertext from another revision rejected by exact held manifest");
    }else if("delete".equals(stage)){
      JSONArray rows=g.snapshot().getJSONArray("items");
      JSONObject row=null;
      for(int i=0;i<rows.length();i++)if(id.equals(rows.getJSONObject(i).getString("id")))row=rows.getJSONObject(i);
      assert row!=null;
      g.fetch(call,"/d/"+id,row);
      assert size(g)==3&&held(g)==0;
      assert !g.file(id).exists()&&!g.file("quarantine/"+id).exists();
    }else if("index-lost".equals(stage)){
      assert size(g)==3;
      assert g.file("index").delete();
      g.close(false);
      g=new Gallery(wire,base);
      assert size(g)==0&&unknown(g)==3;
      g.fetch(call,"/feed");
      assert size(g)==0&&unknown(g)==3:"orphan bytes must not be bound by new filename/index";
      for(Iterator<String> it=hashes.keys();it.hasNext();){String old=it.next();unavailable(g,old);}
    }else if("legacy".equals(stage)){
      assert size(g)==3&&held(g)==1;
      g.fetch(call,"/feed");
      assert size(g)==3&&held(g)==1:"empty rev cannot prove exact identity";
      unavailable(g,id);
    }else if("tamper".equals(stage)){
      assert size(g)==3&&held(g)==1;
      File[] buckets=g.file("quarantine/"+id).listFiles();
      assert buckets!=null&&buckets.length==1;
      File manifest=new File(buckets[0],"row");
      byte[] bytes=Files.readAllBytes(manifest.toPath());bytes[15]^=1;Files.write(manifest.toPath(),bytes);
      g.fetch(call,"/feed");
      assert size(g)==3&&held(g)==1;
      unavailable(g,id);
      assert new File(buckets[0],"original").exists():"do not delete unknown held ciphertext";
    }else if("wipe".equals(stage)){
      File oldRoot=g.root;
      g.close(true);
      assert !oldRoot.exists();
      System.out.println("PASS explicit pairing wipe also removes quarantined ciphertext");
      return;
    }else throw new AssertionError(stage);
    g.close(false);
    System.out.println("PASS "+stage);
  }
}

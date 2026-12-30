package cn.dsh.gallery;

import java.io.*;
import java.nio.file.*;
import java.util.*;

public final class ExportTest {
  static final String A="content://fixture/tree/first", B="content://fixture/tree/second";
  static final byte[] bytes=new byte[150000];
  static final Wire.Call call=new Wire.Call();

  static class Fake implements ExportTargets.Provider {
    Set<String> allowed=new HashSet<>();
    Map<String,ByteArrayOutputStream> saved=new HashMap<>();
    boolean deny,writeFail,readOnly;
    String last;
    int discarded;
    public void retain(String tree) throws IOException {
      if(deny) throw new IOException();
      allowed.add(tree);
    }
    public void release(String tree) { allowed.remove(tree); }
    public String describe(String tree) throws IOException {
      if(!allowed.contains(tree)||readOnly) throw new IOException();
      return tree.equals(A)?"照片甲":"照片乙";
    }
    public String create(String tree,String mime,String name) {
      assert mime.equals("image/png") && name.endsWith(".png");
      return last=tree+"/"+name;
    }
    public OutputStream open(String u) throws Exception {
      if(writeFail) throw new IOException();
      ByteArrayOutputStream out=new ByteArrayOutputStream();
      saved.put(u,out);
      return out;
    }
    public void publish(String tree,String u) {
      assert u.startsWith(tree+"/") && Arrays.equals(bytes,saved.get(u).toByteArray());
    }
    public void discard(String tree,String u) { saved.remove(u);discarded++; }
  }

  static Gallery.Image image() throws Exception {
    return new Gallery.Image("image/png",new ByteArrayInputStream(bytes));
  }
  static void mustFail(ExportTargets t,String folder) throws Exception {
    String old=t.current();
    try { t.change(folder,call); throw new AssertionError(); }
    catch(Wire.RemoteError expected){ assert t.current().equals(old); }
  }
  static void failWrite(ExportTargets t) throws Exception {
    try(ExportTargets.Lease l=t.acquire()) {
      try {l.write(image(),"Comfy",call);throw new AssertionError();}
      catch(Wire.RemoteError expected){assert !expected.getMessage().contains("content:");}
    }
  }
  public static void main(String[] args) throws Exception {
    new Random(12).nextBytes(bytes);
    File root=Files.createTempDirectory("synthetic-export").toFile();
    try {
      File file=new File(root,"export-tree");
      Fake provider=new Fake();
      ExportTargets t=new ExportTargets(file,provider);
      try(ExportTargets.Lease first=t.acquire()) {
        t.change(A,call);
        assert first.write(image(),"Gallery",call).contains("Download/");
        assert provider.last.startsWith("/Gallery-");
      }
      t=new ExportTargets(file,provider);
      assert t.current().equals(A);
      t.change(null,call);
      assert t.current().equals(A);
      mustFail(t,"https://invalid");
      provider.deny=true;
      mustFail(t,B);
      provider.deny=false;
      provider.readOnly=true;
      mustFail(t,B);
      provider.readOnly=false;
      assert !provider.allowed.contains(B);
      try(ExportTargets.Lease a=t.acquire();ExportTargets.Lease second=t.acquire()) {
        t.change(B,call);
        assert provider.allowed.contains(A);
        assert a.write(image(),"Comfy",call).contains("照片甲");
        a.close();
        assert provider.allowed.contains(A);
        assert second.write(image(),"Gallery",call).contains("照片甲");
        assert provider.last.startsWith(A+"/Gallery-");
      }
      assert !provider.allowed.contains(A);
      String previous=provider.last;
      try(ExportTargets.Lease b=t.acquire()) {
        assert b.write(image(),"Comfy",call).contains("照片乙");
        assert provider.last.startsWith(B+"/Comfy-");
      }
      provider.writeFail=true;
      failWrite(t);
      assert provider.discarded==1 && provider.saved.size()==4;
      provider.writeFail=false;
      provider.allowed.clear();
      previous=provider.last;
      failWrite(t);
      assert previous.equals(provider.last) && t.current().equals(B);
      t.change(B,call);
      Wire.Call cancel=new Wire.Call();
      try(ExportTargets.Lease b=t.acquire()) {
        Gallery.Image stream=new Gallery.Image("image/png",new ByteArrayInputStream(bytes){
          public synchronized int read(byte[] b,int off,int len){
            int n=super.read(b,off,len);
            if(pos>65536) cancel.stop();
            return n;
          }
        });
        try { b.write(stream,"Gallery",cancel); throw new AssertionError(); }
        catch(Wire.RemoteError expected){ assert provider.discarded==2; }
      }
      assert provider.saved.size()==4;
      t.change("",call);
      assert !file.exists() && provider.allowed.isEmpty() && new ExportTargets(file,provider).current().isEmpty();
      Files.write(file.toPath(),new byte[0]);
      failWrite(new ExportTargets(file,provider));
      assert provider.saved.size()==4;
      assert ExportTargets.PROJECT.equals("https://github.com/Mr-Y-LYB/dsh-lan-gallery");
      System.out.println("PASS default, SAF policy mock: cancel, restart, both stems, outstanding writers, revoke, denied, cleanup, reset, corrupt state, fixed URL");
    } finally {Gallery.remove(root);}
  }
}

package cn.dsh.gallery;

import java.io.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/** Filesystem fixtures: no actual Android keys, pair codes or pictures. */
public final class PairingCleanupTest {
  private static String root(char c){char[] chars=new char[64];Arrays.fill(chars,c);return new String(chars);}
  private static void ensure(boolean value,String details){if(!value)throw new AssertionError(details);}
  interface Throwing {void run()throws Exception;}
  private static void rejected(Throwing action)throws Exception{
    try{action.run();throw new AssertionError("Expected refusal");}catch(IOException expected){}
  }
  private static Path item(Path base,String root)throws IOException{
    Path chapter=base.resolve(root).resolve("00000000000000000000000000000001");
    Files.createDirectories(chapter);
    return Files.write(chapter.resolve("0"),new byte[]{1,2,3});
  }

  public static void main(String[] args)throws Exception{
    Path dir=Files.createTempDirectory("pairing-cleanup-fixture");
    try{
      Path cache=dir.resolve("images"),journal=dir.resolve("pair.cleanup"),pair=dir.resolve("pair");
      String a=root('a'),b=root('b'),c=root('c');
      Path old=item(cache,a),orphan=item(cache,b);
      PairingCleanup state=new PairingCleanup(cache.toFile(),journal.toFile());
      ensure(state.read()==null,"No deletion journal at ordinary launch");
      ensure(state.hasRetainedCache(),"Missing pair file does not hide recovery evidence");
      state.finishPair(a); // Successfully authenticated current pair, no explicit cleanup intent.
      ensure(Files.exists(old)&&Files.exists(orphan),"Ordinary authenticated boot preserves other encrypted roots");
      ensure(!PairingCleanup.present(pair.toFile()),"Missing pair remains missing");
      rejected(()->state.ensureOrdinaryPair(false,false,false,b));
      rejected(()->state.ensureOrdinaryPair(false,true,false,c));
      state.ensureOrdinaryPair(true,true,true,a);
      rejected(()->state.ensureOrdinaryPair(true,true,false,b));
      state.ensureOrdinaryPair(true,true,false,c);
      ensure(Files.exists(old)&&Files.exists(orphan),"Rejected ordinary recovery never deletes any bytes");

      // Crash after journal preparation but before authenticated pair commit.
      state.beginPair(b);
      PairingCleanup reboot=new PairingCleanup(cache.toFile(),journal.toFile());
      ensure(reboot.read()!=null&&!reboot.read().disconnect,"Prepared pair survives process death");
      reboot.finishPair(a);
      ensure(Files.exists(old)&&Files.exists(orphan)&&reboot.read()==null,
             "Mismatched authenticated old pair means no committed swap, leave both roots");

      // Crash after committed pair file, before pruning other roots.
      state.beginPair(b);
      byte[] wrapped={0x11,0x22,0x33};
      PairingCleanup.atomic(pair.toFile(),wrapped);
      Path outsider=Files.write(dir.resolve("outside"),new byte[]{9});
      Files.createSymbolicLink(cache.resolve(c),outsider);
      reboot=new PairingCleanup(cache.toFile(),journal.toFile());
      reboot.finishPair(b);
      ensure(!Files.exists(old)&&Files.exists(orphan)&&Files.exists(outsider),"Committed swap removes revoked roots but does not follow symlink");
      ensure(Arrays.equals(Files.readAllBytes(pair),wrapped)&&reboot.read()==null,
        "Authenticated target pair and content preserved");
      // Same-root confirmed re-pair retains exact content.
      state.beginPair(b);state.finishPair(b);
      ensure(Files.exists(orphan),"Same-root re-pair preserves bound originals");

      rejected(state::eraseDisconnected);
      Files.write(journal,"pair\n../outside\n".getBytes(StandardCharsets.US_ASCII));
      rejected(()->state.finishPair(b));
      ensure(Files.exists(orphan)&&Files.exists(outsider),"Malformed journal fails closed");
      state.beginDisconnect();
      ensure(state.read().disconnect,"Explicit intent durable before erasure");
      // Reboot cannot activate old pair while a disconnect is pending.
      rejected(()->state.finishPair(b));
      state.eraseDisconnected();
      ensure(!Files.exists(cache)&&state.read().disconnect,"Cache erased but intent retained until key revocation");
      state.eraseDisconnected(); // Idempotent completion after another crash.
      Files.deleteIfExists(pair);
      state.clear();
      ensure(state.read()==null&&!state.hasRetainedCache(),"Confirmed disconnect completed");
      state.ensureOrdinaryPair(false,false,false,c);
      ensure(Files.exists(outsider),"Unrelated filesystem content untouched");
      System.out.println("PASS ordinary boot retains encrypted orphan roots, normal pair cannot open orphan, interrupted swap rollback, committed swap, same-root retention, malformed marker, explicit disconnect retry, no external link traversal");
    } finally {
      java.nio.file.Files.walkFileTree(dir,new SimpleFileVisitor<Path>(){
        @Override public FileVisitResult visitFile(Path p,java.nio.file.attribute.BasicFileAttributes a)throws IOException{Files.delete(p);return FileVisitResult.CONTINUE;}
        @Override public FileVisitResult postVisitDirectory(Path p,IOException e)throws IOException{if(e!=null)throw e;Files.delete(p);return FileVisitResult.CONTINUE;}
      });
    }
  }
}

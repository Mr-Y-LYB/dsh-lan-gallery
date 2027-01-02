package cn.dsh.gallery;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;

/**
 * Recovery journal for user-confirmed pair replacement and disconnect only.
 * The journal contains no key: just an operation and the already derived
 * cache-directory name to retain. It never authorizes reading another root.
 */
final class PairingCleanup {
  static final class Intent {
    final boolean disconnect;
    final String keep;
    Intent(boolean disconnect,String keep){this.disconnect=disconnect;this.keep=keep;}
  }
  private final File cache,journal;
  PairingCleanup(File cache,File journal){this.cache=cache;this.journal=journal;}
  private static boolean root(String name){return name!=null&&name.matches("[a-f0-9]{64}");}

  Intent read() throws IOException {
    final byte[] bytes;
    try {
      BasicFileAttributes attrs=Files.readAttributes(journal.toPath(),BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
      if(!attrs.isRegularFile()||attrs.size()>80)throw new IOException("Invalid pairing cleanup journal");
      bytes=Files.readAllBytes(journal.toPath());
    }catch(NoSuchFileException absent){return null;}
    String value=new String(bytes,StandardCharsets.US_ASCII);
    if(value.equals("disconnect\n"))return new Intent(true,null);
    if(value.startsWith("pair\n")&&value.endsWith("\n")){
      String keep=value.substring(5,value.length()-1);
      if(root(keep))return new Intent(false,keep);
    }
    throw new IOException("Invalid pairing cleanup journal");
  }
  static void atomic(File target,byte[] bytes)throws IOException{
    Path tmp=Files.createTempFile(target.getParentFile().toPath(),target.getName()+".",".tmp");
    try{
      try(FileOutputStream out=new FileOutputStream(tmp.toFile())){
        out.write(bytes);out.getFD().sync();
      }
      Files.move(tmp,target.toPath(),StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);
    }finally{Files.deleteIfExists(tmp);}
  }
  private void write(String value)throws IOException{atomic(journal,value.getBytes(StandardCharsets.US_ASCII));}
  static boolean present(File file)throws IOException{
    try{Files.readAttributes(file.toPath(),BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);return true;}
    catch(NoSuchFileException absent){return false;}
  }
  boolean hasRetainedCache()throws IOException{
    Path dir=cache.toPath();
    if(!present(cache))return false;
    if(!Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS))throw new IOException("Invalid cache root");
    try(DirectoryStream<Path> paths=Files.newDirectoryStream(dir)){return paths.iterator().hasNext();}
  }
  boolean containsRoot(String name)throws IOException{
    if(!root(name))throw new IOException("Invalid pairing root");
    try{Files.readAttributes(cache.toPath().resolve(name),BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);return true;}
    catch(NoSuchFileException absent){return false;}
  }
  void ensureOrdinaryPair(boolean currentAuthenticated,boolean priorPairFile,boolean sameKey,String targetRoot)throws IOException{
    if(!root(targetRoot))throw new IOException("Invalid pairing root");
    if(!currentAuthenticated&&(priorPairFile||hasRetainedCache()))
      throw new IOException("发现未能恢复的原配对或加密缓存，已安全保留。请先确认旧缓存恢复或清除方式。");
    if(currentAuthenticated&&!sameKey&&containsRoot(targetRoot))
      throw new IOException("该配对码对应未授权的历史加密缓存，请先确认恢复或清除方式。");
  }
  void beginPair(String keep)throws IOException{
    if(!root(keep))throw new IOException("Invalid pairing root");
    write("pair\n"+keep+"\n");
  }
  void beginDisconnect()throws IOException{write("disconnect\n");}
  void clear()throws IOException{Files.deleteIfExists(journal.toPath());}

  // Only a successfully decrypted *current* pair file can commit this cleanup.
  // An interrupted write with the old pair still intact is not a committed swap.
  void finishPair(String authenticatedRoot)throws IOException{
    if(!root(authenticatedRoot))throw new IOException("Invalid authenticated pairing root");
    Intent intent=read();
    if(intent==null)return;
    if(intent.disconnect)throw new IOException("Disconnect cleanup has not completed");
    if(intent.keep.equals(authenticatedRoot))eraseExcept(authenticatedRoot);
    clear();
  }
  void eraseDisconnected()throws IOException{
    Intent intent=read();
    if(intent==null||!intent.disconnect)throw new IOException("Missing confirmed disconnect");
    eraseExcept(null);
    // Keep the journal until the caller has removed both pairing keys.
  }
  private void eraseExcept(String keep)throws IOException{
    Path dir=cache.toPath();
    if(!present(cache))return;
    if(!Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS))throw new IOException("Invalid cache root");
    try(DirectoryStream<Path> paths=Files.newDirectoryStream(dir)){
      for(Path child:paths){
        if(keep!=null&&child.getFileName().toString().equals(keep))continue;
        // Do not follow links outside this app-private cache tree.
        Files.walkFileTree(child,new SimpleFileVisitor<Path>(){
          @Override public FileVisitResult visitFile(Path path,BasicFileAttributes attrs)throws IOException{
            Files.delete(path);return FileVisitResult.CONTINUE;
          }
          @Override public FileVisitResult postVisitDirectory(Path path,IOException error)throws IOException{
            if(error!=null)throw error;
            Files.delete(path);return FileVisitResult.CONTINUE;
          }
        });
      }
    }
    if(keep==null)Files.deleteIfExists(dir);
  }
}

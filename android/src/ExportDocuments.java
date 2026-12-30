package cn.dsh.gallery;

import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.provider.MediaStore;
import java.io.*;

/** No filesystem resolution of SAF IDs. Only the picker can supply a tree. */
final class ExportDocuments implements ExportTargets.Provider {
  private static ExportTargets instance;
  private static final int RW = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
  private final ContentResolver resolver;

  static synchronized ExportTargets get(Context context) {
    if (instance == null) {
      Context app = context.getApplicationContext();
      instance = new ExportTargets(new File(app.getNoBackupFilesDir(),"export-tree"),
          new ExportDocuments(app.getContentResolver()));
    }
    return instance;
  }

  private ExportDocuments(ContentResolver resolver) { this.resolver=resolver; }

  static Intent choose() {
    return new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(RW
        | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
  }

  static Intent repository() {
    return new Intent(Intent.ACTION_VIEW,Uri.parse(ExportTargets.PROJECT))
        .addCategory(Intent.CATEGORY_BROWSABLE);
  }

  static String result(Intent intent) throws IOException {
    if (intent == null || (intent.getFlags() & RW) != RW || intent.getData() == null)
      throw new IOException();
    String tree = intent.getData().toString();
    parent(tree);
    return tree;
  }

  private static Uri parent(String key) throws IOException {
    Uri uri=Uri.parse(key);
    if (!"content".equals(uri.getScheme()) || uri.getAuthority()==null ||
        uri.getEncodedQuery()!=null || uri.getEncodedFragment()!=null ||
        !DocumentsContract.isTreeUri(uri) || uri.getPathSegments().size()!=2)
      throw new IOException();
    return DocumentsContract.buildDocumentUriUsingTree(uri,DocumentsContract.getTreeDocumentId(uri));
  }

  public void retain(String tree) {
    resolver.takePersistableUriPermission(Uri.parse(tree),RW);
  }

  public void release(String tree) {
    resolver.releasePersistableUriPermission(Uri.parse(tree),RW);
  }

  public String describe(String tree) throws Exception {
    boolean granted=false;
    for (UriPermission p:resolver.getPersistedUriPermissions())
      if (p.getUri().equals(Uri.parse(tree)) && p.isReadPermission() && p.isWritePermission()) granted=true;
    if (!granted) throw new IOException();
    String[] columns={Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS, Document.COLUMN_DISPLAY_NAME};
    try (Cursor c=resolver.query(parent(tree),columns,null,null,null)) {
      if (c==null || !c.moveToFirst() || !Document.MIME_TYPE_DIR.equals(c.getString(0))
          || (c.getInt(1)&Document.FLAG_DIR_SUPPORTS_CREATE)==0) throw new IOException();
      String name=c.getString(2);
      if (name==null) return "所选文件夹";
      name=name.replaceAll("[\\p{Cc}\\p{Cf}]","").trim();
      return name.isEmpty() ? "所选文件夹" : name.substring(0,Math.min(name.length(),100));
    }
  }

  public String create(String tree,String mime,String name) throws Exception {
    Uri doc;
    if (tree.isEmpty()) {
      ContentValues row = new ContentValues();
      row.put(MediaStore.MediaColumns.DISPLAY_NAME,name);
      row.put(MediaStore.MediaColumns.MIME_TYPE,mime);
      row.put(MediaStore.MediaColumns.RELATIVE_PATH,Environment.DIRECTORY_DOWNLOADS+"/DSH Gallery");
      row.put(MediaStore.MediaColumns.IS_PENDING,1);
      doc=resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,row);
    } else {
      Uri root=parent(tree);
      doc=DocumentsContract.createDocument(resolver,root,mime,name);
      if (doc==null || !"content".equals(doc.getScheme()) ||
          !root.getAuthority().equals(doc.getAuthority()) || !DocumentsContract.isTreeUri(doc)
          || !DocumentsContract.getTreeDocumentId(root).equals(DocumentsContract.getTreeDocumentId(doc))
          || DocumentsContract.getDocumentId(root).equals(DocumentsContract.getDocumentId(doc)))
        throw new IOException();
    }
    if (doc==null) throw new IOException();
    return doc.toString();
  }

  public OutputStream open(String document) throws Exception {
    return resolver.openOutputStream(Uri.parse(document),"w");
  }

  public void publish(String tree,String document) throws Exception {
    if (tree.isEmpty()) {
      ContentValues row=new ContentValues();
      row.put(MediaStore.MediaColumns.IS_PENDING,0);
      if (resolver.update(Uri.parse(document),row,null,null)!=1) throw new IOException();
    }
  }

  public void discard(String tree,String document) throws Exception {
    Uri doc=Uri.parse(document);
    if (tree.isEmpty() ? resolver.delete(doc,null,null)!=1 : !DocumentsContract.deleteDocument(resolver,doc))
      throw new IOException();
  }
}

package cn.dsh.gallery;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;

/** Snapshot an export destination at submission, retaining changed grants until the last writer exits. */
final class ExportTargets {
  static final String DEFAULT = "";
  static final String BROKEN = "!unreadable";
  static final String DOWNLOADS = "Download/DSH Gallery";
  static final String RESELECT = "文件夹不可用或授权已失效，请重新选择或恢复默认位置";
  static final String PROJECT = "https://github.com/Mr-Y-LYB/dsh-lan-gallery";

  interface Provider {
    void retain(String tree) throws Exception;
    String describe(String tree) throws Exception;
    void release(String tree);
    String create(String tree, String mime, String name) throws Exception;
    OutputStream open(String document) throws Exception;
    void publish(String tree, String document) throws Exception;
    void discard(String tree, String document) throws Exception;
  }

  private final File file;
  private final Provider provider;
  private final Map<String,Integer> users = new HashMap<>();
  private volatile String selected;

  ExportTargets(File file, Provider provider) {
    this.file = file;
    this.provider = provider;
    selected = DEFAULT;
    if (file.exists()) {
      try {
        if (file.length() == 0 || file.length() > 16384) throw new IOException();
        selected = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
        if (!selected.startsWith("content://")) selected = BROKEN;
      } catch (Exception invalid) {
        selected = BROKEN; // Never silently redirect an unreadable preference.
      }
    }
  }

  String current() {
    return selected;
  }

  String label(String tree) throws Wire.RemoteError {
    if (DEFAULT.equals(tree)) return DOWNLOADS;
    try {
      if (!BROKEN.equals(tree)) return provider.describe(tree);
    } catch (Exception unavailable) {
      // Never include provider exceptions or document IDs in UI messages.
    }
    throw new Wire.RemoteError(RESELECT);
  }

  synchronized Lease acquire() {
    String tree = selected;
    users.put(tree, users.getOrDefault(tree,0)+1);
    return new Lease(tree);
  }

  // Serialize configuration updates separately from short lease operations.
  private final Object updates = new Object();

  void change(String next, Wire.Call call) throws Wire.RemoteError {
    if (next == null) return; // Picker cancelled.
    synchronized (updates) {
      boolean retained = false;
      try {
        call.check();
        if (!DEFAULT.equals(next)) {
          if (!next.startsWith("content://") || next.getBytes(StandardCharsets.UTF_8).length > 16384)
            throw new IOException();
          provider.retain(next);
          retained = true;
          label(next);
        }
        call.check();
        if (DEFAULT.equals(next)) Files.deleteIfExists(file.toPath());
        else Gallery.atomic(file,next.getBytes(StandardCharsets.UTF_8));
        String old;
        synchronized (this) {
          old = selected;
          selected = next;
        }
        retire(old);
      } catch (Exception failure) {
        if (retained) retire(next);
        throw new Wire.RemoteError("未更改保存位置，请选择允许读写的文件夹并检查可用空间");
      }
    }
  }

  private void retire(String tree) {
    synchronized (this) {
      if (DEFAULT.equals(tree) || BROKEN.equals(tree) || selected.equals(tree) || users.containsKey(tree)) return;
    }
    try { provider.release(tree); } catch (RuntimeException ignored) { }
  }

  final class Lease implements AutoCloseable {
    final String tree;
    private boolean closed;
    Lease(String tree) { this.tree=tree; }

    String write(Gallery.Image image, String stem, Wire.Call call) throws Exception {
      String document = null;
      String label;
      try {
        try (InputStream in = image.stream) {
          call.check();
          label = label(tree);
          String ext = image.mime.equals("image/jpeg") ? "jpg" : image.mime.substring(6);
          String name = stem + "-" + Wire.hex(Wire.random(8)) + "." + ext;
          document = provider.create(tree,image.mime,name);
          if (document == null) throw new IOException();
          try (OutputStream out = provider.open(document)) {
            if (out == null) throw new IOException();
            byte[] buffer = new byte[65536];
            int n;
            while ((n=in.read(buffer)) != -1) {
              call.check();
              out.write(buffer,0,n);
            }
          }
        }
        call.check();
        provider.publish(tree,document);
        return "已保存至 " + label;
      } catch (Exception failure) {
        if (document != null) {
          try { provider.discard(tree,document); }
          catch (Exception cleanup) {
            throw new Wire.RemoteError("未完成保存，目标文件夹中可能有残留文件，请检查");
          }
        }
        if (failure instanceof Wire.RemoteError) throw failure;
        throw new Wire.RemoteError(DEFAULT.equals(tree)
            ? "保存失败，请检查空间或到图库重新获取"
            : "未能保存到所选文件夹，请检查授权、空间和原图，或重新选择文件夹");
      }
    }

    public void close() {
      boolean last;
      synchronized (ExportTargets.this) {
        if (closed) return;
        closed=true;
        int count=users.get(tree)-1;
        last=count==0;
        if (last) users.remove(tree); else users.put(tree,count);
      }
      if (last && !selected.equals(tree)) synchronized (updates) { retire(tree); }
    }
  }
}

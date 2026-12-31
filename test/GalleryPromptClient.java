package cn.dsh.gallery;

import java.io.File;
import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import org.json.JSONObject;

/** Verify the actual Android Gallery and Wire classes, including the long response path. */
public final class GalleryPromptClient {
  public static void main(String[] args) throws Exception {
    String host = "http://127.0.0.1:" + Integer.parseInt(args[1]);
    Wire wire = new Wire(Wire.parseKey(args[0]), url -> (HttpURLConnection)
        new URL(host + (url.startsWith("https://ntfy.sh/") ? "/address" : "/v1"))
            .openConnection(Proxy.NO_PROXY));
    Gallery gallery = new Gallery(wire, new File(args[2]));
    Wire.Call call = new Wire.Call();
    gallery.fetch(call, "/list");
    String path = "/j/" + args[3];
    JSONObject data = gallery.fetch(call, path);
    String text = "合成測試🌙\n".repeat(64000) + "END";
    assert data.getString("prompt").equals(text);
    assert data.getString("negative_prompt").equals("fixture-negative");
    assert !data.toString().contains("UNRELATED");
    gallery.close(true);
    try {
      gallery.fetch(call, path);
      throw new AssertionError("closed pairing returned text");
    } catch (InterruptedIOException expected) {}
    System.out.println("PASS Android Gallery and Wire: complete long Unicode prompt, negative text, closed pairing");
  }
}

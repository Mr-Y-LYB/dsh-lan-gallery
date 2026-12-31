package cn.dsh.gallery;
import java.net.*;
import java.util.Base64;
import java.util.Arrays;
import org.json.*;
public final class ChatClient {
 public static void main(String[] args)throws Exception{
  String host="http://127.0.0.1:"+Integer.parseInt(args[1]);
  Wire w=new Wire(Wire.parseKey(args[0]),url->(HttpURLConnection)new URL(host+(url.contains("ntfy.sh")?"/address":"/v1")).openConnection(Proxy.NO_PROXY));
  Wire.Call call=new Wire.Call();
  JSONObject ping=w.request(call,"/chat",new JSONObject().put("op","ping")).json();
  assert ping.getBoolean("available");String grant=ping.getString("grant");
  byte[] image=new byte[65536];Arrays.fill(image,(byte)7);
  JSONObject msg=new JSONObject().put("op","submit").put("grant",grant).put("task","b".repeat(32))
    .put("text","雨夜山景🌙".repeat(12000)).put("image",Base64.getEncoder().encodeToString(image));
  assert w.request(call,"/chat",msg).json().getString("status").equals("running");
  assert w.request(call,"/chat",msg).json().getString("status").equals("running");
  assert w.request(call,"/chat",new JSONObject().put("op","snapshot").put("grant",grant)).json().getJSONArray("messages").length()==1;
  System.out.println("PASS Android Wire chunked DSH text + image, lost-reply retry, one message");
 }
}

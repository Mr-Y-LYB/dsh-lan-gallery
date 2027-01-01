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
  JSONObject ping=w.request(call,"/chat",new JSONObject().put("op","ping").put("deviceProof","f".repeat(64))).json();
  assert ping.getBoolean("available")&&!w.hasChatDeviceIdentity();
  w.setChatDeviceProof("a".repeat(64));assert w.hasChatDeviceIdentity();
  ping=w.request(call,"/chat",new JSONObject().put("op","ping").put("deviceProof","f".repeat(64))).json();
  String grant=ping.getString("grant"),session=ping.getString("session");
  byte[] image=new byte[65536];Arrays.fill(image,(byte)7);
  JSONObject msg=new JSONObject().put("op","submit").put("grant",grant).put("session",session).put("task","b".repeat(32))
    .put("deviceProof","f".repeat(64)).put("text","雨夜山景🌙".repeat(12000)).put("image",Base64.getEncoder().encodeToString(image));
  assert w.request(call,"/chat",msg).json().getString("status").equals("running");
  assert w.request(call,"/chat",msg).json().getString("status").equals("running");
  assert w.request(call,"/chat",new JSONObject().put("op","snapshot").put("grant",grant).put("session",session)).json().getJSONArray("messages").length()==1;
  JSONObject shortMsg=new JSONObject().put("op","submit").put("grant",grant).put("session",session).put("task","c".repeat(32)).put("text","  测试正文 🌿  ");
  assert w.request(call,"/chat",shortMsg).json().getString("status").equals("idle");
  try{
    w.request(call,"/chat",shortMsg.put("task","e".repeat(32)));
    throw new AssertionError("a matching message on an old desktop is not a receipt");
  }catch(Wire.RemoteError expected){assert expected.getMessage().contains("不会自动重发"):expected;}
  for(String op:new String[]{"stop","model_select","new_session","fork_session"}){
    try{
      w.request(call,"/chat",new JSONObject().put("op",op).put("grant",grant).put("session",session).put("task","d".repeat(32)));
      throw new AssertionError("lost reply for "+op);
    }catch(Wire.RemoteError expected){assert expected.getMessage().contains("不会自动重发"):expected;}
  }
  System.out.println("PASS Android Wire chunked DSH text + image, lost-reply receipt, old desktop uncertainty");
 }
}

package cn.dsh.gallery;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

public final class ChatWireTest{
  static final class Mock extends HttpsURLConnection{
    String type="text/event-stream",auth;int code=200;String response;
    ByteArrayOutputStream sent=new ByteArrayOutputStream();boolean closed;
    Mock(String response)throws Exception{super(new URL("https://fixture.invalid/chat/completions"));this.response=response;}
    public String getContentType(){return type;}public int getResponseCode(){return code;}
    public void connect(){} public void disconnect(){closed=true;}public boolean usingProxy(){return false;}
    public String getCipherSuite(){return "";} public Certificate[] getLocalCertificates(){return null;} public Certificate[] getServerCertificates(){return null;}
    public OutputStream getOutputStream(){return sent;} public InputStream getInputStream(){return new ByteArrayInputStream(response.getBytes(StandardCharsets.UTF_8));}
    public void setRequestProperty(String k,String v){if(k.equals("Authorization"))auth=v;super.setRequestProperty(k,v);}
  }
  static JSONObject row(String role,String text)throws Exception{return new JSONObject().put("role",role).put("text",text);}
  static String data(String chunk,String finish)throws Exception{
    JSONObject d=new JSONObject().put("content",chunk);JSONObject c=new JSONObject().put("delta",d).put("finish_reason",finish==null?JSONObject.NULL:finish);
    return "data: "+new JSONObject().put("choices",new JSONArray().put(c))+"\n\n";
  }
  public static void main(String...args)throws Exception{
    JSONObject cfg=new JSONObject().put("url","https://fixture.invalid/v1").put("key","synthetic").put("model","vision").put("guide","private-synthetic-guide");
    JSONArray history=new JSONArray().put(row("user","蓝色天际").put("image","AQID")).put(row("assistant","第一次回复")).put(row("user","换成暖色"));
    String s=data("新的",null)+data("自然光方案🌅",null)+data("","stop")+"data: [DONE]\n\n";
    Mock f=new Mock(s);StringBuilder live=new StringBuilder();
    String result=ChatWire.run(cfg,history,true,"krea",new Wire.Call(),u->f,live::append);
    assert result.equals("新的自然光方案🌅")&&live.toString().equals(result)&&f.closed;
    String sent=f.sent.toString("UTF-8");assert f.auth.equals("Bearer synthetic")&&!sent.contains("\"key\"");
    assert sent.contains("private-synthetic-guide")&&new JSONObject(sent).getJSONArray("messages").getJSONObject(1).getJSONArray("content").getJSONObject(1).getJSONObject("image_url").getString("url").equals("data:image/jpeg;base64,AQID")&&sent.contains("第一次回复")&&sent.contains("换成暖色");
    assert !ChatWire.requestBody(cfg,history,false,"general").toString().contains("private-synthetic-guide");
    Mock truncated=new Mock(data("不完整",null));
    try{ChatWire.run(cfg,history,false,"general",new Wire.Call(),u->truncated,x->{});throw new AssertionError();}
    catch(Wire.RemoteError expected){assert expected.getMessage().contains("中断");}
    Mock access=new Mock("");access.code=403;
    try{ChatWire.run(cfg,history,false,"general",new Wire.Call(),u->access,x->{});throw new AssertionError();}
    catch(Wire.RemoteError expected){assert expected.getMessage().contains("403");}
    Mock nonstream=new Mock("{\"choices\":[{\"message\":{\"content\":\"一次性返回\"},\"finish_reason\":\"stop\"}]}");nonstream.type="application/json";
    assert ChatWire.run(cfg,history,false,"general",new Wire.Call(),u->nonstream,x->{}).equals("一次性返回");
    System.out.println("PASS multi-turn text/image context, opt-in guide, SSE UTF-8, JSON fallback, auth, interruption");
  }
}

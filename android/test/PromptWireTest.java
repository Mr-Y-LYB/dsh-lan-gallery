package cn.dsh.gallery;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

public class PromptWireTest {
  static final class Fake extends HttpsURLConnection {
    final ByteArrayOutputStream sent=new ByteArrayOutputStream();
    int status=200; String response="{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"content\":\"优化的风景提示词\"}}]}";
    boolean closed;String auth;
    Fake(URL u){super(u);}
    public void connect(){}
    public void disconnect(){closed=true;}
    public boolean usingProxy(){return false;}
    public String getCipherSuite(){return "";}
    public Certificate[] getLocalCertificates(){return null;}
    public Certificate[] getServerCertificates(){return null;}
    public int getResponseCode(){return status;}
    public OutputStream getOutputStream(){return sent;}
    public InputStream getInputStream(){return new ByteArrayInputStream(response.getBytes(StandardCharsets.UTF_8));}
    public void setRequestProperty(String k,String v){if(k.equals("Authorization"))auth=v;super.setRequestProperty(k,v);}
  }
  interface Checked {void run()throws Exception;}
  static void fails(Checked c,String contains)throws Exception{
    try{c.run();throw new AssertionError("expected failure");}
    catch(Wire.RemoteError e){assert e.getMessage().contains(contains):e.getMessage();}
  }
  public static void main(String[] args)throws Exception{
    JSONObject cfg=new JSONObject().put("url","https://test.invalid/v1").put("model","vision-model").put("guide","自然光。").put("key","synthetic-key");
    assert PromptWire.endpoint(cfg.getString("url")).toString().equals("https://test.invalid/v1/chat/completions");
    assert PromptWire.endpoint("https://test.invalid/v1/chat/completions").toString().equals("https://test.invalid/v1/chat/completions");
    for(String bad:new String[]{"http://test.invalid/v1","https://a:b@test.invalid/v1","https://test.invalid/v1?key=a","https://test.invalid/#foo"})
      fails(()->PromptWire.endpoint(bad),"HTTPS");
    JSONObject saved=new JSONObject().put("url","https://api.deepseek.com/chat/completions").put("model","deepseek-flash").put("key","synthetic-stored-key").put("guide","never part of test");
    JSONObject draft=new JSONObject().put("url","https://api.deepseek.com").put("model","deepseek-flash").put("key","");
    JSONObject resolved=PromptWire.resolveConfig(draft,saved,false);
    assert resolved.getString("key").equals("synthetic-stored-key")&&!resolved.has("guide");
    draft.put("key","synthetic-new-key");
    resolved=PromptWire.resolveConfig(draft,saved,false);
    assert resolved.getString("key").equals("synthetic-new-key") && saved.getString("key").equals("synthetic-stored-key");
    Fake draftRequest=new Fake(PromptWire.endpoint(resolved.getString("url")));
    assert PromptWire.run(resolved,"",null,new Wire.Call(),true,u->draftRequest).has("message");
    assert draftRequest.auth.equals("Bearer synthetic-new-key")&&!draftRequest.sent.toString("UTF-8").contains("never part of test");
    draft.put("url","https://other.invalid").put("key","");
    fails(()->PromptWire.resolveConfig(draft,saved,false),"地址变化");
    draft.put("url","https://api.deepseek.com").put("key","Bearer synthetic");
    fails(()->PromptWire.resolveConfig(draft,saved,false),"Bearer");
    draft.put("key","synthetic\u200Bkey");
    fails(()->PromptWire.resolveConfig(draft,saved,false),"不可见");
    draft.put("key","synthetic-new-key").put("guide","retained");
    assert PromptWire.resolveConfig(draft,saved,true).getString("guide").equals("retained");
    for(int mode=0;mode<3;mode++){
      String prompt=mode==1?"":"日落山脉";
      byte[] image=mode==0?null:new byte[]{1,2,3};
      Fake fake=new Fake(PromptWire.endpoint(cfg.getString("url")));
      JSONObject ret=PromptWire.run(cfg,prompt,image,new Wire.Call(),false,url->fake);
      assert ret.getString("text").equals("优化的风景提示词");
      JSONObject body=new JSONObject(fake.sent.toString("UTF-8"));
      assert "vision-model".equals(body.getString("model"));
      JSONArray messages=body.getJSONArray("messages");
      assert messages.getJSONObject(0).getString("content").contains("自然光");
      Object content=messages.getJSONObject(1).get("content");
      if(mode==0)assert ((String)content).contains("日落山脉");
      else {
        JSONArray parts=(JSONArray)content;
        assert parts.getJSONObject(1).getJSONObject("image_url").getString("url").equals("data:image/jpeg;base64,AQID");
        assert parts.getJSONObject(0).getString("text").contains(mode==1?"参考图":"日落山脉");
      }
      assert !body.toString().contains("synthetic-key");
      assert "Bearer synthetic-key".equals(fake.auth);
      assert !fake.getInstanceFollowRedirects() && fake.closed;
    }
    JSONObject krea=PromptWire.body(cfg,"雪山",null,false,"krea");
    String guide=krea.getJSONArray("messages").getJSONObject(0).getString("content");
    assert guide.contains("Krea2 写实")&&guide.contains("裁切边界")&&guide.contains("不添加猜测的 LoRA");
    assert !PromptWire.body(cfg,"雪山",null,false,"general").getJSONArray("messages").getJSONObject(0).getString("content").contains("Krea2 写实");
    Fake fake=new Fake(PromptWire.endpoint(cfg.getString("url")));
    assert PromptWire.run(cfg,"",null,new Wire.Call(),true,u->fake).has("message");
    assert !fake.sent.toString("UTF-8").contains("自然光");
    for(int status:new int[]{302,401,402,403,404,429,500}){
      Fake f=new Fake(PromptWire.endpoint(cfg.getString("url")));f.status=status;
      fails(()->PromptWire.run(cfg,"a",null,new Wire.Call(),false,u->f),
        status==302?"重定向":status==429?"限流":"HTTP "+status);
      assert f.closed;
    }
    Fake truncated=new Fake(PromptWire.endpoint(cfg.getString("url")));
    truncated.response=truncated.response.replace("stop","length");
    fails(()->PromptWire.run(cfg,"a",null,new Wire.Call(),false,u->truncated),"截断");
    Fake filtered=new Fake(PromptWire.endpoint(cfg.getString("url")));
    filtered.response=filtered.response.replace("stop","content_filter");
    fails(()->PromptWire.run(cfg,"a",null,new Wire.Call(),false,u->filtered),"原始提示词");
    Wire.Call canceled=new Wire.Call();canceled.stop();
    try{PromptWire.run(cfg,"a",null,canceled,false,u->new Fake(u));throw new AssertionError();}
    catch(InterruptedIOException expected){}
    fails(()->PromptWire.limited(new String(new char[70000]).replace('\0','山'),65536),"大小");
    String fullGuide=new String(new char[128483]).replace('\0','a');
    assert PromptWire.limited(fullGuide,PromptWire.MAX_GUIDE).length()==128483;
    fails(()->PromptWire.limited(new String(new char[262145]).replace('\0','a'),PromptWire.MAX_GUIDE),"大小");
    System.out.println("Prompt protocol: text/image/mixed, private header, limits, cancellation and errors PASS");
  }
}

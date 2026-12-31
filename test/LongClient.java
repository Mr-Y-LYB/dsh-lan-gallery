package cn.dsh.gallery;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
public class LongClient {
  static JSONObject body(int length,String task,boolean withNegative) throws Exception {
    JSONObject p=new JSONObject().put("task",task).put("workflow","turbo").put("op","submit")
      .put("seed",0).put("prompt","星空🍊\n Á\t\"末");
    if(withNegative)p.put("negative_prompt","失焦\n反光🌙").put("width",720).put("height",1280);
    if(withNegative)p.put("cfg",2.5).put("steps",8).put("sampler_name","heun").put("scheduler","simple");
    String pattern="天🙂\n";
    int extra=length-p.toString().getBytes(StandardCharsets.UTF_8).length;
    p.put("prompt",p.getString("prompt")+pattern.repeat(extra/9)+"a".repeat(extra%9));
    assert p.toString().getBytes(StandardCharsets.UTF_8).length==length;
    return p;
  }
  public static void main(String[] args) throws Exception {
    String host="http://127.0.0.1:"+Integer.parseInt(args[1]);
    Wire w=new Wire(Wire.parseKey(args[0]),url->(HttpURLConnection)new URL(host+(url.contains("ntfy.sh")?"/address":"/v1")).openConnection(Proxy.NO_PROXY));
    Wire.Call call=new Wire.Call();
    String name="a".repeat(32);
    JSONObject test=body(1000,name,false);
    int overhead=new JSONObject().put("method","POST").put("path","/draw").put("id",name)
      .put("time",System.currentTimeMillis()).put("input",test).toString().getBytes(StandardCharsets.UTF_8).length-1000+28;
    int index=0;
    for(int length:new int[]{12288-overhead-1,12288-overhead,12288-overhead+1,48*1024,262144,1048576}){
      String task=String.format("%032x",++index);
      JSONObject in=body(length,task,index>3);
      int[] progress={0};
      call.uploading=p->progress[0]=p;
      JSONObject response=w.request(call,"/draw",in).json();
      assert response.getString("state").equals("accepted") && response.getInt("seed")==0;
      assert progress[0]==(index>2?100:0);
      if(index==4)assert w.request(call,"/draw",in).json().getString("state").equals("accepted");
      System.out.println("PASS task JSON bytes "+length+", direct envelope bytes "+(length+overhead)+", progress "+progress[0]);
    }
    try{w.request(call,"/draw",body(1048577,name,true));throw new AssertionError("oversize");}
    catch(Wire.RemoteError ok){assert ok.getMessage().contains("1 MiB");}
    Wire.Call cancelled=new Wire.Call();
    cancelled.uploading=p->cancelled.stop();
    try{w.request(cancelled,"/draw",body(65536,name,true));throw new AssertionError("cancel");}
    catch(InterruptedIOException ok){}
    System.out.println("PASS over-limit refusal, stopped between fragments");
  }
}

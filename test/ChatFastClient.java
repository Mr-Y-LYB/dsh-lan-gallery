package cn.dsh.gallery;
import java.io.*;
import java.net.*;
import java.util.*;
import org.json.*;

/** Actual Android transport with a synthetic HTTPS-over-loopback latency fixture. */
public final class ChatFastClient {
  private static final String TEXT="  跨网测试 🌿：保留原文和参考图，检查回执。  ";
  private static final String SESSION="fixture-session";
  private static Wire connect(String key,String port)throws Exception {
    String host="http://127.0.0.1:"+port;
    Wire wire=new Wire(Wire.parseKey(key),url->(HttpURLConnection)new URL(host+(url.contains("ntfy.sh")?"/address":"/v1")).openConnection(Proxy.NO_PROXY));
    wire.setChatDeviceProof("a".repeat(64));return wire;
  }
  private static JSONObject message(String grant,String task)throws Exception{
    byte[] bytes=new byte[512*1024];new Random(4207).nextBytes(bytes);
    return new JSONObject().put("op","submit").put("grant",grant).put("session",SESSION).put("task",task)
      .put("text",TEXT).put("image",Base64.getEncoder().encodeToString(bytes));
  }
  private static void progress(List<Integer> values,boolean resumed){
    assert !values.isEmpty();
    assert values.get(0)>0==resumed:values;
    assert values.get(values.size()-1)==100:values;
    for(int i=1;i<values.size();i++)assert values.get(i)>=values.get(i-1):values;
  }
  public static void main(String[] argv)throws Exception {
    String mode=argv[2];Wire w=connect(argv[0],argv[1]);Wire.Call setup=new Wire.Call();
    JSONObject p=w.request(setup,"/chat",new JSONObject().put("op","ping")).json();
    assert p.getBoolean("trusted")&&!p.getBoolean("available");
    p=w.request(setup,"/chat",new JSONObject().put("op","select_session").put("directoryGrant",p.getString("directoryGrant")).put("target",SESSION)).json();
    String grant=p.getString("grant");
    JSONObject msg=message(grant,"b".repeat(32));
    Wire.Call call=new Wire.Call();List<Integer> ticks=new ArrayList<>();call.uploading=ticks::add;
    long start=System.nanoTime();
    JSONObject reply=w.request(call,"/chat",msg).json();
    long elapsed=(System.nanoTime()-start)/1000000;
    assert reply.getString("receipt").equals(msg.getString("task"));
    if(!mode.equals("oldphone"))progress(ticks,false);
    System.out.println("BENCH "+mode+" "+elapsed+"ms");

    if(!mode.equals("fast"))return;
    // First chunk is acknowledged, then intentionally interrupt. Resume
    // starts after that already-verified piece without a new task/dispatch.
    msg=message(grant,"c".repeat(32));
    Wire.Call partial=new Wire.Call();
    partial.uploading=pct->{if(pct>0&&pct<100)partial.stop();};
    try{w.request(partial,"/chat",msg);throw new AssertionError("expected stop after acknowledged chunk");}
    catch(InterruptedIOException expected){}
    Wire.Call resume=new Wire.Call();List<Integer> rest=new ArrayList<>();resume.uploading=rest::add;
    reply=w.request(resume,"/chat",msg).json();
    assert reply.getString("receipt").equals(msg.getString("task"));
    progress(rest,true);
    // Lost finish response is recovered solely from the exact receipt;
    // an explicit same-ID retry must never dispatch a duplicate.
    msg=message(grant,"d".repeat(32));
    reply=w.request(new Wire.Call(),"/chat",msg).json();
    assert reply.getString("receipt").equals(msg.getString("task"));
    reply=w.request(new Wire.Call(),"/chat",msg).json();
    assert reply.getString("receipt").equals(msg.getString("task"));
    // Two failed large-piece acknowledgements trigger a same-task
    // downgrade to legacy frames, not a second native submission.
    msg=message(grant,"e".repeat(32));
    Wire.Call fallback=new Wire.Call();List<Integer> fallbackTicks=new ArrayList<>();fallback.uploading=fallbackTicks::add;
    reply=w.request(fallback,"/chat",msg).json();
    assert reply.getString("receipt").equals(msg.getString("task"));progress(fallbackTicks,false);
    System.out.println("PASS interrupted/resumed upload, lost piece acknowledgment, lost finish receipt and legacy fallback");
  }
}

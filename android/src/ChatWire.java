package cn.dsh.gallery;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.function.Consumer;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

/** Bounded Chat Completions stream. Only committed assistant text enters history. */
final class ChatWire {
  static final int MAX_CONTEXT=6*1024*1024, MAX_TEXT=256*1024;
  static JSONObject message(String role,String text,String image)throws Exception{
    JSONObject m=new JSONObject().put("role",role);
    if(image==null||image.isEmpty())return m.put("content",text);
    return m.put("content",new JSONArray()
      .put(new JSONObject().put("type","text").put("text",text.isEmpty()?"请根据参考图给出提示词。":text))
      .put(new JSONObject().put("type","image_url").put("image_url",new JSONObject().put("url","data:image/jpeg;base64,"+image))));
  }
  static JSONObject requestBody(JSONObject cfg,JSONArray history,boolean guide,String style)throws Exception{
    JSONArray messages=new JSONArray();
    if(guide)messages.put(message("system",PromptWire.DEFAULT_GUIDE+"\n"+("krea".equals(style)?PromptWire.KREA_STYLE:"按实际画面和用户需求组织提示词。")+"\n写作参考：\n"+PromptWire.limited(cfg.optString("guide"),PromptWire.MAX_GUIDE),""));
    if(history.length()>80)throw PromptWire.error("本对话已达上下文限制，请新建对话；原历史仍保留");
    for(int i=0;i<history.length();i++){
      JSONObject row=history.getJSONObject(i);
      String role=row.getString("role");
      if(!role.equals("user")&&!role.equals("assistant"))throw PromptWire.error("无效对话记录");
      messages.put(message(role,PromptWire.limited(row.getString("text"),MAX_TEXT),role.equals("user")?row.optString("image"):""));
    }
    JSONObject body=new JSONObject().put("model",cfg.getString("model")).put("messages",messages).put("stream",true);
    PromptWire.limited(body.toString(),MAX_CONTEXT);
    return body;
  }
  static String readLine(InputStream in,Wire.Call call)throws Exception{
    ByteArrayOutputStream b=new ByteArrayOutputStream();int ch;
    while((ch=in.read())!=-1){call.check();if(ch==10)break;if(b.size()>=PromptWire.MAX_RESPONSE)throw PromptWire.error("API 流式帧过长");if(ch!=13)b.write(ch);}
    return ch==-1&&b.size()==0?null:b.toString("UTF-8");
  }
  static String run(JSONObject cfg,JSONArray history,boolean guide,String style,Wire.Call call,PromptWire.Transport transport,Consumer<String> delta)throws Exception{
    byte[] bytes=requestBody(cfg,history,guide,style).toString().getBytes(StandardCharsets.UTF_8);
    HttpsURLConnection c=transport.open(PromptWire.endpoint(cfg.getString("url")));call.running=c;
    try{
      call.check();c.setInstanceFollowRedirects(false);c.setDoOutput(true);c.setRequestMethod("POST");
      c.setConnectTimeout(15000);c.setReadTimeout(120000);c.setRequestProperty("Content-Type","application/json");c.setRequestProperty("Accept","text/event-stream, application/json");
      c.setRequestProperty("Authorization","Bearer "+cfg.getString("key"));c.setFixedLengthStreamingMode(bytes.length);
      try(OutputStream out=c.getOutputStream()){call.check();out.write(bytes);}
      int status=c.getResponseCode();
      if(status!=200)throw PromptWire.statusError(status);
      String type=c.getContentType(),answer;
      try(InputStream raw=c.getInputStream();InputStream in=new BufferedInputStream(raw)){
        if(type!=null&&type.toLowerCase(java.util.Locale.ROOT).contains("text/event-stream")){
          StringBuilder all=new StringBuilder(),pending=new StringBuilder();boolean terminal=false,done=false;int frames=0, textBytes=0;long last=System.nanoTime();String line;
          while((line=readLine(in,call))!=null){
            if(++frames>100000)throw PromptWire.error("API 流式响应过长");
            if(!line.startsWith("data:"))continue;
            String payload=line.substring(5).trim();
            if("[DONE]".equals(payload)){done=true;break;}
            JSONObject obj=new JSONObject(payload);if(obj.has("error"))throw PromptWire.error("服务商流式请求失败，原文已保留");
            JSONArray choices=obj.optJSONArray("choices");if(choices==null||choices.length()==0)continue;
            JSONObject choice=choices.getJSONObject(0),d=choice.optJSONObject("delta");
            String finish=choice.optString("finish_reason","");
            if("length".equals(finish)||"content_filter".equals(finish))throw PromptWire.error("模型回复未完整结束，原文已保留");
            if(!finish.isEmpty()&&!"null".equals(finish)){if(!"stop".equals(finish))throw PromptWire.error("模型返回不支持的结束类型");terminal=true;}
            Object part=d==null?null:d.opt("content");if(part instanceof String&&!((String)part).isEmpty()){
              textBytes+=((String)part).getBytes(StandardCharsets.UTF_8).length;if(textBytes>MAX_TEXT)throw PromptWire.error("回复超过大小限制");all.append((String)part);pending.append((String)part);long now=System.nanoTime();if(pending.length()>=256||now-last>=50000000L){delta.accept(pending.toString());pending.setLength(0);last=now;}
            }
          }
          if(!done||!terminal)throw PromptWire.error("流式响应中断，未保存不完整的回复");
          if(pending.length()>0)delta.accept(pending.toString());answer=all.toString();
        }else{
          JSONObject obj=new JSONObject(new String(PromptWire.read(in,PromptWire.MAX_RESPONSE,call),StandardCharsets.UTF_8));
          JSONObject choice=obj.getJSONArray("choices").getJSONObject(0);
          if(!"stop".equals(choice.optString("finish_reason")))throw PromptWire.error("模型回复未完整结束");
          answer=choice.getJSONObject("message").getString("content");delta.accept(answer);
        }
      }
      call.check();if(answer.trim().isEmpty())throw PromptWire.error("模型未返回文字回复");
      return PromptWire.limited(answer,MAX_TEXT);
    }finally{call.running=null;c.disconnect();java.util.Arrays.fill(bytes,(byte)0);}
  }
}

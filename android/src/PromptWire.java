package cn.dsh.gallery;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;
/** Pure request and response protocol; deliberately does not know the Android UI or key store. */
final class PromptWire {
  static final int MAX_GUIDE=262144, MAX_PROMPT=262144, MAX_IMAGE=2097152, MAX_RESPONSE=1048576;
  static final String DEFAULT_GUIDE="编写清晰、可直接用于图像生成模型的提示词，保持原始意图与参考图的可见内容。按主体、姿态、服饰、场景、构图、光线、镜头与质感组织；不要臆造看不见的细节。";
  // Generic Krea2 style, distilled from ordinary photography prompt-writing practice.
  // No private conversation, provider policy override, personal paths or LoRA configuration.
  static final String KREA_STYLE =
    "使用 Krea2 写实提示词的细致自然语言格式。不要把初稿变成泛化关键词堆叠。"+
    "严格保留用户明确的画幅、主体、服装、姿态、人物数量、视角、构图位置、光源与场景；冲突时以本次要求为准。"+
    "有参考图时先辨识实际可见形状、物体和相对位置，区分可见与推测；图文结合时按文字中明确的改动处理，其余参照图片。"+
    "主体身份不要臆测；涉及人物时用可见的外貌、发型、妆容与表情来维持辨识度。"+
    "先用一句话定调（画幅、摄影类型、场景）；然后组织：构图、人物或主体、穿搭或材质、场景及道具、光线与镜头、质感与细节。"+
    "构图写清远近、裁切边界、镜头高度、主体位置和空间关系；动作写清支点、肢体连接、方向和视角，不擅自替换要求。"+
    "写实人像允许分别细化脸部与自然皮肤质感，注意正确解剖、合理手指数量、衣物和物体接触关系。"+
    "质感应具体，如直闪硬影、手机高感、轻微胶片颗粒或环境柔光，按初稿风格选择，禁止一律套固定滤镜。"+
    "保留用户明确提供的触发词；不添加猜测的 LoRA 名称、权重、种子、采样配置或不存在的画面。"+
    "默认用自然流畅中文成稿；用户指定语言时按其要求。用积极的可见画面描述来表达要求，避免相互矛盾的约束。"+
    "篇幅按画面复杂度适度展开：复杂人像可以用多个有标签的短段落，简单画面不硬凑字数。仅返回可直接复制的正向提示词正文，不加 Markdown 围栏或解释。";
  static Wire.RemoteError error(String msg){return new Wire.RemoteError(msg);}
  interface Transport { HttpsURLConnection open(URL url) throws IOException; }
  static byte[] read(InputStream in,int limit,Wire.Call call) throws Exception {
    ByteArrayOutputStream out=new ByteArrayOutputStream();
    byte[] b=new byte[8192];int n;
    while((n=in.read(b))!=-1){call.check();if(out.size()+n>limit)throw error("文件或返回内容超过大小限制");out.write(b,0,n);}
    return out.toByteArray();
  }
  static String limited(String v,int limit) throws Exception {
    if(v.getBytes(StandardCharsets.UTF_8).length>limit)throw error("内容超过大小限制");
    return v;
  }
  static URL endpoint(String value) throws Exception {
    URI u;
    try{u=new URI(value.trim());}catch(Exception e){throw error("请输入有效 HTTPS API 地址");}
    if(!"https".equalsIgnoreCase(u.getScheme())||u.getHost()==null||u.getUserInfo()!=null||
       u.getRawQuery()!=null||u.getRawFragment()!=null)throw error("仅支持 HTTPS 地址，不包含账号、查询参数或片段");
    String path=u.getRawPath().replaceAll("/+$","");
    if(!path.endsWith("/chat/completions"))path+="/chat/completions";
    return new URI("https",null,u.getHost(),u.getPort(),path,null,null).toURL();
  }
  /** Resolve a draft without writing it; an existing credential never crosses to another endpoint. */
  static JSONObject resolveConfig(JSONObject input,JSONObject saved,boolean includeGuide)throws Exception {
    String url=endpoint(limited(input.getString("url"),2048)).toString();
    String model=limited(input.getString("model").trim(),256);
    String key=limited(input.optString("key").trim(),4096);
    if(model.isEmpty())throw error("请输入模型名称");
    if(key.isEmpty()){
      if(!url.equals(saved.optString("url")))throw error("API 地址变化，请重新输入对应的 API Key");
      key=saved.optString("key");
    }
    if(key.isEmpty())throw error("请输入有效 API Key");
    // Authorization is a raw HTTP Bearer token. Reject pasted header names or invisible/control characters rather than silently altering them.
    if(key.regionMatches(true,0,"Bearer ",0,7))throw error("请仅填写原始 API Key，不加 Bearer 前缀");
    for(int i=0;i<key.length();i++)if(key.charAt(i)<=32||key.charAt(i)>126)throw error("API Key 含有空格或不可见字符，请重新复制原始 Key");
    JSONObject cfg=new JSONObject().put("url",url).put("model",model).put("key",key);
    if(includeGuide)cfg.put("guide",limited(input.optString("guide",DEFAULT_GUIDE),MAX_GUIDE));
    return cfg;
  }
  static JSONObject body(JSONObject cfg,String prompt,byte[] photo,boolean test,String style) throws Exception {
    JSONArray messages=new JSONArray();
    if(test)messages.put(new JSONObject().put("role","user").put("content","Reply with OK."));
    else{
      String guide=limited(cfg.optString("guide"),MAX_GUIDE);
      messages.put(new JSONObject().put("role","system").put("content",
        DEFAULT_GUIDE+"\n"+("krea".equals(style)?KREA_STYLE:"使用用户提供的写作偏好，保留其明确约束。仅输出优化后的提示词正文，不要解释。")+
        "\n写作参考：\n"+guide));
      JSONArray content=new JSONArray().put(new JSONObject().put("type","text").put("text",
        prompt.isEmpty()?"根据参考图编写提示词。":"请优化以下初稿，参考图（如有）用于辅助：\n"+prompt));
      if(photo!=null)content.put(new JSONObject().put("type","image_url").put("image_url",
        new JSONObject().put("url","data:image/jpeg;base64,"+Base64.getEncoder().encodeToString(photo))));
      messages.put(new JSONObject().put("role","user").put("content",content));
    }
    // Text-only content is a string for providers without multimodal array support.
    if(!test&&photo==null){JSONObject msg=messages.getJSONObject(1);msg.put("content",msg.getJSONArray("content").getJSONObject(0).getString("text"));}
    return new JSONObject().put("model",cfg.getString("model")).put("messages",messages).put("stream",false);
  }
  static Wire.RemoteError statusError(int code){
        if(code==401)return error("API 鉴权失败（HTTP 401）：服务端拒绝该 Key，请核对服务商、Key 状态及权限");
        if(code==403)return error("API 访问被拒绝（HTTP 403）：请检查服务商访问策略、网络出口及模型权限");
        if(code==402)return error("API 余额不足（HTTP 402），请检查服务商账户");
        if(code==404)return error("API 接口或模型不存在（HTTP 404），请核对地址和模型 ID");
        if(code==429)return error("API 限流或额度不足，请稍后重试");
        if(code>=300&&code<400)return error("API 重定向已阻止，请填写最终 HTTPS 地址");
        return error("API 请求失败（HTTP "+code+"），请检查地址、模型和图片支持");
  }
  static JSONObject run(JSONObject cfg,String prompt,byte[] img,Wire.Call call,boolean test,Transport transport)throws Exception{
    return run(cfg,prompt,img,call,test,transport,"general");
  }
  static JSONObject run(JSONObject cfg,String prompt,byte[] img,Wire.Call call,boolean test,Transport transport,String style)throws Exception{
    byte[] body=body(cfg,prompt,img,test,style).toString().getBytes(StandardCharsets.UTF_8);
    HttpsURLConnection c=transport.open(endpoint(cfg.getString("url")));
    call.running=c;
    try{
      call.check();c.setInstanceFollowRedirects(false);c.setConnectTimeout(15000);c.setReadTimeout(120000);
      c.setRequestMethod("POST");c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");
      c.setRequestProperty("Authorization","Bearer "+cfg.getString("key"));c.setFixedLengthStreamingMode(body.length);
      try(OutputStream out=c.getOutputStream()){call.check();out.write(body);}
      int code=c.getResponseCode();
      if(code!=200)throw statusError(code);
      JSONObject result;
      try(InputStream in=c.getInputStream()){result=new JSONObject(new String(read(in,MAX_RESPONSE,call),StandardCharsets.UTF_8));}
      JSONObject choice=result.getJSONArray("choices").getJSONObject(0);
      String finish=choice.optString("finish_reason");
      if("content_filter".equals(finish))throw error("服务商未返回可用结果，原始提示词已保留");
      if("length".equals(finish))throw error("模型输出被截断，请选择支持更长输出的模型后重试");
      JSONObject msg=choice.getJSONObject("message");
      Object answer=msg.opt("content");
      if(!(answer instanceof String)||((String)answer).trim().isEmpty())throw error("模型没有返回提示词，请检查模型能力或输入");
      String text=limited(((String)answer).trim(),MAX_PROMPT);
      call.check();
      return test?new JSONObject().put("message","连接成功（文字请求）"):new JSONObject().put("text",text);
    }finally{call.running=null;c.disconnect();}
  }
}

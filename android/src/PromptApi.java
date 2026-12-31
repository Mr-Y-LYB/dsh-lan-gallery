package cn.dsh.gallery;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.security.keystore.*;
import android.util.AtomicFile;
import static cn.dsh.gallery.PromptWire.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.UUID;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

/** User-configured HTTPS Chat Completions. Keys never leave native storage except in the request header. */
final class PromptApi {
  private static final String ALIAS="gallery.prompt-api.v1";
  private final Context context;
  private final AtomicFile store,chatStore;
  private static final String CHAT_ALIAS="gallery.prompt-chat.v1";
  private static final int CHAT_LIMIT=16*1024*1024;
  private boolean chatBusy;
  private byte[] photo;
  private String token;
  PromptApi(Context c){context=c;store=new AtomicFile(new File(c.getNoBackupFilesDir(),"prompt-api.enc"));chatStore=new AtomicFile(new File(c.getNoBackupFilesDir(),"prompt-chat.enc"));}
  private SecretKey key(boolean create)throws Exception {return key(ALIAS,create);}
  private SecretKey key(String alias,boolean create) throws Exception {
    KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
    if(!ks.containsAlias(alias)&&create){
      KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
      g.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
      g.generateKey();
    }
    return (SecretKey)ks.getKey(alias,null);
  }
  private synchronized JSONObject load() throws Exception {
    if(!store.getBaseFile().exists())return new JSONObject().put("url","").put("model","").put("key","").put("guide",DEFAULT_GUIDE);
    try {
      byte[] bytes=store.readFully();
      if(bytes.length<29||bytes.length>MAX_GUIDE*6+16384)throw new IOException();
      Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
      c.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,bytes,0,12));
      return new JSONObject(new String(c.doFinal(bytes,12,bytes.length-12),StandardCharsets.UTF_8));
    } catch(Exception e){throw error("API 配置无法解密，请清除后重新配置");}
  }
  private synchronized JSONObject save(JSONObject input) throws Exception {
    JSONObject value=resolveConfig(input,load(),true);
    Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE,key(true));
    FileOutputStream out=store.startWrite();
    try{out.write(c.getIV());out.write(c.doFinal(value.toString().getBytes(StandardCharsets.UTF_8)));store.finishWrite(out);}
    catch(Exception e){store.failWrite(out);throw e;}
    return publicConfig(value);
  }
  private static JSONObject publicConfig(JSONObject in)throws Exception{
    return new JSONObject().put("url",in.optString("url")).put("model",in.optString("model"))
      .put("guide",in.optString("guide")).put("configured",!in.optString("key").isEmpty());
  }
  synchronized JSONObject pick(Uri uri, boolean image,Wire.Call call) throws Exception {
    if(uri==null||!"content".equals(uri.getScheme()))throw error("请选择本机文件");
    if(!image){
      try(InputStream in=context.getContentResolver().openInputStream(uri)){
        if(in==null)throw new IOException();
        String guide;
        try{guide=StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(read(in,MAX_GUIDE,call))).toString();}
        catch(java.nio.charset.CharacterCodingException bad){throw error("请选择 UTF-8 Markdown 或纯文本文件");}
        if(guide.startsWith("\uFEFF"))guide=guide.substring(1);
        if(guide.indexOf(0)>=0)throw error("请选择 Markdown 或纯文本文件");
        return new JSONObject().put("guide",guide);
      }
    }
    BitmapFactory.Options o=new BitmapFactory.Options();o.inJustDecodeBounds=true;
    try(InputStream in=context.getContentResolver().openInputStream(uri)){BitmapFactory.decodeStream(in,null,o);}
    if(o.outWidth<=0||o.outHeight<=0||(long)o.outWidth*o.outHeight>100000000L)throw error("图片格式或尺寸不支持");
    o.inSampleSize=1;while(Math.max(o.outWidth,o.outHeight)>1600*o.inSampleSize)o.inSampleSize*=2;
    o.inJustDecodeBounds=false;
    try(InputStream in=context.getContentResolver().openInputStream(uri)){
      Bitmap b=BitmapFactory.decodeStream(in,null,o);if(b==null)throw error("无法读取图片");
      try(InputStream meta=context.getContentResolver().openInputStream(uri)){
        android.media.ExifInterface exif=new android.media.ExifInterface(meta);
        int orientation=exif.getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION,1);
        android.graphics.Matrix m=new android.graphics.Matrix();
        switch(orientation){
          case 2:m.setScale(-1,1);break;
          case 3:m.setRotate(180);break;
          case 4:m.setScale(1,-1);break;
          case 5:m.setRotate(90);m.postScale(-1,1);break;
          case 6:m.setRotate(90);break;
          case 7:m.setRotate(-90);m.postScale(-1,1);break;
          case 8:m.setRotate(-90);break;
        }
        if(!m.isIdentity()){
          Bitmap upright=Bitmap.createBitmap(b,0,0,b.getWidth(),b.getHeight(),m,true);
          if(upright!=b){b.recycle();b=upright;}
        }
      }catch(IOException|RuntimeException ignored){}
      try{
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        for(int q:new int[]{90,75,55,35}){
          call.check();out.reset();b.compress(Bitmap.CompressFormat.JPEG,q,out);
          if(out.size()>0&&out.size()<=MAX_IMAGE){photo=out.toByteArray();token=UUID.randomUUID().toString();
            int w=b.getWidth(),h=b.getHeight();
            float scale=Math.min(1f,240f/Math.max(w,h));
            Bitmap thumb=Bitmap.createScaledBitmap(b,Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)),true);
            ByteArrayOutputStream preview=new ByteArrayOutputStream();
            try{thumb.compress(Bitmap.CompressFormat.JPEG,65,preview);}
            finally{if(thumb!=b)thumb.recycle();}
            return new JSONObject().put("token",token).put("width",w).put("height",h).put("bytes",photo.length)
              .put("preview",java.util.Base64.getEncoder().encodeToString(preview.toByteArray()));}
        }
        throw error("参考图过大");
      }finally{b.recycle();}
    }
  }
  synchronized void clearPhoto(){photo=null;token=null;}
  private synchronized byte[] image(String id) throws Exception{
    if(id.isEmpty())return null;
    if(!id.equals(token)||photo==null)throw error("参考图已失效，请重新选择");
    return photo;
  }
  private JSONObject run(JSONObject input,Wire.Call call,boolean test)throws Exception{
    JSONObject stored=load();
    JSONObject cfg=test&&input.has("url")?resolveConfig(input,stored,false):stored;
    if(cfg.optString("key").isEmpty())throw error("请先配置 API");
    String prompt=limited(input.optString("prompt").trim(),MAX_PROMPT);
    byte[] img=test?null:image(input.optString("token"));
    if(!test&&prompt.isEmpty()&&img==null)throw error("请输入初稿或选择参考图");
    return PromptWire.run(cfg,prompt,img,call,test,url->(HttpsURLConnection)url.openConnection(),input.optString("style","general"));
  }
  private synchronized JSONArray chats()throws Exception{
    if(!chatStore.getBaseFile().exists())return new JSONArray();
    try{byte[] data=chatStore.readFully();if(data.length<29||data.length>CHAT_LIMIT+28)throw new IOException();
      Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.DECRYPT_MODE,key(CHAT_ALIAS,false),new GCMParameterSpec(128,data,0,12));
      return new JSONArray(new String(c.doFinal(data,12,data.length-12),StandardCharsets.UTF_8));
    }catch(Exception bad){throw error("本地对话记录无法解密，未覆盖原记录");}
  }
  private synchronized void saveChats(JSONArray sessions)throws Exception{
    byte[] data=sessions.toString().getBytes(StandardCharsets.UTF_8);
    if(data.length>CHAT_LIMIT)throw error("本地对话空间已满，请删除不需要的对话后重试");
    Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.ENCRYPT_MODE,key(CHAT_ALIAS,true));
    FileOutputStream out=chatStore.startWrite();
    try{out.write(c.getIV());out.write(c.doFinal(data));chatStore.finishWrite(out);}catch(Exception e){chatStore.failWrite(out);throw e;}finally{java.util.Arrays.fill(data,(byte)0);}
  }
  private static JSONObject findChat(JSONArray sessions,String id)throws Exception{
    for(int i=0;i<sessions.length();i++){JSONObject row=sessions.getJSONObject(i);if(row.getString("id").equals(id))return row;}
    throw error("对话不存在，请重新选择");
  }
  private static JSONObject chatSummary(JSONObject row)throws Exception{
    return new JSONObject().put("id",row.getString("id")).put("title",row.getString("title"))
      .put("model",row.getString("model")).put("updated",row.getLong("updated")).put("guide",row.optBoolean("guide"));
  }
  private static JSONObject chatView(JSONObject row)throws Exception{
    JSONArray out=new JSONArray(),msg=row.getJSONArray("messages");
    for(int i=0;i<msg.length();i++){JSONObject m=msg.getJSONObject(i);
      out.put(new JSONObject().put("role",m.getString("role")).put("text",m.getString("text")).put("hasImage",!m.optString("image").isEmpty()));}
    return chatSummary(row).put("messages",out);
  }
  private synchronized JSONObject listChats()throws Exception{
    JSONArray saved=chats(),out=new JSONArray();
    java.util.ArrayList<JSONObject> ordered=new java.util.ArrayList<>();
    for(int i=0;i<saved.length();i++)ordered.add(saved.getJSONObject(i));
    ordered.sort((a,b)->Long.compare(b.optLong("updated"),a.optLong("updated")));
    for(JSONObject row:ordered)out.put(chatSummary(row));
    return new JSONObject().put("sessions",out);
  }
  private synchronized JSONObject newChat(JSONObject input)throws Exception{
    if(chatBusy)throw error("当前对话正在处理，请稍候");
    JSONObject cfg=load();if(cfg.optString("key").isEmpty())throw error("请先配置 API");
    JSONArray saved=chats();if(saved.length()>=12)throw error("已保存 12 个对话，请删除不需要的对话后新建");
    JSONObject row=new JSONObject().put("id",UUID.randomUUID().toString()).put("title","新对话").put("url",cfg.getString("url"))
      .put("model",cfg.getString("model")).put("updated",System.currentTimeMillis()).put("guide",input.optBoolean("guide",true))
      .put("style","krea".equals(input.optString("style"))?"krea":"general").put("messages",new JSONArray());
    saved.put(row);saveChats(saved);return chatView(row);
  }
  private synchronized JSONObject deleteChat(String id)throws Exception{
    if(chatBusy)throw error("当前对话正在处理，请稍候");
    JSONArray saved=chats();findChat(saved,id);JSONArray out=new JSONArray();
    for(int i=0;i<saved.length();i++)if(!saved.getJSONObject(i).getString("id").equals(id))out.put(saved.getJSONObject(i));
    saveChats(out);return listChats();
  }
  private JSONObject sendChat(JSONObject input,Wire.Call call,java.util.function.Consumer<String> delta)throws Exception{
    JSONObject cfg,row;JSONArray saved,messages;
    synchronized(this){
      if(chatBusy)throw error("已有对话正在处理");
      cfg=load();if(cfg.optString("key").isEmpty())throw error("请先配置 API");
      saved=chats();row=findChat(saved,input.getString("session"));
      // An old session can be read, but its private history cannot migrate to another API address/model silently.
      if(!cfg.getString("url").equals(row.getString("url"))||!cfg.getString("model").equals(row.getString("model")))throw error("API 服务或模型已变更，请新建对话，旧历史仍保留");
      String text=limited(input.optString("text").trim(),ChatWire.MAX_TEXT);byte[] img=image(input.optString("token"));
      if(text.isEmpty()&&img==null)throw error("请输入消息或选择参考图");
      messages=row.getJSONArray("messages");
      JSONObject m=new JSONObject().put("role","user").put("text",text);
      if(img!=null)m.put("image",java.util.Base64.getEncoder().encodeToString(img));
      messages.put(m);
      // Reserve enough storage for a maximally sized JSON-escaped reply before billing a provider call.
      if(saved.toString().getBytes(StandardCharsets.UTF_8).length>CHAT_LIMIT-ChatWire.MAX_TEXT*6-1024)
        throw error("本机对话空间不足，请删除不需要的对话后重试");
      chatBusy=true;
    }
    try{
      String answer=ChatWire.run(cfg,messages,row.optBoolean("guide"),row.optString("style"),call,url->(HttpsURLConnection)url.openConnection(),delta);
      call.check();
      synchronized(this){
        messages.put(new JSONObject().put("role","assistant").put("text",answer));
        if(messages.length()==2){
          String title=messages.getJSONObject(0).getString("text").trim().replaceAll("\\s+"," ");
          row.put("title",title.isEmpty()?"参考图对话":title.substring(0,Math.min(36,title.length())));
        }
        row.put("updated",System.currentTimeMillis());saveChats(saved);return chatView(row);
      }
    }finally{synchronized(this){chatBusy=false;}}
  }
  synchronized byte[] remotePhoto(String token)throws Exception {return image(token);}
  JSONObject dispatch(String path,JSONObject input,Wire.Call call,java.util.function.Consumer<String> delta)throws Exception{
    switch(path){
      case "/prompt/chat-list":return listChats();
      case "/prompt/chat-new":return newChat(input);
      case "/prompt/chat-open":return chatView(findChat(chats(),input.getString("session")));
      case "/prompt/chat-delete":return deleteChat(input.getString("session"));
      case "/prompt/chat-send":return sendChat(input,call,delta);
      case "/prompt/config":return publicConfig(load());
      case "/prompt/save":return save(input);
      case "/prompt/reset":synchronized(this){store.delete();KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);ks.deleteEntry(ALIAS);clearPhoto();return publicConfig(load());}
      case "/prompt/clear-image":clearPhoto();return new JSONObject();
      case "/prompt/test":return run(input,call,true);
      case "/prompt/rewrite":return run(input,call,false);
      default:throw error("不支持的提示词操作");
    }
  }
}

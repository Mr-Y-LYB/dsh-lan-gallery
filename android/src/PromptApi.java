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
  private final AtomicFile store;
  private byte[] photo;
  private String token;
  PromptApi(Context c){context=c;store=new AtomicFile(new File(c.getNoBackupFilesDir(),"prompt-api.enc"));}
  private SecretKey key(boolean create) throws Exception {
    KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
    if(!ks.containsAlias(ALIAS)&&create){
      KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
      g.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
      g.generateKey();
    }
    return (SecretKey)ks.getKey(ALIAS,null);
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
    JSONObject old=load();
    String url=endpoint(limited(input.getString("url"),2048)).toString();
    String model=limited(input.getString("model").trim(),256);
    String newKey=limited(input.optString("key").trim(),4096);
    String guide=limited(input.optString("guide",DEFAULT_GUIDE),MAX_GUIDE);
    if(model.isEmpty())throw error("请输入模型名称");
    if(newKey.isEmpty()){
      if(!url.equals(old.optString("url")))throw error("API 地址变化，请重新输入对应的 API Key");
      newKey=old.optString("key");
    }
    if(newKey.isEmpty()||newKey.matches("(?s).*[\\r\\n].*"))throw error("请输入有效 API Key");
    JSONObject value=new JSONObject().put("url",url).put("model",model).put("key",newKey).put("guide",guide);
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
    JSONObject cfg=load();
    if(cfg.optString("key").isEmpty())throw error("请先配置 API");
    String prompt=limited(input.optString("prompt").trim(),MAX_PROMPT);
    byte[] img=test?null:image(input.optString("token"));
    if(!test&&prompt.isEmpty()&&img==null)throw error("请输入初稿或选择参考图");
    return PromptWire.run(cfg,prompt,img,call,test,url->(HttpsURLConnection)url.openConnection(),input.optString("style","general"));
  }
  JSONObject dispatch(String path,JSONObject input,Wire.Call call)throws Exception{
    switch(path){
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

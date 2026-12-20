import {newKey, mobileGallery, allowed, PART_SIZE} from "../lib/remote.js";
import {randomBytes} from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import assert from "node:assert/strict";

const root=await mkdtemp(join(tmpdir(),"gallery-test-"));
const file=join(root,"cache");
const key=newKey(), id=newKey(), thumb=randomBytes(4096), raw=randomBytes(3*PART_SIZE+43);
let reads=0;
const request=async(method,path)=>{
  reads++;
  assert(allowed(method,path));
  if(path==="/feed")return {status:200,body:Buffer.from(JSON.stringify({
    items:[{id,bytes:raw.length}],tiles:{[id]:thumb.toString("base64")}
  }))};
  assert(path.startsWith("/part/"+id+"/"));
  const offset=Number(path.split("/")[3])*PART_SIZE;
  return {status:200,type:"image/png",body:raw.subarray(offset,offset+PART_SIZE)};
};
let bridge=mobileGallery(key,request,file,assert.fail);
const get=async path=>(await bridge.fetchImage("GET",path)).body;
try{
  assert(!allowed("GET","/tiles/"+Array(7).fill(id).join(",")));
  assert(!allowed("GET","/part/"+id+"/-1"));
  bridge.warm();
  const list=JSON.parse(await get("/feed"));
  assert.equal(list.items[0].id,id);
  assert(thumb.equals(await get("/t/"+id+".jpg")));
  assert.equal(reads,1);
  for(const i of [0,2,0,3,1]){
    const progress=JSON.parse(await get("/part/"+id+"/"+i));
    assert.equal(progress.complete,i===1);
  }
  assert((await get("/i/"+id)).equals(raw));
  assert.equal(reads,5);
  await new Promise(resolve=>setTimeout(resolve,400));
  bridge.close();
  const saved=await readFile(file);
  assert(!saved.includes(id) && !saved.includes(thumb.toString("base64")));
  bridge=mobileGallery(key,request,file,assert.fail);
  assert.deepEqual(JSON.parse(await get("/recent")),list);
  assert(thumb.equals(await get("/t/"+id+".jpg")));
  assert.equal(reads,5);
  console.log("PASS 首屏缓存、加密落盘、分块乱序与断点续传、逐字节还原");
}finally{
  bridge.close();
  await rm(root,{recursive:true});
}

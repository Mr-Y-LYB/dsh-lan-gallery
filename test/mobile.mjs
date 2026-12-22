import {newKey, mobileGallery, allowed, PART_SIZE} from "../lib/remote.js";
import {randomBytes} from "node:crypto";
import {mkdtemp,readFile,readdir,rm} from "node:fs/promises";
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
  assert.deepEqual(JSON.parse(await get("/recent")),{...list,saved:[id]});
  const folder=file+".originals";
  const stored=await readFile(join(folder,(await readdir(folder))[0],id+".bin"));
  assert(!stored.includes(raw.subarray(0,64)));
  assert((await get("/i/"+id)).equals(raw));
  assert(JSON.parse(await get("/part/"+id+"/0")).complete);
  assert(thumb.equals(await get("/t/"+id+".jpg")));
  assert.equal(reads,5);
  console.log("PASS 首屏缓存、加密落盘、分块乱序与断点续传、逐字节还原");
  bridge.close();
  const rows=Array.from({length:9},()=>({id:newKey(),bytes:12}));
  const files=rows.map(()=>randomBytes(12));
  const fetched=[];
  bridge=mobileGallery(key,async(method,path)=>{
    if(path==="/list")return {status:200,body:Buffer.from(JSON.stringify({items:rows}))};
    const i=rows.findIndex(row=>row.id===path.split("/")[2]);
    assert.equal(path,"/part/"+rows[i].id+"/0");
    fetched.push(i);
    return {status:200,type:"image/png",body:files[i]};
  },join(root,"window"),assert.fail);
  await get("/list");
  for(const center of [0,1,2]){
    for(const offset of [0,1,-1,2,-2]){
      const i=(center+offset+rows.length)%rows.length;
      await bridge.fetchImage("GET","/part/"+rows[i].id+"/0",undefined,()=>{},rows[center].id);
    }
    for(let offset=-2;offset<=2;offset++){
      const i=(center+offset+rows.length)%rows.length;
      assert((await get("/i/"+rows[i].id)).equals(files[i]));
    }
  }
  assert.deepEqual(fetched,[0,1,8,2,7,3,4]);
  bridge.close();
  bridge=mobileGallery(key,assert.fail,join(root,"window"),assert.fail);
  for(const i of fetched)assert((await get("/i/"+rows[i].id)).equals(files[i]));
  assert.equal(JSON.parse(await get("/recent")).saved.length,7);
  console.log("PASS 原图加密落盘、重启后离线读取全部七张且无网络请求");
  console.log("PASS 当前图与前后各两张完整保留，连续翻页只补新图");
  bridge.close();
  // 慢链路可传 256 KiB，但大批次在第二片中断。已收片不得重传。
  const large=randomBytes(4711480),calls=[],originalNow=Date.now;
  let now=originalNow();
  try{
    Date.now=()=>now;
    bridge=mobileGallery(key,async(method,path,signal,stream)=>{
      if(path==="/list")return {status:200,body:Buffer.from(JSON.stringify({items:[{id,bytes:large.length}]}))};
      const start=Number(path.split("/")[3]);
      calls.push([start,stream?.count||1]);
      now+=6000;
      const part={status:200,type:"image/png",body:large.subarray(start*PART_SIZE,(start+1)*PART_SIZE)};
      assert(stream,"弱网补单片也使用流式空闲超时");
      stream.accept(part);
      if(stream.count>1 || (start>0 && start<10 && start%2===0))throw new DOMException("slow relay","TimeoutError");
    },join(root,"slow"),assert.fail);
    await get("/list");
    const progress=[];
    await bridge.fetchImage("GET","/part/"+id+"/0",undefined,n=>progress.push(n),id);
    assert.deepEqual(calls.map(([i])=>i),Array.from({length:18},(_,i)=>i));
    assert(calls.slice(1).every(([,count])=>count===1));
    assert.equal(progress.at(-1),100);
    assert((await get("/i/"+id)).equals(large));
    console.log("PASS 慢线路中断后缩小批次，第 66 张同等大小的 18 片全部还原且没有重传");
  }finally{Date.now=originalNow}
}finally{
  bridge.close();
  await rm(root,{recursive:true});
}

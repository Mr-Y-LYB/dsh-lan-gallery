// The real desktop handler and encrypted bridge, with synthetic PNGs only.
import {library} from "../lib/index.js";
import {encryptedServer,phone,mobileGallery,newKey} from "../lib/remote.js";
import {execFileSync} from "node:child_process";
import {mkdtemp,mkdir,readFile,writeFile,rm,utimes} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";
const root=await mkdtemp(join(tmpdir(),"gallery-revision-"));
process.env.HOME=process.env.USERPROFILE=root;
const id=newKey(),key=newKey(),dir=join(root,"images"),cache=join(root,"cache");
const folder=join(dir,id),src=join(folder,"image.png");
const desktop=library({galleryDir:dir,pythonPath:"python3"});
const server=encryptedServer(key,(method,path,input)=>desktop(method,path,false,()=>true,input));
let bridge;
try{
  await mkdir(folder,{recursive:true});
  execFileSync("python3",["-c",`
from PIL import Image
import sys
for n,c in enumerate(('red','blue','green')):
 Image.new('RGB',(320,320),c).save(sys.argv[1]+'/'+str(n)+'.png',compress_level=0)
`,root]);
  async function replace(n){
    const bytes=await readFile(join(root,n+".png"));
    await writeFile(src,bytes);
    await utimes(src,1700000000,1700000000);
    await writeFile(join(folder,"job.json"),JSON.stringify({seed:n}));
    return bytes;
  }
  const a=await replace(0);
  await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
  const send=phone(key,"http://127.0.0.1:"+server.address().port);
  bridge=mobileGallery(key,send,cache,assert.fail);
  const get=async path=>(await bridge.fetchImage("GET",path)).body;
  const json=async path=>JSON.parse(await get(path));
  const old=(await json("/feed")).items[0];
  const thumb=await get("/t/"+id+".jpg"),view=await get("/v/"+id);
  assert.equal((await json("/j/"+id)).seed,0);
  assert.deepEqual(await get("/i/"+id),a);
  bridge.close();
  bridge=mobileGallery(key,assert.fail,cache,assert.fail);
  assert.deepEqual(await get("/i/"+id),a);
  bridge.close();
  const b=await replace(1);
  assert.equal(b.length,a.length);
  await wait(1550);
  bridge=mobileGallery(key,send,cache,assert.fail);
  const list=await json("/list"),row=list.items[0];
  for(const k of ["id","mtime","bytes"])assert.equal(old[k],row[k]);
  assert.deepEqual(list.saved,[],"stale original after replacement with identical timestamp");
  assert.deepEqual(list.ready,[]);
  assert.match(row.rev,/^[0-9a-f]{32}$/);
  assert.notEqual(row.rev,old.rev);
  assert.notDeepEqual(await get("/t/"+id+".jpg"),thumb);
  assert.notDeepEqual(await get("/v/"+id),view);
  assert.equal((await json("/j/"+id)).seed,1);
  assert.equal((await send("GET","/part/"+id+"/1",undefined,undefined,true,{rev:old.rev})).status,409);
  assert.equal((await send("DELETE","/d/"+id,undefined,undefined,true,{rev:old.rev})).status,409);
  assert.deepEqual(await get("/i/"+id),b);
  assert.throws(()=>bridge.assertRevision(id,old.rev),/图片已更换/);
  bridge.assertRevision(id,row.rev);
  await replace(2);
  assert.equal((await send("GET","/part/"+id+"/0",undefined,undefined,true,{rev:row.rev})).status,409);
  console.log("PASS encrypted desktop source and bridge reject same-ID/size/mtime replacement, offline cold read, fresh tiles, preview, metadata, delayed parts, queued export and trash");
}finally{
  bridge?.close();
  server.close();server.closeAllConnections();
  await rm(root,{recursive:true,force:true});
}

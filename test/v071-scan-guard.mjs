// Deterministic synthetic I/O races on the production server's listing path.
// All paths, keys, images and sockets are disposable local fixtures.
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,utimes,symlink,readdir,realpath,stat,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {library} from "../lib/index.js";
import {encryptedServer,phone,mobileGallery,newKey} from "../lib/remote.js";
const root=await mkdtemp(join(tmpdir(),"dshgallery-scan-guard-"));
const generated=join(root,"generated"),nested=join(generated,"child"),jobs=join(root,"jobs");
let mode=null,remote,bridge;
function fault(op,path){if(mode?.op===op&&mode.path===path)throw Object.assign(Error("synthetic inaccessible path"),{code:mode.code})}
const scanFs={
  async readdir(path,options){fault("readdir",path);return readdir(path,options)},
  async realpath(path){fault("realpath",path);return realpath(path)},
  async stat(path){fault("stat",path);return stat(path)}
};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const parse=response=>JSON.parse(response.body);
const retry=response=>{
  assert.equal(response.status,503);const value=parse(response);
  assert.equal(value.code,"gallery_scan_retry");
  assert(!Object.hasOwn(value,"items"));assert(!response.body.includes(root));
};
try{
  await mkdir(nested,{recursive:true});await mkdir(jobs);
  const originals=new Map([[join(generated,"a.png"),Buffer.alloc(1500,3)],[join(nested,"b.png"),Buffer.alloc(1600,4)],[join(generated,"c.webp"),Buffer.alloc(1700,5)]]);
  for(const [path,bytes] of originals){await writeFile(path,bytes);await utimes(path,1700000000,1700000000);}
  // Files intentionally not listed are not an incomplete scan.
  await writeFile(join(generated,"empty.png"),Buffer.alloc(0));
  await writeFile(join(generated,"settling.png"),Buffer.alloc(500,2));
  const future=(Date.now()+60000)/1000;await utimes(join(generated,"settling.png"),future,future);
  await symlink(join(generated,"a.png"),join(generated,"linked.png"));
  await symlink(nested,join(generated,"linked-child"),"dir");
  const server=library({generatedDir:generated,galleryDir:jobs},scanFs);
  const key=newKey();
  remote=encryptedServer(key,(method,path,input)=>server(method,path,false,()=>true,input));
  await new Promise(r=>remote.listen(0,"127.0.0.1",r));
  const send=phone(key,"http://127.0.0.1:"+remote.address().port);
  bridge=mobileGallery(key,send,join(root,"offline-cache"),assert.fail);
  const reply=path=>bridge.fetchImage("GET",path);
  const initial=parse(await reply("/list"));assert.equal(initial.items.length,3);
  const ids=initial.items.map(x=>x.id).sort();
  const bytesById=new Map();
  for(const row of initial.items){const r=await reply("/i/"+row.id);assert.equal(r.status,200);bytesById.set(row.id,r.body);}
  assert.deepEqual(parse(await reply("/recent")).saved.sort(),ids);
  await wait(1600); // let the existing production 1.5s snapshot expire
  for(const next of [
    {op:"realpath",path:nested,code:"ENOENT"},
    {op:"readdir",path:nested,code:"ENOENT"},
    {op:"stat",path:join(nested,"b.png"),code:"ENOENT"},
    {op:"stat",path:join(generated,"a.png"),code:"EACCES"},
    {op:"readdir",path:generated,code:"EIO"},
  ]){
    mode=next;
    retry(await reply("/list"));
    retry(await send("GET","/feed"));retry(await send("GET","/meta"));
    const cached=parse(await reply("/recent"));
    assert.deepEqual(cached.items,initial.items);
    assert.deepEqual(cached.saved.sort(),ids);
    for(const row of initial.items){
      assert.deepEqual((await reply("/i/"+row.id)).body,bytesById.get(row.id));
      // A failed scan never replaced the previously complete flat file map.
      assert.deepEqual((await send("GET","/part/"+row.id+"/0",undefined,undefined,true,{rev:row.rev})).body,bytesById.get(row.id));
    }
  }
  mode=null;
  const recovered=parse(await reply("/list"));
  assert.deepEqual(recovered.items,initial.items);assert.deepEqual(recovered.saved.sort(),ids);
  console.log("PASS authenticated 503 for discovered subdirectory/file races and permission errors; three saved originals, exact rows/revisions and direct original bytes retained; fresh/empty/link skips preserved");

  // Qwen fallback folders can predate the actual generated image.
  const ready=join(jobs,"a".repeat(32)),placeholder=join(jobs,"b".repeat(32));
  await mkdir(ready);await mkdir(placeholder);await writeFile(join(ready,"image.png"),Buffer.alloc(2000,1));
  const legacy=library({galleryDir:jobs},scanFs);
  const legacyList=parse(await legacy("GET","/list"));assert.equal(legacyList.items.length,1);
  await wait(1600);
  mode={op:"stat",path:join(ready,"image.png"),code:"EACCES"};
  retry(await legacy("GET","/list"));retry(await legacy("GET","/feed"));
  mode=null;
  assert.deepEqual(parse(await legacy("GET","/list")).items,legacyList.items);
  console.log("PASS legacy pending-image ENOENT remains a valid placeholder; non-ENOENT stat errors fail retryably");
}finally{
  bridge?.close();if(remote){remote.closeAllConnections();await new Promise(r=>remote.close(r))}
  await rm(root,{recursive:true,force:true});
}

import {readdir,readFile,mkdir,stat} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {execFile} from "node:child_process";
import {promisify} from "node:util";

const run=promisify(execFile);
const script=fileURLToPath(new URL("../backend/thumb.py",import.meta.url));

export async function mapLimit(items,limit,fn) {
  const out=new Array(items.length);
  let cursor=0;
  async function worker() {
    while(cursor<items.length) {
      const index=cursor++;
      out[index]=await fn(items[index]);
    }
  }
  await Promise.all(Array.from({length:Math.min(limit,items.length)},worker));
  return out;
}

// A single in-memory reverse index per configured library. Do not store prompt text.
export function jobIndex(dir,pattern,readJob) {
  let ids=new Map(), reverse=new Map(), refresh=null, last=0, rebuilt=0;
  const wanted=new Set();
  async function scan(full) {
    const names=(await readdir(dir,{withFileTypes:true}).catch(e=>{
      if(e.code==="ENOENT") return [];
      throw e;
    })).filter(d=>d.isDirectory() && pattern.test(d.name)).map(d=>d.name).sort();
    const byId=new Map(), byPath=new Map();
    if(full) ids.clear();
    // Bound both open handles and the number of JSON documents in flight.
    // Stop at the first batch satisfying every current request.
    let complete=true;
    for(let start=0;start<names.length;start+=8) {
      const batch=names.slice(start,start+8);
      const entries=await Promise.all(batch.map(async id=>{
        if(ids.get(id))return ids.get(id);
        try {
          const info=JSON.parse(await readFile(join(dir,id,"job.json"),"utf8"));
          return typeof info?.external_path==="string"?info.external_path:null;
        } catch(e) {
          if(e.code==="ENOENT" || e instanceof SyntaxError)return undefined;
          throw e;
        }
      }));
      for(let i=0;i<batch.length;i++) {
        const path=entries[i];
        if(path!==undefined) byId.set(batch[i],path);
        if(path && !byPath.has(path))byPath.set(path,batch[i]);
      }
      if(start+8<names.length && [...wanted].every(path=>byPath.has(path))) {
        complete=false;
        break;
      }
    }
    if(complete) {
      ids=byId;
      reverse=byPath;
      last=Date.now();
    } else {
      if(full) reverse.clear();
      for(const [id,path] of byId)ids.set(id,path);
      for(const [path,id] of byPath)reverse.set(path,id);
      last=0;
    }
    if(full)rebuilt=Date.now();
  }
  return async (path,verify)=>{
    const previous=reverse.get(path);
    if(previous) {
      const current=await readJob(dir,previous,path,verify);
      if(current && Object.keys(current).length)return current;
      ids.delete(previous);
      reverse.delete(path);
    }
    const now=Date.now();
    if(previous || refresh || now-last>=1500) {
      wanted.add(path);
      try {
        await (refresh ||= scan(!!previous || now-rebuilt>=60000).finally(()=>{refresh=null}));
      } finally {wanted.delete(path)}
    }
    const found=reverse.get(path);
    return found ? (await readJob(dir,found,path,verify)) || {} : {};
  };
}

// Amortize Pillow startup across up to three files. Keep at most two processes active.
// Single-image previews go ahead of waiting tile batches. Failures fall back per image.
export function thumbnailQueue(cache,python) {
  const pending=new Map(), queue=[];
  let running=0, timer;
  async function generate(group) {
    try {
      await mkdir(cache,{recursive:true});
      const args=group.flatMap(x=>[x.src,x.dest,String(x.size)]);
      await run(python,[script,...args],{timeout:25000,windowsHide:true});
    } catch { /* inspect each atomic output separately below */ }
    for(const item of group) {
      const ready=await stat(item.dest).catch(()=>null);
      pending.delete(item.id);
      item.done(ready?.size ? item.dest : item.src);
    }
  }
  function drain() {
    timer=null;
    while(running<2 && queue.length) {
      const group=queue.splice(0,queue[0].preview?1:3);
      running++;
      generate(group).finally(()=>{running--;drain()});
    }
  }
  return async (src,id,size,batch=false)=>{
    const dest=join(cache,id+".jpg");
    const info=await stat(dest).catch(()=>null);
    if(info?.size)return batch && info.size>65536 ? src : dest;
    if(!python)return src;
    if(!pending.has(id)) {
      const preview=id.endsWith("-view");
      const task=new Promise(done=>{
        const item={src,id,size,dest,preview,done};
        if(preview)queue.unshift(item);
        else queue.push(item);
        timer ||= setTimeout(drain,preview?0:6);
      });
      pending.set(id,task);
    }
    return pending.get(id);
  };
}

import {createHash,randomUUID} from "node:crypto";
import {link,mkdir,readFile,rename,unlink,writeFile} from "node:fs/promises";
import {join} from "node:path";

export const hash=data=>createHash("sha256").update(data).digest("hex");
export const taskId=id=>typeof id==="string"&&/^[0-9a-f]{32}$/.test(id);

// The source passes a separate namespace per pairing and per DSH session.
// A durable reservation precedes the only POST. Never infer permission to
// enqueue from a missing queue item, a timeout, or an unreadable file.
export function drawStore(root,scope){
  const dir=scope&&join(root,"lan-gallery-jobs",hash(scope));
  const path=id=>join(dir,id+".json");
  async function load(id){
    if(!dir)return;
    if(!taskId(id))throw Error("任务编号无效");
    try{
      const record=JSON.parse(await readFile(path(id),"utf8"));
      if(record.task!==id||record.version!==1||!record.digest||!record.ticket)throw Error("任务记录无效");
      return record;
    }catch(e){if(e.code!=="ENOENT")throw e}
  }
  async function save(job,first=false){
    if(!dir)return;
    // Explicit allowlist: no prompts, graph, keys, absolute file paths, or previews.
    const {task,ticket,created,digest,sid,size,seed,output,prompt_id,code,image,facts,review}=job;
    const record={version:1,task,ticket,created,digest,sid,size,seed,output,prompt_id,code,image,facts,review};
    await write(path(task),record,first);
  }
  async function write(target,record,first){
    const tmp=join(dir,randomUUID()+".tmp");
    await mkdir(dir,{recursive:true,mode:0o700});
    await writeFile(tmp,JSON.stringify(record),{mode:0o600,flag:"wx",flush:true});
    try{
      if(first)await link(tmp,target);
      else await rename(tmp,target);
    }finally{await unlink(tmp).catch(()=>{})}
  }
  // An approved group may have slots that failed validation before reservation.
  // Keep just the size, never tool input, so a denied call cannot create cards.
  async function batchSize(id,count){
    if(!dir||!taskId(id))throw Error("批量生图需要持久任务记录");
    const file=join(dir,id+".batch");
    if(count!==undefined){
      if(!Number.isSafeInteger(count)||count<2||count>8)throw Error("批量数量无效");
      try{await write(file,{count},true);return count}
      catch(e){if(e.code!=="EEXIST")throw e}
    }
    let size;
    try{size=JSON.parse(await readFile(file,"utf8")).count}
    catch(e){if(e.code==="ENOENT"&&count===undefined)return;throw e}
    if(!Number.isSafeInteger(size)||size<2||size>8||count!==undefined&&count!==size)
      throw Error("批量任务记录不匹配");
    return size;
  }
  return {load,save,batchSize};
}

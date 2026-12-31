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
    const {task,ticket,created,digest,sid,size,seed,output,prompt_id,code,image,facts}=job;
    const record={version:1,task,ticket,created,digest,sid,size,seed,output,prompt_id,code,image,facts};
    const tmp=join(dir,randomUUID()+".tmp");
    await mkdir(dir,{recursive:true,mode:0o700});
    await writeFile(tmp,JSON.stringify(record),{mode:0o600,flag:"wx",flush:true});
    try{
      if(first)await link(tmp,path(task));
      else await rename(tmp,path(task));
    }finally{await unlink(tmp).catch(()=>{})}
  }
  return {load,save};
}

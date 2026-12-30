import {lstatSync,readFileSync,writeFileSync,renameSync,unlinkSync,mkdirSync,realpathSync} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createInterface} from "node:readline/promises";
const src=realpathSync(fileURLToPath(new URL("../",import.meta.url)));
const code=["lib/comfy.js"];
const known={"lib/comfy.js":"cb0f0551584ee534df251f311070cd1971f40a5d6c5c1ad33f4f261d851326a6"};
const release={"lib/comfy.js":"9d0f5bc7562de66157bb1e94fdf57ac2f2166b5c7d0c9080e716812aec59b322"};
function verify(value,message){if(!value)throw Error(message)}
function hash(data){return createHash("sha256").update(data.toString("utf8").replace(/\r\n/g,"\n")).digest("hex")}
function inspect(path,folder=false){
  const st=lstatSync(path,{throwIfNoEntry:false});
  if(!st)return false;
  verify(folder?st.isDirectory():st.isFile(),"路径类型异常或存在链接，停止操作 "+path);
  return true;
}
function atomic(path,data){
  const temp=path+"."+randomUUID()+".tmp";
  writeFileSync(temp,data,{flag:"wx"});
  try {renameSync(temp,path)} catch(e){unlinkSync(temp);throw e}
}
function plan(input){
  verify(input,"请指定插件目录。");
  verify(inspect(input,true),"未找到插件目录。");
  const root=realpathSync(input);
  verify(root!==src,"请选择电脑上原来安装的插件目录，而非刚解压的目录。");
  for(const dir of ["lib","backend"])verify(inspect(join(root,dir),true),"未找到 "+dir+" 目录。");
  const pkg=join(root,"package.json");
  verify(inspect(pkg),"未找到 package.json。");
  const {name,version}=JSON.parse(readFileSync(pkg,"utf8"));
  verify(name==="dsh-lan-gallery" && ["0.5.0","0.5.1","0.5.2-preview.1"].includes(version),"仅支持dsh-lan-gallery 0.5.0、0.5.1 和 0.5.2-preview.1。");
  const backup=join(root,".dsh-gallery-workflows-backup");
  const saved=inspect(backup,true);
  const entries=code.map(file=>{
    const target=join(root,file), copy=join(backup,file.replace("/","_"));
    const original=known[file];
    const next=readFileSync(join(src,file),"utf8").replace(/\r\n/g,"\n");
    verify(hash(next)===release[file],"试装包文件已变化，请重新解压。");
    const bytes=inspect(target)?readFileSync(target):undefined;
    const current=bytes && hash(bytes);
    const patched=current===hash(next);
    verify(current===original || patched,"检测到本地修改或缺少文件，停止操作 "+file);
    const hasCopy=saved && inspect(copy);
    if(hasCopy)verify(original && hash(readFileSync(copy))===original,"备份不匹配，停止操作 "+file);
    return {target,copy,original,next,patched,bytes,hasCopy};
  });
  const count=entries.filter(x=>x.patched).length;
  if(count)verify(entries.every(x=>!x.original || x.hasCopy),"缺少可核对的备份，停止操作。");
  return {root,backup,entries,version,count,action:count?"restore":"install"};
}
async function main(){
  verify(Number(process.versions.node.split(".")[0])>=20,"请使用 Node.js 20 或更高版本。");
  const [mode,arg]=process.argv.slice(2);
  const ui=mode?null:createInterface({input:process.stdin,output:process.stdout});
  try {
    const path=arg ?? await ui.question("请先退出电脑端 Harness。将已安装的电脑图库插件文件夹拖到此处，按回车。\n> ");
    const state=plan(path.trim().replace(/^"(.*)"$/,"$1"));
    const {root,version,count,action}=state;
    console.log(root,"\n原版",version,count===0?"未试装":count===code.length?"已试装 工作流扩展":"上次操作未完成，可还原");
    if(mode==="check")return;
    if(ui){
      const label=action==="install"?"备份插件代码并试装 工作流扩展":"还原工作流模块";
      if((await ui.question(label+"？输入 y 确认，其他输入退出。\n> ")).trim().toLowerCase()!=="y")return;
    }else verify(mode===action,"当前状态不适用此操作。");
    const {entries,backup,action:now,version:current}=plan(root);
    verify(action===now && version===current,"插件状态已改变，请重新检查。");
    if(action==="install"){
      if(!inspect(backup,true))mkdirSync(backup);
      for(const e of entries)if(e.original){
        if(!e.hasCopy)writeFileSync(e.copy,e.bytes,{flag:"wx"});
        verify(readFileSync(e.copy).equals(e.bytes),"备份与现有文件字节不一致，停止操作。");
      }
      for(const e of entries)atomic(e.target,e.next);
    } else {
      for(const e of entries.reverse())if(e.patched){
        if(e.original)atomic(e.target,readFileSync(e.copy));
        else unlinkSync(e.target);
      }
    }
    verify(plan(root).count===(action==="install"?code.length:0),"操作未完成，请重开工具检查。");
    console.log(action==="install"?"试装完成，原代码备份在 "+backup:"原工作流模块已还原。","请重新启动 Harness。");
  }finally{ui?.close()}
}
main().catch(e=>{console.error("未完成。"+e.message);process.exitCode=1});

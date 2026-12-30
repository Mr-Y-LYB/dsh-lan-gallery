import {lstatSync,readFileSync,writeFileSync,renameSync,unlinkSync,mkdirSync,realpathSync} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createInterface} from "node:readline/promises";
const src=realpathSync(fileURLToPath(new URL("../",import.meta.url)));
const code=["lib/remote.js","lib/comfy.js"];
const known={"lib/comfy.js": ["cb0f0551584ee534df251f311070cd1971f40a5d6c5c1ad33f4f261d851326a6", "9d0f5bc7562de66157bb1e94fdf57ac2f2166b5c7d0c9080e716812aec59b322"], "lib/remote.js": ["10fe212c054f264c391f77cb4791a806924a2e9a2faed6454fa89178d33fca7b", "723559de79f3f5188a7978c1c33f3bcfef94fdb9e6f66f46875e01396f9b969a"]};
const release={"lib/comfy.js": ["c9fdfb1d42f8fc6a91e7070a7ee3b3b26bf79acf714f8f12e2ed1f5295f5b097", "c9fdfb1d42f8fc6a91e7070a7ee3b3b26bf79acf714f8f12e2ed1f5295f5b097"], "lib/remote.js": ["7e8a7a5c9c1c5a353013ab2e84deec10d9ec5c217095fd74b18f8fbb69c03145", "665626b64ae888c648771522c0a7b7ecee4c7273bf3e69eb6080fcc4325a6f52"]};
function upgradeRemote(old,base){
  // Keep the preview's server initialization and gallery optimizations.
  function region(text){
    const a=text.indexOf("    const deny = () => res.writeHead(404).end();"),b=text.indexOf("      seen.set(id,time+MAX_AGE);",a);
    verify(a>=0 && b>a,"无法定位传输模块");
    return text.slice(a,b);
  }
  return old.replace("  const seen = new Map();","  const seen = new Map();\n  let reading=0;")
            .replace(region(old),()=>region(base));
}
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
  const backup=join(root,".dsh-gallery-long-v1-backup");
  const saved=inspect(backup,true);
  const entries=code.map(file=>{
    const target=join(root,file), copy=join(backup,file.replace("/","_"));
    verify(inspect(target),"未找到已安装的源文件 "+file);
    const bytes=readFileSync(target),current=hash(bytes),hasCopy=saved&&inspect(copy);
    const baseline=hasCopy?readFileSync(copy):bytes;
    const original=hash(baseline),variant=known[file].indexOf(original);
    verify(variant>=0,"检测到未知版本或本地修改，停止操作 "+file);
    const source=readFileSync(join(src,file),"utf8").replace(/\r\n/g,"\n");
    const next=file==="lib/remote.js"?upgradeRemote(baseline.toString("utf8").replace(/\r\n/g,"\n"),source):source;
    verify(hash(next)===release[file][variant],"扩展包校验失败 "+file);
    const patched=current===hash(next);
    verify(current===original||patched,"检测到本地修改，停止操作 "+file);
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
    console.log(root,"\n原版",version,count===0?"未试装":count===code.length?"已试装 长提示词扩展":"上次操作未完成，可还原");
    if(mode==="check")return;
    if(ui){
      const label=action==="install"?"备份插件代码并试装 长提示词扩展":"还原传输和工作流模块";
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
    console.log(action==="install"?"试装完成，原代码备份在 "+backup:"原传输和工作流模块已还原。","请重新启动 Harness。");
  }finally{ui?.close()}
}
main().catch(e=>{console.error("未完成。"+e.message);process.exitCode=1});

"""Real WebView asset UI against a synthetic native DSH device contract; no site or local data."""
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve
import os
extra=r"""
const old=Phone.send.bind(Phone);
window.remoteOps=[];window.busyReads=[];window.resetDirectory=false;window.allowed=false;window.selection=null;window.dropped=false;window.model="Flash";
const rows=[{id:"session-existing-a",label:"课堂计划",state:"running",updatedAt:1735689600000,model:"Pro"},{id:"session-existing-b",label:"摄影练习",state:"idle",updatedAt:1735689600001,model:"Flash"},
 {id:"session-unknown-a",label:"未命名会话 · 91a2b3c4",state:"history",updatedAt:1735689600002},
 {id:"session-unknown-b",label:"空会话 · session-",state:"idle"},
 {id:"session-blank-c",label:"session-blank-c",blank:true,state:"running",updatedAt:1735689600003}];
const histories={"session-existing-a":[{id:0,role:"assistant",text:"旧会话A历史"}],"session-existing-b":[{id:0,role:"assistant",text:"旧会话B历史"}]};
let grantCounter=0,grant=null;
function select(id){if(selection!==id){selection=id;grant=(++grantCounter).toString(16).padStart(32,"0");}}
function dir(){
 const common={deviceMode:true,deviceFingerprint:"AABB1122",trusted:allowed,available:false};
 if(!allowed)return common;
 return {...common,directoryGrant:"d".repeat(32),sessionList:rows.map(row=>({...row})),workspaces:[{id:"work-a",label:"项目工作区"}],presets:[{id:"agent-a",label:"默认助手"}],management:{create:true,fork:true,models:true}};
}
function state(after=-1){
 const d=dir();if(!allowed||!selection)return d;
 let row=rows.find(x=>x.id===selection),m=histories[selection];
 return {...d,available:true,session:selection,title:row.label,grant,status:row.state,waiting:false,image:true,cursor:m.length-1,
 messages:m.filter(x=>x.id>after),jobs:[],delivered:[],management:{...d.management,model:window.model,stop:false}};
}
Phone.send=(id,path,value)=>{
 const d=JSON.parse(value);if(path==="/prompt/config")return reply(id,"",{configured:false});
 if(path==="/prompt/chat-list")return reply(id,"",{sessions:[]});
 if(path!=="/chat")return old(id,path,value);
 remoteOps.push(d);
 if(!allowed)return reply(id,"",dir());
 if(["directory","models"].includes(d.op)&&!busyReads.includes(d.op)){busyReads.push(d.op);return reply(id,"正在同步，请稍候");}
 if(d.op==="directory"&&window.resetDirectory){window.resetDirectory=false;selection=null;grant=null;return reply(id,"",state());}
 if(["ping","directory"].includes(d.op))return reply(id,"",state());
 if(d.op==="select_session"){
   if(d.directoryGrant!=="d".repeat(32))throw Error("grant");
   select(d.target);return reply(id,"",state());
 }
 if(d.op==="new_session"){
   if(d.directoryGrant!=="d".repeat(32)||"session" in d)throw Error("dependent new session");
   const id2="session-new-"+rows.length;rows.push({id:id2,label:"新的电脑会话",state:"idle"});histories[id2]=[];select(id2);return reply(id,"",state());
 }
 if(d.session!==selection||d.grant!==grant)return reply(id,"会话授权已变化，请重新选择",{});
 if(d.op==="snapshot")return reply(id,"",state(d.after));
 if(d.op==="models")return reply(id,"",{models:[{id:"b".repeat(32),label:"DeepSeek Pro",provider:"DeepSeek",selected:false}]});
 if(d.op==="model_select"){if(d.model!=="b".repeat(32)||d.task===d.model||!d.task.match(/^[a-f0-9]{32}$/))throw Error("model ID/receipt");window.model="Pro";return reply(id,"",state());}
 if(d.op==="submit"){
   if(window.dropped)return reply(id,"未收到电脑确认，请核对会话。操作不会自动重发",{});
   const m=histories[selection];m.push({id:m.length,role:"user",text:d.text});return reply(id,"",state());
 }
 reply(id,"unsupported",{});
};
"""
with sync_playwright() as pw:
 b=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
 p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
 p.route("**/*",serve);p.add_init_script(mock+extra);p.goto("https://gallery.invalid/index.html")
 errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
 def button(name):return p.get_by_role("button",name=name,exact=True)
 button("提示词").click();button("电脑 DSH").click()
 expect(p.get_by_text("在电脑确认设备 AABB1122")).to_be_visible()
 assert not button("新建电脑会话").count()
 p.evaluate("allowed=true")
 expect(button("新建电脑会话")).to_be_visible(timeout=12000)
 button("新建电脑会话").click()
 # A background poll while no active session must not close the sheet.
 p.wait_for_timeout(4500)
 p.get_by_label("工作区").select_option("work-a")
 p.get_by_label("Agent 预设").select_option("agent-a")
 button("新建并连接").click()
 expect(p.get_by_text("新的电脑会话",exact=True)).to_be_visible()
 new=p.evaluate("remoteOps.find(x=>x.op==='new_session')")
 assert new["workspace"]=="work-a" and new["preset"]=="agent-a" and "session" not in new
 p.get_by_label("对话消息").fill("新会话专属草稿")
 button("选择电脑会话").click()
 expect(p.get_by_text("课堂计划",exact=True)).to_be_visible()
 expect(p.get_by_text("运行中",exact=False).first).to_be_visible()
 directory=p.get_by_role("dialog",name="电脑会话")
 assert p.evaluate("remoteOps.filter(x=>x.op==='directory').length")==2
 expect(directory.get_by_text("未命名会话",exact=True)).to_have_count(2)
 expect(directory.get_by_text("新会话",exact=True)).to_have_count(1)
 expect(directory.get_by_text("第 1 项",exact=False)).to_be_visible()
 expect(directory.get_by_text("第 2 项",exact=False)).to_be_visible()
 assert not any(token in directory.inner_text() for token in ("91a2b3c4","session-","session-blank-c","空会话"))
 p.get_by_text("课堂计划",exact=True).click()
 expect(p.get_by_text("旧会话A历史")).to_be_visible()
 assert p.get_by_label("对话消息").input_value()==""
 assert not button("停止").count()
 button("选择电脑会话").click()
 p.get_by_text("摄影练习",exact=True).click()
 expect(p.get_by_text("旧会话B历史")).to_be_visible()
 assert not p.get_by_text("旧会话A历史").count()
 p.get_by_label("对话消息").fill("B的独立草稿")
 button("选择电脑模型").click()
 button("DeepSeek Pro DeepSeek").click()
 assert p.evaluate("remoteOps.filter(x=>x.op==='models').length")==2
 expect(p.get_by_text("电脑执行 · Pro")).to_be_visible()
 button("选择电脑会话").click()
 p.get_by_role("dialog").get_by_text("新的电脑会话",exact=True).click()
 expect(p.get_by_label("对话消息")).to_have_value("新会话专属草稿")
 assert not p.get_by_text("旧会话B历史").count()
 p.evaluate("dropped=true")
 button("发送").click()
 expect(p.get_by_text("未收到电脑确认，请核对会话。操作不会自动重发")).to_be_visible()
 p.wait_for_timeout(4500)
 assert p.evaluate("remoteOps.filter(x=>x.op==='submit').length")==1
 expect(p.get_by_label("对话消息")).to_have_value("新会话专属草稿")
 button("选择电脑会话").click();p.get_by_text("摄影练习",exact=True).click()
 expect(p.get_by_label("对话消息")).to_have_value("B的独立草稿")
 # A restart/reconnect may return an authentic directory with no old grant.
 p.evaluate("resetDirectory=true")
 button("选择电脑会话").click()
 expect(p.get_by_text("旧会话B历史")).to_have_count(0)
 expect(p.get_by_role("dialog")).to_have_count(0)
 expect(p.get_by_label("对话消息")).to_have_value("")
 button("选择电脑会话").click();p.get_by_text("摄影练习",exact=True).click()
 expect(p.get_by_label("对话消息")).to_have_value("B的独立草稿")
 p.evaluate("allowed=false")
 expect(p.get_by_text("在电脑确认设备 AABB1122")).to_be_visible(timeout=12000)
 assert not p.get_by_text("旧会话B历史").count()
 expect(p.get_by_label("对话消息")).to_have_value("")
 assert not button("新建电脑会话").count()
 assert not errors,errors
 print("PASS device trust, blank creation, running session switch, bounded read-only busy retry, safe labels, model scope, drafts, lost reply, revocation")
 b.close()

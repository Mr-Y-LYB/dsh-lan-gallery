"""Genuine mobile pointer events over real app assets, deliberately delayed mock DSH
wire requests. No device, public server, credentials, or real model access.
"""
import os
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve

remote_mock=r"""
const baseSend=Phone.send.bind(Phone);
window.ops=[];window.heldReads=[];window.choice='session-lesson';
window.allowed=true;window.holdOp=null;window.headerLatencies=[];
document.addEventListener('pointerup',event=>{
 const el=event.target?.closest?.('.chat-status-bar button');
 if(!el||event.pointerType!=='touch')return;
 const began=performance.now(),label=el.getAttribute('aria-label');
 const inspect=()=>{
  const dialog=document.querySelector('dialog[open]');
  const body=dialog?.querySelector('.chat-sheet-body')||dialog;
  const rect=body?.getBoundingClientRect();
  if(dialog&&rect&&rect.height>0&&rect.top<innerHeight&&rect.bottom>0&&getComputedStyle(dialog).visibility!=='hidden'){
    headerLatencies.push({label,ms:Math.round((performance.now()-began)*10)/10});return;
  }
  if(performance.now()-began<1000)requestAnimationFrame(inspect);
 };
 requestAnimationFrame(inspect);
},true);
const items=[
 {id:'session-lesson',label:'历史课堂会话',state:'history',updatedAt:1735689600000,model:'Flash',blank:false},
 {id:'session-current',label:'电脑当前会话',state:'idle',updatedAt:1735689601000,model:'Pro',blank:false}
];
const caps={create:true,fork:true,models:true,model:'Flash'};
let grant='a'.repeat(32),generation=0;
function state(after=-1){
 let row=items.find(x=>x.id===choice);
 return allowed?{
  deviceMode:true,trusted:true,deviceFingerprint:'SYNTHETIC',available:true,session:choice,grant,
  title:row.label,status:'idle',management:{...caps,model:row.model},directoryGrant:'d'.repeat(32),
  sessionList:items,workspaces:[],presets:[],image:true,waiting:false,cursor:0,jobs:[],delivered:[],
  messages:after>=0?[]:[{id:0,role:'assistant',text:'可见历史：'+row.label}]
 }:{deviceMode:true,trusted:false,available:false,deviceFingerprint:'SYNTHETIC'};
}
window.releaseReads=()=>{
 const delayed=heldReads.splice(0);
 for(const f of delayed) f();
};
Phone.send=(id,path,data)=>{
 if(path!=='/chat')return baseSend(id,path,data);
 const q=JSON.parse(data);ops.push(q);
 let r=state(q.after??-1);
 if(q.op==='models')r={models:[{id:'f'.repeat(32),label:'模型 Flash',provider:'测试供应商',selected:true}]};
 if(q.op==='select_session'){
  choice=q.target;grant=(++generation).toString(16).padStart(32,'0');r=state();
 }
 if(q.op===holdOp){heldReads.push(()=>reply(id,'',r));return;}
 setTimeout(()=>reply(id,'',r),30);
};
"""
with sync_playwright() as pw:
 browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM") or "/usr/bin/chromium")
 p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN")
 errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
 p.route("**/*",serve);p.add_init_script(mock+remote_mock);p.goto("https://gallery.invalid/index.html")
 def button(name):return p.get_by_role("button",name=name,exact=True)
 def count(op):return p.evaluate("op=>ops.filter(x=>x.op===op).length",op)
 def wait_quiet():
  # Inspect multiple real paint frames after touch end, rather than just the
  # synchronous pointerup listener. Focus must not leave a retained outline.
  p.wait_for_function("""()=>!document.querySelector('.lg-push')&&
     ![...document.querySelectorAll('.chat-status-bar button')].some(e=>e.style.getPropertyValue('--wave'))""")
  assert p.evaluate("""()=>{const a=document.activeElement;
    return !(document.documentElement.dataset.input==='touch' && a?.matches('button,a,summary,[role=button]') &&
      getComputedStyle(a).outlineStyle!=='none')}"""),"retained touch focus ring"
 def header_state():
  return p.locator(".chat-status-bar button").evaluate_all("""buttons=>buttons.map(b=>{const r=b.getBoundingClientRect(),s=getComputedStyle(b);
     return {label:b.getAttribute('aria-label'),disabled:b.disabled,border:s.borderWidth,borderColor:s.borderColor,
             x:r.x,y:r.y,w:r.width,h:r.height}})""")
 def assert_header_unchanged(before):
  after=header_state()
  assert len(before)==len(after)
  for old,new in zip(before,after):
   assert old["label"]==new["label"]
   assert not new["disabled"],(old,new)
   assert old["border"]==new["border"] and old["borderColor"]==new["borderColor"],(old,new)
   assert all(abs(old[k]-new[k])<=1.5 for k in ["x","y","w","h"]),(old,new)
 def close_sheet():
  button("关闭弹层").tap()
  expect(p.get_by_role("dialog")).to_have_count(0)
  wait_quiet()
 button("提示词").tap();button("电脑 DSH").tap()
 expect(p.get_by_text("可见历史：历史课堂会话")).to_be_visible()
 for w,h in [(390,844),(320,640),(800,450)]:
  p.set_viewport_size({"width":w,"height":h})
  p.emulate_media(reduced_motion="reduce" if w==800 else "no-preference")
  # Keep response blocked until the test confirms that the sheet has already entered.
  for name,op in [("选择电脑会话","directory"),("选择电脑模型","models")]:
   p.evaluate("op=>holdOp=op",op)
   before=count(op);header_before=header_state();metric_count=p.evaluate("headerLatencies.length")
   button(name).tap()
   expect(p.get_by_role("dialog")).to_be_visible(timeout=700)
   p.wait_for_function("heldReads.length===1")
   p.wait_for_function("n=>headerLatencies.length>n",arg=metric_count,timeout=1000)
   metric=p.evaluate("headerLatencies.at(-1)")
   print(f"PAINT {w}x{h} {metric['label']} {metric['ms']}ms",flush=True)
   assert metric["label"]==name and metric["ms"]<=250,metric
   assert count(op)==before+1,"duplicate native read on one tap"
   expect(p.get_by_role("dialog").get_by_role("status")).to_be_visible()
   wait_quiet()
   assert_header_unchanged(header_before)
   close_sheet()
   p.evaluate("holdOp=null;releaseReads()")
   p.wait_for_timeout(180)
   expect(p.get_by_role("dialog")).to_have_count(0)
   expect(button("选择电脑会话")).to_be_enabled()
   expect(button("选择电脑模型")).to_be_enabled()
  # A separate new-session button still works immediately and touch feedback
  # resets without touching any server mutation.
  metric_count=p.evaluate("headerLatencies.length")
  button("新建电脑会话").tap()
  expect(p.get_by_role("dialog")).to_be_visible(timeout=700)
  p.wait_for_function("n=>headerLatencies.length>n",arg=metric_count,timeout=1000)
  metric=p.evaluate("headerLatencies.at(-1)")
  print(f"PAINT {w}x{h} {metric['label']} {metric['ms']}ms",flush=True)
  assert metric["label"]=="新建电脑会话" and metric["ms"]<=250,metric
  close_sheet()
  # Successful delayed directory population must preserve current history;
  # choose the other existing session, rather than a new phantom row.
  p.evaluate("holdOp='directory'")
  button("选择电脑会话").tap()
  expect(p.get_by_role("dialog")).to_be_visible(timeout=700)
  p.wait_for_function("heldReads.length===1")
  p.evaluate("holdOp=null;releaseReads()")
  rows=p.get_by_role("dialog").locator(".desktop-session-row")
  expect(rows).to_have_count(2)
  target="电脑当前会话" if p.evaluate("choice")=="session-lesson" else "历史课堂会话"
  rows.filter(has_text=target).tap()
  expect(p.get_by_text("可见历史："+target)).to_be_visible()
  wait_quiet()
 button("选择电脑会话").focus();p.keyboard.press("Tab")
 expect(button("选择电脑模型")).to_be_focused()
 assert button("选择电脑模型").evaluate("b=>b.matches(':focus-visible')&&getComputedStyle(b).outlineStyle!=='none'")
 assert not [x for x in p.evaluate("ops") if x["op"] in ["new_session","fork_session","submit","model_select"]]
 assert not errors,errors
 print("PASS actual touchscreen header buttons, immediate busy sheet before held native reply, dismissal/no stale reopen, feedback clearing, three screen sizes and session history switching")
 browser.close()

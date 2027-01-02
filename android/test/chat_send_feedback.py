"""Packaged React UI against a held native bridge; never contacts a real DSH."""
import os
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve

fixture=r"""
const base=Phone.send.bind(Phone);
window.ops=[];window.accepted=[];window.held=null;window.authorized=true;
let selection='session-a',grant='a'.repeat(32);
const histories={'session-a':[{id:0,role:'assistant',text:'电脑历史'}],'session-b':[{id:0,role:'assistant',text:'会话 B 历史'}]};
const photo={token:'photo-token',preview:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lJ0AAAAASUVORK5CYII='};
const state=(after=-1,receipt)=>authorized?{
  deviceMode:true,trusted:true,deviceFingerprint:'AABB1122',directoryGrant:'d'.repeat(32),
  available:true,session:selection,grant,status:'idle',image:true,
  management:{create:true,fork:true,models:true},sessionList:[
    {id:'session-a',label:'会话 A',state:'idle'},
    {id:'session-b',label:'会话 B',state:'idle'}
  ],messages:histories[selection].filter(x=>x.id>after),cursor:histories[selection].length-1,
  ...(accepted.includes(receipt)?{receipt}:{}),jobs:[],delivered:[]
}:{deviceMode:true,trusted:false,available:false,deviceFingerprint:'AABB1122'};
function add(d){let rows=histories[d.session];rows.push({id:rows.length,role:'user',text:d.text,hasImage:!!d.token})}
window.complete=(mode)=>{
  const {id,d}=held;held=null;
  if(mode==='error')reply(id,'未收到电脑确认，请核对会话。操作不会自动重发');
  else if(mode==='revoked'){authorized=false;reply(id,'设备未授权或授权已撤销')}
  else if(mode==='changed'){grant='c'.repeat(32);reply(id,'会话授权已变化，请重新选择')}
  else{
    accepted.push(d.task);
    if(mode!=='without-row')add(d);
    reply(id,'',state(-1,d.task));
  }
};
window.late=(d)=>{accepted.push(d.task);add(d);window.dispatchEvent(new Event('foreground'))};
Phone.send=(id,path,value)=>{
 const d=JSON.parse(value);
 if(path==='/prompt/config')return reply(id,'',{configured:false});
 if(path==='/prompt/chat-list')return reply(id,'',{sessions:[]});
 if(path==='/prompt/choose-image')return reply(id,'',photo);
 if(path==='/prompt/clear-image')return reply(id,'',{});
 if(path!=='/chat')return base(id,path,value);
 ops.push(d);
 if(d.op==='submit'){
   if(held)throw Error('duplicate simultaneous submit');
   held={id,d};
   return;
 }
 if(d.op==='select_session'){
   selection=d.target;grant=selection==='session-a'?'a'.repeat(32):'b'.repeat(32);
 }
 reply(id,'',state(d.op==='snapshot'?d.after:-1,d.receipt));
};
window.frames=[];
document.addEventListener('click',e=>{
 if(e.target.closest('button[aria-label="发送"]')){
   const t=performance.now();
   requestAnimationFrame(()=>frames.push({ms:performance.now()-t,
     value:document.querySelector('.chat-composer textarea')?.value,
     preview:!!document.querySelector('.chat-image-preview'),
     pending:document.querySelector('.chat-pending .chat-message-text')?.textContent,
     status:document.querySelector('.chat-pending-status')?.textContent
   }));
 }
},true);
"""

with sync_playwright() as pw:
 b=pw.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM'))
 p=b.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
 p.route('**/*',serve);p.add_init_script(mock+fixture);p.goto('https://gallery.invalid/index.html')
 errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 def button(name):return p.get_by_role('button',name=name,exact=True)
 def send(text,with_image=False):
  field.fill(text)
  if with_image:
   button('添加参考图').tap()
   expect(p.locator('.chat-image-preview')).to_be_visible()
  before=p.evaluate('frames.length')
  button('发送').tap()
  p.wait_for_function('n=>frames.length>n',arg=before)
  frame=p.evaluate('frames[frames.length-1]')
  assert frame['value']=='' and not frame['preview'] and frame['pending']==text and frame['status']=='正在发送…',frame
  expect(field).to_have_value('')
  expect(pending).to_be_visible()
  p.wait_for_function('!!held')
  return p.evaluate('held.d'),frame['ms']
 def finish(mode='ok'):
  p.evaluate('mode=>complete(mode)',mode)
 field=p.get_by_label('对话消息');pending=p.locator('.chat-pending')
 button('提示词').tap();button('电脑 DSH').tap()
 expect(p.get_by_text('电脑历史')).to_be_visible()
 timings=[]
 d,t=send('  保留全部空白 α\n参考图 🏞️  ',True);timings.append(t)
 assert d['text']=='  保留全部空白 α\n参考图 🏞️  ' and d['token']=='photo-token'
 assert set(d)=={'op','text','token','grant','session','task'},d
 expect(p.locator('.chat-pending .chat-attachment')).to_be_visible()
 p.evaluate('progress(held.id,37)')
 expect(p.get_by_text('正在发送 · 37%',exact=True)).to_be_visible()
 p.evaluate('progress(held.id,100)')
 expect(p.get_by_text('上传完成 · 等待电脑确认',exact=True)).to_be_visible()
 p.wait_for_timeout(500)
 assert p.evaluate('ops.filter(x=>x.op==="submit").length')==1
 finish()
 expect(pending).to_have_count(0)
 expect(p.locator('.chat-message.user')).to_have_count(1)
 expect(field).to_have_value('')
 print('PASS immediate first-frame composer and reference clear; exact pending task, progress is not receipt',flush=True)

 # Same text in a previous row must not be considered a receipt for a new send.
 d2,t=send('重复文字');timings.append(t);finish()
 expect(pending).to_have_count(0)
 d3,t=send('重复文字');timings.append(t)
 expect(pending).to_have_count(1)
 finish('without-row')
 expect(p.get_by_text('电脑已确认',exact=True)).to_be_visible()
 p.evaluate('d=>late(d)',d3)
 expect(pending).to_have_count(0)
 expect(p.locator('.chat-message.user')).to_have_count(3)
 print('PASS exact ack before transcript catches up, same text cannot consume newer pending bubble',flush=True)

 # Uncertain network result restores the draft and original reference; retry
 # retains its task ID, and a late receipt is read-only. No automatic resend.
 d4,t=send('掉线重试',True);timings.append(t)
 finish('error')
 expect(field).to_have_value('掉线重试')
 expect(p.locator('.chat-image-preview')).to_be_visible()
 expect(button('移除参考图')).to_be_disabled()
 expect(button('添加参考图')).to_be_disabled()
 # A different engine shares the singleton native reference slot: don't let
 # an unrelated picker replace the still-retriable reference.
 button('API 直连').tap()
 button('添加参考图').tap()
 expect(p.get_by_text('待确认的参考图已保留，请在原会话核对后结束待确认。',exact=True)).to_be_visible()
 button('电脑 DSH').tap()
 expect(field).to_have_value('掉线重试')
 expect(p.locator('.chat-image-preview')).to_be_visible()
 expect(p.get_by_text('未收到电脑确认，请核对会话。操作不会自动重发',exact=True)).to_be_visible()
 count=p.evaluate('ops.filter(x=>x.op==="submit").length')
 p.evaluate("window.dispatchEvent(new Event('foreground'))")
 p.wait_for_function('task=>ops.some(x=>x.op==="snapshot"&&x.receipt===task)',arg=d4['task'])
 assert p.evaluate('ops.filter(x=>x.op==="submit").length')==count
 button('发送').tap()
 p.wait_for_function('!!held')
 assert p.evaluate('held.d')==d4
 expect(field).to_have_value('')
 finish('error')
 expect(field).to_have_value('掉线重试')
 p.evaluate('d=>late(d)',d4)
 expect(field).to_have_value('')
 expect(p.locator('.chat-image-preview')).to_have_count(0)
 expect(p.get_by_text('未收到电脑确认，请核对会话。操作不会自动重发',exact=True)).to_have_count(0)
 expect(p.locator('.chat-message.user')).to_have_count(4)
 print('PASS uncertainty restores exact draft/token, explicit retry uses same task, read-only late receipt clears',flush=True)

 d5,t=send('旧草稿');timings.append(t);finish('error')
 expect(field).to_have_value('旧草稿')
 field.fill('后来编辑的草稿')
 p.evaluate('d=>late(d)',d5)
 expect(p.get_by_text('旧草稿',exact=True)).to_be_visible()
 expect(field).to_have_value('后来编辑的草稿')
 # The pending private row is hidden while the app leaves this page, even
 # while the native bridge holds the command. A successful response renders
 # just the authoritative row after the page is revalidated.
 d6,t=send('切页中传输');timings.append(t)
 button('图库').tap()
 assert not pending.is_visible()
 finish()
 button('提示词').tap()
 expect(p.get_by_text('切页中传输',exact=True)).to_be_visible()
 expect(pending).to_have_count(0)
 expect(field).to_have_value('')
 # A rotated session grant is not itself a device revoke. On the exact
 # reauthorized session, recover locally authored text but never send the old
 # task under the new grant. The user's explicit check releases the guard.
 d7,t=send('连接授权变化');timings.append(t);finish('changed')
 p.evaluate("window.dispatchEvent(new Event('foreground'))")
 expect(field).to_have_value('连接授权变化',timeout=10000)
 count=p.evaluate('ops.filter(x=>x.op==="submit").length')
 button('发送').tap()
 expect(p.get_by_text('上一条消息尚未确认。请先在电脑核对，不会重复发送。',exact=True)).to_be_visible()
 assert p.evaluate('ops.filter(x=>x.op==="submit").length')==count
 button('已在电脑核对，清除待确认草稿').tap()
 expect(field).to_have_value('')
 d7,t=send('不得跨会话显示',True);timings.append(t)
 finish('revoked')
 expect(p.get_by_text('电脑在线 · 待授权')).to_be_visible()
 expect(pending).to_have_count(0)
 expect(field).to_have_value('')
 expect(p.locator('.chat-image-preview')).to_have_count(0)
 p.evaluate('authorized=true;window.dispatchEvent(new Event("foreground"))')
 expect(button('选择电脑会话')).to_be_visible(timeout=8000)
 button('选择电脑会话').tap()
 p.get_by_role('dialog').get_by_text('会话 B',exact=True).tap()
 expect(p.get_by_text('会话 B 历史')).to_be_visible()
 expect(p.get_by_text('不得跨会话显示',exact=True)).to_have_count(0)
 expect(field).to_have_value('')
 # Revocation also purges the old pending record, not just its displayed
 # bubble. Reauthorization of the same session cannot resurrect it.
 button('选择电脑会话').tap()
 p.get_by_role('dialog').get_by_text('会话 A',exact=True).tap()
 expect(p.get_by_text('不得跨会话显示',exact=True)).to_have_count(0)
 expect(field).to_have_value('')
 expect(button('添加参考图')).to_be_enabled()
 button('添加参考图').tap()
 expect(p.locator('.chat-image-preview')).to_be_visible()
 assert not errors,errors
 print('PASS edits survive late receipt, tab hide and actual device revocation isolate pending chat',flush=True)
 print('click to first animation frame ms:',timings,'max=',max(timings),flush=True)
 b.close()

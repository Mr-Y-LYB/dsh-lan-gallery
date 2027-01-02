"""Touch navigation geometry against packaged UI with synthetic IME/native insets.

Chromium mobile pointer events and viewport resize reproduce the WebView layout
contract. No OS keyboard, real handset, native model, or network is involved.
"""
import os
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve

fixture=r"""
sessionStorage.paired=1;
window.nativeIme=-1;
Phone.imeBottomOccluded=()=>nativeIme;
window.ime=(v)=>{nativeIme=v;window.imeOcclusionChanged?.()};
window.navFrames=[];
window.frameSample=()=>({
  top:document.querySelector('.lg-root > nav')?.getBoundingClientRect().top,
  bottom:document.querySelector('.lg-root > nav')?.getBoundingClientRect().bottom,
  visible:document.querySelector('.lg-root > nav')?.getClientRects().length>0,
  root:document.querySelector('.lg-root').getBoundingClientRect().bottom,
  height:innerHeight,
  outerScroll:document.scrollingElement.scrollTop+document.querySelector('.lg-root').scrollTop,
  paneBottom:document.querySelector('.pane:not([hidden])')?.getBoundingClientRect().bottom
});
window.recordNav=ms=>{
  const until=performance.now()+ms;navFrames=[];
  const step=()=>{navFrames.push(frameSample());if(performance.now()<until)requestAnimationFrame(step)};
  requestAnimationFrame(step);
};
window.simVisual=(height,scale=1,top=0)=>{
  for(const [prop,value] of Object.entries({height,scale,offsetTop:top}))
    Object.defineProperty(visualViewport,prop,{configurable:true,value});
  visualViewport.dispatchEvent(new Event('resize'));
};
window.restoreVisual=()=>{
  for(const prop of ['height','scale','offsetTop'])delete visualViewport[prop];
  visualViewport.dispatchEvent(new Event('resize'));
};
"""

with sync_playwright() as pw:
 b=pw.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM'))
 p=b.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,locale='zh-CN')
 errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 p.route('**/*',serve);p.add_init_script(mock+fixture);p.goto('https://gallery.invalid/index.html')
 def btn(s):return p.get_by_role('button',name=s,exact=True)
 def sample():return p.evaluate('frameSample()')
 nav=p.locator('.lg-root > nav')
 def geometry(h):
  state=sample()
  assert state['visible'] and abs(state['bottom']-h)<1 and state['outerScroll']==0,state
  return state
 def unchanged(before):
  p.wait_for_timeout(310)
  frames=p.evaluate('navFrames')
  assert len(frames)>3,frames
  for f in frames:
   assert f['visible'] and abs(f['top']-before['top'])<1 and abs(f['bottom']-before['bottom'])<1 and f['outerScroll']==0,(before,f)
  return len(frames)
 def open_close(name,close):
  btn(name).scroll_into_view_if_needed()
  before=geometry(p.viewport_size['height'])
  p.evaluate('recordNav(350)')
  btn(name).tap();expect(p.get_by_role('dialog')).to_be_visible()
  n=unchanged(before)
  p.evaluate('recordNav(350)')
  btn(close).tap();expect(p.get_by_role('dialog')).to_have_count(0)
  return n+unchanged(before)
 def hidden(h):
  expect(nav).to_be_hidden()
  p.wait_for_function("h=>Math.abs(frameSample().paneBottom-h)<1",arg=h)
  state=sample()
  assert not state['visible'] and abs(state['root']-h)<1 and state['outerScroll']==0,state
  assert abs(state['paneBottom']-h)<1,state
  return state
 # Ordinary anchored sheets, scrollable settings and notifications must never
 # hide, move or reflow the navigation, including dark/reduced-motion layouts.
 btn('设备').tap();expect(btn('管理配对')).to_be_visible()
 p.wait_for_timeout(300)
 measured=0
 for w,h,theme,motion in [(390,844,'light','no-preference'),(320,600,'dark','reduce')]:
  p.set_viewport_size({'width':w,'height':h})
  p.emulate_media(color_scheme=theme,reduced_motion=motion)
  p.evaluate("document.querySelector('.devices').scrollTop=0")
  p.wait_for_timeout(200)
  for name,close in [('外观','关闭外观设置'),('版本与更新','关闭版本与更新'),('补齐离线原图','关闭弹层')]:
   measured+=open_close(name,close)
  # Actual update button triggers the jelly/pending toast; its translation
  # must stay local to the card, not the app root or nav.
  btn('版本与更新').tap()
  expect(btn('检查更新')).to_be_visible()
  before=geometry(h);p.evaluate('recordNav(350)')
  btn('检查更新').tap()
  expect(p.locator('.jelly-toast')).to_be_visible()
  measured+=unchanged(before)
  btn('关闭版本与更新').tap();expect(p.get_by_role('dialog')).to_have_count(0)
  print(f'PASS ordinary overlays, toast and scroll at {w}x{h}, {theme}/{motion}: nav top={before["top"]}, bottom={before["bottom"]}',flush=True)
 # Pairing modal should not wake IME by focusing the password input before a
 # real tap; then the exact native inset hides navigation before resize.
 p.set_viewport_size({'width':390,'height':844});p.emulate_media(reduced_motion='no-preference')
 p.evaluate('ime(0)')
 btn('管理配对').tap()
 field=p.get_by_label('配对码')
 expect(field).to_be_visible();expect(field).not_to_be_focused()
 geometry(844)
 field.tap();expect(field).to_be_focused()
 p.evaluate('recordNav(350);ime(1)')
 expect(nav).to_be_hidden()
 p.set_viewport_size({'width':390,'height':544})
 hidden(544)
 field.fill('abcd');expect(field).to_have_value('abcd')
 # Inset false can arrive before the last viewport-relayout frame. Never
 # reveal at the keyboard edge on that intermediate frame.
 p.evaluate('ime(0)')
 p.wait_for_timeout(100);expect(nav).to_be_hidden()
 p.set_viewport_size({'width':390,'height':844})
 expect(nav).to_be_visible();after=geometry(844)
 btn('关闭').tap();expect(p.get_by_role('dialog')).to_have_count(0)
 print('PASS native IME bottom inset: hidden during 844→544→844 resize; restored bottom',after['bottom'],flush=True)
 # Prompt editor with older WebView fallback, including gradual opening,
 # unchanged typing, viewport-only keyboard, and pinch zoom ignored.
 btn('提示词').tap();field=p.get_by_label('对话消息')
 expect(field).to_be_visible();p.evaluate('ime(-1)')
 field.tap();field.fill('输入法测试\n保留草稿')
 expect(field).to_be_focused()
 p.set_viewport_size({'width':390,'height':838})
 hidden(838)
 p.set_viewport_size({'width':390,'height':420})
 hidden(420)
 expect(field).to_have_value('输入法测试\n保留草稿')
 assert p.locator('.chat-composer').evaluate("e=>e.getBoundingClientRect().bottom<=innerHeight+1")
 p.set_viewport_size({'width':390,'height':844})
 expect(nav).to_be_visible();geometry(844)
 p.evaluate('simVisual(544)')
 hidden(544)
 expect(field).to_be_focused()
 p.evaluate('restoreVisual()')
 expect(nav).to_be_visible();geometry(844)
 p.evaluate('simVisual(544,1.25)')
 expect(nav).to_be_visible();geometry(844)
 p.evaluate('restoreVisual()')
 expect(field).to_have_value('输入法测试\n保留草稿')
 # A same-width split-window may genuinely remain shorter after the
 # editor loses focus. Old WebViews cannot identify native IME, so wait for
 # blur settling rather than leaving the bottom navigation hidden forever.
 p.set_viewport_size({'width':390,'height':400});hidden(400)
 field.evaluate('el=>el.blur()')
 p.wait_for_timeout(100);expect(nav).to_be_hidden()
 expect(nav).to_be_visible(timeout=1100);geometry(400)
 # Short split window and rotation must not be interpreted as keyboard
 # simply because dimensions changed, and the wide rail stays available.
 for w,h in [(390,380),(800,380),(320,640),(390,844)]:
  p.set_viewport_size({'width':w,'height':h});p.wait_for_timeout(140)
  geometry(h)
  # In very short windows the editor page itself is scrollable. The
  # composer stays reachable without scrolling the root or lifting nav.
  p.locator('.chat-page').evaluate("e=>e.scrollTop=e.scrollHeight")
  assert p.locator('.chat-composer').evaluate("e=>e.getBoundingClientRect().bottom<=document.querySelector('.pane.prompt-pane').getBoundingClientRect().bottom+1")
 btn('图库').tap();btn('提示词').tap()
 expect(field).to_have_value('输入法测试\n保留草稿')
 assert not errors,errors
 print(f'PASS {measured} sampled non-IME frames: navigation vertical displacement 0 px; older/visual viewport, zoom, rotation, draft and accessibility',flush=True)
 b.close()

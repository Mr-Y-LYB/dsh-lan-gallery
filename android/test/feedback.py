"""Touch traces through the packaged app, with an offline bridge and no external navigation."""
import os,re
from playwright.sync_api import sync_playwright,expect
from ui_fixture import mock,serve

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,executable_path=os.environ.get("CHROMIUM"))
    p=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN")
    p.set_default_timeout(6000)
    p.route("**/*",serve)
    p.add_init_script(mock+"""
    sessionStorage.paired=1;window.noSchedule=true;
    window.trace=[];window.dirty=[];
    function sample(label){
      const row=document.querySelector('.project');
      const held=document.querySelector('.lg-push');
      const s=row?getComputedStyle(row):{};
      const active=document.activeElement;
      const ring=document.documentElement.dataset.input==='touch' &&
        active?.matches('button,a,summary,[role=button]') && getComputedStyle(active).outlineStyle!=='none';
      const wave=row && getComputedStyle(row,'::after').animationName==='wave';
      const dirty=!!(held||ring||wave||s.backgroundImage?.startsWith('linear-gradient'));
      const entry=[label,!!held,!!ring,!!wave,s.backgroundImage||'-'];
      trace.push(entry);if(dirty)window.dirty.push(entry);
    }
    window.sample=sample;
    const send=Phone.send;
    let disconnected=true,miss=true,missImage=true;
    Phone.send=(id,path,data)=>{
      if(disconnected&&path==='/recent')return setTimeout(()=>reply(id,'',{items:[],saved:[],ready:[]}),5);
      if(disconnected&&['/list','/feed'].includes(path)){
        disconnected=false;return setTimeout(()=>reply(id,'模拟断线'),5);
      }
      if(missImage&&path.startsWith('/part/')){
        return setTimeout(()=>reply(id,'原图网络中断'),5);
      }
      window.resumeImage=()=>{missImage=false};
      if(miss&&path.startsWith('/j/')){
        miss=false;return setTimeout(()=>reply(id,'模拟参数读取失败'),5);
      }
      if(['/project','/releases','/storage/choose','/update/background','/protect'].includes(path))sample(path);
      send(id,path,data);
    };
    document.addEventListener('pointerup',()=>sample('up'),false);
    document.addEventListener('click',()=>sample('click'),true);
    window.framesAfter=()=>new Promise(resolve=>{
      let n=0;function tick(){sample('frame'+ ++n);if(n===5)resolve();else requestAnimationFrame(tick)}
      requestAnimationFrame(tick);
    });
    """)
    p.goto("https://gallery.invalid/index.html")
    session=p.context.new_cdp_session(p)
    def point(kind,at=None):
        session.send('Input.dispatchTouchEvent',dict(type=kind,touchPoints=[at] if at else []))
    # Contact-only sweep. Never dispatch click to destructive actions.
    def sweep(scope=".lg-root"):
        labels=p.evaluate("""scope=>{
          const tested=[];
          for(const el of document.querySelector(scope).querySelectorAll('button,a,[role=button],summary')){
            if(!el.offsetWidth||el.closest('[inert],[hidden]')||el.classList.contains('sheet-grip'))continue;
            const disabled=el.disabled||el.getAttribute('aria-disabled')==='true';
            const label=el.matches('.lg-cell')?'缩略图':(el.getAttribute('aria-label')||el.innerText).split('\\n')[0];
            const e={bubbles:true,isPrimary:true,pointerId:17,pointerType:'touch',button:0};
            el.dispatchEvent(new PointerEvent('pointerdown',e));
            if(el.classList.contains('lg-push')===disabled)throw Error('feedback state '+label);
            el.dispatchEvent(new PointerEvent('pointerup',e));
            if(el.classList.contains('lg-push')||el.style.getPropertyValue('--wave'))throw Error('retained '+label);
            tested.push((disabled?'disabled ':'')+label);
          }
          return [...new Set(tested)];
        }""",scope)
        print("CONTACT",",".join(labels))
    def tap(selector,hold=False):
        el=p.locator(selector).first
        el.scroll_into_view_if_needed()
        rect=el.bounding_box()
        at=dict(x=rect['x']+rect['width']*.51,y=rect['y']+rect['height']*.5)
        point("touchStart",at)
        if hold:
            p.wait_for_timeout(85)
            assert el.evaluate("el=>el.classList.contains('lg-push')")
        point("touchEnd")
        p.evaluate("framesAfter()")
    tap('button[aria-label="立即重试"]',True)
    p.locator('.lg-cell').first.wait_for()
    sweep()
    tap('nav button:nth-child(4)')
    p.wait_for_timeout(370)
    sweep()
    tap('.project',True)
    p.wait_for_function("calls.some(([path])=>path==='/project')")
    print("Project [event,pressed,touch outline,wave,background image]",p.evaluate("trace.slice(-9)"),flush=True)
    assert not p.evaluate("dirty"),p.evaluate("dirty.slice(0,5)")
    for event in ("pointercancel","lostpointercapture","blur","pagehide","visibilitychange","foreground","pageshow","scroll"):
        p.evaluate("""type=>{
          const b=document.querySelector('.project');
          b.dispatchEvent(new PointerEvent('pointerdown',{pointerId:2,isPrimary:true,bubbles:true}));
          if(!b.classList.contains('lg-push'))throw Error('no feedback');
          b.dispatchEvent(new Event(type,{bubbles:true}));sample(type);
        }""",event)
    # Implicit pointer capture keeps dispatching to the button even when the
    # user's finger slides away before the page scrolls or pointerup fires.
    for motion in ("no-preference","reduce"):
        p.emulate_media(reduced_motion=motion)
        p.evaluate("""()=>{
          const b=document.querySelector('.project'),box=b.getBoundingClientRect();
          const fire=(type,x)=>b.dispatchEvent(new PointerEvent(type,{pointerId:4,pointerType:'touch',
            isPrimary:true,bubbles:true,buttons:1,clientX:x,clientY:box.top+10}));
          fire('pointerdown',box.left+10);
          fire('pointermove',box.left+12);
          if(!b.classList.contains('lg-push'))throw Error('small movement cancelled feedback');
          fire('pointermove',box.right+24);
          if(b.classList.contains('lg-push')||b.style.getPropertyValue('--wave'))throw Error('stuck drag feedback');
          fire('pointercancel',box.right+24);
        }""")
    p.emulate_media(reduced_motion="no-preference")
    tap('.theme-row',True)
    expect(p.locator('.appearance')).to_be_visible()
    sweep('.appearance')
    p.evaluate('goBack()')
    expect(p.locator('.appearance')).to_have_count(0)
    tap('.updates-row')
    expect(p.locator('.updates')).to_be_visible()
    p.wait_for_timeout(340)
    sweep('.updates')
    # Hold the bridge response until two more taps hit an aria-disabled action.
    p.evaluate("""()=>{
        const old=Phone.send;
        window.pendingUpdates=[];
        Phone.send=(id,path,v)=>path==='/updates'?pendingUpdates.push(id):old(id,path,v);
        window.restoreUpdates=()=>{Phone.send=old;reply(pendingUpdates[0],"",{state:"current"})};
    }""")
    tap('.check-now')
    expect(p.locator('.check-now')).to_have_attribute('aria-disabled','true')
    sweep('.updates')
    for _ in range(2):tap('.check-now')
    assert p.evaluate('pendingUpdates.length')==1
    p.evaluate('restoreUpdates()')
    expect(p.locator('.check-now')).to_have_attribute('aria-disabled','false')
    tap('[aria-controls=updateOptions]')
    sweep('.updates')
    tap('.fix')
    p.evaluate('goBack()')
    expect(p.locator('.updates')).to_have_count(0)
    tap('nav button:first-child')
    p.wait_for_timeout(340)
    tap('button[aria-label="刷新"]')
    tap('.lg-cell')
    expect(p.locator('.lg-view')).to_be_visible()
    p.wait_for_timeout(320)
    p.locator('button[aria-label="重新载入图片"]').wait_for()
    p.evaluate("resumeImage()")
    tap('button[aria-label="重新载入图片"]')
    expect(p.locator('.lg-stage img')).to_have_attribute('alt',re.compile("原图"))
    sweep('.lg-view')
    tap('button[aria-label="生成参数"]')
    expect(p.locator('.lg-info')).to_be_visible()
    p.wait_for_timeout(320)
    tap('button[aria-label="重试参数"]',True)
    p.locator('.copy-prompt').wait_for()
    sweep('.lg-info')
    p.evaluate('goBack()')
    expect(p.locator('.lg-info')).to_have_count(0)
    p.wait_for_timeout(350)
    tap('button[aria-label="移到回收目录"]')
    expect(p.locator('[role=dialog]')).to_be_visible()
    sweep('[role=dialog]')
    p.get_by_role('button',name='取消',exact=True).tap()
    expect(p.locator('[role=dialog]')).to_have_count(0)
    tap('button[aria-label="返回图库"]')
    expect(p.locator('.lg-view')).to_have_count(0)
    for index in (2,3,4,1,4,2,1,4):
        p.locator("nav button").nth(index-1).tap()
    p.evaluate("framesAfter()")
    expect(p.locator('.project')).to_be_visible()
    tap('nav button:nth-child(2)')
    p.locator('.choices button').first.wait_for()
    sweep('.studio:not(.prompt-page)')
    tap('nav button:nth-child(3)')
    p.wait_for_timeout(370)
    sweep('.prompt-page')
    tap('nav button:nth-child(4)')
    p.wait_for_timeout(350)
    tap('button[aria-label="同步图库"]')
    tap('button[aria-label="管理配对"]')
    expect(p.locator('.lg-dialog')).to_be_visible()
    sweep('.lg-dialog')
    p.evaluate('goBack()')
    expect(p.locator('.lg-dialog')).to_have_count(0)
    p.emulate_media(reduced_motion="reduce")
    tap('.project',True)
    assert not p.evaluate("dirty.length"),p.evaluate("dirty.slice(0,5)")
    p.keyboard.press('Shift+Tab')
    assert p.evaluate("document.activeElement.matches('button')&&getComputedStyle(document.activeElement).outlineStyle==='solid'")
    assert p.evaluate("calls.filter(([x])=>x==='/project').length===2")
    print("PASS touch release, browser handoff, cancellation, re-entry, rapid navigation, theme, check/retry, viewer, reduced motion and keyboard. Samples:",p.evaluate("trace.length"))
    browser.close()

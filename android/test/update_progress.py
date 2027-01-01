"""Verify the launch-time offer shows byte-driven progress in both themes."""
from playwright.sync_api import sync_playwright, expect
from ui_fixture import mock,serve
import os
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM"),headless=True)
 for theme in ("light","dark"):
  p=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,locale="zh-CN",color_scheme=theme)
  p.route("**/*",serve)
  p.add_init_script(mock+"\nwindow.updateMode='new';window.authorized=true;window.mockTransfer=true;")
  p.goto("https://gallery.invalid/index.html")
  expect(p.get_by_role("heading",name="发现新版本")).to_be_visible()
  p.get_by_role("button",name="立即更新").click()
  p.wait_for_function("typeof window.nextTransfer==='function'")
  p.evaluate("window.nextTransfer()")
  expect(p.get_by_role("progressbar",name="安装包下载进度")).to_have_attribute("value","35")
  expect(p.locator(".transfer-line")).to_contain_text("加速镜像")
  p.evaluate("window.updateMode='current';window.dispatchEvent(new Event('foreground'))")
  p.wait_for_timeout(250)
  assert p.get_by_role("progressbar",name="安装包下载进度").is_visible(),"foreground discarded the accepted download"
  assert p.evaluate("calls.filter(([path])=>path==='/updates').length===1")
  p.screenshot(path=f"build/update-offer-progress-{theme}.png")
  p.evaluate("window.nextTransfer()")
  expect(p.get_by_role("progressbar",name="安装包下载进度")).to_have_attribute("value","0")
  expect(p.locator(".transfer-line")).to_contain_text("GitHub 官方源")
  p.evaluate("window.nextTransfer()")
  expect(p.get_by_role("progressbar",name="安装包下载进度")).to_have_attribute("value","85")
  expect(p.locator(".transfer-line")).to_contain_text("GitHub 官方源")
  p.evaluate("window.nextTransfer()")
  expect(p.locator(".transfer-line")).to_contain_text("正在校验")
  p.evaluate("window.nextTransfer()")
  expect(p.get_by_text("请在系统中确认安装")).to_be_visible()
  p.evaluate("window.dispatchEvent(new Event('foreground'))")
  p.wait_for_function("calls.filter(([path])=>path==='/updates').length===2")
  p.close()
 print("PASS launch offer download progress, fallback, verification, both themes")
 b.close()

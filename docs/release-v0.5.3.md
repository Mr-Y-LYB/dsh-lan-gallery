# Dshgallery v0.5.3

> 发布草稿 · 尚未发布。当前可安装版本为 [v0.5.2](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-50200)。以下是下一版拟展示的内容。

- 修复生图结果无法保存原图。只有图片详情、全屏看图和参数面板限制截屏与录屏，反馈前请遮挡配对码等隐私信息。
- 新增排队状态、节点进度和当前阶段估时，断线重连时继续查询原任务。保留工作流切换动画。
- 换上折纸山景图标，适配圆形、圆角方形和 Android 单色主题。
- 长提示词支持加密分片、上传进度和中断重试。正负提示词可以分别编辑，留空保留模板。
- 升级手机和[电脑进度与长提示词扩展](https://github.com/Mr-Y-LYB/dsh-lan-gallery/blob/fd3ab04d9239372657a78601a600765cf9025800/WORKFLOWS.md)后，单个 UTF-8 JSON 任务最多 1 MiB，包含工作流、种子等信息。

<p align="center">
  <img src="images/mark.svg" width="28%" alt="折纸山景启动图标">
  <img src="images/discover.png" width="34%" alt="生图页深色界面和正负提示词">
  <img src="images/progress.png" width="32%" alt="生图当前节点进度和合成的阶段估时">
</p>

## 安装与核验

已安装正式版时，直接更新并保留配对。旧试装版用户请保留原应用，首次安装正式版后重新配对。Android 10 及以上可用。

电脑端按需[下载固定版本的扩展源码包](https://github.com/Mr-Y-LYB/dsh-lan-gallery/archive/fd3ab04d9239372657a78601a600765cf9025800.zip)。解压后按[安装和还原指南](https://github.com/Mr-Y-LYB/dsh-lan-gallery/blob/fd3ab04d9239372657a78601a600765cf9025800/WORKFLOWS.md)运行 tools/setup-workflows.cmd，勿用整个源码目录覆盖现有插件。此扩展不改变插件市场版本。

正式发布后，在本页 Assets 下载 APK 和对应的 .sha256 文件，在同一目录执行以下命令核对整包。

~~~sh
sha256sum -c DSH-Gallery-50300.apk.sha256
~~~

正式签名证书 SHA-256 为 `648bb80e18d3a07da6873abe88086b79202ffa8669cc06931bc000a4970f510d`。每次构建的文件摘要以该次发布的校验文件为准。

---

维护者核对项（发布前移除此段及开头草稿提示）

- 保留标签 `android-50300`、标题 `Dshgallery v0.5.3` 和资产 `DSH-Gallery-50300.apk`、`DSH-Gallery-50300.apk.sha256`。不要给旧版标签更换资产。
- 手机升级器读取普通正式 Release 列表。保留简短纯文本摘要在最前面，优先沿用 android/releases/50300.md。预览图发布时改用锁定提交的绝对地址，并核对下载包 SHA-256、证书和包名。
- 此稿供确认展示样式，未接入自动发布流程。新版本发布后再更新首页正式下载入口及徽章。

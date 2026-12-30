# Dshgallery v0.5.3

- 修复部分离线原图在电脑关机后重进图库时白屏。缺少缩略图时从已认证的本地原图重建。
- 修复跳转外链、返回和连续点击时的按压残影，保留工作流切换动效。
- 修复生图结果无法保存原图。只有图片详情、全屏看图和参数面板限制截屏与录屏，反馈前请遮挡配对码等隐私信息。
- 新增排队状态、节点进度和当前阶段估时，断线重连时继续查询原任务。保留工作流切换动画。
- 换上折纸山景图标，适配圆形、圆角方形和 Android 单色主题。
- 长提示词支持加密分片、上传进度和中断重试。正负提示词可以分别编辑，留空保留模板。
- 升级手机和[电脑图库完整插件](plugin.md)后，单个 UTF-8 JSON 任务最多 1 MiB，包含工作流、种子等信息。

<p align="center">
  <img src="images/mark.svg" width="28%" alt="折纸山景启动图标">
  <img src="images/discover.png" width="34%" alt="生图页深色界面和正负提示词">
  <img src="images/progress.png" width="32%" alt="生图当前节点进度和合成的阶段估时">
</p>

## 安装与核验

已安装正式版时，直接更新并保留配对。旧试装版用户请保留原应用，首次安装正式版后重新配对。Android 10 及以上可用。

在电脑端使用[原索引](https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json)升级「电脑图库」。0.5.3 已整合工作流发现、传输优化和生图进度，无需额外补丁。目录链接或手动预览版请先阅读[迁移与回滚指南](plugin.md#备份迁移与回滚)。

在 [v0.5.3 发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-50300)下载 APK 和对应的 .sha256 文件，在同一目录执行以下命令核对整包。

~~~sh
sha256sum -c DSH-Gallery-50300.apk.sha256
~~~

正式签名证书 SHA-256 为 `648bb80e18d3a07da6873abe88086b79202ffa8669cc06931bc000a4970f510d`。每次构建的文件摘要以该次发布的校验文件为准。

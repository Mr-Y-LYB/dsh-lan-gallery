<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.svg">
    <img src="docs/images/hero.svg" width="100%" alt="Dshgallery · 电脑里的作品，随身看">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-70300"><img src="https://img.shields.io/badge/Android-v0.7.3-116D66?style=flat&amp;logo=android&amp;logoColor=white" alt="Android v0.7.3"></a>
  <a href="android/AndroidManifest.xml"><img src="https://img.shields.io/badge/Android-10%2B-0768B3" alt="Android 10 及以上"></a>
  <a href="index.json"><img src="https://img.shields.io/badge/DSH-v0.7.3-0768B3" alt="DSH 插件 v0.7.3"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Mr-Y-LYB/dsh-lan-gallery?label=License&amp;color=116D66" alt="MIT 许可证"></a>
</p>

<p align="center">手机图库、离线原图、电脑 DSH 远控与 ComfyUI 生图。</p>
<p align="center">
  <a href="https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-70300/DSH-Gallery-70300.apk"><b>下载 Android APK</b></a> ·
  <a href="https://cdn.jsdelivr.net/gh/Mr-Y-LYB/dsh-lan-gallery@android-mirror/DSH-Gallery-70300.apk"><b>CDN 备用下载</b></a> ·
  <a href="https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-70300/DSH-Gallery-70300.apk.sha256">SHA-256</a><br>
  <a href="https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json">DSH 插件索引</a> · <a href="#开始使用">开始使用</a> · <a href="#本次更新">本次更新</a>
</p>

## 界面预览

<p align="center">
  <a href="docs/images/gallery-072.png"><img width="29%" src="docs/images/gallery-072.png" alt="图库，原图与离线缓存状态"></a>
  <a href="docs/images/offline-batch-073.png"><img width="29%" src="docs/images/offline-batch-073.png" alt="离线原图批量补齐及暂停与恢复"></a>
  <a href="docs/images/remote-chat-073.png"><img width="29%" src="docs/images/remote-chat-073.png" alt="电脑 DSH 图文发送进度"></a>
</p>

<details>
<summary>查看发送、图片打开、批量缓存动效及电脑配对</summary>
<p align="center">
  <a href="docs/images/chat-send-073.gif"><img width="29%" src="docs/images/chat-send-073.gif" alt="图文发送即时清空与上传确认动效"></a>
  <a href="docs/images/gallery-open-072.gif"><img width="29%" src="docs/images/gallery-open-072.gif" alt="从图库缩略图进入原图查看器的动效"></a>
  <a href="docs/images/offline-batch-073.gif"><img width="29%" src="docs/images/offline-batch-073.gif" alt="离线补齐操作和进度动效"></a>
</p>
<p align="center"><a href="docs/images/desktop-pair-072.png"><img width="80%" src="docs/images/desktop-pair-072.png" alt="电脑端图库配对与手机 DSH 设备信任"></a></p>
</details>

预览采用实际应用界面与合成测试数据；图库打开和电脑配对界面沿用 v0.7.2，图文发送和离线补齐更新至 v0.7.3。不含个人图片、对话、配对码或密钥。

## 本次更新

**v0.7.3 · Android / 电脑插件**

- 图文发送立即清空输入框，独立展示发送进度与电脑确认；未确认时保留草稿，不重复提交。
- 双端协商参考图加密分片从 8 KiB 提升到 128 KiB，与旧版兼容。
- 离线补齐自动为手动查看、发送等操作让路，显示本批校验字节数和速度。
- 固定底部导航；普通弹层不抬升导航，键盘遮挡时收起。原配对、离线缓存及电脑 DSH 原生工作流不变。

[完整更新说明](android/releases/70300.md) · [正式发布](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-70300) · [测试与签名验证](docs/cloud-stability-073-candidate.md)

## 开始使用

### 1 · 安装

- **手机**：Android 10 及以上，安装上方独立 APK，无需 DSH Go。已有原签名版本可直接覆盖升级，保留配对、配置和仍存在的缓存，无需卸载。应用内「设备 → 版本与更新」可检查更新；更新清单暂不可达时，可下载经校验的 APK 覆盖安装。
- **电脑**：DeepSeek Harness 打开「插件 → 发现」，添加以下索引，安装「电脑图库」。已有插件可直接更新；手工预览包或目录链接请先阅读[迁移与回滚](docs/plugin.md#备份迁移与回滚)。推荐双端同步升级。[固定源码包](https://github.com/Mr-Y-LYB/dsh-lan-gallery/archive/9731317233f9656f156e03c181bf34dd028be937.zip)

```text
https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json
```

DSH Go 可在插件发现页面添加同一索引使用其图库和生图面板；其原生缓存机制不同于独立 Android 应用。

### 2 · 配对图库

电脑端进入「电脑图库」，点击锁图标启用跨网、生成配对码。手机「图库 → 配对电脑」输入电脑显示的 32 位配对码。等待同步后即可看图、保存、查看参数。

配对码仅自己保管；可在电脑端停用跨网、撤销旧码。无需公开 ComfyUI 8188 端口。

### 3 · 远控电脑 DSH（可选）

手机「提示词 → 电脑 DSH」发起远控请求；电脑「手机 DSH 远控授权」核对手机指纹并确认信任。图库配对不自动授予会话访问权限。

手机可以浏览原生会话、继续已有历史、创建空白会话或原生分支、选择实际提供的模型、工作区与 Agent 预设。电脑端可撤销设备授权；切换会话不停止已有任务。需要支持原生 Gateway 与设备授权的 DSH 版本（运行库 0.4.0-rc.2 已验证）。工具、审批、插件与模型执行仍由电脑管理，独立生图不干预远控会话。

[完整远控指南](docs/chat.md)

## 功能说明

| 功能 | 操作 | 说明 |
|:--|:--|:--|
| 图库与原图 | 图库、详情页 | 拖动查看参数，放大、切换、导出；只报告已知原图数据。 |
| 离线补齐 | 设备 → 补齐离线原图 | 当前已认证图库的缺失原图，前台手动下载；当前操作优先，按实际校验字节显示进度。电脑在线、网络和可用空间足够时继续；计费网络须许可。 |
| 独立生图 | 生图 | 使用电脑明确授权的本机 ComfyUI 模板；正负提示词、基础尺寸、任务进度。单任务 JSON 上限 1 MiB，工作流支持范围由电脑决定。 |
| API 直连 | 提示词 → API 直连 | 多轮图文和快速优化；支持 OpenAI Chat Completions 兼容 HTTPS API、模型与可选规则文件。密钥加密保存，视觉输入需要匹配模型，可能产生服务商费用。 |

**离线提醒：** 已认证完整原图可在电脑离线时查看；待校验、未索引或隔离旧缓存不代表已经恢复。若数量异常，请先保留应用和原配对，不要先卸载、清数据或重配。物理缺失的缓存不能靠升级还原。显式解除或更换配对仍会进行隐私清理；另行导出的文件独立保留。关闭 VPN 后是否能联网取决于现有 HTTPS 服务的可达性；电脑工作流及 GPU 速度不变。

## 文档与支持

- [Android 使用、构建与测试](android/README.md) · [电脑插件安装、图片目录及工作流](docs/plugin.md) · [DSH 原生连接与权限](docs/chat.md)
- [当前版本测试记录](docs/cloud-stability-073-candidate.md) · [维护者签名与发布](android/ci/README.md) · [Github Issues 反馈](https://github.com/Mr-Y-LYB/dsh-lan-gallery/issues)
- [全部正式版本](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases) · [历史更新说明](android/releases/) · [历史 README 与旧预览](https://github.com/Mr-Y-LYB/dsh-lan-gallery/blob/19fbb167ce52fb03b38e7154df04152163eba0ee/README.md)
- [MIT 许可证](LICENSE) · [功能图标许可](android/assets/Kubai-Icons.LICENSE)

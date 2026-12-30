<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.svg">
    <img src="docs/images/hero.svg" width="100%" alt="Dshgallery · 电脑里的作品，随身看">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-50200"><img src="https://img.shields.io/badge/Android-v0.5.2-116D66?style=flat&amp;logo=android&amp;logoColor=white&amp;labelColor=193748" alt="Android 正式版 v0.5.2"></a>
  <a href="android/AndroidManifest.xml"><img src="https://img.shields.io/badge/Android-10%2B-0768B3?style=flat&amp;labelColor=193748" alt="最低 Android 10"></a>
  <a href="https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json"><img src="https://img.shields.io/github/package-json/v/Mr-Y-LYB/dsh-lan-gallery/main?label=DSH&amp;color=0768B3&amp;labelColor=193748" alt="DSH 插件 v0.5.1"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Mr-Y-LYB/dsh-lan-gallery?label=License&amp;color=116D66&amp;labelColor=193748" alt="MIT 许可证"></a>
  <a href="https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/workflows/android.yml"><img src="https://img.shields.io/github/actions/workflow/status/Mr-Y-LYB/dsh-lan-gallery/android.yml?branch=main&amp;label=Android%20CI&amp;labelColor=193748" alt="Android 主分支构建状态"></a>
</p>

<p align="center"><b>在手机上浏览电脑图库、离线保存原图，也可以把提示词交给电脑上的 ComfyUI 生图。</b></p>

<p align="center">
  <a href="https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-50200/DSH-Gallery-50200.apk"><b>下载 Android 正式版</b></a>　·　
  <a href="https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json"><b>获取 DSH 插件索引</b></a><br>
  <a href="#首次配对">首次配对</a>　·　
  <a href="#文档">文档</a>
</p>

## 选对安装入口

**手机独立应用 · v0.5.2**<br>
Android 10 及以上可[直接下载 APK](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-50200/DSH-Gallery-50200.apk)。安装 Dshgallery 后打开「图库」，无需安装 DSH Go。首次从试装版转到正式版时，保留旧应用及其离线文件，在新应用中重新配对。后续版本在「设备 → 版本与更新」检查，系统要求确认时按提示安装。

[正式发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-50200) · [APK 校验文件](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-50200/DSH-Gallery-50200.apk.sha256) · [Android 使用说明](android/README.md)

**电脑端与 DSH Go 插件 · v0.5.1**<br>
电脑需要运行 DeepSeek Harness 和「电脑图库」插件。已有兼容的电脑插件可以继续用。想在 DSH Go 里使用生图面板、图库和会话工具，也可以在它的网页界面打开「插件 → 发现」，添加以下自定义索引。插件与独立应用分别更新，版本号无需相同。

~~~text
https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json
~~~

[插件安装说明](docs/plugin.md#安装和升级) · [查看索引](https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json) · [下载索引锁定的插件源码](https://github.com/Mr-Y-LYB/dsh-lan-gallery/archive/f3d3050eab552caa538cac41d867e85de8638fe5.zip)

## 首次配对

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/pair-still.svg">
    <img src="docs/images/pair.svg" alt="电脑通过加密通道把图片发送到已配对手机" width="460">
  </picture>
</p>

1. 电脑打开「电脑图库」，点击右上角的锁，选择「启用跨网并生成配对码」。等到「跨网已就绪」。
2. 手机打开 Dshgallery，在「图库」中间点击「配对电脑」，输入电脑显示的 32 位配对码。
3. 首次同步后点图查看。滑动切换、双指放大，拖动参数栏查看提示词与模型。保存原图后，即使电脑离线也可以查看已导出的文件。

> 请保管好配对码。持有者可以查看和移走原图，也能使用已授权的生图工作流。电脑上的锁可以停用跨网并撤销旧码。请勿分享配置文件或将 ComfyUI 的 8188 端口公开。

## 应用预览

<p align="center">
  <a href="docs/images/grid.png"><img width="31%" src="docs/images/grid.png" alt="图库，按日期排列的合成山景缩略图"></a>
  <a href="docs/images/viewer.png"><img width="31%" src="docs/images/viewer.png" alt="看图页，可拖动的提示词和生成参数面板"></a>
  <a href="docs/images/discover.png"><img width="31%" src="docs/images/discover.png" alt="候选版生图页，选择工作流并编辑正负提示词"></a>
</p>

[图库](docs/images/grid.png) · [图片参数](docs/images/viewer.png) · [生图预览](docs/images/discover.png) · [节点进度预览](docs/images/progress.png) · [静态连接示意图](docs/images/pair-still.svg)

前两张来自 v0.5.2，第三张和页首折纸山景图标展示 v0.5.3 候选设计。截图使用应用实际浏览器界面和合成数据，点图可看大图。

## 用电脑生图

电脑保持开机、联网，启动本机 ComfyUI，将信任的模板加入 [工作流配置](docs/plugin.md#电脑生图设置)。手机只发送你确认提交的任务，模型和算力都在电脑上。无需生图时可跳过此步骤。

- **手动选择**　v0.5.2 配合原插件可选择已配置的预设。旧插件另有 1600 字提示词限制。
- **自动发现**　安装[工作流发现扩展](https://github.com/Mr-Y-LYB/dsh-lan-gallery/blob/b3c48488808947e3b3b4172017d5e85f9a3fe50d/WORKFLOWS.md)后，手机可以刷新电脑明确授权的模板列表。应用不会遍历电脑磁盘。
- **长提示词和进度测试**　仅 [v0.5.3 候选源码](https://github.com/Mr-Y-LYB/dsh-lan-gallery/tree/android/v0.5.3-long-prompts) 与[配套电脑扩展](https://github.com/Mr-Y-LYB/dsh-lan-gallery/blob/fd3ab04d9239372657a78601a600765cf9025800/WORKFLOWS.md)组合支持。单个任务序列化后最多 1 MiB，每个加密包仍不超过 12 KiB。仅安装电脑扩展无法解除手机 v0.5.2 的限制。
- **查看进度**　配套扩展通过本机 ComfyUI 事件报告当前节点步数，数据足够时估算本阶段剩余时间。建议使用 Node.js 22.4 及以上。没有事件时仍可查看任务状态。

## 文档

- [图片目录与 Python 环境](docs/plugin.md#图片来源) · [连接、隐私与排错](docs/plugin.md#连接与隐私)
- [Android 构建与测试](android/README.md) · [维护者签名与发布](android/ci/README.md)
- [插件兼容说明](docs/plugin.md) · [下一版发布说明草稿](docs/release-v0.5.3.md) · [MIT 许可证](LICENSE)

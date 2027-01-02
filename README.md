<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.svg">
    <img src="docs/images/hero.svg" width="100%" alt="Dshgallery · 电脑里的作品，随身看">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-70100"><img src="https://img.shields.io/badge/Android-v0.7.1-116D66?style=flat&amp;logo=android&amp;logoColor=white&amp;labelColor=193748" alt="Android 正式版 v0.7.1"></a>
  <a href="android/AndroidManifest.xml"><img src="https://img.shields.io/badge/Android-10%2B-0768B3?style=flat&amp;labelColor=193748" alt="最低 Android 10"></a>
  <a href="https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json"><img src="https://img.shields.io/badge/DSH-v0.7.1-0768B3?labelColor=193748" alt="DSH 插件 v0.7.1"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Mr-Y-LYB/dsh-lan-gallery?label=License&amp;color=116D66&amp;labelColor=193748" alt="MIT 许可证"></a>
  <a href="https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/workflows/android.yml"><img src="https://img.shields.io/github/actions/workflow/status/Mr-Y-LYB/dsh-lan-gallery/android.yml?branch=main&amp;label=Android%20CI&amp;labelColor=193748" alt="Android 主分支构建状态"></a>
</p>

<p align="center"><b>在手机上浏览电脑图库、离线保存原图、AI 优化提示词，并交给电脑上的 ComfyUI 生图。</b></p>

<p align="center">
  <a href="https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-70100/DSH-Gallery-70100.apk"><b>下载 Android 正式版</b></a>　·　
  <a href="https://cdn.jsdelivr.net/gh/Mr-Y-LYB/dsh-lan-gallery@android-mirror/DSH-Gallery-70100.apk"><b>CDN 加速下载</b></a>　·　
  <a href="https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json"><b>获取 DSH 插件索引</b></a><br>
  <a href="#首次配对">首次配对</a>　·　
  <a href="#文档">文档</a>
</p>

## v0.7.2 候选说明（尚未正式发布）

这一候选改进手机离线缓存保全：目录列表误空/缺项、图片版本实变或历史索引无法核验时保留加密数据，避免不经确认地清理旧图。只有图片身份和加密缓存均通过核验才恢复到当前图库；未索引、待核验或失效的旧图分开统计。已经物理缺失的密文不能凭软件更新恢复，导出文件和电脑原图仍独立保留。遇到异常请勿先卸载、清数据或解除配对。

候选还新增用户主动发起的前台批量离线缓存（可暂停、恢复或取消；核对原图身份、网络和剩余空间，计费网络须另行允许），不默认后台下载；该功能需要独立回归。另优化离线缩略图、独立生图首个任务状态与前后台查询，及已认证 HTTPS 线路的非阻塞续期。电脑 DSH 的原生会话、审批、工作流与 GPU 计算不变。本候选还需通过真实 Android 11/15 从 70100 同签覆盖安装的门禁，才进入原签名发布。下方正式下载链接和插件索引暂保持已发布的 v0.7.1。详见[候选验收计划](docs/cloud-stability-072.md)。

## 选对安装入口

**手机独立应用 · v0.7.1**<br>
Android 10 及以上可[直接下载 APK](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-70100/DSH-Gallery-70100.apk)。安装 Dshgallery 后打开「图库」，无需安装 DSH Go。已有原签名正式版可覆盖升级，保留原配对、配置及离线原图；旧的独立试装包则需首次配对。后续版本在「设备 → 版本与更新」检查，v0.5.3.1 起可直接点击「立即更新」，按系统提示确认安装，无需启用自动安装或通知。若旧版内置升级受限，下载上述正式 APK 覆盖安装即可，无需卸载或清除数据。

[正式发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-70100) · [APK 校验文件](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-70100/DSH-Gallery-70100.apk.sha256) · [CDN 备用下载](https://cdn.jsdelivr.net/gh/Mr-Y-LYB/dsh-lan-gallery@android-mirror/DSH-Gallery-70100.apk) · [Android 使用说明](android/README.md)

若备用 CDN 的更新清单暂时仍显示旧版，可改用 GitHub 检查或直接下载上方已校验的正式 APK 覆盖安装；不必卸载。详见[验收记录](docs/cloud-stability-071.md)。

**电脑端与 DSH Go 插件 · v0.7.1**<br>
电脑需要运行 DeepSeek Harness 和「电脑图库」插件。已安装的兼容插件仍能看图。要使用手机的「电脑 DSH」会话联动，请将电脑插件更新到 v0.7.1，并使用具备原生 Gateway、会话控制和设备访问控制接口的 DSH 版本（已在 0.4.0-rc.2 实际运行库验证；缺少接口的版本不开放设备级远控）。原工作流发现、长提示词、进度和基础分辨率控制继续保留。使用目录链接或手工预览版时，请先看[迁移和回滚](docs/plugin.md#备份迁移与回滚)。想在 DSH Go 里使用生图面板和图库，也可以在它的网页界面打开「插件 → 发现」，添加以下自定义索引。插件与独立应用分别更新，版本号无需相同。

~~~text
https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json
~~~

[插件安装说明](docs/plugin.md#安装和升级) · [查看索引](https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json) · [下载索引锁定的插件源码](https://github.com/Mr-Y-LYB/dsh-lan-gallery/archive/dc318956ce5e5e858547d9311d11a56f9444afac.zip)

## 本次更新 · Android / 电脑插件 v0.7.1

- 对齐电脑 DSH 的普通会话目录：未选择、未运行且只有配置的空白会话不再显示，当前空白会话和已有历史保留；改进会话名称回退，不删除任何原生记录。
- 优化顶部会话、新建、模型三个入口的按压反馈与响应；读取中的状态局部显示，避免整组按钮出现卡住的按压残影。
- 图库图片从实际缩略图位置自然进入查看器，尊重系统减少动效设置，并继续保护原图查看页面。
- 保留 v0.7.0 的设备授权、原生模型与历史、原工作流和审批；不修改电脑 DSH 数据或原图。

[完整更新记录](android/releases/70100.md) · [正式发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-70100) · [验证记录](docs/cloud-stability-071.md)

## 上一版 · Android / 电脑插件 v0.7.0

- 电脑图库配对后，在电脑核对手机显示的设备指纹并授予单独的设备级远控权限。授权可跨 Harness 重启恢复，撤销信任、重新配对后不会沿用旧授权。原单会话授权不会自动扩大。
- 手机自主查看和选择电脑原生普通会话，区分命名、空白、运行中与历史会话；可按原生接口新建空白会话、选择模型或原生分支。只展示电脑返回的可用项。
- 切换会话不停止电脑任务，各会话回复、结果、草稿及回执分别维护。未收到回执不自动重提；权限审批仍在电脑处理。
- 独立生图、图库与 API 直连继续保留。不注入电脑 DSH 生图工具，不改原生工作流、权限和模型默认设置。

[完整更新记录](android/releases/70000.md) · [正式发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-70000) · [设备远控指南](docs/chat.md) · [验证记录](docs/cloud-stability-070.md)

## 历史版本 · Android / 电脑插件 v0.6.6

- 手动检查更新会在未发现新版时核对原始清单。慢启动检查不会覆盖手动结果，返回应用后继续显示下载进度。
- 电脑 DSH 区分电脑不可达、在线待授权和已授权。断线后继续同一会话，未收到回执时不会自动重发。撤销授权后隐藏旧结果。原生模型、工具、权限和工作流仍由电脑管理。
- 手机和电脑插件共同核对文件版本。离线仍可查看原图，联网确认替换后会关闭旧预览并拦截排队的旧操作。首次同步旧缓存可能需要重新加载，请同步更新两端。
- 改进长草稿输入、生成参数复制、按压反馈及自动安装选项的无障碍操作。独立生图继续保留。

[完整更新记录](android/releases/60600.md) · [正式发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-60600) · [验证记录](docs/cloud-stability-066.md)

## 历史版本 · Android / 电脑插件 v0.6.5

- 已正常生成结束的历史任务，在原图删除、移动或替换后，自动停止等待，不再显示成仍在执行的生图任务，不会重复提交。
- 结果页默认收纳全部失效的任务组，可随时展开或隐藏；同一批次其他可用图片正常保留，原图、任务账本和会话历史不被删除。
- 延续 v0.6.4 的纯远控，电脑 DSH 的原生插件、模型、工作流、渠道和权限仍由电脑管理，独立生图不受影响。

[完整更新记录](android/releases/60500.md) · [正式发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-60500)

## 历史版本 · Android / 电脑插件 v0.6.4

- **真正的电脑 DSH 纯远控**：原样中继文字及参考图，不注册 Dshgallery Agent 生图工具，不替 DSH 改变工具、模型、渠道、预设和权限。手机同步原生可见回复、工具状态及已明确交付且在图库中的图片。旧任务仅只读恢复。
- 支持以原生分支继承已完成的上下文，或创建空会话，保留工作目录、Agent 预设和模型。
- 修复长任务用户消息关联、微信输入法重进，以及旧版 Android WebView 离线图库白屏。
- 独立生图页的静态输出前缀加入任务唯一标记，避免删除旧图片后重复文件名引起 ComfyUI 旧预览；原工作流文件和 DSH 原生生图不变。
- 正式 APK 内部版本为 60401，可在 v0.6.4 原签名测试包上覆盖更新，保留数据。电脑插件建议同步更新。

[完整更新记录](android/releases/60401.md) · [正式发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-60401)

## 历史版本 · Android / 电脑插件 v0.6.3

- 手机经电脑明确授权后可新建真实 DSH 会话、选择电脑已配置的模型（按提供方分组）；旧会话与原生工具审批保留。
- 「生图结果」同时显示电脑会话实际交付、已在图库索引中的图片，不只统计插件自有生图任务。
- 优化电脑图库连接与授权弹窗，设备状态、会话选择与额外权限分组，配对码可随时隐藏。
- 比较官方与备用更新清单，避免缓存旧版本误判；授权自动安装延后至应用退出前台。
[完整更新记录](android/releases/60300.md) · [正式发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-60300)

## 历史版本 · Android / 电脑插件 v0.6.2

- 修复多保存节点导致部分历史图片的生成参数与完整提示词缺失；按唯一的实际输出路径识别对应采样阶段。
- 兼容可确认的图像缩放、放大、重新编码链及旧输出中的非有限数值；仅在内嵌图能验证时恢复旧任务记录。
- 手机「电脑 DSH」新增独立「生图结果」栏目，集中展示任务进度与图片，聊天不再堆图；保留草稿、原图自动入图库。精简预览加载反馈，统一生图页采样参数卡片和清空按钮间距。
- 不修改原图、不猜测未知数据。手机与电脑插件建议同步更新到 v0.6.2。

[完整更新记录](android/releases/60200.md) · [正式发布页](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-60200)

<p align="center"><a href="docs/images/chat-results-062.png"><img width="72%" src="docs/images/chat-results-062.png" alt="对话与独立生图结果（合成图片示意）"></a></p>

## 历史版本 · Android / 电脑插件 v0.6.1

- 手机「电脑 DSH」原样发送到已授权的电脑会话，使用原生工具、上下文与审批；不改写草稿或强制切换生图方式。
- 可选的 Dshgallery 本机工具支持 2–8 张显式批量任务，核验已配置工作流的模型、有效 LoRA、采样参数（未知项目不猜测）；已受理任务按原编号查询。
- 图库按当前原图解析完整正负向提示词、PNG/WebP 生成参数与 LoRA；聊天工具过程可折叠，授权任务同步真实进度和预览。
- 优化微信输入法和短屏聊天，保留 API 直连、独立生图页、离线图库及原权限。

手机显示版本 v0.6.1；正式 APK 内部版本号高于前一轮签名测试包，支持原签名覆盖升级。参见[对话工作台指南](docs/chat.md)和[更新记录](android/releases/60101.md)。

<p align="center"><a href="docs/images/chat-batch-061.png"><img width="38%" src="docs/images/chat-batch-061.png" alt="电脑会话与可选批量任务结果分组（合成数据示意）"></a></p>

## 之前的更新 · Android / 电脑插件 v0.6.0

- **API 直连**：手机无需电脑即可多轮图文聊天、流式接收回复，历史加密保存。
- **电脑 DSH**：手机可继续电脑明确授权的真实会话，原有兼容插件与权限审批由 DSH 管理。必须保持电脑在线。
- **新聊天界面**：双方尖尾消息气泡、发送果冻回弹、弹性引擎切换、自增长输入区、深浅色底部弹层；复制、编辑与用于生图。功能图标采用统一的双色线性设计。
- **连接诊断**：区分 HTTP 401/403/402/404，密钥已保存不回显，可测试当前填写的配置。
- 保留原图库、生图、保存位置、离线原图缓存与单次快速优化；手机不内置通用 DSH 插件安装器。

<p align="center"><a href="docs/images/chat-workbench-060.png"><img width="70%" src="docs/images/chat-workbench-060.png" alt="v0.6.0 对话工作台浅色和深色实际界面（合成示例）"></a></p>

[完整对话工作台指南](docs/chat.md) · [v0.6.0 发布说明](android/releases/60000.md) · [功能图标许可](android/assets/Kubai-Icons.LICENSE)

### 上一版 · Android v0.5.5 / 插件 v0.5.4

<p align="center">
  <a href="docs/images/generate-resolution-055.png"><img width="42%" src="docs/images/generate-resolution-055.png" alt="紧凑生图页，折叠分辨率与负面提示词"></a>
  <a href="docs/images/update-progress-055.png"><img width="42%" src="docs/images/update-progress-055.png" alt="更新下载弹层，显示实际字节进度与当前源"></a>
</p>

- 生图页支持电脑授权工作流的基础分辨率编辑、常用画幅、正向提示词一键清空；负面提示词默认折叠。
- 更新弹窗显示下载进度、大小与速度；备用镜像不通、速度过慢或校验失败时重新选择 GitHub 官方源。CDN 与正式 APK 的 SHA-256 和签名一致；各地网络实际速度和可达性有所不同。
- 修复 Android 14 及以上后台联网任务注册失败；重试显示独立状态与失败原因。
- 提示词页只保留右上角 API 设置入口。截图为合成数据演示，不包含用户隐私。

## 首次配对

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/pair-still.svg">
    <img src="docs/images/pair.svg" alt="电脑通过加密通道把图片发送到已配对手机" width="460">
  </picture>
</p>

1. 电脑打开「电脑图库」，点击右上角的锁，选择「启用跨网并生成配对码」。等到「跨网已就绪」。
2. 手机打开 Dshgallery，在「图库」中间点击「配对电脑」，输入电脑显示的 32 位配对码。
3. 首次同步后点图查看。滑动切换、双指放大，拖动参数栏查看提示词与模型。原图完整缓存后，即使电脑关机也能从「离线」打开。另存到手机相册或自选目录的文件独立保留。

> 请保管好配对码。持有者可以查看和移走原图，也能使用已授权的生图工作流。电脑上的锁可以停用跨网并撤销旧码。请勿分享配置文件或将 ComfyUI 的 8188 端口公开。

## 手机远控电脑 DSH

1. 配对图库后，在手机「提示词 → 电脑 DSH」发起远控请求。
2. 打开电脑图库的「手机 DSH 远控授权」，核对手机指纹，确认信任。图库配对本身并不授予对话历史访问权限。
3. 手机选择「电脑会话」，可切换已有会话或新建；未选择且未运行的原生空白会话默认不显示，当前会话仍保留，电脑记录不会被删除。工作区、Agent 预设或模型仅在电脑提供原生支持时可选。
4. 不再使用的手机，可在电脑撤销设备授权；重新配对也会撤销旧授权。审批、原生插件、工作流和算力仍在电脑上，手机不会绕过审批。

[完整操作指南](docs/chat.md)

## 应用预览

<p align="center">
  <a href="docs/images/grid.png"><img width="31%" src="docs/images/grid.png" alt="图库，按日期排列的合成山景缩略图"></a>
  <a href="docs/images/viewer.png"><img width="31%" src="docs/images/viewer.png" alt="看图页，可拖动的提示词和生成参数面板"></a>
  <a href="docs/images/discover.png"><img width="31%" src="docs/images/discover.png" alt="生图页，选择工作流并编辑正负提示词"></a>
</p>

[图库](docs/images/grid.png) · [图片参数](docs/images/viewer.png) · [生图预览](docs/images/discover.png) · [节点进度预览](docs/images/progress.png) · [静态连接示意图](docs/images/pair-still.svg)

前两张来自 v0.5.2，第三张和页首折纸山景图标展示 v0.5.3 设计。截图使用应用实际浏览器界面和合成数据，点图可看大图。

## AI 提示词助手

<p align="center">
  <a href="docs/images/prompt-assistant-054.png"><img width="42%" src="docs/images/prompt-assistant-054.png" alt="独立提示词页，三种输入模式与 Krea2 写实风格"></a>
  <a href="docs/images/update-center-054.png"><img width="42%" src="docs/images/update-center-054.png" alt="精简版本与更新弹层"></a>
</p>

「提示词」导航内的「快速优化」保留 v0.5.4 的三种输入方式，无需配对电脑即可使用。选择文字扩写、参考图或图文结合，选择 Krea2 写实或通用优化，确认后将可编辑的成稿带回生图页。点击右上角配置支持 OpenAI Chat Completions 的 HTTPS API 地址、模型、API Key 及 Markdown 生图总纲；参考图需要支持视觉输入的模型。密钥加密存储在手机，仅主动调用时访问指定服务，可能产生服务商费用。截图为合成演示，不包含真实 API 凭据、用户提示词或私人图片。

[三种模式切换动效](docs/images/prompt-mode-motion-054.gif) · [底部弹性反馈](docs/images/jelly-feedback-054.gif)

## 用电脑生图

电脑保持开机、联网，启动本机 ComfyUI，将信任的模板加入 [工作流配置](docs/plugin.md#电脑生图设置)。手机只发送你确认提交的任务，模型和算力都在电脑上。无需生图时可跳过此步骤。

- **工作流**　刷新已授权的模板列表。应用不会遍历电脑磁盘，旧插件仍可手动选择预设。
- **长提示词**　手机和电脑均更新至 v0.5.3 后，单个任务序列化为 UTF-8 JSON 后最多 1 MiB，每个加密包不超过 12 KiB。传输中断可重试同一任务。旧插件另有 1600 字限制。
- **分辨率**　电脑插件 v0.5.4 与手机 v0.5.5 支持部分已授权工作流的基础宽高修改。仅影响当次任务，不改电脑模板；不支持的模板保持原设置。
- **生图进度**　通过电脑本机 ComfyUI 事件报告当前节点步数，数据足够时估算本阶段剩余时间。建议使用 Node.js 22.4 及以上。没有事件时仍可查看任务状态。

## 文档

- [图片目录与 Python 环境](docs/plugin.md#图片来源) · [连接、隐私与排错](docs/plugin.md#连接与隐私)
- [Android 构建与测试](android/README.md) · [维护者签名与发布](android/ci/README.md)
- [插件兼容说明](docs/plugin.md) · [v0.5.3 更新说明](docs/release-v0.5.3.md) · [MIT 许可证](LICENSE)

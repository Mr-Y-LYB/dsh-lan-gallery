# Dshgallery · Android v0.7.1

基于 [dsh-lan-gallery 0.5.1](https://github.com/Mr-Y-LYB/dsh-lan-gallery/tree/299ce1f04429d62138b1a3ec3e90998f8ec382e8) 开发。该提交与旧版索引固定的 `f3d3050` 仅有索引差异。Android 源码位于 `android/`，正式包名固定为 `cn.dsh.gallery.mobile`。手机无需 DSH Go，可和原插件共存。电脑继续使用原有 Windows / DeepSeek Harness 图库服务、工作流和目录配置。

[GitHub Actions 构建、首次签名和更新发布](ci/README.md)

## 对话工作台

API 直连为独立的手机多轮对话，支持流式输出和本机加密历史。

「提示词 → 电脑 DSH」使用电脑 DSH 原生会话。图库配对成功后，需在电脑核对手机显示的设备指纹并明确授权。以后可由手机选择真实会话、新建空白会话或（原生接口支持时）分支、选择工作区/预设/模型。旧单会话授权不会自动升级，电脑缺少所需原生接口时不启用设备级远控。手机断线或切换会话不会停止原任务，回复、草稿和回执按会话隔离；未收到确认时不会自动重发。可见的原生对话和明确交付到图库的图片分别显示在「对话」「生图结果」。

普通会话列表对齐电脑，未选择且未运行的原生空白会话不显示；当前会话保留，不删除任何记录。顶部入口采用局部反馈，切换时保留安全隔离。

原生工具、权限审批、工作流及生成均由电脑 DSH 按原配置处理，手机不代为审批或新增 Agent 工具；独立生图和图库继续保留。电脑必须在线。详见 [对话工作台使用指南](../docs/chat.md)。

## 长提示词

更新手机与[电脑完整插件](../docs/plugin.md)后，在「生图」刷新已授权工作流。进入或返回时会重新检测。小请求可直接发送，长请求逐包确认，负面提示词可选，留空保留模板。网络中断时保留输入并点「重试同一任务」。上传暂存有时限；已受理任务保留任务编号，断线时查询同一任务而不是重新提交。电脑进程重启后仍需检查 ComfyUI 队列与该任务状态。已开始的电脑任务不会因手机停止等待而取消。

## Android 版本

手机桌面、安装器、应用内和更新通知的显示名统一为 **Dshgallery**。版本 v0.7.1，内部版本号 70100。未配对时仅「图库」中部按钮可打开配对框。「生图」显示说明，「设备」保留状态和设置；独立「提示词」页无需配对即可使用。配对后可管理连接、同步、重连和解除配对。版本与更新面板显示检查结果、授权和任务调度状态，更新历史逐条展开。

已有原签名正式版可直接覆盖安装正式 APK，保留原配对、配置及离线缓存。早期独立试装包与正式包的数据隔离，不必为升级卸载或清除旧应用。建议同时更新电脑端插件。断网时仍可查看已缓存的原图。更新电脑插件后，首次联网同步可能需要重新加载缺少文件版本的旧缓存。确认图片已替换时，请重新打开再保存。

[正式 APK](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-70100) · [SHA-256 文件](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/download/android-70100/DSH-Gallery-70100.apk.sha256) · [CDN 备用下载](https://cdn.jsdelivr.net/gh/Mr-Y-LYB/dsh-lan-gallery@android-mirror/DSH-Gallery-70100.apk)

## 应用内更新

- 手动检查尚未发现新版时会补查原始清单。自动检查在确认当前版本后最多 15 分钟内可省略重复核对。网络和镜像有延迟，“暂未发现新版本”仅表示本次检查没有发现可用更新。
- 自动安装默认关闭。可在「更新设置」使用键盘或读屏服务操作。打开 GitHub 和系统设置前会清除按压反馈。

- v0.5.3.1 起支持前台手动升级。打开或回到应用时检测到新版，提示中仅保留版本、更新要点、稍后和立即更新。手动入口位于「设备 → 版本与更新」。
- 点击「立即更新」时，如果 Android 提示允许安装此来源的应用，请自行决定是否授权。授权后会下载并校验同应用、同签名、版本更高的安装包，再交给系统确认。此操作不会开启自动安装，也不要求通知权限。拒绝或中断后可以重试。
- v0.5.2 和 v0.5.3 旧包只有发布页链接和自动安装设置。若系统通知确认不可用，可从 GitHub Releases 下载正式 APK 后直接覆盖。不要卸载或清除数据。预览版无法覆盖正式版。
- 验证用的 test/android/UpdateFlow.py 仅在空白 Android 模拟器上运行。它在临时副本中创建一对预览 APK，将更新连接指向本地 HTTPS 测试服务。测试证书只存在于临时副本。普通构建继续使用 GitHub 和 Android 系统信任链。

## 稳定签名与更新

- 默认 bash build.sh 只生成预览包，使用本地 build/debug.jks。调试签名不适合发布。没有该密钥时重新生成的调试 APK 不能覆盖之前的预览。
- 可在机主控制的 GitHub Actions 签名环境中发布，见文首链接。以下为本地签名备选流程，两种流程需使用同一把密钥，固定使用 cn.dsh.gallery.mobile。首次生成一把长期使用的密钥，密钥文件放在工程外，口令仅在工具交互提示时输入。把密钥和口令分开妥善备份。不要把密钥交给云端、提交到 Git，或把口令写入命令、环境变量和日志。
- 以下示例在本机 Bash 中运行。已有正式密钥时跳过生成步骤。查看 keytool 输出中的 SHA256，首次核实后用小写十六进制去掉冒号，作为固定的公开指纹保存，以后每次都使用最初的指纹。签名脚本核对成功才输出正式包，不会自动发布。

~~~sh
umask 077
export DSHGALLERY_KEYSTORE="<选择工程外安全位置的密钥文件>"
keytool -genkeypair -storetype PKCS12 -keystore "$DSHGALLERY_KEYSTORE" -alias dshgallery -keyalg RSA -keysize 3072 -validity 12000
keytool -list -v -keystore "$DSHGALLERY_KEYSTORE" -alias dshgallery
export DSHGALLERY_CERT_SHA256="替换为你核实并保管的64位小写指纹"
bash build.sh release
~~~

- 如果日后找回 50108 旧密钥，使用 DSHGALLERY_KEYSTORE 指向旧文件、DSHGALLERY_ALIAS 指定原别名（androiddebugkey），运行 bash build.sh viewer。该模式保留旧包名 cn.dsh.gallery.r3.viewer，并强制核对已交付 50108 的证书指纹。它不接受其他密钥。没有原私钥不能恢复覆盖安装。
- 迭代时保持既定包名、显示名和对应密钥，递增 AndroidManifest.xml 版本号，同步更新构建产物名、版本断言与离线日志。正式安装后的更新必须由同一证书签名。通知权限、未知来源授权及系统安装确认由 Android 管理。

## 生图进度

配套扩展通过本机 ComfyUI 事件更新当前节点的实际步数。手机约每秒加密查询一次，断线后沿用同一任务重连。多个采样节点各自重新估时，排队、准备和保存阶段不会填入虚假百分比。没有事件的环境自动回到队列与历史查询。「停止等待」不会取消电脑已接收的任务。

## 保存和截屏

生图完成后点「保存原图」，手机凭任务编号从已配对电脑取得原始文件，默认写入 Download/DSH Gallery，也可使用设备页已授权的文件夹。任务过期后从图库保存。图库已缓存的完整原图可离线导出。仅打开图片详情（含全屏、参数面板）时启用系统截屏和录屏保护。其他页面允许截图，请在反馈前遮挡配对信息、提示词及缩略图。

## 看图版 50108

- 轻触大图隐藏或恢复工具栏。全屏时系统返回先恢复工具栏。支持双击、双指、左右切换和下滑。展开参数后先看提示词，负面提示词、尺寸与采样、LoRA 分组展开。横屏参数位于侧边。
- 立即复用已有缩略图。缺图时立即请求预览，已有缩略图时只对超过约 1 MiB 的慢图在 220 毫秒后补预览。预览走原服务器 /v/，上限 768 KiB，失败时原图继续接收。原图仍按 256 KiB 分片认证与缓存，只能保存已完成的原图。显示完整原图后才启动相邻预取，最多两个并发。
- 打开图片即请求 /j/，与原图分离排队。折叠/再展开不重复请求。元数据限当前配对的 24 条非空小记录，内存中最多 5 分钟，重启、解除配对、删除、大小或时间变化后失效。没有新增明文落盘。仅变更 job.json 时，可在 5 分钟后再次打开刷新。
- test/meta_bench.mjs 使用临时目录和原有电脑处理器。test/viewer_bench.py 取两个 APK 路径，读取实际签名包中的网页，模拟 150 ms 往返、6 Mbit/s 每条逻辑传输、一次 300 ms 重传停顿与 2 MiB 原图。页面打开后 200 ms 请求展开，采样首个解码帧、1200 像素以上画面、参数与原图。各模式 3 轮。未模拟真实网络拥塞、TLS 建连、运营商路由或实际 VPN。缩略和大图的网络时长按设定大小模拟，图片解码使用合成 JPEG。

## 首次连接

1. 在 Android 10 或更高版本、系统 WebView 已更新的手机上安装正式 APK，打开「Dshgallery」。
2. 电脑保持开机联网，打开 Harness「电脑图库」的锁形按钮。使用已有跨网配对码或启用跨网，等到就绪。手机点「配对电脑」，输入 32 位十六进制配对码，允许空格和连字符。
3. 独立应用无法读取 DSH Go 私有存储，需重新配对和建立自己的离线缓存。原插件和手工导出的文件不会被改动。不要把配对码发给他人。
4. 生图仍需电脑端配置。参见[原仓库说明](../README.md)的「电脑生图设置」。只有电脑配置的工作流能成功提交，无需对公网开放 8188 端口。

## 操作

- **图库** 按日期分组，自动同步，可手动刷新、切换密度、筛选离线原图。点击缩略图时从实际位置进入查看器，减少动效时关闭该过渡。勾号指已缓存原图。左右滑动翻页，双击或双指缩放，放大时单指平移，下滑或系统返回键收起。参数支持拖动把手、点击或方向键切换半屏和展开，在内容区独立滚动。横屏时面板靠右。可复制生成参数或把提示词与有效种子带到生图页，核对后再手动提交。
- **原图** 首次点保存默认通过 MediaStore 写入 `Download/DSH Gallery`。使用独立文件名，保留原始字节，不需要共享存储读写权限。点垃圾桶需二次确认，确认后会把**电脑上的原文件**移入电脑端回收目录。导出的普通图片不加密。
- **生图** 进入页面后读取配对电脑已授权的可解析工作流，详见[工作流扩展](https://github.com/Mr-Y-LYB/dsh-lan-gallery/blob/desktop/long-prompts/WORKFLOWS.md)。旧插件仍提供六个原版手动选项。支持连接检查、完整提示词（配套电脑扩展支持 UTF-8 JSON 任务至 1 MiB，每个加密包仍不超过 12 KiB，旧电脑端另有字符限制）、随机或指定种子、排队状态、预览、复制提示词、原图保存。原版会话工具与卡片改为手动提交和本次应用会话的最近结果。切换标签可继续等待。停止等待不会取消电脑任务。最长等待 15 分钟，结果引用从提交起有效一小时。应用进程结束后可从同步图库找回输出。
- **设备** 可管理配对、查看离线数量、关闭相邻原图预取或更改外观。默认预取前后各两张，移动网络也可能产生流量。离线原图和未完成分片占用手机空间。成功同步发现文件移走、确认解除或更换配对时清理相应缓存。解除仅清理本机，要撤销电脑端配对码请在电脑端停用跨网。

## 保存位置和项目入口

打开「设备 → 图片导出 → 保存位置」。点整行进入 Android 系统文件夹选择器，在可信文件夹中授权读写。默认使用 Download/DSH Gallery。选择后显示提供方返回的文件夹名称，选错可重新选择或恢复默认。提示授权失效、只读或空间不足时，检查目标目录并重试。不会静默转存其他目录。已导出文件不会迁移或删除，配对和离线缓存仍在应用私有目录。选择网盘提供方时图片可能被该提供方上传。

图库保存和生图保存均在请求提交时固定目标。目录更换后，进行中的写入结束才释放旧授权。默认 MediaStore 条目成功后才发布，文件夹提供方通过 SAF 创建新文件，写失败会尝试删除本次创建的未完成文件。不同提供方无法保证中断时都能清除残留。

「设备 → 关于 → GitHub 项目仓库」用 Android ACTION_VIEW 打开固定项目地址，由系统分派给浏览器或兼容应用。无动态网址、配对数据或路径参数，不在内置 WebView 浏览远端页面。

## 实现与边界

- 采用 Android Activity 和系统 WebView。复用 0.5.1 的 React 看图、手势和预取逻辑，并重新实现导航、工作流和设备页。APK 内置 React / ReactDOM 18.3.1，运行时不加载远程脚本，无 Node 引擎或本机 HTTP 监听。界面按 Material 风格独立绘制，参考 [Kazumi 官方项目](https://github.com/Predidit/Kazumi) 的视觉方向。未引入 GPL 源码、品牌图标、字体或素材。项目沿用 MIT，原始许可与 React 许可均打入 APK。
- `src/MainActivity.java` 负责受限资源拦截、异步操作、生命周期、Android Keystore 和 MediaStore。使用 INTERNET 联网，其他更新相关权限见下文，禁用备份和明文网络，配对输入及已配对界面启用安全窗口保护。密钥由 Android Keystore 中的 AES 密钥封装，缓存留在私有目录。设备锁屏、可信输入法和配对码管理仍然重要。
- `src/Wire.java` 对接原始 `/v1`。按用途派生密钥，验证 AES-256-GCM 标签、回复 ID、分片序号、地址域名和时间，禁止重定向。加密地址仍经 ntfy 发现，传输仍走电脑端的 Cloudflare / Pinggy 通道，第三方可见网络元数据。不会自动重试删除。生图重试使用相同任务 ID。
- `src/Gallery.java` 加密存储列表、已离线图片的缩略图和另外最多 120 张缩略图。原图按 256 KiB 分片加密落盘，完成标记最后写入。读取时逐片校验，断点可跨进程恢复。超过 4 MiB 时从 1 MiB 批次开始，最高 8 MiB，读空闲 12 秒，连续无进展最多重试三次。整包响应有 64 MiB 保护上限，包括生图页直接请求的 PNG。超大结果请从图库按分片打开。离线参数未独立缓存。
- `assets/app.js`、`app.css`、`index.html` 是实际打包入口。localStorage 仅记录界面偏好和预取选项。应用不读取旧版插件私有配置、自定义明文 token 桥接或电脑本地路径。

- `src/ExportTargets.java` 管理持久化、导出目标快照、写入与失败清理。`src/ExportDocuments.java` 处理 SAF 授权和 MediaStore。仅将显示名称与状态传给界面。独立目录选择器由 Android 系统显示。关闭本机授权后需重新选择。

## 构建及测试

Linux 或 WSL，JDK 17 / 21、Android SDK Platform 35、Build Tools 35.0.0、bash、zip、sha256sum。已安装 SDK 后可离线编译。设置 `ANDROID_HOME` 或分别设置 `BUILD_TOOLS` 和 `ANDROID_JAR`。从仓库根目录执行以下命令。

```sh
cd android
./build.sh
# 可选，在自己的测试设备上安装
adb install -r build/DSH-Gallery-60200-preview.apk
```

构建通过 aapt2、javac、D8、zipalign 和 apksigner 完成，密钥初次在 `build/debug.jks` 本地生成。此包用调试证书签名，未开启 WebView 远程调试。源码包不包含签名私钥。自行重编译签名会不同，无法直接覆盖本次试装包。卸载会清除配对和离线缓存，请先导出所需图片。正式分发前需建立独立发布签名。

测试需要 Node.js 20+、Python 3 和 Playwright Chromium。可设置 `CHROMIUM` 指向已有无头浏览器，`JSON_JAR` 指向 Android JSON 兼容测试库，否则脚本首次从 Maven Central 下载测试库并校验。网络协议测试只绑定回环，移动端测试拦截所有请求，测试替身不进入 APK。

```sh
python -m pip install playwright
python -m playwright install chromium --only-shell
bash test/run.sh
```

`test/fixture.mjs` 使用上层仓库实际的 encryptedServer 和随机测试密钥。Java 客户端替换的只有底层连接。测试包含断线、重启、校验失败和清理。`test/ui.py` 加载应用入口，用合成图和模拟 Android 接口运行移动交互。原插件的 mobile、stream、comfy、viewer 测试单独执行。

附加验证可使用 Node.js 22+ 和已安装 Pillow 的 Python 执行 `bash test/plugin.sh`。它会在新的临时 HOME 中生成一张随机 PNG 并运行另外八组原插件测试，不读取实际用户图库。构建后运行 `python test/check_apk.py build/DSH-Gallery-50400-preview.apk "$ANDROID_HOME/build-tools/35.0.0/aapt"` 可校验 APK 入口、SDK 版本、权限和所有本地资源。


## 界面与无障碍回归

外观设置替换为应用内主题面板，窄屏靠底，大屏居中。三种明暗模式和三种主题色均立即生效，键盘使用方向键切换，Esc、系统返回键或点背景收起。配对与移走确认保留安全焦点。选择框、预取开关、导航与工作流使用同一组明暗色、焦点和状态样式。应用响应系统文字缩放、动画关闭和浏览器减少动画偏好。大图页保留手势、按钮和参数面板。

`test/ui.py` 通过本地模拟接口检查触控尺寸、键盘焦点、配色对比、文本放大、窄屏与横屏、主题保存、动画事件、删除确认和生图交互。输出 `build/appearance.png` 及 `build/preview.png`，均为合成数据截图。不同页面来自测试的不同阶段，图库数量会随模拟移走而改变。

参考 [Material 3 动效](https://m3.material.io/styles/motion/easing-and-duration)、[Android 无障碍](https://developer.android.com/guide/topics/ui/accessibility/apps)、[公开 refactoring-ui 技能说明](https://github.com/mikeoptimax/refactoring-ui/blob/main/SKILL.md) 的层级与间距原则。云端未安装用户指定的两个技能，未核实同名 apphig，也未安装外部技能脚本。

图标参考 [Kubai Icons](https://github.com/kubai087/kubai-icons) 的线性风格说明与范例，采用独立绘制的内置 SVG 及短时 CSS 动画。保留统一 24 单位坐标系和 1.8 线宽。未集成第三方运行脚本、技能文档、图标包或标识。应用内图标仅用于这款产品，参见[参考项目许可](https://github.com/kubai087/kubai-icons/blob/main/LICENSE)。

仅在**全新、无配对记录、可丢弃的 Android 模拟器**运行下面的测试。关闭模拟器网络，确认 adb 仅连接这台模拟器。测试会操作应用自己的 Keystore、写入损坏的测试配对记录、向 Download 写入一张临时合成 PNG 并清理。不要在个人设备或已有数据的模拟器上运行。探针为独立测试包，不会编入交付 APK。

```sh
# 在 android 目录内，沿用前述 SDK 配置
./build.sh
test/android/build-probe.sh
adb install -r build/DSH-Gallery-50400-preview.apk
adb install -r build/probe.apk
adb shell am instrument -w cn.dsh.gallery.probe/.Probe
# 确认打印 PASS complete，再检查常规启动
adb shell am start -W -n cn.dsh.gallery.preview/cn.dsh.gallery.MainActivity
```

测试探针对应默认并行包名。它通过启动 Activity 访问内置 WebView，检查配对安全、明暗与系统模式、系统返回、原生连接、Keystore 以及 MediaStore。真实跨网成功配对和 ComfyUI 工作流仍需真机联调。

可选动效预览在本目录运行 `python test/motion.py`，需要本机 FFmpeg 和 Playwright。录制复用界面测试的离线夹具，按 50 毫秒间隔采样实际 DOM 和 CSS 关键帧，输出 `build/motion.mp4`。这段视频仅展示交互，不用于衡量手机性能。

本次卡片设计参考 [Lucian UX/UI Prompt #015](https://lucianlabs.dev/uxui-prompt/#015) 及 [#023](https://lucianlabs.dev/uxui-prompt/#023)。选中边框、勾选状态和预取说明使用本地 React、CSS 和 Web Animations API 独立实现。版权和参考元素见 assets/Lucian.LICENSE。

`test/ExportTest.java` 使用临时目录和模拟提供方覆盖导出与授权异常。`test/ui.py` 中的外链和目录操作由模拟桥记录，不会打开真实浏览器、真实文件夹或网络服务。额外输出 `build/export.png` 预览。


## 版本与更新

「设备 → 关于 → 版本与更新」内置可折叠的离线日志，可手动检查。启动及每次恢复前台时查询 GitHub 公开发布列表，发现新版自动弹出。看图、输入提示词和关键确认期间暂缓提示，退出相关界面再显示。无网不打断浏览。检查仅使用系统 HTTPS 和通用客户端名称，不发送配对码、图库、设备标识或工作流。GitHub 可见网络地址等连接信息。

首次打开后 JobScheduler 在联网时约每 6 小时检查一次。声明 RECEIVE_BOOT_COMPLETED 以保留周期任务。实际调度受网络、系统省电、强制停止、厂商后台限制等影响。开启通知时后台可提醒，Android 13 起需允许 POST_NOTIFICATIONS。关闭通知时前台仍有应用内提醒。

「自动安装更新」默认关闭。后台自动下载需主动打开并允许此来源安装应用。前台手动更新不依赖这个开关。会使用当前网络，可能消耗移动数据。REQUEST_INSTALL_PACKAGES 用于启动系统安装，Android 12 起使用 UPDATE_PACKAGES_WITHOUT_USER_ACTION 请求符合条件的自更新。手机可能要求点击通知进行系统安装确认。系统不支持静默升级时无法保证在后台完成。若通知被关闭导致无法确认，请开启通知再检查。关闭自动安装后仍检查和提醒。

仅从固定 GitHub 仓库的 release 地址下载，跳转限 GitHub 的指定 HTTPS 资源域名。最大 32 MiB，写入临时私有缓存。Android 解析安装包后必须满足本应用包名、与当前相同的签名证书、版本号严格递增且与发布标签一致。安装交由系统 PackageInstaller 复核。旧试装版数据不会自动迁入正式包，源码不含私钥。

发布约定为最近 30 条 GitHub Releases 中非草稿、非预发布、标签为 android-加十进制 versionCode、包含已上传且非空的 DSH-Gallery-*.apk 附件。取匹配的最高版本号与本地 Android 包比较，忽略插件版本。从服务端说明的前 450 个字符中筛选最多四条简短更新内容。缺少符合条件的发布时会提示暂无 Android 发布。列表提醒只比较版本，手动或自动安装前再核实签名。点「查看发布页」经系统打开固定仓库 releases 页面。test/UpdateTest.java 和 test/ui.py 使用本地模拟回归，build/changes.png 的新版消息为演示数据。

### AI 提示词优化（v0.5.4）

进入「提示词 → API 设置」，填写服务商提供的 HTTPS Base URL（例如 `https://example.com/v1`）、模型 ID 与 API Key。应用会补齐 `/chat/completions`，也接受完整端点；参考图需要模型支持 Chat Completions 的 `image_url`。不需要在电脑插件中配置 Key。

- 可导入本人维护的 Markdown 生图总纲（最多 256 KiB，UTF-8），也可直接编辑。
- 可在独立提示词导航选择文字扩写、参考图或图文结合；支持 Krea2 写实结构化提示词和通用优化。参考图经本机缩放及 JPEG 重新编码、移除元数据。参考图保存在进程内存，不写入图库。
- 仅点击优化、测试连接才访问 API。优化会把总纲、输入及选中的参考图发送到设定的服务；可能计费。测试只发送简单文字，不发送图片或总纲。
- 密钥使用 Android Keystore AES-GCM 与应用私有、不参与备份的文件保存，不返回到 WebView；地址改变时必须重新输入 Key。默认 TLS 验证、禁止重定向。服务商错误与中断不覆盖原提示词。
- 初稿最长 256 KiB（UTF-8）；优化结果可先编辑或复制，再手动填入 ComfyUI 正向提示词。原有电脑任务 1 MiB 上限、生图进度和配对流程不变。不同服务商有各自上下文、输出与图片大小限制。

开发者可在离线合成数据的 Chromium 环境执行 `python test/prompt_perf.py`，比较普通与 4 倍 CPU 降速下的切换、长文本和 API 等待交互帧间隔。该基准不是实体手机性能承诺，不需要真实 API Key。

## 生图基础尺寸

电脑插件 0.5.4 起，手机可折叠编辑已授权工作流的基础宽高或选择常用画幅；未开放尺寸的模板继续使用其原设定。负面提示词默认折叠，已填写状态仍随任务发送；一键清空只清除正向提示词。最后输出分辨率可能由后续工作流节点决定。

## 下载加速

版本信息优先读取 GitHub 官方发布，连接失败时回退至项目 android-mirror 分支的 jsDelivr CDN 元数据。备用源可能存在缓存延迟。带 SHA-256 的标准安装包优先尝试 CDN；错误、慢速或校验失败后从 GitHub 官方 Release 重新下载。安装前校验文件长度、SHA-256（如发布信息存在）、包名、版本及 Android 原签名。下载时显示实时字节数、百分比、当前源和校验阶段。网络可用性及速度因地区而异。

Android 14 及以上版本需要声明普通权限 `ACCESS_NETWORK_STATE` 才能注册带联网条件的后台更新任务。v0.5.5 补齐该权限，不需要额外弹窗授权；后台检查状态显示的是系统是否接受任务，而不是保证具体执行时刻。手动重试只重新注册任务，并显示成功或失败原因，不影响相邻的自动安装和通知设置。

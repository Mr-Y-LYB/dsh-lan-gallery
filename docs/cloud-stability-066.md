# Dshgallery v0.6.6 验证记录

## 复现和修复

从 [60500 复测记录](cloud-stability-065.md) 继续，正式包名保持 `cn.dsh.gallery.mobile`，保留签名、配置与原有独立生图功能。测试分支单独固定 Android 11 和 Android 15 的基线为正式 60500 源码，未将该工作流改动带入应用分支。

- `a385f2f` 使用 HTML 原生复选框呈现自动安装选项，朗读名称和视觉滑块保留。系统节点须可见、可操作、可勾选且未勾选，并通过原生配置和界面共同核验。外部跳转在 WebView 释放按压、窗口提交第二帧并让出下一次绘制时机后再执行。对照要求按压时变化超过 100 个像素采样，发出 ACTION_VIEW 时变化为 0。
- `f296402`、`118a668` 修复桥接插件只看文件编号的缓存问题。覆盖旧列表迟到、缩略图批次、分片延迟、预览、参数、旧操作和离线重启。旧版在电脑替换文件后继续报告已保存，打开的旧参数面板仍然可见。
- `025f9e9`、`2dcfb74` 增加可选的文件版本。合成 PNG 保持相同文件名、长度和修改时间，覆盖写入后模拟器外的真实加密回环曾返回旧原图。桌面沿用文件身份、大小、修改时间和文件系统变更时间生成的摘要，截取 32 位十六进制字符。手机离线时仍可使用已保存的旧索引和原图。新版电脑首次返回可验证版本时，缺少版本的旧缓存需重新加载。旧电脑无法识别修改时间和大小均未变化的替换，应同步更新。文件系统若连文件身份和变更时间都无法区分两次写入，该摘要也无法区分，未在每次扫描时重读整套原图。
- 远控只转发用户输入和参考附件。回执丢失时仅凭同授权下的任务回执确认，不自动重发。电脑模型、插件、权限和工作流不变。独立生图保持分离。

## 已完成的检查

- [原生 DSH 回归](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53135191488) 在候选 `2dcfb74` 通过。另以临时主目录运行桌面插件八项脚本、原生 AgentLoop、桥接对照、附件、工具授权与拒绝、元数据、保活和性能检查，合成数据下退出码为 0。
- 下载 [60500 正式 APK](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-60500) 并验证公开校验文件及签名。证书 SHA-256 为 `648bb80e18d3a07da6873abe88086b79202ffa8669cc06931bc000a4970f510d`。模拟器覆盖升级使用一次性同证书构建，另测错签拒绝，不能代替正式证书核对。

- [首轮 60600 模拟器记录](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53134832366) 中 Android 11 全部通过。Android 15 在按压 546 毫秒后未触发短按跳转。系统视图报告原生网页复选框可见、可点，但不可勾选。该次运行失败。
- `9f22d62` 将松手计时与截图耗时分开。Android 15 及以上遇到 WebView 漏报自动安装复选框的可勾选状态时，应用按实际保存的偏好补齐系统无障碍信息，操作仍交由 WebView 处理。独立测试用系统无障碍服务实际开关两次，逐次比对系统节点、网页复选框以及原生设置。
- 本地 `bash android/test/run.sh` 通过，日志共 97 行以 PASS 开头。采用 `2dcfb74` 的网页、传输与缓存代码。后续仅调整 WebView 宿主和设备测试，另在 `9f22d62` 核验 APK 包名、内容、错签拒绝和模拟发布保护。测试不使用个人图库或真实设备。

## Android 11 和 Android 15 复测通过

[两版覆盖升级及独立安装验证](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53135580072) 对应测试提交 `7f3f414`。与应用 `9f22d62` 对照，`android`、`lib`、`backend`、`test` 和 `package.json` 完全相同。测试专用流程使用原仓库 `android-60500` 源码，安装临时同签 60600，验证错签拒绝、设置、Keystore、冷启动、离线原图、导出及会话保留。

| 设备 | 按住时长 | 按下变化点 | 发出 ACTION_VIEW 时变化点 | 60500 → 60600 | 独立安装器 60600 → 60601 |
| --- | ---: | ---: | ---: | --- | --- |
| Android 11 | 210 毫秒 | 48121 | 0 | 通过 | 通过 |
| Android 15 | 310 毫秒 | 47870 | 0 | 通过 | 通过 |

独立安装器使用临时预览包和本地 HTTPS。两版均验证了三源相同之后手动补查 raw、拒绝授权、损坏字节拒绝、系统取消、重试安装与重开。Android 15 的自动安装复选框可见、可点击、可勾选。系统无障碍操作按关闭 → 开启 → 关闭的顺序逐项核对网页和原生偏好，通过后恢复为关闭。60601 只存在于临时预览测试。未操作任何个人设备，也未验证第三方输入法、真机帧率或更新送达。

## 发布复核

- [仓库原有升级检查的首次运行](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53136306042/attempts/1) 在 Android 11 从 50500 升级后遇到一次 251 毫秒点击未触发项目跳转，未取得足够日志确定原因。[同提交复测](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53136306042/attempts/2) 通过。Android 15 从 50400 升级后的调度注册也通过。
- [追加触摸跟踪](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53136701598) 只在隔离测试分支增加日志与重复次数。Android 11 和 15 各执行四次，八次均记录按下、松手和点击，跳转时的变化点均为零。两版独立安装和重开也通过。未能再次复现前述单次失败。
- [发布源码](https://github.com/Mr-Y-LYB/dsh-lan-gallery/tree/874a926e9496da1cb33f6266173aeb44fe371294) 通过[主线 Android 构建](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53137428996)及[主线 DSH 集成](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53137428963)。[正式签名发布](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53137870497)使用仓库既有 android-release 环境。插件索引固定到同一源码，打包核实 22 个文件逐一匹配。
- [正式 APK](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-60600) 包名 `cn.dsh.gallery.mobile`，版本 60600，大小 297353 字节，SHA-256 为 `4e9a0f60423119af3d6ce5a084296cdcebe07de3ddb3db1dbcd912f72301c47e`。签名证书与 60500 一致。原始镜像和 CDN 的 APK、校验文件均与 Release 逐字节相同。
- [镜像清单](https://cdn.jsdelivr.net/gh/Mr-Y-LYB/dsh-lan-gallery@android-mirror/releases.json) 已读到与[镜像提交](https://github.com/Mr-Y-LYB/dsh-lan-gallery/tree/50a2820743cbc9e380266e01b872768987d24573)一致的 60600。发布后部分节点仍返回 60500。用真实旧清单配合 GitHub 新清单及 raw 新清单回放检查，模拟已装 60500，分别验证 GitHub 正常和不可用，均选到 60600 并匹配文件摘要。没有向个人手机推送或安装应用。

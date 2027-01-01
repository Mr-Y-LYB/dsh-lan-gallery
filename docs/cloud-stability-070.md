# v0.7.0 候选发布门禁

当前仅准备候选，正式索引、Release 与镜像均保持旧版。验证未全部完成时不得发布。测试使用合成会话和临时设备身份，不读取个人聊天、原图、API Key 或签名私钥。

## 验证项目

- 固定 @deepseek-ai/dsh-* 原生运行时 0.4.0-rc.2：运行 test/v070-real-runtime.mjs，使用实际 Gateway、会话控制与非 owner Peer，核验原生的可见会话、模型操作及权限。其他 DSH 版本仅在实际支持接口时开启，未逐一验证。
- test/device-trust.mjs、test/device-access.mjs、test/native-remote.mjs：设备审批、持久化/撤权、双设备隔离、回执与会话事务、缺失能力保护。
- Android test/run.sh 加 test/device_sessions.py：独立生图、图库、更新与 WebView 原有功能；以及设备指纹确认、无需旧会话的新建、已有/运行中会话切换、模型与草稿隔离。
- GitHub Android 11 / 15 两实际模拟器从原正式 60600 源码 874a926e9496da1cb33f6266173aeb44fe371294 构建，一次性同签覆盖安装并测试错签拒绝；另保留原 50400 调度权限回归。
- 独立一次性预览模拟器检查 test/v070-device-proof.py：合成旧配对迁移、AndroidKeyStore 身份随配对绑定、冷启动恢复、真实客户端断开与身份重新生成。不改生产 APK、不打印凭据。
- 正式包名仍为 cn.dsh.gallery.mobile，版本 70000。正式签名工作流只在原仓库 main 由 owner 主动调用，使用原签名环境；核对证书 SHA-256 648bb80e18d3a07da6873abe88086b79202ffa8669cc06931bc000a4970f510d。
- 正式发布后校验 Release APK、校验文件、镜像 raw 与 CDN 字节以及更新清单。最后添加插件索引版本条目，固定已通过测试且签名的源码提交 SHA（禁止使用分支 HEAD 或预留的虚构 SHA）。

实际 GitHub Actions 运行地址、各项测试退出状态、正式 APK SHA-256、发布与索引提交，在完成后附入本记录。这里的测试计划不表示已经通过，不代表用户实际 Windows 或 Android 设备验证。

## 候选本地执行记录

- 70000 版本检查通过；Actions YAML 和模拟器脚本语法检查通过；npm dry-run 包含 26 个文件和四个新增服务模块，不包含 node_modules。
- 官方 0.4.0-rc.2 实际 Cordis、Gateway、SessionController 和非 owner Peer 集成测试，以及设备信任、真实加密传输、原生适配器的合成回归通过。测试验证本机明确授权、原生会话提交回执、设备间与会话间隔离、撤权、重启和原生工具拒绝。没有发起真正模型请求。
- Android 回归分阶段完成：Java/Wire/Node 协议、图库、独立生图、更新、WebView 主题/动效、旧 API/会话工作台全部通过。首轮快速优化存在页面渲染错误，调整后实际复测通过；第二轮旧桌面撤权测试的无障碍名称已变更，修正两处选择器后再次通过实际授权、撤权及窗口布局断言。其后的全部 UI 测试及新设备级会话回归均通过。由于逐次修复和续跑，不能将这两轮整套脚本退出状态说成 0。最终源码仍须由完整 GitHub Actions 从头复测。
- 本地云机没有 KVM/Android SDK，不能执行真实模拟器覆盖安装及 Keystore 检查。上述模拟器和正式签名门禁保持待确认。
- 原生持久历史追加使用官方 0.4.0-rc.2 SQLite 持久化和投影缓存实际执行测试 test/v070-cold-runtime.mjs，通过冷历史标题及可见对话读取、Host 重启后接续原会话。

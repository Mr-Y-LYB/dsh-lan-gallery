# v0.7.0 发布验证记录

正式发布在 2027-01-01 13:42:44 UTC 完成。下列候选验证项目及原始执行过程保留，最终验收证据如下。测试使用合成会话和临时设备身份，不读取个人聊天、原图、API Key 或签名私钥。

## 验证项目

- 固定 @deepseek-ai/dsh-* 原生运行时 0.4.0-rc.2：运行 test/v070-real-runtime.mjs，使用实际 Gateway、会话控制与非 owner Peer，核验原生的可见会话、模型操作及权限。其他 DSH 版本仅在实际支持接口时开启，未逐一验证。
- test/device-trust.mjs、test/device-access.mjs、test/native-remote.mjs：设备审批、持久化/撤权、双设备隔离、回执与会话事务、缺失能力保护。
- Android test/run.sh 加 test/device_sessions.py：独立生图、图库、更新与 WebView 原有功能；以及设备指纹确认、无需旧会话的新建、已有/运行中会话切换、模型与草稿隔离。
- GitHub Android 11 / 15 两实际模拟器从原正式 60600 源码 874a926e9496da1cb33f6266173aeb44fe371294 构建，一次性同签覆盖安装并测试错签拒绝；另保留原 50400 调度权限回归。
- 独立一次性预览模拟器检查 test/v070-device-proof.py：合成旧配对迁移、AndroidKeyStore 身份随配对绑定、冷启动恢复、真实客户端断开与身份重新生成。不改生产 APK、不打印凭据。
- 正式包名仍为 cn.dsh.gallery.mobile，版本 70000。正式签名工作流只在原仓库 main 由 owner 主动调用，使用原签名环境；核对证书 SHA-256 648bb80e18d3a07da6873abe88086b79202ffa8669cc06931bc000a4970f510d。
- 正式发布后校验 Release APK、校验文件、镜像 raw 与 CDN 字节以及更新清单。最后添加插件索引版本条目，固定已通过测试且签名的源码提交 SHA（禁止使用分支 HEAD 或预留的虚构 SHA）。

候选验证计划与实际记录分开。测试结果不代表个人 Windows 或 Android 设备的实机验证。

## 候选本地执行记录

- 70000 版本检查通过；Actions YAML 和模拟器脚本语法检查通过；npm dry-run 包含 26 个文件和四个新增服务模块，不包含 node_modules。
- 官方 0.4.0-rc.2 实际 Cordis、Gateway、SessionController 和非 owner Peer 集成测试，以及设备信任、真实加密传输、原生适配器的合成回归通过。测试验证本机明确授权、原生会话提交回执、设备间与会话间隔离、撤权、重启和原生工具拒绝。没有发起真正模型请求。
- Android 回归分阶段完成：Java/Wire/Node 协议、图库、独立生图、更新、WebView 主题/动效、旧 API/会话工作台全部通过。首轮快速优化存在页面渲染错误，调整后实际复测通过；第二轮旧桌面撤权测试的无障碍名称已变更，修正两处选择器后再次通过实际授权、撤权及窗口布局断言。其后的全部 UI 测试及新设备级会话回归均通过。由于逐次修复和续跑，不能将这两轮整套脚本退出状态说成 0。最终源码随后由完整 GitHub Actions 从头复测，详见最终验收。
- 本地云机没有 KVM/Android SDK，不能执行真实模拟器覆盖安装及 Keystore 检查。模拟器及签名门禁由下述实际云端工作流完成。
- 原生持久历史追加使用官方 0.4.0-rc.2 SQLite 持久化和投影缓存实际执行测试 test/v070-cold-runtime.mjs，通过冷历史标题及可见对话读取、Host 重启后接续原会话。

## 最终验收

- 已签名源码固定为 [d7798c01f1f5](https://github.com/Mr-Y-LYB/dsh-lan-gallery/tree/d7798c01f1f5aee41ed159a534d724bef9d80ca0)。正式发布前，Android 构建与完整 UI/Java/Wire 回归 [通过](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53144681078)；Android 11/15 覆盖升级、错签拒绝、旧调度回归、设备身份冷启动/断开以及本地前台安装 [通过](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53144681107)；官方原生运行库真实 Gateway/SQLite 历史与隔离授权回归 [通过](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53144681062)。
- 原签名发布 [通过](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/runs/53146250317)；[正式 APK](https://github.com/Mr-Y-LYB/dsh-lan-gallery/releases/tag/android-70000) 包名 cn.dsh.gallery.mobile，versionCode 70000，大小 301449 字节，SHA-256：771dd832ec896e5c28ffe5520b5d2d2d242209b8cbcae32299680ecf52254352。证书 SHA-256：648bb80e18d3a07da6873abe88086b79202ffa8669cc06931bc000a4970f510d，与前版一致。正式 Release、公开校验文件、raw 镜像与 CDN APK 字节和更新清单均已按发布门禁核对。
- 插件索引使用同一已签名源提交，不以分支 HEAD 作为版本来源，并保留既有版本记录。
- 上述测试不包含用户实际手机或 Windows 上已安装的插件实机使用、第三方输入法、真实模型/ComfyUI 请求、所有第三方插件或网络环境。合成数据、临时签名升级与原证书核对是独立的检查；不将模拟器结果描述成用户真机结果。

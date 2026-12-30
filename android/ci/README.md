# Dshgallery 云端更新

手机应用固定显示 Dshgallery，正式版包名为 cn.dsh.gallery.mobile。首次从旧试装版切换需要单独安装、重新配对。请保留旧应用及离线原图。之后每次升级只递增版本，保持同一包名和同一签名证书。

## 一次性初始化

1. 在仓库所有者的私有终端中操作，可使用 [GitHub Codespaces](https://github.com/codespaces/new?repo=Mr-Y-LYB/dsh-lan-gallery)。确认当前分支是已审阅过的 main。需要 JDK 21、Python 3、GitHub CLI 以及仓库环境、变量和密钥的管理权限。Codespaces 默认身份可能没有管理权限。如果出现 403，请用有相应权限的受信任终端。不要把令牌或口令发给他人。
2. 在仓库根目录运行 `python3 android/ci/setup.py`。初始化工具仅为此仓库创建 android-release 环境并限制为 main。若已有其他部署规则会停止，不会自动放宽。建议在 GitHub Settings → Environments 为签名增加人工审批，并保护 main。不要执行未审阅的工作流或允许陌生人写入分支。
3. 由机主使用密码管理器生成并单独保存高强度口令。提示备份时，在 Codespaces 资源管理器打开终端给出的个人目录，右键下载 dshgallery.p12，妥善保存两份加密备份。口令和文件要分开保管。在私有终端输入 BACKED-UP 后，工具会通过标准输入交给 GitHub CLI 加密上传。请保留公开证书指纹。GitHub Secrets 无法用于找回密钥。若初始化中断，在同一个私有环境中再次运行，禁止覆盖已有证书。
4. [运行 Dshgallery Android](https://github.com/Mr-Y-LYB/dsh-lan-gallery/actions/workflows/android.yml)。选择 main，输入清单的 versionCode，首次不要勾选发布。用 Android SDK 的 apksigner verify --print-certs 核对下载到的签名产物与个人指纹。公开仓库的 Actions 产物可能被有读取权限的人下载。此步不创建 Release。
5. 测试完成并决定公开发布后，再运行一次并勾选发布。成功后可在 Releases 查看 android-版本号、APK 和 SHA-256 文件。只有正式发布才会触发手机端更新提示。初次运行时若不需要发布，请停在第 4 步。

## 之后的更新

修改 android/AndroidManifest.xml 的 versionCode 和三段或四段式 versionName，日志和发布说明首行统一用对应的 v 开头公开版本号（例如 v0.5.2），更新 assets/app.js 中的离线日志，新增 android/releases/版本号.md，长度不超过 450 个 UTF-16 单位。同步界面测试的版本数据。main 提交及 PR 只执行测试和未签名构建，PR 无法进入签名任务。正式签名只在仓库所有者从 main 手动触发时进行。签名任务不检出项目代码。仅发布任务可写入 Releases。

环境 android-release 需有两个 Secrets（DSHGALLERY_KEYSTORE_BASE64 为 PKCS12 文件的 Base64，DSHGALLERY_STORE_PASSWORD 为口令）和一个变量 DSHGALLERY_CERT_SHA256（小写十六进制、去冒号）。密钥别名 dshgallery。严禁将原始密钥、口令、Base64 内容或访问令牌写到 Git、聊天、日志或构建产物中。

若发布中断，先检查同名草稿、标签和资产。已有同号或更高版本时脚本会终止，避免覆盖。请核实后再恢复，不要自动删除旧标签。若只重试部分任务时无法找到同一次运行的产物，选择重新运行全部任务。

## 本地验证升级

在 Android SDK 35 和构建工具可用、Python 已安装 PyYAML 的环境，从仓库根目录执行以下命令。测试会生成临时证书，不要分发测试 APK。云端升级工作流在一次性 Android 11 模拟器中另行执行覆盖安装、错误签名拒绝和状态保留检查。

~~~sh
previous=$(mktemp -d)
git archive 77a9fe02a88baf08c7e777576768cc9a3a8a2fea android | tar -x -C "$previous"
bash "$previous/android/build.sh" unsigned
cd android
bash build.sh unsigned
BASELINE_APK="$previous/android/build/unsigned.apk" python3 test/upgrade.py
~~~

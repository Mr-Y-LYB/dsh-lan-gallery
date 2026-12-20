# 电脑图库 · dsh-lan-gallery 0.4.2

在手机 DSH Go 的本机引擎里看电脑生成的图片。首次配对后，插件会记住设备，自动查找电脑的新地址。电脑需要开机、联网并保持 DeepSeek Harness 运行。

## 安装和升级

在 DSH 的插件市场添加以下自定义索引，在「发现」搜索「电脑图库」，安装或更新到 0.4.2。请先升级电脑，再升级手机。0.4.0 和 0.4.1 的配对会保留，旧手机可继续连接新版电脑。安装后重启电脑端 Harness 或手机本机引擎。

    https://raw.githubusercontent.com/Mr-Y-LYB/dsh-lan-gallery/main/index.json

索引使用 format 1 和固定 Git 提交。手机必须能访问索引以及 GitHub 仓库。安装在 DSH Go 本机引擎的 web profile，在网页版侧栏打开「电脑图库」。DSHarness Remote 中转主机不加载这个网页面板。详见 [DSH Go 主机覆盖](https://github.com/ccch1mneyyy/dsh-go/blob/main/docs/plugins/hosts.md)。

## 配对

1. 电脑端「电脑图库」右上角点锁，选择「启用跨网并生成配对码」，等到显示「跨网已就绪」。此时才会启动跨网服务。
2. 手机打开「电脑图库」，点「配对电脑」，输入 32 位配对码并连接。空格和连字符会自动去掉。请保管好配对码，持有者能看图、查看参数、保存和移走原图。
3. 点网格按钮切换两种密度，左右滑动翻页，双击或双指缩放，下滑返回。打开大图自动显示预览，随后分块读取电脑原文件。顶部出现像素尺寸即表示已加载原图。双击或点放大按钮查看细节，下载按钮保存原文件，保存行为由 WebView 决定。
4. 电脑锁形按钮中的「停用跨网」会关闭通道并撤销旧码。手机「解除配对」只清除本机配对。

## 加载与缓存

手机本机引擎启动时，如果已经配对且没有本地缓存，会预取列表和前六张缩略图。网格只请求视口附近的图片。最近列表和最多 120 张缩略图会加密保存在手机引擎的 ~/.dsh/lan-gallery-cache.bin，解除配对时清除。打开面板会先展示缓存，再与电脑同步。

每次请求连续传送最多 8 MiB 原图，按 256 KiB 独立加密和校验。连接中断或 25 秒没有收到数据时，自动从尚未收齐的分片重试一次。手机引擎在内存中保留最近三张的分块，可在中断后重试。原文件不经过 Pillow 重编码。弱网时先显示预览，原图的完成时间取决于文件体积和转发服务可用带宽。

## 图片来源

Windows 检测到创作图库目录时默认作为电脑端，手机默认作为接收端。在电脑的 ~/.dsh/lan-gallery-device.json 中可配置本机目录，已有文件请保留其他字段。此文件也保存配对密钥，不要上传。

    {
      "generatedDir": "D:/Pictures/generated",
      "pythonPath": "D:/Python/python.exe"
    }

- 配置 generatedDir 后，直接列出该目录顶层的 PNG、JPEG、WebP，跳过符号链接。按文件修改时间倒序，通过创作图库 job.json 的 external_path 匹配生成参数。确认移走后原图进入同级 gallery-trash/<标识>/，保留创作图库自己的副本。
- 未配置 generatedDir 时使用 ~/.dsh/qwen-studio/images 下的创作图库条目，移走后进入 ~/.dsh/qwen-studio/trash。
- pythonPath 指向已安装 Pillow 的 Python，生成预览并缓存在创作图库的 .thumbs。缺失时回退原文件，流量较高。
- 手工配置角色见 examples。升级旧的自定义配置时移除旧 token 和 sourceUrl，使用两端的配对功能。

## 连接与隐私

优先使用已安装的 [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)。未安装、启动超时或建立通道失败时，通过系统 OpenSSH 连接 [Pinggy](https://pinggy.io/help/)，独立密钥保存在 ~/.dsh/lan-gallery-ssh。免费隧道会限速或过期，重建时可能短暂中断。通过 [ntfy](https://docs.ntfy.sh/subscribe/api/) 发布和读取加密的临时地址。请求和返回的图片、参数在两端插件内用 AES-256-GCM 加密，第三方仍可见网络地址、时间和传输量。不得公开配对码、设备文件、私钥。

跨网只转发给独立的加密接口，不转发 Harness 控制端口。普通索引服务默认只监听 127.0.0.1:8765。旧版公开令牌不能连接默认配置。断线会保留当前页面并退避重试，返回前台时立即刷新。配对失败时检查两端的系统时间、电脑端跨网状态和网络连通性。


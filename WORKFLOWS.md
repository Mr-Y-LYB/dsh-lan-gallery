# Dshgallery v0.5.2 电脑工作流扩展

仅在需要手机自动发现工作流或发送长提示词时安装。保留已有的 0.5.2-preview.1 看图优化。需要 Node.js 20 以上和内容匹配的 0.5.0、0.5.1 或 0.5.2-preview.1 插件。本工具只更换 lib/comfy.js，不改配置、配对或图库。

1. 退出电脑端 Harness。解压到新目录，双击 tools/setup-workflows.cmd。将已安装的 dsh-lan-gallery 插件目录拖入窗口并回车。目标目录内须有 package.json、lib 和 backend。核对路径，输入 y 确认。若版本或文件校验失败，请勿强行覆盖。
2. 启动 ComfyUI 和 Harness。沿用当前 Windows 帐号下的 %USERPROFILE%\.dsh\comfy-go.json。若原先没有这个文件，先用文本编辑器创建 UTF-8 JSON，填写自己信任的工作流路径，再重启 Harness。示例中的名称和路径需自行替换。

~~~json
{
  "我的插画": "D:/ComfyUI/workflows/illustration-api.json"
}
~~~

3. 手机配对后进入「生图」或点刷新。扩展仅向配对端提供前 128 个配置项中通过结构检查的名称和标识。避免使用敏感名称，名称限制为 80 个 UTF-16 单位，不能含路径分隔符、冒号、控制或方向覆盖字符。新建配置后需重启 Harness，已有配置的内容更改可直接刷新。旧电脑插件仍可手动选择原有名称。
4. 想撤销时，先退出 Harness，再运行同一工具选同一目录，确认提示还原。保留 .dsh-gallery-workflows-backup 供校验。撤销仅还原工作流模块。

扩展通过电脑本机的 ComfyUI 接口探活，只读取机主明确列入配置的文件。发现过程不会提交任务或遍历目录。工作流文件应在 16 MiB 以内，推荐 API JSON，兼容原插件支持的部分画布格式。需有 KSampler、SaveImage 及可确定的正向 CLIPTextEncode。复杂自定义节点、模型是否安装及显存是否充足仍由 ComfyUI 在提交后判定。不要授权来源不明的工作流或把 8188 暴露到公网。手机不会收到工作流文件路径。

完整加密请求（包含提示词、任务号、种子及封装）上限为 12 KiB，超限将提示并保留文本。原插件仍有自己的字符上限。此补丁不更改插件商店索引。

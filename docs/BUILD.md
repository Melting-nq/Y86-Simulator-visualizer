# 开发、构建与验证

## 源码运行

使用 Python 3.9 或更高版本，从项目根目录执行 `python3 -B visualizer/server.py`。打开终端中显示的回环地址。保留 `--port` 选项，可指定其他本地端口。

`cpu.py` 解析并执行，`collector.py` 挂接六阶段跟踪，`server.py` 提供本地 JSON 接口。时间轴只决定要显示哪些真实快照。即使折叠了十几列，程序清单、进度和寄存器仍读取同一个真实阶段索引。

循环分析使用 Fetch 实际读取的指令字节、跳转前后的 PC 和反向条件跳转的结果。仅在连续、路径相同且确认退出的轮次建立分组。普通调用和返回划断分析区间。嵌套的内外层按动态区间决定显示范围，无法可靠区分的重叠区间保持完整。无限循环达到采集上限时没有可引用的退出点。

## 桌面构建

在干净工作区中运行。构建脚本使用固定版本和 SHA-256 校验的 Python 运行时，Windows 另用官方 Electron 二进制分发。仅构建阶段下载，桌面运行离线。构建输出与缓存目录应位于源码之外。

~~~sh
python3 -B desktop/build.py mac-arm64 --cache ../runtime-cache --out ../mac-output
python3 -B desktop/build.py win-x64 --cache ../runtime-cache --out ../windows-output
~~~

macOS 需要 Xcode Command Line Tools。Apple Silicon 使用 `mac-arm64`，Intel 目标参数为 `mac-x64`。脚本默认做本机临时签名，面向下载后的正式分发需要 Developer ID 签名与 Apple 公证。Windows 构建可从 macOS 或 Windows 打出 x64 便携档，实机验证需要 Windows。GitHub Actions 工作流可单独构建和保留候选产物，审查通过后再挂到 Release。

桌面界面使用 macOS WebKit 或 Windows Electron。启动器选择系统分配的回环端口，设置独立会话路径并限制页面导航。用户关闭窗口时，启动器关闭专用进程的标准输入并终止该进程。即使窗口异常结束，后端也会在父进程的输入管道关闭时退出。

## 验证

`tests/browser.mjs` 在独立 Chromium 配置中检查外部文件、真实历史、折叠、回滚、递归、嵌套循环与控制栏位置。先启动源码服务器，再传入本机 Chromium 可执行文件路径和测试服务地址。

~~~sh
node tests/browser.mjs /path/to/chromium http://localhost:8765
~~~

课程原评测应在持有评分资料的私有副本中运行。源文件和安装包均需使用公开白名单逐项审查，特别是新增资源、第三方运行时和发布附件。课程标准答案、会话、笔记和现场汇报文件属于本机资料。

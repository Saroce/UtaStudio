<h1 align="center">UtaStudio</h1>

<p align="center">Windows 上的日语练歌室<br>看假名，逐句跟唱，对照原唱和自己的音高，把难唱的几句挑出来再练。</p>

<p align="center">
  <a href="https://github.com/Saroce/UtaStudio/archive/refs/heads/main.zip"><strong>下载当前源码</strong></a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="使用说明.md">使用手册</a> ·
  <a href="docs/模型.md">模型安装</a> ·
  <a href="docs/开发指南.md">开发指南</a>
</p>

![UtaStudio 歌词练习页。当前句显示振假名、译文与音高曲线，左侧可切换音轨，底部波形可定位播放](docs/screenshots/practice.png)

## 快速开始

1. 在 Windows 10 / 11 x64 安装 [Python 3.12 64 位](https://www.python.org/downloads/release/python-31210/)，保留 Python Launcher 和 pip。
2. 解压 [main 源码 ZIP](https://github.com/Saroce/UtaStudio/archive/refs/heads/main.zip)，双击 `start.cmd`。首次启动会联网安装依赖，然后在浏览器打开[本机练习页](http://127.0.0.1:18327/)。推荐 Edge 或 Chrome。
3. 把一首歌和对应的 LRC 文件一起拖入页面，确认导入。点击歌词从这一句开始播放，点行末的循环按钮反复练习。

**第一首歌用音频和 LRC 就能练，无需下载模型。** 没有歌词也可以拖选一段音频循环播放，或打开「练声」直接用麦克风练长音。

> 本页介绍 `main` 分支。[v2.0.0 启动包](https://github.com/Saroce/UtaStudio/releases/tag/v2.0.0) 早于逐句报告、实时音高、网址导入和假名 PDF 等功能。老用户请先阅读[更新和备份说明](使用说明.md#启动)。

## 练一段，再听一遍

**跟上歌词。** 导入双语 LRC，或从文本、带文字层的 PDF 和支持的网页准备歌词。可以在波形上拖动句子边界，修正读音，或把带振假名的歌词[导出为 A4 PDF](使用说明.md#下载假名歌词-pdf)。

**放慢难句。** 播放速度可在 0.2–2.0 倍之间调整，升降调范围为 ±12 个半音。用 A/B 循环练一小段，或让[渐进跟唱](使用说明.md#难句本与渐进跟唱)逐轮加速。分轨后还能逐步降低原唱音量，最后跟着伴奏唱。

**对照录音。** 可以录一句、录整首，也能导入已有录音。完成原唱音高分析后，绿线显示原唱，蓝线显示自己的录音。点偏差标记回听，再决定要不要重练。

| 难句本 | 专项练声 |
| :---: | :---: |
| ![按句查看持续偏高、偏低和进入偏晚的片段](docs/screenshots/report.png) | ![练声面板显示参考音与演唱音高](docs/screenshots/voice.png) |
| 对听原唱和录音，选出几句集中练习。 | 测试稳定音域，观察长音的漂移和颤音。 |

<details>
<summary>查看整曲录音对比与音高分析</summary>

![录音对比。橙色区域标记持续的音高偏差，下面可查看起音、收尾和有效人声覆盖](docs/screenshots/recording.png)

![音高分析页与选段工具](docs/screenshots/pitch.png)

</details>

## 按需添加分析功能

播放、变速、移调、LRC 跟唱、实时音高和基础录音回听均可直接使用。需要分轨、原唱音高或自动对齐时，在首次启动后打开项目目录下的 PowerShell，按需安装模型。例如，快速分离人声并分析音高可运行以下命令。

```powershell
.\.venv\Scripts\python.exe models.py fast pitch
```

| 想做的事 | `models.py` 参数 |
| --- | --- |
| 分析已有清唱或干声的音高 | `pitch` |
| 快速分离人声与伴奏，同时分析音高 | `fast pitch` |
| 精细分离、音高分析与八度复核 | `quality fast pitch` |
| 给没有时间轴的日文歌词做快速对齐 | `align` |
| 生成日语听写草稿 | `dictation` |

高精度对齐在没有可复用的精细人声时还需要 `quality`。已有歌曲可以从「曲库 → 管理 → 追加分析」补充音轨或音高，保留之前的歌词校时。详见[模型组合、空间和离线准备](docs/模型.md)。

## 数据与隐私

- 音频分析在本机完成。安装好依赖和所需模型后可以离线练习。搜索与读取网页歌词会访问对应网站，不会把音频或录音发给歌词网站。
- 曲库和校时保存在 `library/`。保留的录音、收藏、快捷键和续练进度保存在当前浏览器。换电脑前请[备份曲库](使用说明.md#本地曲库)，并单独下载重要录音的 WAV 文件。
- 截图使用演示数据。仓库不附带歌曲、歌词库或模型权重。请使用有权处理的素材，音高和时间分析结果仅供练习参考。

## 开发与许可

[从源码运行和测试](docs/开发指南.md) · [反馈问题](https://github.com/Saroce/UtaStudio/issues) · [第三方组件](docs/模型.md#第三方组件)

自有代码采用 [MIT 许可证](LICENSE)。随附的 Signalsmith Stretch Web 保留[原作者的许可声明](Signalsmith-LICENSE.txt)。其他依赖和模型适用各自的许可。

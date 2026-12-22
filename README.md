# UtaStudio

在 Windows 上逐句练习日语歌。导入一首歌，放慢难唱的几秒，跟着假名反复唱，再展开这一句的音高曲线，听听每个音落在哪里。

**[下载 Windows x64 启动包](https://github.com/Saroce/UtaStudio/releases/latest)** · [使用说明](使用说明.md) · [模型安装](docs/模型.md) · [从源码运行](#从源码运行) · [MIT 许可](LICENSE)

![日语逐句练习，展开当前句的音域、音高曲线和参考音](docs/screenshots/practice.png)

## 先练一首歌

1. 在 Windows 10 / 11 x64 安装 [Python 3.12 64 位](https://www.python.org/downloads/release/python-31210/)，保留 Python Launcher 和 pip。推荐使用新版 Chrome 或 Edge。
2. 下载 [UtaStudio-Windows-x64.zip](https://github.com/Saroce/UtaStudio/releases/latest/download/UtaStudio-Windows-x64.zip)，完整解压到可写目录，双击 **UtaStudio.exe**。首次启动会联网从 PyPI 安装依赖。请保留整个目录。
3. 浏览器打开 [本机工作台](http://127.0.0.1:18327/) 后，点击 **导入音乐**，或拖入一首 MP3、WAV、FLAC 或 M4A。默认只保存原曲和波形。单个文件最长 20 分钟，最大 1 GB。
4. 如果手头有带时间轴的日文 LRC，可以和音乐一起拖入。进入 **歌词练习**，点击歌词定位，点右侧循环键反复练这一句。

**播放、变速、升降调、A/B 循环和 LRC 练习无需下载模型。** 想看音高、分离伴奏或自动对齐歌词时，再按下表安装相应模型。依赖和所选模型准备好后可以离线练习。

## 从听清旋律到跟唱

| 想练什么 | 在哪里操作 |
| --- | --- |
| 放慢一句，或换到舒适的调 | 在播放器选择 0.5–1.25 倍速，按半音升降调，范围为 ±12 个半音。两项独立调节。 |
| 反复练一个转音 | 在音高图上拖动框选，或标记 A、B 两点。可收藏选段，按音符、高音、低音或长音回听。 |
| 找到副歌里的高音 | 在歌词页按每句最高音筛选，点音域展开曲线，点击曲线听参考音。 |
| 从跟唱过渡到独唱 | 分轨后切换原曲、人声和伴奏，或在混音中逐渐调低人声。还可让示范和伴奏交替播放。 |
| 校正读音和时间 | 在歌词行末打开校准，修改假名，以 0.05 秒为步长调整起止时间，或整体平移时间轴。 |
| 保留练习结果 | 导出人声与伴奏、音符表、音高 CSV 或 LRC。浏览器里的收藏只保存在当前浏览器。 |

![音高分析、A/B 选段和可回听的音符卡片](docs/screenshots/pitch.png)

音高图显示主要声部，橙色片段建议复听。和声、气声、混响和滑音可能导致八度误判。音高识别不能区分真声和假声。截图使用合成旋律和原创练习句，下载包不附带歌曲或歌词。

## 按需添加分析功能

在程序目录打开 PowerShell，首次启动完成后按需执行。已导入的歌曲可在 **曲库 → 管理 → 追加分析** 中补充分轨或音高。

| 目标 | PowerShell 命令 |
| --- | --- |
| 分析已有清唱或干声的音高 | `.\.venv\Scripts\python.exe models.py pitch` |
| 快速分离并分析音高 | `.\.venv\Scripts\python.exe models.py fast pitch` |
| 精细分离、音高分析与八度复核 | `.\.venv\Scripts\python.exe models.py quality fast pitch` |
| 给日文 TXT 或文字版 PDF 做快速对齐 | `.\.venv\Scripts\python.exe models.py align` |
| 自动听写日语歌词初稿 | `.\.venv\Scripts\python.exe models.py dictation` |

对齐或听写选择默认的 **高精度对齐** 且没有可复用的精细人声时，还要安装 `quality`。可在命令末尾追加 `quality`，或在导入窗口选择 **快速对齐**。更多组合、空间占用与手动安装见[模型说明](docs/模型.md)。

<details>
<summary>查看导入选项</summary>

![导入音乐时选择歌词练习、听写、对齐方式和保留分轨](docs/screenshots/import.png)

</details>

## 从源码运行

使用 64 位 Python 3.12。在 PowerShell 中执行以下命令。无需 Node.js 或前端打包工具。

```powershell
git clone https://github.com/Saroce/UtaStudio.git
cd UtaStudio
.\start.cmd
```

也可以手动准备独立环境并以前台模式运行。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -X utf8 server.py
```

### 构建启动器与运行测试

```powershell
.\start.cmd --setup
& .\build.ps1
.\.venv\Scripts\python.exe -X utf8 -m unittest discover -s tests -v
```

构建脚本调用 Windows 的 .NET Framework 64 位 C# 编译器，在根目录生成 `UtaStudio.exe`。启动器依赖同目录下的 Python 源码、前端文件和启动脚本。测试使用临时曲库和合成音，不需要模型。

## 本地文件与常见问题

- **找不到 Python**　先执行 `py -3.12 --version`。如果系统不识别 `py`，请在 Python 安装程序里启用 Launcher。遇到运行库 DLL 缺失时，检查 [Microsoft Visual C++ x64 运行库](https://learn.microsoft.com/zh-cn/cpp/windows/latest-supported-vc-redist)。
- **没有自动打开页面**　访问 http://127.0.0.1:18327/ ，或查看程序目录的 `log.txt`。关闭所有页面且没有分析任务后，服务约五分钟退出。不同副本共用端口，切换前请等待旧服务退出。
- **备份与迁移**　关闭程序并等服务退出后，完整复制 `library/`。迁移到新路径时重新创建 `.venv/`。曲库与日志可能包含私人信息，请勿上传。程序只监听本机回环地址，请在可信设备上使用。
- **分析速度**　默认使用 CPU，精细分离可能需要较长时间。建议先用短片段试跑。自动听写、时间轴和音高均需按听感复核。

## 许可

自有代码采用 [MIT 许可证](LICENSE)。随附的 Signalsmith Stretch Web 1.3.2 保留[原作者的 MIT 声明](Signalsmith-LICENSE.txt)。Python 依赖、模型、音频和歌词各有独立的许可条件，详见[第三方组件](docs/模型.md#第三方组件)。请使用有权处理的素材。

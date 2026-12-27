@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    echo 正在创建独立环境，请确保已安装 Python 3.12 x64 和 Python Launcher。
    py -3.12 -m venv .venv
    if errorlevel 1 goto fail
)
if exist ".venv\ready" if exist ".venv\Lib\site-packages\fontTools\__init__.py" goto ready
(
    echo 首次运行或组件更新需联网安装依赖，模型另行按需下载。
    ".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements.txt
    if errorlevel 1 goto fail
    ".venv\Scripts\python.exe" -X utf8 -c "import demand, lyrics, engine, ctranslate2, tokenizers, fontTools, web_import, lyric_pdf"
    if errorlevel 1 goto fail
    echo ok>".venv\ready"
)
:ready
if "%~1"=="--setup" exit /b 0
start "" ".venv\Scripts\pythonw.exe" -X utf8 server.py
exit /b 0
:fail
echo 初始化失败。请检查 Python 3.12、网络与目录权限，然后重试。
if not "%~1"=="--setup" pause
exit /b 1

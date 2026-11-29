@echo off
rem ---------------------------------------------------------------------------
rem OneNote から ambər への変換を 1 回実行する。1 時間ごとの定時実行は
rem タスク スケジューラで設定する（docs\onenote.ja.md）。
rem
rem 手動で試す場合は、このファイルをダブルクリックする。定時実行では、
rem この .cmd ではなく pythonw.exe を直接呼び出す。
rem この .cmd を呼び出すと、**1 時間ごとにコマンドプロンプトのウィンドウが開く**ため。
rem ---------------------------------------------------------------------------
setlocal

rem 次の 2 行は、利用者の環境に合わせて書き換える。
set "OUT=%USERPROFILE%\Documents\amber\OneNote"
set "LOGFILE=%LOCALAPPDATA%\onenote2md.log"

rem ログファイルは保存ディレクトリの外に置く。ambər のノートの一覧は .md 以外のファイルも
rem 表示するため、保存ディレクトリの中に置くとノートと一緒に表示されるため。
if not exist "%OUT%" mkdir "%OUT%"

py -3 "%~dp0onenote2md.py" --out "%OUT%" --sync --prune --log "%LOGFILE%"
set RC=%ERRORLEVEL%

if not "%RC%"=="0" (
    echo.
    echo 変換に失敗しました。理由は "%LOGFILE%" の末尾に記録されています。
)
exit /b %RC%

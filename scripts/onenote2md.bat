@echo off
rem OneNote のノートブックを ambər に取り込む。**利用者の操作は 1 回だけとする**（依頼 610）。
rem
rem   ダブルクリック          小さいウィンドウが表示される。選択して「取り込む」を押下する
rem   .onepkg をドロップ      ウィンドウを表示せずに、そのまま取り込む
rem
rem ネットワークに接続できない端末でも動く。必要なのは Python だけである
rem （pywin32 と 32bit の Python は不要。OneNote に COM で接続する方法は外したため）。
rem
rem **最初に `chcp 65001` を実行する。** 日本語版 Windows の初期設定の文字コードは cp932 で、
rem 切り替えないとセクションの名前が文字化けして表示されるため。
setlocal
chcp 65001 >nul 2>&1
set "HERE=%~dp0"

rem **Python は `py`、`python` の順に探す。** `py` が入っていない端末があるため。
set "PY="
where py >nul 2>&1 && set "PY=py -3"
if not defined PY (where python >nul 2>&1 && set "PY=python")
if not defined PY (
    echo Python が見つかりません。
    echo python.org の Windows installer で Python をインストールしてから、もう一度実行してください。
    pause
    exit /b 1
)

if "%~1"=="" (
    rem 引数が無い場合（ダブルクリックで起動した場合）は、ウィンドウを表示する。
    %PY% "%HERE%onenote2md.py"
    exit /b %errorlevel%
)

rem ファイルがドロップされた場合は、初期設定の出力先へそのまま取り込む。
rem **ambər の初期設定の保存ディレクトリの下には作らない**（利用者の決定）。
rem 「ドキュメント」の下に OneNote を作り、利用者が ambər で保存ディレクトリとして追加する仕組みである。
set "OUT=%USERPROFILE%\Documents\OneNote"
:loop
if "%~1"=="" goto done
echo === %~1
%PY% "%HERE%onenote2md.py" --out "%OUT%" "%~1"
if errorlevel 1 set "BAD=1"
shift
goto loop
:done
echo.
if defined BAD (
    echo 取り込みに失敗したファイルがあります。理由は上の行に表示されています。
) else (
    echo 取り込みました: %OUT%
    echo ambər の 設定 →「保存ディレクトリの追加・変更・削除」で、このフォルダを追加すると、ノートを参照できます。
)
pause

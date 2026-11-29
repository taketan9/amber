@echo off
rem amber のデスクトップ版を、ソースから起動する（Windows）。
rem
rem     gui\run.bat
rem
rem `run.sh` と同じ処理を行う。**処理を追加する際は、両方に追加する。**
rem 片方だけを直すと、片方の環境でだけ動作しなくなるため。
rem
rem 起動の前にエンジン（amber-server）をビルドする。`cargo test` は実行ファイルを
rem 更新しないため、ビルドしないとソースの修正が反映されないため。
rem
rem `vendor\` の有無も確認する。Monaco・vim・図のライブラリはそこに置き、git には
rem 入れていない。`vendor\` が無いまま起動すると、デスクトップ版の中身が真っ白になり、
rem 原因が画面のどこにも表示されないため。
setlocal
cd /d "%~dp0.."

cargo build -p amber-server
if errorlevel 1 goto :fail

cd gui
if not exist node_modules (
    call npm install
    if errorlevel 1 goto :fail
)
if not exist vendor\monaco (
    call node vendor.js
    if errorlevel 1 goto :fail
)

call npm start
if errorlevel 1 goto :fail
endlocal
exit /b 0

:fail
echo.
echo 起動に失敗しました。必要なもの: rustup / cargo と Node.js。
echo   cargo  : https://rustup.rs
echo   node   : https://nodejs.org
endlocal
exit /b 1

@echo off
chcp 65001 >nul
rem FDE-QGC：編譯並執行「隊形檔格式 v1」C++ 單元測試（不依賴 Qt；沿用 build_cpptest.bat 的方式）
rem /std:c++20 使用 C++20、/utf-8 讓中文原始碼正確編譯、/W4 最高警告等級、/WX 警告視為錯誤。
call "%~dp0msvc_env.bat"
if not exist E:\FDE-QGC-Work\build\claude-cpptest mkdir E:\FDE-QGC-Work\build\claude-cpptest
cd /d E:\FDE-QGC-Work\build\claude-cpptest
cl /nologo /std:c++20 /EHsc /O2 /W4 /WX /utf-8 /I E:\FDE-QGC-Work\qgroundcontrol-v5.1.5\custom\src E:\FDE-QGC-Work\qgroundcontrol-v5.1.5\custom\tests\FormationFormatTest.cpp E:\FDE-QGC-Work\qgroundcontrol-v5.1.5\custom\src\FdeFormationFormat.cc /Fe:FormationFormatTest.exe
if errorlevel 1 exit /b 1
.\FormationFormatTest.exe

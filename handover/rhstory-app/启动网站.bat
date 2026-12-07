@echo off
chcp 65001 >nul
title AI 短剧工厂 - 一键成片 / 成片转会
cd /d "E:\video project\youtube视频工作\rhstory-app"
echo ============================================
echo   AI 短剧工厂 正在启动...
echo   启动后浏览器会自动打开 http://localhost:3311
echo   关闭本窗口即停止网站
echo ============================================
start "" http://localhost:3311
node server.js
pause

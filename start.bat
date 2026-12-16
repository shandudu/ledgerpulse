@echo off
chcp 65001 >nul
echo ============================================
echo   LedgerPulse 多资产投资记账 - 一键启动
echo ============================================
echo.
echo [1/2] 启动 Python FastAPI 后端 (http://127.0.0.1:8000) ...
start "LedgerPulse Backend" cmd /k "cd /d %~dp0backend && .venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload"

echo [2/2] 启动 React PWA 前端 (http://localhost:5173) ...
start "LedgerPulse Frontend" cmd /k "cd /d %~dp0frontend && npm run dev"

echo.
echo 启动完成后，请在浏览器打开: http://localhost:5173
echo 手机与电脑连同一 Wi-Fi 时，可访问前端终端里显示的 Network 地址，并「添加到主屏幕」作为 App 使用。
pause

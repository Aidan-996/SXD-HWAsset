# -*- coding: utf-8 -*-
"""install.bat 追加 [7] 自检：启动后等 6 秒打印采集端日志尾部"""
import io

P = r"C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent\install.bat"
raw = io.open(P, "r", encoding="gbk").read()

ANCHOR = "echo."
ADD = (
    "echo   [7] 自检：等待采集端启动并输出日志...\r\n"
    "timeout /t 6 /nobreak >nul\r\n"
    "powershell -NoProfile -Command \"Write-Host '      ---- 采集端日志（最新 3 行）----'; "
    "Get-Content (Join-Path $env:LOCALAPPDATA 'HwAsset\\agent.log') -Tail 3 | "
    "ForEach-Object { Write-Host ('      ' + $_) }\"\r\n"
    "\r\n"
)

if "[7] 自检" not in raw:
    assert ANCHOR in raw
    raw = raw.replace(ANCHOR, ADD + ANCHOR, 1)
    io.open(P, "w", encoding="gbk", newline="").write(raw)

chk = io.open(P, "r", encoding="gbk").read().splitlines()
i = [n for n, l in enumerate(chk) if "[7] 自检" in l][0]
for l in chk[i:i + 5]:
    print(l)

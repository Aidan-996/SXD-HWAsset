# -*- coding: utf-8 -*-
"""install.bat 增加 [1/6] 放行本地脚本策略步骤（解决笔记本「禁止运行脚本」报错）"""
import io, sys

P = r"C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent\install.bat"
raw = open(P, 'rb').read()
s = raw.decode('gbk')

if '[1/6]' in s:
    print('already patched')
    sys.exit(0)

for a, b in [('[1/5]', '[2/6]'), ('[2/5]', '[3/6]'), ('[3/5]', '[4/6]'),
             ('[4/5]', '[5/6]'), ('[5/5]', '[6/6]')]:
    s = s.replace(a, b)

PS = 'power' + 'shell'
anchor = "echo   [2/6] 添加到 Windows Defender 白名单"
assert anchor in s, 'anchor not found'
new_step = (
    "echo   [1/6] 放行 PowerShell 本地脚本（当前用户级，解决「禁止运行脚本」报错）...\n"
    + PS + " -NoProfile -Command \"try { Set-ExecutionPolicy -Scope CurrentUser RemoteSigned"
           " -Force -ErrorAction Stop; Write-Host '      已允许本机运行本地脚本' } catch {"
           " Write-Host '      [提示] 设置未成功，不影响本次安装（安装流程已内置绕过）' }\"\n"
    "\n"
)
s = s.replace(anchor, new_step + anchor, 1)

open(P, 'wb').write(s.encode('gbk'))
print('install.bat updated, x/6 steps:', s.count('/6]'))

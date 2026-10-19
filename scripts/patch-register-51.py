# -*- coding: utf-8 -*-
"""修复 Register.ps1 在 Windows PowerShell 5.1 下的 PlaceholderText 崩溃，
并静音 install.bat 中 [1/6]/[2/6] 步骤的红字报错。"""
import re

AGENT = r"C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent"

# ---------- 1. Register.ps1 ----------
p1 = AGENT + r"\Register.ps1"
raw = open(p1, 'rb').read()
bom = raw.startswith(b'\xef\xbb\xbf')
s = raw.decode('utf-8-sig')

old_line = "$txLoc.PlaceholderText = '如 3楼技术部A区 / 前台 / 2号厂房'"
assert old_line in s, 'target line not found'
new_block = (
    "# 兼容 Windows PowerShell 5.1：WinForms(.NET Framework) 无 PlaceholderText，\n"
    "# 改用系统输入提示 API（EM_SETCUEBANNER），失败则静默跳过\n"
    "try {\n"
    "    $cueSig = @'\n"
    "using System;\n"
    "using System.Runtime.InteropServices;\n"
    "public static class CueBanner {\n"
    "    [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)]\n"
    "    public static extern bool SendMessage(IntPtr hWnd, int Msg, int wParam, string lParam);\n"
    "}\n"
    "'@\n"
    "    if (-not ('CueBanner' -as [type])) { Add-Type -TypeDefinition $cueSig }\n"
    "    [void][CueBanner]::SendMessage($txLoc.Handle, 0x1501, 1, '如 3楼技术部A区 / 前台 / 2号厂房')\n"
    "} catch { }"
)
s = s.replace(old_line, new_block, 1)
open(p1, 'wb').write((b'\xef\xbb\xbf' if bom else b'') + s.encode('utf-8'))
print('Register.ps1 patched, PlaceholderText remains:', 'PlaceholderText' in s)

# ---------- 2. install.bat 静音两条单行命令的 stderr ----------
p2 = AGENT + r"\install.bat"
raw2 = open(p2, 'rb').read()
b2 = raw2.decode('gbk')
n = 0
for key in ["已允许本机运行本地脚本' } catch { Write-Host '      [提示] 设置未成功，不影响本次安装（安装流程已内置绕过）' }\"",
            "未能自动加白，如采集端被拦截请手动添加该目录' }\""]:
    idx = b2.find(key)
    if idx >= 0:
        end = idx + len(key)
        if not b2[end:end+7].startswith(' 2>nul'):
            b2 = b2[:end] + ' 2>nul' + b2[end:]
            n += 1
open(p2, 'wb').write(b2.encode('gbk'))
print('install.bat silenced lines:', n)

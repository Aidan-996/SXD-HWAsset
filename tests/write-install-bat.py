import os
base = r'C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent'
src = open(os.path.join(base, 'install.bat.tmp'), encoding='utf-8').read().replace('\r\n', '\n').replace('\n', '\r\n')
open(os.path.join(base, 'install.bat'), 'wb').write(src.encode('gbk'))
os.remove(os.path.join(base, 'install.bat.tmp'))

# 同步生成测试副本（跳过计划任务与后台启动两行）
out = []
for ln in src.split('\r\n'):
    if ln.startswith('schtasks /Create') or ln.startswith('start "" /min'):
        out.append('rem TEST ' + ln)
    else:
        out.append(ln)
os.makedirs(r'C:\tmp_iwtest', exist_ok=True)
open(r'C:\tmp_iwtest\install-test.bat', 'wb').write('\r\n'.join(out).encode('gbk'))
open(r'C:\tmp_iwtest\HwAssetAgent.ps1', 'wb').write(
    open(os.path.join(base, 'HwAssetAgent.ps1'), 'rb').read())
print('OK', os.path.getsize(os.path.join(base, 'install.bat')))

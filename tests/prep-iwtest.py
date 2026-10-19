import os
src = open(r'C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent\install.bat', 'rb').read().decode('gbk')
os.makedirs(r'C:\tmp_iwtest', exist_ok=True)
open(r'C:\tmp_iwtest\HwAssetAgent.ps1', 'wb').write(
    open(r'C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent\HwAssetAgent.ps1', 'rb').read())
# 测试副本：跳过计划任务注册与后台启动两行，只验证交互流程与配置写入
lines = src.split('\r\n')
out = []
for ln in lines:
    if ln.startswith('schtasks /Create'):
        out.append('rem TEST ' + ln)
    elif ln.startswith('start "" /min'):
        out.append('rem TEST ' + ln)
    else:
        out.append(ln)
data = '\r\n'.join(out)
open(r'C:\tmp_iwtest\install-test.bat', 'wb').write(data.encode('gbk'))
print('prepared')

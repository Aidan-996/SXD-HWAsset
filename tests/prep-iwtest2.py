import os, shutil, sys

SRC = r'C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent'
DST = r'C:\tmp_iwtest2'
if os.path.isdir(DST):
    shutil.rmtree(DST, ignore_errors=True)
os.makedirs(DST, exist_ok=True)

shutil.copy(os.path.join(SRC, 'HwAssetAgent.ps1'), DST)

src = open(os.path.join(SRC, 'install.bat'), 'rb').read().decode('gbk')
# 测试副本：跳过计划任务注册与后台常驻启动，避免影响本机
src = src.replace('schtasks /Create', 'rem TEST schtasks /Create')
src = src.replace('start "" /min powershell', 'rem TEST start powershell')
# 测试副本指向本机已启动的服务，便于验证配置写入与上报
src = src.replace('http://192.168.188.112:8899', 'http://127.0.0.1:8899')
open(os.path.join(DST, 'install-test.bat'), 'wb').write(src.encode('gbk'))

# 输入：只给部门与姓名（不回显 IP、不输密钥）→ 验证默认值生效
open(os.path.join(DST, 'in.txt'), 'wb').write('测试部\r\n王五\r\n'.encode('gbk'))
print('prepared ok')

import os, shutil

SRC = r'C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent'
DST = r'C:\tmp_iwtest3'
if os.path.isdir(DST):
    shutil.rmtree(DST, ignore_errors=True)
os.makedirs(DST, exist_ok=True)
shutil.copy(os.path.join(SRC, 'HwAssetAgent.ps1'), DST)

src = open(os.path.join(SRC, 'install.bat'), 'rb').read().decode('gbk')
src = src.replace('schtasks /Create', 'rem TEST schtasks /Create')
src = src.replace('start "" /min powershell', 'rem TEST start powershell')
open(os.path.join(DST, 'install-test.bat'), 'wb').write(src.encode('gbk'))
open(os.path.join(DST, 'in.txt'), 'wb').write('财务部\r\n赵六\r\n'.encode('gbk'))
print('prepared (真实内置地址 192.168.188.112)')

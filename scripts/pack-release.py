# -*- coding: utf-8 -*-
"""打包正式发行包：服务端完整包 + 采集端客户端包（不含任何微信小程序内容）"""
import os, zipfile

ROOT = r"C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34"
SRC = os.path.join(ROOT, "dist", "SXD-HWAsset")
AGENT = os.path.join(ROOT, "hwasset", "agent")
OUT = os.path.join(ROOT, "dist")

EXCLUDE_DIRS = {".git", "__pycache__"}
EXCLUDE_EXT = {".log"}


def skip(path):
    ext = os.path.splitext(path)[1].lower()
    if ext in EXCLUDE_EXT:
        return True
    low = path.replace("\\", "/")
    for seg in ("/shots/", "/backup/", "/backups/", "/screens/", "/activity/"):
        if seg in low:
            return True
    return False


def pack(zipname, base_dir, prefix, excludes=()):
    zp = os.path.join(OUT, zipname)
    if os.path.exists(zp):
        os.remove(zp)
    n = 0
    with zipfile.ZipFile(zp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for dirpath, dirnames, filenames in os.walk(base_dir):
            dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
            for f in filenames:
                full = os.path.join(dirpath, f)
                rel = os.path.relpath(full, base_dir)
                if skip(rel):
                    continue
                if any(rel.replace("\\", "/").startswith(e) for e in excludes):
                    continue
                z.write(full, prefix + "/" + rel.replace("\\", "/"))
                n += 1
    print(zipname, "->", n, "files,", round(os.path.getsize(zp) / 1048576, 2), "MB")


# 1) 服务端完整包（含 node 运行时与 node_modules，排除运行数据/日志/测试/备份）
pack("SXD-HWAsset-IT硬件资产管理系统-v5.0.0.zip", SRC, "SXD-HWAsset",
     excludes=("data/", "logs/", "tests/", "shots/", "backup/", "miniprogram/", "docs/"))

# 2) 采集端客户端包（install.bat 必须保持 GBK + CRLF）
zp = os.path.join(OUT, "SXD-HWAsset-采集端(客户端)-v5.0.0.zip")
if os.path.exists(zp):
    os.remove(zp)
names = sorted(os.listdir(AGENT))
with zipfile.ZipFile(zp, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for f in names:
        z.write(os.path.join(AGENT, f), "SXD-HWAsset-采集端/" + f)
print("SXD-HWAsset-采集端(客户端)-v5.0.0.zip ->", len(names), "files,",
      round(os.path.getsize(zp) / 1024, 1), "KB")

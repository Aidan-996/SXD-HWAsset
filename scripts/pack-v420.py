# -*- coding: utf-8 -*-
"""打包 v4.2.0 服务端完整包（采集端无变更，客户端包沿用 v4.1.0）"""
import os, zipfile

ROOT = r"C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34"
SRC = os.path.join(ROOT, "dist", "SXD-HWAsset")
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
    print(zipname, "->", n, "files,", round(os.path.getsize(zp) / 1048576, 1), "MB")

pack("SXD-HWAsset-IT硬件资产管理系统-v4.2.0.zip", SRC, "SXD-HWAsset",
     excludes=("data/", "logs/", "tests/", "shots/", "backup/", "miniprogram/"))

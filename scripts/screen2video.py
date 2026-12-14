#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""截图序列 -> MP4 录像(真实时间轴)
用法: python3 screen2video.py <deviceId|all> <YYYYMMDD> [maxGap秒]
输出: /opt/hwasset/data/videos/<deviceId>/<date>.mp4
"""
import sys, os, glob, subprocess

FFMPEG = '/usr/local/bin/ffmpeg'
SCREENS = '/opt/hwasset/data/screens'
OUTDIR = '/opt/hwasset/data/videos'

def ts_of(path):
    t = os.path.splitext(os.path.basename(path))[0]
    t = ''.join(ch for ch in t if ch.isdigit())[:6]
    if len(t) != 6: return None
    return int(t[:2])*3600 + int(t[2:4])*60 + int(t[4:6])

def build(device, date, max_gap):
    frames = sorted(glob.glob(os.path.join(SCREENS, device, date, '*.jpg')))
    if len(frames) < 2:
        print('[skip] %s/%s: %d frames' % (device[:8], date, len(frames)))
        return False
    out_dir = os.path.join(OUTDIR, device)
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, date + '.mp4')
    lst = out + '.txt'
    with open(lst, 'w') as f:
        for i, fr in enumerate(frames):
            dur = ''
            if i + 1 < len(frames):
                a, b = ts_of(frames[i]), ts_of(frames[i+1])
                gap = (b - a) if (b is not None and a is not None and b > a) else 1
                dur = '\nduration %g' % min(max(gap, 0.5), max_gap)
            f.write("file '%s'%s\n" % (fr, dur))
        f.write("file '%s'\nduration 1\n" % frames[-1])
    r = subprocess.run([FFMPEG, '-y', '-f', 'concat', '-safe', '0', '-i', lst,
                        '-c:v', 'libx264', '-r', '10', '-pix_fmt', 'yuv420p',
                        '-vf', 'scale=1280:-2', out],
                       capture_output=True, text=True)
    os.remove(lst)
    if r.returncode == 0 and os.path.exists(out):
        print('[ok] %s/%s -> %s (%.1f MB, %d frames)' % (
            device[:8], date, out, os.path.getsize(out)/1048576, len(frames)))
        return True
    print('[fail] %s: %s' % (device[:8], r.stderr[-300:]))
    return False

if __name__ == '__main__':
    if len(sys.argv) < 3:
        print('usage: screen2video.py <deviceId|all> <YYYYMMDD> [maxGap=30]')
        sys.exit(1)
    dev, date = sys.argv[1], sys.argv[2]
    gap = float(sys.argv[3]) if len(sys.argv) > 3 else 30.0
    devices = os.listdir(SCREENS) if dev == 'all' else [dev]
    ok = sum(1 for d in devices if build(d, date, gap))
    print('done: %d/%d' % (ok, len(devices)))

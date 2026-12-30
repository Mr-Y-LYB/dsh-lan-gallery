#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""为主机生成缩略图。单张接受 src dst [size]，批量接受最多三组 src dst size。

只依赖 Pillow；失败时非零退出，host 会回退成原图。
"""

import os
import sys

from PIL import Image


def make(src, dst, size):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    tmp = f"{dst}.{os.getpid()}.tmp"
    try:
        with Image.open(src) as original:
            original.draft("RGB", (size, size))
            img = original.convert("RGB")
            img.thumbnail((size, size), Image.LANCZOS)
            img.save(tmp, "JPEG", quality=72 if size <= 256 else 86, optimize=True, progressive=True)
        os.replace(tmp, dst)
        print(os.path.getsize(dst))
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def main() -> int:
    args = sys.argv[1:]
    if len(args) == 2:
        args.append("512")
    if not args or len(args) % 3 or len(args) > 9:
        return 2
    failed = False
    for i in range(0, len(args), 3):
        try:
            make(args[i], args[i + 1], int(args[i + 2]))
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            failed = True
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())

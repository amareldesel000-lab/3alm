#!/usr/bin/env python3
"""يولّد شعار الموقع وأيقوناته من صورة اللوحة الأصلية.
   - logo-mark.png : الشكل بخلفية شفافة (للترويسة والفوتر على الثيم الغامق والفاتح)
   - icon-192 / icon-512 : مربع أبيض والشكل يملأ الإطار
   - icon-maskable-512 : خلفية بيضاء كاملة والشكل داخل المنطقة الآمنة (80%)
   - apple-touch-icon-180 : مربع أبيض بهامش بسيط (iOS يدوّر الحواف بنفسه)
   - favicon-16 / 32 / 48 + favicon.ico : قصّة الرأس والكتف (الشكل الكامل يتحول لعجينة في 16 بكسل)
"""
import os
from PIL import Image
import numpy as np

SRC = '/downloads/image-7873f500.jpg'
OUT = '/tmp/p/3alm-mysql/frontend/public/icons'
os.makedirs(OUT, exist_ok=True)

src = Image.open(SRC).convert('RGB')
W, H = src.size
M = 200
canvas = Image.new('RGB', (W + 2 * M, H + 2 * M), (255, 255, 255))
canvas.paste(src, (M, M))

# مناطق القص في إحداثيات الصورة الأصلية
REGION_FIG = (40, 118, 600, 690)      # الشكل كامل + الكرة، مع قطع خطوط الظل الباهتة أسفل اللوحة
REGION_BUST = (150, 118, 470, 450)    # الرأس والكتف


def clean(im):
    """يحوّل الألوان الباهتة (خطوط السرعة الرمادية/الأزرق الفاتح) إلى أبيض."""
    a = np.asarray(im).astype(int)
    mx = a.max(axis=2)
    mn = a.min(axis=2)
    a[(mx >= 185) & ((mx - mn) <= 85)] = [255, 255, 255]
    return Image.fromarray(a.astype('uint8'))


def content_box(im, thr=60):
    a = np.asarray(im.convert('RGB')).astype(int)
    d = (255 - a).max(axis=2)
    ys, xs = np.where(d > thr)
    return xs.min(), ys.min(), xs.max(), ys.max()


def cropped(region):
    x0, y0, x1, y1 = [v + M for v in region]
    return clean(canvas.crop((x0, y0, x1, y1)))


def to_square(im, pad=0.08, thr=60):
    """يقص مربعًا حول المحتوى (بهامش نسبي) ويعيده بخلفية بيضاء."""
    x0, y0, x1, y1 = content_box(im, thr)
    side = int(round(max(x1 - x0 + 1, y1 - y0 + 1) * (1 + 2 * pad)))
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    m = side
    big = Image.new('RGB', (im.width + 2 * m, im.height + 2 * m), (255, 255, 255))
    big.paste(im, (m, m))
    return big.crop((m + cx - side // 2, m + cy - side // 2, m + cx - side // 2 + side, m + cy - side // 2 + side))


def with_alpha(sq):
    a = np.asarray(sq.convert('RGB')).astype(float)
    alpha = np.clip((255 - a.max(axis=2)) / 22.0, 0, 1)
    return Image.fromarray(np.dstack([a.astype('uint8'), (alpha * 255).astype('uint8')]), 'RGBA')


def fit(im, size, content_frac=0.84):
    """يضع الصورة داخل مربع size بحيث يملأ المحتوى content_frac منه (خلفية بيضاء)."""
    sq = to_square(im, pad=0.04)
    inner = max(1, int(round(size * content_frac)))
    tile = Image.new('RGB', (size, size), (255, 255, 255))
    tile.paste(sq.resize((inner, inner), Image.LANCZOS), ((size - inner) // 2, (size - inner) // 2))
    return tile


def fit_maskable(im, size=512, safe=0.80):
    """خلفية بيضاء كاملة، والمحتوى داخل دائرة الأمان (نصف قطر safe/2 من الحجم)."""
    sq = to_square(im, pad=0.0)
    a = np.asarray(sq.convert('RGB')).astype(int)
    d = (255 - a).max(axis=2)
    ys, xs = np.where(d > 60)
    w = xs.max() - xs.min() + 1
    h = ys.max() - ys.min() + 1
    R = (size * safe) / 2.0 * 0.92                    # هامش إضافي داخل الدائرة
    k = (2 * R) / ((w ** 2 + h ** 2) ** 0.5)          # القطر الكامل للمحتوى داخل الدائرة
    inner = max(1, int(round(max(w, h) * k)))
    tile = Image.new('RGB', (size, size), (255, 255, 255))
    tile.paste(sq.resize((inner, inner), Image.LANCZOS), ((size - inner) // 2, (size - inner) // 2))
    return tile


fig = cropped(REGION_FIG)
bust = cropped(REGION_BUST)

# الشعار الشفاف للترويسة
mark = with_alpha(to_square(fig, pad=0.05)).resize((512, 512), Image.LANCZOS)
mark.save(f'{OUT}/logo-mark.png')
mark.resize((256, 256), Image.LANCZOS).save(f'{OUT}/logo-mark-256.png')

# أيقونات التطبيق: خلفية بيضاء
fit(fig, 192, 0.86).save(f'{OUT}/icon-192.png')
fit(fig, 512, 0.86).save(f'{OUT}/icon-512.png')
fit(fig, 180, 0.82).save(f'{OUT}/apple-touch-icon-180.png')
fit_maskable(fig, 512, 0.80).save(f'{OUT}/icon-maskable-512.png')

# فافيكون: قصّة الرأس والكتف (الشكل الكامل يصبح غير مقروء في 16 بكسل)
for s in (16, 32, 48):
    fit(bust, s, 0.92).save(f'{OUT}/favicon-{s}.png')
fit(bust, 48, 0.92).save(f'{OUT}/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])

print('wrote', sorted(os.listdir(OUT)))

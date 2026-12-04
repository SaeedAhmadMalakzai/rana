# Builds the Rana brand files: symbol, wordmark, lockups, app icon, favicon, and the TS module the web app draws from.
import json, math, os, re, sys
sys.path.insert(0, '.')
import glyphs
from rana import wedge, f2, FULL, SMALL, BLUE, BLUE_D, ORANGE, ORANGE_D, INK, LAT_BASE, PS_BASE

OUT = sys.argv[1]; TS = sys.argv[2]; ICON = sys.argv[3]
os.makedirs(OUT, exist_ok=True)

def parts(spec):
    """Ray paths, the lit part of the last ray, and its open orange remainder, in a 64-unit box."""
    rays = [wedge(spec['cx'], spec['cy'], spec['r0'], L, a0, a1) for a0, a1, L in spec['rays']]
    a0, a1, lit, full = spec['gap']
    rays.append(wedge(spec['cx'], spec['cy'], spec['r0'], lit, a0, a1))
    h = spec['sw'] / 2; da = math.degrees(h / ((lit + full) / 2))
    gap = wedge(spec['cx'], spec['cy'], lit + spec['sw'] * 1.3 + h, full - h, a0 + da, a1 - da)
    return rays, gap

def bbox_of(paths, pad):
    xs=[];ys=[]
    for d in paths:
        x0,y0,x1,y1 = glyphs.bbox(d); xs += [x0,x1]; ys += [y0,y1]
    return min(xs)-pad, min(ys)-pad, max(xs)+pad, max(ys)+pad

def symbol_svg(spec, dark=False, vb=None, bg=None, size=None):
    rays, gap = parts(spec)
    f = BLUE_D if dark else BLUE; o = ORANGE_D if dark else ORANGE
    x0,y0,x1,y1 = vb or bbox_of(rays+[gap], spec['sw'])
    w, h = x1-x0, y1-y0
    sz = f' width="{size}" height="{size}"' if size else ''
    b = f'<rect x="{f2(x0)}" y="{f2(y0)}" width="{f2(w)}" height="{f2(h)}" fill="{bg}"/>' if bg else ''
    body = ''.join(f'<path d="{d}" fill="{f}"/>' for d in rays)
    body += f'<path d="{gap}" fill="none" stroke="{o}" stroke-width="{spec["sw"]}"/>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{f2(x0)} {f2(y0)} {f2(w)} {f2(h)}"{sz}>{b}{body}</svg>'

LAT = glyphs.load('lat-lf700.svg'); PS = glyphs.load('ps-kufi.svg')
# Pashto moved onto the Latin baseline, then placed after "Rana" with a 0.32 em space.
LAT_W = 244
PS_X = LAT_W + 32; PS_DY = LAT_BASE - PS_BASE
def shift(d, dx, dy):
    nums = iter(re.findall(r'-?\d+(?:\.\d+)?|[MLCZ]', d))
    out=[]; 
    toks = re.findall(r'[MLCZ]|-?\d+(?:\.\d+)?', d)
    vals=[]; res=[]
    i=0
    while i < len(toks):
        t=toks[i]
        if t in 'MLCZ': res.append(t); i+=1; continue
        x=float(toks[i])+dx; y=float(toks[i+1])+dy; res.append(f'{f2(x)} {f2(y)}'); i+=2
    s=' '.join(res)
    return re.sub(r'([MLC]) ', r'\1', s).replace(' Z', 'Z')
lat_paths = [g['d'] for g in LAT]
ps_letters = [shift(g['d'], PS_X, PS_DY) for g in PS if g['id'] != 'glyph-0-1']
ps_ring = [shift(g['d'], PS_X, PS_DY) for g in PS if g['id'] == 'glyph-0-1']
wx0, wy0, wx1, wy1 = bbox_of(lat_paths + ps_letters + ps_ring, 0)

def wordmark_svg(dark=False, height=None):
    c = '#FFFFFF' if dark else INK; o = ORANGE_D if dark else ORANGE
    w, h = wx1 - wx0, wy1 - wy0
    hh = f' height="{height}"' if height else ''
    body = ''.join(f'<path d="{d}"/>' for d in lat_paths + ps_letters)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{f2(wx0)} {f2(wy0)} {f2(w)} {f2(h)}"{hh}>'
            f'<g fill="{c}">{body}</g>' + ''.join(f'<path d="{d}" fill="{o}"/>' for d in ps_ring) + '</svg>')

def lockup_svg(dark=False, bg=None):
    rays, gap = parts(FULL)
    sx0, sy0, sx1, sy1 = bbox_of(rays + [gap], FULL['sw'] / 2)
    cap = 75
    s = (cap * 1.42) / (sy1 - sy0)          # symbol a little taller than the capitals
    sym_w = (sx1 - sx0) * s
    tx = -sx0 * s; ty = LAT_BASE + 2 - sy1 * s  # symbol stands on the baseline
    gapx = 30
    f = BLUE_D if dark else BLUE; o = ORANGE_D if dark else ORANGE; c = '#FFFFFF' if dark else INK
    sym = f'<g transform="translate({f2(tx)} {f2(ty)}) scale({f2(s)})">' + ''.join(f'<path d="{d}" fill="{f}"/>' for d in rays) + f'<path d="{gap}" fill="none" stroke="{o}" stroke-width="{FULL["sw"]}"/></g>'
    words = f'<g transform="translate({f2(sym_w + gapx)} 0)"><g fill="{c}">' + ''.join(f'<path d="{d}"/>' for d in lat_paths + ps_letters) + '</g>' + ''.join(f'<path d="{d}" fill="{o}"/>' for d in ps_ring) + '</g>'
    top = min(ty + sy0 * s, wy0) - 6; bot = wy1 + 6; right = sym_w + gapx + wx1 + 6
    b = f'<rect x="-6" y="{f2(top)}" width="{f2(right + 6)}" height="{f2(bot - top)}" fill="{bg}"/>' if bg else ''
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 {f2(top)} {f2(right + 6)} {f2(bot - top)}">{b}{sym}{words}</svg>'

# App icon: the symbol on white, rays rising from the lower-left with room around them.
def app_icon_svg(size=None):
    rays, gap = parts(FULL)
    sx0, sy0, sx1, sy1 = bbox_of(rays + [gap], FULL['sw'] / 2)
    side = max(sx1 - sx0, sy1 - sy0) / 0.70
    cx = (sx0 + sx1) / 2; cy = (sy0 + sy1) / 2
    vb = (cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2)
    return symbol_svg(FULL, vb=vb, bg='#FFFFFF', size=size)

files = {
    'rana-symbol.svg': symbol_svg(FULL),
    'rana-symbol-dark.svg': symbol_svg(FULL, dark=True, bg=INK),
    'rana-symbol-small.svg': symbol_svg(SMALL),
    'rana-wordmark.svg': wordmark_svg(),
    'rana-wordmark-dark.svg': wordmark_svg(dark=True),
    'rana-lockup.svg': lockup_svg(),
    'rana-lockup-dark.svg': lockup_svg(dark=True, bg=INK),
    'rana-app-icon.svg': app_icon_svg(),
}
for n, s in files.items():
    open(os.path.join(OUT, n), 'w').write(s + '\n')
# Favicon: the small symbol, square box
srays, sgap = parts(SMALL)
x0, y0, x1, y1 = bbox_of(srays + [sgap], SMALL['sw'] / 2)
side = max(x1 - x0, y1 - y0); vb = (x0, y1 - side, x0 + side, y1)
open(ICON, 'w').write(symbol_svg(SMALL, vb=vb) + '\n')

# TS module for the web app
rays, gap = parts(FULL)
fb = bbox_of(rays + [gap], FULL['sw'] / 2)
sb = vb
ts = f'''// Rana's symbol and wordmark as path data (generated by design/brand/rana/build_brand.py; do not edit by hand).
// Symbol: rays of light rising from the lower-left corner, drawn like bars of different lengths. The lowest
// ray is lit only part of the way: the rest of it, the open orange outline, is what is still missing.
// Wordmark: "Rana" (Libre Franklin Bold) and رڼا (Noto Kufi Arabic Bold) as outlines; the ring under ڼ,
// a letter Pashto has and Dari does not, is the orange of what is missing.

export const SYMBOL = {json.dumps(dict(viewBox=f"{f2(fb[0])} {f2(fb[1])} {f2(fb[2]-fb[0])} {f2(fb[3]-fb[1])}", rays=rays, gap=gap, stroke=FULL['sw'], origin=[FULL['cx'], FULL['cy']]), indent=2)} as const;

export const SYMBOL_SMALL = {json.dumps(dict(viewBox=f"{f2(sb[0])} {f2(sb[1])} {f2(sb[2]-sb[0])} {f2(sb[3]-sb[1])}", rays=srays, gap=sgap, stroke=SMALL['sw']), indent=2)} as const;

export const WORDMARK = {json.dumps(dict(viewBox=f"{f2(wx0)} {f2(wy0)} {f2(wx1-wx0)} {f2(wy1-wy0)}", latin=lat_paths, pashto=ps_letters, ring=ps_ring), indent=2)} as const;
'''
open(TS, 'w').write(ts)
print('ok', {n: len(s) for n, s in files.items()}, 'ts', len(ts))

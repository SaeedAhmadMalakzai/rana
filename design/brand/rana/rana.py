import math, sys
sys.path.insert(0, '.')
import glyphs
BLUE='#2E5BFF'; BLUE_D='#8FA5FF'; ORANGE='#FF5A1F'; ORANGE_D='#FF7A4D'; INK='#11161C'
def f2(v): return f'{v:.2f}'.rstrip('0').rstrip('.')
def wedge(cx,cy,r0,r1,a0,a1):
    t0,t1=math.radians(a0),math.radians(a1)
    p=lambda r,t:(cx+r*math.cos(t),cy+r*math.sin(t))
    pts=[p(r0,t0),p(r1,t0),p(r1,t1),p(r0,t1)]
    return 'M'+'L'.join(f'{f2(x)} {f2(y)}' for x,y in pts)+'Z'
# Rays rise from the bottom-left corner. The lowest one is lit only part of the way: the rest of it,
# the part still in the dark, is the open orange outline (what is missing).
FULL = dict(cx=3, cy=61, r0=11, rays=[(-87,-71,50),(-64,-48,58),(-41,-25,44)], gap=(-18,-2,31,55), sw=1.9)
SMALL = dict(cx=2, cy=62, r0=9, rays=[(-88,-66,52),(-58,-36,60)], gap=(-27,-4,32,58), sw=3.2)
def symbol(spec=FULL, dark=False, cls=False):
    s=spec; fill = BLUE_D if dark else BLUE; orange = ORANGE_D if dark else ORANGE
    out=[]
    for i,(a0,a1,L) in enumerate(s['rays']):
        c = f' class="ray r{i}"' if cls else ''
        out.append(f'<path{c} d="{wedge(s["cx"],s["cy"],s["r0"],L,a0,a1)}" fill="{fill}"/>')
    a0,a1,lit,full = s['gap']
    c = ' class="ray rg"' if cls else ''
    out.append(f'<path{c} d="{wedge(s["cx"],s["cy"],s["r0"],lit,a0,a1)}" fill="{fill}"/>')
    # the outline sits inside the wedge's far part; inset by half the stroke so it does not grow the shape
    h=s['sw']/2; da=math.degrees(h/((lit+full)/2))
    c = ' class="gapline"' if cls else ''
    out.append(f'<path{c} d="{wedge(s["cx"],s["cy"],lit+s["sw"]*1.3+h,full-h,a0+da,a1-da)}" fill="none" stroke="{orange}" stroke-width="{s["sw"]}" stroke-linejoin="miter"/>')
    return ''.join(out)

LAT = glyphs.load('lat-lf700.svg')
PS = glyphs.load('ps-kufi.svg')
LAT_BASE = 96.59375; PS_BASE = 128.203125
def word_latin(dark=False, tx=0, ty=0, s=1.0):
    c = '#FFFFFF' if dark else INK
    return f'<g transform="translate({f2(tx)} {f2(ty)}) scale({s})" fill="{c}">'+''.join(f'<path d="{g["d"]}"/>' for g in LAT)+'</g>'
def word_pashto(dark=False, tx=0, ty=0, s=1.0, ring='round'):
    c = '#FFFFFF' if dark else INK; o = ORANGE_D if dark else ORANGE
    parts=[]
    for g in PS:
        if g['id']=='glyph-0-1':  # the ring below ڼ
            if ring=='ink': parts.append(f'<path d="{g["d"]}" fill="{c}"/>')
            elif ring=='round': parts.append(f'<path d="{g["d"]}" fill="{o}"/>')
            elif ring=='square':
                x0,y0,x1,y1=glyphs.bbox(g['d']); w=min(x1-x0,y1-y0)*0.92; cx=(x0+x1)/2; cy=(y0+y1)/2; sw=5.6
                parts.append(f'<rect x="{f2(cx-w/2+sw/2)}" y="{f2(cy-w/2+sw/2)}" width="{f2(w-sw)}" height="{f2(w-sw)}" fill="none" stroke="{o}" stroke-width="{sw}"/>')
        else:
            parts.append(f'<path d="{g["d"]}" fill="{c}"/>')
    return f'<g transform="translate({f2(tx)} {f2(ty)}) scale({s})">'+''.join(parts)+'</g>'

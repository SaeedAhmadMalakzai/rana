import re
def _bake(d, tx, ty, s=1.0):
    toks = re.findall(r'[MLCZ]|-?\d+(?:\.\d+)?', d)
    out=[]; nums=[]
    def flush():
        for i in range(0,len(nums),2):
            out.append(f'{nums[i]*s+tx:.2f} {nums[i+1]*s+ty:.2f}')
        nums.clear()
    for t in toks:
        if t in 'MLCZ':
            flush(); out.append(t)
        else:
            nums.append(float(t))
    flush()
    # drop the repeated "M x y" hb-view appends after Z
    s2=' '.join(out)
    s2=re.sub(r'Z M [-\d.]+ [-\d.]+ ?$', 'Z', s2.strip())
    s2=re.sub(r'Z M ([-\d.]+ [-\d.]+) (?=M|$)', 'Z ', s2)
    return s2.replace(' Z','Z').replace('M ','M').replace('L ','L').replace('C ','C')
def load(svgfile, scale=1.0):
    t=open(svgfile).read()
    defs={m.group(1): m.group(2) for m in re.finditer(r'<g id="(glyph-[\d-]+)">\s*<path d="([^"]*)"', t)}
    uses=[(m.group(1), float(m.group(2)), float(m.group(3))) for m in re.finditer(r'<use xlink:href="#(glyph-[\d-]+)" x="([-\d.]+)" y="([-\d.]+)"', t)]
    res=[]
    for gid,x,y in uses:
        d=defs.get(gid,'')
        if not d.strip(): continue
        res.append({'id':gid,'d':_bake(d, x*scale, y*scale, scale)})
    return res
def bbox(d):
    nums=[float(v) for v in re.findall(r'-?\d+(?:\.\d+)?', d)]
    xs=nums[0::2]; ys=nums[1::2]
    return min(xs),min(ys),max(xs),max(ys)

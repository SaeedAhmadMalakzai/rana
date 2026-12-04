import json, math, sys
def dp(pts, eps):
    if len(pts) < 3: return pts
    (x1,y1),(x2,y2) = pts[0], pts[-1]
    dx,dy = x2-x1, y2-y1; L = math.hypot(dx,dy) or 1e-12
    dmax, idx = 0, 0
    for i in range(1,len(pts)-1):
        x,y = pts[i]; d = abs(dy*x - dx*y + x2*y1 - y2*x1)/L
        if d > dmax: dmax, idx = d, i
    if dmax > eps:
        return dp(pts[:idx+1],eps)[:-1] + dp(pts[idx:],eps)
    return [pts[0], pts[-1]]
def rings(geom):
    if geom['type']=='Polygon': return [geom['coordinates'][0]]
    return [p[0] for p in geom['coordinates']]
def run(path, key, filt, W, eps, minarea):
    fs=[f for f in json.load(open(path))['features'] if filt(f['properties'])]
    allp=[pt for f in fs for r in rings(f['geometry']) for pt in r]
    lo0,lo1=min(p[0] for p in allp),max(p[0] for p in allp); la0,la1=min(p[1] for p in allp),max(p[1] for p in allp)
    k=math.cos(math.radians((la0+la1)/2)); sx=W/((lo1-lo0)*k); H=(la1-la0)*sx
    out={'viewBox':f'0 0 {W} {round(H)}','lon0':lo0,'lat1':la1,'k':k,'s':sx,'shapes':[]}
    for f in fs:
        d=''
        for r in rings(f['geometry']):
            pts=[((x-lo0)*k*sx,(la1-y)*sx) for x,y in r]
            area=abs(sum(pts[i][0]*pts[i-1][1]-pts[i-1][0]*pts[i][1] for i in range(len(pts))))/2
            if area<minarea: continue
            m=len(pts)//2
            s=dp(pts[:m+1],eps)[:-1]+dp(pts[m:],eps)
            if len(s)<4: continue
            d+='M'+'L'.join(f'{x:.0f} {y:.0f}' for x,y in s[:-1])+'Z'
        cx=sum(p[0] for p in allp if 0)/1 if 0 else None
        out['shapes'].append({'id':f['properties'][key],'name':f['properties'].get(key.replace('pcode','name')),'d':d})
    return out
mode=sys.argv[1]
if mode=='country':
    o=run(sys.argv[2]+'/afg_admin1.geojson','adm1_pcode',lambda p:True,640,1.2,4)
else:
    provs=sys.argv[3].split(',')
    o=run(sys.argv[2]+'/afg_admin2.geojson','adm2_pcode',lambda p:p['adm1_pcode'] in provs,720,1.0,4)
json.dump(o,open(sys.argv[-1],'w'))
print(o['viewBox'], len(o['shapes']), sum(len(s['d']) for s in o['shapes']), 'chars', 'scale', round(o['s'],2),'lon0',round(o['lon0'],3),'lat1',round(o['lat1'],3),'k',round(o['k'],4))

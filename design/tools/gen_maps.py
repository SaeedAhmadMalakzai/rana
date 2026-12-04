import json, re, sys, math
S=sys.argv[1]
ev=json.load(open(f'{S}/event.json')); co=json.load(open(f'{S}/country.json'))
# average delivered coverage across items with need (from sample_data.txt)
cov={}; fam={}
for line in open(f'{S}/sample_data.txt'):
    m=re.match(r'(AF\d{4}) (.+?)\s{2,}.*fam\s*(\d+).*\|\| (.*)',line)
    if not m: continue
    vals=[int(x) for x in re.findall(r'\((\d+)%\)',m[4])]
    cov[m[1]]=sum(vals)/len(vals); fam[m[1]]=int(m[3])
def centroid(d):
    pts=[tuple(map(float,p.split())) for p in re.split('[MLZ]',d.split('Z')[0]) if p.strip()]
    return sum(p[0] for p in pts)/len(pts), sum(p[1] for p in pts)/len(pts)
def proj(o,lon,lat): return (lon-o['lon0'])*o['k']*o['s'], (o['lat1']-lat)*o['s']
PAL={
 'light':dict(bg='#FFFFFF',none='#EEF0F3',edge='#FFFFFF',prov='#9AA1AB',scale=[(25,'#C2380F'),(50,'#EE7246'),(75,'#F7B394'),(90,'#FCE1D4'),(101,'#DCE2FB')],label='#0F1217',halo='#FFFFFF',epi='#0F1217'),
 'dark':dict(bg='#0D1117',none='#1A2029',edge='#0D1117',prov='#3B4553',scale=[(25,'#FF5A36'),(50,'#E8803A'),(75,'#9C6B3F'),(90,'#4A4E3E'),(101,'#2C4A5A')],label='#E8ECF1',halo='#0D1117',epi='#FFFFFF'),
 'mono':dict(bg='#FFFFFF',none='#F2F2F2',edge='#FFFFFF',prov='#111111',scale=[(25,'#B3001B'),(50,'#E0606F'),(75,'#9C9C9C'),(90,'#C8C8C8'),(101,'#E4E4E4')],label='#111111',halo='#FFFFFF',epi='#111111'),
}
def color(p,c):
    for lim,col in p['scale']:
        if c<lim: return col
def event_svg(theme, labels=True, font=11):
    p=PAL[theme]; vb=ev['viewBox']; out=[f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}"><rect width="100%" height="100%" fill="{p["bg"]}"/>']
    for s in ev['shapes']:
        fill=color(p,cov[s['id']]) if s['id'] in cov else p['none']
        out.append(f'<path d="{s["d"]}" fill="{fill}" stroke="{p["edge"]}" stroke-width="1.2" stroke-linejoin="round"/>')
    # province outlines: draw each province's districts again with no fill, thicker stroke is wrong; approximate by none
    ex,ey=proj(ev,70.8087,34.7106)
    out.append(f'<circle cx="{ex:.0f}" cy="{ey:.0f}" r="14" fill="none" stroke="{p["epi"]}" stroke-width="1.5" stroke-dasharray="3 3"/><circle cx="{ex:.0f}" cy="{ey:.0f}" r="4.5" fill="{p["epi"]}"/>')
    if labels:
        for s in ev['shapes']:
            if fam.get(s['id'],0)>=60 or s['id'] in ('AF1501','AF0601'):
                x,y=centroid(s['d']); nm=s['name']
                out.append(f'<text x="{x:.0f}" y="{y:.0f}" text-anchor="middle" font-family="Helvetica Neue,Arial,sans-serif" font-size="{font}" font-weight="600" fill="{p["label"]}" stroke="{p["halo"]}" stroke-width="3" paint-order="stroke">{nm}</text>')
    out.append('</svg>'); return ''.join(out)
for t in PAL: open(f'{S}/assets/map-event-{t}.svg','w').write(event_svg(t))
open(f'{S}/assets/map-event-light-nolabels.svg','w').write(event_svg('light',labels=False))
# country
aff={'AF15':'#C2380F','AF06':'#C2380F','AF07':'#EE7246'}
flood={'AF14':'#F7B394','AF13':'#F7B394'}  # Khost, Nuristan illustrative flood
def country_svg(dark=False):
    bg,none,edge=('#0D1117','#1A2029','#0D1117') if dark else ('#FFFFFF','#E9ECF0','#FFFFFF')
    o=[f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{co["viewBox"]}"><rect width="100%" height="100%" fill="{bg}"/>']
    for s in co['shapes']:
        f=aff.get(s['id']) or flood.get(s['id']) or none
        o.append(f'<path d="{s["d"]}" fill="{f}" stroke="{edge}" stroke-width="1" stroke-linejoin="round"/>')
    o.append('</svg>'); return ''.join(o)
open(f'{S}/assets/map-country-light.svg','w').write(country_svg())
open(f'{S}/assets/map-country-dark.svg','w').write(country_svg(True))
print({k:round(v) for k,v in cov.items()})

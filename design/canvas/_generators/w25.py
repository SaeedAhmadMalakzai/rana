from webparts import *
def item(ic, name, need, d, p, unit):
    gap = need - d - p
    return f'''<div style="display: flex; flex-direction: column; gap: 6px; padding: 12px 0; border-bottom: 1px solid #E4E6EA;">
  <div style="display: flex; align-items: center; gap: 10px; font-size: 14px;">{icon(ic,18)}<span style="flex: 1; font-weight: 500;">{name}</span><span style="color: #B5320C; font-weight: 600;">{gap:,}</span><span style="font-size: 12px; color: #6B727C;">of {need:,} {unit}</span></div>
  {bar(round(100*d/need,1), round(100*p/need,1), 8)}
</div>'''
def drow(name, prov, fam, miss, bg, fg='#FFFFFF', sel=False):
    st = 'background: #F0F1F4;' if sel else ''
    return f'<a href="W25-GapMap.dc.html" style="display: grid; grid-template-columns: 16px minmax(0, 1fr) 70px 64px; gap: 10px; align-items: center; padding: 9px 8px; border-bottom: 1px solid #E4E6EA; font-size: 13px; color: #0F1217; text-decoration: none; {st}"><span style="width: 14px; height: 14px; background: {bg};"></span><span style="display: flex; flex-direction: column;"><span style="font-weight: 500;">{name}</span><span style="font-size: 11px; color: #6B727C;">{prov}</span></span><span style="text-align: right;">{fam}</span><span style="text-align: right; font-weight: 600;">{miss}</span></a>'
legend_scale = '''<div style="display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); font-size: 11px; color: #4B525C; gap: 2px; width: 360px;">
  <span style="display: flex; flex-direction: column; gap: 4px;"><span style="height: 10px; background: #C2380F;"></span>over 75%</span>
  <span style="display: flex; flex-direction: column; gap: 4px;"><span style="height: 10px; background: #EE7246;"></span>50–75%</span>
  <span style="display: flex; flex-direction: column; gap: 4px;"><span style="height: 10px; background: #F7B394;"></span>25–50%</span>
  <span style="display: flex; flex-direction: column; gap: 4px;"><span style="height: 10px; background: #FCE1D4;"></span>10–25%</span>
  <span style="display: flex; flex-direction: column; gap: 4px;"><span style="height: 10px; background: #DCE2FB;"></span>covered</span>
</div>'''
body = pub_header('map') + f'''
<div style="border-bottom: 1px solid #E4E6EA;"><div style="max-width: 1360px; margin: 0 auto; padding: 16px 40px; box-sizing: border-box; display: flex; flex-wrap: wrap; align-items: center; gap: 10px;">
  <h1 style="margin: 0 16px 0 0; font-size: 22px; font-weight: 600; letter-spacing: -0.02em;">Gap map</h1>
  {selectbox('Kunar–Nangarhar earthquake',260)}
  <span style="width: 1px; height: 24px; background: #E4E6EA; margin: 0 6px;"></span>
  <span role="group" aria-label="Item" style="display: flex; flex-wrap: wrap; gap: 6px;">{chip('All items',True)}{chip('Cash')}{chip('Tents')}{chip('Repair kits')}{chip('Food')}{chip('Hygiene')}{chip('Blankets')}</span>
  <span role="group" aria-label="Colour by" style="margin-left: auto; display: inline-flex; border: 1px solid #D5D8DD; border-radius: 6px; overflow: hidden; font-size: 13px;"><a href="W25-GapMap.dc.html" aria-pressed="true" style="padding: 8px 12px; background: #0F1217; color: #FFFFFF; text-decoration: none;">Share missing</a><a href="W25-GapMap.dc.html" aria-pressed="false" style="padding: 8px 12px; color: #0F1217; text-decoration: none;">Families without</a></span>
</div></div>
<div style="max-width: 1360px; margin: 0 auto; padding: 24px 40px 64px; box-sizing: border-box; display: flex; flex-wrap: wrap; gap: 32px;">
  <section aria-label="Map" style="flex: 999 1 640px; min-width: 0; display: flex; flex-direction: column; gap: 14px;">
    <div style="position: relative; border: 1px solid #E4E6EA;">
      <img src="/_blob/5442ee21e955e53889e6b74e5f2d4fb6" alt="Map of Kunar, Nangarhar and Laghman districts coloured by share of need still missing for all items; Noorgal is selected; Chapa Darah, Khas Kunar and Dawlat Shah are darkest" style="width: 100%; height: auto; display: block;">
      <div style="position: absolute; top: 12px; right: 12px; display: flex; flex-direction: column; border: 1px solid #D5D8DD; border-radius: 6px; background: #FFFFFF;"><a href="W25-GapMap.dc.html" aria-label="Zoom in" style="width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; color: #0F1217; border-bottom: 1px solid #D5D8DD; font-size: 18px; text-decoration: none;">+</a><a href="W25-GapMap.dc.html" aria-label="Zoom out" style="width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; color: #0F1217; font-size: 18px; text-decoration: none;">−</a></div>
      <div style="position: absolute; left: 12px; bottom: 12px; display: flex; gap: 6px;"><a href="W25-GapMap.dc.html" style="{BTN_SM} background: #FFFFFF; height: 32px;">Districts</a><a href="W25-GapMap.dc.html" style="{BTN_SM} background: #FFFFFF; height: 32px;">Villages (zoom in)</a></div>
    </div>
    <div style="display: flex; flex-wrap: wrap; justify-content: space-between; gap: 16px; align-items: flex-end;">
      <div style="display: flex; flex-direction: column; gap: 6px;"><span style="font-size: 12px; color: #4B525C;">Share of need still missing, all items (average of item shares)</span>{legend_scale}</div>
      <span style="font-size: 12px; color: #6B727C; max-width: 420px;">Dot: epicentre (USGS). Grey: not affected. District lines: OCHA COD-AB 2026. Updated 12 Sep 2025, 14:20. <a href="W06-OpenData.dc.html">Download as GeoJSON</a></span>
    </div>
    <section aria-labelledby="list-h" style="display: flex; flex-direction: column; gap: 6px; padding-top: 12px;">
      <div style="display: flex; justify-content: space-between; align-items: baseline;"><h2 id="list-h" style="margin: 0; font-size: 16px; font-weight: 600;">The same data as a list</h2><span style="font-size: 12px; color: #6B727C;">District · families affected · missing overall</span></div>
      <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 32px;">
        <div>{drow('Dawlat Shah','Laghman','30','80%','#C2380F')}{drow('Chapa Darah','Kunar','86','76%','#C2380F')}{drow('Khas Kunar','Kunar','509','65%','#EE7246')}{drow('Kuz Kunar','Nangarhar','69','61%','#EE7246')}{drow('Noorgal','Kunar','4,551','58%','#EE7246',sel=True)}</div>
        <div>{drow('Dara-e-Nur','Nangarhar','998','49%','#F7B394')}{drow('Alingar','Laghman','73','39%','#F7B394')}{drow('Chawkay','Kunar','1,863','27%','#F7B394')}{drow('Narang','Kunar','189','17%','#FCE1D4')}{drow('Sarkani','Kunar','143','7%','#DCE2FB','#1A2F99')}</div>
      </div>
      <a href="W02-Emergency.dc.html" style="font-size: 14px; padding-top: 6px;">All 17 districts with every item</a>
    </section>
  </section>
  <aside aria-labelledby="sel-h" style="flex: 1 1 360px; max-width: 420px; display: flex; flex-direction: column; gap: 16px; border-left: 1px solid #E4E6EA; padding-left: 32px;">
    <div style="display: flex; justify-content: space-between; align-items: flex-start;"><div style="display: flex; flex-direction: column; gap: 4px;">{kicker('SELECTED DISTRICT · AF1514')}<h2 id="sel-h" style="margin: 0; font-size: 26px; font-weight: 600; letter-spacing: -0.02em;">Noorgal, Kunar</h2></div><a href="W25-GapMap.dc.html" aria-label="Close" style="{BTN_SM} width: 36px; justify-content: center; padding: 0;">×</a></div>
    <div style="display: flex; gap: 28px;"><span style="display: flex; flex-direction: column;"><span style="font-size: 24px; font-weight: 600; color: #B5320C;">58%</span><span style="font-size: 12px; color: #6B727C;">missing overall</span></span><span style="display: flex; flex-direction: column;"><span style="font-size: 24px; font-weight: 600;">4,551</span><span style="font-size: 12px; color: #6B727C;">families, all homes destroyed</span></span><span style="display: flex; flex-direction: column;"><span style="font-size: 24px; font-weight: 600;">5</span><span style="font-size: 12px; color: #6B727C;">organisations</span></span></div>
    {legend()}
    <div>{item('cash','Multi-purpose cash',4551,315,79,'families')}{item('tent','Family tents',4551,1373,171,'tents')}{item('hygiene','Hygiene kits',4551,1859,65,'kits')}{item('blanket','Blankets',18204,9669,170,'blankets')}{item('food','Food baskets',4551,2555,609,'baskets')}</div>
    <p style="margin: 0; font-size: 13px; color: #4B525C;">Shelter repair kits: no damaged homes recorded here.</p>
    <div style="display: flex; gap: 8px;"><a href="W03-District.dc.html" style="{BTN_DARK} height: 40px;">Open district page</a><a href="W09-Pledge.dc.html" style="{BTN_LINE} height: 40px;">Pledge to fill a gap</a></div>
  </aside>
</div>''' + footer()
write('W25-GapMap.dc.html','Gap map · ReliefLedger', web(body), 1440, 1400, fonts=GEIST, style=WEBSTYLE)

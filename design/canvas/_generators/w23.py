from webparts import *
def frame(cap, inner):
    return f'''<div style="width: 390px; flex-shrink: 0; display: flex; flex-direction: column;">
  <div style="height: 30px; font-family: Geist, system-ui, sans-serif; font-size: 12px; color: #4B525C; display: flex; align-items: center;">{cap}</div>
  <div style="width: 390px; background: #FFFFFF; font-family: Geist, system-ui, sans-serif; color: #0F1217; font-variant-numeric: tabular-nums; overflow: hidden;">{inner}</div>
</div>'''
HDR = f'''<header style="height: 56px; padding: 0 16px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #E4E6EA;">
  <a href="W01-Home.dc.html" style="display: flex; align-items: center; gap: 8px; color: #0F1217;">{logo(22)}<span style="font-size: 16px; font-weight: 600; letter-spacing: -0.015em;">ReliefLedger</span></a>
  <span style="display: flex; gap: 4px;"><a href="W18-Search.dc.html" aria-label="Search" style="width: 44px; height: 44px; display: flex; align-items: center; justify-content: center;"><svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="#0F1217" stroke-width="1.5"></circle><path d="m11 11 3.5 3.5" stroke="#0F1217" stroke-width="1.5"></path></svg></a><a href="W23-PhoneWidth.dc.html" aria-label="Menu" style="width: 44px; height: 44px; display: flex; align-items: center; justify-content: center;"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 5h14M2 9h14M2 13h14" stroke="#0F1217" stroke-width="1.6"></path></svg></a></span>
</header>'''
P = 'padding: 0 16px;'
def ibar(name, d, p, miss, of=''):
    return f'<div style="display: flex; flex-direction: column; gap: 6px; padding: 10px 0; border-bottom: 1px solid #E4E6EA;"><div style="display: flex; justify-content: space-between; font-size: 13px;"><span style="font-weight: 500;">{name}</span><span><span style="color: #B5320C; font-weight: 600;">{miss}</span> <span style="color: #6B727C; font-size: 12px;">{of}</span></span></div>{bar(d,p,8)}</div>'
# frame 1: home
home = HDR + f'''<div style="{P} padding-top: 22px; display: flex; flex-direction: column; gap: 12px;">
  {kicker('AFGHANISTAN · 12 SEP 2025')}
  <h1 style="margin: 0; font-size: 30px; line-height: 1.1; font-weight: 600; letter-spacing: -0.03em;">Two active emergencies. <span style="color: #B5320C;">3,880 families</span> still have no shelter and no promise of one.</h1>
  <p style="margin: 0; font-size: 15px; line-height: 1.5; color: #4B525C;">Every delivery is recorded against the need in each district. What is left over is the gap.</p>
  <img src="/_blob/d486b021e5c062edf0778f02fe611ce5" alt="Map of Afghanistan with the earthquake districts in the east and flood provinces shaded" style="width: 100%; height: auto; display: block; margin-top: 4px;">
  {legend()}
</div>
<section style="{P} padding-top: 24px; display: flex; flex-direction: column;">
  <h2 style="margin: 0; font-size: 18px; font-weight: 600; padding-bottom: 10px; border-bottom: 1px solid #0F1217;">Active emergencies</h2>
  <div style="padding: 14px 0 6px; display: flex; flex-direction: column; gap: 4px;"><a href="W02-Emergency.dc.html" style="font-size: 18px; font-weight: 600; color: #0F1217;">Kunar–Nangarhar earthquake</a><span style="font-size: 12px; color: #6B727C;">Day 12 · M6.0 · 8,573 families · 6,340 homes destroyed</span></div>
  {ibar('Cash',12.7,7.5,'6,842')}{ibar('Shelter repair kits',31.2,7.4,'1,368')}{ibar('Family tents',34.2,5.3,'3,833')}
  <div style="padding: 18px 0 6px; display: flex; flex-direction: column; gap: 4px;"><a href="W02-Emergency.dc.html" style="font-size: 18px; font-weight: 600; color: #0F1217;">Eastern flash floods</a><span style="font-size: 12px; color: #6B727C;">Day 26 · 8 provinces · 622 families</span></div>
  {ibar('Hygiene kits',38.6,15.3,'287')}{ibar('Family tents',36.6,21.4,'47')}{ibar('Food baskets',75.6,9.6,'92')}
  <a href="W26-Emergencies.dc.html" style="padding: 16px 0 28px; font-size: 14px; font-weight: 500;">All emergencies</a>
</section>'''
# frame 2: emergency, grid collapses to one item at a time
def drow(name, prov, fam, miss, sub, bg, fg='#FFFFFF'):
    return f'<a href="W03-District.dc.html" style="display: grid; grid-template-columns: minmax(0, 1fr) 54px 108px; align-items: stretch; border-bottom: 1px solid #FFFFFF; color: #0F1217; text-decoration: none; min-height: 52px;"><span style="display: flex; flex-direction: column; justify-content: center; padding: 6px 0;"><span style="font-size: 14px; font-weight: 500;">{name}</span><span style="font-size: 11px; color: #6B727C;">{prov}</span></span><span style="display: flex; align-items: center; justify-content: flex-end; padding-right: 10px; font-size: 13px;">{fam}</span><span style="display: flex; flex-direction: column; justify-content: center; padding: 0 10px; background: {bg}; color: {fg};"><span style="font-size: 15px; font-weight: 600;">{miss}</span><span style="font-size: 11px; opacity: 0.9;">{sub}</span></span></a>'
emer = HDR + f'''<div style="{P} padding-top: 16px; display: flex; flex-direction: column; gap: 10px;">
  <span style="font-size: 12px; color: #6B727C;"><a href="W26-Emergencies.dc.html">Emergencies</a> / Eastern region</span>
  <span>{tag('Active response · day 12','warn')}</span>
  <h1 style="margin: 0; font-size: 28px; line-height: 1.1; font-weight: 600; letter-spacing: -0.03em;">Kunar–Nangarhar earthquake</h1>
  <span style="font-size: 12px; color: #4B525C;">M6.0 · 31 Aug 2025, 23:47 · updated 12 Sep, 14:20</span>
  <p style="margin: 4px 0 0; font-size: 15px; line-height: 1.5;"><span style="color: #B5320C; font-weight: 600;">3,833 families</span> whose homes were destroyed have neither a tent nor a promise of one.</p>
  <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 16px; padding: 14px 0; border-top: 1px solid #E4E6EA; border-bottom: 1px solid #E4E6EA;">
    <span style="display: flex; flex-direction: column;"><span style="font-size: 22px; font-weight: 600;">60,011</span><span style="font-size: 12px; color: #6B727C;">people affected</span></span>
    <span style="display: flex; flex-direction: column;"><span style="font-size: 22px; font-weight: 600;">6,340</span><span style="font-size: 12px; color: #6B727C;">homes destroyed</span></span>
    <span style="display: flex; flex-direction: column;"><span style="font-size: 22px; font-weight: 600;">1,986</span><span style="font-size: 12px; color: #6B727C;">people killed</span></span>
    <span style="display: flex; flex-direction: column;"><span style="font-size: 22px; font-weight: 600;">14</span><span style="font-size: 12px; color: #6B727C;">organisations reporting</span></span>
  </div>
  <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;"><a href="W09-Pledge.dc.html" style="{BTN_DARK} height: 44px; font-size: 14px;">Pledge to fill a gap</a><a href="W06-OpenData.dc.html" style="{BTN_LINE} height: 44px; font-size: 14px;">Download CSV</a></div>
</div>
<section style="{P} padding-top: 26px; display: flex; flex-direction: column;">
  <h2 style="margin: 0; font-size: 18px; font-weight: 600; padding-bottom: 10px; border-bottom: 1px solid #0F1217;">What is still missing</h2>
  {ibar('Multi-purpose cash',12.7,7.5,'6,842','families')}{ibar('Shelter repair kits',31.2,7.4,'1,368','kits')}{ibar('Family tents',34.2,5.3,'3,833','tents')}
  <div style="padding: 10px 0;">{legend()}</div>
</section>
<section style="padding-top: 18px; display: flex; flex-direction: column;">
  <div style="{P} display: flex; flex-direction: column; gap: 8px;"><h2 style="margin: 0; font-size: 18px; font-weight: 600;">Gaps by district</h2><span style="font-size: 12px; color: #4B525C;">On a phone the grid shows one item at a time. Swipe the items.</span></div>
  <div role="tablist" aria-label="Item" style="display: flex; gap: 6px; padding: 12px 16px; overflow: hidden; white-space: nowrap;">{chip('Tents',True)}{chip('Cash')}{chip('Repair kits')}{chip('Food')}{chip('Hygiene')}{chip('Blankets')}</div>
  <div style="{P}">
    <div style="display: grid; grid-template-columns: minmax(0, 1fr) 54px 108px; font-size: 11px; color: #4B525C; padding: 6px 0; border-bottom: 1px solid #0F1217;"><span>District</span><span style="text-align: right; padding-right: 10px;">Families</span><span style="padding-left: 10px;">Tents missing</span></div>
    {drow('Noorgal','Kunar','4,551','3,007','30% delivered','#EE7246')}
    {drow('Chawkay','Kunar','1,863','419','49% delivered','#F7B394','#0F1217')}
    {drow('Dara-e-Nur','Nangarhar','998','214','38% delivered','#EE7246')}
    {drow('Khas Kunar','Kunar','509','99','14% delivered','#EE7246')}
    {drow('Narang','Kunar','189','4','71% delivered','#FCE1D4','#0F1217')}
    {drow('Sarkani','Kunar','143','Covered','83% delivered','#DCE2FB','#1A2F99')}
    <a href="W02-Emergency.dc.html" style="display: block; padding: 14px 0 28px; font-size: 14px; font-weight: 500;">All 17 districts</a>
  </div>
</section>'''
# frame 3: district
def vrow(n, fam, t, f):
    return f'<div style="display: grid; grid-template-columns: minmax(0, 1fr) 60px 64px 56px; gap: 6px; padding: 10px 0; border-bottom: 1px solid #E4E6EA; font-size: 13px;"><span style="font-weight: 500;">{n}</span><span style="text-align: right;">{fam}</span><span style="text-align: right; color: #B5320C; font-weight: 600;">{t}</span><span style="text-align: right; color: #B5320C;">{f}</span></div>'
dist = HDR + f'''<div style="{P} padding-top: 16px; display: flex; flex-direction: column; gap: 10px;">
  <span style="font-size: 12px; color: #6B727C;"><a href="W02-Emergency.dc.html">Kunar–Nangarhar earthquake</a> / Kunar</span>
  <h1 style="margin: 0; font-size: 30px; font-weight: 600; letter-spacing: -0.03em;">Noorgal</h1>
  <span style="font-size: 12px; color: #4B525C;">AF1514 · 4,551 families · every home destroyed</span>
  <div style="display: flex; gap: 24px; padding: 12px 0; border-top: 1px solid #E4E6EA; border-bottom: 1px solid #E4E6EA;"><span style="display: flex; flex-direction: column;"><span style="font-size: 22px; font-weight: 600; color: #B5320C;">58%</span><span style="font-size: 12px; color: #6B727C;">missing overall</span></span><span style="display: flex; flex-direction: column;"><span style="font-size: 22px; font-weight: 600;">37%</span><span style="font-size: 12px; color: #6B727C;">delivered</span></span><span style="display: flex; flex-direction: column;"><span style="font-size: 22px; font-weight: 600;">5</span><span style="font-size: 12px; color: #6B727C;">organisations</span></span></div>
</div>
<section style="{P} padding-top: 22px; display: flex; flex-direction: column;">
  <h2 style="margin: 0; font-size: 18px; font-weight: 600; padding-bottom: 10px; border-bottom: 1px solid #0F1217;">Items</h2>
  {ibar('Multi-purpose cash',6.9,1.7,'4,157','families')}{ibar('Family tents',30.2,3.8,'3,007','tents')}{ibar('Hygiene kits',40.8,1.4,'2,627','kits')}{ibar('Blankets',53.1,0.9,'8,365','blankets')}{ibar('Food baskets',56.1,13.4,'1,387','baskets')}
  <span style="font-size: 12px; color: #6B727C; padding-top: 10px;">Shelter repair kits: no damaged homes recorded here.</span>
</section>
<section style="{P} padding-top: 24px; display: flex; flex-direction: column;">
  <h2 style="margin: 0; font-size: 18px; font-weight: 600; padding-bottom: 6px;">Villages</h2>
  <div style="display: grid; grid-template-columns: minmax(0, 1fr) 60px 64px 56px; gap: 6px; font-size: 11px; color: #4B525C; padding: 6px 0; border-bottom: 1px solid #0F1217;"><span>Village</span><span style="text-align: right;">Families</span><span style="text-align: right;">Tents miss.</span><span style="text-align: right;">Food miss.</span></div>
  {vrow('Noorgal centre','1,180','520','210')}{vrow('Sayedergad','760','560','260')}{vrow('Wetran','610','540','250')}{vrow('Mazar Dara','540','300','150')}{vrow('Wadir','310','285','140')}{vrow('Shalatak','240','220','95')}{vrow('Kandi','85','62','30')}{vrow('8 smaller places','826','520','252')}
  <a href="W03-District.dc.html" style="padding: 14px 0 6px; font-size: 14px; font-weight: 500;">Who delivered here</a>
  <a href="W09-Pledge.dc.html" style="{BTN_DARK} margin: 10px 0 28px; height: 44px;">Pledge to fill a gap</a>
</section>'''
notes = '''<div style="width: 390px; flex-shrink: 0; font-family: Geist, system-ui, sans-serif; color: #0F1217; padding-top: 30px; display: flex; flex-direction: column; gap: 12px; font-size: 14px; line-height: 1.55;">
  <h2 style="margin: 0; font-size: 20px; font-weight: 600;">Rules for small screens</h2>
  <ul style="margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 8px;">
    <li>Below 760 px the header shows the logo, search and a menu. The menu lists the five public pages and "Organisation sign in".</li>
    <li>The coverage grid shows one item at a time. Item chips scroll sideways; the selected item is kept in the URL (?item=tent).</li>
    <li>Cells keep the same colour scale and text as the desktop grid, so the meaning does not change with the width.</li>
    <li>Item bars go full width. The number missing sits above the bar, never inside it.</li>
    <li>Tables with more than 4 columns become two-line rows; nothing scrolls sideways except the chip row.</li>
    <li>Touch targets are at least 44 × 44 px. Body text is never smaller than 13 px.</li>
    <li>The map comes after the headline on Home and is a static image until tapped.</li>
  </ul>
</div>'''
body = f'<div style="display: flex; gap: 40px; align-items: flex-start; background: #E9EBEF; padding: 0 0 40px;">{frame("1 · Home (W01) at 390 px", home)}{frame("2 · Emergency (W02): the grid becomes one item at a time", emer)}{frame("3 · District (W03)", dist)}{notes}</div>'
write('W23-PhoneWidth.dc.html','Public site at phone width · ReliefLedger', body, 1680, 1320, fonts=GEIST, style=WEBSTYLE)

from webparts import *
def stat(v, l): return f'<span style="display: flex; flex-direction: column;"><span style="font-size: 20px; font-weight: 600; letter-spacing: -0.01em;">{v}</span><span style="font-size: 12px; color: #6B727C;">{l}</span></span>'
def active(name, href, status, hazard, meta, stats, lead, items):
    rows = ''.join(f'<div style="display: grid; grid-template-columns: 150px minmax(0, 1fr) 120px; gap: 14px; align-items: center; font-size: 13px;"><span>{n}</span>{bar(d,p,8)}<span style="text-align: right; color: #B5320C; font-weight: 600;">{m} missing</span></div>' for n,d,p,m in items)
    return f'''<article style="display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 48px; padding: 28px 0; border-bottom: 1px solid #E4E6EA;">
  <div style="display: flex; flex-direction: column; gap: 12px;">
    <span style="display: flex; gap: 8px; align-items: center;">{tag(status,'warn')}{tag(hazard)}</span>
    <h3 style="margin: 0; font-size: 26px; font-weight: 600; letter-spacing: -0.02em;"><a href="{href}" style="color: #0F1217;">{name}</a></h3>
    <span style="font-size: 13px; color: #4B525C;">{meta}</span>
    <div style="display: flex; flex-wrap: wrap; gap: 28px; padding-top: 6px;">{''.join(stat(v,l) for v,l in stats)}</div>
  </div>
  <div style="display: flex; flex-direction: column; gap: 12px;">
    <p style="margin: 0; font-size: 15px; line-height: 1.5;">{lead}</p>
    {rows}
    <a href="{href}" style="font-size: 14px; font-weight: 500;">Open emergency page</a>
  </div>
</article>'''
def closed(name, when, hazard, place, stats, note):
    return f'''<div role="row" style="display: grid; grid-template-columns: minmax(0, 2.2fr) 110px 150px repeat(3, minmax(0, 1fr)) minmax(0, 2fr); gap: 16px; align-items: baseline; padding: 14px 0; border-bottom: 1px solid #E4E6EA; font-size: 14px;">
  <span role="cell" style="display: flex; flex-direction: column;"><span style="font-weight: 500;">{name}</span><span style="font-size: 12px; color: #6B727C;">{place}</span></span>
  <span role="cell">{hazard}</span><span role="cell">{when}</span>
  {''.join(f'<span role="cell" style="text-align: right;">{s}</span>' for s in stats)}
  <span role="cell" style="font-size: 13px; color: #4B525C;">{note}</span>
</div>'''
hdr = lambda cols: '<div role="row" style="display: grid; grid-template-columns: minmax(0, 2.2fr) 110px 150px repeat(3, minmax(0, 1fr)) minmax(0, 2fr); gap: 16px; padding: 10px 0; border-bottom: 1px solid #0F1217; font-size: 12px; color: #4B525C; font-weight: 500;">' + ''.join(f'<span role="columnheader"{" style=\"text-align: right;\"" if i in (3,4,5) else ""}>{c}</span>' for i,c in enumerate(cols)) + '</div>'
body = pub_header('emergencies') + page(f'''
<div style="display: flex; flex-direction: column; gap: 12px; max-width: 860px;">
  {kicker('EMERGENCIES · 12 SEP 2025')}
  <h1 style="margin: 0; font-size: 44px; line-height: 1.08; font-weight: 600; letter-spacing: -0.03em;">2 active responses, <span style="color: #B5320C;">3,880 families</span> still without shelter or a promise of it</h1>
  <p style="margin: 0; font-size: 16px; line-height: 1.55; color: #4B525C;">A cluster coordinator opens an emergency when a disaster needs a joint response and closes it when the gaps are filled or handed over. Closed emergencies stay here with their final figures.</p>
</div>
<div role="search" style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 14px 0; border-top: 1px solid #E4E6EA; border-bottom: 1px solid #E4E6EA;">
  <span style="font-size: 13px; color: #4B525C; margin-right: 4px;">Status</span>{chip('All · 5',True)}{chip('Active · 2')}{chip('Closed · 3')}
  <span style="width: 1px; height: 24px; background: #E4E6EA; margin: 0 8px;"></span>
  {selectbox('Hazard: all',160)}{selectbox('Year: all',130)}{selectbox('Province: all',170)}
  <a href="W06-OpenData.dc.html" style="margin-left: auto; font-size: 14px;">Download list (CSV)</a>
</div>
<section aria-labelledby="act-h" style="display: flex; flex-direction: column;">
  {h2('<span id="act-h">Active</span>','sorted by families still without shelter')}
  {active('Kunar–Nangarhar earthquake','W02-Emergency.dc.html','Active · day 12','Earthquake M6.0','31 Aug 2025 · Kunar, Nangarhar, Laghman · EQ-2025-000153-AFG',[('8,573','families affected'),('6,340','homes destroyed'),('1,986','people killed'),('17','districts'),('14','organisations reporting')],'<strong style="font-weight: 600; color: #B5320C;">3,833 families</strong> whose homes were destroyed have neither a tent nor a promise of one. Cash and shelter kits are the largest gaps.',[('Multi-purpose cash',12.7,7.5,'6,842'),('Shelter repair kits',31.2,7.4,'1,368'),('Family tents',34.2,5.3,'3,833')])}
  {active('Eastern flash floods','W02-Emergency.dc.html','Active · day 26','Flood','Since 17 Aug 2025 · 8 provinces, worst in Nangarhar and Laghman',[('622','families affected'),('112','homes destroyed'),('7','people killed'),('8','provinces'),('5','organisations reporting')],'Most food needs are met. Hygiene kits and tents for Nangarhar and Laghman are still short.',[('Hygiene kits',38.6,15.3,'287'),('Family tents',36.6,21.4,'47'),('Food baskets',75.6,9.6,'92')])}
</section>
<section aria-labelledby="cl-h" style="display: flex; flex-direction: column; gap: 8px;">
  {h2('<span id="cl-h">Closed and past disasters</span>','final figures; damage from OCHA incident reports')}
  <div role="table" aria-label="Closed and past disasters" style="display: flex; flex-direction: column;">
  {hdr(['Disaster','Hazard','Dates','Families','Homes destroyed','Killed','What happened in the ledger'])}
  {closed('Laghman flash flood','10 Aug – 10 Sep 2025','Flood','Alishang, Laghman',['74','12','0'],'Closed by Shelter Cluster East. All 6 items covered; last entry 60 hygiene kits in Alishang.')}
  {closed('North and north-east floods','9 – 25 May 2024','Flood','Baghlan worst: 2,381 families, 121 killed',['9,824','3,680','291'],'Before ReliefLedger. Damage figures only; no deliveries recorded here.')}
  {closed('Herat earthquakes','7 – 15 Oct 2023','Earthquake M6.3','9 districts of Hirat',['52,156','31,771','1,377'],'Before ReliefLedger. Damage figures only; 19,902 more homes damaged.')}
  </div>
  <p style="margin: 8px 0 0; font-size: 13px; color: #6B727C;">Disasters before September 2025 are listed for context. Figures are OCHA incident counts for the listed places and can differ from other totals.</p>
</section>
<section aria-labelledby="empty-h" style="display: flex; flex-direction: column; gap: 10px; padding: 20px; border: 1px dashed #D5D8DD;">
  <span style="{MONO} font-size: 11px; color: #6B727C;">STATE · NO RESULTS FOR A FILTER</span>
  <h3 id="empty-h" style="margin: 0; font-size: 17px; font-weight: 600;">No closed landslides in 2025</h3>
  <p style="margin: 0; font-size: 14px; color: #4B525C;">Try another year, or <a href="W26-Emergencies.dc.html">clear the filters</a>.</p>
</section>''') + footer()
write('W26-Emergencies.dc.html','Emergencies · ReliefLedger', web(body), 1440, 1700, fonts=GEIST, style=WEBSTYLE)

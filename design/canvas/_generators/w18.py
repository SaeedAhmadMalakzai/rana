from webparts import *
def res(kind, title, sub, right, href, extra=''):
    return f'''<a href="{href}" style="display: grid; grid-template-columns: 110px minmax(0, 1fr) 260px; gap: 20px; align-items: center; padding: 16px 0; border-bottom: 1px solid #E4E6EA; color: #0F1217; text-decoration: none;">
  <span style="{MONO} font-size: 11px; color: #6B727C; letter-spacing: 0.04em;">{kind}</span>
  <span style="display: flex; flex-direction: column; gap: 4px;"><span style="font-size: 17px; font-weight: 600;">{title}</span><span style="font-size: 13px; color: #4B525C;">{sub}</span>{extra}</span>
  <span style="font-size: 13px; text-align: right;">{right}</span>
</a>'''
mark = lambda t: f'<mark style="background: #FCE1D4; color: inherit; padding: 0 1px;">{t}</mark>'
sbox = lambda q, w='100%': f'<label style="display: flex; align-items: center; gap: 10px; height: 52px; padding: 0 16px; border: 1px solid #0F1217; border-radius: 6px; width: {w}; box-sizing: border-box;"><svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="#0F1217" stroke-width="1.5"></circle><path d="m11 11 3.5 3.5" stroke="#0F1217" stroke-width="1.5"></path></svg><input aria-label="Search districts, villages and organisations" value="{q}" style="border: 0; outline: 0; font-size: 18px; flex: 1; color: #0F1217;"><span style="font-size: 12px; color: #6B727C;">Enter</span></label>'
body = pub_header('emergencies') + page(f'''
<div style="display: flex; flex-direction: column; gap: 16px; max-width: 900px;">
  {kicker('SEARCH')}
  {sbox('mazar')}
  <div style="display: flex; flex-wrap: wrap; gap: 6px; align-items: center;">{chip('All · 3',True)}{chip('Places · 2')}{chip('Emergencies · 1')}{chip('Organisations · 0')}<span style="font-size: 13px; color: #6B727C; margin-left: 8px;">Names match in English, Dari and Pashto spellings (Mazar, Mezar, مزار)</span></div>
</div>
<div style="display: flex; flex-wrap: wrap; gap: 64px;">
<div style="flex: 999 1 640px; min-width: 0; display: flex; flex-direction: column; gap: 36px;">
  <section aria-labelledby="pl-h" style="display: flex; flex-direction: column;">
    {h2('<span id="pl-h">Places</span>','2')}
    {res('VILLAGE', mark('Mazar')+' Dara', 'Noorgal, Kunar · AF1514-0012 · in the Kunar–Nangarhar earthquake', '<span style="display: flex; flex-direction: column; gap: 6px;"><span><strong style="font-weight: 600;">540</strong> families · <span style="color: #B5320C; font-weight: 600;">300 tents missing</span></span></span>', 'W03-District.dc.html', '<span style="width: 320px; padding-top: 4px;">'+bar(26,18,8)+'</span>')}
    {res('DISTRICT', mark('Mazar')+'-e-Sharif', 'Balkh · AF2101 · provincial capital · no active emergency', '<span style="color: #4B525C;">No emergency here</span>', 'W26-Emergencies.dc.html')}
  </section>
  <section aria-labelledby="em-h" style="display: flex; flex-direction: column;">
    {h2('<span id="em-h">Emergencies</span>','1')}
    {res('EMERGENCY','Kunar–Nangarhar earthquake','Active · day 12 · includes the village '+mark('Mazar')+' Dara','<span style="color: #B5320C; font-weight: 600;">3,833 families</span> without a tent','W02-Emergency.dc.html')}
  </section>
  <section aria-labelledby="org-h" style="display: flex; flex-direction: column; gap: 10px;">
    {h2('<span id="org-h">Organisations</span>','0')}
    <p style="margin: 0; font-size: 14px; color: #4B525C;">No organisation name matches "mazar". <a href="W27-Organisations.dc.html">Browse all organisations</a></p>
  </section>
</div>
<aside style="flex: 1 1 300px; display: flex; flex-direction: column; gap: 16px;">
  <section style="display: flex; flex-direction: column; gap: 10px; padding: 20px; border: 1px dashed #D5D8DD;">
    <span style="{MONO} font-size: 11px; color: #6B727C;">STATE · NOTHING FOUND</span>
    {sbox('mazr dara gulistan')}
    <h3 style="margin: 4px 0 0; font-size: 17px; font-weight: 600;">Nothing matches "mazr dara gulistan"</h3>
    <ul style="margin: 0; padding-left: 18px; font-size: 14px; line-height: 1.6; color: #3A414A;"><li>Did you mean <a href="W18-Search.dc.html">Mazar Dara</a>?</li><li>Search one name at a time: a village, a district or an organisation.</li><li>Village names come from the OCHA gazetteer; some small places are not in it yet. <a href="W25-GapMap.dc.html">Find it on the map</a></li></ul>
  </section>
  <section style="display: flex; flex-direction: column; gap: 10px; padding: 20px; border: 1px dashed #D5D8DD;">
    <span style="{MONO} font-size: 11px; color: #6B727C;">STATE · TYPING (HEADER DROPDOWN)</span>
    <div style="border: 1px solid #D5D8DD; border-radius: 6px; box-shadow: 0 6px 18px rgba(15,18,23,0.10);">
      <div style="padding: 10px 12px; border-bottom: 1px solid #E4E6EA; font-size: 14px;">maz<span style="border-left: 1px solid #0F1217; margin-left: 1px;"></span></div>
      <a href="W03-District.dc.html" style="display: flex; justify-content: space-between; padding: 10px 12px; font-size: 14px; color: #0F1217; background: #F0F1F4;"><span><strong style="font-weight: 600;">Maz</strong>ar Dara</span><span style="font-size: 12px; color: #6B727C;">Village · Noorgal</span></a>
      <a href="W18-Search.dc.html" style="display: flex; justify-content: space-between; padding: 10px 12px; font-size: 14px; color: #0F1217;"><span><strong style="font-weight: 600;">Maz</strong>ar-e-Sharif</span><span style="font-size: 12px; color: #6B727C;">District · Balkh</span></a>
      <a href="W18-Search.dc.html" style="display: block; padding: 10px 12px; font-size: 13px; border-top: 1px solid #E4E6EA;">See all results for "maz"</a>
    </div>
    <span style="font-size: 12px; color: #6B727C;">Up and down arrows move, Enter opens, Escape closes. Results after 2 letters.</span>
  </section>
</aside>
</div>''') + footer()
write('W18-Search.dc.html','Search · ReliefLedger', web(body), 1440, 1000, fonts=GEIST, style=WEBSTYLE)

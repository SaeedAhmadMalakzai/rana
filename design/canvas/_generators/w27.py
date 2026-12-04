from webparts import *
COLS = 'minmax(0, 2.4fr) 140px minmax(0, 1.4fr) minmax(0, 1.3fr) 110px 110px 150px'
def lvl(n):
    t = {1:'Self-reported',2:'Photo + GPS',3:'Signed lists',4:'Third-party check'}[n]
    dots = ''.join(f'<span style="width: 8px; height: 8px; background: {"#2747D1" if i<n else "#E4E6EA"};"></span>' for i in range(4))
    return f'<span style="display: flex; align-items: center; gap: 8px;"><span aria-hidden="true" style="display: flex; gap: 2px;">{dots}</span><span>{t}</span></span>'
def onrl(name, typ, items, where, reached, promised, n, last):
    return f'''<div role="row" style="display: grid; grid-template-columns: {COLS}; gap: 16px; align-items: center; padding: 14px 0; border-bottom: 1px solid #E4E6EA; font-size: 14px;">
  <span role="cell" style="display: flex; flex-direction: column;"><a href="W04-Organisation.dc.html" style="font-weight: 500; color: #0F1217;">{name}</a><span style="font-size: 12px; color: #6B727C;">{where}</span></span>
  <span role="cell">{typ}</span><span role="cell">{items}</span><span role="cell" style="font-size: 13px;">{lvl(n)}</span>
  <span role="cell" style="text-align: right; font-weight: 600;">{reached}</span><span role="cell" style="text-align: right;">{promised}</span>
  <span role="cell" style="font-size: 13px; color: #4B525C;">{last}</span>
</div>'''
def row3w(name, ac, typ, sectors, prov):
    return f'''<div role="row" style="display: grid; grid-template-columns: minmax(0, 2.4fr) 140px minmax(0, 2fr) minmax(0, 2fr) 200px; gap: 16px; align-items: center; padding: 12px 0; border-bottom: 1px solid #E4E6EA; font-size: 14px;">
  <span role="cell" style="display: flex; flex-direction: column;"><span style="font-weight: 500;">{name}</span><span style="{MONO} font-size: 11px; color: #6B727C;">{ac}</span></span>
  <span role="cell">{typ}</span><span role="cell" style="font-size: 13px;">{sectors}</span><span role="cell" style="font-size: 13px; color: #4B525C;">{prov}</span>
  <span role="cell">{tag('Listed in OCHA 3W')}</span>
</div>'''
head = lambda cols, tpl: f'<div role="row" style="display: grid; grid-template-columns: {tpl}; gap: 16px; padding: 10px 0; border-bottom: 1px solid #0F1217; font-size: 12px; font-weight: 500; color: #4B525C;">' + ''.join(f'<span role="columnheader"{" style=\"text-align: right;\"" if c in ("Families reached","Still promised") else ""}>{c}</span>' for c in cols) + '</div>'
orgs = [
 ('Hindu Kush Relief Committee','National NGO','Tents, food','Noorgal, Chawkay · since 2009','2,940','450',3,'2 h ago'),
 ('Northlight Aid International','International NGO','Hygiene kits, blankets','6 districts in Kunar and Nangarhar','4,120','600',2,'5 h ago'),
 ('Kunar Valley Development Org.','National NGO','Food, blankets','4 districts in Kunar','1,880','—',3,'Yesterday'),
 ('Pamir Health Trust','International NGO','Hygiene kits','3 districts in Nangarhar','1,240','200',2,'3 h ago'),
 ('Global Shelter Partners','International NGO','Tents','Noorgal, Chawkay','820','100',4,'2 days ago'),
 ('Spin Ghar Community Foundation','National NGO','Shelter repair kits','Dara-e-Nur, Kuz Kunar','310','90',1,'Yesterday'),
]
rows = ''.join(onrl(*o) for o in orgs)
w3 = [
 ('Action Against Hunger','AAH','International NGO','Shelter and NFI, food, health, nutrition, WASH','29 provinces incl. Kunar, Laghman, Nangarhar'),
 ('Agency for Technical Cooperation and Development','ACTED','International NGO','Shelter and NFI, food, WASH','35 provinces'),
 ('Afghanaid','AFGHANAID','International NGO','Shelter and NFI, food, WASH','14 provinces incl. Nangarhar'),
 ('Agency for Humanitarian Development Assistance for Afghanistan','AHDAA','National NGO','Shelter and NFI, food, health','34 provinces'),
 ('Afghan Development Association','ADA','National NGO','Shelter and NFI, food, WASH','20 provinces'),
 ('Care International in Afghanistan','CARE','International NGO','Shelter and NFI, food, WASH','21 provinces'),
]
body = pub_header('organisations') + page(f'''
<div style="display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 24px;">
  <div style="display: flex; flex-direction: column; gap: 12px; max-width: 820px;">
    {kicker('ORGANISATIONS')}
    <h1 style="margin: 0; font-size: 44px; line-height: 1.08; font-weight: 600; letter-spacing: -0.03em;">Who is delivering, and how they prove it</h1>
    <p style="margin: 0; font-size: 16px; line-height: 1.55; color: #4B525C;">Organisations on ReliefLedger report each distribution and promise. Each entry carries a proof level, from self-reported to checked by a third party. Organisations listed by OCHA as working in the area, but not reporting here, are shown below so you know who else to ask.</p>
  </div>
  <div style="display: flex; gap: 32px;">
    <span style="display: flex; flex-direction: column;"><span style="font-size: 28px; font-weight: 600;">16</span><span style="font-size: 12px; color: #6B727C;">reporting on ReliefLedger</span></span>
    <span style="display: flex; flex-direction: column;"><span style="font-size: 28px; font-weight: 600;">192</span><span style="font-size: 12px; color: #6B727C;">in OCHA 3W for Kunar, Nangarhar, Laghman</span></span>
  </div>
</div>
<div role="search" style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 14px 0; border-top: 1px solid #E4E6EA; border-bottom: 1px solid #E4E6EA;">
  <label style="display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px; border: 1px solid #D5D8DD; border-radius: 6px; min-width: 300px; box-sizing: border-box;"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="#6B727C" stroke-width="1.5"></circle><path d="m11 11 3.5 3.5" stroke="#6B727C" stroke-width="1.5"></path></svg><input aria-label="Search organisations" placeholder="Organisation name or acronym" style="border: 0; outline: 0; font-size: 14px; flex: 1;"></label>
  {chip('On ReliefLedger · 16',True)}{chip('Listed in 3W · 192')}
  {selectbox('Type: all',150)}{selectbox('Emergency: Kunar–Nangarhar',250)}{selectbox('Item: all',140)}
  <span style="margin-left: auto;">{selectbox('Sort: families reached',210)}</span>
</div>
<section aria-labelledby="on-h" style="display: flex; flex-direction: column;">
  {h2('<span id="on-h">Reporting on ReliefLedger</span>','6 of 16 shown · Kunar–Nangarhar earthquake')}
  <div role="table" aria-label="Organisations reporting on ReliefLedger">
  {head(['Organisation','Type','Main items','Proof level (most entries)','Families reached','Still promised','Last entry'], COLS)}
  {rows}
  </div>
  <a href="W27-Organisations.dc.html" style="padding-top: 14px; font-size: 14px; font-weight: 500;">Show all 16</a>
</section>
<section aria-labelledby="w3-h" style="display: flex; flex-direction: column;">
  {h2('<span id="w3-h">Also working in the area, not reporting here</span>','from the OCHA Afghanistan 3W, 2025–26')}
  <p style="margin: 14px 0 6px; font-size: 14px; line-height: 1.55; color: #4B525C; max-width: 900px;">These organisations are listed by OCHA as present in Kunar, Nangarhar or Laghman for shelter, NFI or food. ReliefLedger has no deliveries from them, so their work is not in the gaps above. If you work for one of them, <a href="W07-SignIn.dc.html">ask to join</a>; we pre-fill your sectors and provinces.</p>
  <div role="table" aria-label="Organisations listed in OCHA 3W">
  {head(['Organisation','Type','Sectors in 3W','Provinces in 3W',''], 'minmax(0, 2.4fr) 140px minmax(0, 2fr) minmax(0, 2fr) 200px')}
  {''.join(row3w(*x) for x in w3)}
  </div>
  <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 14px; font-size: 14px;"><span style="color: #4B525C;">1–6 of 192</span><span style="display: flex; gap: 8px;"><a href="W27-Organisations.dc.html" style="{BTN_SM}">Previous</a><a href="W27-Organisations.dc.html" style="{BTN_SM}">Next</a></span></div>
</section>''') + footer()
write('W27-Organisations.dc.html','Organisations · ReliefLedger', web(body), 1440, 1680, fonts=GEIST, style=WEBSTYLE)

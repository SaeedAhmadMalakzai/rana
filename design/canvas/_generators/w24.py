from lib import *
def kv(k, v): return f'<div style="display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 16px; padding: 11px 0; border-bottom: 1px solid #E4E6EA; font-size: 14px;"><span style="color: #4B525C;">{k}</span><span>{v}</span></div>'
def photo(cap, sub, ok=True):
    chk = f'<span style="font-size: 12px; color: {"#1A2F99" if ok else "#B5320C"};">{sub}</span>'
    return f'''<figure style="margin: 0; display: flex; flex-direction: column; gap: 6px;">
  <div role="img" aria-label="Photo: {cap}" style="aspect-ratio: 4 / 3; background: #E9EBEF; display: flex; align-items: center; justify-content: center;"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#8D939C" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l1.5-2.5h7L17 8h3v11H4zM12 10.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z"></path></svg></div>
  <figcaption style="display: flex; flex-direction: column; font-size: 13px;"><span>{cap}</span>{chk}</figcaption>
</figure>'''
def ev(when, what, who, note='', dot='#2747D1', last=False):
    n = f'<p style="margin: 4px 0 0; font-size: 13px; line-height: 1.5; color: #3A414A;">{note}</p>' if note else ''
    line = '' if last else '<span style="position: absolute; left: 4px; top: 14px; bottom: -2px; width: 1px; background: #D5D8DD;"></span>'
    return f'<li style="position: relative; display: flex; gap: 14px; padding-bottom: 18px;"><span style="width: 9px; height: 9px; border-radius: 5px; background: {dot}; margin-top: 5px; flex-shrink: 0; position: relative; z-index: 1;"></span>{line}<div style="display: flex; flex-direction: column;"><span style="font-size: 14px; font-weight: 500;">{what}</span><span style="font-size: 12px; color: #6B727C;">{when} · {who}</span>{n}</div></li>'
main = f'''
<nav aria-label="Breadcrumb" style="font-size: 13px; color: #6B727C;"><a href="W12-Ledger.dc.html">Our ledger</a> / RL-25-004812</nav>
<div style="display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 16px;">
  <div style="display: flex; flex-direction: column; gap: 8px;">
    <span style="display: flex; gap: 8px; align-items: center;">{kicker('RL-25-004812 · DISTRIBUTION')}{tag('Flagged by coordinator','warn')}{tag('Level 3 · signed list','ok')}</span>
    <h1 style="margin: 0; font-size: 32px; font-weight: 600; letter-spacing: -0.03em;">450 food baskets in Noorgal centre</h1>
    <span style="font-size: 14px; color: #4B525C;">Kunar–Nangarhar earthquake · Noorgal, Kunar · delivered 11 Sep 2025</span>
  </div>
  <div style="display: flex; gap: 8px;"><a href="W24-DistributionDetail.dc.html" style="{BTN_SM}">Download receipt (PDF)</a><a href="W10-ReportDistribution.dc.html" style="{BTN_SM}">Edit entry</a><a href="W24-DistributionDetail.dc.html#withdraw" style="{BTN_SM} color: #B5320C;">Withdraw</a></div>
</div>
<section aria-labelledby="flag-h" style="display: flex; flex-direction: column; gap: 12px; padding: 18px 20px; border-left: 4px solid #C2380F; background: #FCE1D4;">
  <h2 id="flag-h" style="margin: 0; font-size: 16px; font-weight: 600;">Shelter Cluster East asks you to correct the quantity</h2>
  <p style="margin: 0; font-size: 14px; line-height: 1.55; color: #2A1206;">"Signed list has 400 names. 50 baskets went to Wetran on the same truck, please record them there." Nasrin Ahmadzai, 12 Sep 09:40</p>
  <div style="display: flex; align-items: baseline; gap: 14px; font-size: 15px;"><span>You reported <span style="text-decoration: line-through;">450</span></span><span>Proposed <strong style="font-weight: 600;">400</strong></span><span style="font-size: 13px; color: #5C1D07;">The public ledger shows 450 with a "being checked" note until you answer.</span></div>
  <div style="display: flex; gap: 8px;"><a href="W24-DistributionDetail.dc.html" style="{BTN_DARK} height: 40px;">Accept 400 and record 50 in Wetran</a><a href="W24-DistributionDetail.dc.html" style="{BTN_LINE} height: 40px; background: #FFFFFF;">Reply</a></div>
</section>
<div style="display: flex; flex-wrap: wrap; gap: 48px;">
  <div style="flex: 999 1 520px; min-width: 0; display: flex; flex-direction: column; gap: 32px;">
    <section style="display: flex; flex-direction: column;">{h2('What was given')}
      <div style="display: grid; grid-template-columns: 40px minmax(0, 1fr) 120px 200px; gap: 12px; align-items: center; padding: 12px 0; border-bottom: 1px solid #E4E6EA; font-size: 14px;">{icon('food',22)}<span style="display: flex; flex-direction: column;"><span style="font-weight: 500;">Food basket, 1 month</span><span style="{MONO} font-size: 12px; color: #6B727C;">FOOD-BASKET-1M</span></span><span style="text-align: right; font-size: 18px; font-weight: 600;">450</span><span style="font-size: 13px; color: #4B525C;">against PL-25-000402 (450)</span></div>
    </section>
    <section style="display: flex; flex-direction: column;">{h2('Details')}
      {kv('Village','Noorgal centre (AF1514-0003), Noorgal, Kunar')}{kv('Delivered on','11 Sep 2025')}{kv('Families reached','450 · 63 headed by a woman · 21 with a person with a disability')}{kv('People reached','3,150 · women 810 · men 760 · girls 800 · boys 780')}{kv('Recorded by','Farida Noori on the Android app, offline')}{kv('GPS','34.7231, 70.8152 ± 9 m · inside Noorgal · private')}{kv('Note (public)','Second round. Village shura helped with the list.')}
    </section>
    <section style="display: flex; flex-direction: column; gap: 14px;">{h2('Evidence','private to your organisation and coordinators')}
      <div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px;">{photo('Baskets on the truck','GPS inside Noorgal · no faces')}{photo('Distribution point','GPS inside Noorgal · 2 faces blurred')}{photo('Village sign','No GPS in the file',False)}</div>
      <div style="display: flex; align-items: center; gap: 14px; padding: 12px 0; border-top: 1px solid #E4E6EA; border-bottom: 1px solid #E4E6EA;"><span style="{MONO} font-size: 11px; padding: 6px; background: #F0F1F4;">PDF</span><span style="display: flex; flex-direction: column; flex: 1;"><span style="font-size: 14px; font-weight: 500;">signed-list-noorgal-centre-11sep.pdf</span><span style="font-size: 12px; color: #6B727C;">4 pages · 400 names and thumbprints · never public · kept 2 years</span></span><a href="W24-DistributionDetail.dc.html" style="{BTN_SM}">Open</a></div>
    </section>
  </div>
  <aside style="flex: 1 1 300px; min-width: 0; display: flex; flex-direction: column; gap: 28px;">
    <section style="display: flex; flex-direction: column; gap: 10px;">{h2('How the public sees it')}<p style="margin: 0; font-size: 14px; line-height: 1.55;"><strong style="font-weight: 600;">Hindu Kush Relief Committee</strong> delivered <strong style="font-weight: 600;">450 food baskets</strong> in Noorgal centre, Noorgal. 11 Sep 2025 · signed list · <span style="color: #B5320C;">being checked</span></p></section>
    <section style="display: flex; flex-direction: column; gap: 14px;">{h2('History')}
      <ol style="list-style: none; margin: 0; padding: 0;">
        {ev('11 Sep, 13:05','Recorded on the phone, offline','Farida Noori')}
        {ev('11 Sep, 16:40','Sent to the ledger, level 3','automatic')}
        {ev('12 Sep, 09:40','Flagged: quantity','Nasrin Ahmadzai, Shelter Cluster East','Signed list has 400 names.','#C2380F')}
        {ev('Waiting','Your answer','Hindu Kush Relief Committee','', '#D5D8DD', True)}
      </ol>
    </section>
    <section id="withdraw" style="display: flex; flex-direction: column; gap: 12px; padding: 16px; border: 1px solid #D5D8DD;">
      <h2 style="margin: 0; font-size: 16px; font-weight: 600;">Withdraw this entry</h2>
      <p style="margin: 0; font-size: 13px; line-height: 1.55; color: #3A414A;">Use this only if the delivery did not happen. The entry stays in the public history, struck through, with your reason. To change a number, edit instead.</p>
      {label('Reason (public)', '<textarea rows="3" style="padding: 10px 12px; border: 1px solid #D5D8DD; border-radius: 6px; font-size: 14px; resize: vertical;">Truck turned back at the landslide; delivered on 13 Sep instead.</textarea>')}
      <a href="W12-Ledger.dc.html" style="{BTN_LINE} height: 40px; color: #B5320C; border-color: #E8B4A0; align-self: flex-start;">Withdraw entry</a>
    </section>
  </aside>
</div>'''
write('W24-DistributionDetail.dc.html','Distribution RL-25-004812 · ReliefLedger', ws_shell('ledger','ngo',main,1300), 1440, 1300, fonts=GEIST, style=WEBSTYLE)

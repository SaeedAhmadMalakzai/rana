from webparts import *
KIND = {'flag':('#C2380F','Needs your answer'),'due':('#E8471C','Promise late'),'ok':('#2747D1','Checked'),'gap':('#EE7246','Gap changed'),'team':('#6B727C','Team'),'sys':('#6B727C','Account')}
def n(kind, title, body, when, href, action='', unread=True):
    c, k = KIND[kind]
    a = f'<a href="{href}" style="{BTN_SM}">{action}</a>' if action else ''
    bg = 'background: #F7F8FA;' if unread else ''
    dot = '<span aria-label="Unread" style="width: 8px; height: 8px; border-radius: 4px; background: #2747D1;"></span>' if unread else '<span style="width: 8px;"></span>'
    return f'''<li style="display: grid; grid-template-columns: 8px 4px minmax(0, 1fr) auto; gap: 14px; align-items: start; padding: 16px 14px; border-bottom: 1px solid #E4E6EA; {bg}">
  <span style="padding-top: 7px;">{dot}</span><span style="align-self: stretch; background: {c};"></span>
  <div style="display: flex; flex-direction: column; gap: 4px;"><span style="font-size: 12px; color: #4B525C;"><span style="font-weight: 500; color: #0F1217;">{k}</span> · {when}</span><a href="{href}" style="font-size: 15px; font-weight: {600 if unread else 500}; color: #0F1217;">{title}</a><span style="font-size: 13px; line-height: 1.5; color: #3A414A;">{body}</span></div>
  <div style="display: flex; gap: 8px; align-items: center;">{a}</div>
</li>'''
def pref(name, opt):
    o = ''.join(f'<span style="display: inline-flex; align-items: center; gap: 6px; font-size: 13px;"><span style="width: 14px; height: 14px; border-radius: 7px; border: {"4px solid #2747D1" if x==opt else "1px solid #8D939C"}; box-sizing: border-box;"></span>{x}</span>' for x in ['Right away','Daily summary','Off'])
    return f'<div style="display: flex; flex-direction: column; gap: 8px; padding: 12px 0; border-bottom: 1px solid #E4E6EA;"><span style="font-size: 14px; font-weight: 500;">{name}</span><span role="radiogroup" aria-label="{name}" style="display: flex; gap: 14px;">{o}</span></div>'
main = f'''
<div style="display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 16px;">
  <div style="display: flex; flex-direction: column; gap: 8px;">{kicker('HINDU KUSH RELIEF COMMITTEE')}<h1 style="margin: 0; font-size: 32px; font-weight: 600; letter-spacing: -0.03em;">Notifications</h1></div>
  <div style="display: flex; gap: 8px; align-items: center;">{chip('All',True)}{chip('Unread · 5')}{chip('Needs your answer · 1')}<a href="W19-Notifications.dc.html" style="{BTN_SM} margin-left: 8px;">Mark all as read</a></div>
</div>
<div style="display: flex; flex-wrap: wrap; gap: 48px;">
  <div style="flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column; gap: 24px;">
    <section aria-labelledby="today-h"><h2 id="today-h" style="margin: 0 0 4px; font-size: 13px; font-weight: 500; color: #4B525C;">Today, 12 Sep</h2>
      <ul style="list-style: none; margin: 0; padding: 0; border-top: 1px solid #0F1217;">
        {n('flag','Shelter Cluster East asks you to correct RL-25-004812','450 food baskets in Noorgal centre. Proposed: 400. "Signed list has 400 names. 50 baskets went to Wetran on the same truck." Nasrin Ahmadzai','09:40','W24-DistributionDetail.dc.html','Answer')}
        {n('ok','400 blankets in Noorgal centre reached level 4','REACH monitor checked RL-25-004751 against the signed list and photos. The public ledger now shows "third-party check".','08:15','W12-Ledger.dc.html')}
        {n('gap','Wadir needs 40 more tents','A new assessment by Shelter Cluster East found 40 more destroyed homes. Tents missing in Wadir: 245 to 285. Your open promise PL-25-000418 includes Wadir.','07:50','W03-District.dc.html','See the village')}
      </ul>
    </section>
    <section aria-labelledby="y-h"><h2 id="y-h" style="margin: 0 0 4px; font-size: 13px; font-weight: 500; color: #4B525C;">Yesterday, 11 Sep</h2>
      <ul style="list-style: none; margin: 0; padding: 0; border-top: 1px solid #0F1217;">
        {n('due','Promise PL-25-000409 is 2 days late','275 hygiene kits for Noorgal were due on 10 Sep; 210 are delivered. Change the date or withdraw the rest so others can fill the gap.','17:00','W09-Pledge.dc.html','Update promise')}
        {n('team','Zarghuna Wardak joined your organisation','Field staff, phone app only. Invited by you on 9 Sep.','11:20','W21-AccountSettings.dc.html#members')}
        {n('sys','4 entries from Farida Noori\'s phone were sent','Recorded offline in Noorgal on 11 Sep; sent at 16:40 when the phone was back online.','16:40','W12-Ledger.dc.html','',False)}
      </ul>
    </section>
    <section aria-labelledby="e-h"><h2 id="e-h" style="margin: 0 0 4px; font-size: 13px; font-weight: 500; color: #4B525C;">Earlier</h2>
      <ul style="list-style: none; margin: 0; padding: 0; border-top: 1px solid #0F1217;">
        {n('sys','Hindu Kush Relief Committee is approved','Shelter Cluster East checked registration no. 4127. Your entries are now public.','2 Sep','W04-Organisation.dc.html','',False)}
        {n('gap','New emergency: Kunar–Nangarhar earthquake','Declared by Shelter Cluster East. You work in 2 of the 17 districts.','1 Sep','W02-Emergency.dc.html','',False)}
      </ul>
      <a href="W19-Notifications.dc.html" style="display: inline-block; padding-top: 14px; font-size: 14px;">Show older</a>
    </section>
  </div>
  <aside aria-labelledby="pref-h" style="flex: 1 1 300px; display: flex; flex-direction: column; gap: 6px;">
    {h2('<span id="pref-h">Email me</span>')}
    <span style="font-size: 13px; color: #4B525C; padding-top: 8px;">To farida.noori@hkrc.example. On the phone app, the same items arrive as push notifications.</span>
    {pref('A coordinator asks me to correct an entry','Right away')}{pref('My promise is due or late','Right away')}{pref('An entry reaches a new proof level','Daily summary')}{pref('A gap changes where we work','Daily summary')}{pref('Someone joins or leaves my organisation','Off')}
    <span style="font-size: 12px; color: #6B727C; padding-top: 8px;">Sign-in codes and password emails are always sent.</span>
    <section style="display: flex; flex-direction: column; gap: 8px; margin-top: 24px; padding: 18px; border: 1px dashed #D5D8DD;">
      <span style="{MONO} font-size: 11px; color: #6B727C;">STATE · EMPTY</span>
      <h3 style="margin: 0; font-size: 16px; font-weight: 600;">Nothing new</h3>
      <p style="margin: 0; font-size: 13px; line-height: 1.5; color: #4B525C;">Corrections, late promises and changes to gaps where you work will show here.</p>
    </section>
  </aside>
</div>'''
write('W19-Notifications.dc.html','Notifications · ReliefLedger', ws_shell('notifications','ngo',main,1300), 1440, 1300, fonts=GEIST, style=WEBSTYLE)

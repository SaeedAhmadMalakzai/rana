from lib import *
def mini_header():
    return f'''<div style="height: 56px; padding: 0 28px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #E4E6EA;">
  <a href="W01-Home.dc.html" style="display: flex; align-items: center; gap: 8px; color: #0F1217;">{logo(22)}<span style="font-size: 15px; font-weight: 600;">ReliefLedger</span></a>
  <a href="W01-Home.dc.html" style="font-size: 13px; color: #4B525C;">Public site</a>
</div>'''
def panel(pid, caption, inner):
    return f'''<section id="{pid}" aria-label="{caption}" style="display: flex; flex-direction: column; gap: 10px; min-width: 0;">
  <span style="font-size: 13px; color: #4B525C;">{caption}</span>
  <div style="border: 1px solid #D5D8DD; border-radius: 4px; overflow: hidden; height: 620px; display: flex; flex-direction: column;">
  {mini_header()}
  <div style="flex: 1; padding: 48px 56px; display: flex; flex-direction: column; gap: 22px; max-width: 520px; box-sizing: content-box;">{inner}</div>
  </div>
</section>'''
def title(k, t, p): return f'<div style="display: flex; flex-direction: column; gap: 10px;">{kicker(k)}<h1 style="margin: 0; font-size: 32px; line-height: 1.1; font-weight: 600; letter-spacing: -0.03em;">{t}</h1><p style="margin: 0; font-size: 15px; line-height: 1.55; color: #4B525C;">{p}</p></div>'
digits=''.join(f'<input inputmode="numeric" autocomplete="one-time-code" maxlength="1" value="{v}" aria-label="Digit {i+1}" style="height: 56px; text-align: center; font-size: 24px; font-weight: 600; {MONO} border-radius: 6px; color: #0F1217; border: {"2px solid #2747D1" if i==3 else "1px solid #D5D8DD"}; box-sizing: border-box; width: 100%;">' for i,v in enumerate(['4','8','1','','','']))
p1 = panel('code','1 · Two-step code (after password on W07)', title('STEP 2 OF 2','Enter the code we emailed','Sent to f•••••@hkrc.example at 14:20. It works for 10 minutes.') + f'''
<div role="group" aria-label="6-digit code" style="display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px;">{digits}</div>
<label style="display: flex; align-items: center; gap: 8px; font-size: 14px; color: #3A414A;"><input type="checkbox" checked style="width: 18px; height: 18px;"> Trust this computer for 30 days</label>
<div style="display: flex; align-items: center; gap: 16px;"><a href="W08-WorkspaceHome.dc.html" style="{BTN_DARK}">Sign in</a><span style="font-size: 14px; color: #4B525C;">No email? <a href="W20-Account-Access.dc.html">Send a new code</a> in 0:42</span></div>
<p role="alert" style="margin: 0; padding: 10px 0 10px 14px; border-left: 3px solid #C2380F; font-size: 14px; line-height: 1.5; color: #B5320C;">Error state: "That code is not right. 3 tries left." After 5 wrong codes sign-in pauses for 15 minutes.</p>''')
p2 = panel('forgot','2 · Forgot password', title('ACCOUNT','Reset your password','Enter your work email. If it has an account, we send a link that works for one hour.') + f'''
{label('Work email', f'<input type="email" value="farida.noori@hkrc.example" style="{INPUT}">')}
<a href="W20-Account-Access.dc.html#reset" style="{BTN_DARK} align-self: flex-start;">Email me a link</a>
<div role="status" style="display: flex; gap: 12px; padding: 14px 0 0; border-top: 1px solid #E4E6EA;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1A2F99" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink: 0; margin-top: 2px;"><path d="M3.5 6.5h17v11h-17zM3.5 6.5l8.5 6.5 8.5-6.5"></path></svg><span style="font-size: 14px; line-height: 1.55; color: #3A414A;">After sending, this message replaces the button: "If farida.noori@hkrc.example has an account, the link is on its way. Check spam if it has not arrived in 5 minutes." The same message shows whether or not the email exists.</span></div>
<a href="W07-SignIn.dc.html" style="font-size: 14px;">Back to sign in</a>''')
rules = ''.join(f'<li style="display: flex; gap: 8px; align-items: center;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="{"#1A2F99" if ok else "#8D939C"}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="{"m5 12.5 4.5 4.5L19 7.5" if ok else "M6 12h12"}"></path></svg><span style="color: {"#0F1217" if ok else "#6B727C"};">{t}</span></li>' for t,ok in [('At least 12 characters',True),('Not one of the 10,000 most common passwords',True),('Not your email or organisation name',True),('Both passwords match',False)])
p3 = panel('reset','3 · Reset password (from the email link)', title('ACCOUNT','Choose a new password','For farida.noori@hkrc.example. Every other session is signed out when you save.') + f'''
{label('New password', f'<input type="password" value="kunar valley roads 2025" style="{INPUT}">')}
{label('Type it again', f'<input type="password" value="kunar valley road" style="{INPUT}">')}
<ul style="list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 13px;">{rules}</ul>
<a href="W07-SignIn.dc.html" style="{BTN_DARK} align-self: flex-start;">Save and sign in</a>''')
p4 = panel('pending','4 · Organisation pending (after "Send request to join")', title('REQUEST RECEIVED',"Laghman Valley Women's Union is waiting for approval",'A cluster coordinator checks your registration with the Ministry of Economy register within two working days. We email you when it is done.') + f'''
<ol style="margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; border-top: 1px solid #E4E6EA;">
  <li style="display: flex; gap: 14px; padding: 12px 0; border-bottom: 1px solid #E4E6EA; font-size: 14px;"><span style="{MONO} color: #1A2F99;">01</span><span style="flex: 1;">Request sent, 12 Sep 14:31</span>{tag('Done','ok')}</li>
  <li style="display: flex; gap: 14px; padding: 12px 0; border-bottom: 1px solid #E4E6EA; font-size: 14px;"><span style="{MONO} color: #6B727C;">02</span><span style="flex: 1;">Registration check by Shelter Cluster East</span>{tag('Waiting','neutral')}</li>
  <li style="display: flex; gap: 14px; padding: 12px 0; border-bottom: 1px solid #E4E6EA; font-size: 14px;"><span style="{MONO} color: #6B727C;">03</span><span style="flex: 1;">Add your staff and start reporting</span></li>
</ol>
<p style="margin: 0; font-size: 14px; line-height: 1.55; color: #3A414A;">Until then you can prepare drafts and promises. Nothing is public until approval.</p>
<div style="display: flex; gap: 10px;"><a href="W10-ReportDistribution.dc.html" style="{BTN_DARK}">Start a draft</a><a href="W02-Emergency.dc.html" style="{BTN_LINE}">See the gaps</a></div>''')
body = web(f'''<div style="padding: 40px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 48px 40px;">{p1}{p2}{p3}{p4}</div>''', 1500)
write('W20-Account-Access.dc.html','Two-step code, password reset and pending organisation · ReliefLedger', body, 1440, 1500, fonts=GEIST, style=WEBSTYLE)

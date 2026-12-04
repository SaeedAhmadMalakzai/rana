from webparts import *
def sec(id_, title, sub, inner):
    return f'''<section id="{id_}" aria-labelledby="{id_}-h" style="display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 40px; padding: 28px 0; border-top: 1px solid #E4E6EA;">
  <div style="display: flex; flex-direction: column; gap: 6px;"><h2 id="{id_}-h" style="margin: 0; font-size: 18px; font-weight: 600;">{title}</h2><p style="margin: 0; font-size: 13px; line-height: 1.5; color: #4B525C;">{sub}</p></div>
  <div style="display: flex; flex-direction: column; gap: 16px; max-width: 760px;">{inner}</div>
</section>'''
inp = lambda v, extra='': f'<input value="{v}" style="{INPUT} {extra}">'
def member(ini, bg, name, email, title, role, status, me=False):
    st = tag(status, 'ok' if status=='Active' else 'neutral')
    you = ' <span style="font-size: 12px; color: #6B727C;">(you)</span>' if me else ''
    return f'''<div role="row" style="display: grid; grid-template-columns: 36px minmax(0, 1.6fr) minmax(0, 1fr) 170px 90px 36px; gap: 12px; align-items: center; padding: 12px 0; border-bottom: 1px solid #E4E6EA; font-size: 14px;">
  <span role="cell" style="width: 32px; height: 32px; border-radius: 16px; background: {bg}; color: #FFFFFF; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 600;">{ini}</span>
  <span role="cell" style="display: flex; flex-direction: column;"><span style="font-weight: 500;">{name}{you}</span><span style="font-size: 12px; color: #6B727C;">{email}</span></span>
  <span role="cell" style="font-size: 13px; color: #3A414A;">{title}</span>
  <span role="cell" style="font-size: 13px;">{role}</span><span role="cell">{st}</span>
  <span role="cell"></span>
</div>'''
def dev(name, sub, cur=False):
    r = '<span style="font-size: 12px; color: #1A2F99; font-weight: 500;">This browser</span>' if cur else f'<a href="W21-AccountSettings.dc.html#signin" style="{BTN_SM}">Sign out</a>'
    return f'<div style="display: flex; justify-content: space-between; align-items: center; padding: 12px 0; border-bottom: 1px solid #E4E6EA;"><span style="display: flex; flex-direction: column;"><span style="font-size: 14px; font-weight: 500;">{name}</span><span style="font-size: 12px; color: #6B727C;">{sub}</span></span>{r}</div>'
main = f'''
<div style="display: flex; flex-direction: column; gap: 8px;">{kicker('ACCOUNT')}<h1 style="margin: 0; font-size: 32px; font-weight: 600; letter-spacing: -0.03em;">Settings</h1></div>
<nav aria-label="Settings sections" style="display: flex; gap: 6px; margin-top: -12px;">{chip('Profile',True,'#profile')}{chip('Password and sign-in',False,'#signin')}{chip('Members · 6',False,'#members')}{chip('Notifications',False,'W19-Notifications.dc.html')}</nav>
<div style="display: flex; flex-direction: column;">
{sec('profile','Your profile','Your name shows on entries you record, for coordinators only. The public sees the organisation, not you.', f"""
<div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 20px;">
  {label('Full name', inp('Farida Noori'))}{label('Job title', inp('Data officer'))}
  {label('Work email', inp('farida.noori@hkrc.example','background: #F7F8FA; color: #4B525C;'), 'Ask an organisation admin to change it.')}{label('Mobile number (optional)', inp('+93 70 000 0000'), 'Coordinators may call about an entry. Never public.')}
</div>
<div style="display: flex; gap: 8px;"><a href="W21-AccountSettings.dc.html" style="{BTN_DARK} height: 40px;">Save profile</a></div>""")}
{sec('signin','Password and sign-in','Every sign-in needs your password and a 6-digit code sent to your work email.', f"""
<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px 20px; align-items: start;">
  {label('Current password', '<input type="password" value="••••••••••••" style="'+INPUT+'">')}{label('New password', '<input type="password" style="'+INPUT+'">', 'At least 12 characters.')}{label('Type it again', '<input type="password" style="'+INPUT+'">')}
</div>
<div><a href="W21-AccountSettings.dc.html" style="{BTN_LINE} height: 40px;">Change password</a></div>
<div style="display: flex; flex-direction: column;"><span style="font-size: 14px; font-weight: 600; padding: 8px 0; border-bottom: 1px solid #0F1217;">Where you are signed in</span>
  {dev('Chrome on a Mac','Kabul · now','cur')}{dev('ReliefLedger for Android 1.0','Samsung Galaxy A14 · last used 11 Sep, 16:40 · 0 entries waiting')}{dev('Safari on an iPhone','Jalalabad · last used 3 Sep')}
</div>
<div><a href="W07-SignIn.dc.html" style="{BTN_LINE} height: 40px; color: #B5320C;">Sign out everywhere else</a></div>""")}
{sec('members','Members of Hindu Kush Relief Committee','Members record distributions, promises and uploads. Organisation admins also invite people, change access and edit the organisation profile.', f"""
<div role="note" style="padding: 12px 14px; background: #F0F1F4; font-size: 13px; line-height: 1.5;">You are a member. Only an organisation admin can invite people or change access. Ask Abdul Wahid Karimi.</div>
<div role="table" aria-label="Members">
  <div role="row" style="display: grid; grid-template-columns: 36px minmax(0, 1.6fr) minmax(0, 1fr) 170px 90px 36px; gap: 12px; padding: 8px 0; border-bottom: 1px solid #0F1217; font-size: 12px; font-weight: 500; color: #4B525C;"><span role="columnheader"></span><span role="columnheader">Name</span><span role="columnheader">Job title</span><span role="columnheader">Access</span><span role="columnheader">Status</span><span role="columnheader"></span></div>
  {member('AK','#0F1217','Abdul Wahid Karimi','a.karimi@hkrc.example','Programme manager','Organisation admin','Active')}
  {member('FN','#2747D1','Farida Noori','farida.noori@hkrc.example','Data officer','Member','Active',True)}
  {member('HS','#4B525C','Hamid Safi','hamid.safi@hkrc.example','Data officer','Member','Active')}
  {member('ZW','#4B525C','Zarghuna Wardak','z.wardak@hkrc.example','Field staff','Member','Active')}
  {member('MS','#4B525C','Mirwais Sadat','m.sadat@hkrc.example','Field staff','Member','Active')}
  {member('—','#B9BEC6','Invitation sent','n.hotak@hkrc.example','Field staff','Member','Invited · 2 days')}
</div>
<div style="display: flex; flex-direction: column; gap: 14px; padding: 20px; border: 1px dashed #D5D8DD;">
  <span style="{MONO} font-size: 11px; color: #6B727C;">STATE · ORGANISATION ADMIN VIEW: INVITE SOMEONE</span>
  <div style="display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) 200px; gap: 12px; align-items: end;">
    {label('Work email', '<input placeholder="name@hkrc.example" style="'+INPUT+'">')}{label('Job title', inp('Field staff'))}{label('Access', '<select style="'+INPUT+' background: #FFFFFF;"><option>Member</option><option>Organisation admin</option></select>')}
  </div>
  <div style="display: flex; align-items: center; gap: 12px;"><a href="W21-AccountSettings.dc.html#members" style="{BTN_DARK} height: 40px;">Send invitation</a><span style="font-size: 12px; color: #6B727C;">The link works for 7 days. Only addresses at hkrc.example can be invited.</span></div>
  <div style="display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: #3A414A;"><span style="font-weight: 600; color: #0F1217;">Admins also get a menu on each member row</span><span>Make organisation admin · Make member · Resend invitation · Cancel invitation · Deactivate (their entries stay; they can no longer sign in)</span><span style="color: #6B727C;">The last organisation admin cannot be made a member or deactivated.</span></div>
</div>""")}
</div>'''
write('W21-AccountSettings.dc.html','Settings · ReliefLedger', ws_shell('settings','ngo',main,1820), 1440, 1820, fonts=GEIST, style=WEBSTYLE)

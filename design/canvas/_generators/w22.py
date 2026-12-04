from lib import *
def cap(t): return f'<span style="font-size: 13px; color: #4B525C;">{t}</span>'
def framed(inner, h): return f'<div style="border: 1px solid #D5D8DD; border-radius: 4px; overflow: hidden; min-height: {h}px; display: flex; flex-direction: column;">{inner}</div>'
demo = '''<div role="note" style="display: flex; align-items: center; gap: 12px; padding: 8px 40px; background: #0F1217; color: #FFFFFF; font-size: 13px;">
  <span style="font-family: 'Geist Mono', monospace; font-size: 11px; letter-spacing: 0.06em; padding: 2px 6px; border: 1px solid #FFFFFF; border-radius: 3px;">DEMO DATA</span>
  <span style="flex: 1;">Deliveries, promises and organisation activity on this site are illustrative. Population, damage and funding figures are real (OCHA, USGS).</span>
  <a href="W06-OpenData.dc.html" style="color: #FFFFFF; text-decoration: underline;">About the data</a>
</div>'''
offline = '''<div role="status" style="display: flex; align-items: center; gap: 12px; padding: 10px 40px; background: #FCE1D4; color: #5C1D07; font-size: 14px;">
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8A2A0B" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9.5a13 13 0 0 1 18 0M6 13a8 8 0 0 1 12 0M9.2 16.3a3.5 3.5 0 0 1 5.6 0M12 20h.01M4 4l16 16"></path></svg>
  <span style="flex: 1;"><strong style="font-weight: 600;">You are offline.</strong> Figures are from 14:20. Your draft is saved in this browser and sends when the connection is back.</span>
  <a href="W22-States.dc.html" style="color: #8A2A0B; font-weight: 500;">Retry now</a>
</div>'''
def errpage(code, title, text, actions):
    return framed(f'''<dc-import name="PublicHeader" active="" hint-size="100%,64px"></dc-import>
<div style="padding: 56px 48px; display: flex; flex-direction: column; gap: 16px; max-width: 560px;">
  <span style="font-family: 'Geist Mono', monospace; font-size: 56px; font-weight: 500; color: #D5D8DD; letter-spacing: -0.02em; line-height: 1;">{code}</span>
  <h2 style="margin: 0; font-size: 28px; font-weight: 600; letter-spacing: -0.02em;">{title}</h2>
  <p style="margin: 0; font-size: 15px; line-height: 1.55; color: #4B525C;">{text}</p>
  <div style="display: flex; gap: 10px; margin-top: 6px;">{actions}</div>
</div>''', 470)
e404 = errpage('404','This page is not in the ledger','The link may be old, or the district or village was renamed in the 2026 boundaries. Search for it, or start from the emergencies.', f'<a href="W18-Search.dc.html" style="{BTN_DARK}">Search</a><a href="W26-Emergencies.dc.html" style="{BTN_LINE}">All emergencies</a>')
e500 = errpage('500','Something broke on our side','Nothing you entered is lost. Drafts stay in this browser. Try again in a minute; if it keeps happening, tell us with this code: <span style="font-family: \'Geist Mono\', monospace; color: #0F1217;">err-7f3a91</span>.', f'<a href="W22-States.dc.html" style="{BTN_DARK}">Try again</a><a href="W06-OpenData.dc.html" style="{BTN_LINE}">Service status</a>')
def empty(title, text, action, svgpath):
    return f'''<div style="border-top: 1px solid #0F1217; padding: 32px 0 8px; display: flex; flex-direction: column; gap: 10px; align-items: flex-start;">
  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#8D939C" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="{svgpath}"></path></svg>
  <h3 style="margin: 0; font-size: 17px; font-weight: 600;">{title}</h3>
  <p style="margin: 0; font-size: 14px; line-height: 1.55; color: #4B525C;">{text}</p>
  {action}
</div>'''
empties = ''.join([
 f'<div style="display: flex; flex-direction: column; gap: 8px;">{cap("Home, no active emergency")}{empty("No active emergencies right now","When a cluster declares an emergency, its gaps appear here. Past responses stay open to read.", f"<a href=\"W26-Emergencies.dc.html\" style=\"{BTN_SM}\">Past emergencies</a>", "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17ZM8 12h8")}</div>',
 f'<div style="display: flex; flex-direction: column; gap: 8px;">{cap("District page, no deliveries yet")}{empty("Nothing delivered in Dawlat Shah yet","30 families are counted. No organisation has reported a delivery or a promise here. Every item is fully missing.", f"<a href=\"W09-Pledge.dc.html\" style=\"{BTN_SM}\">Promise items here</a>", "M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5V20h-17zM3.5 13.5 6 6h12l2.5 7.5")}</div>',
 f'<div style="display: flex; flex-direction: column; gap: 8px;">{cap("Our ledger, new organisation")}{empty("Your ledger is empty","Report your first distribution, or upload a sheet of past ones. Each entry is checked against the need before it goes public.", f"<a href=\"W10-ReportDistribution.dc.html\" style=\"{BTN_SM}\">Report a distribution</a>", "M5 4.5h14v15H5zM8.5 9h7M8.5 12.5h7M8.5 16h4")}</div>',
 f'<div style="display: flex; flex-direction: column; gap: 8px;">{cap("Verification queue, all checked")}{empty("Queue is clear","All 312 entries in this emergency have been checked. New entries arrive here as organisations report.", f"<a href=\"W15-Verification.dc.html\" style=\"{BTN_SM}\">See checked entries</a>", "M12 3.5 19.5 6v5.5c0 4.5-3.2 8-7.5 9-4.3-1-7.5-4.5-7.5-9V6L12 3.5ZM9 12l2 2 4-4")}</div>'])
sk = lambda w,h=12: f'<span style="display: block; width: {w}; height: {h}px; border-radius: 3px; background: #ECEEF1;"></span>'
grid_rows = ''.join(f'<div style="display: grid; grid-template-columns: 180px repeat(6, minmax(0, 1fr)); gap: 4px; align-items: center; height: 44px;">{sk("70%")}' + ''.join(f'<span style="display: block; height: 36px; background: #F5F6F8;"></span>' for _ in range(6)) + '</div>' for _ in range(6))
skeleton_grid = f'<div aria-busy="true" aria-label="Loading the coverage grid" style="display: flex; flex-direction: column; gap: 4px;"><div style="display: grid; grid-template-columns: 180px repeat(6, minmax(0, 1fr)); gap: 4px; height: 28px; align-items: center;">{sk("40%")}' + ''.join(sk('50%') for _ in range(6)) + f'</div>{grid_rows}</div>'
list_rows = ''.join(f'<div style="display: flex; gap: 14px; align-items: center; padding: 14px 0; border-bottom: 1px solid #E4E6EA;">{sk("48px")}<span style="display: flex; flex-direction: column; gap: 8px; flex: 1;">{sk(w)}{sk("30%",10)}</span>{sk("64px",22)}</div>' for w in ['62%','48%','70%','55%'])
skeleton_list = f'<div aria-busy="true" aria-label="Loading entries" style="display: flex; flex-direction: column;">{list_rows}</div>'
body = web(f'''<div style="padding: 40px; display: flex; flex-direction: column; gap: 48px;">
  <div style="display: flex; flex-direction: column; gap: 6px;"><h1 style="margin: 0; font-size: 28px; font-weight: 600; letter-spacing: -0.02em;">System states</h1><p style="margin: 0; font-size: 15px; color: #4B525C; max-width: 760px;">Shared across the public site, the workspace and coordination. Copy is final; the builder reuses one component per state.</p></div>
  <section style="display: flex; flex-direction: column; gap: 10px;">{cap("Notice bars: demo data (always on while /v1/meta says demoData) and offline (workspace forms)")}<div style="display: flex; flex-direction: column; gap: 12px; margin: 0 -40px;">{demo}{offline}</div></section>
  <section style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 40px;"><div style="display: flex; flex-direction: column; gap: 10px;">{cap("404, unknown page or record")}{e404}</div><div style="display: flex; flex-direction: column; gap: 10px;">{cap("500, server error (shows the request id from the problem response)")}{e500}</div></section>
  <section style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 32px;">{empties}</section>
  <section style="display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: 40px;"><div style="display: flex; flex-direction: column; gap: 10px;">{cap("Loading: coverage grid skeleton (shown after 300 ms; no spinner)")}{skeleton_grid}</div><div style="display: flex; flex-direction: column; gap: 10px;">{cap("Loading: list skeleton (ledger, activity, queue)")}{skeleton_list}</div></section>
</div>''', 1700)
write('W22-States.dc.html','System states · ReliefLedger', body, 1440, 1700, fonts=GEIST, style=WEBSTYLE)

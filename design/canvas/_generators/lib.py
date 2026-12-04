import os, json
# Boards are written next to the existing ones, in design/canvas.
P = os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir, '')
GEIST = '<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&amp;family=Geist+Mono:wght@400;500&amp;display=swap" rel="stylesheet">'
ROBOTO = '<link href="https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&amp;family=Roboto+Mono:wght@400;500&amp;display=swap" rel="stylesheet">'
def write(name, title, body, w, h, fonts='', style='', logic='return {};', props=None):
    pr = {"$preview": {"width": w, "height": h}}
    if props: pr.update(props)
    html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
{fonts}
<style>body{{margin:0}}a{{color:#2747D1;text-decoration:none}}{style}</style>
</helmet>
{body.strip()}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{json.dumps(pr, ensure_ascii=False)}'>
class Component extends DCLogic {{
  renderVals() {{
    {logic.strip()}
  }}
}}
</script>
</body>
</html>
'''
    open(P + name, 'w', encoding='utf-8').write(html)
    print('wrote', name, len(html))

# phone frame helpers
IOS_FONT = "-apple-system, 'SF Pro Text', system-ui, sans-serif"
def ios_frame(inner, bg='#F2F2F7', label=''):
    cap = f'<span style="font-family: Geist, system-ui, sans-serif; font-size: 13px; color: #3A414A; height: 20px; padding-left: 2px;">{label}</span>' if label else ''
    return f'''<div style="display: flex; flex-direction: column; gap: 10px;">{cap}<div style="width: 390px; height: 844px; overflow: hidden; position: relative; box-sizing: border-box; background: {bg}; color: #0F1217; font-family: {IOS_FONT}; font-variant-numeric: tabular-nums; flex-shrink: 0;">
{inner}
</div></div>'''
def and_frame(inner, bg='#F9F9FF', label=''):
    cap = f'<span style="font-family: Geist, system-ui, sans-serif; font-size: 13px; color: #3A414A; height: 20px; padding-left: 2px;">{label}</span>' if label else ''
    return f'''<div style="display: flex; flex-direction: column; gap: 10px;">{cap}<div style="width: 390px; height: 844px; overflow: hidden; position: relative; box-sizing: border-box; background: {bg}; color: #1B1D24; font-family: Roboto, system-ui, sans-serif; font-variant-numeric: tabular-nums; flex-shrink: 0;">
{inner}
</div></div>'''
def row(frames):
    return '<div style="display: flex; gap: 40px; align-items: flex-start; padding: 0; background: #E9EBEF;">\n' + '\n'.join(frames) + '\n</div>'
def multi_w(n): return n*390 + (n-1)*40
LOGO = '<svg width="{s}" height="{s}" viewBox="0 0 28 28" aria-hidden="true"><rect x="2" y="9" width="12" height="10" fill="#2747D1"></rect><rect x="14" y="9" width="5" height="10" fill="#9AAAF0"></rect><rect x="19.75" y="9.75" width="6.5" height="8.5" fill="none" stroke="#E8471C" stroke-width="1.5"></rect></svg>'
def logo(s=26): return LOGO.format(s=s)
def ios_tab(active, outbox=4): return f'<div style="position: absolute; left: 0; bottom: 0;"><dc-import name="IosTabBar" active="{active}" outbox="{outbox}" hint-size="390px,84px"></dc-import></div>'
def and_nav(active, outbox=4): return f'<div style="position: absolute; left: 0; bottom: 0;"><dc-import name="AndroidNavBar" active="{active}" outbox="{outbox}" hint-size="390px,80px"></dc-import></div>'
def icon(kind, size=22, color='#0F1217'): return f'<dc-import name="ItemIcon" kind="{kind}" size="{size}" color="{color}" hint-size="{size}px,{size}px"></dc-import>'

WEBSTYLE = 'a:hover{color:#1A2F99;text-decoration:underline}input,select,textarea{font:inherit}'
def web(inner, minh=900):
    return f'<div style="font-family: Geist, system-ui, sans-serif; color: #0F1217; background: #FFFFFF; font-variant-numeric: tabular-nums; min-height: {minh}px;">\n{inner}\n</div>'
def pub_header(active): return f'<dc-import name="PublicHeader" active="{active}" hint-size="100%,64px"></dc-import>'
def ws_shell(active, mode, main, minh=1200):
    return f'''<div style="font-family: Geist, system-ui, sans-serif; color: #0F1217; background: #FFFFFF; display: flex; flex-wrap: wrap; align-items: stretch; font-variant-numeric: tabular-nums; min-height: {minh}px;">
  <div style="flex: 1 1 248px; max-width: 248px; min-width: 248px;">
    <dc-import name="WorkspaceNav" active="{active}" mode="{mode}" hint-size="248px,900px"></dc-import>
  </div>
  <main style="flex: 999 1 560px; min-width: 0; padding: 32px 40px 72px; box-sizing: border-box; display: flex; flex-direction: column; gap: 32px; max-width: 1192px;">
{main}
  </main>
</div>'''
MONO = "font-family: 'Geist Mono', monospace;"
def kicker(t): return f'<span style="{MONO} font-size: 12px; color: #6B727C; letter-spacing: 0.04em;">{t}</span>'
BTN_DARK = 'display: inline-flex; align-items: center; justify-content: center; height: 44px; padding: 0 18px; border-radius: 6px; background: #0F1217; color: #FFFFFF; font-size: 15px; font-weight: 500; text-decoration: none;'
BTN_LINE = 'display: inline-flex; align-items: center; justify-content: center; height: 44px; padding: 0 16px; border: 1px solid #D5D8DD; border-radius: 6px; color: #0F1217; font-size: 15px; font-weight: 500; text-decoration: none; box-sizing: border-box;'
BTN_SM = 'display: inline-flex; align-items: center; height: 36px; padding: 0 12px; border: 1px solid #D5D8DD; border-radius: 6px; color: #0F1217; font-size: 14px; font-weight: 500; text-decoration: none; box-sizing: border-box;'
INPUT = 'height: 44px; padding: 0 12px; border: 1px solid #D5D8DD; border-radius: 6px; font-size: 15px; color: #0F1217; box-sizing: border-box; width: 100%;'
def label(text, control, hint=''):
    h = f'<span style="font-weight: 400; font-size: 12px; color: #6B727C;">{hint}</span>' if hint else ''
    return f'<label style="display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 500;">{text}{control}{h}</label>'
def h2(t, right=''): return f'<div style="display: flex; align-items: baseline; justify-content: space-between; gap: 12px; border-bottom: 1px solid #0F1217; padding-bottom: 10px;"><h2 style="margin: 0; font-size: 20px; font-weight: 600; letter-spacing: -0.01em;">{t}</h2><span style="font-size: 13px; color: #4B525C;">{right}</span></div>'
def tag(t, kind='neutral'):
    c = {'ok':('#DCE2FB','#1A2F99'),'warn':('#FCE1D4','#8A2A0B'),'neutral':('#F0F1F4','#3A414A'),'dark':('#0F1217','#FFFFFF'),'miss':('#C2380F','#FFFFFF')}[kind]
    return f'<span style="display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 4px; background: {c[0]}; color: {c[1]}; font-size: 12px; font-weight: 500; white-space: nowrap;">{t}</span>'

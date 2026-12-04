from lib import *
HATCH = 'repeating-linear-gradient(135deg,#2747D1 0 1.5px,#C9D2F7 1.5px 4px)'
def bar(d, p, h=10):
    m = round(max(0, 100 - d - p), 1)
    return f'<div role="img" aria-label="{d}% delivered, {p}% promised, {m}% missing" style="display: flex; height: {h}px; width: 100%;"><span style="width: {d}%; background: #2747D1;"></span><span style="width: {p}%; background: {HATCH};"></span><span style="width: {m}%; background: #E8471C;"></span></div>'
def legend():
    sw = lambda bg, t: f'<span style="display: inline-flex; align-items: center; gap: 6px;"><span style="width: 12px; height: 12px; background: {bg};"></span>{t}</span>'
    return f'<div style="display: flex; gap: 16px; font-size: 12px; color: #4B525C;">{sw("#2747D1","Delivered")}{sw(HATCH,"Promised")}{sw("#E8471C","Missing")}</div>'
def page(inner, pad='40px 40px 80px'):
    return f'<main style="max-width: 1360px; margin: 0 auto; padding: {pad}; box-sizing: border-box; display: flex; flex-direction: column; gap: 40px;">\n{inner}\n</main>'
def chip(t, on=False, href='#'):
    st = 'background: #0F1217; color: #FFFFFF; border-color: #0F1217;' if on else 'background: #FFFFFF; color: #0F1217;'
    return f'<a href="{href}" aria-pressed="{"true" if on else "false"}" style="display: inline-flex; align-items: center; height: 32px; padding: 0 12px; border: 1px solid #D5D8DD; border-radius: 16px; font-size: 13px; font-weight: 500; text-decoration: none; {st}">{t}</a>'
def selectbox(t, w=180):
    return f'<span style="display: inline-flex; align-items: center; justify-content: space-between; gap: 10px; height: 36px; padding: 0 10px 0 12px; min-width: {w}px; border: 1px solid #D5D8DD; border-radius: 6px; font-size: 14px; box-sizing: border-box;">{t}<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="#4B525C" stroke-width="1.5"></path></svg></span>'
def footer():
    return '''<footer style="border-top: 1px solid #E4E6EA;"><div style="max-width: 1360px; margin: 0 auto; padding: 24px 40px; box-sizing: border-box; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; font-size: 13px; color: #6B727C;"><span>Population, damage and funding figures: OCHA, IOM DTM, USGS, FTS. Deliveries and promises: reported by organisations.</span><span><a href="W06-OpenData.dc.html">Open data</a> · <a href="W06-OpenData.dc.html">Method</a></span></div></footer>'''

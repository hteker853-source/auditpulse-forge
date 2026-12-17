import json,sys
from playwright.sync_api import sync_playwright
ax=open('/tmp/axe/node_modules/axe-core/axe.min.js').read()
U="https://one-atlas-ypgm.atlassian.net/browse/MVD-7"
with sync_playwright() as p:
    b=p.chromium.connect_over_cdp("http://127.0.0.1:9223"); pg=b.contexts[0].new_page(); pg.set_viewport_size({"width":1440,"height":900})
    try:
        pg.goto(U,wait_until='domcontentloaded'); pg.wait_for_timeout(11000)
        if pg.get_by_text('Dismiss Quickstart').count(): pg.get_by_text('Dismiss Quickstart').first.click(); pg.wait_for_timeout(1500)
        pg.mouse.click(360,173); pg.wait_for_timeout(1500); pg.mouse.click(470,223); pg.wait_for_timeout(10000)
        pg.add_script_tag(content=ax)
        r=pg.evaluate("""async()=>{const h=[...document.querySelectorAll('h1,h2,h3,h4,div,span')].find(e=>e.children.length===0&&e.textContent.trim()==='AuditPulse Readiness'); let root=h; for(let i=0;i<9&&root.parentElement;i++) root=root.parentElement; const res=await axe.run(root,{runOnly:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}); return {n:root.querySelectorAll('*').length,v:res.violations.map(v=>({id:v.id,impact:v.impact,count:v.nodes.length,html:v.nodes[0].html.slice(0,140),help:v.help})),passes:res.passes.length}}""")
        print(json.dumps(r,indent=1))
    finally: pg.close()

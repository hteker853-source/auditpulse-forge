import json,sys
from playwright.sync_api import sync_playwright
ax=open('/tmp/axe/node_modules/axe-core/axe.min.js').read()
U="https://one-atlas-ypgm.atlassian.net/jira/software/projects/MVD/apps/4bc0d5cd-f91a-4ad3-831f-c7198a94a8ea/5b6225bc-6a5e-4d4a-a6cb-55ccb2be2d13"
with sync_playwright() as p:
    b=p.chromium.connect_over_cdp("http://127.0.0.1:9223"); pg=b.contexts[0].new_page(); pg.set_viewport_size({"width":1440,"height":900})
    try:
        pg.goto(U,wait_until="domcontentloaded"); pg.wait_for_timeout(22000)
        pg.add_script_tag(content=ax)
        r=pg.evaluate("""async()=>{const h=[...document.querySelectorAll('h1,h2')].find(e=>/AuditPulse — Release/.test(e.textContent)); let root=h; for(let i=0;i<6&&root.parentElement;i++) root=root.parentElement; const res=await axe.run(root,{runOnly:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}); return {n:root.querySelectorAll('*').length,v:res.violations.map(v=>({id:v.id,impact:v.impact,count:v.nodes.length,html:v.nodes[0].html.slice(0,140),help:v.help})),passes:res.passes.length}}""")
        print(json.dumps(r,indent=1))
    finally: pg.close()

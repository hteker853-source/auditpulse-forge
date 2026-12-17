"""Gerçek zamanlı kayıt: dış MCP istemcisi (mcp_client.py) canlı çalışır, çıktısı terminal sayfasında akar,
Playwright sayfayı video olarak kaydeder. Hiçbir şey önceden yazılmış kart değil; çıktı alt süreçten gelir."""
import subprocess, threading, http.server, json, os, sys, time, urllib.parse, shutil
OUT = "/home/gh/yarisma-projeleri/codegeist/video/rec"
buf = []; done = [False]
PAGE = """<!doctype html><meta charset=utf-8><style>
body{margin:0;background:#0d1117;color:#c9d1d9;font:17px/1.45 'DejaVu Sans Mono',monospace}
#bar{background:#161b22;padding:10px 18px;border-bottom:1px solid #30363d;color:#8b949e;font-size:15px}
#bar b{color:#58a6ff} pre{margin:0;padding:14px 18px;white-space:pre-wrap;word-break:break-all;height:640px;overflow:hidden}
.ok{color:#3fb950}.hd{color:#d29922}.tl{color:#58a6ff}</style>
<div id=bar><b>external MCP client</b> (Python, no Atlassian SDK) → https://mcp.atlassian.com/forge/4bc0d5cd-… · OAuth 2.1 + PKCE · live</div><pre id=o></pre>
<script>let n=0;const o=document.getElementById('o');
function col(l){if(/^(== |tools\\/list|initialize|token exchange)/.test(l))return 'hd';if(/tools\\/call/.test(l))return 'tl';if(/ 200\\b|HTTP 200/.test(l))return 'ok';return ''}
async function p(){const r=await fetch('/out?from='+n);const j=await r.json();for(const l of j.lines){const d=document.createElement('div');d.className=col(l);d.textContent=l.length>230?l.slice(0,230)+' …':l;o.appendChild(d)}
n=j.n;o.scrollTop=o.scrollHeight;window.__done=j.done}setInterval(p,250)</script>"""
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s):
        u = urllib.parse.urlparse(s.path)
        if u.path == "/out":
            n = int(urllib.parse.parse_qs(u.query).get("from", ["0"])[0])
            body = json.dumps({"lines": buf[n:], "n": len(buf), "done": done[0]}).encode(); ct = "application/json"
        else: body = PAGE.encode(); ct = "text/html"
        s.send_response(200); s.send_header("Content-Type", ct); s.end_headers(); s.wfile.write(body)
    def log_message(s, *a): pass
srv = http.server.HTTPServer(("127.0.0.1", 8797), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 1280, "height": 720}, record_video_dir=OUT, record_video_size={"width": 1280, "height": 720})
    pg = ctx.new_page(); pg.goto("http://127.0.0.1:8797/"); pg.wait_for_timeout(1500)
    env = dict(os.environ, MCP_LOG=OUT + "/transcript_recorded.txt", PYTHONUNBUFFERED="1")
    pr = subprocess.Popen(["python3", "-u", "/home/gh/yarisma-projeleri/codegeist/auditpulse/docs/evidence/mcp_client.py", "{}", "all"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
    for line in pr.stdout: buf.append(line.rstrip("\n"))
    pr.wait(); buf.append(f"[exit {pr.returncode}]"); done[0] = True
    pg.wait_for_timeout(5000)
    v = pg.video; ctx.close(); b.close(); shutil.move(v.path(), OUT + "/mcp_live.webm")
print("saved", OUT + "/mcp_live.webm", "exit", pr.returncode)

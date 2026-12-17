#!/usr/bin/env python3
"""Minimal external MCP client (OAuth 2.1 + PKCE) for the AuditPulse rovo:mcp endpoint.
Consent is given in the agent's logged-in Chrome. Tokens are never printed or stored."""
import base64, hashlib, json, os, secrets, sys, threading, time, urllib.parse, urllib.request, http.server
APP="4bc0d5cd-f91a-4ad3-831f-c7198a94a8ea"
BASE=f"https://mcp.atlassian.com/forge/{APP}"
LOG=open(os.environ.get("MCP_LOG","/home/gh/yarisma-projeleri/codegeist/mcp_proof/transcript.txt"),"a")
def log(*a):
    t=" ".join(str(x) for x in a); print(t); LOG.write(t+"\n"); LOG.flush()
def hreq(url,data=None,headers=None,method=None):
    h={"Accept":"application/json"}; h.update(headers or {})
    if isinstance(data,dict): data=json.dumps(data).encode(); h["Content-Type"]="application/json"
    elif isinstance(data,str): data=data.encode()
    r=urllib.request.Request(url,data=data,headers=h,method=method)
    try:
        with urllib.request.urlopen(r,timeout=40) as x: return x.status,dict(x.headers),x.read().decode()
    except urllib.error.HTTPError as e: return e.code,dict(e.headers),e.read().decode()
log("== AuditPulse MCP external client run", time.strftime("%Y-%m-%d %H:%M:%S UTC",time.gmtime()))
st,h,b= hreq(f"https://mcp.atlassian.com/.well-known/oauth-protected-resource/forge/{APP}"); log("resource metadata",st); rm=json.loads(b)
asu=rm["authorization_servers"][0]; log("authorization server",asu)
for p in ["/.well-known/oauth-authorization-server","/.well-known/openid-configuration"]:
    st,h,b= hreq(asu.rstrip("/")+p)
    if st==200: am=json.loads(b); break
log("endpoints", {k:am.get(k) for k in ["authorization_endpoint","token_endpoint","registration_endpoint"]})
import socket
_s=socket.socket(); _s.bind(("127.0.0.1",0)); port=_s.getsockname()[1]; _s.close(); redirect=f"http://127.0.0.1:{port}/callback"
reg={"client_name":"AuditPulse MCP test client","redirect_uris":[redirect],"grant_types":["authorization_code","refresh_token"],"response_types":["code"],"token_endpoint_auth_method":"none"}
st,h,b= hreq(am["registration_endpoint"],reg,method="POST"); log("client registration",st)
if st not in (200,201): log(b[:300]); sys.exit(1)
cid=json.loads(b)["client_id"]
ver=secrets.token_urlsafe(48); chal=base64.urlsafe_b64encode(hashlib.sha256(ver.encode()).digest()).rstrip(b"=").decode(); state=secrets.token_urlsafe(16)
scopes=" ".join(rm.get("scopes_supported") or [])
q={"response_type":"code","client_id":cid,"redirect_uri":redirect,"state":state,"code_challenge":chal,"code_challenge_method":"S256","resource":BASE}
if scopes: q["scope"]=scopes
auth_url=am["authorization_endpoint"]+"?"+urllib.parse.urlencode(q)
got={}
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s):
        u=urllib.parse.urlparse(s.path)
        if u.path=="/callback": got.update({k:v[0] for k,v in urllib.parse.parse_qs(u.query).items()})
        s.send_response(200); s.send_header("Content-Type","text/plain"); s.end_headers(); s.wfile.write(b"AuditPulse MCP test: authorised, you can close this tab.")
    def log_message(s,*a): pass
srv=http.server.HTTPServer(("127.0.0.1",port),H); threading.Thread(target=srv.serve_forever,daemon=True).start()
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b_=p.chromium.connect_over_cdp("http://127.0.0.1:9223"); pg=b_.contexts[0].new_page(); pg.set_viewport_size({"width":1280,"height":900})
    pg.goto(auth_url,wait_until="domcontentloaded"); 
    for i in range(30):
        if got: break
        pg.wait_for_timeout(2000)
        if i in (3,6): pg.screenshot(path=f"/home/gh/yarisma-projeleri/codegeist/mcp_proof/consent_{i}.png"); log("consent page text:",pg.inner_text("body")[:500].replace("\n"," | "))
        for name in ["Accept","Allow access","Allow","Approve","Authorize"]:
            btn=pg.get_by_role("button",name=name,exact=True)
            if btn.count() and btn.first.is_visible(): log("clicking",name); btn.first.click(); pg.wait_for_timeout(3000); break
    try: pg.close()
    except Exception: pass
if "code" not in got: log("no code received",{k:v for k,v in got.items() if k!="code"}); sys.exit(2)
if got.get("state")!=state: log("state mismatch"); sys.exit(3)
tf={"grant_type":"authorization_code","code":got["code"],"redirect_uri":redirect,"client_id":cid,"code_verifier":ver,"resource":BASE}
st,h,b= hreq(am["token_endpoint"],urllib.parse.urlencode(tf),{"Content-Type":"application/x-www-form-urlencoded"},"POST"); log("token exchange",st)
if st!=200: log(b[:200]); sys.exit(4)
tok=json.loads(b)["access_token"]
sid=[None]
def rpc(method,params=None,i=[10],notify=False):
    msg={"jsonrpc":"2.0","method":method}
    if params is not None: msg["params"]=params
    if not notify: i[0]+=1; msg["id"]=i[0]
    hd={"Authorization":"Bearer "+tok,"Accept":"application/json, text/event-stream"}
    if sid[0]: hd["Mcp-Session-Id"]=sid[0]
    st,h,b= hreq(BASE,msg,hd,"POST")
    for k,v in h.items():
        if k.lower()=="mcp-session-id": sid[0]=v
    if "data:" in b and not b.strip().startswith("{"):
        b="".join(l[5:].strip() for l in b.splitlines() if l.startswith("data:"))
    try: return st,(json.loads(b) if b.strip() else {})
    except Exception: return st,{"raw":b[:200]}
st,r=rpc("initialize",{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"auditpulse-external-test","version":"1.0"}}); log("initialize",st,json.dumps(r.get("result",{}).get("serverInfo",r))[:200])
rpc("notifications/initialized",{},notify=True)
st,r=rpc("tools/list"); tools=r.get("result",{}).get("tools",[]); log("tools/list",st,[t["name"] for t in tools], json.dumps(r)[:600])
if tools and len(sys.argv)>2 and sys.argv[2]=="all":
    for t in tools: log("schema",t["name"],json.dumps(t.get("inputSchema",{}).get("properties",{}))[:300],"required",t.get("inputSchema",{}).get("required"))
    calls=[("evaluate-issue-compliance",{"issueKey":"MVD-7"}),("evaluate-project-readiness",{"projectKey":"MVD"}),("create-evidence-subtask",{"issueKey":"MVD-5","controlName":"QA Verification","standardClause":"IEC 62304 cl. 5.5-5.7"}),("generate-audit-pack",{"projectKey":"MVD"})]
    for name,args in calls:
        st,r=rpc("tools/call",{"name":name,"arguments":args}); txt=json.dumps(r)
        log("tools/call",name,args,"HTTP",st); log("  result:",txt[:700])
    sys.exit(0)
if tools:
    want=sys.argv[2] if len(sys.argv)>2 else 'evaluate-project-readiness'
    pick=[t for t in tools if t['name']==want] or tools
    t=pick[0]; log("input schema of",t["name"],json.dumps(t.get("inputSchema"))[:400])
    args=json.loads(sys.argv[1]) if len(sys.argv)>1 else {}
    st,r=rpc("tools/call",{"name":t["name"],"arguments":args}); log("tools/call",t["name"],args,st); log(json.dumps(r)[:2500]); open("/home/gh/yarisma-projeleri/codegeist/mcp_proof/last_result.json","w").write(json.dumps(r))

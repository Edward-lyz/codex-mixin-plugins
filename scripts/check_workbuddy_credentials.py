"""Exercise the shipped WorkBuddy resolver through a real Mixin gateway and loopback upstream."""
import argparse
from contextlib import contextmanager
import http.server
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
CAP = "provider.selected_credential@1"
ENTRY = """import fs from 'node:fs'; import path from 'node:path'; import readline from 'node:readline';
import {createDispatch} from './negotiated.mjs'; import {handlers} from './index.mjs';
globalThis.fetch=()=>{throw Error('unexpected non-fixture networking')};
const data=process.env.MIXIN_PLUGIN_DATA_DIR;
const dispatcher=createDispatch({...handlers,
  'provider.list_models':async()=>({models:[{id:'m1',display_name:'m1'}]}),
  'provider.prepare_request': async p=>{
    const result=await handlers['provider.prepare_request'](p);
    // Only substitute transport destination. Real WorkBuddy chose the credential, headers
    // and selected-credential marker; the production host still verifies the loopback grant.
    return {...result,url:p.payload.default_url,cache_ttl_secs:0};
  },
  'auth.refresh':async ({settings,payload, secrets})=>{
    if(Object.keys(secrets).join(',')!=='browser_session_'+settings.region)throw Error('scope');
    const reason=payload.reason;
    fs.appendFileSync(path.join(data,'fixture-events'),settings.region+':'+reason+'\\n');
    if(reason!=='user' && fs.existsSync(path.join(data,'fixture-fail')))throw Error('fixture unavailable');
    return {userId:'offline-user',accessToken:reason==='user'?'fixture-old':'fixture-rotated',expiresAt:Date.now()+(reason==='user'?30000:3600000)};
  }});
for await (const line of readline.createInterface({input:process.stdin})){
  const {method,id,params}=JSON.parse(line);
  try{console.log(JSON.stringify({jsonrpc:'2.0',id,result:await dispatcher(method,params)}));}
  catch{console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32000,message:'fixture',data:{code:'unavailable'}}}));}
}
"""


class Upstream(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.tokens.append(self.headers.get("Authorization"))
        if self.server.reject_once:
            self.server.reject_once = False
            body = b'{"error":{"message":"fixture"}}'
            self.send_response(401)
            self.send_header("Content-Type", "application/json")
        else:
            body = b'data: {"id":"fixture","model":"m1","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)


@contextmanager
def gateway(host, env):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0)); port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    process = subprocess.Popen([host, "--no-tui", "serve", "--bind", f"127.0.0.1:{port}", "--no-client-sync"],
        env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            if process.poll() is not None: raise AssertionError("gateway exited before startup")
            try:
                with urllib.request.urlopen(base+"/v1/models",timeout=1): break
            except OSError: time.sleep(.1)
        else: raise AssertionError("gateway did not start")
        yield base
    finally:
        process.terminate()
        process.wait(timeout=12)


def run(host, region, server, tmp):
    home=tmp/region; home.mkdir(); fixture=home/"fixture"; shutil.copytree(ROOT/"plugins/workbuddy-proxy",fixture)
    origin=f"http://127.0.0.1:{server.server_port}"
    manifest=json.loads((fixture/"mixin-plugin.json").read_text())
    manifest["runtime"]["entry"]="fixture.mjs"
    manifest["permissions"]["upstream_origins"]=[origin]
    manifest["capabilities"]["provider"]["base_url"]=origin+"/v1"
    (fixture/"mixin-plugin.json").write_text(json.dumps(manifest))
    (fixture/"fixture.mjs").write_text(ENTRY)
    env={"PATH":os.environ["PATH"],"HOME":str(home),"XDG_CONFIG_HOME":str(home),"XDG_STATE_HOME":str(home),
         "XDG_CACHE_HOME":str(home),"XDG_DATA_HOME":str(home),"CODEX_HOME":str(home/"codex"),
         "CODEX_GATEWAY_CONFIG":str(home/"config.json"),"CODEX_GATEWAY_SERVICE_ID":"wb-selection-"+region,
         "HTTP_PROXY":"http://127.0.0.1:9","HTTPS_PROXY":"http://127.0.0.1:9","NO_PROXY":"127.0.0.1,localhost"}
    secret="browser_session_{region}"
    def plugin(*args):
        r=subprocess.run([host,"--no-tui","plugin",*args,"--json"],env=env,capture_output=True,text=True,timeout=20)
        assert r.returncode==0,(args[0],r.stderr)
        return json.loads(r.stdout)
    plugin("install",str(fixture),"--grant","provider.http@1","--grant",CAP,"--grant","auth.refresh@1",
           "--grant-origin",origin,"--grant-credential","provider.prepare_request:api_key",
           "--grant-credential","provider.prepare_request:"+secret,"--grant-credential","auth.refresh:"+secret)
    def config(secrets):
        return plugin("config","set","--id","workbuddy-proxy","--values-json",json.dumps({"region":region}),"--secrets-json",json.dumps(secrets))
    # Store a short-lived browser session using the real, revision-checked host transaction.
    config({"api_key":"fixture-static","browser_session_"+region:json.dumps({"accessToken":"fixture-old","userId":"offline-user"})})
    assert plugin("action","--id","workbuddy-proxy","--action","refresh_session")["data"]["committed"]
    data=home/"native-plugins/data/workbuddy-proxy"; fault=data/"fixture-fail";fault.touch()
    events=lambda:(data/"fixture-events").read_text().splitlines()
    assert events()==[region+":user"]
    def request(base):
        req=urllib.request.Request(base+"/v1/responses",data=json.dumps({"model":"m1-plugin-workbuddy","input":"hello","stream":True}).encode(),headers={"Content-Type":"application/json"})
        try:
            with urllib.request.urlopen(req,timeout=15) as r: return r.status,r.read()
        except urllib.error.HTTPError as e: return e.code,e.read()
    with gateway(host,env) as base:
        server.tokens=[];status,body=request(base);assert status==200 and b"ok" in body,(region,status,body[:300])
        assert server.tokens==["Bearer fixture-static"] and events()==[region+":user"]
        server.tokens=[];server.reject_once=True;status,body=request(base)
        assert status==200 and b"ok" in body,(region,status,body[:300])
        assert server.tokens==["Bearer fixture-static"]*2 and events()==[region+":user"]
    config({"api_key":None}); # fresh process also excludes any connection or header cache
    with gateway(host,env) as base:
        server.tokens=[];status,body=request(base)
        assert not server.tokens and region+":expiring" in events() and (status!=200 or b"error" in body),(region,status,events())
        fault.unlink();before=len(events());status,body=request(base)
        assert status==200 and b"ok" in body and server.tokens==["Bearer fixture-rotated"],(region,status,body[:300])
        assert events()[before:]==[region+":expiring"]
        before=len(events());server.tokens=[];server.reject_once=True;status,body=request(base)
        assert status==200 and server.tokens==["Bearer fixture-rotated"]*2,(region,status)
        assert events()[before:]==[region+":auth_rejected"]
    print(region+": static/near-expiry, static/401, browser-only failure, expiry renewal, browser-only/401 passed")


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("--host",type=Path,required=True);args=parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp, http.server.ThreadingHTTPServer(("127.0.0.1",0),Upstream) as s:
        s.tokens=[];s.reject_once=False
        thread=threading.Thread(target=s.serve_forever,daemon=True);thread.start()
        try:
            for region in ("cn","intl"): run(str(args.host.resolve()),region,s,Path(tmp))
        finally: s.shutdown();thread.join()


if __name__=="__main__":
    main()

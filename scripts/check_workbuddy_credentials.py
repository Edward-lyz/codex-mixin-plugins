"""Exercise the shipped WorkBuddy resolver through a real Mixin gateway and loopback upstream."""
import argparse
from contextlib import contextmanager
import hashlib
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
const data=process.env.MIXIN_PLUGIN_DATA_DIR;
globalThis.fetch=async (url,init)=>{
  const endpoint=new URL(url).pathname.split('/').pop();
  if(!['checkin-activity-status','daily-checkin'].includes(endpoint) || init.headers.Authorization!=='Bearer fixture-rotated')
    throw Error('unexpected billing operation');
  fs.appendFileSync(path.join(data,'fixture-billing'),endpoint+'\\n');
  return Response.json({code:0,data:endpoint==='daily-checkin'?{credit:1}:{active:true,today_checked_in:false}});
};
const dispatcher=createDispatch({...handlers,
  'provider.list_models':async()=>({models:[{id:'m1',display_name:'m1'},{id:'m2',display_name:'m2'}]}),
  'provider.prepare_request': async p=>{
    const result=await handlers['provider.prepare_request'](p);
    // Only substitute transport destination. Real WorkBuddy chose the credential, headers
    // and selected-credential marker; the production host still verifies the loopback grant.
    return {...result,url:p.input.default_url,cache_ttl_secs:0};
  },
  'auth.refresh':async ({mixin,input})=>{
    const region=mixin.option('region');
    if(Object.keys(mixin.credentials.values()).join(',')!=='browser_session_'+region)throw Error('scope');
    const reason=input.reason;
    fs.appendFileSync(path.join(data,'fixture-events'),region+':'+reason+'\\n');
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

    def do_GET(self):
        if self.path == "/market.json":
            body = json.dumps(self.server.catalog).encode()
        elif self.path in self.server.bundles:
            body = self.server.bundles[self.path]
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        self.server.requests.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        self.server.tokens.append(self.headers.get("Authorization"))
        if self.server.reject_once:
            self.server.reject_once = False
            body = b'{"error":{"message":"fixture"}}'
            self.send_response(401)
            self.send_header("Content-Type", "application/json")
        else:
            body = b'data: {"id":"fixture","model":"m1","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
            reported = self.server.reported
            if reported == "empty":
                body = body.replace(b'"ok"', b'""')
            if reported == "reasoning":
                body = body.replace(b'"content":"ok"', b'"reasoning_content":"private reasoning"')
            if isinstance(reported,list):
                reported = reported.pop(0)
                body = body.replace(b'"ok"',json.dumps("discard-me" if reported=="channel-b" else "kept-me").encode())
            body = body.replace(b'"m1"',json.dumps(reported).encode())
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
    server.reported="m1"
    server.requests=[]
    home=tmp/region; home.mkdir(); fixture=home/"fixture"; shutil.copytree(ROOT/"plugins/workbuddy-proxy",fixture)
    origin=f"http://127.0.0.1:{server.server_port}"
    manifest=json.loads((fixture/"mixin-plugin.json").read_text())
    manifest["runtime"]["entry"]="fixture.mjs"
    billing="https://copilot.tencent.com" if region=="cn" else "https://www.workbuddy.ai"
    manifest["permissions"]["upstream_origins"]=[origin,billing]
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
           "--grant-origin",origin,"--grant-origin",billing,"--grant-credential","provider.prepare_request:api_key",
           "--grant-credential","provider.prepare_request:"+secret,"--grant-credential","auth.refresh:"+secret)
    def config(secrets):
        return plugin("config","set","--id","workbuddy-proxy","--values-json",json.dumps({"region":region}),"--secrets-json",json.dumps(secrets))
    # Store a short-lived browser session using the real, revision-checked host transaction.
    config({"api_key":"fixture-static","browser_session_"+region:json.dumps({"accessToken":"fixture-old","userId":"offline-user"})})
    assert plugin("action","--id","workbuddy-proxy","--action","refresh_session")["data"]["committed"]
    data=home/"native-plugins/data/workbuddy-proxy"; fault=data/"fixture-fail";fault.touch()
    events=lambda:(data/"fixture-events").read_text().splitlines()
    assert events()==[region+":user"]
    def request(base, streaming=True, include_tool=False):
        payload={"model":"m1-plugin-workbuddy","input":"hello","stream":streaming}
        if include_tool:
            payload["tools"]=[{"type":"function","name":"read","parameters":{"type":"object","properties":{}}}]
        req=urllib.request.Request(base+"/v1/responses",data=json.dumps(payload).encode(),headers={"Content-Type":"application/json"})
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
    assert not (data/"fixture-billing").exists()
    plugin("config","set","--id","workbuddy-proxy","--values-json",json.dumps({"region":region,"auto_checkin":True}))
    source=str(ROOT/"plugins/model-fingerprint")
    plan=plugin("plan",source)
    plugin("install",source,"--approve-plan",plan["plan_digest"],
           *["--grant="+cap for cap in plan["requires"]],
           *["--grant-scope="+s["scope_id"] for s in plan["added"]])
    plugin("config","set","--id","model-fingerprint","--values-json",
           json.dumps({"reported_model_rules":"plugin-workbuddy/m1=channel-b"}))
    server.tokens=[]
    with gateway(host,env) as base:
        for server.reported in ("channel-a","channel-b"):
            status,body=request(base)
            assert status==200 and b"ok" in body,(region,status,body[:300])
        for _ in range(30):
            rows=plugin("health")
            if any("reported_model_rule" in row.get("signals",[]) for row in rows): break
            time.sleep(.1)
        else: raise AssertionError(("missing reported model signal",rows,plugin("action","--id","model-fingerprint","--action","export_evidence")))
        assert len(server.tokens)==2,"completed-attempt observers must not replay the request"
        assert not (data/"fixture-billing").exists(),"API 1.1 must not check in without an independent grant"
    print(region+": two upstream calls, no ungranted check-in, post-response health signal passed")
    # Same package, explicit pre-delivery grant. Old hosts still exercise the passive path.
    platform=json.loads(subprocess.check_output([host,"--no-tui","interface","--json"],env=env))["plugin_platform"]
    if "gateway.on_attempt@1" in platform["implemented_capabilities"]:
        plan=plugin("plan","--update","model-fingerprint")
        plugin("update","model-fingerprint","--approve-plan",plan["plan_digest"],
               "--grant=gateway.on_attempt@1",*["--grant="+cap for cap in plan["requires"]],
               *["--grant-scope="+s["scope_id"] for s in plan["scopes"]])
        plugin("config","set","--id","model-fingerprint","--values-json",
               json.dumps({"reported_model_rules":"plugin-workbuddy/m1=channel-b","reported_model_action":"retry"}))
        server.tokens=[]
        server.reported=["channel-b","channel-a"]
        with gateway(host,env) as base:
            status,body=request(base)
            assert status==200 and b"discard-me" not in body and b"kept-me" in body,(status,body[:300])
            assert not server.reported and len(server.tokens)==2
            server.reported=["channel-b","channel-b"]
            status,body=request(base, streaming=False)
            assert status>=400 and b"discard-me" not in body and not server.reported and len(server.tokens)==4
            server.reported=["channel-a"]
            status,body=request(base, streaming=False)
            assert status==200 and b"kept-me" in body and len(server.tokens)==5
        print(region+": stream replay, second denial and first-try JSON delivery passed")
    if "auth.checkin@1" in platform["implemented_capabilities"]:
        # Re-authorize the existing install without loading another credential.
        # The fixture intercepts billing only. The scheduler, SDK, real package
        # account choice and persisted status are all production code.
        plan=plugin("plan","--update","workbuddy-proxy")
        plugin("update","workbuddy-proxy","--approve-plan",plan["plan_digest"],
               "--grant","auth.checkin@1","--grant-credential","auth.checkin:"+secret)
        billing_log=data/"fixture-billing"
        server.tokens=[]
        assert not billing_log.exists()
        with gateway(host,env):
            for _ in range(60):
                result=plugin("account","checkin","status","--id","workbuddy-proxy")
                account=next((row for row in result["accounts"] if row["slot"]=="browser_session_"+region),{})
                if account.get("outcome")=="claimed": break
                time.sleep(.1)
            else: raise AssertionError(("no automatic claim",region,result))
            assert account["credit"]==1 and account["retry_at_ms"] is None
        with gateway(host,env):
            time.sleep(1)
            again=plugin("account","checkin","status","--id","workbuddy-proxy")
            assert again==result,(again,result)
        assert not server.tokens and billing_log.read_text().splitlines()==["checkin-activity-status","daily-checkin"]
        print(region+": automatic daily check-in without inference, persisted receipt and restart deduplication passed")
    if "gateway.model_map@1" in platform["implemented_capabilities"]:
        env["CODEX_MIXIN_PLUGIN_MARKET_URL"] = origin + "/market.json"
        check_magpie_middleware(None, home, plugin, server, request, host, env)
        print(region+": four published Magpie ports from verified local archives passed")
    packages = os.environ.get("MIXIN_TEST_MAGPIE_PACKAGES")
    if packages:
        for entry in server.catalog["negotiated_plugins"]:
            plugin("remove", entry["id"])
        check_magpie_middleware(Path(packages), home, plugin, server, request, host, env)
        print(region+": original Magpie empty-reply, model-map, service-tier and required-array passed")


def check_magpie_middleware(packages, home, plugin, server, request, host, env):
    # Use only the four reviewed files at magpie-community/plugins commit
    # 93faba4957195665fac4b986369d57ec1d551708. No automatic downloads.
    digests = {
        "empty-reply": "d10949c16e32f578c2961da18a2975ea9f4f7d850b67ad0fcccc99f9db7514c7",
        "model-map": "9ed423f18d5b2aad7df55fa669b776801d1c4ea48e8a21401371f3a994ce9d4d",
        "service-tier": "8475c67234e48996b58aa608e67d39f20b2646c9a254fd288809dd59b8b043de",
        "required-array": "217fca68ded99a6dca603739587ae6fc74a01f5401c5105efc497382d05a1ac1",
    }

    def install(plugin_id, settings, *grants):
        if packages is None:
            plan = plugin("plan", plugin_id)
            plugin("install", plugin_id, "--approve-plan", plan["plan_digest"],
                   *["--grant=" + cap for cap in plan["requires"]])
            if plugin_id == "model-map":
                settings = {"mapping": [k + "=" + v for k, v in settings["mapping"].items()]}
            if settings:
                plugin("config", "set", "--id", plugin_id, "--values-json", json.dumps(settings))
            return
        module = (packages / plugin_id / (plugin_id + ".middleware.js")).read_bytes()
        if hashlib.sha256(module).hexdigest() != digests[plugin_id]:
            raise ValueError("Unexpected Magpie fixture digest for " + plugin_id)
        required = ["gateway." + grant + "@1" for grant in grants]
        bridge=home/("bridge-"+plugin_id)
        bridge.mkdir()
        for name in ("mixin-sdk.mjs","magpie-gateway.mjs"):
            shutil.copyfile(ROOT/"sdk"/name,bridge/name)
        (bridge/"original.mjs").write_bytes(module)
        (bridge/"index.mjs").write_text(
            "import * as original from './original.mjs';\n"
            "import {serve} from './mixin-sdk.mjs';\n"
            "import {magpieGateway} from './magpie-gateway.mjs';\n"
            "serve({...magpieGateway(original),defaults:"+json.dumps(settings)+"});\n")
        (bridge/"mixin-plugin.json").write_text(json.dumps({
            "id":plugin_id,"name":plugin_id,"version":"1.0.0","description":"Offline bridge",
            "schema_version":2,"plugin_api":{"major":1,"min_minor":1,"max_minor":1},"requires":required,
            "kinds":["middleware"],"runtime":{"kind":"node_stdio","entry":"index.mjs"},
            "permissions":{"read_body":True,"mutate_body":True},
        }))
        plugin("install",str(bridge),*["--grant="+cap for cap in required])

    server.tokens=[]; server.reported="empty"
    with gateway(host,env) as base:
        status,body=request(base)
        assert status==200 and b"response.completed" in body,(status,body[-360:])
    install("empty-reply", {}, "on_event", "on_response")
    with gateway(host,env) as base:
        status,body=request(base)
        assert b"response.failed" in body and b"response.completed" not in body,(status,body[-360:])
        if packages is None:
            assert b"empty_reply" in body and b"plugin_error" not in body, body[-360:]
        status,body=request(base,streaming=False)
        assert status>=400 or b'"status":"failed"' in body,(status,body[-360:])
        server.reported="m1"
        for stream in (True,False):
            status,body=request(base,streaming=stream)
            assert status==200 and b"ok" in body and b"response.failed" not in body,(status,body[-360:])
    assert len(server.tokens)==5,"a Magpie terminal event hook must not replay the request"
    if packages is None:
        server.reported = "reasoning"
        with gateway(host,env) as base:
            status, body = request(base)
            assert b"empty_reply" in body and b"response.completed" not in body, body[-360:]
            assert len(server.tokens) == 6
    install("model-map", {"mapping":{"m1-plugin-workbuddy":"m2-plugin-workbuddy"}},
            "on_begin", "model_map", "on_event", "on_response")
    install("service-tier", {"policy":"force_priority","provider":"plugin-workbuddy"},
            "on_begin", "on_provider", "request_options")
    install("required-array", {}, "on_begin", "request_options")
    server.reported = "m2"
    server.requests = []
    with gateway(host,env) as base:
        for streaming in (True, False):
            status, body = request(base, streaming=streaming, include_tool=True)
            assert status == 200 and b"m1-plugin-workbuddy" in body, (status,body[-360:])
    assert len(server.requests) == 2
    for wire in server.requests:
        assert wire["model"] == "m2" and wire.get("service_tier") == "priority", wire
        assert wire["tools"][0]["function"]["parameters"]["required"] == []


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("--host",type=Path,required=True);args=parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp, http.server.ThreadingHTTPServer(("127.0.0.1",0),Upstream) as s:
        s.tokens=[];s.reject_once=False
        s.bundles = {}
        s.catalog = json.loads((ROOT/"market.json").read_text())
        for entry in s.catalog["negotiated_plugins"]:
            name = entry["download_url"].split("/")[-1]
            blob = (ROOT/"dist"/name).read_bytes()
            assert hashlib.sha256(blob).hexdigest() == entry["sha256"]
            s.bundles["/" + name] = blob
            entry["download_url"] = f"http://127.0.0.1:{s.server_port}/{name}"
        thread=threading.Thread(target=s.serve_forever,daemon=True);thread.start()
        try:
            for region in ("cn","intl"): run(str(args.host.resolve()),region,s,Path(tmp))
        finally: s.shutdown();thread.join()


if __name__=="__main__":
    main()

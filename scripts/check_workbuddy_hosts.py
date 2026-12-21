"""Check old and new *real* host binaries with a loopback-only catalog and isolated homes."""
import argparse, functools, hashlib, http.server, json, os, pathlib, subprocess, tempfile, threading
ROOT=pathlib.Path(__file__).resolve().parents[1]
def verify_market(host, home, entries, cli):
    """Use a real CLI and the artifacts users get from the curated catalog."""
    samples = {
        "calc": ("eval", {"expression": "0.1+0.2"}),
        "model-price": ("match_model", {"target": "m1", "catalog": json.dumps(
            [{"model": "m1", "provider": "demo", "cost": {"input": 1, "output": 2}}])}),
        "provider-catalog": ("channel_catalog", {"channel": "qiniu"}),
    }
    listed = cli(host, home, "market")
    assert [entry["id"] for entry in listed] == [entry["id"] for entry in entries]
    assert not set(samples).intersection(entry["id"] for entry in listed)
    assert not cli(host, home, "market", "calc")
    assert [r["id"] for r in cli(host, home, "market", "空回复")] == ["empty-reply"]
    expected = {}
    for item in entries:
        name = item["id"]
        artifact = item.get("capability_upgrade") or item.get("negotiated") or item
        expected[name] = artifact["version"]
        plan = cli(host, home, "plan", name)
        assert plan["version"] == artifact["version"] and plan["executed"] is False, name
        grants = list(plan["requires"])
        installed = cli(host, home, "install", name, "--approve-plan", plan["plan_digest"],
                        *("--grant=" + cap for cap in grants),
                        *("--grant-origin=" + url for url in plan["required_upstream_origins"]),
                        *("--grant-scope=" + scope["scope_id"] for scope in plan["added"]))
        assert installed["version"] == artifact["version"], name
        assert set(installed["activation"]["accepted"]) == set(grants), name
    status = cli(host, home, "status")["plugins"]
    assert {r["id"]: r["version"] for r in status} == expected
    assert all(row["enabled"] for row in status)
    print(f"market: {len(expected)} verified package installs, search and grants")
    # Offline examples live outside the public index. Retain coverage for
    # existing packages and developers importing the example tool providers.
    for name, (handler, args) in samples.items():
        cli(host, home, "install", str(ROOT / "examples" / name),
            "--grant=ui.action@1", "--grant=tool.list@1", "--grant=tool.call@1")
        listing = cli(host, home, "tools", "list", "--plugin", name)["tools"]
        qualified = next(tool["name"] for tool in listing if tool["name"].endswith("_" + handler))
        payload = json.dumps(args)
        tool = cli(host, home, "tools", "call", qualified, "--plugin", name, "--arguments-json", payload)
        action = cli(host, home, "action", "--id", name, "--action", handler, "--params-json", payload)
        assert action["ok"] and not tool.get("isError") and tool["structuredContent"] == action["data"], name
    assert not cli(host, home, "market", "calc")
    print(f"examples: {len(samples)} matching tool/action results, hidden in market search")


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--legacy-host',type=pathlib.Path);parser.add_argument('--host',type=pathlib.Path,required=True);parser.add_argument('--unpatched-stable-host',type=pathlib.Path);args=parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        # The immutable 2.0.0 entry compares import.meta.url to argv[1].
        # macOS aliases /var to /private/var; give Node the real path.
        root=pathlib.Path(tmp).resolve();serverdir=root/'web';serverdir.mkdir()
        catalog=json.loads((ROOT/'market.json').read_text())
        entries=catalog['plugins']+catalog.get('negotiated_plugins',[])
        row=next(e for e in entries if e['id']=='workbuddy-proxy')
        httpd=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(serverdir)))
        base=f'http://127.0.0.1:{httpd.server_port}';threading.Thread(target=httpd.serve_forever,daemon=True).start()
        for entry in entries:
            for item in (entry,entry.get('negotiated'),entry.get('capability_upgrade')):
                if not item:
                    continue
                name=item['download_url'].rsplit('/',1)[-1]
                blob=(ROOT/'dist'/name).read_bytes()
                assert hashlib.sha256(blob).hexdigest()==item['sha256']
                (serverdir/name).write_bytes(blob)
                item['download_url']=base+'/'+name
        (serverdir/'market.json').write_text(json.dumps(catalog))
        def cli(binary,box,*cmd,fail=False):
            box.mkdir(exist_ok=True);env={'PATH':os.environ['PATH'],'HOME':str(box),'XDG_CONFIG_HOME':str(box),'XDG_STATE_HOME':str(box),'XDG_CACHE_HOME':str(box),
                'XDG_DATA_HOME':str(box),'CODEX_HOME':str(box/'codex'),'CODEX_GATEWAY_CONFIG':str(box/'config.json'),'CODEX_GATEWAY_SERVICE_ID':'contract-local-'+box.name,
                'CODEX_MIXIN_PLUGIN_MARKET_URL':base+'/market.json','HTTP_PROXY':'http://127.0.0.1:9','HTTPS_PROXY':'http://127.0.0.1:9','NO_PROXY':'127.0.0.1,localhost'}
            output=[] if cmd[0]=='tools' else ['--json']
            r=subprocess.run([str(binary.resolve()),'--no-tui','plugin',*cmd,*output],env=env,capture_output=True,text=True,timeout=50)
            if fail: assert r.returncode and fail in r.stdout+r.stderr,(cmd,r.stdout,r.stderr);return
            assert not r.returncode,(cmd,r.stdout,r.stderr);return json.loads(r.stdout)
        old=root/'old';new=root/'new'
        if args.legacy_host:
            # The original native host shipped market-url before it acquired
            # the schema-2 validate command. Pi has install but no market-url.
            assert 'market-url' in subprocess.check_output([args.legacy_host,'--no-tui','plugin','--help'],text=True), 'requires a native plugin host, not Pi'
            assert cli(args.legacy_host,old,'install','workbuddy-proxy')['version']==row['version']
            cli(args.legacy_host,old,'install',row['negotiated']['download_url'],fail="schema_version")
            assert cli(args.legacy_host,old,'status')['plugins'][0]['version']==row['version']
            print('old host: v1 selected; v2 rejected without replacing original')
        if args.unpatched_stable_host:
            previous=root/'previous'
            assert cli(args.unpatched_stable_host,previous,'install','workbuddy-proxy')['version']==row['version']
            cli(args.unpatched_stable_host,previous,'install','workbuddy-proxy','--grant','provider.http@1','--grant-origin','https://copilot.tencent.com',fail="missing_capability")
            assert cli(args.unpatched_stable_host,previous,'status')['plugins'][0]['version']==row['version']
        assert cli(args.host,new,'install','workbuddy-proxy')['version']==row['version']
        fields=cli(args.host,new,'install','workbuddy-proxy','--grant','provider.http@1','--grant','provider.selected_credential@1','--grant','ui.view@1','--grant-origin','https://copilot.tencent.com')
        platform=json.loads(subprocess.check_output([args.host,'--no-tui','interface','--json'],env={'HOME':str(new),'PATH':os.environ['PATH'],'CODEX_HOME':str(new/'codex'),'CODEX_GATEWAY_CONFIG':str(new/'config.json')}))['plugin_platform']
        compatible=set(row['capability_upgrade']['requires']) <= set(platform['implemented_capabilities'])
        expected=row['capability_upgrade'] if compatible else row['negotiated']
        assert fields['version']==expected['version'],(fields['version'],expected['version'])
        print(f"verified negotiated artifact {fields['version']}")
        assert fields['activation']['api'] in ({'major':1,'minor':0},{'major':1,'minor':1})
        assert cli(args.host,new,'view','workbuddy-proxy')['title']=='WorkBuddy'
        cli(args.host,new,'install','workbuddy-proxy',fail="implicit downgrade")
        updated=cli(args.host,new,'update','workbuddy-proxy')
        assert updated['version']==fields['version'] and updated['activation']['offered']==fields['activation']['offered']
        assert updated['activation']['install_revision']!=fields['activation']['install_revision']
        assert cli(args.host,new,'install','workbuddy-proxy','--allow-legacy-downgrade')['version']==row['version']
        if compatible:
            verify_market(args.host,root/'complete-market',entries,cli)
        httpd.shutdown()
        print('new host: v1 by default, v2 by explicit grants; typed view, same-grant update and explicit rollback OK')
if __name__=='__main__': main()

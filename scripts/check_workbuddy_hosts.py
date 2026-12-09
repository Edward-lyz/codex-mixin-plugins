"""Check old and new *real* host binaries with a loopback-only catalog and isolated homes."""
import argparse, functools, hashlib, http.server, json, os, pathlib, subprocess, tempfile, threading
ROOT=pathlib.Path(__file__).resolve().parents[1]
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--legacy-host',type=pathlib.Path,required=True);parser.add_argument('--host',type=pathlib.Path,required=True);parser.add_argument('--unpatched-stable-host',type=pathlib.Path);args=parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        root=pathlib.Path(tmp);serverdir=root/'web';serverdir.mkdir()
        row=next(e for e in json.loads((ROOT/'market.json').read_text())['plugins'] if e['id']=='workbuddy-proxy')
        httpd=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(serverdir)))
        base=f'http://127.0.0.1:{httpd.server_port}';threading.Thread(target=httpd.serve_forever,daemon=True).start()
        for item in (row,row['negotiated']):
            name=item['download_url'].rsplit('/',1)[-1];blob=(ROOT/'dist'/name).read_bytes();assert hashlib.sha256(blob).hexdigest()==item['sha256']
            (serverdir/name).write_bytes(blob);item['download_url']=base+'/'+name
        (serverdir/'market.json').write_text(json.dumps({'schema_version':1,'plugins':[row]}))
        def cli(binary,box,*cmd,fail=False):
            box.mkdir(exist_ok=True);env={'PATH':os.environ['PATH'],'HOME':str(box),'XDG_CONFIG_HOME':str(box),'XDG_STATE_HOME':str(box),'XDG_CACHE_HOME':str(box),
                'XDG_DATA_HOME':str(box),'CODEX_HOME':str(box/'codex'),'CODEX_GATEWAY_CONFIG':str(box/'config.json'),'CODEX_GATEWAY_SERVICE_ID':'contract-local-'+box.name,
                'CODEX_MIXIN_PLUGIN_MARKET_URL':base+'/market.json','HTTP_PROXY':'http://127.0.0.1:9','HTTPS_PROXY':'http://127.0.0.1:9','NO_PROXY':'127.0.0.1,localhost'}
            r=subprocess.run([str(binary.resolve()),'--no-tui','plugin',*cmd,'--json'],env=env,capture_output=True,text=True,timeout=50)
            if fail: assert r.returncode and fail in r.stdout+r.stderr,(cmd,r.stdout,r.stderr);return
            assert not r.returncode,(cmd,r.stdout,r.stderr);return json.loads(r.stdout)
        old=root/'old';new=root/'new'
        assert cli(args.legacy_host,old,'install','workbuddy-proxy')['version']==row['version']
        cli(args.legacy_host,old,'install',row['negotiated']['download_url'],fail="schema_version")
        assert cli(args.legacy_host,old,'status')['plugins'][0]['version']==row['version']
        if args.unpatched_stable_host:
            previous=root/'previous'
            assert cli(args.unpatched_stable_host,previous,'install','workbuddy-proxy')['version']==row['version']
            cli(args.unpatched_stable_host,previous,'install','workbuddy-proxy','--grant','provider.http@1','--grant-origin','https://copilot.tencent.com',fail="missing_capability")
            assert cli(args.unpatched_stable_host,previous,'status')['plugins'][0]['version']==row['version']
        assert cli(args.host,new,'install','workbuddy-proxy')['version']==row['version']
        fields=cli(args.host,new,'install','workbuddy-proxy','--grant','provider.http@1','--grant','provider.selected_credential@1','--grant','ui.view@1','--grant-origin','https://copilot.tencent.com')
        assert fields['version']==row['negotiated']['version'];assert fields['activation']['api']=={'major':1,'minor':0}
        assert cli(args.host,new,'view','workbuddy-proxy')['title']=='WorkBuddy'
        cli(args.host,new,'install','workbuddy-proxy',fail="implicit downgrade")
        updated=cli(args.host,new,'update','workbuddy-proxy')
        assert updated['version']==fields['version'] and updated['activation']['offered']==fields['activation']['offered']
        assert updated['activation']['install_revision']!=fields['activation']['install_revision']
        assert cli(args.host,new,'install','workbuddy-proxy','--allow-legacy-downgrade')['version']==row['version'];httpd.shutdown()
        print('old host: v1 selected; v2 rejected without replacing original; new host: v1 by default, v2 by explicit grants; typed view, same-grant update and explicit rollback OK')
if __name__=='__main__': main()

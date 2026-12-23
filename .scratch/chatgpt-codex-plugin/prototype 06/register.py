from pathlib import Path
import os,tomllib,hashlib,shutil,json
p=Path(os.environ['USERPROFILE'])
d=Path(__file__).parent
src=p/'.codex/plugins/matt-panel'
market=p/'.agents/plugins/marketplace.json'
cfg=p/'.codex/config.toml'
raw=cfg.read_bytes()
before=tomllib.loads(raw.decode('utf-8-sig'))
assert not src.exists() and not market.exists() and 'matt-probe-06' not in str(before)
add=("\r\n[marketplaces.matt-probe-06]\r\nsource_type = \"local\"\r\nsource = '"+'\\\\?\\'+str(p)+"'\r\n").encode()
after=tomllib.loads((raw+add).decode('utf-8-sig'))
assert Path(after['marketplaces'].pop('matt-probe-06')['source']).samefile(p) and after==before
assert json.loads((d/'marketplace.json').read_text())['name']=='matt-probe-06'
shutil.copytree(d/'matt-panel',src)
market.parent.mkdir(parents=True,exist_ok=True)
with market.open('xb') as f:f.write((d/'marketplace.json').read_bytes())
for f in (d/'matt-panel').rglob('*'):
 if f.is_file():assert f.read_bytes()==(src/f.relative_to(d/'matt-panel')).read_bytes()
assert cfg.read_bytes()==raw
with cfg.open('ab') as f:f.write(add)
assert cfg.read_bytes()==raw+add
print('registered, original config SHA256',hashlib.sha256(raw).hexdigest())

"""Only changes the public stock universe, not private browser data."""
import os,json,re
from pathlib import Path

PAT=re.compile(r'[A-Z0-9^][A-Z0-9.^=\-]{0,19}\Z')
def ticker(value):
    value=value.strip().upper()
    if not PAT.fullmatch(value):
        raise ValueError('Invalid ticker: use 1–20 letters/digits or ticker punctuation')
    return value
def change(watch, action, raw, raw_peers):
    watch=dict(watch)
    if not action or action=='refresh':
        return watch
    if action not in ('add','remove'):
        raise ValueError('Invalid action')
    batch=[v.strip() for v in re.split(r'[,，\s;；]+',raw) if v.strip()]
    if action=='add' and len(batch)>1:
        if raw_peers.strip():raise ValueError('Leave peers empty when adding multiple symbols')
        if len(batch)>30:raise ValueError('At most 30 tickers per batch')
        for value in batch:watch=change(watch,'add',value,'')
        return watch
    s=ticker(raw)
    if action=='remove':
        if s not in watch: raise ValueError('Ticker is not in public list')
        if len(watch)==1: raise ValueError('Cannot remove last public ticker')
        del watch[s]
        return watch
    peers=list(dict.fromkeys(ticker(x) for x in raw_peers.split(',') if x.strip()))
    if s in peers or len(peers)>3: raise ValueError('Choose up to three different peer tickers, excluding main ticker')
    if not peers and s in watch:
        # Empty field keeps existing peers when updating an existing symbol.
        peers=watch[s]
    if len(watch)>=60 and s not in watch: raise ValueError('Public list limit: 60 stocks')
    watch[s]=peers
    return watch
def main():
    p=Path(__file__).with_name('watchlist.json')
    action=os.environ.get('WATCH_ACTION','refresh')
    raw=os.environ.get('WATCH_TICKER','')
    old=json.loads(p.read_text())
    new=change(old,action,raw,os.environ.get('WATCH_PEERS',''))
    if new!=old:
        p.write_text(json.dumps(new,indent=2,ensure_ascii=False)+'\n')
    print('Public watchlist:',len(new),'symbols; action:',action)

if __name__=='__main__': main()

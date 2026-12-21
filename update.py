"""Build public analysis data; never reads personal holdings."""
import json, math, sys, os
from pathlib import Path
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
import pandas as pd
import numpy as np
import yfinance as yf
from quant import scores, WEIGHTS, historical_pe, revision_score
from valuation import dcf

ROOT=Path(__file__).resolve().parent
PATH=ROOT/'site'/'data.json'
watch=json.loads((ROOT/'watchlist.json').read_text())
now=datetime.now(timezone.utc)
stamp=now.isoformat()
def n(v):
    try:
        x=float(v)
        return x if math.isfinite(x) else None
    except (TypeError,ValueError): return None
def div(a,b): return a/b if a is not None and b is not None and b>0 else None
def mul(a,b): return a*b if a is not None else None
def row(df,k):
    return pd.to_numeric(df.loc[k],errors='coerce').sort_index(ascending=False) if k in df.index else pd.Series(dtype=float)
def ttm(s): return n(s.iloc[:4].sum()) if len(s)>=4 and s.iloc[:4].notna().all() else None
def yoy(s):
    x=div(n(s.iloc[0]),n(s.iloc[4])) if len(s)>=5 else None
    return (x-1)*100 if x is not None else None
def safe(fn,default):
    try: return fn()
    except Exception: return default
def fetch(symbol):
    t=yf.Ticker(symbol)
    i=t.info
    px=n(i.get('regularMarketPrice') or i.get('currentPrice'))
    if not px or px<=0: raise ValueError('no quote')
    q=safe(lambda:t.quarterly_cashflow,pd.DataFrame())
    f=safe(lambda:t.quarterly_income_stmt,pd.DataFrame())
    h=safe(lambda:t.history(period='5y',auto_adjust=False),pd.DataFrame())
    c=h['Close'].dropna() if 'Close' in h else pd.Series(dtype=float)
    adj=h['Adj Close'].dropna() if 'Adj Close' in h else c
    rev=safe(lambda:t.get_eps_revisions(),pd.DataFrame())
    free=row(q,'Free Cash Flow'); fcf=ttm(free); basis='TTM'
    if fcf is None:
        a=row(safe(lambda:t.cashflow,pd.DataFrame()),'Free Cash Flow')
        fcf=n(a.iloc[0]) if len(a) else None
        basis='年度'
    shares=n(i.get('sharesOutstanding')); cap=n(i.get('marketCap'))
    curr=i.get('currency'); fc=i.get('financialCurrency'); sector=i.get('sector')
    eligible=i.get('quoteType')=='EQUITY' and sector not in ('Financial Services','Real Estate','',None) and curr and curr==fc and fcf and fcf>0 and shares and shares>0
    def ret(k): return n((adj.iloc[-1]/adj.iloc[-k-1]-1)*100) if len(adj)>k else None
    prev=ttm(free.iloc[4:8]); fg=div(ttm(free),prev)
    metrics={'P/E':n(i.get('trailingPE')),'Forward PE':n(i.get('forwardPE')),'PEG (Yahoo)':n(i.get('trailingPegRatio')),'EV/EBITDA':n(i.get('enterpriseToEbitda')),'FCF殖利率%':mul(div(fcf,cap),100),'營收YoY%':mul(n(i.get('revenueGrowth')),100),'EPS YoY%':yoy(row(f,'Diluted EPS')),'FCF YoY%':(fg-1)*100 if fg is not None else None,'毛利率%':mul(n(i.get('grossMargins')),100),'營業利益率%':mul(n(i.get('operatingMargins')),100),'ROE%':mul(n(i.get('returnOnEquity')),100),'3M%':ret(63),'6M%':ret(126),'12M%':ret(252),'EPS修正30D':n(revision_score(rev,30)),'EPS修正7D':n(revision_score(rev,7)),'P/B':n(i.get('priceToBook')),'P/S':n(i.get('priceToSalesTrailing12Months')),'流動比率':n(i.get('currentRatio')),'負債/權益%':n(i.get('debtToEquity'))}
    if sector=='Financial Services':
        for k in ['FCF殖利率%','FCF YoY%','EV/EBITDA','PEG (Yahoo)']: metrics[k]=None
    hp=historical_pe(c,row(f,'Diluted EPS')) if len(c) and curr and curr==fc else pd.Series(dtype=float)
    return {'ticker':symbol,'name':i.get('shortName') or symbol,'price':px,'currency':curr,'quote_stamp':stamp,'fund_stamp':stamp,'quote_source':'Yahoo quote; fetched time','quote_time':n(i.get('regularMarketTime')),'metrics':metrics,'eps':n(i.get('trailingEps')),'forward_eps':n(i.get('forwardEps')),'fcf_per_share':div(fcf,shares) if eligible else None,'fcf_basis':basis,'filing':str(max(q.columns).date()) if len(q.columns) else None,'historical_pe':[[d.strftime('%Y-%m'),n(v)] for d,v in hp.items() if n(v) is not None],'error':None}
def clean(obj):
    if isinstance(obj,dict): return {k:clean(v) for k,v in obj.items()}
    if isinstance(obj,(list,tuple)): return [clean(x) for x in obj]
    if isinstance(obj,(float,np.floating)): return n(obj)
    return obj
def main():
    prior=json.loads(PATH.read_text()) if PATH.exists() else {}
    old=prior.get('stocks',{})
    stocks={}; failures=[]; success=0
    symbols=list(dict.fromkeys(list(watch)+[s for peers in watch.values() for s in peers]))
    quotes_only='--quotes' in sys.argv and all(s in old for s in symbols)
    if quotes_only:
        h=safe(lambda:yf.download(symbols,period='5d',interval='30m',auto_adjust=False,progress=False,threads=False),pd.DataFrame())
        for s in symbols:
            item=old[s].copy()
            try:
                c=h['Close'][s].dropna(); p=n(c.iloc[-1])
                if not p or p<=0: raise ValueError('no quote')
                item.update(price=p,quote_stamp=stamp,quote_time=c.index[-1].timestamp(),quote_source='Yahoo 30m bar; may be delayed',error=None)
                success+=1
            except Exception:
                item['error']='本次報價失敗，保留上次資料'; failures.append(s)
            stocks[s]=item
    else:
        for s in symbols:
            try: stocks[s]=fetch(s); success+=1
            except Exception as e:
                failures.append(s); print(s,str(e)[:180])
                stocks[s]={**old.get(s,{'ticker':s,'name':s,'metrics':{},'historical_pe':[]}), 'error':'本次完整更新失敗，若有舊資料則保留'}
    if not success: raise RuntimeError('All data requests failed; old site unchanged')
    groups={}
    for s,peers in watch.items():
        ids=[s]+peers
        # Rank using fundamental snapshot, not recalculated intraday; show stamp.
        m=pd.DataFrame([stocks[x].get('metrics',{}) for x in ids],index=ids)
        groups[s]={'peers':peers,'ratings':scores(m,WEIGHTS).to_dict(orient='index')}
    hist=prior.get('history',{})
    notes=[]
    for s in watch:
        item=stocks[s]; p=n(item.get('price')); f=n(item.get('fcf_per_share'))
        if not p or item.get('error'): continue
        fair=dcf(f,1,.15,.11,.025) if f and f>0 else None
        if not quotes_only:
            day=str(now.astimezone(ZoneInfo('America/New_York')).date())
            # only full data run; on same day replace
            h=hist.get(s,[]); h=[x for x in h if x['day']!=day]
            h.append({'day':day,'price':p,'fair':fair,'filing':item.get('filing'),'quant':groups[s]['ratings'].get(s,{}).get('Quant')})
            hist[s]=h[-730:]
            before=old.get(s,{}).get('filing')
            if before and item.get('filing') and before!=item['filing']: notes.append(f'{s}: 財報期間變更')
        if fair and (p<=fair*.8 or p>=fair*1.3): notes.append(f'{s}: {p:.2f}, 固定模型門檻觸發')
    payload={'updated':stamp,'watch':list(watch),'stocks':stocks,'groups':groups,'history':hist,'failures':failures,'alerts':notes}
    PATH.write_text(json.dumps(clean(payload),ensure_ascii=False,allow_nan=False,separators=(',',':')))
    print('Updated',success,'of',len(symbols),'alerts:',notes)
if __name__=='__main__': main()

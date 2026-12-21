"""Build public analysis data; never reads personal holdings."""
import json, math, sys, os
from pathlib import Path
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
import pandas as pd
import numpy as np
import yfinance as yf
from quant import scores, WEIGHTS, MODEL, historical_pe, revision_score, eps_trend, forward_peg, historical_peg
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
    trend=safe(lambda:t.get_eps_trend(),pd.DataFrame())
    estimates=safe(lambda:t.get_earnings_estimate(),pd.DataFrame())
    free=row(q,'Free Cash Flow'); fcf=ttm(free); basis='TTM'
    if fcf is None:
        a=row(safe(lambda:t.cashflow,pd.DataFrame()),'Free Cash Flow')
        fcf=n(a.iloc[0]) if len(a) else None
        basis='年度'
    shares=n(i.get('sharesOutstanding')); cap=n(i.get('marketCap'))
    curr=i.get('currency'); fc=i.get('financialCurrency'); sector=i.get('sector')
    typ=i.get('quoteType'); profile='financial' if typ=='EQUITY' and sector=='Financial Services' else 'standard' if typ=='EQUITY' and sector and sector!='Real Estate' else 'unsupported'
    peg=forward_peg(px,estimates,curr,fc)
    annual=row(safe(lambda:t.income_stmt,pd.DataFrame()),'Diluted EPS') if profile=='standard' else pd.Series(dtype=float)
    histpeg,histgrowth,histpe=historical_peg(px,annual,curr,fc)
    if profile!='standard': peg['forward_peg']=None; peg['reason']='此類型不使用一般 PEG 模型'
    eligible=i.get('quoteType')=='EQUITY' and sector not in ('Financial Services','Real Estate','',None) and curr and curr==fc and fcf and fcf>0 and shares and shares>0
    def ret(k): return n((adj.iloc[-1]/adj.iloc[-k-1]-1)*100) if len(adj)>k else None
    prev=ttm(free.iloc[4:8]); fg=div(ttm(free),prev)
    metrics={'P/E':n(i.get('trailingPE')),'Forward PE':n(i.get('forwardPE')),'PEG (Yahoo)':n(i.get('trailingPegRatio')),'EV/EBITDA':n(i.get('enterpriseToEbitda')),'FCF殖利率%':mul(div(fcf,cap),100),'營收YoY%':mul(n(i.get('revenueGrowth')),100),'EPS YoY%':yoy(row(f,'Diluted EPS')),'FCF YoY%':(fg-1)*100 if fg is not None else None,'毛利率%':mul(n(i.get('grossMargins')),100),'營業利益率%':mul(n(i.get('operatingMargins')),100),'ROE%':mul(n(i.get('returnOnEquity')),100),'3M%':ret(63),'6M%':ret(126),'12M%':ret(252),'EPS修正30D':n(revision_score(rev,30)),'EPS修正7D':n(revision_score(rev,7)),'P/B':n(i.get('priceToBook')),'P/S':n(i.get('priceToSalesTrailing12Months')),'流動比率':n(i.get('currentRatio')),'負債/權益%':n(i.get('debtToEquity'))}
    metrics.update({'Forward PEG':peg['forward_peg'],'預估FY EPS成長%':peg['fy_growth'] if peg['fy0_analysts'] is not None and peg['fy1_analysts'] is not None and min(peg['fy0_analysts'],peg['fy1_analysts'])>=2 else None,'FY+1 PE':peg['fy1_pe'],'Historical PEG (annual)':histpeg,'歷史年度EPS成長%':histgrowth,'歷史年度PE':histpe,'EPS預估變動30D%':eps_trend(trend,30),'EPS預估變動90D%':eps_trend(trend,90)})
    # Nonpositive ratios cannot be meaningful valuation multiples.
    for k in ['P/E','Forward PE','PEG (Yahoo)','Forward PEG','EV/EBITDA','P/B']:
        if metrics.get(k) is not None and metrics[k]<=0:metrics[k]=None
    if fcf is None or basis!='TTM':metrics['FCF殖利率%']=None
    if profile!='standard':
        for k in ['FCF殖利率%','FCF YoY%','EV/EBITDA','PEG (Yahoo)','Forward PEG','Historical PEG (annual)']: metrics[k]=None
    hp=historical_pe(c,row(f,'Diluted EPS')) if len(c) and curr and curr==fc else pd.Series(dtype=float)
    return {'ticker':symbol,'model':MODEL,'sector':sector,'profile':profile,'fund_price':px,'peg_detail':peg,'name':i.get('shortName') or symbol,'price':px,'currency':curr,'quote_stamp':stamp,'fund_stamp':stamp,'quote_source':'Yahoo quote; fetched time','quote_time':n(i.get('regularMarketTime')),'metrics':metrics,'eps':n(i.get('trailingEps')),'forward_eps':n(i.get('forwardEps')),'fcf_per_share':div(fcf,shares) if eligible else None,'fcf_basis':basis,'filing':str(max(q.columns).date()) if len(q.columns) else None,'historical_pe':[[d.strftime('%Y-%m'),n(v)] for d,v in hp.items() if n(v) is not None],'error':None}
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
    quotes_only='--quotes' in sys.argv and prior.get('model')==MODEL and all(s in old for s in symbols)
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
    # Intraday prices do not alter fundamental snapshot ratings. Full runs exclude
    # failed/old snapshots so fresh and stale financials are not ranked together.
    groups=prior.get('groups',{}) if quotes_only else {}
    if not quotes_only:
        for s,peers in watch.items():
            ids=[s]+peers
            good={x:stocks[x].get('fund_stamp')==stamp and not stocks[x].get('error') for x in ids}
            m=pd.DataFrame([stocks[x].get('metrics',{}) if good[x] else {} for x in ids],index=ids)
            profiles={x:stocks[x].get('profile') if good[x] else 'stale' for x in ids}
            sectors={x:stocks[x].get('sector') if good[x] else None for x in ids}
            groups[s]={'peers':peers,'model':MODEL,'ratings':scores(m,WEIGHTS,profiles,sectors).to_dict(orient='index')}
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
            h.append({'day':day,'model':MODEL,'price':p,'fair':fair,'filing':item.get('filing'),'quant':groups[s]['ratings'].get(s,{}).get('Quant')})
            hist[s]=h[-730:]
            before=old.get(s,{}).get('filing')
            if before and item.get('filing') and before!=item['filing']: notes.append(f'{s}: 財報期間變更')
        if fair and (p<=fair*.8 or p>=fair*1.3): notes.append(f'{s}: {p:.2f}, 固定模型門檻觸發')
    payload={'model':MODEL,'updated':stamp,'watch':list(watch),'stocks':stocks,'groups':groups,'history':hist,'failures':failures,'alerts':notes}
    PATH.write_text(json.dumps(clean(payload),ensure_ascii=False,allow_nan=False,separators=(',',':')))
    print('Updated',success,'of',len(symbols),'alerts:',notes)
if __name__=='__main__': main()

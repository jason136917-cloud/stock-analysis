import numpy as np
import pandas as pd
PEERS={'NVDA':['AMD','AVGO','MRVL'],'MSFT':['GOOGL','AMZN','ORCL'],'AVGO':['MRVL','QCOM','NVDA'],'COHR':['LITE','GLW','AAOI'],'VRT':['ETN','NVT','HUBB'],'META':['GOOGL','SNAP','PINS'],'GOOGL':['META','MSFT','AMZN'],'CRDO':['MRVL','AVGO','ALAB'],'NU':['SOFI','INTR','STNE'],'RKLB':['LUNR','RDW','ASTS'],'PANW':['CRWD','FTNT','ZS'],'SOFI':['NU','LC','ALLY'],'LITE':['COHR','AAOI','GLW'],'BE':['PLUG','FCEL','ENPH']}
FACTORS={'Valuation':{'P/E':-1,'Forward PE':-1,'PEG (Yahoo)':-1,'EV/EBITDA':-1,'FCF殖利率%':1},'Growth':{'營收YoY%':1,'EPS YoY%':1,'FCF YoY%':1},'Profitability':{'毛利率%':1,'營業利益率%':1,'ROE%':1},'Momentum':{'3M%':1,'6M%':1,'12M%':1},'EPS Revisions':{'EPS修正30D':1,'EPS修正7D':1}}
WEIGHTS=dict(zip(FACTORS,[25,30,20,10,15]))
def revision_score(rev,days):
    if not isinstance(rev,pd.DataFrame): return np.nan
    cols=[f'upLast{days}days',f'downLast{days}days']
    if not set(cols)<=set(rev.columns): return np.nan
    r=rev.reindex(['0y','+1y'])[cols].apply(pd.to_numeric,errors='coerce').dropna()
    if r.empty: return np.nan
    u,d=r.sum(); return 100*(u-d)/(u+d) if u+d>0 else np.nan

def scores(df,weights):
    out=pd.DataFrame(index=df.index)
    for factor,metrics in FACTORS.items():
        ranks=[]
        for metric,direction in metrics.items():
            if metric not in df: continue
            x=pd.to_numeric(df[metric],errors='coerce').replace([np.inf,-np.inf],np.nan)
            if metric in ['P/E','Forward PE','PEG (Yahoo)','EV/EBITDA']: x=x.where(x>0)
            n=x.count()
            if n>=3: ranks.append(((x*direction).rank(method='average')-1)/(n-1)*100)
        out[factor]=pd.concat(ranks,axis=1).mean(axis=1) if ranks else np.nan
    w=pd.Series(weights,dtype=float).reindex(out.columns).fillna(0)
    coverage=out.notna().mul(w).sum(axis=1)
    out['Coverage %']=coverage/w.sum()*100 if w.sum()>0 else np.nan
    out['Quant']=out[list(FACTORS)].mul(w).sum(axis=1).div(coverage.where(coverage>0)).where((out[list(FACTORS)].notna().sum(axis=1)>=4)&(out['Coverage %']>=80))
    return out

def historical_pe(close,eps):
    # Quarterly reporting-date approximation: wait 90 days after period end.
    # Not point-in-time filing data; use split-adjusted, non-dividend-adjusted close.
    e=pd.to_numeric(eps,errors='coerce').dropna().sort_index()
    e.index=pd.DatetimeIndex(e.index).tz_localize(None)
    if e.index.has_duplicates: e=e[~e.index.duplicated(keep='last')]
    t=e.rolling(4,min_periods=4).sum(); t=t.where(e.index.to_series().diff(3).dt.days.between(240,320)); t.index=t.index+pd.Timedelta(days=90)
    c=close.copy(); c.index=pd.DatetimeIndex(c.index).tz_localize(None)
    c=c.sort_index().resample('ME').last().dropna(); t=t.dropna()
    if t.empty: return pd.Series(dtype=float)
    aligned=t.reindex(c.index,method='ffill'); return (c/aligned.where(aligned>0)).dropna()

"""Transparent heuristic factor model; not Seeking Alpha proprietary ratings."""
import math
import numpy as np
import pandas as pd

MODEL='4.2'
WEIGHTS={'Valuation':25,'Growth':30,'Profitability':20,'Momentum':10,'EPS Revisions':15}
# Absolute anchors: metric -> (score-0 anchor, score-100 anchor, positive-only).
# Direction follows anchors. Percentages are percentage points.
STANDARD={
 'Valuation':{'P/E':(55,12,True),'Forward PE':(45,10,True),'Forward PEG':(3.5,.65,True),'EV/EBITDA':(35,8,True),'FCF殖利率%':(0,8,False)},
 'Growth':{'營收YoY%':(-10,30,False),'EPS YoY%':(-20,35,False),'預估FY EPS成長%':(-10,30,False),'FCF YoY%':(-20,30,False)},
 'Profitability':{'毛利率%':(10,65,False),'營業利益率%':(-5,30,False),'ROE%':(0,30,False)},
 'Momentum':{'3M%':(-15,20,False),'6M%':(-20,35,False),'12M%':(-25,55,False)},
 'EPS Revisions':{'EPS修正30D':(-70,70,False),'EPS預估變動30D%':(-10,10,False),'EPS預估變動90D%':(-15,15,False)}
}
FINANCIAL={
 **STANDARD,
 'Valuation':{'P/E':(30,7,True),'Forward PE':(27,7,True),'P/B':(4,.6,True)},
 'Growth':{'營收YoY%':(-8,25,False),'EPS YoY%':(-20,30,False),'預估FY EPS成長%':(-10,25,False)},
 'Profitability':{'ROE%':(0,22,False),'營業利益率%':(0,35,False)}
}
FACTORS=STANDARD
def finite(v):
    try:
        x=float(v)
        return x if math.isfinite(x) else None
    except (TypeError,ValueError): return None

def revision_score(rev,days):
    if not isinstance(rev,pd.DataFrame): return np.nan
    cols=[f'upLast{days}days',f'downLast{days}days']
    if not set(cols)<=set(rev.columns): return np.nan
    r=rev.reindex(['0y','+1y'])[cols].apply(pd.to_numeric,errors='coerce').dropna()
    r=r[(r>=0).all(axis=1)]
    if r.empty:return np.nan
    u,d=r.sum()
    # Treat under 3 total revisions as insufficient evidence, not extreme sentiment.
    return 100*(u-d)/(u+d) if u+d>=3 else np.nan

def eps_trend(trend,days):
    if not isinstance(trend,pd.DataFrame) or not {'current',f'{days}daysAgo'}<=set(trend.columns):return None
    x=trend.reindex(['0y','+1y'])[['current',f'{days}daysAgo']].apply(pd.to_numeric,errors='coerce').dropna()
    x=x[(x.iloc[:,1]>0)&(x.iloc[:,0]>0)]
    return finite(((x.iloc[:,0]/x.iloc[:,1]-1)*100).mean()) if len(x) else None

def forward_peg(price, estimates, quote_currency=None, financial_currency=None):
    result={'fy0':None,'fy1':None,'fy0_analysts':None,'fy1_analysts':None,'fy_growth':None,'fy1_pe':None,'forward_peg':None,'reason':'缺年度 EPS 預測','methodology':None}
    if not isinstance(estimates,pd.DataFrame):return result
    estimates=estimates.copy()
    estimates.index=[str(x).strip().lower() for x in estimates.index]
    estimates=estimates.rename(index={'1y':'+1y'})
    if 'avg' not in estimates or not {'0y','+1y'}<=set(estimates.index) or not estimates.index.is_unique:return result
    a,b=estimates.loc['0y'],estimates.loc['+1y']
    e0,e1=finite(a.get('avg')),finite(b.get('avg'))
    c0,c1=finite(a.get('numberOfAnalysts')),finite(b.get('numberOfAnalysts'))
    result.update(fy0=e0,fy1=e1,fy0_analysts=c0,fy1_analysts=c1)
    if 'methodology' in estimates:
        m0,m1=a.get('methodology'),b.get('methodology')
        if pd.notna(m0) and pd.notna(m1) and m0!=m1:
            result['reason']='兩年度 EPS 計算口徑不同';return result
        if pd.notna(m1):result['methodology']=str(m1)
    if 'currency' in estimates:
        currencies=[str(c) for c in [a.get('currency'),b.get('currency')] if pd.notna(c) and str(c).strip()]
        if currencies and (not quote_currency or any(c!=quote_currency for c in currencies)):
            result['reason']='預測 EPS 與股價幣別不一致';return result
        if len(currencies)<2 and (not quote_currency or quote_currency!=financial_currency):
            result['reason']='無法確認預測 EPS 幣別';return result
    elif not quote_currency or quote_currency!=financial_currency:
        result['reason']='無法確認預測 EPS 幣別';return result
    if e0 is None or e1 is None or e0<=0 or e1<=0:
        result['reason']='EPS 非正值或預測缺漏';return result
    result['fy_growth']=(e1/e0-1)*100
    if finite(price) is None or price<=0:
        result['reason']='缺有效價格';return result
    result['fy1_pe']=price/e1
    if result['fy_growth']<=0:
        result['reason']='預期 EPS 成長率非正值';return result
    if c0 is None or c1 is None or min(c0,c1)<2:
        result['reason']='年度 EPS 分析師樣本不足（至少各2位）';return result
    result['forward_peg']=result['fy1_pe']/result['fy_growth']
    result['reason']='FY+1 P/E ÷ FY0至FY+1 EPS成長率(%)'
    return result

def historical_peg(price, annual_eps, quote_currency, financial_currency):
    if not quote_currency or quote_currency!=financial_currency or len(annual_eps)<2:return None,None,None
    if not 320<=(pd.Timestamp(annual_eps.index[0])-pd.Timestamp(annual_eps.index[1])).days<=410:return None,None,None
    e0,e1=finite(annual_eps.iloc[0]),finite(annual_eps.iloc[1])
    if e0 is None or e1 is None or e0<=0 or e1<=0 or price<=0:return None,None,None
    g=(e0/e1-1)*100; pe=price/e0
    return (pe/g if g>0 else None),g,pe

def scores(df,weights=WEIGHTS,profiles=None,sectors=None):
    # Per-stock comparisons only within matching model AND sector; user peers not the entire industry.
    # Small groups within eligible cohort, percentiles shrunk away from 0/100.
    profiles=profiles or {x:'standard' for x in df.index}
    sectors=sectors or {x:'unspecified' for x in df.index}
    result={}
    for s in df.index:
        profile=profiles.get(s)
        if profile not in ('standard','financial'):
            result[s]={**{f:None for f in weights},'Quant':None,'Coverage %':0.,'Peer Coverage %':0.,'Factor Coverage %':0.,'Grade':None,'Rating basis':'不適用或財務資料未更新','Profile':profile or 'unknown','Factor details':{}}
            continue
        rules=FINANCIAL if profile=='financial' else STANDARD
        ids=[x for x in df.index if profiles.get(x)==profile and sectors.get(s) and sectors.get(x)==sectors.get(s)]
        vals={}; details={}; cov=pcov=0
        for f,r in rules.items():
            ms=[]; abs_scores=[]; rel_scores=[]; missing=[]
            for k,(weak,strong,positive) in r.items():
                value=finite(df.at[s,k]) if k in df else None
                if value is None or (positive and value<=0):
                    missing.append(k);continue
                absolute=float(np.clip((value-weak)/(strong-weak)*100,0,100))
                peers=[]
                if k in df:
                    for x in ids:
                        xx=finite(df.at[x,k])
                        if xx is not None and (not positive or xx>0):peers.append((x,xx))
                relative=None
                if len(peers)>=3 and s in dict(peers):
                    direction=1 if strong>weak else -1
                    ser=pd.Series({x:xx*direction for x,xx in peers})
                    relative=float((ser.rank(method='average')[s]-.5)/len(ser)*100)
                hybrid=.6*absolute+.4*relative if relative is not None else absolute
                ms.append(hybrid);abs_scores.append(absolute)
                if relative is not None:rel_scores.append(relative)
            cov+=weights[f]*len(ms)/len(r);pcov+=weights[f]*len(rel_scores)/len(r)
            need=max(2,math.ceil(.6*len(r)))
            vals[f]=float(np.mean(ms)) if len(ms)>=need else None
            details[f]={'available':len(ms),'expected':len(r),'peer_metrics':len(rel_scores),'absolute':float(np.mean(abs_scores)) if abs_scores else None,'relative':float(np.mean(rel_scores)) if rel_scores else None,'missing':missing}
        valid=[f for f in weights if vals[f] is not None]; wsum=sum(weights[f] for f in valid); denom=sum(weights.values())
        coverage=100*cov/denom; peercoverage=100*pcov/denom; fc=100*wsum/denom
        required={'Valuation','Growth','Profitability'}
        total=sum(vals[f]*weights[f] for f in valid)/wsum if len(valid)>=4 and required<=set(valid) and coverage>=70 and fc>=80 else None
        # No categorical buy/sell mapping. Letter is purely score band, not calibrated.
        grade=None if total is None else ('A' if total>=85 else 'B' if total>=70 else 'C' if total>=55 else 'D' if total>=40 else 'E' if total>=25 else 'F')
        basis='同業＋固定基準' if peercoverage>0 else '僅固定基準'
        result[s]={**vals,'Quant':total,'Coverage %':coverage,'Peer Coverage %':peercoverage,'Factor Coverage %':fc,'Grade':grade,'Rating basis':basis,'Profile':profile,'Factor details':details}
    return pd.DataFrame.from_dict(result,orient='index')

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
    aligned=t.reindex(c.index,method='ffill',tolerance=pd.Timedelta(days=150)); return (c/aligned.where(aligned>0)).dropna()

def annual_reference_pe(close,history):
    """Separate annual EPS proxy, not TTM. Not a point-in-time backtest."""
    records={pd.Timestamp(r['date'])+pd.Timedelta(days=120):finite(r.get('eps')) for r in history.get('rows',[])}
    e=pd.Series(records,dtype=float).sort_index().dropna()
    if e.empty:return pd.Series(dtype=float)
    c=close.copy();c.index=pd.DatetimeIndex(c.index).tz_localize(None)
    c=c.sort_index().resample('ME').last().dropna()
    aligned=e.reindex(c.index,method='ffill',tolerance=pd.Timedelta(days=400))
    return (c/aligned.where(aligned>0)).dropna()

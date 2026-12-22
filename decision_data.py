"""Extra public-data inputs for V4.7; optional inputs never fail the main quote."""
import math
import pandas as pd

def finite(x):
    try:
        v=float(x)
        return v if math.isfinite(v) else None
    except (ValueError,TypeError): return None

def adjusted_history(series):
    """Two years of actual provider-adjusted closes for correlation and forward tests."""
    a=pd.to_numeric(series,errors='coerce').dropna().sort_index()
    a=a[(a>0)&a.map(math.isfinite)]
    if a.empty:return []
    a=a[a.index>=a.index[-1]-pd.Timedelta(days=735)]
    rows={str(d.date()):round(float(v),8) for d,v in a.items() if round(float(v),8)>0}
    return [[d,v] for d,v in sorted(rows.items())]

def earnings_surprise(frame,now):
    if not isinstance(frame,pd.DataFrame) or frame.empty:return []
    out=[]
    for d,r in frame.sort_index(ascending=False).iterrows():
        try:
            date=pd.Timestamp(d).date()
            if date>now.date():continue
        except Exception:continue
        a,e=finite(r.get('epsActual')),finite(r.get('epsEstimate'))
        if a is None or e is None:continue
        # Avoid provider percentage-unit ambiguity and unstable near-zero denominator.
        out.append({'date':str(date),'actual':a,'estimate':e,'surprise_pct':(a-e)/abs(e)*100 if abs(e)>=.01 else None})
        if len(out)>=4:break
    return out

def revenue_scenario_inputs(item,peers):
    if item.get('profile')!='standard' or not item.get('valuation_eligible'):return None
    rev,shares,debt=[finite(item.get(k)) for k in ('revenue_ttm','shares','net_debt')]
    if rev is None or rev<=0 or shares is None or shares<=0 or debt is None:return None
    ratios=[]
    for p in peers:
        if (not item.get('industry') or p.get('industry')!=item.get('industry') or p.get('sector')!=item.get('sector') or p.get('profile')!='standard' or not p.get('valuation_eligible') or p.get('error') or p.get('fund_error') or p.get('quality',{}).get('blocked')):continue
        ev,rv=finite(p.get('ev')),finite(p.get('revenue_ttm'))
        if ev is not None and rv is not None and rv>0 and .2<=ev/rv<=30:ratios.append(ev/rv)
    if len(ratios)<2:return None
    hist=item.get('annual_data',{}).get('cagr',{}).get('revenue',{})
    growth=finite(hist.get('value')) if hist.get('years',0)>=2.9 else None
    current=finite(item.get('metrics',{}).get('營收YoY%'))
    if growth is None and current is None:return None
    return {'revenue_per_share':rev/shares,'debt_per_share':debt/shares,'peer_multiple':float(pd.Series(ratios).median()),'peer_count':len(ratios),'growth':(growth+current)/2 if growth is not None and current is not None else growth if growth is not None else current}

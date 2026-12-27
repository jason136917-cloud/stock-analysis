"""Explicitly conditional valuation scenarios and data sanity checks."""
import math
import numpy as np
from research import number,positive,ttm,row

def bounded(v,lo,hi):
    v=number(v)
    return v is not None and lo<=v<=hi

def scenario_inputs(item,peers):
    e=item.get('peg_detail') or {}; m=item.get('metrics') or {}
    # User's explicitly selected research peers; broader classification is not proof of comparability.
    selected=[]; ev_selected=[]
    for p in peers:
        if p.get('error') or p.get('fund_error') or p.get('quality',{}).get('blocked') or p.get('profile')!=item.get('profile') or not p.get('valuation_eligible'):continue
        v=p.get('peg_detail') or {}
        same_method=bool(e.get('methodology') and e.get('methodology')==v.get('methodology'))
        if same_method and bounded(v.get('fy1_pe'),5,60) and (number(v.get('fy1_analysts')) or 0)>=2:
            selected.append({'ticker':p.get('ticker'),'multiple':v['fy1_pe'],'industry':p.get('industry')})
        pm=p.get('metrics') or {}
        if bounded(pm.get('EV/EBITDA'),3,60):ev_selected.append({'ticker':p.get('ticker'),'multiple':pm['EV/EBITDA']})
    fy1=e.get('fy1') if positive(e.get('fy1')) and positive(e.get('fy1_pe')) and (number(e.get('fy1_analysts')) or 0)>=2 else None
    eps=fy1 if positive(fy1) else item.get('eps') if positive(item.get('eps')) else None
    basis='FY+1' if positive(fy1) else 'TTM'
    if not positive(eps):
        recent=(item.get('annual_data',{}).get('rows') or [{}])[0]
        if positive(recent.get('eps')) and item.get('annual_data',{}).get('currency')==item.get('currency'):
            eps=recent['eps'];basis='年度 '+recent['date']
    # No use of a company's own observed P/E to set its 'fair' price.
    history=[z[1] for z in item.get('annual_reference_pe',[]) if len(z)==2 and bounded(z[1],3,100)]
    periods=[r for r in item.get('annual_data',{}).get('rows',[]) if positive(r.get('eps'))]
    historical_ok=len(history)>=18 and len(periods)>=3
    selected_ok=len(selected)>=2 and fy1 is not None
    base=float(np.median([z['multiple'] for z in selected])) if selected_ok else float(np.median(history)) if historical_ok else 18.
    base=max(5,min(60,base))
    method='指定同業 FY+1 P/E 情境' if selected_ok else ('年度 EPS 歷史倍數參考情境' if historical_ok else basis+' EPS × 固定假設 P/E')
    pe={'label':method,'eps':eps,'basis':basis,'multiples':[base*.75,base,base*1.25],'peers':selected if fy1 is not None else []} if positive(eps) else None
    ev=None
    if len(ev_selected)>=2 and positive(item.get('ebitda')) and number(item.get('net_debt')) is not None and positive(item.get('shares')):
        b=float(np.median([z['multiple'] for z in ev_selected]))
        ev={'peers':ev_selected,'multiples':[b*.75,b,b*1.25],'values':[max(0,(m*item['ebitda']-item['net_debt'])/item['shares']) for m in [b*.75,b,b*1.25]]}
    # Turnaround stress scenarios only if actual starting FCF and historical margins exist.
    rev=item.get('revenue_ttm');f=item.get('health',{}).get('metrics',{}).get('TTM FCF')
    sbc=item.get('sbc_ttm'); shares=item.get('shares')
    margins=[]
    for r in item.get('annual_data',{}).get('rows',[])[:5]:
        if positive(r.get('revenue')) and number(r.get('fcf')) is not None and number(r.get('sbc')) is not None and r['sbc']>=0:margins.append((r['fcf']-r['sbc'])/r['revenue'])
    turn=None
    if positive(rev) and number(f) is not None and number(sbc) is not None and sbc>=0 and positive(shares) and f-sbc<=0 and len(margins)>=3:
        # Hypothetical improvements, anchored to observed positive margin if any; deliberately modest cap.
        good=[m for m in margins if m>0]
        if good:
            target=min(.10,max(.005,float(np.median(good))))
            turn={'revenue_per_share':rev/shares,'start_margin':(f-sbc)/rev,'target_margins':[0,target,min(.15,target*1.5)],'margin_observations':len(margins)}
    return {'pe':pe,'ev':ev,'turn':turn}

def quality_check(price,close,cap,shares,eps,pe):
    warnings=[]; blocked=False; quote_blocked=False
    def mismatch(v,reference,threshold):return positive(v) and positive(reference) and abs(v/reference-1)>threshold
    if mismatch(price,close,.25):
        warnings.append('報價與最近日收盤價差逾25%，可能波動、拆股或資料口徑不一致');blocked=True;quote_blocked=True
    if positive(cap) and positive(shares) and mismatch(price,cap/shares,.25):
        warnings.append('股價與市值/流通股數差逾25%，需確認股份或報價口徑');blocked=True
    if positive(eps) and positive(pe) and mismatch(price,eps*pe,.25):
        warnings.append('股價與 EPS × TTM P/E 差逾25%，需確認獲利口徑');blocked=True
    return {'warnings':warnings,'blocked':blocked,'quote_blocked':quote_blocked}

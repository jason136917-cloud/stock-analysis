"""V4.3 transparent valuation and cash-flow / balance-sheet checks."""
import math
import numpy as np
import pandas as pd
from valuation import dcf
VERSION='5.0'
DEFAULT={'growth':.08,'discount':.11,'terminal':.025,'mos':.20,'premium':.30,'roe':None}
def number(x):
    try:
        y=float(x)
        return y if math.isfinite(y) else None
    except (ValueError,TypeError):return None
def positive(x):return number(x) is not None and number(x)>0
def row(df,*keys):
    if isinstance(df,pd.DataFrame):
        for k in keys:
            if k in df.index:
                s=pd.to_numeric(df.loc[k],errors='coerce').sort_index(ascending=False)
                first=s.first_valid_index()
                if first is not None:return s.loc[first:]
    return pd.Series(dtype=float)
def latest(s):return number(s.iloc[0]) if len(s) else None
def ttm(s):
    if len(s)<4 or not s.iloc[:4].notna().all():return None
    d=pd.DatetimeIndex(s.index[:4])
    if not all(65<=abs((d[j]-d[j+1]).days)<=115 for j in range(3)):return None
    return number(s.iloc[:4].sum())
def ratio(a,b):return a/b if a is not None and positive(b) else None
def health(info,inc,cf,bs,profile):
    if profile!='standard':return {'metrics':{},'flags':[],'coverage':0,'status':'非一般企業：未評估資本適足率與信用品質' if profile=='financial' else '不適用'}
    rev=ttm(row(inc,'Total Revenue','Operating Revenue'))
    ebit=ttm(row(inc,'EBIT','Operating Income'))
    ebitda=ttm(row(inc,'EBITDA','Normalized EBITDA'))
    interest=ttm(row(inc,'Interest Expense','Interest Expense Non Operating'))
    ni=ttm(row(inc,'Net Income','Net Income Common Stockholders'))
    pretax=ttm(row(inc,'Pretax Income'))
    tax=ttm(row(inc,'Tax Provision'))
    fcf=ttm(row(cf,'Free Cash Flow'));sbc=ttm(row(cf,'Stock Based Compensation'))
    capseries=row(bs,'Invested Capital')
    cap0=latest(capseries);cap1=number(capseries.iloc[4]) if len(capseries)>=5 and 320<=(pd.Timestamp(capseries.index[0])-pd.Timestamp(capseries.index[4])).days<=410 else None
    avgcap=(cap0+cap1)/2 if positive(cap0) and positive(cap1) else None
    rate=ratio(tax,pretax)
    roic=ratio(ebit*(1-rate),avgcap) if ebit is not None and rate is not None and 0<=rate<=.5 else None
    debt=latest(row(bs,'Total Debt'));cash=latest(row(bs,'Cash Cash Equivalents And Short Term Investments','Cash And Cash Equivalents'))
    netdebt=debt-cash if debt is not None and cash is not None else None
    shares=row(inc,'Diluted Average Shares')
    s0=latest(shares); s1=number(shares.iloc[4]) if len(shares)>=5 and 320<=(pd.Timestamp(shares.index[0])-pd.Timestamp(shares.index[4])).days<=410 else None
    m={'淨負債/EBITDA':ratio(netdebt,ebitda),'利息保障倍數':ratio(ebit,abs(interest)) if interest is not None else None,'流動比率':number(info.get('currentRatio')),'ROIC%':roic*100 if roic is not None else None,'FCF / 淨利':ratio(fcf,ni),'SBC / 營收%':ratio(sbc,rev)*100 if ratio(sbc,rev) is not None else None,'稀釋股數YoY%':(s0/s1-1)*100 if positive(s0) and positive(s1) else None,'TTM FCF':fcf}
    checks={'淨負債/EBITDA':(lambda v:v>3,lambda v:v>4,'淨負債相對 EBITDA 偏高'),'利息保障倍數':(lambda v:v<3,lambda v:v<1.5,'利息保障倍數偏低'),'流動比率':(lambda v:v<1,lambda v:v<.7,'短期流動性偏低'),'ROIC%':(lambda v:v<5,lambda v:v<0,'資本使用效率偏低'),'FCF / 淨利':(lambda v:v<.7,lambda v:v<0,'現金流轉換偏弱'),'SBC / 營收%':(lambda v:v>10,lambda v:v>20,'股票薪酬相對營收偏高'),'稀釋股數YoY%':(lambda v:v>3,lambda v:v>8,'稀釋股數增加'),'TTM FCF':(lambda v:v<=0,lambda v:v<0,'自由現金流非正')}
    flags=[]
    for k,(warn,severe,label) in checks.items():
        v=m[k]
        if v is not None and warn(v):flags.append({'metric':k,'message':label,'level':'high' if severe(v) else 'watch'})
    covered=sum(v is not None for v in m.values())
    status='有重大風險指標' if any(f['level']=='high' for f in flags) else '有需留意指標' if flags else '資料不足' if covered<5 else '已取得指標未觸發警示'
    return {'metrics':m,'flags':flags,'coverage':covered,'expected':len(m),'status':status}

def model_inputs(item,peers):
    profile=item.get('profile')
    if profile not in ('standard','financial') or not item.get('valuation_eligible'):return {}
    # Same sector, profile, and (when available) EPS methodology. Fiscal-year timing can still differ.
    e=item.get('peg_detail') or {}
    multiples=[]; ev_multiples=[]; pb_multiples=[]; sales_multiples=[]
    for p in peers:
        if p.get('quality',{}).get('blocked') or p.get('error') or p.get('fund_error') or p.get('profile')!=profile or not item.get('sector') or p.get('sector')!=item.get('sector') or not p.get('valuation_eligible'):continue
        if p.get('industry')==item.get('industry') and item.get('industry'):
            pm=p.get('metrics') or {}
            if profile=='standard' and positive(pm.get('EV/EBITDA')):ev_multiples.append(pm['EV/EBITDA'])
            im=item.get('metrics') or {}
            if 'software' in item['industry'].lower() and profile=='standard' and positive(p.get('revenue_ttm')) and positive(p.get('ev')) and positive(im.get('營業利益率%')) and positive(pm.get('營業利益率%')) and abs(im['營業利益率%']-pm['營業利益率%'])<=10 and number(im.get('營收YoY%')) is not None and number(pm.get('營收YoY%')) is not None and abs(im['營收YoY%']-pm['營收YoY%'])<=10:
                sales_multiples.append(p['ev']/p['revenue_ttm'])
            if item.get('bank') and p.get('bank') and positive(pm.get('P/B')) and number(p.get('roe')) is not None and number(item.get('roe')) is not None and abs(p['roe']-item['roe'])<=.05:pb_multiples.append(pm['P/B'])
        if p.get('industry')!=item.get('industry') or not item.get('industry'):continue
        v=p.get('peg_detail') or {}
        if positive(v.get('fy1_pe')) and 5<=v['fy1_pe']<=60 and (number(v.get('fy1_analysts')) or 0)>=2 and e.get('methodology') and e.get('methodology')==v.get('methodology'):
            multiples.append(float(v['fy1_pe']))
    pe=float(np.median(multiples)) if len(multiples)>=2 else None
    hp=[float(z[1]) for z in item.get('historical_pe',[]) if len(z)==2 and positive(z[1]) and 3<=z[1]<=80]
    # Minimum twelve monthly observations, not claimed to be a full five years.
    historical=float(np.median(hp)) if len(hp)>=12 else None
    fy1=number(e.get('fy1')) if (number(e.get('fy1_analysts')) or 0)>=2 and positive(e.get('fy1_pe')) else None
    ev_value=None;pb_value=None;sales_value=None
    ebitda=item.get('ebitda')
    ev_label='同業 EV/EBITDA'
    cyclical=any(w in (item.get('industry') or '').lower() for w in ['semiconductor','steel','copper','oil','gas','chemical'])
    if cyclical:
        margins=[r['ebitda']/r['revenue'] for r in item.get('annual_data',{}).get('rows',[])[:5] if positive(r.get('revenue')) and number(r.get('ebitda')) is not None]
        if len(margins)>=3 and positive(item.get('revenue_ttm')) and positive(ebitda):
            ebitda=min(ebitda,float(np.median(margins))*item['revenue_ttm'])
            ev_label='景氣循環調整 EV/EBITDA'
        else:ebitda=None
    if len(sales_multiples)>=2 and positive(item.get('revenue_ttm')) and positive(item.get('shares')) and number(item.get('net_debt')) is not None:
        sales_value=(float(np.median(sales_multiples))*item['revenue_ttm']-item['net_debt'])/item['shares']
    if len(ev_multiples)>=2 and positive(ebitda) and positive(item.get('shares')) and number(item.get('net_debt')) is not None:
        ev_value=(float(np.median(ev_multiples))*ebitda-item['net_debt'])/item['shares']
    if len(pb_multiples)>=2 and positive(item.get('book')):pb_value=float(np.median(pb_multiples))*item['book']
    cagrs=item.get('annual_data',{}).get('cagr',{})
    gs=[v['value'] for k,v in cagrs.items() if k in ('revenue','fcf') and v.get('years',0)>=2.9 and number(v.get('value')) is not None]
    if number(e.get('fy_growth')) is not None and (number(e.get('fy0_analysts')) or 0)>=2 and (number(e.get('fy1_analysts')) or 0)>=2:gs.append(e['fy_growth'])
    assumed=max(-10,min(30 if len(gs)>=2 else 20,float(np.median(gs)))) if gs else 8.
    from valuation_coverage import scenario_inputs
    scenario=scenario_inputs(item,peers) if profile=='standard' else {}
    return {'scenario':scenario,'growth_assumption':assumed/100,'growth_sources':len(gs),'industry_ev_value':ev_value,'industry_ev_label':ev_label,'industry_sales_value':sales_value,'industry_pb_value':pb_value,'profile':profile,'fcf_per_share':item.get('dcf_data',{}).get('fcf_per_share') if profile=='standard' else None,'peer_pe':pe,'peer_count':len(multiples),'fy1':fy1,'historical_pe':historical,'historical_count':len(hp),'ttm_eps':item.get('eps'),'bank':item.get('bank',False),'book':item.get('book'),'roe':item.get('roe')}
def fade_dcf(f,g,r,t):
    if not positive(f) or not (-.9<=g<=.5 and 0<=t<=.08 and r-t>=.0199999999):return None
    total=0;flow=f
    for y in range(1,11):
        w=1 if y<=5 else max(0,(9-y)/4)
        flow*=1+g*w+t*(1-w)
        total+=flow/(1+r)**y
    tv=flow*(1+t)/(r-t)/(1+r)**10
    return total+tv
def composite(inputs,a=None):
    a={**DEFAULT,'growth':inputs.get('growth_assumption',DEFAULT['growth'])} if a is None else a
    f=inputs.get('fcf_per_share');models=[]
    profile=inputs.get('profile');g=a['growth'];r=a['discount'];t=a['terminal'];mos=a['mos'];premium=a['premium']
    def add(name,v,w):
        if positive(v):models.append({'name':name,'value':float(v),'weight':w,'family':'cashflow' if 'DCF' in name else 'asset' if 'P/B' in name else 'multiples'})
    if not all(math.isfinite(v) for v in [g,r,t,mos,premium]) or not (-.9<=g<=.5 and 0<r<=.5 and 0<=t<=.08 and r-t>=.0199999999 and 0<=mos<=.9 and 0<=premium<=1):return {'models':[],'fair':None,'buy':None,'sell':None,'spread':None}
    if profile=='standard' and positive(f):add('10年三階段 DCF',fade_dcf(f,g,r,t),40)
    if profile in ('standard','financial'):
        if positive(inputs.get('peer_pe')) and positive(inputs.get('fy1')):add('同業預估 P/E',inputs['peer_pe']*inputs['fy1'],35)
        if positive(inputs.get('historical_pe')) and positive(inputs.get('ttm_eps')):add('歷史 P/E',inputs['historical_pe']*inputs['ttm_eps'],25)
    if profile=='standard':
        # Related multiples are not independent; prefer industry EV/EBITDA when available.
        if positive(inputs.get('industry_ev_value')):add(inputs.get('industry_ev_label') or '同業 EV/EBITDA',inputs['industry_ev_value'],20)
        else:add('軟體同業 EV/Sales',inputs.get('industry_sales_value'),20)
    if inputs.get('bank'):
        add('同業 P/B（ROE相近）',inputs.get('industry_pb_value'),20)
        roe=a.get('roe') if a.get('roe') is not None else inputs.get('roe')
        if positive(inputs.get('book')) and positive(roe) and roe>=t and roe<=.5:
            add('合理 P/B（穩定成長）',inputs['book']*(roe-t)/(r-t),40)
    if not models:return {'models':[],'fair':None,'buy':None,'sell':None,'spread':None,'families':0}
    # Equal family weight prevents multiple correlated P/E and EV models from voting several times.
    families={m['family'] for m in models}
    fair=sum(sum(m['value']*m['weight'] for m in models if m['family']==f)/sum(m['weight'] for m in models if m['family']==f) for f in families)/len(families)
    low=min(m['value'] for m in models);high=max(m['value'] for m in models)
    return {'models':models,'families':len(set(m['family'] for m in models)),'fair':fair,'buy':min(fair*(1-mos),low),'sell':max(fair*(1+premium),high),'spread':(high/low-1) if len(models)>1 else None}

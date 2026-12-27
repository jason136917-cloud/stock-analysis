"""Fund snapshots, adjusted-close returns and explicitly bounded historical comparisons."""
import math
import pandas as pd
import numpy as np
from decision_data import finite

KNOWN_ETFS=set('DRAM SMH SOXX QQQ QQQM VOO SPY VTI SCHD BOXX SGOV BIL BNDX BND IAGG GLDM GLD IAU VGLT VGIT TLT BNDW AGG IBIT FBTC BITB'.split())

BOND_ETFS={'BNDX','BND','IAGG','SGOV','BIL','BOXX','VGLT','VGIT','TLT','BNDW','AGG'}
GOLD_ETFS={'GLDM','GLD','IAU'}
# Dated issuer reference, not a live quote. Frontend expires automatic defaults after 90 days.
ISSUER_REFERENCE={'BNDX':{'as_of':'2026-12-10','duration':6.5,'ytm_pct':5.32,'maturity':8.2,'source':'Vanguard portfolio fundamentals','url':'https://advisors.vanguard.com/investments/products/bndx/vanguard-total-international-bond-etf'},'GLDM':{'as_of':'2026-09-30','expense_pct':0.10,'source':'SPDR GLDM official annual report','url':'https://www.spdrgoldshares.com/usa/gldm/'}}

def safe(fn,default):
    try:return fn()
    except Exception:return default

def positive(x):
    x=finite(x)
    return x if x is not None and x>0 else None

def pct_fraction(v):
    x=finite(v)
    return x*100 if x is not None and 0<=x<=1 else None

def fund_metric(df,names):
    if not isinstance(df,pd.DataFrame) or df.empty:return None
    # yfinance names the fund column by ticker, or Fund; category comparison is separate.
    columns=[c for c in df.columns if 'category' not in str(c).lower()]
    if len(columns)!=1:return None
    for key in df.index:
        k=str(key).lower().replace(' ','').replace('/','').replace('-','')
        if k in names:return finite(df.loc[key,columns[0]])
    return None

def holdings_rows(df):
    if not isinstance(df,pd.DataFrame):return []
    out=[]
    for ticker,row in df.iterrows():
        w=pct_fraction(row.get('Holding Percent'))
        if w is None or w<=0:continue
        out.append({'symbol':str(ticker),'name':str(row.get('Name') or ticker),'weight_pct':w})
    return sorted(out,key=lambda r:r['weight_pct'],reverse=True)[:10]

def weight_rows(obj):
    if not isinstance(obj,dict):return []
    out=[]
    for k,v in obj.items():
        w=pct_fraction(v)
        if w is not None and w>0:out.append({'name':str(k),'weight_pct':w})
    return sorted(out,key=lambda r:r['weight_pct'],reverse=True)

def etf_history(adj):
    a=pd.to_numeric(adj,errors='coerce').dropna().sort_index()
    a=a[(a>0)&np.isfinite(a)]
    a=a[~a.index.duplicated(keep='last')]
    if len(a)<2:return {}
    end=a.index[-1];first=a.index[0]
    ret={}
    for label,days in [('1M',30),('3M',91),('6M',182),('1Y',365),('3Y',1095),('5Y',1826)]:
        target=end-pd.Timedelta(days=days)
        candidates=a[a.index<=target]
        if len(candidates) and (target-candidates.index[-1]).days<=7:
            v=(a.iloc[-1]/candidates.iloc[-1]-1)
            ret[label]={'value_pct':float((v if days<=365 else (1+v)**(365.25/(end-candidates.index[-1]).days)-1)*100),'from':str(candidates.index[-1].date()),'to':str(end.date()),'annualized':days>365}
    risk=a[a.index>=end-pd.Timedelta(days=365)];r=risk.pct_change().dropna()
    return {'returns':ret,'start':str(first.date()),'as_of':str(end.date()),'risk_days':int((risk.index[-1]-risk.index[0]).days),'observations':len(risk),'volatility_pct':finite(r.std()*np.sqrt(252)*100) if len(r)>=30 else None,'drawdown_pct':finite((risk/risk.cummax()-1).min()*100) if len(risk)>=30 else None,'since_start_pct':float((a.iloc[-1]/a.iloc[0]-1)*100)}

def fund_snapshot(t,info,history,stamp,previous=None):
    fd=safe(lambda:t.funds_data,None)
    eq=safe(lambda:fd.equity_holdings,pd.DataFrame())
    op=safe(lambda:fd.fund_operations,pd.DataFrame())
    ov=safe(lambda:fd.fund_overview,{}) or {}
    pe=positive(fund_metric(eq,{'priceearnings','pe','priceearningsratio'}))
    pe_source='Yahoo fund equity holdings' if pe is not None else None
    if pe is None:
        pe=positive(info.get('trailingPE'))
        if pe is not None:pe_source='Yahoo reported trailing P/E'
    pb=positive(fund_metric(eq,{'pricebook','pb','pricebookratio'}))
    exp=pct_fraction(fund_metric(op,{'annualreportexpenseratio','expenseratio'}))
    if exp is None:exp=pct_fraction(info.get('annualReportExpenseRatio'))
    holdings=holdings_rows(safe(lambda:fd.top_holdings,pd.DataFrame()))
    secs=weight_rows(safe(lambda:fd.sector_weightings,{}))
    assets=weight_rows(safe(lambda:fd.asset_classes,{}))
    nav=positive(info.get('navPrice'))
    # AUM is denominated in provider currency, not necessarily the trading currency.
    fund={'fetched':stamp,'category':ov.get('categoryName') or info.get('category'),'family':ov.get('family') or info.get('fundFamily'),'expense_pct':exp,'aum':positive(info.get('totalAssets')),'nav':nav,'pe':pe,'pb':pb,'pe_source':pe_source,'holdings':holdings,'sectors':secs,'assets':assets,'history':etf_history(history),'yield_pct':pct_fraction(info.get('yield'))}
    symbol=str(info.get('symbol') or getattr(t,'ticker','')).upper()
    kind='bond' if symbol in BOND_ETFS else 'gold' if symbol in GOLD_ETFS else 'crypto' if symbol in {'IBIT','FBTC','BITB'} else 'equity'
    fund['asset_kind']=kind
    if kind=='bond':
        bonds=safe(lambda:fd.bond_holdings,pd.DataFrame())
        # Only accept explicit duration/maturity fields. Never use maturity as duration.
        dur=positive(fund_metric(bonds,{'duration','effectiveduration','averageduration','modifiedduration'}))
        mat=positive(fund_metric(bonds,{'maturity','averagematurity','effective maturity'.replace(' ','')}))
        fund['bond']={'duration':dur if dur and dur<=50 else None,'maturity':mat if mat and mat<=100 else None,
            'ratings':weight_rows(safe(lambda:fd.bond_ratings,{})), 'source':'Yahoo fund bond holdings' if dur or mat else None,
            'issuer_reference':ISSUER_REFERENCE.get(symbol),'hedge':'USD hedging; local currency exposure and hedging costs vary' if symbol=='BNDX' else None}
        fund['pe']=fund['pb']=None;fund['pe_source']=None
    if kind=='crypto':
        fund['pe']=fund['pb']=None;fund['pe_source']=None
    if kind=='gold':
        fund['gold']={'issuer_reference':ISSUER_REFERENCE.get(symbol),'physical':True}
        fund['pe']=fund['pb']=None;fund['pe_source']=None
    pe=fund['pe'];pe_source=fund['pe_source']
    # Keep only real dated snapshots, never fill synthetic historical multiple.
    prev=(previous or {}).get('etf') or {}
    series={str(z['date']):z['pe'] for z in prev.get('pe_history',[]) if isinstance(z,dict) and 'date' in z and positive(z.get('pe')) and z.get('source')==pe_source}
    if pe is not None:series[stamp[:10]]=pe
    fund['pe_history']=[{'date':d,'pe':v,'source':pe_source} for d,v in sorted(series.items())][-730:]
    return fund

"""Dated, same-currency statement fallbacks. Never substitute forecast or missing value with zero."""
import json, math
from datetime import date
from functools import lru_cache
import pandas as pd
from official_data import get

TAGS={
 'Total Revenue':('RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','SalesRevenueNet','Revenue'),
 'Diluted EPS':('EarningsPerShareDiluted','DilutedEarningsLossPerShare'),
 'Net Income':('NetIncomeLoss','ProfitLoss'),
 'Gross Profit':('GrossProfit',),
 'Operating Income':('OperatingIncomeLoss','ProfitLossFromOperatingActivities'),
 'Operating Cash Flow':('NetCashProvidedByUsedInOperatingActivities','CashFlowsFromUsedInOperatingActivities'),
 'Capital Expenditure':('PaymentsToAcquirePropertyPlantAndEquipment','PurchaseOfPropertyPlantAndEquipment'),
 'Stock Based Compensation':('ShareBasedCompensation',),
 'Diluted Average Shares':('WeightedAverageNumberOfDilutedSharesOutstanding','AdjustedWeightedAverageShares'),
 'Cash And Cash Equivalents':('CashAndCashEquivalentsAtCarryingValue','CashAndCashEquivalents'),
 'Stockholders Equity':('StockholdersEquity','EquityAttributableToOwnersOfParent'),
}
BAL={'Cash And Cash Equivalents','Stockholders Equity'}
CF={'Operating Cash Flow','Capital Expenditure','Stock Based Compensation'}
PRIORITY={'SKHY','TSM','ASML','LITE','GLW','BE','AAPL','CRWV','NBIS','ANT','ORCL','CRM','COHR','AMD'}
def finite(v):
    try:return math.isfinite(float(v))
    except (TypeError,ValueError):return False
def normalize(df,kind):
    df=df.copy() if isinstance(df,pd.DataFrame) else pd.DataFrame()
    def alias(target, alternatives):
        for a in alternatives:
            if a in df.index:
                if target not in df.index:df.loc[target]=df.loc[a]
                else:df.loc[target]=df.loc[target].combine_first(df.loc[a])
    if kind=='income':alias('Total Revenue',['Operating Revenue'])
    if kind=='cash':
        alias('Operating Cash Flow',['Cash Flow From Continuing Operating Activities'])
        if {'Operating Cash Flow','Capital Expenditure'}<=set(df.index):
            v=df.loc['Operating Cash Flow']-df.loc['Capital Expenditure'].abs()
            if 'Free Cash Flow' not in df.index:df.loc['Free Cash Flow']=v
            else:df.loc['Free Cash Flow']=df.loc['Free Cash Flow'].combine_first(v)
    return df
def last_period(df,keys):
    valid=[]
    for d in df.columns:
        if any(k in df.index and finite(df.loc[k,d]) for k in keys):
            valid.append(pd.Timestamp(d))
    return str(max(valid).date()) if valid else None
@lru_cache(maxsize=1)
def cik_map():
    try:
        obj=json.loads(get('https://www.sec.gov/files/company_tickers.json'))
        return {r['ticker'].upper():int(r['cik_str']) for r in obj.values()}
    except Exception:return {}
def fact_series(facts,tags,unit,annual,instant=False):
    out={}
    for tag in tags:
        for namespace in ('us-gaap','ifrs-full'):
            entries=facts.get(namespace,{}).get(tag,{}).get('units',{}).get(unit,[])
            for v in entries:
                try:
                    end=date.fromisoformat(v['end']);filed=date.fromisoformat(v['filed'])
                    if not end<=filed<=date.today() or not finite(v['val']):continue
                    if v.get('form') not in ('10-K','10-Q','20-F','40-F','6-K','10-K/A','10-Q/A','20-F/A'):continue
                    if instant:
                        if v.get('start') or (annual and v.get('form') not in ('10-K','20-F','40-F','10-K/A','20-F/A')):continue
                    else:
                        days=(end-date.fromisoformat(v['start'])).days
                        if not (320<=days<=410 if annual else 75<=days<=105):continue
                    # Annual & quarter facts with the exact same period are not mixed.
                    old=out.get(end)
                    if old is None or (old[0]==tag and filed>old[1]):out[end]=(tag,filed,float(v['val']))
                except (KeyError,ValueError,TypeError):continue
    return {pd.Timestamp(d):v[2] for d,v in out.items()}
def sec_fill(symbol,currency,frames):
    if not currency or symbol not in PRIORITY:return frames,{'status':'not_requested','added':0}
    cik=cik_map().get(symbol)
    if not cik:return frames,{'status':'SEC 代碼未對應／索引無法取得','added':0}
    url=f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json'
    try:facts=json.loads(get(url))['facts']
    except Exception:return frames,{'status':'SEC 資料暫未取得','url':url,'added':0}
    results=[];n=0;fields=[]
    for idx,df in enumerate(frames):
        annual=idx>=3;kind=idx%3;df=df.copy()
        for field,tags in TAGS.items():
            k=2 if field in BAL else 1 if field in CF else 0
            if k!=kind:continue
            unit='shares' if field=='Diluted Average Shares' else currency+'/shares' if field=='Diluted EPS' else currency
            vals=fact_series(facts,tags,unit,annual,field in BAL)
            for d,v in sorted(vals.items(),reverse=True)[:6 if annual else 8]:
                if annual and kind==2 and d not in results[3].columns:continue
                # Preserve provider fiscal-period dates. Don't create near-duplicate dates.
                if any(0<abs((pd.Timestamp(c)-d).days)<=7 for c in df.columns):continue
                if field in df.index and d in df.columns and finite(df.loc[field,d]):continue
                if d not in df.columns:df[d]=float('nan')
                df.loc[field,d]=(-abs(v) if field=='Capital Expenditure' else v)
                n+=1;fields.append(field)
        results.append(normalize(df,['income','cash','balance'][kind]))
    return results,{'status':'SEC 同幣別補值' if n else 'SEC 未有適用缺值','url':url,'added':n,'fields':sorted(set(fields))}

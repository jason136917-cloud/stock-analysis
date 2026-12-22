"""Annual fundamentals and transparent Buffett-inspired checks (not official criteria)."""
import math
import pandas as pd
from research import row, number, positive, ratio, ttm
def get_at(df,date,*keys):
    for k in keys:
        if k in df.index and date in df.columns:
            v=number(df.loc[k,date])
            if v is not None:return v
    return None
def annual_history(inc,cf,bs,previous=None,currency=None):
    # Retain dated annual rows, never fill missing periods, never mix currency.
    prev=previous if isinstance(previous,dict) and previous.get('currency')==currency and currency else {}
    records={r['date']:dict(r) for r in prev.get('rows',[]) if isinstance(r,dict) and r.get('date')}
    for d in sorted(set(inc.columns)|set(cf.columns)|set(bs.columns)):
        try:
            ts=pd.Timestamp(d)
            if pd.isna(ts):continue
            date=ts.date().isoformat()
        except Exception:continue
        v=lambda df,*keys:get_at(df,d,*keys)
        r={'date':date,'revenue':v(inc,'Total Revenue','Operating Revenue'),'gross_profit':v(inc,'Gross Profit'),'operating_income':v(inc,'Operating Income'),'net_income':v(inc,'Net Income Common Stockholders','Net Income'),'eps':v(inc,'Diluted EPS'),'ebit':v(inc,'EBIT','Operating Income'),'ebitda':v(inc,'EBITDA'),'interest':v(inc,'Interest Expense'),'pretax':v(inc,'Pretax Income'),'tax':v(inc,'Tax Provision'),'cfo':v(cf,'Operating Cash Flow'),'capex':v(cf,'Capital Expenditure'),'fcf':v(cf,'Free Cash Flow'),'sbc':v(cf,'Stock Based Compensation'),'equity':v(bs,'Stockholders Equity','Common Stock Equity'),'debt':v(bs,'Total Debt'),'cash':v(bs,'Cash Cash Equivalents And Short Term Investments','Cash And Cash Equivalents'),'invested_capital':v(bs,'Invested Capital'),'shares':v(inc,'Diluted Average Shares')}
        if r['fcf'] is None and r['cfo'] is not None and r['capex'] is not None:r['fcf']=r['cfo']-abs(r['capex'])
        if not any(v is not None for k,v in r.items() if k!='date'):continue
        old=records.get(date,{})
        records[date]={**old,**{k:v for k,v in r.items() if v is not None}}
    # Keep six fiscal-year-end observations to compute true five-year CAGR.
    rows=sorted(records.values(),key=lambda x:x['date'],reverse=True)[:6]
    cagr={}
    for k in ['revenue','eps','net_income','fcf','shares']:
        valid=[r for r in rows if number(r.get(k)) is not None]
        if len(valid)>=2:
            a,b=valid[0],valid[-1];years=(pd.Timestamp(a['date'])-pd.Timestamp(b['date'])).days/365.2425
            if years>=.9 and positive(a.get(k)) and positive(b.get(k)):
                cagr[k]={'value':(a[k]/b[k])**(1/years)*100-100,'years':round(years,1),'from':b['date'],'to':a['date']}
    return {'currency':currency,'rows':rows,'cagr':cagr,'coverage':len(rows),'five_year_span':bool(len(rows)>=6 and (pd.Timestamp(rows[0]['date'])-pd.Timestamp(rows[-1]['date'])).days>=1750),'source':'Yahoo annual statements; dated prior observations retained'}
def screen(hist,profile):
    if profile!='standard':return {'items':[],'passed':0,'known':0,'note':'銀行、REIT、ETF 不適用此通用篩選'}
    rows=hist.get('rows',[]);r=rows[0] if rows else {};p=rows[1] if len(rows)>1 and 320<=(pd.Timestamp(r['date'])-pd.Timestamp(rows[1]['date'])).days<=410 else {}
    def mean_cap(k):return (r[k]+p[k])/2 if positive(r.get(k)) and positive(p.get(k)) else None
    def pct(a,b):v=ratio(a,b);return v*100 if v is not None else None
    def cg(k):return hist.get('cagr',{}).get(k,{}).get('value') if hist.get('cagr',{}).get(k,{}).get('years',0)>=2.9 else None
    tax=ratio(r.get('tax'),r.get('pretax'))
    ebit=r.get('ebit')
    roic=pct(ebit*(1-tax),mean_cap('invested_capital')) if ebit is not None and tax is not None and 0<=tax<=.5 else None
    def allpositive(k):
        a=rows[:3];return (100*sum(positive(x[k]) for x in a)/3) if len(a)==3 and all(number(x.get(k)) is not None for x in a) and all(320<=(pd.Timestamp(a[j]['date'])-pd.Timestamp(a[j+1]['date'])).days<=410 for j in [0,1]) else None
    netdebt=r['debt']-r['cash'] if number(r.get('debt')) is not None and number(r.get('cash')) is not None else None
    items=[]
    def check(name,v,threshold,high=True):
        items.append({'name':name,'value':v,'threshold':('≥ ' if high else '≤ ')+str(threshold),'status':'unknown' if v is None else 'pass' if (v>=threshold if high else v<=threshold) else 'fail'})
    check('連續三年獲利（正值年度%）',allpositive('net_income'),100)
    check('營收 CAGR（至少3年%）',cg('revenue'),5)
    check('EPS CAGR（至少3年%）',cg('eps'),5)
    check('ROE（平均權益%）',pct(r.get('net_income'),mean_cap('equity')),15)
    check('ROIC（平均投入資本%）',roic,12)
    check('毛利率（%）',pct(r.get('gross_profit'),r.get('revenue')),40)
    check('營業利益率（%）',pct(r.get('operating_income'),r.get('revenue')),15)
    check('連續三年正 FCF（正值年度%）',allpositive('fcf'),100)
    check('淨負債 / EBITDA',ratio(netdebt,r.get('ebitda')),2,False)
    check('FCF / 淨利',ratio(r.get('fcf'),r.get('net_income')),.8)
    known=sum(x['status']!='unknown' for x in items)
    return {'items':items,'passed':sum(x['status']=='pass' for x in items),'known':known,'note':'Buffett 風格自訂財務條件，非其官方十項規則；產業差異與護城河未量化'}
def normalized_fcf(inc,cf,hist,shares):
    # Conservative per-share proxy, requires compatible quarterly periods and SBC data.
    f=ttm(row(cf,'Free Cash Flow'));s=ttm(row(cf,'Stock Based Compensation'));rev=ttm(row(inc,'Total Revenue','Operating Revenue'))
    if not positive(shares) or f is None or s is None or s<0 or not positive(rev):return {}
    a=row(cf,'Free Cash Flow');b=row(inc,'Total Revenue','Operating Revenue')
    if list(a.index[:4])!=list(b.index[:4]) or list(a.index[:4])!=list(row(cf,'Stock Based Compensation').index[:4]):return {}
    adjusted=f-s
    if adjusted<=0:return {'reason':'扣股票薪酬後 TTM FCF 非正'}
    margins=[]
    for r in hist.get('rows',[])[:5]:
        if positive(r.get('revenue')) and number(r.get('fcf')) is not None and number(r.get('sbc')) is not None and r['sbc']>=0:
            margins.append((r['fcf']-r['sbc'])/r['revenue'])
    import statistics
    normal=min(adjusted,statistics.median(margins)*rev) if len(margins)>=3 else adjusted
    return {'fcf_per_share':normal/shares if normal>0 else None,'ttm_adjusted_per_share':adjusted/shares,'years':len(margins),'reason':'TTM CFO−Capex−SBC；與年度現金流率中位數相較取低' if len(margins)>=3 else 'TTM CFO−Capex−SBC；年度資料不足，未平滑'}

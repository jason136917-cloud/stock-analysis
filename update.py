"""Build public analysis data; never reads personal holdings."""
import json, math, sys, os
from pathlib import Path
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
import pandas as pd
import numpy as np
import yfinance as yf
from quant import scores, WEIGHTS, MODEL, historical_pe, annual_reference_pe, revision_score, eps_trend, forward_peg, historical_peg
from valuation import dcf
from research import VERSION, health, model_inputs, composite, ttm as checked_ttm
from fundamentals import annual_history, screen, normalized_fcf
from valuation_coverage import quality_check
from decision_data import adjusted_history, earnings_surprise, revenue_scenario_inputs
from etf_data import fund_snapshot, KNOWN_ETFS
from official_data import official_snapshot, bank_rating

if VERSION != '5.0':
    raise RuntimeError(f'Incompatible research.py: found {VERSION}; upload research.py from the V5.1 repair package (data schema 5.0).')

ROOT=Path(__file__).resolve().parent
PATH=ROOT/'site'/'data.json'
# V5.1 compatibility hotfix: optional preset files are not required for startup.
# Existing configuration and the user's watchlist are never overwritten.
DEFAULT_CATALOG = {'AMD': ['NVDA', 'AVGO', 'INTC'],
 'NVDA': ['AMD', 'AVGO', 'MRVL'],
 'AVGO': ['NVDA', 'AMD', 'MRVL'],
 'INTC': ['AMD', 'NVDA', 'AVGO'],
 'MRVL': ['AVGO', 'AMD', 'NVDA'],
 'AMAT': ['LRCX', 'KLAC', 'ASML'],
 'LRCX': ['AMAT', 'KLAC', 'ASML'],
 'KLAC': ['AMAT', 'LRCX', 'ASML'],
 'ASML': ['AMAT', 'LRCX', 'KLAC'],
 'CRCL': ['COIN', 'HOOD'],
 'COIN': ['CRCL', 'HOOD'],
 'HOOD': ['COIN', 'CRCL'],
 'RKLB': ['ASTS', 'LUNR'],
 'ASTS': ['RKLB', 'LUNR'],
 'LUNR': ['RKLB', 'ASTS'],
 'MSFT': ['GOOGL', 'META', 'AMZN'],
 'GOOGL': ['META', 'MSFT', 'AMZN'],
 'META': ['GOOGL', 'MSFT', 'AMZN'],
 'AMZN': ['MSFT', 'GOOGL', 'META'],
 'MU': ['WDC', 'STX'],
 'WDC': ['STX', 'MU'],
 'STX': ['WDC', 'MU'],
 'DRAM': ['SMH', 'SOXX'],
 'SMH': ['SOXX', 'DRAM'],
 'SOXX': ['SMH', 'DRAM'],
 'QQQ': ['QQQM', 'VOO'],
 'QQQM': ['QQQ', 'VOO'],
 'VOO': ['SPY', 'VTI'],
 'SPY': ['VOO', 'VTI'],
 'VTI': ['VOO', 'SPY'],
 'SCHD': ['VOO', 'VTI'],
 'BOXX': ['SGOV', 'BIL'],
 'SGOV': ['BIL', 'BOXX'],
 'BIL': ['SGOV', 'BOXX'],
 'ARM': ['AMD', 'NVDA', 'AVGO'],
 'BNDX': ['BND', 'IAGG'],
 'BND': ['BNDX', 'IAGG'],
 'IAGG': ['BNDX', 'BND'],
 'GLDM': ['IAU', 'GLD'],
 'IAU': ['GLDM', 'GLD'],
 'GLD': ['GLDM', 'IAU'],
 'NU': ['SOFI', 'LC'],
 'SOFI': ['NU', 'LC'],
 'LC': ['SOFI', 'NU']}
DEFAULT_SELECTION = {'primary': ['NVDA',
             'AMD',
             'AVGO',
             'MRVL',
             'ARM',
             'AMAT',
             'LRCX',
             'MU',
             'CRCL',
             'RKLB',
             'ASTS',
             'LUNR',
             'MSFT',
             'GOOGL',
             'META',
             'AMZN',
             'QQQM',
             'VOO',
             'DRAM',
             'SMH',
             'BOXX',
             'BNDX',
             'GLDM',
             'NU',
             'SOFI'],
 'peer_only': ['INTC',
               'WDC',
               'STX',
               'COIN',
               'HOOD',
               'ASML',
               'KLAC',
               'QQQ',
               'SPY',
               'VTI',
               'SCHD',
               'SOXX',
               'SGOV',
               'BIL',
               'BND',
               'IAGG',
               'IAU',
               'GLD',
               'LC']}

def optional_config(name, default):
    path=ROOT/name
    try:
        return json.loads(path.read_text(encoding='utf-8-sig'))
    except FileNotFoundError:
        print(f'{name} missing; using bundled presets for this run.')
        return default

public_watch=json.loads((ROOT/'watchlist.json').read_text(encoding='utf-8-sig'))
catalog=optional_config('quick_catalog.json', DEFAULT_CATALOG)
selection=optional_config('selection.json', DEFAULT_SELECTION)
if not isinstance(catalog,dict) or any(not isinstance(k,str) or not isinstance(v,list) or not all(isinstance(p,str) for p in v) for k,v in catalog.items()):
    raise ValueError('quick_catalog.json must contain ticker-to-peer lists.')
if not isinstance(selection,dict) or any(not isinstance(selection.get(k),list) or not all(isinstance(v,str) for v in selection[k]) for k in ('primary','peer_only')):
    raise ValueError('selection.json must have primary and peer_only ticker lists.')

primary=list(dict.fromkeys([s for s in public_watch if s not in selection['peer_only']]+selection['primary']))
# User watchlist takes priority over preset peers and is kept separate from the quick-add catalog.
watch={**catalog,**{s:peers or catalog.get(s,[]) for s,peers in public_watch.items()}}
for symbol in primary:
    watch.setdefault(symbol, DEFAULT_CATALOG.get(symbol, []))
# Always cross-compare SOFI and NU in the published view. Keep the stored watchlist unchanged.
for symbol,other in [('NU','SOFI'),('SOFI','NU')]:
    watch[symbol]=list(dict.fromkeys([other]+[p for p in watch.get(symbol,[]) if p!=symbol]+catalog.get(symbol,DEFAULT_CATALOG.get(symbol,[]))))[:3]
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
def ttm(s): return checked_ttm(s)
def yoy(s):
    x=div(n(s.iloc[0]),n(s.iloc[4])) if len(s)>=5 else None
    return (x-1)*100 if x is not None else None
def safe(fn,default):
    try: return fn()
    except Exception: return default
def market_risk(adj):
    # One year of adjusted daily closes. No intraday drawdown; no forecast.
    a=pd.to_numeric(adj,errors='coerce').dropna().sort_index()
    a=a[(a>0)&np.isfinite(a)]
    if not len(a): return {}
    a=a[a.index>=a.index[-1]-pd.Timedelta(days=365)]
    if len(a)<200 or (a.index[-1]-a.index[0]).days<330:return {}
    returns=a.pct_change().dropna()
    return {'volatility_1y':n(returns.std()*np.sqrt(252)*100),
            'max_drawdown_1y':n((a/a.cummax()-1).min()*100),
            'observations':len(a),'as_of':a.index[-1].isoformat()}
def fetch(symbol,previous=None):
    t=yf.Ticker(symbol)
    i=safe(lambda:t.info,{}) or {}
    h=safe(lambda:t.history(period='5y',auto_adjust=False),pd.DataFrame())
    c=h['Close'].dropna() if 'Close' in h else pd.Series(dtype=float)
    adj=h['Adj Close'].dropna() if 'Adj Close' in h else c
    adjusted=adjusted_history(h['Adj Close']) if 'Adj Close' in h else []
    px=n(i.get('regularMarketPrice') or i.get('currentPrice'))
    qt=n(i.get('regularMarketTime'))
    curr=i.get('currency')
    metadata={}
    if not curr or not px or not qt or not i.get('quoteType'):
        metadata=safe(lambda:t.history_metadata,{}) or {}
        curr=curr or metadata.get('currency')
    typ=i.get('quoteType') or metadata.get('instrumentType') or ('ETF' if symbol in KNOWN_ETFS else None)
    source='Yahoo quote; fetched time'
    if not px or px<=0 or not qt:
        # Use a genuine dated close if full quote endpoint is unavailable.
        if c.empty:raise ValueError('no quote or historical close')
        px=n(c.iloc[-1]);d=pd.Timestamp(c.index[-1])
        qt=d.timestamp();source='Yahoo daily close fallback; bar date'
    if not px or px<=0:raise ValueError('no quote')
    if typ=='ETF' or typ=='MUTUALFUND' or symbol in KNOWN_ETFS:
        fund=fund_snapshot(t,{**i,'symbol':symbol},h['Adj Close'] if 'Adj Close' in h else pd.Series(dtype=float),stamp,previous)
        return {'ticker':symbol,'name':i.get('shortName') or i.get('longName') or symbol,'research_version':VERSION,'profile':'etf','currency':curr,'price':px,'quote_time':qt,'quote_stamp':stamp,'fund_stamp':stamp,'fund_price':px,'quote_source':source,'sector':'ETF','industry':'ETF','valuation_eligible':False,'fund_error':False,'error':None,'model':MODEL,'metrics':{},'etf':fund,'adjusted_history':adjusted,'market_risk':market_risk(h['Adj Close']) if 'Adj Close' in h else {},'quality':quality_check(px,n(c.iloc[-1]) if len(c) else None,None,None,None,None),'peg_detail':{'reason':'ETF 不適用公司 PEG'}}
    q=safe(lambda:t.quarterly_cashflow,pd.DataFrame())
    f=safe(lambda:t.quarterly_income_stmt,pd.DataFrame())
    bs=safe(lambda:t.quarterly_balance_sheet,pd.DataFrame())
    surprise=earnings_surprise(safe(lambda:t.get_earnings_history(),pd.DataFrame()),now)
    rev=safe(lambda:t.get_eps_revisions(),pd.DataFrame())
    trend=safe(lambda:t.get_eps_trend(),pd.DataFrame())
    estimates=safe(lambda:t.get_earnings_estimate(),pd.DataFrame())
    if not isinstance(estimates,pd.DataFrame) or estimates.empty:
        estimates=safe(lambda:t.earnings_estimate,pd.DataFrame())
    if not isinstance(estimates,pd.DataFrame):estimates=pd.DataFrame()
    ai=safe(lambda:t.income_stmt,pd.DataFrame()); ac=safe(lambda:t.cashflow,pd.DataFrame()); ab=safe(lambda:t.balance_sheet,pd.DataFrame())
    ai,ac,ab=[v if isinstance(v,pd.DataFrame) else pd.DataFrame() for v in (ai,ac,ab)]
    annual_data=annual_history(ai,ac,ab,(previous or {}).get('annual_data'),i.get('financialCurrency'))
    free=row(q,'Free Cash Flow'); fcf=ttm(free); basis='TTM'
    if fcf is None:
        a=row(ac,'Free Cash Flow')
        fcf=n(a.iloc[0]) if len(a) else None
        basis='年度'
    shares=n(i.get('sharesOutstanding')); cap=n(i.get('marketCap'))
    fc=i.get('financialCurrency'); sector=i.get('sector')
    profile='financial' if typ=='EQUITY' and sector=='Financial Services' else 'standard' if typ=='EQUITY' and sector and sector!='Real Estate' else 'unsupported'
    peg=forward_peg(px,estimates,curr,fc)
    industry=i.get('industry') or ''
    if symbol in ('SOFI','NU') and typ=='EQUITY':profile='financial'
    bank=profile=='financial' and ('bank' in industry.lower() or symbol in ('SOFI','NU'))
    valuation_eligible=profile in ('standard','financial') and bool(curr) and curr==fc
    risk=health(i,f,q,bs,profile)
    dcf_data=normalized_fcf(f,q,annual_data,shares) if profile=='standard' and valuation_eligible else {}
    if not dcf_data.get('reason'):dcf_data['reason']='缺正值 FCF、SBC、股份數、營收或季度對齊資料'
    debt=n(row(bs,'Total Debt').iloc[0]) if len(row(bs,'Total Debt')) else None
    cash=n(row(bs,'Cash Cash Equivalents And Short Term Investments').iloc[0]) if len(row(bs,'Cash Cash Equivalents And Short Term Investments')) else None
    net_debt=debt-cash if debt is not None and cash is not None else None
    annual=row(ai,'Diluted EPS') if profile=='standard' else pd.Series(dtype=float)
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
    annual_hp=annual_reference_pe(c,annual_data) if len(c) and curr and curr==fc else pd.Series(dtype=float)
    quality=quality_check(px,n(c.iloc[-1]) if len(c) else None,cap,shares,n(i.get('trailingEps')),n(i.get('trailingPE')))
    return {'ticker':symbol,'research_version':VERSION,'adjusted_history':adjusted,'earnings_surprise':surprise,'quality':quality,'sbc_ttm':checked_ttm(row(q,'Stock Based Compensation')),'valuation_eligible':valuation_eligible,'book':n(i.get('bookValue')) if valuation_eligible else None,'roe':n(i.get('returnOnEquity')),'bank':bank,'industry':industry,'health':risk,'annual_data':annual_data,'buffett':screen(annual_data,profile),'dcf_data':dcf_data,'ev':n(i.get('enterpriseValue')) if valuation_eligible else None,'revenue_ttm':checked_ttm(row(f,'Total Revenue')),'ebitda':checked_ttm(row(f,'EBITDA')),'net_debt':net_debt,'shares':shares,'market_risk':market_risk(h['Adj Close']) if 'Adj Close' in h else {},'fund_error':False,'model':MODEL,'sector':sector,'profile':profile,'fund_price':px,'peg_detail':peg,'name':i.get('shortName') or symbol,'price':px,'currency':curr,'quote_stamp':stamp,'fund_stamp':stamp,'quote_source':source,'quote_time':qt,'metrics':metrics,'eps':n(i.get('trailingEps')),'forward_eps':n(i.get('forwardEps')),'fcf_per_share':div(fcf,shares) if eligible else None,'fcf_basis':basis,'filing':str(max(q.columns).date()) if len(q.columns) else None,'annual_reference_pe':[[d.strftime('%Y-%m'),n(v)] for d,v in annual_hp.items() if n(v) is not None],'historical_pe':[[d.strftime('%Y-%m'),n(v)] for d,v in hp.items() if n(v) is not None],'error':None}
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
    quotes_only='--quotes' in sys.argv and prior.get('research_version')==VERSION and prior.get('model')==MODEL and all(s in old for s in symbols) and all(old[s].get('research_version')==VERSION for s in primary if old[s].get('price') and not old[s].get('fund_error'))
    print(f'Portfolio Lab backend schema {VERSION}; mode: '+('quotes only' if quotes_only else 'FULL fundamental analysis'))
    if quotes_only:
        h=safe(lambda:yf.download(symbols,period='5d',interval='30m',auto_adjust=False,progress=False,threads=False),pd.DataFrame())
        for s in symbols:
            item=old[s].copy()
            try:
                c=h['Close'][s].dropna(); p=n(c.iloc[-1])
                if not p or p<=0: raise ValueError('no quote')
                item['quote_quality']=quality_check(p,item.get('fund_price'),None,None,None,None)
                item.update(price=p,quote_stamp=stamp,quote_time=c.index[-1].timestamp(),quote_source='Yahoo 30m bar; may be delayed',error=None)
                success+=1
            except Exception:
                item['error']='本次報價失敗，保留上次資料'; failures.append(s)
            stocks[s]=item
    else:
        for s in symbols:
            try: stocks[s]=fetch(s,old.get(s)); success+=1
            except Exception as e:
                failures.append(s); print(s,str(e)[:180])
                stocks[s]={**old.get(s,{'ticker':s,'name':s,'metrics':{},'historical_pe':[]}), 'fund_error':True,'error':'本次完整更新失敗，若有舊資料則保留'}
    if not quotes_only:
        for symbol in ('SOFI','NU','BNDX'):
            if symbol not in stocks:continue
            item=stocks[symbol]
            try:
                snap=official_snapshot(symbol,old.get(symbol,{}).get('official'),stamp)
                item['official']=snap
                if symbol in ('SOFI','NU'):
                    item['bank_rating']=bank_rating(symbol,snap,item.get('metrics',{}) if not item.get('fund_error') and not item.get('error') else {})
                    f=snap.get('fields',{})
                    item.setdefault('health',{})['status']='銀行專屬信用資料見官方財報區'
            except Exception as exc:print('official update failed',symbol,type(exc).__name__)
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
    if not quotes_only:
        for s in watch:
            item=stocks[s]
            if item.get('fund_error') or item.get('error'):
                item['valuation_inputs']={};item['summary']=composite({})
                continue
            ps=[stocks[p] for p in watch[s]]
            item['valuation_inputs']=model_inputs(item,ps)
            item['valuation_inputs']['revenue_scenario']=revenue_scenario_inputs(item,ps)
            item['summary']=composite(item['valuation_inputs'])
    hist=prior.get('history',{})
    notes=[]; alert_state=dict(prior.get('alert_state',{})) if prior.get('research_version')==VERSION else {}; alert_events=[]
    for s in watch:
        item=stocks[s]; p=n(item.get('price')); f=n(item.get('fcf_per_share'))
        if not p or item.get('error'): continue
        fair=item.get('summary',{}).get('fair')
        if not quotes_only:
            day=str(now.astimezone(ZoneInfo('America/New_York')).date())
            # only full data run; on same day replace
            h=hist.get(s,[]); h=[x for x in h if x['day']!=day]
            h.append({'day':day,'model':MODEL,'valuation_model':VERSION,'price':p,'fair':fair,'filing':item.get('filing'),'quant':groups[s]['ratings'].get(s,{}).get('Quant'),'coverage':groups[s]['ratings'].get(s,{}).get('Factor Coverage %'),'buy':item.get('summary',{}).get('buy'),'sell':item.get('summary',{}).get('sell'),'families':item.get('summary',{}).get('families'),'spread':item.get('summary',{}).get('spread'),'qualified':bool(item.get('summary',{}).get('families',0)>=2 and item.get('summary',{}).get('spread',1)<=.75 and not item.get('quality',{}).get('blocked') and not item.get('fund_error') and item.get('profile')=='standard' and item.get('health',{}).get('coverage',0)>=5 and not any(f['level']=='high' for f in item.get('health',{}).get('flags',[])) and item.get('filing') and (now.date()-datetime.fromisoformat(item['filing']).date()).days<=210 and item.get('quote_time') and 0<=now.timestamp()-item['quote_time']<=5*86400)})
            hist[s]=h[-730:]
            before=old.get(s,{}).get('filing')
            if before and item.get('filing') and before!=item['filing']: notes.append(f'{s}: 財報期間變更')
        su=item.get('summary') or {}
        if s in public_watch and s not in selection['peer_only'] and fair and su.get('families',0)>=2 and not item.get('quality',{}).get('blocked') and not item.get('quote_quality',{}).get('blocked') and su.get('spread',1)<=.75 and not item.get('fund_error') and item.get('profile')=='standard' and item.get('health',{}).get('coverage',0)>=5 and not any(f['level']=='high' for f in item.get('health',{}).get('flags',[])) and item.get('filing') and (now.date()-datetime.fromisoformat(item['filing']).date()).days<=210 and item.get('quote_time') and now.timestamp()-item['quote_time']<=5*86400 and item.get('fund_stamp') and (now-datetime.fromisoformat(item['fund_stamp'])).total_seconds()<=14*86400:
            zone='buy' if p<=su['buy'] else 'sell' if p>=su['sell'] else 'neutral'
            if zone!='neutral':
                notes.append(f"{s}: {p:.2f}，{'買進參考區' if zone=='buy' else '高估警戒區'}（研究參考）")
                if alert_state.get(s)!=zone:
                    alert_events.append({'ticker':s,'zone':zone,'price':p,'currency':item.get('currency'),'threshold':su['buy'] if zone=='buy' else su['sell']})
            alert_state[s]=zone
    ready=sum(stocks[s].get('research_version')==VERSION and not stocks[s].get('fund_error') and not stocks[s].get('error') for s in primary)
    print(f'Primary data snapshots at schema {VERSION}: {ready}/{len(primary)}')
    payload={'research_version':VERSION,'model':MODEL,'updated':stamp,'watch':primary,'catalog':list(catalog),'selection':selection,'stocks':stocks,'groups':groups,'history':hist,'failures':failures,'alerts':notes,'alert_state':alert_state,'alert_events':alert_events}
    PATH.write_text(json.dumps(clean(payload),ensure_ascii=False,allow_nan=False,separators=(',',':')))
    print('Updated',success,'of',len(symbols),'alerts:',notes)
if __name__=='__main__': main()

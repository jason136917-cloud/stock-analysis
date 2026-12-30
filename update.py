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
from data_repair import normalize, last_period, sec_fill

if VERSION != '5.0':
    raise RuntimeError(f'Incompatible research.py: found {VERSION}; upload research.py from the V5.1 repair package (data schema 5.0).')

ROOT=Path(__file__).resolve().parent
PATH=ROOT/'site'/'data.json'
SCENARIO_ONLY={'LUNR', 'CRCL', 'RKLB', 'SPCX', 'CRWV', 'MSTR', 'NBIS', 'OSCR', 'TSN', 'BA', 'MU', 'SKHY', 'ANT', 'BRK-B', 'ASTS', 'XOM', 'BE'}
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

# V5.4: curated screenshot universe, additive to existing settings.
SCREEN_CATALOG={'NVDA': ['AMD', 'AVGO', 'MRVL'], 'AMD': ['NVDA', 'AVGO', 'INTC'], 'AVGO': ['MRVL', 'NVDA', 'AMD'], 'MRVL': ['AVGO', 'AMD', 'NVDA'], 'QCOM': ['ARM', 'AMD', 'AVGO'], 'ARM': ['QCOM', 'AMD', 'NVDA'], 'MU': ['SKHY', '005930.KS', 'WDC'], 'SKHY': ['MU', '005930.KS', 'WDC'], 'TSM': ['UMC', 'INTC', '005930.KS'], 'ASML': ['AMAT', 'LRCX', 'KLAC'], 'AMAT': ['LRCX', 'KLAC', 'ASML'], 'LRCX': ['AMAT', 'KLAC', 'ASML'], 'COHR': ['LITE', 'GLW', 'AAOI'], 'LITE': ['COHR', 'AAOI', 'GLW'], 'GLW': ['COHR', 'LITE', 'TEL'], 'VRT': ['ETN', 'HUBB', 'BE'], 'BE': ['ENPH', 'PLUG', 'VRT'], 'GOOGL': ['META', 'MSFT', 'AMZN'], 'AAPL': ['MSFT', 'GOOGL', '005930.KS'], 'META': ['GOOGL', 'SNAP', 'PINS'], 'AMZN': ['MSFT', 'GOOGL', 'WMT'], 'MSFT': ['GOOGL', 'ORCL', 'AMZN'], 'CRWV': ['NBIS', 'ORCL', 'MSFT'], 'NBIS': ['CRWV', 'ORCL', 'MSFT'], 'ANT': ['MSFT', 'GOOGL', 'PLTR'], 'ORCL': ['MSFT', 'CRM', 'SNOW'], 'CRM': ['ORCL', 'NOW', 'MSFT'], 'PLTR': ['SNOW', 'DDOG', 'CRM'], 'SNOW': ['DDOG', 'PLTR', 'ORCL'], 'PANW': ['CRWD', 'FTNT', 'ZS'], 'CRWD': ['PANW', 'FTNT', 'ZS'], 'SPCX': ['RKLB', 'BA', 'ASTS'], 'RKLB': ['SPCX', 'ASTS', 'LUNR'], 'BA': ['AIR.PA', 'GE', 'RTX'], 'TSLA': ['GM', 'F', 'RIVN'], 'UBER': ['GRAB', 'LYFT', 'DASH'], 'GRAB': ['UBER', 'DASH', 'SE'], 'SOFI': ['NU', 'LC', 'HOOD'], 'NU': ['SOFI', 'LC', 'ITUB'], 'HOOD': ['COIN', 'SCHW', 'SOFI'], 'GS': ['MS', 'JPM', 'SCHW'], 'JPM': ['BAC', 'C', 'GS'], 'V': ['MA', 'AXP', 'PYPL'], 'BRK-B': ['MKL', 'CB', 'JPM'], 'CRCL': ['COIN', 'HOOD', 'PYPL'], 'MSTR': ['IBIT', 'FBTC'], 'NKE': ['LULU', 'DECK', 'ADDYY'], 'LULU': ['NKE', 'DECK', 'ADDYY'], 'KO': ['PEP', 'KDP'], 'MCD': ['YUM', 'SBUX', 'QSR'], 'SBUX': ['MCD', 'YUM', 'QSR'], 'TSN': ['PPC', 'HRL'], 'WMT': ['COST', 'TGT', 'AMZN'], 'COST': ['WMT', 'TGT'], 'BABA': ['JD', 'PDD', 'AMZN'], 'DIS': ['NFLX', 'CMCSA', 'WBD'], 'LLY': ['NVO', 'MRK', 'ABBV'], 'NVO': ['LLY', 'MRK', 'ABBV'], 'HIMS': ['TDOC', 'LFMD'], 'UNH': ['ELV', 'CVS', 'CI'], 'OSCR': ['UNH', 'ELV', 'CNC'], 'XOM': ['CVX', 'COP'], 'VZ': ['T', 'TMUS'], 'VGLT': ['TLT', 'VGIT', 'BND'], 'BNDW': ['BND', 'BNDX', 'IAGG'], 'BND': ['BNDW', 'BNDX', 'AGG'], 'IBIT': ['FBTC', 'BITB'], 'BOXX': ['SGOV', 'BIL'], 'GLDM': ['IAU', 'GLD']}
SCREEN_GROUPS={'NVDA': 'AI 加速器', 'AMD': 'AI 加速器', 'AVGO': 'AI 加速器', 'MRVL': 'AI 加速器', 'QCOM': 'AI 加速器', 'ARM': 'AI 加速器', 'MU': '記憶體', 'SKHY': '記憶體', 'TSM': '晶圓代工', 'ASML': '半導體設備', 'AMAT': '半導體設備', 'LRCX': '半導體設備', 'COHR': '光通訊與資料中心', 'LITE': '光通訊與資料中心', 'GLW': '光通訊與資料中心', 'VRT': '光通訊與資料中心', 'BE': '光通訊與資料中心', 'GOOGL': '大型科技', 'AAPL': '大型科技', 'META': '大型科技', 'AMZN': '大型科技', 'MSFT': '大型科技', 'CRWV': 'AI 雲端／模型', 'NBIS': 'AI 雲端／模型', 'ANT': 'AI 雲端／模型', 'ORCL': 'AI 雲端／模型', 'CRM': '軟體與資安', 'PLTR': '軟體與資安', 'SNOW': '軟體與資安', 'PANW': '軟體與資安', 'CRWD': '軟體與資安', 'SPCX': '航太與運輸', 'RKLB': '航太與運輸', 'BA': '航太與運輸', 'TSLA': '航太與運輸', 'UBER': '航太與運輸', 'GRAB': '航太與運輸', 'SOFI': '金融與支付', 'NU': '金融與支付', 'HOOD': '金融與支付', 'GS': '金融與支付', 'JPM': '金融與支付', 'V': '金融與支付', 'BRK-B': '金融與支付', 'CRCL': '金融與支付', 'MSTR': '金融與支付', 'NKE': '民生與零售', 'LULU': '民生與零售', 'KO': '民生與零售', 'MCD': '民生與零售', 'SBUX': '民生與零售', 'TSN': '民生與零售', 'WMT': '民生與零售', 'COST': '民生與零售', 'BABA': '民生與零售', 'DIS': '民生與零售', 'LLY': '醫療與生技', 'NVO': '醫療與生技', 'HIMS': '醫療與生技', 'UNH': '醫療與生技', 'OSCR': '醫療與生技', 'XOM': '能源與電信', 'VZ': '能源與電信', 'VGLT': '債券及其他資產', 'BNDW': '債券及其他資產', 'BND': '債券及其他資產', 'IBIT': '債券及其他資產', 'BOXX': '債券及其他資產', 'GLDM': '債券及其他資產'}
ADR_MAP={
 'SKHY':('000660.KS','KRW','KRW=X',0.1,'https://www.skhynix.com/ir/UI-FR-IR03/'),
 'TSM':('2330.TW','TWD','TWD=X',5,'https://investor.tsmc.com/chinese/encrypt/files/encrypt_file/reports/2026-10/3a94d1034b9e6b22446b674f7aaf3d088a12a193/FS.pdf'),
 'ASML':('ASML.AS','EUR','EUR=X',1,'https://www.asml.com/en/investors/shares'),
 'NVO':('NOVO-B.CO','DKK','DKK=X',1,'https://www.novonordisk.com/investors/stock-information/dividend.html')
}
SCREEN_PRIMARY=['NVDA', 'AMD', 'AVGO', 'MRVL', 'QCOM', 'ARM', 'MU', 'SKHY', 'TSM', 'ASML', 'AMAT', 'LRCX', 'COHR', 'LITE', 'GLW', 'VRT', 'BE', 'GOOGL', 'AAPL', 'META', 'AMZN', 'MSFT', 'CRWV', 'NBIS', 'ANT', 'ORCL', 'CRM', 'PLTR', 'SNOW', 'PANW', 'CRWD', 'SPCX', 'RKLB', 'BA', 'TSLA', 'UBER', 'GRAB', 'SOFI', 'NU', 'HOOD', 'GS', 'JPM', 'V', 'BRK-B', 'CRCL', 'MSTR', 'NKE', 'LULU', 'KO', 'MCD', 'SBUX', 'TSN', 'WMT', 'COST', 'BABA', 'DIS', 'LLY', 'NVO', 'HIMS', 'UNH', 'OSCR', 'XOM', 'VZ', 'VGLT', 'BNDW', 'BND', 'IBIT', 'BOXX', 'GLDM']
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

# Merge in new defaults even when an older optional catalog/selection exists.
# Existing explicit custom public peer lists remain authoritative.
catalog={**{v[0]:[] for v in ADR_MAP.values()},**catalog,**SCREEN_CATALOG}
selection={**selection,'primary':list(dict.fromkeys(selection['primary']+SCREEN_PRIMARY)),
           'peer_only':[x for x in selection['peer_only'] if x not in SCREEN_PRIMARY]}
primary=list(dict.fromkeys([s for s in public_watch if s not in selection['peer_only']]+selection['primary']))
# User watchlist takes priority over preset peers and is kept separate from the quick-add catalog.
watch={**catalog,**{s:(catalog.get(s,[]) if not peers or peers==DEFAULT_CATALOG.get(s) else peers) for s,peers in public_watch.items()}}
for symbol in primary:
    watch.setdefault(symbol, DEFAULT_CATALOG.get(symbol, []))
# Always cross-compare SOFI and NU in the published view. Keep the stored watchlist unchanged.
for symbol,other in [('NU','SOFI'),('SOFI','NU')]:
    watch[symbol]=list(dict.fromkeys([other]+[p for p in watch.get(symbol,[]) if p!=symbol]+catalog.get(symbol,DEFAULT_CATALOG.get(symbol,[]))))[:3]
watch={s:list(dict.fromkeys(p for p in peers if p!=s))[:3] for s,peers in watch.items()}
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
    s=pd.to_numeric(df.loc[k],errors='coerce').sort_index(ascending=False) if k in df.index else pd.Series(dtype=float)
    first=s.first_valid_index()
    return s.loc[first:] if first is not None else s.iloc[:0]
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
    frames=[normalize(v,k) for v,k in zip((f,q,bs,ai,ac,ab),('income','cash','balance')*2)]
    # Only selected issuers with missing core statements; annual history also gets additional actual observations.
    incomplete=any(v.empty for v in frames) or checked_ttm(row(frames[0],'Total Revenue')) is None or checked_ttm(row(frames[1],'Free Cash Flow')) is None or len(row(frames[3],'Total Revenue').dropna())<6
    frames,sec_status=sec_fill(symbol,i.get('financialCurrency'),frames) if incomplete else (frames,{'status':'Yahoo 財報足夠','added':0})
    f,q,bs,ai,ac,ab=frames
    filing=last_period(f,('Total Revenue','Diluted EPS','Net Income')) or last_period(q,('Operating Cash Flow','Free Cash Flow')) or last_period(ai,('Total Revenue','Diluted EPS','Net Income'))
    annual_data=annual_history(ai,ac,ab,(previous or {}).get('annual_data'),i.get('financialCurrency'))
    if sec_status.get('added'):annual_data['source']='Yahoo annual statements + SEC EDGAR same-currency reported facts; dated prior observations retained'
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
    if symbol in ('V','MA','PYPL') and typ=='EQUITY':profile='standard'
    if symbol in ('SOFI','NU') and typ=='EQUITY':profile='financial'
    bank=profile=='financial' and ('bank' in industry.lower() or symbol in ('SOFI','NU'))
    valuation_eligible=profile in ('standard','financial') and bool(curr) and curr==fc
    risk=health(i,f,q,bs,profile)
    dcf_data=normalized_fcf(f,q,annual_data,shares) if profile=='standard' and valuation_eligible else {}
    if not dcf_data.get('reason'):dcf_data['reason']='缺正值 FCF、SBC、股份數、營收或季度對齊資料'
    debt=n(row(bs,'Total Debt').iloc[0]) if len(row(bs,'Total Debt')) else None
    cash_series=row(bs,'Cash Cash Equivalents And Short Term Investments')
    if cash_series.empty:cash_series=row(bs,'Cash And Cash Equivalents')
    cash=n(cash_series.iloc[0]) if len(cash_series) else None
    # Net debt must use the same reporting period.
    if not len(row(bs,'Total Debt')) or not len(cash_series) or row(bs,'Total Debt').index[0]!=cash_series.index[0]:cash=None
    net_debt=debt-cash if debt is not None and cash is not None else None
    if net_debt is not None and filing and abs((pd.Timestamp(filing)-pd.Timestamp(row(bs,'Total Debt').index[0])).days)>120:net_debt=None
    annual=row(ai,'Diluted EPS') if profile=='standard' else pd.Series(dtype=float)
    histpeg,histgrowth,histpe=historical_peg(px,annual,curr,fc)
    if profile!='standard': peg['forward_peg']=None; peg['reason']='此類型不使用一般 PEG 模型'
    eligible=typ=='EQUITY' and sector not in ('Financial Services','Real Estate','',None) and curr and curr==fc and fcf and fcf>0 and shares and shares>0
    def ret(k): return n((adj.iloc[-1]/adj.iloc[-k-1]-1)*100) if len(adj)>k else None
    prev=ttm(free.iloc[4:8]); fg=div(ttm(free),prev)
    metrics={'P/E':n(i.get('trailingPE')),'Forward PE':n(i.get('forwardPE')),'PEG (Yahoo)':n(i.get('trailingPegRatio')),'EV/EBITDA':n(i.get('enterpriseToEbitda')),'FCF殖利率%':mul(div(fcf,cap),100),'營收YoY%':mul(n(i.get('revenueGrowth')),100),'EPS YoY%':yoy(row(f,'Diluted EPS')),'FCF YoY%':(fg-1)*100 if fg is not None else None,'毛利率%':mul(n(i.get('grossMargins')),100),'營業利益率%':mul(n(i.get('operatingMargins')),100),'ROE%':mul(n(i.get('returnOnEquity')),100),'3M%':ret(63),'6M%':ret(126),'12M%':ret(252),'EPS修正30D':n(revision_score(rev,30)),'EPS修正7D':n(revision_score(rev,7)),'P/B':n(i.get('priceToBook')),'P/S':n(i.get('priceToSalesTrailing12Months')),'流動比率':n(i.get('currentRatio')),'負債/權益%':n(i.get('debtToEquity'))}
    metrics.update({'Forward PEG':peg['forward_peg'],'預估FY EPS成長%':peg['fy_growth'] if peg['fy0_analysts'] is not None and peg['fy1_analysts'] is not None and min(peg['fy0_analysts'],peg['fy1_analysts'])>=2 else None,'FY+1 PE':peg['fy1_pe'],'Historical PEG (annual)':histpeg,'歷史年度EPS成長%':histgrowth,'歷史年度PE':histpe,'EPS預估變動30D%':eps_trend(trend,30),'EPS預估變動90D%':eps_trend(trend,90)})
    # Nonpositive ratios cannot be meaningful valuation multiples.
    for k in ['P/E','Forward PE','PEG (Yahoo)','Forward PEG','EV/EBITDA','P/B']:
        if metrics.get(k) is not None and metrics[k]<=0:metrics[k]=None
    if fcf is None or basis!='TTM' or curr!=fc:metrics['FCF殖利率%']=None
    if profile!='standard':
        for k in ['FCF殖利率%','FCF YoY%','EV/EBITDA','PEG (Yahoo)','Forward PEG','Historical PEG (annual)']: metrics[k]=None
    hp=historical_pe(c,row(f,'Diluted EPS')) if len(c) and curr and curr==fc else pd.Series(dtype=float)
    annual_hp=annual_reference_pe(c,annual_data) if len(c) and curr and curr==fc else pd.Series(dtype=float)
    eps=n(i.get('trailingEps'))
    if eps is None and curr and curr==fc:eps=checked_ttm(row(f,'Diluted EPS'))
    quality=quality_check(px,n(c.iloc[-1]) if len(c) else None,cap if curr==fc else None,shares if curr==fc else None,eps if curr==fc else None,n(i.get('trailingPE')) if curr==fc else None)
    if curr!=fc: quality['warnings'].append('交易與財報幣別不同：每股估值需確認 ADR 及匯率口徑')
    return {'ticker':symbol,'financial_currency':fc,'research_version':VERSION,'adjusted_history':adjusted,'earnings_surprise':surprise,'quality':quality,'sbc_ttm':checked_ttm(row(q,'Stock Based Compensation')),'valuation_eligible':valuation_eligible,'book':n(i.get('bookValue')) if valuation_eligible else None,'roe':n(i.get('returnOnEquity')),'bank':bank,'industry':industry,'health':risk,'annual_data':annual_data,'buffett':screen(annual_data,profile),'dcf_data':dcf_data,'ev':n(i.get('enterpriseValue')) if valuation_eligible else None,'revenue_ttm':checked_ttm(row(f,'Total Revenue')),'ebitda':checked_ttm(row(f,'EBITDA')),'net_debt':net_debt,'shares':shares,'market_risk':market_risk(h['Adj Close']) if 'Adj Close' in h else {},'fund_error':False,'model':MODEL,'sector':sector,'profile':profile,'fund_price':px,'peg_detail':peg,'name':i.get('shortName') or symbol,'price':px,'currency':curr,'quote_stamp':stamp,'fund_stamp':stamp,'quote_source':source,'quote_time':qt,'metrics':metrics,'eps':eps,'forward_eps':n(i.get('forwardEps')),'fcf_per_share':div(fcf,shares) if eligible else None,'fcf_basis':basis,'filing':filing,'data_repair':sec_status,'statement_periods':{'income':last_period(f,('Total Revenue','Diluted EPS','Net Income')),'cashflow':last_period(q,('Operating Cash Flow','Free Cash Flow')),'balance':last_period(bs,('Total Debt','Cash And Cash Equivalents','Cash Cash Equivalents And Short Term Investments'))},'capitalization':cap,'annual_reference_pe':[[d.strftime('%Y-%m'),n(v)] for d,v in annual_hp.items() if n(v) is not None],'historical_pe':[[d.strftime('%Y-%m'),n(v)] for d,v in hp.items() if n(v) is not None],'error':None}
def clean(obj):
    if isinstance(obj,dict): return {k:clean(v) for k,v in obj.items()}
    if isinstance(obj,(list,tuple)): return [clean(x) for x in obj]
    if isinstance(obj,(float,np.floating)): return n(obj)
    return obj
def main():
    prior=json.loads(PATH.read_text()) if PATH.exists() else {}
    old=prior.get('stocks',{})
    stocks={}; failures=[]; success=0
    symbols=list(dict.fromkeys(primary+list(watch)+[s for peers in watch.values() for s in peers]))
    quotes_only='--quotes' in sys.argv and prior.get('release')=='5.6.1' and prior.get('research_version')==VERSION and prior.get('model')==MODEL and all(s in old for s in symbols) and all(old[s].get('research_version')==VERSION for s in primary if old[s].get('price') and not old[s].get('fund_error'))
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
        for symbol,(local,cur,fx,units,source) in ADR_MAP.items():
            item=stocks.get(symbol,{});loc=stocks.get(local,{})
            item.pop('adr_reference',None)
            item['adr_status']='本地股／幣別／財報口徑未通過'
            if item.get('error') or item.get('currency')!='USD' or loc.get('error') or loc.get('fund_stamp')!=stamp or loc.get('currency')!=cur or loc.get('financial_currency')!=cur or not loc.get('valuation_eligible') or loc.get('quality',{}).get('blocked'):continue
            try:
                h=yf.Ticker(fx).history(period='5d',auto_adjust=False)
                c=h['Close'].dropna();rate=n(c.iloc[-1]);qt=c.index[-1].timestamp()
                if not rate or rate<=0 or not 0<=now.timestamp()-qt<=5*86400:
                    item['adr_status']='匯率缺漏或過舊';continue
                lp=n(loc.get('price'));ap=n(item.get('price'));lqt=n(loc.get('quote_time'));aqt=n(item.get('quote_time'))
                if not lp or not ap or not lqt or not aqt or not all(0<=now.timestamp()-t<=5*86400 for t in (lqt,aqt)):continue
                factor=units/rate
                if abs(ap/(lp*factor)-1)>.35:
                    item['adr_status']='本地與美元股價換算差逾35%';continue
                item['adr_status']='本地股及匯率已核對'
                item['adr_reference']={'local':local,'currency':cur,'units_per_adr':units,'local_per_usd':rate,'fx_time':qt,'factor':factor,'source':source,'local_price':lp,'local_time':lqt}
            except Exception as e:
                item['adr_status']='本地股／匯率查詢失敗';print('ADR check incomplete',symbol,type(e).__name__)
    if not quotes_only:
        for symbol in ('SOFI','NU','BNDX','BND','BNDW','VGLT'):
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
    # If provider fund P/E is missing, calculate a separately labeled partial holding sample.
    # Reuse published quotes first; cap new lookups across all funds, never manufacture unknown exposures.
    if not quotes_only:
        extra_budget=18
        pe_cache={}
        for symbol,item in stocks.items():
            if item.get('profile')!='etf' or item.get('error'):continue
            fund=item.get('etf') or {}
            if fund.get('asset_kind')!='equity' or fund.get('pe'):continue
            sample=[];seen=set();weight=0
            for h in fund.get('holdings',[]):
                ticker=str(h.get('symbol') or '').strip().upper();w=n(h.get('weight_pct'))
                if not ticker or ticker in seen or w is None or not 0<w<=100 or weight+w>100.01:continue
                seen.add(ticker)
                z=stocks.get(ticker,{})
                v=n(z.get('metrics',{}).get('P/E')) if z.get('fund_stamp')==stamp and not z.get('error') and z.get('profile') in ('standard','financial') and not z.get('quality',{}).get('blocked') else None
                if not v or v<=0:
                    if ticker not in pe_cache and extra_budget>0 and all(c.isalnum() or c in '.-' for c in ticker) and len(ticker)<=15:
                        extra_budget-=1
                        info=safe(lambda:yf.Ticker(ticker).info,{}) or {}
                        qt=n(info.get('regularMarketTime'))
                        pe=n(info.get('trailingPE'))
                        pe_cache[ticker]=pe if info.get('quoteType')=='EQUITY' and pe and pe>0 and qt and 0<=now.timestamp()-qt<=5*86400 else None
                    v=pe_cache.get(ticker)
                if v and v>0:
                    weight+=w;sample.append({'symbol':ticker,'weight_pct':w,'pe':v})
            fund['holdings_pe_sample']={'fetched':stamp,'rows':sample,'coverage_pct':weight,'pe':weight/sum(z['weight_pct']/z['pe'] for z in sample) if weight>=50 and sample else None}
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
            item['summary']=composite({} if s in SCENARIO_ONLY else item['valuation_inputs'])
    hist=prior.get('history',{})
    notes=[]; alert_state=dict(prior.get('alert_state',{})) if prior.get('research_version')==VERSION else {}; alert_events=[]
    for s in watch:
        item=stocks[s]; p=n(item.get('price')); f=n(item.get('fcf_per_share'))
        if s in SCENARIO_ONLY:
            item['summary']=composite({})
            alert_state.pop(s,None)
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
    payload={'research_version':VERSION,'model':MODEL,'updated':stamp,'watch':primary,'catalog':list(catalog),'selection':selection,'screen_primary':SCREEN_PRIMARY,'screen_groups':SCREEN_GROUPS,'release':'5.6.1','stocks':stocks,'groups':groups,'history':hist,'failures':failures,'alerts':notes,'alert_state':alert_state,'alert_events':alert_events}
    PATH.write_text(json.dumps(clean(payload),ensure_ascii=False,allow_nan=False,separators=(',',':')))
    print('Updated',success,'of',len(symbols),'alerts:',notes)
if __name__=='__main__': main()

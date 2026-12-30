"""Dated official disclosures. Strict extraction, field-level cache, no invented values."""
import os, re, json, math, calendar
from datetime import date, datetime, timezone
from urllib.request import Request, urlopen
from html.parser import HTMLParser

SEC='https://www.sec.gov/Archives/edgar/data/'
VANGUARD='https://advisors.vanguard.com/investments/products/bndx/vanguard-total-international-bond-etf'
VANGUARD_FUNDS={'BNDX':VANGUARD,'BND':'https://advisors.vanguard.com/investments/products/bnd/vanguard-total-bond-market-etf','BNDW':'https://advisors.vanguard.com/investments/products/bndw/vanguard-total-world-bond-etf','VGLT':'https://advisors.vanguard.com/investments/products/vglt/vanguard-long-term-treasury-etf'}
SOFI=SEC+'1818874/000181887426000070/sofi-20260930.htm'
NUFS=SEC+'1691493/000129281426005272/nufs3q26_6k.htm'
NUPR=SEC+'1691493/000129281426005273/nupr3q26_6k.htm'
TODAY=lambda:datetime.now(timezone.utc).date()
def norm(s):return re.sub(r'\s+',' ',s.replace('–','-').replace('—','-').replace('’',"'")).strip()
def get(url):
    headers={'User-Agent':os.getenv('SEC_USER_AGENT','PortfolioLab (https://github.com/jason136917-cloud/stock-analysis)'),'Accept':'application/json,text/html,*/*'}
    with urlopen(Request(url,headers=headers),timeout=18) as r:
        return r.read(20_000_000).decode('utf-8','replace')
def valid_date(d):
    try:return date(1990,1,1)<=date.fromisoformat(d)<=TODAY()
    except (ValueError,TypeError):return False
def field(value,period,url,scope,unit='%',method='官方揭露'):
    if not valid_date(period) or not isinstance(value,(int,float)) or not math.isfinite(value):return None
    if unit=='%' and not -20<=value<=1000:return None
    return dict(value=value,as_of=period,url=url,scope=scope,unit=unit,method=method)
def pct(pattern,txt):
    m=re.search(pattern+r'\s*([0-9]+(?:\.\d+)?)\s*%',txt,re.I)
    return float(m[1]) if m else None
def amt(pattern,txt):
    m=re.search(pattern+r'\s*\$?\s*(-?[\d,]+(?:\.\d+)?)',txt,re.I)
    return float(m[1].replace(',','')) if m else None
def add(out,key,v,period,url,scope,unit='%',method='官方揭露'):
    x=field(v,period,url,scope,unit,method)
    if x is not None:out[key]=x
class Node:
    def __init__(self,tag=''):self.tag=tag;self.children=[]
    def get_text(self,sep=' ',strip=True):
        parts=[]
        for x in self.children:
            t=x.get_text(sep,strip) if isinstance(x,Node) else x
            if strip:t=t.strip()
            if t:parts.append(t)
        return sep.join(parts)
    def find_all(self,tag):
        out=[]
        for x in self.children:
            if isinstance(x,Node):
                if x.tag==tag:out.append(x)
                out.extend(x.find_all(tag))
        return out
class Parser(HTMLParser):
    def __init__(self):super().__init__(convert_charrefs=True);self.root=Node();self.stack=[self.root]
    def handle_starttag(self,tag,attrs):
        if tag in ('br','img','meta','link','hr','input','wbr','area','source','col'):return
        n=Node(tag);self.stack[-1].children.append(n);self.stack.append(n)
    def handle_startendtag(self,tag,attrs):pass
    def handle_endtag(self,tag):
        for i in range(len(self.stack)-1,0,-1):
            if self.stack[i].tag==tag:self.stack=self.stack[:i];break
    def handle_data(self,data):
        if not any(x.tag in ('script','style') for x in self.stack):self.stack[-1].children.append(data)
def soup(html):
    p=Parser();p.feed(html);return p.root
def plain(html):return norm(soup(html).get_text(' ',strip=True))
def parse_sofi(html,period,url):
    doc=soup(html);txt=norm(doc.get_text(' ',strip=True));out={}
    # Capital table has holding-company then bank rows. Require both named sections.
    for table in doc.find_all('table'):
        tabletxt=norm(table.get_text(' ',strip=True))
        if not all(k.lower() in tabletxt.lower() for k in ['SoFi Bank','CET1 risk-based capital','Total risk-based capital']):continue
        part='holding'
        for row in table.find_all('tr'):
            t=norm(row.get_text(' ',strip=True))
            if re.match(r'SoFi Bank\b',t,re.I):part='bank'
            for lab,key in [('CET1 risk-based capital','cet1'),('Total risk-based capital','car')]:
                if t.lower().startswith(lab.lower()):
                    v=pct(r'^'+re.escape(lab)+r'.{0,90}?',t)
                    if v is not None and 0<v<100:add(out,part+'_'+key,v,period,url,'SoFi Bank' if part=='bank' else 'SoFi Technologies 集團')
        if out:break
    # Quarter ratio (not annualized); SOFI may record FV loan losses outside provisions.
    d=date.fromisoformat(period); label=calendar.month_name[d.month]+' '+str(d.day)+', '+str(d.year); v=pct(r'For the three months ended '+re.escape(label)+r', the total net charge-off ratio was',txt)
    add(out,'nco',v,period,url,'集團；單季淨核銷 / 平均貸款，未年化')
    # Quarter NIM row; only table explicitly headed with three months and current year.
    for table in doc.find_all('table'):
        tt=norm(table.get_text(' ',strip=True))
        if 'Three Months Ended' not in tt or 'Net interest margin' not in tt or str(d.year) not in tt:continue
        for row in table.find_all('tr'):
            rt=norm(row.get_text(' ',strip=True))
            if rt.lower().startswith('net interest margin'):
                v=pct(r'^net interest margin(?:\s*\(\d+\))?',rt)
                if v is not None and v<30:add(out,'nim',v,period,url,'集團；季度淨利差')
                break
        if 'nim' in out:break
    # Fair-value delinquent loan amount is NOT gross NPL ratio. Use explicitly identified total row only.
    for table in doc.find_all('table'):
        t=norm(table.get_text(' ',strip=True))
        if 'Fair value of loans 90 days or more delinquent' not in t or 'Total' not in t:continue
        for row in table.find_all('tr'):
            r=norm(row.get_text(' ',strip=True))
            if r.startswith('Unpaid principal balance'):
                vs=re.findall(r'\$\s*([\d,]+)',r)
                if len(vs)>=3:add(out,'past_due_principal',float(vs[-1].replace(',',''))/1000,period,url,'公允價值衡量貸款 90+ 天逾期未償本金；非完整集團 NPL','USD m')
                break
        break
    
    return out
def parse_nu_fs(html,period,url):
    txt=plain(html);out={}
    start=re.search(r'Regulatory Capital Composition',txt,re.I)
    if not start:return out
    txt=txt[start.start():]
    br=re.search(r'a\) Nu Prudential Conglomerate in Brazil(.{0,16000}?)(?=b\) )',txt,re.I)
    if br:
        add(out,'brazil_cet1',pct(r'CET1 ratio',br[1]),period,url,'巴西監管合併集團')
        add(out,'brazil_car',pct(r'\bCAR',br[1]),period,url,'巴西監管合併集團')
    for key,pat in [('mexico_car',r'b\) (?:Nubank Mexico|Nu M[eé]xico)'),('colombia_car',r'c\) Nu Colombia')]:
        z=re.search(pat+r'(.{0,1800}?)(?=\d+\. SEGMENT INFORMATION|c\) Nu Colombia|$)',txt,re.I)
        if z:
            add(out,key,pct(r'Capital ratio of',z[1]),period,url,('墨西哥' if key.startswith('mexico') else '哥倫比亞')+'受監管子公司')
            add(out,key+'_min',pct(r'(?:above|exceeds) the',z[1]),period,url,('墨西哥' if key.startswith('mexico') else '哥倫比亞')+'當地申報最低要求')
    return out
def parse_nu_pr(html,period,url):
    t=plain(html);out={}
    for key,pat,scope in [
        ('npl15',r'(?:15-90-day NPL ratio was|NPL 15-90)','集團；全貸款餘額口徑'),
        ('npl90',r'(?:90\+ NPL ratio (?:rose |increased |declined |fell )?to|90\+ NPL ratio was|NPL 90\+)','集團；全貸款餘額口徑'),
        ('coverage',r'Coverage of 90\+ NPLs was','集團；90+ NPL 覆蓋率'),
        ('nim',r'net interest margin of','集團；管理口徑'),
        ('risk_nim',r'(?:Reported risk-adjusted NIM was|Risk Adjusted NIM)','集團；管理口徑，非剔除一次性項目'),
        ('roe',r'\bROE','集團；季度管理口徑')]:
        add(out,key,pct(pat,t),period,url,scope)
    # Managerial statement "Cost of Credit" in USD millions, retain amount rather than inventing comparable cost ratio.
    p=re.search(r'Managerial P&L \(in \$ millions\)(.{0,4000})',t,re.I)
    if p:
        v=amt(r'Cost of Credit',p[1])
        if v is not None:
            add(out,'credit_cost',abs(v),period,url,'集團；單季管理報表 Cost of Credit','USD m')
            loans=re.search(r'Total portfolio - credit card and loan \(in \$ billions\)\s*([\d.]+)\s+([\d.]+)',t,re.I)
            if loans:
                avg=(float(loans[1])+float(loans[2]))/2
                if avg>0:add(out,'credit_cost_est',abs(v)*4/(avg*1000)*100,period,url,'單季信用成本 × 4 / 期初期末貸款均值；非官方 Cost of Risk','%','自行估算')
    return out

def parse_vanguard(html,url=VANGUARD,symbol="BNDX"):
    """Only explicit label/value/date in a bounded section; no assumed as-of date."""
    t=plain(html);out={}
    if not re.search(r'\b'+re.escape(symbol)+r'\b',t,re.I):return out
    datepat=r'(\d{1,2}/\d{1,2}/\d{4}|[A-Za-z]{3,9} \d{1,2}, \d{4})'
    def parse_date(x):
        for f in ['%m/%d/%Y','%B %d, %Y','%b %d, %Y']:
            try:return datetime.strptime(x,f).date().isoformat()
            except ValueError:pass
    for key,label,unit in [('sec_yield','30.day SEC yield','%'),('duration','Average duration','years'),('ytm','Yield to maturity','%'),('maturity','Average effective maturity','years')]:
        m=re.search(label+r'\s*([\d.]+)\s*(?:%|YR|years?)\s*(?:[A-Za-z]\s+)?(?:as of|As of)\s*'+datepat,t,re.I)
        if m:
            d=parse_date(m[2]);v=float(m[1])
            if unit=='years' and not 0<v<=50:continue
            if unit=='%' and not -10<=v<=30:continue
            add(out,key,v,d,url,'Vanguard '+symbol,unit)
    block=re.search(r'Fundamentals\s+as of\s+'+datepat+r'(.{0,1200}?)(?:Weighted exposures|Distribution by credit quality|$)',t,re.I)
    if block and re.search(r'FUNDAMENTAL\s+'+re.escape(symbol)+r'\b',block[2],re.I):
        d=parse_date(block[1]);b=block[2]
        for key,lab,unit in [('ytm','Yield to maturity','%'),('duration','Average duration','years'),('maturity','Average effective maturity','years')]:
            m=re.search(lab+r'\s*([\d.]+)\s*\(?\s*(?:%|years?|YR)',b,re.I)
            if m:
                v=float(m[1])
                if (unit=='years' and 0<v<=50 or unit=='%' and -10<=v<=30) and (key not in out or (d and d>out[key]['as_of'])):add(out,key,v,d,url,'Vanguard '+symbol,unit)
    return out

def seeds(symbol):
    out={};p='2026-09-30'
    if symbol=='SOFI':
        for k,v,scope in [('holding_cet1',16.9,'SoFi Technologies 集團'),('holding_car',17,'SoFi Technologies 集團'),('bank_cet1',14.9,'SoFi Bank'),('bank_car',15,'SoFi Bank'),('nco',1.62,'集團；單季淨核銷 / 平均貸款，未年化')]:add(out,k,v,p,SOFI,scope)
        add(out,'past_due_principal',155.335,p,SOFI,'公允價值衡量貸款 90+ 天逾期未償本金；非完整集團 NPL','USD m')
    elif symbol=='NU':
        for k,v,scope in [('brazil_cet1',12.1,'巴西監管合併集團'),('brazil_car',15.7,'巴西監管合併集團'),('mexico_car',16.4,'墨西哥受監管子公司'),('colombia_car',17.3,'哥倫比亞受監管子公司'),('mexico_car_min',10.5,'墨西哥當地申報最低要求'),('colombia_car_min',10.5,'哥倫比亞當地申報最低要求')]:add(out,k,v,p,NUFS,scope)
        for k,v,scope in [('npl15',4.9,'集團；全貸款餘額口徑'),('npl90',7.3,'集團；全貸款餘額口徑'),('coverage',234,'集團；90+ NPL 覆蓋率'),('nim',22.5,'集團；管理口徑'),('risk_nim',12.1,'集團；管理口徑'),('roe',32,'集團；季度管理口徑')]:add(out,k,v,p,NUPR,scope)
        add(out,'credit_cost',1788.7,p,NUPR,'集團；單季管理報表 Cost of Credit','USD m')
        add(out,'credit_cost_est',1788.7*4/(40.5*1000)*100,p,NUPR,'單季信用成本 × 4 / 期初期末貸款均值；非官方 Cost of Risk','%','自行估算')
    elif symbol=='BNDX':
        for k,v,p,unit in [('duration',6.5,'2026-12-10','years'),('sec_yield',3.76,'2026-12-18','%'),('ytm',5.32,'2026-12-10','%'),('maturity',8.2,'2026-12-10','years')]:add(out,k,v,p,VANGUARD,'Vanguard '+symbol,unit)
    elif symbol in ('VGLT','BNDW','BND'):
        values={'VGLT':(13.4,5.31,21.7),'BNDW':(6.1,5.33,8.2),'BND':(5.7,5.33,8.2)}[symbol]
        for k,v,unit in zip(('duration','ytm','maturity'),values,('years','%','years')):
            add(out,k,v,'2026-12-10',VANGUARD_FUNDS[symbol],'Vanguard '+symbol,unit)
    if symbol in ('BND','BNDW','BNDX'):
        y,d,dur={'BND':(5.11,'2026-12-28',5.7),'BNDW':(4.41,'2026-11-30',6.1),'BNDX':(3.76,'2026-12-28',6.5)}[symbol]
        add(out,'sec_yield',y,d,VANGUARD_FUNDS[symbol],'Vanguard '+symbol)
        add(out,'duration',dur,'2026-11-30',VANGUARD_FUNDS[symbol],'Vanguard '+symbol,'years')
    return out

def filings(cik):
    obj=json.loads(get(f'https://data.sec.gov/submissions/CIK{cik:010d}.json'))['filings']['recent']
    return [dict(zip(('form','accession','file','period'),z)) for z in zip(obj['form'],obj['accessionNumber'],obj['primaryDocument'],obj['reportDate'])]
def sec_url(cik,f):return f"{SEC}{cik}/{f['accession'].replace('-','')}/{f['file']}"
def sec_pull(symbol):
    cik=1818874 if symbol=='SOFI' else 1691493
    fs=filings(cik);out={};matched=[]
    if symbol=='SOFI':
        matched=[(f,f['period'],parse_sofi) for f in fs if f['form'] in ('10-Q','10-K') and valid_date(f['period'])][:5]
    else:
        # NU publishes separate 6-K financials and earnings releases. Filename encodes fiscal quarter.
        for f in fs:
            if f['form']!='6-K':continue
            m=re.fullmatch(r'nu(fs|pr)([1-4])q(\d{2})_6k\.htm',f['file'],re.I)
            if not m:continue
            y=2000+int(m[3]);mo=int(m[2])*3
            p=date(y,mo,calendar.monthrange(y,mo)[1]).isoformat()
            if not valid_date(p):continue
            matched.append((f,p,parse_nu_fs if m[1].lower()=='fs' else parse_nu_pr))
            if len(matched)>=10:break
    results=[]
    for f,p,parser in matched:
        try:
            u=sec_url(cik,f);fields=parser(get(u),p,u)
            if fields:results.append(fields)
        except Exception as exc:print('official report skipped',symbol,p,type(exc).__name__)
    return results
def official_snapshot(symbol,previous=None,stamp=None):
    previous=previous or {};stamp=stamp or datetime.now(timezone.utc).isoformat()
    hist={}
    def merge(rows,replace=False):
        for k,f in rows.items():
            if not isinstance(f,dict) or not valid_date(f.get('as_of')) or not isinstance(f.get('value'),(int,float)):continue
            series=hist.setdefault(k,{})
            if replace or f['as_of'] not in series:series[f['as_of']]=f
    merge(seeds(symbol))
    if symbol=='SOFI':
        u=SEC+'1818874/000181887426000054/sofi-20260630.htm'
        merge({'nco':field(1.81,'2026-06-30',u,'集團；單季淨核銷 / 平均貸款，未年化')})
    if symbol=='NU':
        merge({'npl90':field(6.9,'2026-06-30',NUPR,'集團；全貸款餘額口徑'),'npl15':field(4.8,'2026-06-30',NUPR,'集團；全貸款餘額口徑')})
    for k,series in previous.get('history',{}).items():
        for f in series:merge({k:f},True)
    merge(previous.get('fields',{}),True)
    try:
        found=[parse_vanguard(get(VANGUARD_FUNDS[symbol]),VANGUARD_FUNDS[symbol],symbol)] if symbol in VANGUARD_FUNDS else sec_pull(symbol)
    except Exception as exc:
        print('official source unavailable',symbol,type(exc).__name__);found=[]
    confirmed=set()
    for fs in found:
        merge(fs,True)
        confirmed.update((k,f['as_of']) for k,f in fs.items())
    history={k:[f for _,f in sorted(series.items())][-24:] for k,series in hist.items()}
    fields={k:{**series[-1],'status':'verified' if (k,series[-1]['as_of']) in confirmed else 'cached'} for k,series in history.items() if series}
    return {'fields':fields,'history':history,'checked_at':stamp,'status':'verified' if any(f['status']=='verified' for f in fields.values()) else 'cached'}

def bank_rating(symbol,snapshot,metrics):
    """Own-company trends + explicit absolute anchors; never cross-rank different NPL scopes."""
    def current(k):
        f=snapshot.get('fields',{}).get(k,{})
        return f.get('value') if valid_date(f.get('as_of')) and (TODAY()-date.fromisoformat(f['as_of'])).days<=150 else None
    def score(v,bad,good):
        if not isinstance(v,(int,float)) or not math.isfinite(v):return None
        return round(max(0,min(100,100*(v-bad)/(good-bad))),1)
    def trend(k,lower=True):
        f=snapshot.get('fields',{}).get(k,{});v=current(k)
        old=[x for x in snapshot.get('history',{}).get(k,[]) if x['as_of']<f.get('as_of','') and x.get('scope')==f.get('scope') and 65<=(date.fromisoformat(f['as_of'])-date.fromisoformat(x['as_of'])).days<=115]
        if v is None or not old:return None
        d=v-old[-1]['value'];return score(d,2 if lower else -2,-2 if lower else 2)
    m=metrics
    def positive_metric(k):v=m.get(k);return v if isinstance(v,(int,float)) and v>0 else None
    factors={
      '價值':(25,[score(positive_metric('P/B'),5,.7),score(positive_metric('Forward PE'),35,8)]),
      '獲利':(25,[score(m.get('ROE%'),0,25),score(current('risk_nim') if symbol=='NU' else current('nim'),0,12 if symbol=='NU' else 6)]),
      '成長':(20,[score(m.get('營收YoY%'),-10,35),score(m.get('EPS YoY%'),-20,35)]),
      '安全性':(20,[score(current('brazil_cet1' if symbol=='NU' else 'holding_cet1'),7,18),trend('npl90' if symbol=='NU' else 'nco')]),
      '動能':(10,[score(m.get('6M%'),-25,35),score(m.get('EPS預估變動30D%'),-10,10)])}
    rows={};weighted=0;weight=0;coverage=0
    for k,(w,vals) in factors.items():
        good=[v for v in vals if v is not None];cov=len(good)/len(vals);coverage+=w*cov
        rows[k]={'weight':w,'score':round(sum(good)/len(good),1) if good else None,'coverage':round(cov*100)}
        if good:weighted+=sum(good)/len(good)*w*cov;weight+=w*cov
    return {'factors':rows,'score':round(weighted/weight,1) if coverage>=70 and all(v['score'] is not None for v in rows.values()) else None,'coverage':round(coverage,1),'model':'銀行自訂 5.0 (非 SA)'}

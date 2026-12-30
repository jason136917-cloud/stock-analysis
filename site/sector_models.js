'use strict';
// Research scenarios only, never qualified alerts. Inputs from published snapshots or explicit user assumptions.
const SECTORKEY='portfolio-lab-sector-assumptions-v53';
let sectorSettings={};
function sectorInit(){try{sectorSettings=sectorValidate(JSON.parse(localStorage.getItem(SECTORKEY)||'{}'))}catch{}}
const SECTOR_PRESETS={
 RKLB:{g:30,m:5,dil:6},ASTS:{g:40,m:5,dil:10},LUNR:{g:20,m:3,dil:7},
 SPCX:{g:20,m:5,dil:4},ANT:{g:35,m:5,dil:8},CRWV:{g:25,m:3,dil:8},NBIS:{g:30,m:3,dil:8},BE:{g:15,m:2,dil:5},BA:{g:8,m:1,dil:3},OSCR:{g:10,m:.5,dil:4},AMZN:{g:10,m:2.5,dil:1},CRCL:{g:15,m:3,dil:4}
};
function sectorValidate(o){
 if(!o||typeof o!=='object'||Array.isArray(o))throw Error('invalid sector settings');
 let result={};for(const [s,v] of Object.entries(o)){
 if(!/^[A-Z0-9^][A-Z0-9.^=-]{0,19}$/.test(s)||!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid sector settings');
 const limits={g:[-30,100],m:[.1,30],dil:[0,30],target:[0,1e6],margin:[-30,50],supply:[0,1e6],yield:[0,15],retained:[0,100],other:[0,1e6],opex:[0,1e6],aws:[0,1e6],ads:[0,1e6],retail:[0,1e6],cashRate:[-10,25],pe:[1,100],duration:[.01,50],btc:[0,21000000],btcPrice:[1,10000000],senior:[0,1e6],cash:[0,1e6],shareM:[.001,100000],pb:[.1,10]};
 let clean={};for(const [k,z] of Object.entries(v)){if(!limits[k]||!finiteIn(z,...limits[k]))throw Error('invalid sector assumption');clean[k]=z}result[s]=clean;
 }return result;
}
const SCENARIO_ONLY=new Set(["MU", "SKHY", "XOM", "TSN", "CRCL", "RKLB", "ASTS", "LUNR", "SPCX", "ANT", "CRWV", "NBIS", "BE", "MSTR", "BRK-B", "BA", "OSCR"]);
function ssNum(x){return num(x)&&Number.isFinite(x)}
function ssMedian(z){let a=z.filter(ssNum).sort((a,b)=>a-b);return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2:null}
function ssResult(name,values,detail,extra={}){
 if(!Array.isArray(values)||values.length!==3||!values.every(v=>ssNum(v)&&v>=0)||values[1]<=0||values[0]>values[1]||values[1]>values[2])return null;
 return {name,values,detail,...extra};
}
function ssStockReady(x){
 // Standard and financial profiles both require actual dated filings and matching statement currency.
 let filing=Date.parse(x?.filing||x?.annual_data?.rows?.[0]?.date);return scenarioReady(x)&&x.valuation_eligible===true&&num(filing)&&Date.now()-filing>=-864e5&&Date.now()-filing<=460*864e5&&positiveNumber(x.shares);
}
function ssRevenue(x){
 if(positiveNumber(x.revenue_ttm))return {v:x.revenue_ttm,basis:'TTM 營收'};
 const row=x.annual_data?.rows?.[0],d=Date.parse(row?.date);
 return positiveNumber(row?.revenue)&&num(d)&&Date.now()-d>=0&&Date.now()-d<=460*864e5&&x.annual_data?.currency===x.currency?{v:row.revenue,basis:'最近年度營收 '+row.date}:null;
}
function cycleModel(x,opts){
 const rows=(x.annual_data?.rows||[]).filter(r=>positiveNumber(r.revenue)&&ssNum(r.net_income)&&num(Date.parse(r.date))).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
 const recent=rows.slice(0,5),span=recent.length>1?(Date.parse(recent[0].date)-Date.parse(recent.at(-1).date))/864e5:0;
 const margins=recent.map(r=>r.net_income/r.revenue),margin=ssMedian(margins),rev=ssRevenue(x),book=x.book;
 let result=null;
 if(recent.length>=3&&span>=700&&positiveNumber(margin)&&rev&&x.annual_data?.currency===x.currency){
  const anchor=Math.min(rev.v,ssMedian(recent.slice(0,3).map(r=>r.revenue))),norm=anchor*margin/x.shares,pe=opts.pe??15;
  result=ssResult('週期正常化 EPS × P/E',[norm*.75*pe*.75,norm*pe,norm*1.25*pe*1.25],'近 '+recent.length+' 年淨利率中位數（含虧損年度） '+fmt(margin*100)+'%；營收基準取近期營收與近三年中位數較低者；正常化 EPS '+fmt(norm)+'；P/E 中值 '+fmt(pe)+' 倍為自訂研究假設，非產業公允倍數。', {secondary:positiveNumber(book)?'P/B 情境（1.5 / 2.5 / 4 倍）：'+[1.5,2.5,4].map(m=>fmt(book*m)).join(' / '):''});
 }else if(positiveNumber(book))result=ssResult('週期 P/B 壓力情境',[book*1.5,book*2.5,book*4],'有效年度淨利率不足或正常化淨利非正；以報告每股帳面價值 '+fmt(book)+' × 假設 1.5 / 2.5 / 4 倍。非歷史均值。');
 return result;
}
function growthCashScenario(x,a,o,baseRev,rev,dil){
 const fcf=x.health?.metrics?.['TTM FCF'],sbc=x.sbc_ttm;
 if(!rev||!num(fcf)||!num(sbc)||sbc<0||!positiveNumber(x.shares)||!positiveNumber(baseRev))return '';
 const initial=(fcf-sbc)/rev.v;if(!num(initial)||initial< -3||initial>1)return '';
 const m=(o.margin??12)/100,r=a.r/100,t=a.tg/100;
 const values=[-.08,0,.08].map((offset,i)=>{
  const rate=Math.max(t+.025,r+[.03,0,-.015][i]),end=m+offset;if(end<=0)return null;
  let pv=0,flow=0;for(let y=1;y<=5;y++){const rv=rev.v*(baseRev*[.55,1,1.65][i]/rev.v)**(y/5),margin=initial+(end-initial)*y/5;
   flow=rv*margin/(x.shares*(1+dil/100)**y);pv+=flow/(1+rate)**y}
  return Math.max(0,pv+flow*(1+t)/(rate-t)/(1+rate)**5)
 });
 return '獨立現金流改善壓力試算：'+values.map(v=>num(v)?fmt(v):'—').join(' / ')+'（假設五年後扣股票薪酬之股權現金流率 '+fmt(m*100)+'% ±8pp，稀釋於第五年後停止；融資、資本支出與終值高度不確定；不與營收倍數平均）。';
}
function salesModel(x,a,o){
 const p=SECTOR_PRESETS[x.ticker]||{g:10,m:2,dil:5},rev=ssRevenue(x);
 // For stablecoin business, consolidated sales include gross reserve income, not comparable to net revenue; use earnings-margin approach separately.
 if(!rev&&!positiveNumber(o.target))return null;
 if(!ssNum(x.net_debt))return null;
 const g=o.g??p.g,m=o.m??p.m,dil=o.dil??p.dil,r=a.r/100;
 const baseRev=positiveNumber(o.target)?o.target*1e6:rev.v*(1+g/100)**5;
 const exitPrices=[];const vals=[.55,1,1.65].map((f,i)=>{
  const exitRev=baseRev*f,mult=m*[.6,1,1.4][i],dr=[Math.min(.65,r+.04),r,Math.max(.06,r-.02)][i],shares=x.shares*(1+[dil+4,dil,Math.max(0,dil-3)][i]/100)**5;
  const exit=Math.max(0,exitRev*mult-x.net_debt)/shares;exitPrices.push(exit);return exit/(1+dr)**5
 });
 return ssResult('五年營收 × EV/Sales 折現',vals,(positiveNumber(o.target)?'第5年營收自訂 '+fmt(o.target)+' 百萬':'以 '+rev.basis+' '+fmt(rev.v/1e6)+' 百萬、年成長 '+fmt(g)+'% 推算第5年營收')+'。期末 EV/Sales 中值 '+fmt(m)+'x，年稀釋 '+fmt(dil)+'%、股權折現率 '+fmt(a.r)+'%；假設淨負債不變，未另加中間股東現金流。不是 DCF 或預測；高資本需求、募資與技術里程碑可使結果偏離。',{baseRev,exitPrices,secondary:growthCashScenario(x,a,o,baseRev,rev,dil)});
}
function circleModel(x,a,o){
 // Use explicit user reserve assumptions if ALL supplied. Do not treat customer reserves as company cash or debt.
 const complete=['supply','yield','retained','other','opex'].every(k=>num(o[k]))&&positiveNumber(o.supply),rev=ssRevenue(x);
 const pe=o.pe??18,margin=o.margin??12,g=o.g??15,dil=o.dil??4;
 if(!complete&&!rev)return null;
 const gross=complete?o.supply*1e6*o.yield/100:null,profit=complete?((gross*o.retained/100+o.other*1e6-o.opex*1e6)*.75):rev.v*margin/100;
 if(!positiveNumber(profit))return null;
 const v=complete?[-1,0,1].map((k,i)=>{
  const reserve=o.supply*1e6*[.75,1,1.25][i]*Math.max(0,o.yield+k)/100;
  const earnings=Math.max(0,(reserve*o.retained/100+o.other*1e6-o.opex*1e6)*.75);
  return earnings*pe*[.7,1,1.3][i]/x.shares;
 }):[.5,1,1.5].map((k,i)=>profit*k*pe*[.7,1,1.3][i]/x.shares);
 return ssResult(complete?'穩定幣儲備收益敏感度':'CRCL 營收／淨利率情境',v,complete?'自行輸入的平均流通量 × 儲備收益率 × 留存分潤比例 + 其他營收 − 營業費用；假設稅率25%、流通量 ±25%、收益率 ±1pp、P/E 中值 '+pe+'×；不含客戶儲備資產作企業現金。':'以 '+rev.basis+' 為基礎，假設稅後淨利率 '+margin+'%、P/E '+pe+'×；尚未取得可驗證 USDC 流通量、儲備收益率及分潤，不能當成完整穩定幣模型。可自行輸入財報資料啟用。',{secondary:''});
}
function amazonSotp(x,o){
 if(!['aws','ads','retail'].every(k=>positiveNumber(o[k]))||!ssNum(x.net_debt))return null;
 // User provides non-overlapping trailing revenue; retail excludes AWS & advertising.
 const total=(o.aws+o.ads+o.retail)*1e6,rev=ssRevenue(x);
 if(rev&&Math.abs(total/rev.v-1)>.15)return null;
 return ssResult('AMZN 三分部 EV/Sales 情境',[0,1,2].map(i=>Math.max(0,(o.aws*[4,6,8][i]+o.ads*[3,5,7][i]+o.retail*[.25,.5,.8][i])*1e6-x.net_debt)/x.shares),'手動填入同一期間且不重複之 AWS、廣告、其餘營收（百萬）。假設 AWS 4/6/8×、廣告 3/5/7×、其餘 0.25/0.5/0.8×，扣淨負債；非市場同業倍數。');
}
function bankScenario(x,a,o){
 const book=x.book,roe=num(a.roe)?a.roe/100:x.roe;
 if(!positiveNumber(book)||!positiveNumber(roe)||roe>.5)return null;
 const g=a.tg/100,r=a.r/100;
 const vals=[-.04,0,.04].map((j,i)=>book*Math.max(0,roe+j-g)/Math.max(.02,r+[.025,0,-.015][i]-g));
 return ssResult('銀行 ROE／P/B 情境',vals,'報告每股帳面價值 '+fmt(book)+'，ROE '+fmt(roe*100)+'%；穩定成長 P/B=(ROE−g)/(r−g)，悲觀／樂觀 ROE ±4pp；信用成本、資本規範尚須另行核對。');
}
function sectorScenario(x,a){
 if(!x||!validSettings(a))return null;
 if(x.ticker==='ANT')return antIPOScenario(x,a,sectorSettings.ANT||{});
 if(x.ticker==='MSTR')return treasuryScenario(x,sectorSettings[x.ticker]||{});
 if(x.adr_reference&&(!x.valuation_eligible||['SKHY','ASML','TSM','NVO'].includes(x.ticker))){const z=adrScenario(x,sectorSettings[x.ticker]||{});if(z)return z;}
 if(!ssStockReady(x))return null;
 const o=sectorSettings[x.ticker]||{};
 if(['MU','SKHY','XOM','TSN'].includes(x.ticker))return cycleModel(x,{...o,pe:o.pe??({XOM:12,TSN:14}[x.ticker]||15)});
 if(x.ticker==='BRK-B')return bookScenario(x,o);
 if(x.ticker==='OSCR')return insuranceScenario(x,o);
 if(x.ticker==='CRCL')return circleModel(x,a,o);
 if(x.ticker==='AMZN')return amazonSotp(x,o)||salesModel(x,a,o);
 if(['RKLB','ASTS','LUNR','SPCX','ANT','CRWV','NBIS','BE','BA'].includes(x.ticker))return salesModel(x,a,o);
 if(x.bank&&x.profile==='financial')return bankScenario(x,a,o);
 if(x.profile==='standard'&&!positiveNumber(x.eps))return salesModel(x,a,o);
 return null;
}
function ssETFPE(x){
 const f=x.etf||{};
 if(positiveNumber(f.pe))return {pe:f.pe,basis:f.pe_source||'供應商基金 P/E',coverage:100};
 const sample=f.holdings_pe_sample; if(positiveNumber(sample?.pe)&&sample.coverage_pct>=50&&sample.coverage_pct<=100.01&&Date.now()-Date.parse(sample.fetched)>=-3600e3&&Date.now()-Date.parse(sample.fetched)<=14*864e5)return {pe:sample.pe,basis:'Yahoo 成分股正盈餘樣本調和 P/E（非整體基金）',coverage:sample.coverage_pct};
 // Same reported holding weights; no extrapolation from less than 50% of holdings; all included earnings positive.
 const hold=f.holdings||[],seen=new Set;let cov=0,y=0;
 for(const h of hold){
  const s=String(h.symbol||'').trim().toUpperCase(),z=data.stocks?.[s],w=h.weight_pct;
  if(seen.has(s)||!positiveNumber(w)||w>100||!freshStock(z)||!positiveNumber(z.metrics?.['P/E']))continue;
  seen.add(s);cov+=w;y+=w/z.metrics['P/E'];
 }
 return cov>=50&&cov<=100.1&&y>0?{pe:cov/y,basis:'已覆蓋正盈餘成分股調和 P/E（非基金整體）',coverage:cov}:null;
}
function ssETF(x,a){
 if(!isETF(x)||!freshStock(x))return null;
 const f=x.etf||{},o=sectorSettings[x.ticker]||{},kind=assetKind(x),anchor=positiveNumber(x.price)?x.price:null;
 if(!anchor)return null;
 if(isCryptoFund(x)){const fee=f.expense_pct;return ssResult('比特幣價格壓力情境',[.6,1,1.4].map(k=>anchor*k*(num(fee)&&fee>=0&&fee<=5?1-fee/100:1)),'BTC 變動 −40 / 0 / +40%；'+(num(fee)&&fee>=0&&fee<=5?'以已知費用率簡化扣費':'費用缺值，未扣費')+'，非合理價或預測。',{period:'一年價格壓力'});}
 if(x.ticker==='BOXX'){
  const h=f.history?.returns?.['3M'],r=h?.value_pct,days=(Date.parse(h?.to)-Date.parse(h?.from))/864e5;
  const historical=num(r)&&r>-20&&r<20&&days>=80&&days<=100?(Math.pow(1+r/100,365/days)-1)*100:null;
  const rate=num(o.cashRate)?o.cashRate:historical;
  if(!num(rate))return null;
  return ssResult('BOXX 一年報酬假設',[rate-1,rate,rate+1].map(v=>anchor*(1+v/100)),(num(o.cashRate)?'自行輸入扣費後年化價格報酬':'近3月調整後價格總報酬年化 '+fmt(rate)+'%（歷史外推，不是現行隱含利率）')+'；假設 ±1pp。Box spread 選擇權策略，非債券 DCF；若有配息，歷史總報酬不能直接作價格預測，僅為期末等值試算。',{period:'一年期末等值',ref:null});
 }
 if(kind==='bond'){
  const b=bondInputs(x),dur=num(o.duration)?o.duration:b.duration;
  if(!positiveNumber(dur)||dur>=50)return null;
  return ssResult('債券利率壓力情境',[100,0,-100].map(bp=>anchor*(1-dur*bp/10000)),'現價為錨，存續期間 '+fmt(dur)+' 年；殖利率 +100 / 0 / −100bp（不含配息及避險成本）。不是內在價值或到期總報酬。',{period:'即期價格壓力',ref:null});
 }
 if(kind==='gold'){
  const fee=goldFee(x).fee;
  return ssResult('黃金價格壓力情境',[-20,0,20].map(v=>anchor*(1+v/100)*(num(fee)?1-fee/100:1)),'金價 −20 / 0 / +20% 假設；'+(num(fee)?'扣一年費用率 '+fmt(fee)+'%':'缺費用率，未扣費')+'；黃金無企業現金流，不是公允價。',{period:'一年價格壓力',ref:null});
 }
 const info=ssETFPE(x),p=info?.pe;
 if(!positiveNumber(p)||!positiveNumber(x.fund_price))return null;
 const exact=positiveNumber(f.pe), historic=(f.pe_history||[]).filter(v=>positiveNumber(v.pe)&&num(Date.parse(v.date))).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 const hs=exact&&historic.length>=20&&Date.parse(historic.at(-1).date)-Date.parse(historic[0].date)>=90*864e5?ssMedian(historic.map(v=>v.pe)):null;
 const manual=etfSettings[x.ticker]?.targetPE, defaults={QQQ:25,QQQM:25,VOO:20,SPY:20,SMH:23,DRAM:15,SOXX:23,VTI:20};
 const ref=positiveNumber(manual)&&manual<=200?manual:hs??defaults[x.ticker]??20;
 const source=positiveNumber(manual)&&manual<=200?'自訂倍數':hs?'已累積基金 P/E 中位數':'固定研究假設（非歷史中位／預測）';
 return ssResult('ETF 盈餘殖利率／倍數情境',[.8,1,1.2].map(k=>x.fund_price/p*ref*k),'當期 P/E '+fmt(p)+'×；'+info.basis+'，'+fmt(info.coverage)+'%'+(exact?'（供應商整體欄位）':'（有效成分權重）')+'。參考 P/E '+fmt(ref)+'×：'+source+'；固定盈餘，倍數 ±20%。'+(!exact?'由局部成分推估並外推至基金，信度低。':''),{ref,from:source,period:'估值倍數情境',count:historic.length});
}
function sectorDisplay(x,c,a){
 const s=isETF(x)?ssETF(x,a):sectorScenario(x,a);
 if(!s)return null;
 return {...s,fair:s.values[1],buy:s.values[0],sell:s.values[2],low:s.values[0],high:s.values[2],scenarioOnly:true,models:c?.models||[]};
}
function sectorView(s,x,a){
 const box=$('sector-panel');if(!box)return;
 if(!x){box.hidden=true;box.innerHTML='';return}
 const isFund=isETF(x),o=sectorSettings[s]||{},v=sectorDisplay(x,null,a),fields=[];
 const field=(k,label,min,max,step='.1',placeholder='選填')=>fields.push('<label>'+esc(label)+'<input data-sector-key="'+k+'" type="number" min="'+min+'" max="'+max+'" step="'+step+'" value="'+esc(o[k]??'')+'" placeholder="'+esc(placeholder)+'"></label>');
 if(['MU','SKHY','XOM','TSN'].includes(s))field('pe','週期中值 P/E（倍）',1,100,.1,({XOM:12,TSN:14}[s]||15));
 else if(x.adr_reference&&!x.valuation_eligible)field('pe','ADR 本地股 P/E 中值（倍）',1,100,.1);
 else if(s==='OSCR'){field('margin','正常化淨利率 %',0,20,.1,3);field('pe','中性 P/E',1,100,.1,15)}
 else if(s==='BRK-B')field('pb','帳面價值倍數（中性 P/B）',.1,10,.1,1.5);
 else if(s==='MSTR'){field('btc','持有 BTC 數量',0,21000000,1);field('btcPrice','BTC 參考價格（美元）',1,10000000,1);field('senior','總負債及優先股請求權（百萬美元，勿重複）',0,1e6,1);field('cash','非 BTC 現金（百萬美元）',0,1e6,1);field('shareM','完全稀釋普通股數（百萬股）',.001,100000,.001)}
 else if(s==='CRCL'){field('margin','替代模型淨利率 %',-30,50,.1,12);field('pe','P/E 中值',1,100,.1,18);field('supply','平均流通量（百萬美元）',0,1e6,1);field('yield','儲備收益率 %',0,15,.01);field('retained','扣分潤後保留比例 %',0,100,.1);field('other','其他全年營收（百萬）',0,1e6,1);field('opex','全年營業費用（百萬）',0,1e6,1)}
 else if(isFund){if(s==='BOXX')field('cashRate','一年扣費後報酬 %',-10,25,.01);else if(assetKind(x)==='bond')field('duration','存續期間（年）',.01,50,.01)}
 else if(!x.bank&&(SECTOR_PRESETS[s]||x.profile==='standard'&&!positiveNumber(x.eps))){
  const p=SECTOR_PRESETS[s]||{g:10,m:2,dil:5};field('g','前五年營收年成長 %',-30,100,.1,p.g);field('m',s==='ANT'?'期末 P/S（倍）':'期末 EV/Sales（倍）',.1,30,.1,p.m);field('dil','每年股數稀釋 %',0,30,.1,p.dil);if(s!=='ANT')field('margin','第5年股權現金流率 %（額外試算）',-30,50,.1,12);field('target','第5年營收（百萬，覆蓋成長假設）',0,1e6,1);
  if(s==='AMZN'){field('aws','AWS 營收（百萬）',0,1e6,1);field('ads','廣告營收（百萬）',0,1e6,1);field('retail','其餘不重複營收（百萬）',0,1e6,1)}
 }
 const relevant=isFund||!!v||fields.length||x.bank;
 box.hidden=!relevant;if(!relevant){box.innerHTML='';return}
 box.innerHTML='<h3>產業專屬估值／情境</h3>'+(v?'<p><b>'+esc(v.name)+'</b></p><div class="grid">'+['悲觀','中性','樂觀'].map((n,i)=>tile(n,fmt(v.values[i])+' '+(x.currency||''))).join('')+'</div><p>'+esc(v.detail)+'</p>'+(v.prospectus?'<p><a href="'+esc(v.source)+'" target="_blank" rel="noopener">IPO 官方招股書</a> · <a href="https://www.anthropic.com/news/ipo-close" target="_blank" rel="noopener">IPO 完成公告</a></p>':'')+(v.secondary?'<p class="hint">'+esc(v.secondary)+'</p>':''):'<p class="hint">缺少可驗證模型輸入。跨幣別 ADR 需本地股、匯率及換算口徑有效；請核對財報期間、交易幣別、股數、營收／淨負債，或 ETF 基金 P/E、存續期間等資料。沒有資料不以現價充當合理價。</p>')+(fields.length?'<details><summary>調整專屬情境假設</summary><div class="inputs">'+fields.join('')+'</div><button id="sector-save">儲存情境</button> <button id="sector-reset" class="secondary">恢復預設</button></details>':'')+'<p class="hint">專屬情境不等於正式買賣價格，亦不觸發模型價格提醒。</p>';
 if(fields.length){
  $('sector-save').onclick=()=>{try{const v={};box.querySelectorAll('[data-sector-key]').forEach(e=>{if(e.value!=='')v[e.dataset.sectorKey]=Number(e.value)});sectorSettings=sectorValidate({...sectorSettings,[s]:v});localStorage.setItem(SECTORKEY,JSON.stringify(sectorSettings));refreshViews(s)}catch{alert('請檢查數值範圍；設定未保存')}};
  $('sector-reset').onclick=()=>{delete sectorSettings[s];localStorage.setItem(SECTORKEY,JSON.stringify(sectorSettings));refreshViews(s)};
 }
}
function exposureView(){
 const el=$('sector-exposure');if(!el)return;
 const totals={};for(const s of list().filter(isHeld)){const x=data.stocks[s],h=holdings[s];if(!quoteReady(x))continue;const c=x.currency;if(!c)continue;const g=totals[c]??={total:0,covered:0,assets:{}};const val=h.qty*x.price;g.total+=val;
  if(!isETF(x)){g.assets[s]=(g.assets[s]||0)+val;g.covered+=val;continue}
  if(!freshStock(x)||assetKind(x)||isCryptoFund(x))continue;
  const rows=x.etf?.holdings||[],seen=new Set;let cum=0;
  for(const r of rows){const name=String(r.symbol||'').trim().toUpperCase(),w=r.weight_pct;if(!name||seen.has(name)||!positiveNumber(w)||w>100||cum+w>100.01)continue;seen.add(name);cum+=w;const v=val*w/100;g.assets[name]=(g.assets[name]||0)+v;g.covered+=v}
 }
 el.innerHTML=Object.entries(totals).map(([c,g])=>'<h3>'+esc(c)+' · 已有有效報價部位</h3><p>可識別曝險 '+fmt(g.covered/g.total*100)+'%（包含直接持股與 ETF 已知成分）</p><div class="checks">'+Object.entries(g.assets).sort((a,b)=>b[1]-a[1]).slice(0,10).map(([k,v])=>'<div><b>'+esc(k)+'</b><span>'+fmt(v/g.total*100)+'%</span></div>').join('')+'</div>').join('')||'<p class="hint">輸入股數後顯示持股與 ETF 重複曝險。</p>';
}

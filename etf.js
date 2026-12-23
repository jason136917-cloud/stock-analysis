'use strict';
function compatibleVersion(v){return ['4.7','4.8','4.9','5.0'].includes(v)}
const ETFKEY='portfolio-lab-etf-assumptions-v48';
let etfSettings={};
try{const o=JSON.parse(localStorage.getItem(ETFKEY)||'{}');if(o&&typeof o==='object')etfSettings=o}catch{}
function isETF(x){return x?.profile==='etf'}
function etfAssumption(x){let a=etfSettings[x?.ticker];return a&&[a.bear,a.base,a.bull].every(v=>num(v)&&v>=-95&&v<=100)&&a.bear<=a.base&&a.base<=a.bull?a:null}
function etfScenario(x,years){
 if(!isETF(x)||!freshStock(x)||!etfAssumption(x))return null;
 let a=etfAssumption(x),out={kind:'ETF 自訂年化情境（不含配息）',fallback:true,growth:null,pe:null};
 for(let k of ['bear','base','bull']){let m=(1+a[k]/100)**years;out[k]={target:x.price*m,multiple:m,cagr:a[k]}}
 return out;
}
function etfValuation(x,a){
 if(assetKind(x))return null;
 let f=x?.etf||{},h=(f.pe_history||[]).filter(v=>positiveNumber(v.pe)&&num(Date.parse(v.date))).sort((a,b)=>a.date.localeCompare(b.date));
 if(!freshStock(x)||!positiveNumber(f.pe)||!positiveNumber(x.fund_price))return null;
 let custom=etfSettings[x.ticker]?.targetPE,ref=null,from='';
 if(positiveNumber(custom)&&custom>=1&&custom<=200){ref=custom;from='自訂目標 P/E'}
 else if(h.length>=20&&Date.parse(h.at(-1).date)-Date.parse(h[0].date)>=90*864e5){let z=h.map(v=>v.pe).sort((a,b)=>a-b);ref=(z[Math.floor((z.length-1)/2)]+z[Math.ceil((z.length-1)/2)])/2;from='已累積基金 P/E 中位數'}
 if(!positiveNumber(ref))return null;
 let fair=x.fund_price*ref/f.pe;
 return {fair,low:fair*(1-a.mos/100),high:fair*(1+a.premium/100),from,ref,count:h.length};
}
function etfOverlap(a,b){
 const aa=a?.etf?.holdings||[],bb=b?.etf?.holdings||[];
 if(!aa.length||!bb.length)return null;
 const map=new Map;for(const r of aa){if(r.symbol&&num(r.weight_pct))map.set(r.symbol.trim().toUpperCase(),r.weight_pct)}
 let sum=0,names=[];for(const r of bb){const k=r.symbol?.trim().toUpperCase();if(map.has(k)&&num(r.weight_pct)){sum+=Math.min(map.get(k),r.weight_pct);names.push(k)}}
 return {sum,names};
}
function samePeriodReturn(a,b,days=90){
 // common start/end trading dates; comparable returns on exactly same dates
 let bm=new Map((b?.adjusted_history||[]).filter(z=>positiveNumber(z[1]))),common=(a?.adjusted_history||[]).filter(z=>positiveNumber(z[1])&&bm.has(z[0])).sort((x,y)=>x[0].localeCompare(y[0]));
 if(common.length<2)return null;
 let end=common.at(-1),target=Date.parse(end[0])-days*864e5,st=common.filter(z=>Date.parse(z[0])<=target).at(-1);
 if(!st||target-Date.parse(st[0])>7*864e5)return null;
 return {a:(end[1]/st[1]-1)*100,b:(bm.get(end[0])/bm.get(st[0])-1)*100,from:st[0],to:end[0]};
}
function etfView(s,x,a){
 if(assetKind(x)){specialAssetView(s,x);return}
 let f=x.etf||{},h=f.history||{},cur=x.currency||'',pct=v=>num(v)?fmt(v)+'%':'—',money=v=>num(v)?fmt(v)+' '+cur:'—';
 const v=etfValuation(x,a),sc=etfScenario(x,5),navDiff=positiveNumber(f.nav)&&positiveNumber(x.fund_price)?(x.fund_price/f.nav-1)*100:null;
 $('summary').innerHTML='<div class="summary-heading"><h2>'+esc(x.name||s)+'</h2><span class="signal '+(quoteReady(x)?'neutral':'uncertain')+'">'+(quoteReady(x)?'ETF 專屬分析':'報價待更新')+'</span></div><div class="price-grid">'+tile('目前股價',money(x.price))+tile('基金淨值 NAV',money(f.nav))+tile('基金組合 P/E',fmt(f.pe))+tile('年費用率',pct(f.expense_pct))+'</div><p class="hint">行情 '+date(num(x.quote_time)?x.quote_time*1000:x.quote_stamp)+'｜'+esc(x.quote_source||'')+'｜基金資料抓取 '+date(f.fetched)+'；NAV / 持倉實際基準日期由資料源提供時才可核對。</p>';
 let ret=h.returns||{},hold=f.holdings||[],secs=f.sectors||[],assets=f.assets||[],saved=etfSettings[s]||{};
 const rows=(items,name,value)=>items.length?'<div class="checks">'+items.map(r=>'<div><b>'+esc(name(r))+'</b><span>'+pct(value(r))+'</span></div>').join('')+'</div>':'<p class="hint">供應商尚未回傳此欄位。</p>';
 let peers=(data.groups?.[s]?.peers||[]).filter(z=>isETF(data.stocks[z]));
 let comp=peers.map(z=>{let y=data.stocks[z],g=y.etf||{},period=samePeriodReturn(x,y),over=etfOverlap(x,y);return '<tr><td>'+esc(z)+'</td><td>'+fmt(g.pe)+'</td><td>'+pct(g.expense_pct)+'</td><td>'+ (period?pct(period.a)+' / '+pct(period.b):'—')+'</td><td>'+ (over?pct(over.sum):'—')+'</td></tr>'}).join('');
 $('etf-panel').innerHTML='<h3>ETF 投資分析</h3><div class="grid">'+tile('NAV 近似折溢價',pct(navDiff))+tile('配息殖利率（供應商）',pct(f.yield_pct))+tile('組合 P/B',fmt(f.pb))+tile('最大回撤（'+(h.risk_days||0)+' 日）',pct(h.drawdown_pct))+tile('年化波動率',pct(h.volatility_pct))+tile('前三大持倉占比',hold.length>=3?pct(hold.slice(0,3).reduce((t,r)=>t+r.weight_pct,0)):'—')+'</div><p class="hint">NAV 折溢價以完整行情快照對應 NAV 粗估，NAV 日期未確認時不是即時折溢價。組合 P/E 來源：'+esc(f.pe_source||'未提供')+'。波動率依實際可得交易日年化；ETF 上市未滿一年仍顯示實際期間。</p><h3>歷史總報酬（調整收盤）</h3><div class="grid">'+['1M','3M','6M','1Y','3Y','5Y'].map(k=>tile(k+(ret[k]?.annualized?' 年化':''),pct(ret[k]?.value_pct))).join('')+'</div><p class="hint">歷史 '+esc(h.start||'—')+' 至 '+esc(h.as_of||'—')+'；期間不足不補值。三年／五年為年化。</p><details><summary>成分股、產業及資產分布</summary><h3>前十大持倉</h3>'+rows(hold,r=>r.symbol+' '+r.name,r=>r.weight_pct)+'<h3>產業分布</h3>'+rows(secs,r=>r.name,r=>r.weight_pct)+'<h3>資產配置</h3>'+rows(assets,r=>r.name,r=>r.weight_pct)+'</details><details open><summary>同類 ETF 比較</summary>'+(comp?'<div class="wrap"><table><thead><tr><th>比較對象</th><th>組合 P/E</th><th>費用率</th><th>同期 3M（本檔/對象）</th><th>前十大重疊下限</th></tr></thead><tbody>'+comp+'</tbody></table></div>':'<p>目前沒有預載的 ETF 比較對象。</p>')+'<p class="hint">只比較共同交易日期。重疊僅用報告的前十大相同代號取較小權重，不能識別跨市場同公司或衍生品曝險；不代表完整持倉重疊。</p></details><details open><summary>估值與 5／10 年換股情境</summary><div class="grid">'+tile('參考情境中值',v?money(v.fair):'—')+tile('折扣情境',v?money(v.low):'—')+tile('溢價情境',v?money(v.high):'—')+tile('5 年中性年化',sc?pct(sc.base.cagr):'—')+'</div><p class="hint">'+(v?esc(v.from)+' '+fmt(v.ref)+'×；固定現有組合盈餘換算，不是正式買賣點。':'基金 P/E 歷史尚未累積或缺組合 P/E；可自行輸入參考倍數。')+'</p><div class="inputs"><label>目標組合 P/E（選填）<input id="etf-pe" type="number" min="1" max="200" step=".1" value="'+esc(saved.targetPE??'')+'" placeholder="自訂"></label><label>悲觀年化 %<input id="etf-bear" type="number" min="-95" max="100" step=".1" value="'+esc(saved.bear??'')+'"></label><label>中性年化 %<input id="etf-base" type="number" min="-95" max="100" step=".1" value="'+esc(saved.base??'')+'"></label><label>樂觀年化 %<input id="etf-bull" type="number" min="-95" max="100" step=".1" value="'+esc(saved.bull??'')+'"></label></div><button id="etf-save">保存我的 ETF 假設</button><p class="hint">報酬需自行輸入扣基金內部費用後、不含配息的價格年化情境，非歷史外推；與個股比較僅作試算。債券或現金策略 ETF 無組合 P/E 時不套倍數估值。</p></details>';
 $('etf-save').onclick=()=>{let read=id=>$(id).value===''?null:Number($(id).value),a={targetPE:read('etf-pe'),bear:read('etf-bear'),base:read('etf-base'),bull:read('etf-bull')};
  let allEmpty=[a.bear,a.base,a.bull].every(v=>v===null);
  if(a.targetPE!==null&&(!num(a.targetPE)||a.targetPE<1||a.targetPE>200)||!allEmpty&&(![a.bear,a.base,a.bull].every(v=>num(v)&&v>=-95&&v<=100)||a.bear>a.base||a.base>a.bull))return alert('請填寫有效倍數或完整且由低至高的三種報酬假設。');
  etfSettings[s]=a;try{localStorage.setItem(ETFKEY,JSON.stringify(etfSettings))}catch{alert('未能保存設定')}refreshViews(s);
 };
}
function setETFMode(flag){
 $('etf-panel').hidden=!flag;for(let el of document.querySelectorAll('.stock-only'))el.hidden=flag;
}

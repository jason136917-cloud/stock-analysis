'use strict';
const BOND_SYMBOLS=new Set(['BNDX','BND','IAGG','SGOV','BIL','BOXX','VGLT','VGIT','TLT','BNDW','AGG']);
const GOLD_SYMBOLS=new Set(['GLDM','GLD','IAU']);
function assetKind(x){
 if(!isETF(x))return null;
 let k=x.etf?.asset_kind;
 return k==='bond'||k==='gold'?k:BOND_SYMBOLS.has(x.ticker)?'bond':GOLD_SYMBOLS.has(x.ticker)?'gold':null;
}
function refCurrent(r,now=Date.now()){let d=Date.parse(r?.as_of);return num(d)&&now-d>=0&&now-d<=90*864e5}
function finiteIn(v,lo,hi){return num(v)&&v>=lo&&v<=hi}
function bondInputs(x){
 const b=x.etf?.bond||{},r=b.issuer_reference||{},a=etfSettings[x.ticker]||{},fresh=refCurrent(r),o=x.official?.fields||{};
 const dv=officialFresh(o.duration,90)&&finiteIn(o.duration.value,.01,50)?o.duration:null;
 const yv=officialFresh(o.ytm,90)&&finiteIn(o.ytm.value,-10,30)?o.ytm:null;
 const seed=typeof V56_BOND_REF!=='undefined'&&V56_BOND_REF[x.ticker]&&refCurrent({as_of:'2026-11-30'})?V56_BOND_REF[x.ticker][2]:null;
 const duration=finiteIn(sectorSettings[x.ticker]?.duration,.01,50)?sectorSettings[x.ticker].duration:finiteIn(a.duration,.01,50)?a.duration:dv?dv.value:seed??(finiteIn(b.duration,.01,50)?b.duration:fresh&&finiteIn(r.duration,.01,50)?r.duration:null);
 const ytm=finiteIn(a.ytm,-10,30)?a.ytm:yv?yv.value:!o.ytm&&fresh&&finiteIn(r.ytm_pct,-10,30)?r.ytm_pct:null;
 return {duration,ytm,durationSource:finiteIn(sectorSettings[x.ticker]?.duration,.01,50)||finiteIn(a.duration,.01,50)?'自訂':dv?'Vanguard '+dv.as_of:seed!==null?'Vanguard 2026-11-30':finiteIn(b.duration,.01,50)?'Yahoo':fresh&&duration!==null?'Vanguard '+r.as_of:'未取得',ytmSource:finiteIn(a.ytm,-10,30)?'自訂':yv?'Vanguard '+yv.as_of:ytm!==null?'Vanguard '+r.as_of:'未取得',ref:r};
}
function anchorPrice(x){return positiveNumber(x.etf?.nav)?{p:x.etf.nav,kind:'供應商 NAV（日期未核對）'}:positiveNumber(x.price)?{p:x.price,kind:'行情價格'}:null}
function bondPriceShock(x,bp){
 let a=anchorPrice(x),i=bondInputs(x);
 if(!freshStock(x)||!a||!positiveNumber(i.duration)||!finiteIn(bp,-300,300))return null;
 let change=-i.duration*bp/10000,price=a.p*(1+change);
 if(price<=0)return null;
 return {price,changePct:change*100,anchor:a,inputs:i};
}
function goldFee(x){let a=etfSettings[x.ticker]||{},f=x.etf||{},r=f.gold?.issuer_reference,d=Date.parse(r?.as_of);if(finiteIn(a.fee,0,5))return {fee:a.fee,source:'自訂'};if(finiteIn(f.expense_pct,0,5))return {fee:f.expense_pct,source:'Yahoo'};if(num(d)&&Date.now()-d>=0&&Date.now()-d<=180*864e5&&finiteIn(r.expense_pct,0,5))return {fee:r.expense_pct,source:'發行商 '+r.as_of};return {fee:null,source:'未取得'} }
function goldPriceShock(x,pct){
 let a=anchorPrice(x),fee=goldFee(x).fee;
 if(!freshStock(x)||!a||!finiteIn(pct,-90,200)||!finiteIn(fee,0,5))return null;
 let factor=(1+pct/100)*(1-fee/100);return {price:a.p*factor,changePct:(factor-1)*100,anchor:a,fee};
}
function goldTrend(x){let z=(x.adjusted_history||[]).filter(v=>positiveNumber(v[1])).slice(-252).map(v=>v[1]);if(z.length<200)return null;let latest=z.at(-1),avg=z.slice(-200).reduce((a,b)=>a+b,0)/200;return {maDistance:(latest/avg-1)*100,percentile:z.filter(v=>v<=latest).length/z.length*100,observations:z.length}}
function specialAssetView(s,x){
 let kind=assetKind(x),f=x.etf||{},h=f.history||{},ret=h.returns||{},a=etfSettings[s]||{},p=n=>num(n)?fmt(n)+'%':'—',money=n=>num(n)?fmt(n)+' '+(x.currency||''):'—';
 let b=kind==='bond'?bondInputs(x):null,r=b?.ref||f.gold?.issuer_reference,base=anchorPrice(x),val=base?base.p:null;
 let navDiff=positiveNumber(f.nav)&&positiveNumber(x.fund_price)?(x.fund_price/f.nav-1)*100:null;
 $('summary').innerHTML='<div class="summary-heading"><h2>'+esc(x.name||s)+'</h2><span class="signal '+(quoteReady(x)?'neutral':'uncertain')+'">'+(s==='BOXX'?'箱型價差策略專屬分析':kind==='bond'?'債券專屬分析':'實體黃金專屬分析')+'</span></div><div class="price-grid">'+tile('目前股價',money(x.price))+tile('基金 NAV',money(f.nav))+(s==='BOXX'?tile('近三月歷史總報酬',p(ret['3M']?.value_pct))+tile('年費用率',p(f.expense_pct)):kind==='bond'?tile('存續期間（年）',fmt(b.duration))+tile('到期殖利率（YTM）',p(b.ytm)):tile('近三月總報酬',p(ret['3M']?.value_pct))+tile('年費用率',p(goldFee(x).fee)))+'</div><p class="hint">行情 '+date(num(x.quote_time)?x.quote_time*1000:x.quote_stamp)+'｜資料 '+date(f.fetched)+'｜NAV 近似折溢價 '+p(navDiff)+'</p>';
 let rows=(items)=>items?.length?'<div class="checks">'+items.map(z=>'<div><b>'+esc(z.name)+'</b><span>'+p(z.weight_pct)+'</span></div>').join('')+'</div>':'<p class="hint">供應商未提供。</p>';
 let trend=kind==='gold'?goldTrend(x):null;let hist=(trend?'<h3>黃金 ETF 歷史相對位置</h3><div class="grid">'+tile('相對 200 日均線',p(trend.maDistance))+tile('近 '+trend.observations+' 日價格百分位',p(trend.percentile))+'</div><p class="hint">以調整後價格為基礎，只反映歷史相對位置，不代表內在價值或反轉訊號。</p>':'')+'<h3>歷史總報酬與風險</h3><div class="grid">'+['1M','3M','6M','1Y','3Y','5Y'].map(k=>tile(k+(ret[k]?.annualized?' 年化':''),p(ret[k]?.value_pct))).join('')+tile('最大回撤（'+(h.risk_days||0)+' 日）',p(h.drawdown_pct))+tile('年化波動率',p(h.volatility_pct))+'</div>';
 let peers=(data.groups?.[s]?.peers||[]).filter(z=>isETF(data.stocks[z]));
 let comp=peers.map(z=>{let y=data.stocks[z],g=y.etf||{},q=samePeriodReturn(x,y);return '<tr><td>'+esc(z)+'</td><td>'+p(g.expense_pct)+'</td><td>'+(q?p(q.a)+' / '+p(q.b):'—')+'</td><td>'+p(g.history?.volatility_pct)+'</td></tr>'}).join('');
 let reference=r?.source?'<p class="hint">發行商參考：'+esc(r.source)+'｜'+esc(r.as_of||'')+(r.duration?'｜Duration '+fmt(r.duration)+' 年':'')+(r.ytm_pct?'｜YTM '+p(r.ytm_pct):'')+(num(r.expense_pct)?'｜費用率 '+p(r.expense_pct):'')+(r.url?'｜<a href="'+esc(r.url)+'" target="_blank" rel="noopener">官方資料</a>':'')+'。'+(kind==='bond'&&!refCurrent(r)?'參考值已逾90天，不自動帶入。':'')+'</p>':'';
 let controls='',table='',explanation='';
 if(s==='BOXX'){
  const v=ssETF(x,settings[s]||defaultFor(s));table=v?'<div class="grid">'+['悲觀','中性','樂觀'].map((n,i)=>tile(n+'一年期末等值',money(v.values[i]))).join('')+'</div>':'<p>缺近三月總報酬；請於專屬情境輸入年化假設。</p>';controls='';explanation='<p class="hint">BOXX 是箱型價差選擇權策略；不套用債券存續期間定價。'+esc(v?.detail||'')+'</p>';
 }else if(kind==='bond'){
  let shocks=[-100,-50,0,50,100];
  table='<div class="wrap"><table><thead><tr><th>殖利率變動</th><th>預估價格</th><th>價格變化</th></tr></thead><tbody>'+shocks.map(bp=>{let z=bondPriceShock(x,bp);return '<tr><td>'+bp+' bp</td><td>'+money(z?.price)+'</td><td>'+p(z?.changePct)+'</td></tr>'}).join('')+'</tbody></table></div>';
  controls='<div class="inputs"><label>自訂存續期間（年）<input id="asset-duration" type="number" min=".01" max="50" step=".01" value="'+esc(a.duration??'')+'" placeholder="'+esc(fmt(b.duration))+'"></label><label>自訂到期殖利率 %<input id="asset-ytm" type="number" min="-10" max="30" step=".01" value="'+esc(a.ytm??'')+'" placeholder="'+esc(fmt(b.ytm))+'"></label></div>';
  explanation='<p class="hint">利率敏感度：Δ價格／價格 ≈ −Duration × Δ殖利率；不含凸性、信用風險、匯率、避險成本及配息。YTM 只是目前組合到期殖利率，非美元預期報酬或配息率。'+(s==='BNDX'?'BNDX 採美元避險；外幣債殖利率不可直接當美元收益。':s==='BOXX'?'BOXX 為選擇權箱型價差現金策略，非傳統債券；若無可驗證的有效存續期間，不強算。':'')+'</p><div class="grid">'+tile('殖利率來源',b.ytmSource)+tile('存續期間來源',b.durationSource)+tile('配息殖利率（供應商）',p(f.yield_pct))+'</div>'+(x.official?officialBondView(x):reference)+'<details><summary>信用評級及資產配置</summary>'+rows(f.bond?.ratings)+'<h3>資產配置</h3>'+rows(f.assets)+'</details>';
 }else{
  table='<div class="wrap"><table><thead><tr><th>一年黃金價格變動</th><th>預估 ETF 價格</th><th>扣費後價格變化</th></tr></thead><tbody>'+[-20,-10,0,10,20].map(pct=>{let z=goldPriceShock(x,pct);return '<tr><td>'+pct+'%</td><td>'+money(z?.price)+'</td><td>'+p(z?.changePct)+'</td></tr>'}).join('')+'</tbody></table></div>';
  controls='<div class="inputs"><label>自訂年費用率 %（若 Yahoo 缺資料）<input id="asset-fee" type="number" min="0" max="5" step=".01" value="'+esc(a.fee??'')+'" placeholder="'+esc(fmt(f.expense_pct))+'"></label></div>';
  explanation='<p class="hint">以基金 NAV（缺值則使用股價）× 假設金價變動 × 一年費用折減。黃金不產生企業盈餘或利息，沒有可驗證的 DCF 合理價。假設變動不是金價預測。費用來源：'+esc(goldFee(x).source)+'。</p>'+reference;
 }
 $('etf-panel').innerHTML='<h3>'+ (s==='BOXX'?'選擇權現金策略':kind==='bond'?'利率情境估值':'黃金價格情境估值')+'</h3><p>估值基準：'+esc(base?.kind||'待更新')+' '+money(val)+'</p>'+table+explanation+assetTotalDetail(x)+'<details open><summary>調整模型假設與長期換股試算</summary>'+controls+'<div class="inputs"><label>悲觀年化價格報酬 %<input id="asset-bear" type="number" min="-95" max="100" step=".1" value="'+esc(a.bear??'')+'"></label><label>中性年化價格報酬 %<input id="asset-base" type="number" min="-95" max="100" step=".1" value="'+esc(a.base??'')+'"></label><label>樂觀年化價格報酬 %<input id="asset-bull" type="number" min="-95" max="100" step=".1" value="'+esc(a.bull??'')+'"></label></div><button id="asset-save">儲存模型假設</button><p class="hint">長期情境由你自行輸入扣基金費用後、不含配息的年化價格報酬；不將 YTM 當成價格報酬，不混用不同報酬口徑。</p></details>'+hist+'<details open><summary>同類標的比較</summary>'+(comp?'<div class="wrap"><table><thead><tr><th>標的</th><th>費用率</th><th>同期近3月總報酬（本檔/對象）</th><th>年化波動率</th></tr></thead><tbody>'+comp+'</tbody></table></div>':'<p class="hint">無比較資料。</p>')+'<p class="hint">比較僅取共同起迄交易日。債券期限、信用與避險策略可能不同。</p></details>';
 $('asset-save').onclick=()=>{let read=id=>$(id)?.value===''?null:Number($(id)?.value),v={...a,bear:read('asset-bear'),base:read('asset-base'),bull:read('asset-bull')};
  if(kind==='bond'&&s!=='BOXX'){v.duration=read('asset-duration');v.ytm=read('asset-ytm');if(v.duration!==null&&!finiteIn(v.duration,.01,50)||v.ytm!==null&&!finiteIn(v.ytm,-10,30))return alert('請檢查存續期間或殖利率')}
  else if(kind==='gold'){v.fee=read('asset-fee');if(v.fee!==null&&!finiteIn(v.fee,0,5))return alert('請輸入有效費用率')}
  if(![v.bear,v.base,v.bull].every(z=>z===null)&&(![v.bear,v.base,v.bull].every(z=>finiteIn(z,-95,100))||v.bear>v.base||v.base>v.bull))return alert('請輸入完整且由低至高的三種報酬');
  etfSettings[s]=v;try{localStorage.setItem(ETFKEY,JSON.stringify(etfSettings))}catch{alert('設定未保存')}refreshViews(s);
 };
}

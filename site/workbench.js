'use strict';
// Uses only existing public snapshots and private local holdings. No new API / upload.
function labPercentile(values,p){
 const a=values.filter(positiveNumber).sort((x,y)=>x-y);
 if(a.length<12||!positiveNumber(p))return null;
 return 100*(a.filter(v=>v<p).length+.5*a.filter(v=>v===p).length)/a.length;
}
function labQuantile(a,p){
 const v=a.filter(positiveNumber).sort((x,y)=>x-y);
 if(!v.length)return null;
 const i=(v.length-1)*p,j=Math.floor(i);return v[j]+(v[Math.min(j+1,v.length-1)]-v[j])*(i-j);
}
function labPriceState(x,c,a){
 const [label,why,kind]=conclusion(x,c,a),d=valuationDisplay(x,c,a);
 let position=null;
 if((scenarioReady(x)||d.research&&quoteReady(x)||x?.adr_reference&&quoteReady(x))&&num(d.fair)&&d.fair>0)position=(x.price/d.fair-1)*100;
 return {label,why,kind,d,position,badge:valuationBadge(x,d,label,kind),qualified:kind!=='uncertain'&&!d.scenarioOnly&&freshStock(x)};
}
function labRow(s){
 const x=data.stocks?.[s]||{},a=settings[s]||defaultFor(s),c=composite(x,a),q=data.groups?.[s]?.ratings?.[s]||{},sc=longScenario(x,5);
 if(isETF(x)){
  const v=etfValuation(x,a);
  return {s,x,c,q,sc,fund:assetResearchSummary(x),d:{fair:v?.fair,buy:v?.low,sell:v?.high,scenarioOnly:true,name:v?.name,period:v?.period},label:quoteReady(x)?(v?'ETF 情境參考':'ETF 模型缺輸入'):'行情待更新',kind:quoteReady(x)&&v?'neutral':'uncertain',qualified:false,position:null,score:null,price:null,quality:null};
 }
 const state=labPriceState(x,c,a);
 const price=priceAssessment(x,c,state.qualified),scenario=raScore(x,state.d);return {s,x,c,q,sc,...state,price,scenario,score:price.score,quality:operatingQuality(s,x)};
}
function labRank(rows,order){
 const val=r=>order==='scenario'?r.scenario?.score:order==='quality'?r.quality:order==='return'?r.sc?.base?.cagr:order==='quant'?(freshStock(r.x)?r.q.Quant:null):order==='discount'?(r.qualified&&num(r.position)?-r.position:null):order==='risk'?(riskSnapshot(r.x).marketReady?r.x.market_risk?.max_drawdown_1y:null):r.score;
 return [...rows].sort((a,b)=>order==='ticker'?a.s.localeCompare(b.s):((order==='score'?Number(b.qualified&&num(b.score))-Number(a.qualified&&num(a.score)):0)||(num(val(b))?val(b):-Infinity)-(num(val(a))?val(a):-Infinity))||a.s.localeCompare(b.s));
}
function labWorkbench(){
 const root=$('lab-screen');if(!root)return;
 const scope=$('lab-scope').value,search=$('lab-search').value.trim().toUpperCase(),order=$('lab-sort').value;
 const rows=list().map(labRow),failures=data.failures||[],industryEl=$('lab-industry'),groupOf=r=>data.screen_groups?.[r.s]||r.x.sector||'其他';
 const selected=industryEl.value,groups=[...new Set(rows.map(groupOf))].sort();industryEl.innerHTML='<option value="">全部產業</option>'+groups.map(g=>'<option value="'+esc(g)+'">'+esc(g)+'</option>').join('');industryEl.value=groups.includes(selected)?selected:'';
 const shown=labRank(rows.filter(r=>(!industryEl.value||groupOf(r)===industryEl.value)&&(scope==='all'||scope==='held'&&isHeld(r.s)||scope==='watch'&&!isHeld(r.s)||scope==='stock'&&!isETF(r.x)||scope==='etf'&&isETF(r.x)||scope==='review'&&r.kind==='uncertain')&&(!search||r.s.includes(search)||String(r.x.name||'').toUpperCase().includes(search))),order);
 const primary=failures.filter(s=>list().includes(s)),peers=failures.filter(s=>!list().includes(s));
 $('lab-counts').innerHTML=tile('我的清單',String(rows.length))+tile('已記錄持股',String(rows.filter(r=>isHeld(r.s)).length))+tile('有估值／情境',String(rows.filter(r=>num(r.d.fair)||!!r.fund?.rates).length))+tile('完全缺估值',String(rows.filter(r=>!num(r.d.fair)&&!r.fund?.rates).length));
 $('lab-failures').textContent=[primary.length?'清單更新失敗：'+primary.join('、'):'',peers.length?'其他預載／同業更新失敗：'+peers.join('、'):''].filter(Boolean).join('｜');
 const p=v=>num(v)?fmt(v)+'%':'—',signed=v=>num(v)?(v>0?'+':'')+fmt(v)+'%':'—';
 root.innerHTML=shown.length?shown.map(r=>{
  if(r.fund)return renderAssetCard(r,groupOf(r));
  const sc=r.sc,ready=freshStock(r.x),quote=quoteReady(r.x),risk=riskSnapshot(r.x),mark=r.d.scenarioOnly?'情境中值':r.badge?.reference?'模型合理價（參考）':'模型合理價';
  return '<article class="lab-stock"><div class="lab-stock-head"><button class="lab-symbol" data-lab-symbol="'+esc(r.s)+'">'+esc(r.s)+'</button><span class="signal '+(r.badge?.kind||r.kind)+'">'+esc(r.badge?.label||r.label)+'</span></div><div class="lab-name">'+esc(r.x.name||r.s)+' · '+esc(groupOf(r))+(isHeld(r.s)?' · 持有':'')+'</div><div class="lab-metrics">'+tile('股價'+(quote?'':'（未核對）'),positiveNumber(r.x.price)?fmt(r.x.price)+' '+(r.x.currency||''):'—')+tile(mark,fmt(r.d.fair))+tile(r.d.scenarioOnly?'相對情境中值':'相對合理價'+(r.qualified?'':'（未確認）'),signed(r.position))+tile('5 年中性年化'+(sc?.fallback?'（替代情境）':''),p(sc?.base?.cagr))+tile(r.d.scenarioOnly?'情境價格吸引力':'現價吸引力',raScoreText(r.x,r.c,r.d,r.qualified))+tile('經營表現（成長／獲利）',num(r.quality)?fmt(r.quality)+' / 100':'—')+tile('自訂五因子',ready&&num(r.q.Quant)?fmt(r.q.Quant)+' / 100':'—')+tile('一年最大回撤',risk.marketReady?p(risk.drawdown):'—')+'</div>'+(r.d.name?'<p class="hint">'+esc(r.d.name)+(r.d.period?' · '+esc(r.d.period):'')+'</p>':'')+(r.qualified?'<p class="lab-thresholds">買進參考 ≤ '+fmt(r.d.buy)+'　減碼參考 ≥ '+fmt(r.d.sell)+'</p>':'')+'</article>';
 }).join(''):'<p class="hint">沒有符合條件的標的。</p>';
 root.querySelectorAll('[data-lab-symbol]').forEach(e=>e.onclick=()=>select(e.dataset.labSymbol));
 $('lab-result-count').textContent=shown.length+' / '+rows.length+' 檔';

}
function labDiagnostics(x,c,a){
 const target=$('lab-diagnostics');if(!target)return;
 if(!x){target.innerHTML='<p class="hint">尚未發布此標的資料。</p>';return}
 const {label,why,kind,d,position,qualified}=labPriceState(x,c,a),q=data.groups?.[x.ticker]?.ratings?.[x.ticker]||{},i=x.valuation_inputs||{},m=x.metrics||{};
 const positive=positiveNumber, hist=(x.historical_pe||[]).map(z=>z[1]).filter(positive);
 const pct=labPercentile(hist,m['P/E']),factors=[['價值','Valuation'],['成長','Growth'],['獲利','Profitability'],['動能','Momentum'],['EPS 修正','EPS Revisions']];
 const stat=(name,value)=>'<div class="lab-factor"><span>'+esc(name)+'</span><div class="lab-track"><i style="width:'+(num(value)?clip(value,0,100):0)+'%"></i></div><b>'+fmt(value)+'</b></div>';
 const factorData=freshStock(x)?q:{};
 const checks=[['報價',quoteReady(x),'行情缺漏、日期過舊或需核對'],['財務快照',freshStock(x),'財報日期、資料版本或抓取狀態未通過'],['估值模型',(c.families||0)>=2,(c.families||0)+' 類；需兩類交叉檢查'],['估值一致性',num(c.spread)&&c.spread<=.75,num(c.spread)?'最高／最低差距 '+fmt(c.spread*100)+'%':'沒有足夠模型'],['五因子覆蓋',num(q.Quant)&&freshStock(x), '有效指標 '+fmt(q['Coverage %'])+'%；同業 '+fmt(q['Peer Coverage %'])+'%']];
 const modelExplain=[['現金流 DCF',positive(i.fcf_per_share),'缺合格每股現金流'],['同業 P/E',positive(i.peer_pe)&&positive(i.fy1),'缺有效同業倍數或年度 EPS'],['歷史 P/E',positive(i.historical_pe)&&positive(i.ttm_eps),'缺可用歷史倍數或 TTM EPS']];
 const gaps=coverageGaps(x,c,d),src=x.data_repair||{},periods=x.statement_periods||{};
 const priceText=qualified?'價格判定：'+label:num(position)?'價格較模型中值 '+(position>0?'高':position<0?'低':'相同')+' '+fmt(Math.abs(position))+'%，但尚未確認價格訊號。':label;
 target.innerHTML='<div class="lab-insight"><strong>'+esc(priceText)+'</strong><p>'+esc(why)+'</p>'+(num(d.fair)&&positive(x.price)?'<p class="hint">模型中值相對現價 '+fmt((d.fair/x.price-1)*100)+'%；'+(d.scenarioOnly?'替代情境，不是正式估值。':qualified?'採目前儲存的估值假設。':'保留參考值，不產生正式價格訊號。')+'</p>':'')+'</div><div class="lab-insight-grid"><div><h3>五因子概覽</h3>'+factors.map(([n,k])=>stat(n,factorData[k])).join('')+'<p class="hint">自訂分數；缺值不視為 0 分。</p></div><div><h3>歷史估值位置</h3>'+(num(pct)&&freshStock(x)?'<div class="lab-percentile"><i style="left:'+pct+'%"></i></div><p>目前 P/E 歷史百分位 <b>'+fmt(pct)+'%</b></p><p class="hint">低 ← 估值位置 → 高</p><div class="lab-minmax">25%：'+fmt(labQuantile(hist,.25))+'×　中位：'+fmt(labQuantile(hist,.5))+'×　75%：'+fmt(labQuantile(hist,.75))+'×</div>':'<p class="hint">至少 12 個有效歷史月份與有效現行財務快照。</p>')+'<p class="hint">樣本 '+hist.length+' 個月；季度 EPS 公布日近似，非固定五年。</p></div></div><details><summary>為什麼資料不足？</summary><p>'+esc(gaps.join('；')||'未見主要輸入缺漏')+'</p><p class="hint">'+esc('損益 '+(periods.income||'—')+'／現金流 '+(periods.cashflow||'—')+'／資產負債 '+(periods.balance||'—')+'；'+(src.status||'舊版本未標記')+'，補值 '+(src.added||0)+' 筆')+'</p><div class="checks">'+checks.map(([n,ok,note])=>'<div><b>'+esc(n)+'</b><span class="signal '+(ok?'good':'uncertain')+'">'+esc(ok?'通過':note)+'</span></div>').join('')+'</div>'+(x.profile==='standard'?'<h3>估值輸入檢查</h3><div class="checks">'+modelExplain.map(([n,ok,note])=>'<div><b>'+esc(n)+'</b><span>'+esc(ok?'有輸入':note)+'</span></div>').join('')+'</div>':'')+'</details>';
}
function labDrawdown(returns){
 if(!returns.length||returns.some(v=>!num(v)||v<=-1))return null;
 let wealth=1,peak=1,low=0;
 for(let r of returns){wealth*=1+r;peak=Math.max(peak,wealth);low=Math.min(low,wealth/peak-1)}
 return {drawdown:low*100,total:(wealth-1)*100};
}
function labInit(){
 ['lab-scope','lab-sort','lab-search','lab-industry'].forEach(id=>$(id).addEventListener(id==='lab-search'?'input':'change',labWorkbench));
}

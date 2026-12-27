'use strict';
const MODEKEY='portfolio-lab-profile-v47';
const PROFILES={growth:[25,25,20,15,10,5],balanced:[20,25,20,15,15,5],safety:[10,25,25,10,25,5]};
const SCORE_LABELS=['成長潛力','估值吸引力','獲利品質','長期情境報酬','財務安全性','動能／預期修正'];
function asPct(v){return num(v)?fmt(v)+'%':'—'}
function activeMode(){return $('rotation-goal')?.value||'growth'}
function band(v,lo,hi){return num(v)?clip((v-lo)/(hi-lo)*100,0,100):null}
function meanKnown(a){a=a.filter(num);return a.length?a.reduce((x,y)=>x+y,0)/a.length:null}
function valuationConfidence(x,c){
 if(!freshStock(x))return '待更新／核對';
 if(!num(c.fair))return scenarioPE(x)?'低｜替代情境':'無正式估值';
 if((c.families||0)<2)return '有限｜'+(c.families||0)+' 類模型';
 if(c.spread>.75)return '有限｜模型分歧較大';
 return '較完整｜兩類以上模型';
}
function attraction(s,x,c,mode=activeMode()){
 if(!freshStock(x))return {score:null,coverage:0,parts:[]};
 const q=data.groups?.[s]?.ratings?.[s]||{},h=x.health||{},r=riskSnapshot(x),sc=longScenario(x,5),weights=PROFILES[mode]||PROFILES.growth;
 const val=num(c.fair)&&positiveNumber(x.price)?band((c.fair/x.price-1)*100,-35,50):null;
 const safety=r.healthReady?clip(100-20*(h.flags||[]).filter(f=>f.level==='high').length-10*(h.flags||[]).filter(f=>f.level!=='high').length,0,100):null;
 const vals=[q.Growth,val,q.Profitability,sc&&!sc.fallback?band(sc.base.cagr,-10,25):null,safety,meanKnown([q.Momentum,q['EPS Revisions']])];
 let coverage=0,weighted=0;
 const parts=vals.map((v,i)=>{if(num(v)){coverage+=weights[i];weighted+=clip(v,0,100)*weights[i]}return {name:SCORE_LABELS[i],value:num(v)?clip(v,0,100):null,weight:weights[i]}});
 return {score:coverage>=70&&num(vals[1])&&num(vals[0])?weighted/coverage:null,coverage,parts};
}
function decisionView(s,x,c){
 const score=attraction(s,x,c),sc=longScenario(x,5),r=riskSnapshot(x),confidence=valuationConfidence(x,c);
 const target=$('decision-summary');if(!target)return;
 target.innerHTML='<div class="price-grid">'+tile('5 年中性年化',sc?fmt(sc.base.cagr)+'%':'—')+tile('長期投資吸引力',num(score.score)?fmt(score.score)+' / 100':'—')+tile('評分覆蓋率',score.coverage+'%')+tile('估值資料信度',confidence)+'</div>'+(sc?.fallback?'<p class="hint">報酬採替代情境。</p>':'')+'<details><summary>評分組成與缺口</summary><div class="checks">'+score.parts.map(v=>'<div><b>'+esc(v.name)+'（'+v.weight+'%）</b><span>'+fmt(v.value)+'</span></div>').join('')+'</div><p class="hint">可用權重重新正規化；至少 70% 且有成長、正式估值才顯示總分。未回測權重；不等於官方評級或預測勝率。</p>'+(r.missing.length?'<ul>'+r.missing.map(v=>'<li>'+esc(v)+'</li>').join('')+'</ul>':'')+'</details>';
 const m=x?.metrics||{},rows=x?.annual_data?.rows||[],growth=(key,i)=>{const a=rows[i]?.[key],b=rows[i+1]?.[key];return num(a)&&positiveNumber(b)?(a/b-1)*100:null};
 $('earnings-trend').innerHTML='<div class="grid">'+tile('最新年度營收成長',asPct(growth('revenue',0)))+tile('前一年度營收成長',asPct(growth('revenue',1)))+tile('最新年度 EPS 成長',asPct(growth('eps',0)))+tile('前一年度 EPS 成長',asPct(growth('eps',1)))+tile('最新年度 FCF 成長',asPct(growth('fcf',0)))+tile('前一年度 FCF 成長',asPct(growth('fcf',1)))+tile('EPS 預估 30 日修正',asPct(m['EPS預估變動30D%']))+tile('EPS 預估 90 日修正',asPct(m['EPS預估變動90D%']))+'</div>'+(x?.earnings_surprise?.length?'<div class="wrap"><table><thead><tr><th>財報期</th><th>EPS 實際</th><th>EPS 預期</th><th>差異</th></tr></thead><tbody>'+x.earnings_surprise.map(v=>'<tr><td>'+esc(v.date)+'</td><td>'+fmt(v.actual)+'</td><td>'+fmt(v.estimate)+'</td><td>'+fmt(v.surprise_pct)+'%</td></tr>').join('')+'</tbody></table></div>':'<p class="hint">未取得 EPS 超預期歷史。</p>')+'<p class="hint">年度成長僅在前期值為正時比較；營收超預期需可信的歷史營收預測，現階段不代填。</p>';
 backtestView(s,x);
}
function dailyReturns(x){
 const a=x?.adjusted_history||[],map={};
 for(let j=1;j<a.length;j++){const [d,v]=a[j],[p,w]=a[j-1];if(positiveNumber(v)&&positiveNumber(w)&&num(Date.parse(d))&&num(Date.parse(p))&&Date.parse(d)-Date.parse(p)<=7*864e5)map[p+'|'+d]=v/w-1}
 return map;
}
function corr(a,b){
 if(a.length!==b.length||a.length<120)return null;
 const av=a.reduce((s,v)=>s+v,0)/a.length,bv=b.reduce((s,v)=>s+v,0)/b.length;let va=0,vb=0,c=0;
 for(let j=0;j<a.length;j++){let x=a[j]-av,y=b[j]-bv;va+=x*x;vb+=y*y;c+=x*y}
 return va>0&&vb>0?c/Math.sqrt(va*vb):null;
}
function portfolioRiskView(){
 const groups={},missing=[];
 for(const s of Object.keys(holdings).filter(isHeld)){
  const x=data.stocks[s];if(!quoteReady(x)){missing.push(s);continue}
  (groups[x.currency]??=[]).push({s,x,v:holdings[s].qty*x.price});
 }
 $('portfolio-risk').innerHTML=Object.entries(groups).map(([curr,a])=>{
  const total=a.reduce((t,z)=>t+z.v,0),sectors={};for(let z of a){const k=z.x.sector||'未分類／ETF';sectors[k]=(sectors[k]||0)+z.v}
  const sorted=a.slice().sort((x,y)=>y.v-x.v),maps=a.map(z=>dailyReturns(z.x)),cut=Date.now()-365*864e5;
  let keys=Object.keys(maps[0]||{}).filter(k=>Date.parse(k.split('|')[1])>=cut&&maps.every(m=>num(m[k]))).sort();
  const lastDate=keys.length?Date.parse(keys.at(-1).split('|')[1]):NaN,ready=keys.length>=120&&Date.now()-lastDate<=14*864e5;
  let vol=null,top=[],riskPath=null;if(ready){
   let rs=keys.map(k=>maps.reduce((sum,m,j)=>sum+m[k]*a[j].v/total,0)),avg=rs.reduce((sum,v)=>sum+v,0)/rs.length;
   riskPath=labDrawdown(rs);vol=Math.sqrt(rs.reduce((sum,v)=>sum+(v-avg)**2,0)/(rs.length-1)*252)*100;
   for(let j=0;j<a.length;j++)for(let k=j+1;k<a.length;k++){let v=corr(keys.map(t=>maps[j][t]),keys.map(t=>maps[k][t]));if(num(v))top.push([a[j].s+' / '+a[k].s,v])}
   top.sort((x,y)=>y[1]-x[1]);
  }
  return '<h3>'+esc(curr)+'</h3><div class="grid">'+tile('最大單一部位',sorted[0].s+' '+fmt(sorted[0].v/total*100)+'%')+tile('已報價部位模擬波動率',num(vol)?fmt(vol)+'%':'—')+tile('模擬最大回撤',num(riskPath?.drawdown)?fmt(riskPath.drawdown)+'%':'—')+tile('共同交易日',String(keys.length))+'</div><div class="checks">'+Object.entries(sectors).sort((a,b)=>b[1]-a[1]).map(([k,v])=>'<div><b>'+esc(k)+'</b><span>'+fmt(v/total*100)+'%</span></div>').join('')+'</div>'+(top.length?'<p>相關性最高：'+top.slice(0,3).map(z=>esc(z[0])+' '+fmt(z[1])).join('、')+'</p>':'');
 }).join('')+(missing.length?'<p class="hint">未納入：'+esc(missing.join('、'))+'；比例僅涵蓋已取得報價的部位。</p>':'')+(!Object.keys(groups).length?'<p class="hint">請先輸入持股數。</p>':'')+'<p class="hint">按幣別統計；以現在部位權重及共同調整後日報酬模擬，非真實歷史持倉，未穿透 ETF。</p>';
}
function forwardSamples(history,prices,days,predicate){
 let samples=[],lastExit=-Infinity;
 const p=(prices||[]).filter(z=>positiveNumber(z[1])&&num(Date.parse(z[0]))).map(z=>[Date.parse(z[0]),z[1]]).sort((a,b)=>a[0]-b[0]);
 for(const h of [...history].sort((a,b)=>Date.parse(a.day)-Date.parse(b.day))){
  const signal=Date.parse(h.day);if(!num(signal)||!predicate(h)||signal<lastExit)continue;
  // Only buy after dated published signal; use next available trading-day close. Exclude gaps.
  const e=p.find(z=>z[0]>signal);if(!e||e[0]-signal>7*864e5)continue;
  let end=e[0]+days*864e5,exit=p.find(z=>z[0]>=end);
  if(!exit||exit[0]-end>7*864e5)continue;
  samples.push((exit[1]/e[1]-1)*100);lastExit=exit[0];
 }
 return samples;
}
function backtestView(s,x){
 const history=data.history?.[s]||[],prices=x?.adjusted_history||[];
 const tests=[['估值買點（正式且合格）',h=>compatibleVersion(h.valuation_model)&&h.qualified===true&&positiveNumber(h.price)&&positiveNumber(h.buy)&&h.price<=h.buy],['五因子 ≥ 80',h=>compatibleVersion(h.valuation_model)&&num(h.quant)&&h.quant>=80&&h.coverage>=70],['V4.7 起已發布日期基準',h=>compatibleVersion(h.valuation_model)]];
 let cells=[];for(const [label,pred] of tests)for(const days of [30,90,365]){let a=forwardSamples(history,prices,days,pred);cells.push('<tr><td>'+esc(label)+'</td><td>'+days+' 天</td><td>'+a.length+'</td><td>'+(a.length>=3?fmt(meanKnown(a))+'%':'—')+'</td><td>'+(a.length>=3?fmt(100*a.filter(v=>v>0).length/a.length)+'%':'—')+'</td></tr>')}
 $('backtest').innerHTML='<p>V4.7 起已記錄 '+history.filter(v=>compatibleVersion(v.valuation_model)).length+' 日。</p><div class="wrap"><table><thead><tr><th>條件</th><th>持有期</th><th>樣本</th><th>平均報酬</th><th>正報酬率</th></tr></thead><tbody>'+cells.join('')+'</tbody></table></div><p class="hint">由已發布快照向後觀察，次交易日收盤進入，採供應商調整後收盤、不重疊樣本；至少 3 筆才顯示，不補造過往訊號。各組樣本日期可能不同，並非策略對照或完整績效回測；未計交易成本。</p>';
}

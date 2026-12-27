'use strict';
function positiveNumber(v){return num(v)&&v>0}
function clip(v,lo,hi){return Math.max(lo,Math.min(hi,v))}
function quoteReady(x,now=Date.now()){
 const q=num(x?.quote_time)?x.quote_time*1000:NaN;
 return !!x&&positiveNumber(x.price)&&!!x.currency&&!x.error&&!x.quote_quality?.blocked&&!(x.quality?.quote_blocked??x.quality?.blocked)&&num(q)&&now-q>=-3600e3&&now-q<=5*864e5;
}
function freshStock(x,now=Date.now()){
 if(!quoteReady(x,now)||x.quality?.blocked||x.fund_error||!compatibleVersion(x.research_version))return false;
 const f=Date.parse(x.fund_stamp),d=Date.parse(x.filing);
 return num(f)&&now-f>=-3600e3&&now-f<=14*864e5&&!(x.profile==='standard'&&(!num(d)||now-d>210*864e5));
}
function scenarioReady(x,now=Date.now()){
 if(!quoteReady(x,now)||x.quality?.blocked||x.fund_error||!compatibleVersion(x.research_version))return false;
 const f=Date.parse(x.fund_stamp),d=Date.parse(x.filing);
 return num(f)&&now-f>=-3600e3&&now-f<=14*864e5&&num(d)&&now-d>=-864e5&&now-d<=460*864e5;
}
function legacyLongScenario(x,years){
 if(isETF(x))return etfScenario(x,years);
 if(SCENARIO_ONLY.has(x?.ticker)){
  if(years!==5)return null;
  const a=sectorScenario(x,settings[x.ticker]||defaultFor(x.ticker));if(!a?.exitPrices||!positiveNumber(x.price))return null;
  const out={kind:'專屬五年營收退出情境',fallback:true,growth:null,pe:null};['bear','base','bull'].forEach((k,i)=>{const target=a.exitPrices[i],multiple=target/x.price;out[k]={target,multiple,cagr:(multiple**.2-1)*100}});return out;
 }
 const e=x?.peg_detail||{},i=x?.valuation_inputs||{};
 if(!freshStock(x)||!['standard','financial'].includes(x.profile)||!x.valuation_eligible)return null;
 const epsOK=positiveNumber(e.fy0)&&positiveNumber(e.fy1)&&e.fy0_analysts>=2&&e.fy1_analysts>=2&&positiveNumber(e.fy1_pe);
 let ref=[positiveNumber(i.historical_pe)?i.historical_pe:null,positiveNumber(i.peer_pe)?i.peer_pe:null].filter(positiveNumber),fallback=false,kind='EPS × P/E',eps,raw,histGrowth,pe,debt=0;
 if(epsOK){
  if(!ref.length){const p=scenarioPE(x);if(p?.basis==='FY+1'){ref=[p.multiples[1]];fallback=true}}
  if(ref.length){eps=e.fy1;raw=(e.fy1/e.fy0-1)*100;const h=x.annual_data?.cagr?.eps;histGrowth=h?.years>=2.9&&num(h.value)?h.value:null;
   // Retain observed multiple as anchor; temper it towards the long-run reference. No universal 30x cliff.
   pe=clip(ref.reduce((a,b)=>a+b,0)/ref.length,5,60);
  }
 }
 if(!positiveNumber(eps)){
  const v=i.revenue_scenario;if(!v||!positiveNumber(v.revenue_per_share)||!positiveNumber(v.peer_multiple)||!num(v.debt_per_share)||!num(v.growth))return null;
  kind='營收 × EV/Sales（情境）';fallback=true;eps=v.revenue_per_share;raw=v.growth;histGrowth=null;pe=v.peer_multiple;debt=v.debt_per_share;
 }
 const cap=x.profile==='financial'?25:35, growth=clip(num(histGrowth)?.6*clip(raw,-25,cap)+.4*clip(histGrowth,-25,cap):raw,-25,cap);
 const specs=[['bear',.75,clip(growth-12,-35,25),pe*.7,0],['base',1,growth,pe,3],['bull',1.15,clip(growth+10,-20,45),pe*1.2,5]];
 let out={raw,histGrowth,growth,pe,refs:ref.length,eps,fallback,kind};
 for(const [key,mult,g,m,stable] of specs){
   let v=eps*mult;
   // FY+1 EPS is treated as year one; revenue starts at TTM. Growth decays in three phases.
   for(let y=kind.startsWith('EPS')?2:1;y<=years;y++){const w=y<=3?1:y<=6?.65:Math.max(0,.65*(10-y)/4);v*=1+(g*w+stable*(1-w))/100}
   const target=Math.max(0,v*m-debt),multiple=target/x.price;
   out[key]={target,multiple,cagr:(multiple**(1/years)-1)*100};
 }
 return out;
}
function longScenario(x,years){
 if(!x||isETF(x))return x?legacyLongScenario(x,years):null;
 const a=settings[x.ticker]||defaultFor(x.ticker),d=valuationDisplay(x,composite(x,a),a);
 if(years===5&&d.scenarioOnly&&Array.isArray(d.exitPrices)&&d.exitPrices.length===3&&positiveNumber(x.price)&&d.exitPrices.every(v=>num(v)&&v>=0)){
  const out={kind:d.name+'（期末）',fallback:true,research:!!d.research,growth:d.growth??null,pe:d.anchor?.v??null};
  ['bear','base','bull'].forEach((k,i)=>{const target=d.exitPrices[i],multiple=target/x.price;out[k]={target,multiple,cagr:(multiple**.2-1)*100}});return out;
 }
 return legacyLongScenario(x,years)||raLong(x,years,a);
}
function riskSnapshot(x){
 const h=x?.health||{},r=x?.market_risk||{},flags=h.flags||[],missing=[];
 const valid=r.observations>=200&&num(r.volatility_1y)&&num(r.max_drawdown_1y)&&num(Date.parse(r.as_of))&&Date.now()-Date.parse(r.as_of)<=14*864e5;
 const healthReady=x?.profile==='standard'&&h.coverage>=5&&freshStock(x);
 if(!healthReady)missing.push(isETF(x)?'ETF 不適用公司財務健康（請看持倉及產業曝險）':x?.profile==='financial'?(x.bank_rating?.coverage>=70?'已提供銀行信用分析；換股安全門檻仍需可比口徑':'銀行信用資料覆蓋有限'):'財務指標 '+(h.coverage||0)+'/'+(h.expected||8)+'；至少需 5 項');
 if(!valid)missing.push('一年歷史風險：'+(r.observations||0)+' 個交易日或日期過舊');
 const fields=Object.entries(h.metrics||{}).filter(([,v])=>!num(v)).map(([k])=>k);
 if(fields.length)missing.push('缺少財務欄位：'+fields.join('、'));
 return {ready:healthReady&&valid,healthReady,marketReady:valid,missing,major:flags.some(f=>f.level==='high'),warnings:flags.length,vol:valid?r.volatility_1y:null,drawdown:valid?r.max_drawdown_1y:null,status:h.status||'財務待評估'};
}
function positionImpact(source,target,part,fee){
 const x=data.stocks[source],y=data.stocks[target],h=holdings[source];
 if(!isHeld(source)||!quoteReady(x)||!quoteReady(y)||x.currency!==y.currency)return {missing:[!isHeld(source)?source+' 未輸入持股數':'換出／換入股價或幣別待確認']};
 const gross=h.qty*x.price*part,net=gross*(1-fee),missing=[];
 let total=0,targetValue=0,targetSector=0,unknownSector=[];
 for(let s of Object.keys(holdings).filter(isHeld)){
  const p=data.stocks[s];if(!p?.currency){missing.push(s+' 缺幣別');continue}if(p.currency!==x.currency)continue;
  if(!quoteReady(p)){missing.push(s+' 缺有效報價');continue}let v=holdings[s].qty*p.price;total+=v;if(s===target)targetValue+=v;
  if(!p.sector)unknownSector.push(s);else if(p.sector===y.sector)targetSector+=v;
 }
 let denom=total-gross*fee,complete=!missing.length&&denom>0;
 return {gross,net,shares:net/y.price,weight:complete?(targetValue+net)/denom*100:null,sector:complete&&y.sector&&x.sector&&!unknownSector.length?(targetSector-(x.sector===y.sector?gross:0)+net)/denom*100:null,currency:x.currency,missing:[...missing,...unknownSector.map(s=>s+' 缺產業分類'),...(!y.sector?[target+' 缺產業分類']:[])]};
}
function compareRotation(source,target,years,goal,part,fee){
 const x=data.stocks[source],y=data.stocks[target],a=longScenario(x,years),b=longScenario(y,years);
 if(!x||!y||source===target||!x.currency||x.currency!==y.currency||!a||!b)return null;
 const ar=riskSnapshot(x),br=riskSnapshot(y),impact=positionImpact(source,target,part,fee);
 const net=k=>((b[k].multiple*(1-fee))**(1/years)-1)*100;
 const delta=net('base')-a.base.cagr,down=net('bear')-a.bear.cagr,up=net('bull')-a.bull.cagr;
 const c=composite(y,settings[target]||defaultFor(target)),issues=[],checks=[];
 const check=(name,state,note)=>checks.push({name,state,note});
 const returnsPass=goal==='safety'?down>=2&&delta>=-2:goal==='growth'?delta>=3&&up>=3&&down>=-2:delta>=3&&down>=0;
 check('情境報酬',returnsPass?'good':'rich',returnsPass?'達成所選報酬門檻':'未達所選報酬門檻');
 const comparable=ar.marketReady&&br.marketReady;
 const worse=comparable&&(br.vol>ar.vol+5||br.drawdown<ar.drawdown-5);
 const safer=comparable&&br.vol<=ar.vol&&br.drawdown>=ar.drawdown&&(br.vol<=ar.vol-5||br.drawdown>=ar.drawdown+5);
 check('歷史價格風險',!comparable?'uncertain':worse?'rich':safer?'good':'neutral',!comparable?'待補歷史資料':worse?'波動／回撤較大':safer?'歷史風險較低':'未見明顯惡化');
 const healthKnown=ar.healthReady&&br.healthReady,financialBad=br.major||(healthKnown&&br.warnings>ar.warnings&&!ar.major)||(y.buffett?.known>=8&&y.buffett.passed<5);
 check('財務安全性',financialBad?'rich':!healthKnown?'uncertain':'good',financialBad?'候選有不利財務指標':!healthKnown?'財務覆蓋率有限':'候選未見較差財務警示');
 const over=num(c.sell)&&y.price>=c.sell,verified=(c.families||0)>=2&&num(c.spread)&&c.spread<=.75&&!a.fallback&&!b.fallback;
 check('估值信度',over?'rich':verified?'good':'uncertain',over?'候選高於高估門檻':verified?'兩類模型且分歧有限':'模型有限或情境假設較多');
 const concentration=num(impact.weight)&&impact.weight>30||num(impact.sector)&&impact.sector>60&&x.sector!==y.sector&&!isETF(y);
 check('持倉集中度',concentration?'rich':num(impact.weight)&&num(impact.sector)?'good':'uncertain',concentration?'換入後集中度較高':num(impact.weight)&&num(impact.sector)?'未超過研究門檻':'持倉比例尚未完整');
 if(!ar.ready)issues.push(...ar.missing.map(v=>source+'：'+v));if(!br.ready)issues.push(...br.missing.map(v=>target+'：'+v));
 if(!verified)issues.push(target+' 估值：'+(c.families||0)+' 類；分歧 '+(num(c.spread)?fmt(c.spread*100)+'%':'未確認')+(a.fallback||b.fallback?'；使用替代情境':''));
 issues.push(...impact.missing);
 const bad=financialBad||over||concentration||(!returnsPass)||worse||(goal==='safety'&&comparable&&!safer);
 const unknown=checks.some(k=>k.state==='uncertain')||(goal==='safety'&&!safer);
 const verdict=bad?'有實質取捨':unknown?'模型偏向候選，待確認':'值得深入比較';
 const reason=bad?'已有不利條件，請對照下方比較':unknown?'報酬條件有優勢，尚未完成所有風險檢查':'報酬及已知風險條件均符合';
 return {target,a,b,ar,br,impact,delta,down,up,netBase:net('base'),netBear:net('bear'),netBull:net('bull'),eligible:!bad&&!unknown,checks,issues,verdict,reason,bad,unknown,score:goal==='safety'?down:goal==='growth'?delta+up*.25:delta+down*.25};
}
function rotationPosition(s){
 const h=holdings[s]||{},x=data.stocks[s]||{},p=x.price;
 if(!isHeld(s)){$('my-position').innerHTML='<p class="hint">尚未記錄股數，可直接比較情境報酬。</p>';return}
 const value=positiveNumber(p)?h.qty*p:null,basis=positiveNumber(h.cost)?h.qty*h.cost:null,pl=num(value)&&num(basis)?value-basis:null;
 $('my-position').innerHTML='<h3>我的持倉</h3><div class="price-grid">'+tile('股數',fmt(h.qty))+tile('平均成本 '+(x.currency||''),fmt(h.cost))+tile('目前市值',fmt(value))+tile('未實現損益',num(pl)?fmt(pl)+' ('+fmt(pl/basis*100)+'%)':'—')+'</div>';
}
let rotationPreviousSource=null;
function rotationView(){
 const s=$('stock').value,x=data.stocks[s];rotationPosition(s);exposureView();
 const years=Number($('rotation-years').value)||5,goal=$('rotation-goal').value||'growth',part=(Number($('rotation-part').value)||25)/100,rawFee=$('rotation-fee').value,fee=Number(rawFee)/100;
 const a=longScenario(x,years);portfolioScenario(years);portfolioRiskView();
 const candidates=list().filter(t=>t!==s&&data.stocks[t]?.currency&&data.stocks[t].currency===x?.currency);
 const comparisons=rawFee!==''&&num(fee)&&fee>=0&&fee<=.2?candidates.map(t=>compareRotation(s,t,years,goal,part,fee)).filter(Boolean).sort((a,b)=>Number(a.bad)-Number(b.bad)||b.score-a.score):[];
 const pct=v=>num(v)?fmt(v)+'%':'—';
 $('rotation-source').innerHTML=a?'<div class="price-grid">'+tile(years+'年悲觀',pct(a.bear.cagr))+tile(years+'年中性',pct(a.base.cagr))+tile(years+'年樂觀',pct(a.bull.cagr))+tile('樂觀期末倍數',fmt(a.bull.multiple)+'×')+'</div><p class="hint">'+esc(a.kind)+'｜'+(a.fallback?'替代情境｜':'')+'起始成長 '+pct(a.growth)+'｜期末倍數 '+fmt(a.pe)+'×</p>':'<p class="hint">個股需有效 EPS／營收模型；ETF 請在專屬分析輸入三種報酬假設。</p>';
 let old=$('rotation-target').value;
 $('rotation-target').innerHTML='<option value="">自動優先比較</option>'+candidates.map(t=>'<option value="'+esc(t)+'">'+esc(t)+'</option>').join('');
 if(rotationPreviousSource===s&&candidates.includes(old))$('rotation-target').value=old;rotationPreviousSource=s;
 const chosen=$('rotation-target').value,best=chosen?comparisons.find(c=>c.target===chosen):comparisons[0];
 if(rawFee===''||!num(fee)||fee<0||fee>.2){$('rotation-result').textContent='請輸入有效交易成本（0–20%）。';$('rotation-list').innerHTML='';return}
 if(!best){$('rotation-result').textContent='暫無可比較的同幣別情境報酬；請查看資料信度及更新狀態。';$('rotation-list').innerHTML='';return}
 const i=best.impact,klass=best.bad?'rich':best.unknown?'neutral':'good',prefer=best.delta>0?best.target:best.delta<0?s:'兩者相近';
 $('rotation-result').innerHTML='<div class="verdict '+klass+'"><strong>'+esc(best.verdict)+'：'+esc(s)+' → '+esc(best.target)+'</strong><div class="price-grid">'+tile('中性年化差距',fmt(best.delta)+' pp')+tile('悲觀年化差距',fmt(best.down)+' pp')+'</div><p>中性報酬模型偏向 '+esc(prefer)+'。'+esc(best.reason)+'。</p></div><div class="checks">'+best.checks.map(k=>'<div><b>'+esc(k.name)+'</b><span class="signal '+k.state+'">'+esc(k.note)+'</span></div>').join('')+'</div>'+(best.issues.length?'<details><summary>資料缺口與估值細節</summary><ul>'+best.issues.map(v=>'<li>'+esc(v)+'</li>').join('')+'</ul></details>':'')+'<details><summary>報酬與風險明細</summary><div class="wrap"><table><thead><tr><th>指標</th><th>續抱 '+esc(s)+'</th><th>換入 '+esc(best.target)+'</th></tr></thead><tbody>'+[['模型',best.a.kind,best.b.kind],['悲觀年化',pct(best.a.bear.cagr),pct(best.netBear)],['中性年化',pct(best.a.base.cagr),pct(best.netBase)],['樂觀年化',pct(best.a.bull.cagr),pct(best.netBull)],['波動率 1年',pct(best.ar.vol),pct(best.br.vol)],['最大回撤 1年',pct(best.ar.drawdown),pct(best.br.drawdown)],['財務',best.ar.status,best.br.status],['期末倍數',fmt(best.a.pe),fmt(best.b.pe)],['起始成長',pct(best.a.growth),pct(best.b.growth)]].map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></details>'+(num(i.gross)?'<div class="price-grid">'+tile('換出市值 '+i.currency,fmt(i.gross))+tile('換入股數（扣成本）',fmt(i.shares))+tile('續抱期末市值',fmt(i.gross*best.a.base.multiple))+tile('換入期末市值',fmt(i.net*best.b.base.multiple))+'</div><p>候選占部位 '+pct(i.weight)+'｜產業占比 '+pct(i.sector)+'</p>':'<p class="hint">輸入股數後可試算換股金額；不影響相對報酬比較。</p>');
 $('rotation-list').innerHTML='<div class="wrap"><table><thead><tr><th>候選</th><th>中性差距</th><th>悲觀差距</th><th>狀態</th></tr></thead><tbody>'+comparisons.map(c=>'<tr><td>'+esc(c.target)+'</td><td>'+fmt(c.delta)+' pp</td><td>'+fmt(c.down)+' pp</td><td>'+esc(c.verdict)+'</td></tr>').join('')+'</tbody></table></div>'+(candidates.length>comparisons.length?'<p class="hint">另 '+(candidates.length-comparisons.length)+' 檔未建立報酬模型。</p>':'');
}

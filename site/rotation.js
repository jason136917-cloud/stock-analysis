'use strict';
// Long-horizon scenario comparison, not a calibrated return forecast.
function positiveNumber(v){return num(v)&&v>0}
function freshStock(x,now=Date.now()){
 if(!x||!positiveNumber(x.price)||!x.currency||x.error||x.fund_error||qualityBlocked(x)||x.research_version!=='4.6')return false;
 let q=num(x.quote_time)?x.quote_time*1000:NaN,f=Date.parse(x.fund_stamp);
 return num(q)&&num(f)&&now-q<=5*864e5&&now-f<=14*864e5&&!(x.profile==='standard'&&(!num(Date.parse(x.filing))||now-Date.parse(x.filing)>210*864e5));
}
function clip(v,lo,hi){return Math.max(lo,Math.min(hi,v))}
function longScenario(x,years){
 const e=x?.peg_detail||{},i=x?.valuation_inputs||{};
 if(!freshStock(x)||!['standard','financial'].includes(x.profile)||!x.valuation_eligible||!positiveNumber(e.fy0)||!positiveNumber(e.fy1)||!(e.fy0_analysts>=2&&e.fy1_analysts>=2)||!positiveNumber(e.fy1_pe))return null;
 // FY+1 multiple establishes the provider's currency/methodology gate.
 const ref=[positiveNumber(i.historical_pe)?i.historical_pe:null,positiveNumber(i.peer_pe)?i.peer_pe*1.03:null].filter(positiveNumber);
 let fallback=false;if(!ref.length){const p=scenarioPE(x);if(p?.basis!=='FY+1')return null;ref.push(p.multiples[1]*1.03);fallback=true}
 const raw=(e.fy1/e.fy0-1)*100,hist=x.annual_data?.cagr?.eps,histGrowth=hist?.years>=2.9&&num(hist.value)?hist.value:null,growth=clip(num(histGrowth)?.6*clip(raw,-15,25)+.4*clip(histGrowth,-15,25):raw,-15,25), pe=Math.min(30,ref.reduce((a,b)=>a+b,0)/ref.length);
 const specs=[['bear',.75,clip(growth-10,-25,20),pe*.75,0],['base',1,growth,pe,3],['bull',1.15,clip(growth+8,-15,35),Math.min(35,pe*1.15),5]];
 let out={raw,histGrowth,growth,pe,refs:ref.length,eps:e.fy1,fallback};
 for(const [key,epsMult,g,m,stable] of specs){
   let eps=e.fy1*epsMult;
   for(let y=2;y<=years;y++){let w=Math.max(0,1-(y-2)/4);eps*=1+(g*w+stable*(1-w))/100}
   let target=eps*m, multiple=target/x.price;
   out[key]={target,multiple,cagr:(multiple**(1/years)-1)*100};
 }
 return out;
}
function riskSnapshot(x){
 const h=x?.health||{},r=x?.market_risk||{},flags=h.flags||[];
 const valid=r.observations>=200&&num(r.volatility_1y)&&num(r.max_drawdown_1y)&&num(Date.parse(r.as_of))&&Date.now()-Date.parse(r.as_of)<=14*864e5;
 return {ready:x?.profile==='standard'&&h.coverage>=5&&valid,major:flags.some(f=>f.level==='high'),warnings:flags.length,vol:valid?r.volatility_1y:null,drawdown:valid?r.max_drawdown_1y:null,status:h.status||'資料不足'};
}
function positionImpact(source,target,part,fee){
 const x=data.stocks[source],y=data.stocks[target],h=holdings[source];
 if(!isHeld(source)||!freshStock(x)||!freshStock(y)||x.currency!==y.currency)return null;
 const gross=h.qty*x.price*part,net=gross*(1-fee);
 let total=0,targetValue=0,targetSector=0,complete=!!y.sector;
 for(let s of Object.keys(holdings).filter(isHeld)){
  const p=data.stocks[s];if(!p?.currency){complete=false;continue}if(p.currency!==x.currency)continue;
  if(!freshStock(p)||!p.sector){complete=false;continue}let v=holdings[s].qty*p.price;total+=v;if(s===target)targetValue+=v;if(p.sector===y.sector)targetSector+=v;
 }
 let denom=total-gross*fee;
 return {gross,net,shares:net/y.price,weight:complete&&denom>0?(targetValue+net)/denom*100:null,sector:complete&&denom>0?(targetSector-(x.sector===y.sector?gross:0)+net)/denom*100:null,currency:x.currency};
}
function compareRotation(source,target,years,goal,part,fee){
 const x=data.stocks[source],y=data.stocks[target],a=longScenario(x,years),b=longScenario(y,years);
 if(!x||!y||source===target||!x.currency||x.currency!==y.currency||!a||!b)return null;
 const ar=riskSnapshot(x),br=riskSnapshot(y),impact=positionImpact(source,target,part,fee);
 const net=k=>((b[k].multiple*(1-fee))**(1/years)-1)*100;
 const delta=net('base')-a.base.cagr,down=net('bear')-a.bear.cagr,up=net('bull')-a.bull.cagr;
 const c=composite(y,settings[target]||defaultFor(target)),reason=[];
 if(!ar.ready||!br.ready)reason.push('財務或歷史風險資料不足');
 if(y.buffett?.known>=8&&y.buffett.passed<5)reason.push('候選 Buffett 風格財務篩選通過不足 5 項');
 if(br.major)reason.push('候選有重大財務警示');
 if(br.warnings>ar.warnings&&!ar.major)reason.push('候選財務警示較多');
 if(a.fallback||b.fallback)reason.push('使用低信度情境倍數，不能支持積極換股');
 if((c.families||0)<2||c.spread>.75||!num(c.sell)||y.price>=c.sell)reason.push('候選估值未交叉確認或偏高');
 if(!impact||!num(impact.weight)||!num(impact.sector))reason.push('未有完整同幣別持倉資料');
 else {if(impact.weight>30)reason.push('候選換股後占同幣別部位逾 30%');if(impact.sector>60&&x.sector!==y.sector)reason.push('換股增加集中於單一產業（逾 60%）')}
 const notWorse=ar.ready&&br.ready&&br.vol<=ar.vol+5&&br.drawdown>=ar.drawdown-5;
 const safer=ar.ready&&br.ready&&br.vol<=ar.vol&&br.drawdown>=ar.drawdown&&(br.vol<=ar.vol-5||br.drawdown>=ar.drawdown+5||br.warnings<ar.warnings||ar.major&&!br.major);
 const passes=goal==='safety'?down>=2&&delta>=-2&&safer:goal==='growth'?delta>=3&&up>=3&&down>=-2&&notWorse:delta>=3&&down>=0&&notWorse;
 if(!passes)reason.push('未達所選目標的報酬與風險改善門檻');
 return {target,a,b,ar,br,impact,delta,down,up,netBase:net('base'),netBear:net('bear'),netBull:net('bull'),eligible:reason.length===0,reason,score:goal==='safety'?down:goal==='growth'?delta+up*.25:delta+down*.25};
}
function rotationPosition(s){
 const h=holdings[s]||{},x=data.stocks[s]||{},held=isHeld(s),c=x.currency||'',p=x.price;
 if(!held){$('my-position').innerHTML='<p class="hint">尚未記錄實際持股。可輸入股數及平均成本，啟用個人換股試算。</p>';return}
 const value=positiveNumber(p)?h.qty*p:null,basis=positiveNumber(h.cost)?h.qty*h.cost:null,pl=num(value)&&num(basis)?value-basis:null,ret=num(pl)?pl/basis*100:null;
 $('my-position').innerHTML='<h3>我的持倉</h3><div class="price-grid">'+tile('股數',fmt(h.qty))+tile('平均成本 '+c,fmt(h.cost))+tile('目前市值 '+c,fmt(value))+tile('未實現損益 '+c,num(pl)?(pl>=0?'+':'')+fmt(pl)+' ('+fmt(ret)+'%)':'—')+'</div><p class="hint">'+(freshStock(x)?'':'行情可能過舊。')+'成本為交易幣別，未含股利、稅費與匯率變化。'+(!positiveNumber(h.cost)?' 請補上平均成本。':'')+'</p>';
}
let rotationPreviousSource=null;
function rotationView(){
 const s=$('stock').value,x=data.stocks[s];rotationPosition(s);
 const years=Number($('rotation-years').value)||5,goal=$('rotation-goal').value||'balanced',part=(Number($('rotation-part').value)||25)/100,rawFee=$('rotation-fee').value,fee=Number(rawFee)/100;
 const a=longScenario(x,years),r=riskSnapshot(x);portfolioScenario(years);
 const candidates=list().filter(t=>t!==s&&data.stocks[t]?.currency&&data.stocks[t].currency===x?.currency);
 const comparisons=rawFee!==''&&num(fee)&&fee>=0&&fee<=.2?candidates.map(t=>compareRotation(s,t,years,goal,part,fee)).filter(Boolean).sort((a,b)=>Number(b.eligible)-Number(a.eligible)||b.score-a.score):[];
 const pct=v=>num(v)?fmt(v)+'%':'—';
 $('rotation-source').innerHTML=a?'<div class="price-grid">'+tile(years+'年悲觀年化',pct(a.bear.cagr))+tile(years+'年中性年化',pct(a.base.cagr))+tile(years+'年樂觀年化',pct(a.bull.cagr))+tile('樂觀期末倍數',fmt(a.bull.multiple)+'×')+'</div><p class="hint">目前 '+esc(s)+'：近期 EPS 預估成長 '+pct(a.raw)+'，中性起始成長假設 '+pct(a.growth)+'，期末 P/E '+fmt(a.pe)+' 倍。1 年波動 '+pct(r.vol)+'；最大回撤 '+pct(r.drawdown)+'，'+esc(r.status)+'。'+(a.fallback?' 採假設倍數，僅供情境比較。':'')+'</p>':'<p class="hint">原持股缺有效預估 EPS、估值倍數或新鮮行情，無法建立長期報酬情境。</p>';
 let old=$('rotation-target').value;
 $('rotation-target').innerHTML='<option value="">自動選擇優先比較對象</option>'+candidates.map(t=>'<option value="'+esc(t)+'">'+esc(t)+'</option>').join('');
 if(rotationPreviousSource===s&&candidates.includes(old))$('rotation-target').value=old;else $('rotation-target').value='';
 rotationPreviousSource=s;
 const chosen=$('rotation-target').value,best=chosen?comparisons.find(c=>c.target===chosen):comparisons[0];
 if(rawFee===''||!num(fee)||fee<0||fee>.2){$('rotation-result').innerHTML='<p class="warn">請輸入 0–20% 交易總成本。</p>';$('rotation-list').innerHTML='';return}
 if(!best){$('rotation-result').innerHTML='<div class="verdict uncertain"><strong>暫不給換股建議</strong><p>缺少可比較的同幣別股票或資料不足。可先新增觀察名單並完整更新。</p></div>';$('rotation-list').innerHTML='';return}
 const label=best.eligible?'值得進一步評估部分換股':'尚無足夠證據支持換股';
 let i=best.impact;
 $('rotation-result').innerHTML='<div class="verdict '+(best.eligible?'good':'uncertain')+'"><strong>'+esc(label)+'：'+esc(s)+' → '+esc(best.target)+'</strong><p>中性情境年化差距 '+fmt(best.delta)+' 個百分點；悲觀差距 '+fmt(best.down)+' 個百分點。</p><p>'+esc(best.eligible?'符合所選研究門檻，仍須自行檢視公司前景及真實交易稅費。':best.reason.join('；'))+'</p></div><div class="wrap"><table><thead><tr><th>比較指標</th><th>續抱 '+esc(s)+'</th><th>換入 '+esc(best.target)+'</th></tr></thead><tbody>'+[['悲觀年化',pct(best.a.bear.cagr),pct(best.netBear)],['中性年化',pct(best.a.base.cagr),pct(best.netBase)],['樂觀年化',pct(best.a.bull.cagr),pct(best.netBull)],['樂觀期末倍數',fmt(best.a.bull.multiple)+'×',fmt(best.b.bull.multiple*(1-fee))+'×'],['1 年波動率',pct(best.ar.vol),pct(best.br.vol)],['1 年最大回撤',pct(best.ar.drawdown),pct(best.br.drawdown)],['財務警示',best.ar.status,best.br.status],['中性期末 P/E',fmt(best.a.pe),fmt(best.b.pe)],['近期 EPS 預估成長',pct(best.a.raw),pct(best.b.raw)],['歷史 EPS CAGR（≥3年）',pct(best.a.histGrowth),pct(best.b.histGrowth)]].map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+(i?'<div class="price-grid">'+tile('換出市值 '+i.currency,fmt(i.gross))+tile('扣成本後可買入股數',fmt(i.shares))+tile('續抱期末市值（中性）',fmt(i.gross*best.a.base.multiple))+tile('換入期末市值（中性）',fmt(i.net*best.b.base.multiple))+'</div><p class="hint">僅計換出部分；換股後候選占同幣別部位 '+pct(i.weight)+'，候選產業占 '+pct(i.sector)+'。假設可買零股。</p>':'<p class="hint">尚未記錄原持股或行情不足，無法計算金額與集中度。</p>')+'<p class="hint">換入報酬已扣輸入的一次性交易成本，並非真實可實現報酬。沒有任何交易被執行。</p>';
 $('rotation-list').innerHTML='<div class="wrap"><table><thead><tr><th>候選</th><th>年化差距</th><th>悲觀差距</th><th>結果</th></tr></thead><tbody>'+comparisons.map(c=>'<tr><td>'+esc(c.target)+'</td><td>'+fmt(c.delta)+' pp</td><td>'+fmt(c.down)+' pp</td><td>'+esc(c.eligible?'可深入研究':c.reason.join('；'))+'</td></tr>').join('')+'</tbody></table></div>'+ (candidates.length>comparisons.length?'<p class="hint">'+(candidates.length-comparisons.length)+' 檔因情境資料不足未列入。</p>':'');
}

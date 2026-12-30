'use strict';
function scenarioPE(x){
 const p=x?.valuation_inputs?.scenario?.pe;
 if(!p||!num(p.eps)||p.eps<=0||!Array.isArray(p.multiples)||p.multiples.length!==3||!p.multiples.every(v=>num(v)&&v>0))return null;
 return {label:p.label,basis:p.basis,eps:p.eps,multiples:p.multiples,values:p.multiples.map(v=>v*p.eps),peers:p.peers||[]};
}
function transitionDCF(t,g,r,terminal){
 if(!t||!num(t.revenue_per_share)||t.revenue_per_share<=0||!num(t.start_margin)||r-terminal<.0199999999||!num(g)||!num(r)||!num(terminal))return null;
 let result=[];
 for(const margin of t.target_margins||[]){
  let rev=t.revenue_per_share,pv=0,flow=0;
  for(let y=1;y<=10;y++){
   let w=y<=5?1:(10-y)/5;rev*=1+Math.max(-.1,Math.min(.2,g))*w+terminal*(1-w);
   flow=rev*(t.start_margin+(margin-t.start_margin)*Math.min(1,y/5));pv+=flow/(1+r)**y;
  }
  pv+=flow*(1+terminal)/(r-terminal)/(1+r)**10;
  result.push(pv);
 }
 return result.length===3&&result.every(num)?result:null;
}
function valuationDisplay(x,c,a){
 if(num(c.fair)&&freshStock(x))return {...c,scenarioOnly:false};
 const research=raDisplay(x,c,a);if(research?.manual)return research;
 const specialized=sectorDisplay(x,c,a);if(specialized)return specialized;
 if(research)return research;
 if(SCENARIO_ONLY.has(x?.ticker))return {models:c.models||[],families:c.families||0,scenarioOnly:false};
 const p=scenarioPE(x);
 if(!p||!scenarioReady(x)||!validSettings(a))return {models:c.models||[],families:c.families||0,scenarioOnly:false};
 return {...c,name:p.label,fair:p.values[1],buy:p.values[0],sell:p.values[2],scenarioOnly:true};
}
function qualityBlocked(x){return !!(x?.quality?.blocked||x?.quote_quality?.blocked)}
function coverageView(x,c,a){
 const p=SCENARIO_ONLY.has(x?.ticker)?null:scenarioPE(x),i=SCENARIO_ONLY.has(x?.ticker)?{}:x?.valuation_inputs||{},ev=i.scenario?.ev,t=i.scenario?.turn,issues=[...(x?.quality?.warnings||[]),...(x?.quote_quality?.warnings||[])],d=valuationDisplay(x,c,a);
 const v=validSettings(a)?transitionDCF(t,a.g/100,a.r/100,a.tg/100):null;
 let cash=x?.currency||'',m=v=>num(v)?fmt(v)+' '+cash:'—',ranged=(label,values)=>'<tr><td>'+esc(label)+'</td>'+values.map(v=>'<td>'+esc(m(v))+'</td>').join('')+'</tr>';
 let s='<p class="hint">交叉檢查：'+(c.families||0)+' 類模型'+(issues.length?'；'+esc(issues.join('；')):'')+'。同類倍數不是獨立估值證據。情境不是已驗證合理價，不觸發買點或換股通知。</p>';
 if(x?.profile==='unsupported')s+='<p>ETF／REIT 等缺少專屬 NAV 或 FFO 資料，不套用個股估值。</p>';
 if(d.name)s+='<p class="hint">估值情境：'+esc(d.name)+'，請見'+(d.research?'研究輔助估值':'個股專屬模型')+'。</p>';
 if(p||ev||v){
  s+='<div class="wrap"><table><thead><tr><th>估值情境</th><th>保守</th><th>中性</th><th>樂觀</th></tr></thead><tbody>'+(p?ranged(p.label,p.values):'')+(ev?ranged('指定同業 EV/EBITDA（粗估）',ev.values):'')+(v?ranged('現金流改善 DCF（壓力測試）',v):'')+'</tbody></table></div>';
  if(p)s+='<p class="hint">EPS 基礎 '+esc(p.basis)+' '+fmt(p.eps)+'；P/E 假設 '+p.multiples.map(fmt).join(' / ')+' 倍'+(p.peers.length>=2?'；指定參考 '+p.peers.map(z=>esc(z.ticker)+' '+fmt(z.multiple)+'x').join('、'):'；依標示之歷史參考或固定假設')+'。跨產業／財年可能不直接可比。</p>';
  if(ev)s+='<p class="hint">EV/EBITDA 參考：'+ev.peers.map(z=>esc(z.ticker)+' '+fmt(z.multiple)+'x').join('、')+'；扣淨負債，未調整優先股及少數股權。</p>';
  if(v)s+='<p class="hint">現金流率由 '+fmt(t.start_margin*100)+'% 於五年內假設改善至 '+t.target_margins.map(z=>fmt(z*100)+'%').join(' / ')+'；非公司指引，不假設必然轉正；負現值不等於實際清算價。</p>';
 }else if(!d.research&&!d.scenarioOnly)s+='<p class="hint">缺正值 EPS 或合適的現金流與產業估值資料，未產生替代情境。</p>';
 if(num(d.fair))s+='<h3>'+ (d.scenarioOnly?'情境中值折扣（僅試算）':'安全邊際參考')+'</h3><div class="grid">'+[20,30,40].map(k=>tile(k+'% 折扣',m(d.fair*(1-k/100)))).join('')+'</div><p class="hint">由'+(d.scenarioOnly?'假設情境中值':'綜合估值')+'單純打折，並非買進指令；正式價格區間仍使用既有保守門檻。</p>';
 $('coverage-details').innerHTML=s;
}

function annualPEView(x){
 let p=(x?.annual_reference_pe||[]).filter(z=>num(z[1])&&z[1]>0);
 if(!p.length)return '<p class="hint">年度 EPS 歷史 P/E 另類參考：資料不足。</p>';
 let a=p.map(z=>z[1]).sort((a,b)=>a-b),m=(a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2;
 return '<h3>年度 EPS 歷史 P/E 參考（非 TTM）</h3><p>'+fmt(m)+' 倍中位數｜'+p.length+' 個月｜'+esc(p[0][0])+' 至 '+esc(p.at(-1)[0])+'</p><p class="hint">年度財報期末後 120 日起算，不是實際公布日；不納入正式估值、不作回測。</p>';
}

function coverageGaps(x,c,d){
 if(!x?.price)return ['缺報價'];
 if(isETF(x))return d?.fair?[]:['缺基金專屬輸入'];
 const out=[],i=x.valuation_inputs||{};
 if(!positiveNumber(d?.fair))out.push(raMissingReason(x));
 if(x.adr_status&&!x.adr_reference)out.push(x.adr_status);
 if(x.quality?.blocked)out.push(...(x.quality.warnings||['財務口徑需核對']));
 if(!x.filing)out.push('缺有效財報日期');
 if(!x.valuation_eligible&&!x.adr_reference)out.push('財報／交易幣別或資產類型不一致');
 if(!positiveNumber(x.revenue_ttm))out.push('缺四季營收');
 if(!positiveNumber(x.shares))out.push('缺股數');
 if(!num(x.net_debt))out.push('缺同季淨負債');
 if(!positiveNumber(i.fcf_per_share))out.push('缺正值正常化 FCF');
 if(!positiveNumber(i.peer_pe))out.push('缺兩檔有效同業 P/E');
 if(!positiveNumber(i.historical_pe))out.push('缺足夠 TTM 歷史 P/E');
 return [...new Set(out)];
}
function referenceGap(x,d){
 if(isETF(x)||!scenarioReady(x)&&!d?.research&&!(x?.adr_reference&&quoteReady(x))||!positiveNumber(d?.fair)||!positiveNumber(x?.price))return '—';
 const z=(x.price/d.fair-1)*100;
 return (z>=0?'+':'')+fmt(z)+'%'+(d.scenarioOnly?'（情境）':'');
}

// Presentation only. Never feeds the trading/notification qualification checks.
function valuationBadge(x,d,originalLabel,originalKind){
 const fallback={label:originalLabel,kind:originalKind};
 if(isETF(x)||!quoteReady(x)||!positiveNumber(d?.fair)||(!d.prospectus&&x.quality?.blocked)||x.health?.flags?.some(f=>f.level==='high'))return fallback;
 const usable=d.scenarioOnly?(scenarioReady(x)||d.research||!!x.adr_reference):freshStock(x);
 if(!usable)return fallback;
 const gap=(x.price/d.fair-1)*100;
 const label=gap>10+1e-9?'高估':gap< -10-1e-9?'低估':'合理區';
 return {label,kind:label==='高估'?'rich':label==='低估'?'good':'neutral',reference:originalKind==='uncertain'||d.scenarioOnly,reason:originalLabel,gap};
}
function updateNoticeGroups(payload){
 const alerts=Array.isArray(payload?.alerts)?payload.alerts.filter(v=>typeof v==='string'):[];
 const reports=alerts.filter(v=>/:\s*財報期間變更\s*$/.test(v));
 const failures=[...new Set(Array.isArray(payload?.failures)?payload.failures.filter(v=>typeof v==='string'):[])];
 const primary=new Set(Array.isArray(payload?.watch)?payload.watch:[]);
 return {reports,prices:alerts.filter(v=>!reports.includes(v)),primary:failures.filter(v=>primary.has(v)),other:failures.filter(v=>!primary.has(v))};
}

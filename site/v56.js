'use strict';
// Dated issuer anchors. Newer validated issuer observations take precedence.
const V56_BOND_REF={BND:[5.11,'2026-12-28',5.7],BNDW:[4.41,'2026-11-30',6.1],BNDX:[3.76,'2026-12-28',6.5]};
const ANT_PROSPECTUS='https://d18rn0p25nwr6d.cloudfront.net/CIK-0002130357/fc74bbe5-3795-4e9a-84b0-c1a6da5e9e0a.html';
function antIPOScenario(x,a,o){
 if(!quoteReady(x)||x.currency!=='USD'||!/anthropic/i.test(x.name||'')||!validSettings(a))return null;
 const period='2026-09-30',age=Date.now()-Date.parse(period);
 // Do not silently reuse an IPO share count after a subsequent financial period.
 if(age<0||age>210*864e5||Date.parse(x.filing)>Date.parse(period))return null;
 const shares=13366642274,rev=35282e6,g=o.g??35,m=o.m??5,dil=o.dil??8,r=a.r/100;
 const base=positiveNumber(o.target)?o.target*1e6:rev*(1+g/100)**5;
 const exitPrices=[.55,1,1.65].map((f,i)=>base*f*m*[.6,1,1.4][i]/(shares*(1+[dil+4,dil,Math.max(0,dil-3)][i]/100)**5));
 const values=exitPrices.map((v,i)=>v/(1+[r+.04,r,Math.max(.06,r-.02)][i])**5);
 return ssResult('Anthropic IPO 營收 × P/S（折現）',values,'官方招股書：截至 2026-09-30 TTM 營收 352.82 億美元；IPO 完成後 Class A + Class N 經濟權益股數 133.666 億股。假設營收年增 '+fmt(g)+'%、期末 P/S '+fmt(m)+'×、年稀釋 '+fmt(dil)+'%、折現率 '+fmt(a.r)+'%；若自訂第5年營收，以該數值為準。P/S 為股權倍數，不再另扣淨負債。',{research:true,prospectus:true,exitPrices,growth:g,source:ANT_PROSPECTUS,secondary:'股數為 IPO 完成時已發行經濟權益股數（非完全稀釋）；未來稀釋為假設。更新財報後必須重新核對股數與營收。'});
}
function bondCarry(x){
 const r=V56_BOND_REF[x.ticker],o=x.official?.fields||{},base=r?{value:r[0],as_of:r[1],url:'https://advisors.vanguard.com/investments/products/'+x.ticker.toLowerCase(),status:'dated'}:null;
 const durSeed=r?{value:r[2],as_of:'2026-11-30'}:null;
 const newest=(a,b)=>[a,b].filter(f=>officialFresh(f,90)).sort((a,b)=>b.as_of.localeCompare(a.as_of))[0];
 const y=newest(o.sec_yield,base),di=newest(o.duration,durSeed),input=bondInputs(x);
 return {y:finiteIn(y?.value,0,20)?y:null,duration:finiteIn(input.duration,.01,50)?input.duration:di?.value??null,source:input.duration!==null?input.durationSource:di?'Vanguard '+di.as_of:'未取得'};
}
function assetResearchSummary(x){
 if(!isETF(x)||assetKind(x)!=='bond')return null;
 const ready=quoteReady(x),h=x.etf?.history,draw=riskSnapshot(x).drawdown;
 if(x.ticker==='BOXX'){
  const q=h?.returns?.['3M'],days=(Date.parse(q?.to)-Date.parse(q?.from))/864e5;
  const hist=finiteIn(q?.value_pct,-20,20)&&days>=80&&days<=100&&raDate(q.to,14)?(Math.pow(1+q.value_pct/100,365/days)-1)*100:null;
  const manual=sectorSettings.BOXX?.cashRate,rate=finiteIn(manual,-10,25)?manual:hist;
  const rates=ready&&num(rate)?[rate-1,rate,rate+1]:null;
  return {kind:'cash',rate:ready?rate:null,actual:q?.value_pct,source:num(manual)?'自訂扣費後總報酬假設':'近三月歷史總報酬年化（外推假設）',rates,wealth:rates?.map(v=>x.price*(1+v/100)**5),draw};
 }
 const b=bondCarry(x),d=b.duration,y=b.y?.value,valid=ready&&positiveNumber(d)&&num(y),wealth=valid?[100,0,-100].map(bp=>x.price*(1+y/100)**5*(1-d*bp/10000)):null;
 return {kind:'bond',rate:y,duration:d,source:b.y?'30 日 SEC Yield｜'+b.y.as_of:'缺少90日內 SEC Yield',url:b.y?.url,durationSource:b.source,wealth,rates:wealth?.map(v=>((v/x.price)**.2-1)*100),stress:ready&&positiveNumber(d)?[x.price*(1-d*.01),x.price*(1+d*.01)]:null,draw};
}
function assetTotalDetail(x){
 const f=assetResearchSummary(x);if(!f)return '';
 const p=v=>num(v)?fmt(v)+'%':'—';
 return '<h3>五年總報酬情境</h3><div class="grid">'+tile(f.kind==='bond'?'30 日 SEC 殖利率':'年化報酬假設',p(f.rate))+['悲觀','中性','樂觀'].map((key,i)=>tile(key+'年化',p(f.rates?.[i]))).join('')+'</div><p class="hint">'+esc(f.source)+(f.url?'｜<a href="'+esc(f.url)+'" target="_blank" rel="noopener">發行商</a>':'')+'。'+(f.kind==='bond'?'假設收益率不變、收益再投入，第五年利率變動 +100／0／−100 bp；以現行存續期間近似，不含額外信用與匯率衝擊。SEC Yield 非保證報酬。':'假設每年報酬固定、再投入，悲觀／樂觀各 ±1 個百分點；不是未來利率預測。')+'</p>';
}
function renderAssetCard(r,group){
 const f=r.fund,p=v=>num(v)?fmt(v)+'%':'—',cash=v=>num(v)?fmt(v)+' '+esc(r.x.currency||''):'—';
 return '<article class="lab-stock"><div class="lab-stock-head"><button class="lab-symbol" data-lab-symbol="'+esc(r.s)+'">'+esc(r.s)+'</button><span class="signal '+(f.rates?'neutral':'uncertain')+'">'+(f.rates?'總報酬情境':'缺總報酬輸入')+'</span></div><div class="lab-name">'+esc(r.x.name||r.s)+' · '+esc(group)+'</div><div class="lab-metrics">'+tile('股價',cash(r.x.price))+tile(f.kind==='bond'?'30 日 SEC Yield':'近3月歷史總報酬',p(f.kind==='bond'?f.rate:f.actual))+tile(f.kind==='bond'?'存續期間（年）':'年化假設',f.kind==='bond'?fmt(f.duration):p(f.rate))+tile('5 年中性年化（總報酬）',p(f.rates?.[1]))+tile('5 年悲觀／樂觀年化',p(f.rates?.[0])+' / '+p(f.rates?.[2]))+tile(f.kind==='bond'?'利率 ±100bp 價格範圍':'5 年中性期末等值',f.kind==='bond'?cash(f.stress?.[0])+' – '+cash(f.stress?.[1]):cash(f.wealth?.[1]))+tile('一年最大回撤',p(f.draw))+'</div><p class="hint">'+esc(f.source)+'｜'+(f.kind==='bond'?'利率情境，非合理價':'現金策略情境，非合理價')+'</p></article>';
}

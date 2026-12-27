'use strict';
function isCryptoFund(x){return isETF(x)&&(['IBIT','FBTC','BITB'].includes(x.ticker)||x.etf?.asset_kind==='crypto')}
function bookScenario(x,o){
 if(!positiveNumber(x.book))return null;
 const m=o.pb??1.5;
 return ssResult('BRK.B 帳面價值倍數情境',[.8,1,1.2].map(k=>x.book*m*k),'報告每股帳面價值 × 自訂 P/B '+fmt(m)+' 倍 ±20%；非實測歷史倍數。保險與投資組合、營運企業價值可能與帳面價值不同。');
}
function insuranceScenario(x,o){
 const rev=ssRevenue(x);if(!rev||!positiveNumber(x.shares))return null;
 const margin=o.margin??3,pe=o.pe??15;if(margin<=0)return null;
 return ssResult('健康保險正常化獲利情境',[Math.max(0,margin-3)*.75,margin,(margin+3)*1.25].map(m=>rev.v*m/100/x.shares*pe),'以 '+rev.basis+' × 假設淨利率（'+fmt(Math.max(0,margin-3))+' / '+fmt(margin)+' / '+fmt(margin+3)+'%）與 P/E 中值 '+fmt(pe)+' 倍。未自動取得醫療損失率 MLR、風險調整與監管資本；不可當作完整保險估值。');
}
function treasuryScenario(x,o){
 if(!quoteReady(x)||x.currency!=='USD'||![o.btc,o.btcPrice,o.senior,o.cash,o.shareM].every(num)||o.btc<=0||o.btcPrice<=0||o.senior<0||o.cash<0||o.shareM<=0)return null;
 let values=[.6,1,1.4].map(k=>Math.max(0,(o.btc*o.btcPrice*k/1e6+o.cash-o.senior)/o.shareM));
 return ssResult('MSTR BTC 淨資產情境',values,'自訂 BTC 數量、BTC 價格、非 BTC 現金、負債與優先請求權、完全稀釋普通股數；BTC ±40%。不含軟體業務及其他資產，非完整股權估值。輸入須為同日資料。',{secondary:'中性淨資產倍數（現價 / 情境中值）：'+fmt(x.price/values[1])+'×'});
}
function cryptoView(s,x,a){
 let f=x.etf||{},h=f.history||{},cur=x.currency||'',pct=v=>num(v)?fmt(v)+'%':'—',money=v=>num(v)?fmt(v)+' '+esc(cur):'—',v=ssETF(x,a);
 $('summary').innerHTML='<div class="summary-heading"><h2>'+esc(x.name||s)+'</h2><span class="signal neutral">比特幣信託</span></div><div class="price-grid">'+tile('目前股價',money(x.price))+tile('基金 NAV',money(f.nav))+tile('年費用率',pct(f.expense_pct))+tile('最大回撤',pct(h.drawdown_pct))+'</div><p class="hint">行情 '+date(num(x.quote_time)?x.quote_time*1000:x.quote_stamp)+'；NAV 取供應商快照，不保證同時點。</p>';
 $('etf-panel').innerHTML='<h3>比特幣價格情境</h3>'+(v?'<div class="grid">'+['悲觀 −40%','中性 0%','樂觀 +40%'].map((k,i)=>tile(k,money(v.values[i]))).join('')+'</div><p>'+esc(v.detail)+'</p>':'<p>報價尚未更新。</p>')+'<h3>歷史總報酬</h3><div class="grid">'+['1M','3M','6M','1Y','3Y','5Y'].map(k=>tile(k,pct(h.returns?.[k]?.value_pct))).join('')+tile('年化波動',pct(h.volatility_pct))+'</div><p class="hint">無企業獲利和現金流，不使用 P/E、PEG 或 DCF；比較類似現貨 BTC 基金。</p>';
}
function peerDashboard(s,x){
 const el=$('peer-dashboard');if(!el)return;let peers=data.groups?.[s]?.peers||[];
 if(!s||!peers.length){el.hidden=true;el.innerHTML='';return}
 el.hidden=false;
 let ids=[s,...peers],isFund=isETF(x),p=v=>num(v)?fmt(v)+'%':'—';
 let rows=isFund?[
 ['價格（各自幣別）',x=>quoteReady(x)?fmt(x.price)+' '+(x.currency||''):'—'],
 ['費用率',x=>freshStock(x)?p(x.etf?.expense_pct):'—'],
 ['3M 總報酬',x=>freshStock(x)?p(x.etf?.history?.returns?.['3M']?.value_pct):'—'],
 ['1Y 最大回撤',x=>freshStock(x)?p(x.etf?.history?.drawdown_pct):'—'],
 ['存續期間（年）',x=>freshStock(x)&&assetKind(x)==='bond'?fmt(bondInputs(x).duration):'—'],
 ['到期殖利率',x=>freshStock(x)&&assetKind(x)==='bond'?p(bondInputs(x).ytm):'—'],
 ['組合 P/E',x=>freshStock(x)&&!assetKind(x)&&!isCryptoFund(x)?fmt(x.etf?.pe):'—']
 ]:[
 ['價格（各自幣別）',x=>quoteReady(x)?fmt(x.price)+' '+(x.currency||''):'—'],
 ...['P/E','Forward PE','Forward PEG','P/B','P/S','EV/EBITDA','營收YoY%','ROE%','營業利益率%','FCF殖利率%','12M%'].map(k=>[k,x=>freshStock(x)?(k.endsWith('%')?p(x.metrics?.[k]):fmt(x.metrics?.[k])):'—']),
 ['財報期',x=>x?.filing||'—']
 ];
 el.innerHTML='<h2>同業／相近業務比較</h2>'+(['VGLT','BNDW','BND'].includes(s)?'<p class="hint">此代號依截圖名稱與價格核對推定，請確認券商實際代號。</p>':'')+'<p class="hint">'+esc(data.screen_groups?.[s]||x?.industry||'')+'｜比較對象可能有業務、地區或資產結構差異；相近公司僅供參考，正式估值仍依模型的可比性門檻。</p><div class="wrap"><table><thead><tr><th>指標</th>'+ids.map(z=>'<th>'+esc(z)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(([label,fn])=>'<tr><td>'+esc(label)+'</td>'+ids.map(z=>'<td>'+esc(fn(data.stocks?.[z]))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div><p class="hint">— 表示資料缺漏、不適用或已過期。報價幣別不同不直接比較價格；跨幣財報不硬算每股合理價。</p>';
}

function adrScenario(x,o){
 const r=x?.adr_reference,loc=data.stocks?.[r?.local],t=Date.now();
 if(!r||!quoteReady(x)||!scenarioReady(loc)||!loc.valuation_eligible||!positiveNumber(r.factor)||!num(r.fx_time)||t-r.fx_time*1000< -3600e3||t-r.fx_time*1000>5*864e5)return null;
 // Use original-share model and verified conversion only once; ADR quote may trade at a premium.
 if(x.ticker==='SKHY'){
  const v=cycleModel(loc,{pe:o.pe??15});if(v)return ssResult('SKHY 本地股週期情境 → ADR 美元',v.values.map(n=>n*r.factor),v.detail+'；每 ADR 對應 '+r.units_per_adr+' 普通股，匯率 '+fmt(r.local_per_usd)+' '+r.currency+'/USD。',{secondary:'ADR 與本地股可能有折溢價。'});
 }
 const annual=loc.annual_data?.rows?.[0],eps=positiveNumber(loc.eps)?loc.eps:loc.annual_data?.currency===loc.currency&&positiveNumber(annual?.eps)?annual.eps:null;
 if(!positiveNumber(eps))return null;
 const epsBasis=positiveNumber(loc.eps)?'TTM EPS':'年度 EPS '+annual.date;
 const hp=(loc.historical_pe||[]).map(z=>z[1]).filter(v=>positiveNumber(v)&&v>=3&&v<=80);
 const m=o.pe??(hp.length>=12?ssMedian(hp):({TSM:18,NVO:20,ASML:25,SKHY:15}[x.ticker]||18));
 const basis=num(o.pe)?'自訂 P/E':hp.length>=12?'本地股歷史 P/E 中位數':'固定研究假設（非歷史中值）';
 return ssResult('本地股 EPS × P/E → ADR 美元',[.75,1,1.25].map(k=>eps*m*k*r.factor),r.local+' 本地股 '+epsBasis+' '+fmt(eps)+' '+r.currency+'；'+basis+' '+fmt(m)+' 倍；每 ADR 對應 '+r.units_per_adr+' 普通股，匯率 '+fmt(r.local_per_usd)+' '+r.currency+'/USD；不預測折溢價及未來匯率。');
}

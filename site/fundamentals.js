'use strict';
function validateSettingsMap(o){if(!o||typeof o!=='object'||Array.isArray(o))throw Error('invalid assumptions');let out={};for(let [s,a] of Object.entries(o)){if(!tickerOK(s)||!validSettings(a))throw Error('invalid assumptions');out[s]=a}return out}
function pegDisplay(x){
 const e=x?.peg_detail||{},m=x?.metrics||{};
 if(num(e.forward_peg)&&e.forward_peg>0&&num(x.price)&&num(e.fy1)&&e.fy1>0&&num(e.fy_growth)&&e.fy_growth>0)return fmt(x.price/e.fy1/e.fy_growth)+'（自算）';
 if(num(m['PEG (Yahoo)'])&&m['PEG (Yahoo)']>0)return '—；Yahoo 原始 PEG '+fmt(m['PEG (Yahoo)'])+'（口徑未確認）';
 if(num(m['Historical PEG (annual)'])&&m['Historical PEG (annual)']>0)return '—；歷史年度 PEG '+fmt(m['Historical PEG (annual)']);
 return '—（'+(e.reason||'待更新')+'）';
}
function fundamentalView(s,x){
 const hist=x?.annual_data||{},b=x?.buffett||{},rows=hist.rows||[],c=hist.cagr||{},d=x?.dcf_data||{};
 const metrics=[['revenue','營收'],['net_income','淨利'],['eps','稀釋 EPS'],['cfo','營業現金流'],['capex','資本支出'],['fcf','自由現金流'],['sbc','股票薪酬'],['debt','總負債（有息債務）'],['equity','股東權益'],['shares','稀釋平均股數']];
 // Values in reporting currency, millions except per-share data.
 const cell=(k,v)=>num(v)?fmt(k==='eps'?v:v/1e6):'—';
 $('fundamentals').innerHTML='<h3>Buffett 風格財務檢查</h3><p>'+esc(b.note||'待完整更新')+'</p>'+((b.items||[]).length?'<div class="grid">'+tile('通過 / 可評估',b.passed+' / '+b.known)+tile('缺資料',10-b.known)+'</div><div class="wrap"><table><thead><tr><th>項目</th><th>數值</th><th>門檻</th><th>判定</th></tr></thead><tbody>'+b.items.map(i=>'<tr><td>'+esc(i.name)+'</td><td>'+fmt(i.value)+'</td><td>'+esc(i.threshold)+'</td><td><span class="signal '+(i.status==='pass'?'good':i.status==='fail'?'rich':'uncertain')+'">'+(i.status==='pass'?'通過':i.status==='fail'?'未達':'缺資料')+'</span></td></tr>').join('')+'</tbody></table></div>':'')+'<h3>年度財報及 CAGR</h3><p class="hint">'+rows.length+' 個年度期末｜報告幣別 '+esc(hist.currency||'—')+'｜'+(hist.five_year_span?'涵蓋約五年（仍依個別欄位有效期間計算）':'不足完整五年，不填補缺年')+'。除 EPS 外皆用百萬單位。</p>'+ (rows.length?'<div class="wrap"><table><thead><tr><th>財報期</th>'+rows.map(r=>'<th>'+esc(r.date)+'</th>').join('')+'<th>CAGR</th></tr></thead><tbody>'+metrics.map(([k,label])=>'<tr><td>'+esc(label)+'</td>'+rows.map(r=>'<td>'+cell(k,r[k])+'</td>').join('')+'<td>'+ (c[k]?fmt(c[k].value)+'% ('+esc(c[k].years)+'年)':'—')+'</td></tr>').join('')+'</tbody></table></div>':'<p>尚無年度財報。</p>')+'<h3>DCF 現金流基礎</h3><p>'+esc(d.reason||'待更新')+'。每股保守基礎 '+fmt(d.fcf_per_share)+'；扣 SBC 的 TTM 每股現金流 '+fmt(d.ttm_adjusted_per_share)+'。</p><p class="hint">未計量護城河與管理層品質；不適用的產業及缺資料不計零分。</p>';
}
const ALERTKEY='portfolio-lab-notified-v45';
async function enableAlerts(){
 if(!('Notification' in window)){$('alert-status').textContent='此瀏覽器不支援一般網站通知（部分手機需其他推播方式）；可使用網頁警示或選配 Telegram。';return}
 try{let p=await Notification.requestPermission();$('alert-status').textContent=p==='granted'?'已允許：網頁開啟時偵測進入價格區間。':'尚未允許瀏覽器通知。';if(p==='granted')checkAlerts()}catch{$('alert-status').textContent='無法啟用通知，請使用網頁警示。'}
}
function checkAlerts(){
 if(typeof window==='undefined'||!('Notification' in window)||Notification.permission!=='granted')return;
 try{let old=JSON.parse(localStorage.getItem(ALERTKEY)||'{}');
 for(let s of list()){
  let x=data.stocks[s],c=composite(x,settings[s]||defaultFor(s));if(!x||!freshStock(x))continue;
  let [label,,kind]=conclusion(x,c);if(kind==='uncertain')continue;
  let zone=kind==='good'&&label==='安全邊際區'?'buy':kind==='rich'?'sell':'neutral';
  if(zone!=='neutral'&&old[s]!==zone){new Notification(s+' '+(zone==='buy'?'進入買進參考區':'進入高估警戒區'),{body:fmt(x.price)+' '+(x.currency||'')+'，參考門檻 '+fmt(zone==='buy'?c.buy:c.sell)+'；非交易指令。',tag:s+'-'+zone})}
  old[s]=zone;
 }
 localStorage.setItem(ALERTKEY,JSON.stringify(old))}catch{$('alert-status').textContent='通知未成功；可查看網頁警示。'}
}

function portfolioScenario(years){
 const totals={},missing=[];
 for(let s of Object.keys(holdings).filter(isHeld)){
   const x=data.stocks[s],h=holdings[s];if(!quoteReady(x)){missing.push(s);continue}
   const a=totals[x.currency]??={value:0,covered:0,scenarioValue:0,bear:0,base:0,bull:0};
   const v=h.qty*x.price;a.value+=v;let sc=longScenario(x,years);
   if(sc){a.covered+=v;if(sc.fallback)a.scenarioValue+=v;for(let k of ['bear','base','bull'])a[k]+=v*sc[k].multiple}
 }
 $('portfolio-scenarios').innerHTML=Object.entries(totals).map(([currency,a])=>'<p><strong>'+esc(currency)+'｜'+years+' 年</strong> · 可估部位 '+fmt(a.covered/a.value*100)+'%'+(a.scenarioValue>0?'（其中假設倍數占全部已有報價市值 '+fmt(a.scenarioValue/a.value*100)+'%）':'')+(a.covered>0?'｜中性年化 '+fmt(((a.base/a.covered)**(1/years)-1)*100)+'%｜悲觀 '+fmt(((a.bear/a.covered)**(1/years)-1)*100)+'%｜樂觀 '+fmt(((a.bull/a.covered)**(1/years)-1)*100)+'%':'｜無可估模型')+'</p>').join('')+(missing.length?'<p class="hint">行情缺漏未計入：'+esc(missing.join(', '))+'</p>':'')+'<p class="hint">只有資料足夠的部位，並非全資產預期報酬；不含股息、現金及匯率。</p>';
}

function dcfSensitivity(f,g,r,t,valid){
 if(!valid||!num(f)||f<=0)return '<p class="hint">未取得合格的現金流基礎，DCF 和 Reverse DCF 不強算。</p>';
 let rates=[r-.02,r,r+.02],growth=[Math.max(-.9,g-.05),g,Math.min(.5,g+.05)];
 let total=dcf(f,g,r,t),flow=f;for(let y=1;y<=10;y++){let w=y<=5?1:Math.max(0,(9-y)/4);flow*=1+g*w+t*(1-w)}
 let share=flow*(1+t)/(r-t)/(1+r)**10/total*100;
 return '<h3>DCF 敏感度（成長率 × 折現率）</h3><p class="hint">終值占估值 '+fmt(share)+'%'+(share>75?'，估值高度依賴長期假設。':'。')+' 若逆向 DCF 無解，代表超出 -90%～50% 的起始成長率搜尋範圍。</p><div class="wrap"><table><thead><tr><th>成長率 / 折現率</th>'+rates.map(v=>'<th>'+fmt(v*100)+'%</th>').join('')+'</tr></thead><tbody>'+growth.map(v=>'<tr><td>'+fmt(v*100)+'%</td>'+rates.map(rr=>'<td>'+fmt(dcf(f,v,rr,t))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}

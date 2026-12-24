'use strict';
// Private data stays in this browser unless user explicitly copies the optional email configuration.
const PALKEY='portfolio-lab-personal-alert-rules-v51', PASTKEY='portfolio-lab-personal-alert-state-v51';
const ALABEL={model_sell:'模型減碼參考',model_buy:'模型買進參考',manual_sell:'自訂減碼價',manual_buy:'自訂買進價',profit:'獲利目標',loss:'成本跌幅',eps:'EPS 預期下修',risk:'重大財務警示',drawdown:'近一年高點回撤',rotation:'換股比較機會'};
const ARDEFAULT={model:true,risk:true,rotation:false,sell:null,buy:null,profit:null,loss:null,drawdown:null};
let alertRules={},alertEditorTicker=null;
function validAlertRule(a){
 return !!a&&['model','risk','rotation'].every(k=>typeof a[k]==='boolean')&&['sell','buy','profit','loss','drawdown'].every(k=>a[k]===null||(Number.isFinite(a[k])&&a[k]>0&&a[k]<=(['loss','drawdown'].includes(k)?100:k==='profit'?10000:1e9)))&&(!a.buy||!a.sell||a.buy<a.sell);
}
try{let a=JSON.parse(localStorage.getItem(PALKEY)||'{}');for(const [s,v] of Object.entries(a))if(/^[A-Z0-9^][A-Z0-9.^=-]{0,19}$/.test(s)&&validAlertRule(v))alertRules[s]=v}catch{}
function validateAlertRulesMap(o){if(!o||typeof o!=='object'||Array.isArray(o))throw Error('invalid alert rules');let a={};for(const [s,v] of Object.entries(o)){if(!tickerOK(s)||!validAlertRule(v))throw Error('invalid alert rule');a[s]=v}return a}
function ruleFor(s){return alertRules[s]||{...ARDEFAULT}}
function qualifiedAlertModel(x,c){
 return freshStock(x)&&x.profile==='standard'&&c.families>=2&&num(c.spread)&&c.spread<=.75&&positiveNumber(c.buy)&&positiveNumber(c.sell)&&x.health?.coverage>=5&&!(x.health?.flags||[]).some(f=>f.level==='high');
}
function recentDrawdown(x){
 const a=(x?.adjusted_history||[]).filter(z=>Array.isArray(z)&&positiveNumber(z[1])&&num(Date.parse(z[0]))).slice(-252);
 if(a.length<200||Date.now()-Date.parse(a.at(-1)[0])>7*864e5||Date.parse(a.at(-1)[0])>Date.now()+864e5)return null;
 return (1-a.at(-1)[1]/Math.max(...a.map(v=>v[1])))*100;
}
function holdingAlertChecks(s,x,h,r,a){
 const out={};const add=(k,status,detail,threshold=null)=>out[k]={status,detail,threshold};
 if(!h||!positiveNumber(h.qty))return out;
 const q=quoteReady(x)&&!!x.currency,f=freshStock(x),p=x?.price,c=composite(x,a),validCost=positiveNumber(h.cost);
 if(r.model){let ok=qualifiedAlertModel(x,c);add('model_sell',ok?p>=c.sell:null,ok?'模型門檻 '+fmt(c.sell):'需兩類估值、財務及報價通過檢查',ok?c.sell:null);add('model_buy',ok?p<=c.buy:null,ok?'模型門檻 '+fmt(c.buy):'估值未達自動通知資格',ok?c.buy:null)}
 if(r.sell!==null)add('manual_sell',q?p>=r.sell:null,'自訂 '+fmt(r.sell),r.sell);
 if(r.buy!==null)add('manual_buy',q?p<=r.buy:null,'自訂 '+fmt(r.buy),r.buy);
 if(r.profit!==null){let v=validCost?h.cost*(1+r.profit/100):null;add('profit',q&&validCost?p>=v:null,'成本報酬 ≥ '+r.profit+'%',v)}
 if(r.loss!==null){let v=validCost?h.cost*(1-r.loss/100):null;add('loss',q&&validCost?p<=v:null,'較成本下跌 ≥ '+r.loss+'%',v)}
 if(r.drawdown!==null){let d=f?recentDrawdown(x):null;add('drawdown',num(d)?d>=r.drawdown:null,'近 252 日調整收盤高點回撤 '+(num(d)?fmt(d)+'%':'待更新')+'；門檻 '+r.drawdown+'%')}
 if(r.risk){let v=x?.metrics?.['EPS預估變動30D%'];add('eps',f&&num(v)?v<=-10:null,'30日 EPS 預估變動 '+(num(v)?fmt(v)+'%':'—')+'；門檻 −10%');let ok=f&&x.profile==='standard'&&x.health?.coverage>=5,flags=x?.health?.flags||[];add('risk',ok?flags.some(z=>z.level==='high'):null,ok&&flags.some(z=>z.level==='high')?flags.filter(z=>z.level==='high').map(z=>z.message).join('、'):'重大財務檢查')}
 if(r.rotation){let candidates=list().filter(t=>t!==s&&data.stocks[t]?.currency===x?.currency);let years=Number($('rotation-years')?.value)||5,goal=$('rotation-goal')?.value||'growth',part=(Number($('rotation-part')?.value)||25)/100,fee=Number($('rotation-fee')?.value)/100;let results=f&&num(fee)&&fee>=0&&fee<=.2?candidates.map(t=>compareRotation(s,t,years,goal,part,fee)).filter(Boolean):[];let best=results.filter(v=>v.eligible).sort((a,b)=>b.score-a.score)[0];
 add('rotation',best?true:results.length&&results.every(v=>v.bad)?false:null,best?s+' → '+best.target+'；中性差 '+fmt(best.delta)+' pp':'尚無通過完整風險門檻的候選')}
 return out;
}
function savedAssumptions(s){return settings[s]||defaultFor(s)}
function privateAlertRows(){return Object.keys(holdings).filter(isHeld).map(s=>{let h=holdings[s],x=data.stocks?.[s],r=ruleFor(s),checks=holdingAlertChecks(s,x,h,r,savedAssumptions(s));return {s,h,x,r,checks}})}
function loadAlertEditor(s){alertEditorTicker=s;let a=ruleFor(s);for(const k of ['model','risk','rotation'])$('pa-'+k).checked=a[k];for(const k of ['sell','buy','profit','loss','drawdown'])$('pa-'+k).value=a[k]??''}
function personalAlertView(){
 let picker=$('pa-ticker');if(!picker)return;
 let rows=privateAlertRows(),ids=rows.map(z=>z.s),selected=picker.value;
 picker.innerHTML=ids.map(s=>'<option>'+esc(s)+'</option>').join('');
 if(ids.includes(selected))picker.value=selected;
 $('pa-editor').hidden=!ids.length;
 if(picker.value!==alertEditorTicker)loadAlertEditor(picker.value);
 const count=rows.reduce((n,z)=>n+Object.values(z.checks).filter(c=>c.status===true).length,0);
 $('pa-count').textContent=!rows.length?'請先記錄持股股數與成本。':count?count+' 項提醒已達條件':'目前無已觸發條件';
 $('pa-list').innerHTML=rows.map(({s,h,x,checks})=>{
  let p=x?.price,cur=x?.currency||'',ret=quoteReady(x)&&positiveNumber(h.cost)?(p/h.cost-1)*100:null,targets=Object.entries(checks).filter(([k,v])=>v.status===true),model=checks.model_sell;
  let manual=checks.manual_sell?.threshold,price=positiveNumber(manual)?manual:model?.threshold;
  let summary=targets.length?targets.map(([k,v])=>'<span class="signal rich">'+esc(ALABEL[k])+'</span> '+esc(v.detail)).join('<br>'):'<span class="signal neutral">未達條件</span>';
  if(!targets.length&&Object.values(checks).some(v=>v.status===null))summary+='<small> 部分資料待更新／不適用</small>';
  return '<div class="pa-row"><div class="pa-head"><button class="secondary" data-pa-inspect="'+esc(s)+'">'+esc(s)+'</button><strong>'+esc(fmt(ret))+(num(ret)?'%':'')+'</strong></div><div class="grid">'+tile('現價 '+cur,fmt(p))+tile('成本 '+cur,fmt(h.cost))+tile('模型減碼參考',fmt(model?.threshold))+tile('自訂減碼價',fmt(manual))+'</div><p>'+summary+'</p><details><summary>查看全部條件與分批試算</summary><div class="checks">'+Object.entries(checks).map(([k,v])=>'<div><b>'+esc(ALABEL[k])+'</b><span>'+esc(v.status===true?'已達條件':v.status===false?'未達':'待確認')+' · '+esc(v.detail)+(num(v.threshold)?' · '+fmt(v.threshold):'')+'</span></div>').join('')+'</div>'+(positiveNumber(price)?'<p>以'+(positiveNumber(manual)?'自訂價':'模型門檻')+' '+fmt(price)+' '+esc(cur)+' 試算（未扣稅費，可含零股）</p><div class="wrap"><table><thead><tr><th>比例</th><th>股數</th><th>賣出資金</th><th>毛損益</th></tr></thead><tbody>'+[.25,.5,1].map(z=>'<tr><td>'+z*100+'%</td><td>'+fmt(h.qty*z)+'</td><td>'+fmt(h.qty*z*price)+'</td><td>'+fmt(positiveNumber(h.cost)?h.qty*z*(price-h.cost):null)+'</td></tr>').join('')+'</tbody></table></div>':'<p class="hint">沒有有效減碼門檻；可設定自訂價格。</p>')+'</details></div>';
 }).join('');
 document.querySelectorAll('[data-pa-inspect]').forEach(el=>el.onclick=()=>select(el.dataset.paInspect));
}
function personalBrowserCheck(){
 if(typeof Notification==='undefined'||Notification.permission!=='granted')return;
 let old={};try{old=JSON.parse(localStorage.getItem(PASTKEY)||'{}')}catch{}
 let next={};
 for(const {s,h,x,r,checks} of privateAlertRows()){
  let signature=JSON.stringify([h.qty,h.cost,r,settings[s]||null]);let previous=old[s]?.signature===signature?old[s].states||{}:{},states={...previous};
  for(const [k,v] of Object.entries(checks)){
   if(v.status===null)continue;
   if(v.status&&!previous[k])try{new Notification(s+' '+ALABEL[k],{body:fmt(x?.price)+' '+(x?.currency||'')+'｜'+v.detail,tag:'portfolio-personal-'+s+'-'+k})}catch{$('alert-status').textContent='系統通知不支援，仍可查看網站提醒。';continue}
   states[k]=v.status;
  }
  next[s]={signature,states};
 }
 try{localStorage.setItem(PASTKEY,JSON.stringify(next))}catch{}
}
async function enablePersonalAlerts(){
 if(typeof Notification==='undefined'){$('alert-status').textContent='此瀏覽器不支援通知，請用頁面提醒或 Email。';return}
 try{let p=await Notification.requestPermission();$('alert-status').textContent=p==='granted'?'已允許：網頁開啟時偵測個人提醒。':'未允許通知，仍可查看網頁。';if(p==='granted')personalBrowserCheck()}catch{$('alert-status').textContent='通知未成功。'}
}
function emailConfig(){
 let positions={};
 for(const s of Object.keys(holdings).filter(isHeld)){
  const h=holdings[s],x=data.stocks[s],r=ruleFor(s);if(!x?.currency)continue;
  positions[s]={qty:h.qty,cost:positiveNumber(h.cost)?h.cost:null,currency:x.currency,rule:{...r,rotation:false},assumptions:settings[s]||null};
 }
 return {version:1,positions};
}
async function copyEmailConfig(){
 const value=JSON.stringify(emailConfig());if(!Object.keys(emailConfig().positions).length){$('pa-copy-status').textContent='無可匯出持股（需要已知交易幣別）。';return}
 if(!confirm('此內容包含私人股數、成本和提醒設定。僅貼至 GitHub Actions 的 PORTFOLIO_ALERT_CONFIG Secret，不可貼至公開檔案。是否繼續？'))return;
 try{await navigator.clipboard.writeText(value);$('pa-copy-status').textContent='已複製。請貼到 PORTFOLIO_ALERT_CONFIG Secret。'}catch{prompt('請複製私人設定（只貼至 Secret）',value)}
}
function initPersonalAlerts(){
 $('pa-ticker').onchange=()=>loadAlertEditor($('pa-ticker').value);
 $('pa-save').onclick=()=>{let s=$('pa-ticker').value;if(!isHeld(s))return;let a={};for(const k of ['model','risk','rotation'])a[k]=$('pa-'+k).checked;for(const k of ['sell','buy','profit','loss','drawdown'])a[k]=$('pa-'+k).value===''?null:Number($('pa-'+k).value);if(!validAlertRule(a))return alert('請檢查數值（正值、跌幅 1–100%、買點低於賣點）');alertRules[s]=a;try{localStorage.setItem(PALKEY,JSON.stringify(alertRules));$('pa-save-status').textContent='已保存 '+s+'；若有設定 Email，請重新複製 Secret。'}catch{$('pa-save-status').textContent='本機保存失敗'}personalAlertView();personalBrowserCheck()};
 $('pa-reset').onclick=()=>{let s=$('pa-ticker').value;delete alertRules[s];try{localStorage.setItem(PALKEY,JSON.stringify(alertRules))}catch{}loadAlertEditor(s);personalAlertView();$('pa-save-status').textContent='已恢復預設'};
 $('pa-email-copy').onclick=copyEmailConfig;
 $('enable-alerts').onclick=enablePersonalAlerts;
}

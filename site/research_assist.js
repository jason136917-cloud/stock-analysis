'use strict';
// No live API key, no private data uploads. Sector references are dated; numeric presets are assumptions.
const RAKEY='portfolio-lab-research-v55';
let raCatalog=null,raOverrides={};
const raNumeric={growth:[-25,60],dilution:[0,30],discount:[5,50],multiple:[.1,100],margin:[0,50],eps:[.0001,100000],revenueM:[.001,1e9],sharesM:[.001,1e8],debtM:[-1e9,1e9]};
function raValidateMap(obj){
 if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('invalid research settings');
 const out={};
 for(const [s,rec] of Object.entries(obj)){
  if(!/^[A-Z0-9^][A-Z0-9.^=-]{0,19}$/.test(s)||!rec||typeof rec!=='object'||Array.isArray(rec))throw Error('invalid ticker');
  const row={};
  for(const [k,v] of Object.entries(rec)){
   if(raNumeric[k]){if(!num(v)||v<raNumeric[k][0]||v>raNumeric[k][1])throw Error('invalid '+k);row[k]=v}
   else if(k==='period'){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!num(Date.parse(v)))throw Error('invalid period');row[k]=v}
   else if(k==='source'){if(typeof v!=='string'||v.length>500||!/^https?:\/\//i.test(v))throw Error('invalid source');row[k]=v}
   else if(k==='currency'){if(typeof v!=='string'||! /^[A-Z]{3}$/.test(v))throw Error('invalid currency');row[k]=v}
   else if(k==='confirmed'){if(v!==true)throw Error('not confirmed');row[k]=true}
   else throw Error('invalid field');
  }
  out[s]=row;
 }
 return out;
}
function raInit(){try{raOverrides=raValidateMap(JSON.parse(localStorage.getItem(RAKEY)||'{}'))}catch{}}
async function raLoad(){
 try{const res=await fetch('research_assumptions.json?v=550',{cache:'no-store'});if(!res.ok)throw Error('missing');const r=await res.json();if(r.version!==1||!r.sectors||!r.stocks)throw Error('invalid');raCatalog=r}catch{raCatalog=null}
}
function raProfile(x){
 if(!raCatalog)return null;
 const s=x?.ticker,exact=raCatalog.stocks?.[s];
 if(exact)return exact;
 // Only known industry classes, never default every unknown business to tech.
 const i=(x?.industry||'').toLowerCase();
 const sector=i.includes('semiconductor equipment')?'equipment':i.includes('semiconductor')?'chip':i.includes('software')?'software':i.includes('telecom')?'telecom':i.includes('aerospace')?'aero':i.includes('computer hardware')?'hardware':null;
 return sector?{sector,mode:'earnings',growth:7,dilution:2,discount:14,margin:8,note:'由供應商產業分類套用通用研究假設。'}:null;
}
function raDate(d,days=460){const t=Date.parse(d),a=Date.now()-t;return num(t)&&a>=-864e5&&a<=days*864e5}
function raManual(x,o){
 // Entered figures are explicitly manual, do not change actual snapshot, health, alerts or formal valuation.
 return quoteReady(x)&&o.confirmed&&o.currency===x.currency&&raDate(o.period)&&/^https?:\/\//i.test(o.source||'')&&(positiveNumber(o.eps)||positiveNumber(o.revenueM)&&positiveNumber(o.sharesM));
}
function raPeerAnchor(x,key){
 const ps=(data.groups?.[x.ticker]?.peers||[]).map(s=>data.stocks?.[s]).filter(p=>scenarioReady(p)&&p.valuation_eligible&&p.industry&&p.industry===x.industry&&p.profile===x.profile&&(!/\.TW(O)?$/.test(x.ticker)||p.currency===x.currency&&/\.TW(O)?$/.test(p.ticker)));
 const rows=ps.map(p=>({ticker:p.ticker,v:key==='pe'?p.peg_detail?.fy1_analysts>=2?p.peg_detail.fy1_pe:null:key==='ps'?p.metrics?.['P/S']:positiveNumber(p.ev)&&positiveNumber(p.revenue_ttm)?p.ev/p.revenue_ttm:null})).filter(z=>positiveNumber(z.v)&&z.v<100);
 return rows.length>=2?{v:ssMedian(rows.map(z=>z.v)),label:'同產業 '+rows.map(z=>z.ticker+' '+fmt(z.v)+'×').join('、')}:null;
}
function raReference(x,ref,key,o){
 if(positiveNumber(o.multiple))return {v:o.multiple,label:'自行設定期末倍數'};
 const peer=raPeerAnchor(x,key);
 if(peer)return peer;
 if(key==='pe'&&!o.confirmed&&positiveNumber(x.valuation_inputs?.historical_pe))return {v:x.valuation_inputs.historical_pe,label:'歷史 TTM P/E 中位數作期末倍數假設'};
 if(/\.TW(O)?$/.test(x.ticker))return null;
 const v=key==='pe'?ref?.forward_pe:key==='ps'?ref?.ps:ref?.ev_sales;
 if(!positiveNumber(v))return null;
 // Normalize a single dated market observation; not a claim that the sector is fairly priced.
 return {v:Math.min(key==='pe'?50:15,v*.75),label:'2026-01 美國 '+ref.industry+' 產業基準 '+fmt(v)+'×，取75%並限制上限的期末研究假設'};
}
function raGrowth(x,p,o,kind){
 if(num(o.growth))return {v:o.growth,label:'手動假設'};
 if(o.confirmed)return {v:p.growth,label:'自訂研究起始假設（手填財報）'};
 const h=x.annual_data?.cagr?.[kind],e=x.peg_detail,values=[];
 if(h?.years>=2.9&&num(h.value))values.push(clip(h.value,-20,40));
 if(kind==='eps'&&e?.fy0_analysts>=2&&e?.fy1_analysts>=2&&num(e.fy_growth))values.push(clip(e.fy_growth,-20,40));
 const g=values.length?.65*p.growth+.35*ssMedian(values):p.growth;
 return {v:clip(g,-20,40),label:values.length?'個股歷史／預估與研究起始假設混合（35/65）':'自訂研究起始假設'};
}
function raScenario(x,a,seen=false){
 if(!raCatalog||!x||isETF(x)||!validSettings(a)||!quoteReady(x))return null;
 const p=raProfile(x),o=raOverrides[x.ticker]||{},manual=raManual(x,o);
 if(!p||p.mode==='special'||x.ticker==='ANT'&&!manual)return null;
 // Verified cross-listed shares use the local financial statements and FX exactly once.
 if(!manual&&!seen&&x.adr_reference){
  const r=x.adr_reference,loc=data.stocks?.[r.local];
  if(positiveNumber(r.factor)&&num(r.fx_time)&&Math.abs(Date.now()-r.fx_time*1000)<=5*864e5&&quoteReady(loc)&&!loc.quality?.blocked&&loc.currency===r.currency){
   const local=raScenario(loc,a,true);
   if(local&&!local.manual)return {...local,values:local.values.map(v=>v*r.factor),exitPrices:local.exitPrices.map(v=>v*r.factor),detail:local.detail+'；'+r.local+' 本地股換算，每交易股係數 '+fmt(r.factor)+'（'+r.currency+'→'+x.currency+'）',adr:true};
  }
 }
 const reported=raCatalog.issuer_facts?.[x.ticker],official=reported&&reported.currency===x.currency&&raDate(reported.period)&&!x.quality?.blocked&&(!x.financial_currency||x.financial_currency===x.currency)?reported:null;
 const auto= scenarioReady(x)&&x.valuation_eligible&&x.financial_currency===x.currency;
 if(!manual&&!auto&&!positiveNumber(official?.eps))return null;
 const ref=raCatalog.sectors[p.sector];if(!ref)return null;
 const annual=auto&&x.annual_data?.currency===x.currency&&raDate(x.annual_data?.rows?.[0]?.date)?x.annual_data.rows[0]:null;
 const e=x.peg_detail||{},eps1=auto&&positiveNumber(e.fy1)&&e.fy1_analysts>=2&&positiveNumber(e.fy1_pe)?e.fy1:null;
 let eps=manual?(o.eps||null):eps1??(auto&&num(x.eps)?x.eps:num(annual?.eps)?annual.eps:positiveNumber(official?.eps)?official.eps:null),start=manual?0:eps1?1:0;
 let rev=manual?positiveNumber(o.revenueM)?o.revenueM*1e6:null:auto&&positiveNumber(x.revenue_ttm)?x.revenue_ttm:positiveNumber(annual?.revenue)?annual.revenue:positiveNumber(official?.revenueM)?official.revenueM*1e6:null;
 let shares=manual?positiveNumber(o.sharesM)?o.sharesM*1e6:null:auto&&positiveNumber(x.shares)?x.shares:null;
 let debt=manual?num(o.debtM)?o.debtM*1e6:null:auto&&num(x.net_debt)?x.net_debt:null;
 const officialEPS=!manual&&!eps1&&!(auto&&num(x.eps))&&!num(annual?.eps)&&positiveNumber(official?.eps),officialRev=!manual&&!(auto&&positiveNumber(x.revenue_ttm))&&!positiveNumber(annual?.revenue)&&positiveNumber(official?.revenueM);
 let how=manual?'使用者確認的同幣別資料 '+o.period:eps1?'FY+1 分析師 EPS':auto&&positiveNumber(x.eps)?'TTM EPS':officialEPS?'官方 '+official.label+' '+official.period:'年度 EPS '+(annual?.date||'');
 const rbasis=manual?'手填年度／TTM 營收 '+o.period:auto&&positiveNumber(x.revenue_ttm)?'TTM 營收':officialRev?'官方 '+official.label+' '+official.period:'年度營收 '+(annual?.date||'');
 // For cyclicals, avoid peak EPS. Require three annual observations or use existing specialist separately.
 if(p.mode==='cycle'&&!manual){
  if(!auto)return null;
  const z=(x.annual_data?.rows||[]).filter(r=>num(r.eps)).slice(0,5);
  if(z.length<3)return null;
  const avg=ssMedian(z.map(r=>r.eps));
  eps=positiveNumber(avg)?avg:null;start=0;how='近 '+z.length+' 個年度 EPS 中位數（含虧損）';
 }
 const useEPS=positiveNumber(eps)&&(p.mode!=='revenue'||!positiveNumber(rev)||!positiveNumber(shares));
 let key=useEPS?'pe':num(debt)?'ev':'ps';
 if(!useEPS&&(p.mode==='bank'||!positiveNumber(rev)||!positiveNumber(shares)||p.mode==='cycle'))return null;
 const anchor=raReference(auto?x:{...x,valuation_inputs:{}},ref,key,o);if(!anchor)return null;
 const growth=raGrowth(auto?x:{},p,o,useEPS?'eps':'revenue'),g=growth.v,r=o.discount??p.discount,dil=o.dilution??p.dilution;
 const spread=manual||p.mode==='revenue'?.4:.25;
 const specs=[{g:clip(g-12,-30,50),m:anchor.v*(1-spread),r:Math.min(60,r+4),d:Math.min(35,dil+4)},{g,m:anchor.v,r,d:dil},{g:clip(g+10,-20,60),m:anchor.v*(1+spread),r:Math.max(5,r-2),d:Math.max(0,dil-3)}];
 const exitPrices=[],values=[];
 for(const q of specs){
  let v=useEPS?eps:rev;
  for(let i=start+1;i<=5;i++){const w=i<=3?1:.65;v*=1+(q.g*w+3*(1-w))/100}
  // EPS already per share: prospective per-share growth assumes share count effects included.
  const target=useEPS?v*q.m:Math.max(0,v*q.m-(key==='ev'?debt:0))/(shares*(1+q.d/100)**5);
  exitPrices.push(target);values.push(target/(1+q.r/100)**5)
 }
 if(!values.every(v=>num(v)&&v>=0)||!positiveNumber(values[1])||values[0]>values[1]||values[1]>values[2])return null;
 const name='研究 '+(useEPS?'EPS × P/E':key==='ev'?'營收 × EV/Sales':'營收 × P/S')+' 五年退出折現';
 const label=useEPS?how+' '+fmt(eps):rbasis+' '+fmt(rev/1e6)+' 百萬；股數 '+fmt(shares/1e6)+' 百萬'+(key==='ev'?'；起始淨負債 '+fmt(debt/1e6)+' 百萬（假設五年不變）':'；P/S 屬股權倍數，未計未知槓桿變化，不是把淨負債當0');
 const margin=o.margin??p.margin;
 const marginRef=!useEPS&&positiveNumber(margin)&&positiveNumber(ref.forward_pe)?Math.max(0,rev*(1+g/100)**5*(margin/100)*Math.min(50,ref.forward_pe*.75)/(shares*(1+dil/100)**5)/(1+r/100)**5):null;
 return {name,values,exitPrices,scenarioOnly:true,research:true,manual,kind:key,anchor,growth:g,discount:r,dilution:useEPS?null:dil,marginRef,margin,confidence:manual?'低｜手填資料':key==='ps'?'低｜槓桿資料缺漏':'低｜研究假設',source:manual?o.source:(useEPS&&officialEPS||!useEPS&&officialRev)?official.source:null,period:'今日折現參考',detail:label+'；期末倍數 '+fmt(anchor.v)+'×（'+anchor.label+'）；年成長 '+fmt(g)+'%（'+growth.label+'），後兩年趨向3%；折現 '+fmt(r)+'%'+(useEPS?'；EPS 成長按每股口徑，不重複扣稀釋':'；年稀釋 '+fmt(dil)+'%')+'。'+p.note};
}
function raDisplay(x,c,a){
 const z=raScenario(x,a);
 return z?{...z,fair:z.values[1],buy:z.values[0],sell:z.values[2],low:z.values[0],high:z.values[2],models:c?.models||[]}:null;
}
function raLong(x,years,a){
 if(years!==5)return null;
 const z=raScenario(x,a);if(!z||!positiveNumber(x.price))return null;
 const result={kind:z.name+'（期末，未折現）',fallback:true,research:true,growth:z.growth,pe:z.anchor.v};
 ['bear','base','bull'].forEach((k,i)=>{let target=z.exitPrices[i],multiple=target/x.price;result[k]={target,multiple,cagr:(multiple**.2-1)*100}});
 return result;
}
function raScore(x,d){
 if(!d?.scenarioOnly||!quoteReady(x)||!positiveNumber(d.fair)||isETF(x))return {score:null,discount:null,upside:null,qualified:false};
 if(!scenarioReady(x)&&!d.research&&!x.adr_reference)return {score:null,discount:null,upside:null,qualified:false};
 const discount=(d.fair-x.price)/d.fair*100;
 return {score:clip(50+discount,0,100),discount,upside:(d.fair/x.price-1)*100,qualified:false,scenario:true};
}
function raScoreText(x,c,d,qualified){
 const p=d?.scenarioOnly?raScore(x,d):priceAssessment(x,c,qualified);
 return p.scenario&&num(p.score)?fmt(p.score)+' / 100（情境）':priceScoreText(p);
}
function raMissingReason(x){
 if(!x||!positiveNumber(x.price))return '缺可用報價；無法比較現價';
 if(!quoteReady(x))return '行情時間過舊、報價失敗或交易幣別待核對';
 if(!raCatalog)return '研究設定檔未載入（請確認 site/research_assumptions.json）';
 const p=raProfile(x),o=raOverrides[x.ticker]||{};
 if(!p)return '尚無可確認的產業研究分類';
 if(p.mode==='special')return '專屬模型所需的特定資產或財務輸入不足';
 if(!raManual(x,o)&&x.quality?.blocked)return '財報口徑有疑義；請核對發行人、股數、幣別';
 if(!raManual(x,o)&&x.financial_currency!==x.currency&&!x.adr_reference)return '財報幣別與交易幣別未確認或缺 ADR 換算';
 if(p.mode==='cycle'&&(!scenarioReady(x)||(x.annual_data?.rows||[]).filter(r=>num(r.eps)).length<3))return '週期股需要至少三年同口徑 EPS（含虧損）';
 if(!scenarioReady(x)&&!raManual(x,o))return '缺有效財報日期或最新財務快照，且沒有可用同幣別官方數據';
 if(!positiveNumber(x.eps)&&(!positiveNumber(x.revenue_ttm)||!positiveNumber(x.shares)))return '缺正 EPS 或同口徑營收與普通股數';
 return '模型必要輸入、倍數或情境順序未通過檢查';
}
function raPanel(s,x,a){
 const box=$('research-assist');if(!box)return;const p=raProfile(x),z=raScenario(x,a),o=raOverrides[s]||{};
 box.hidden=!x||isETF(x)||!p||p.mode==='special';if(box.hidden){box.innerHTML='';return}
 const money=v=>num(v)?fmt(v)+' '+esc(x.currency||''):'—';
 const f=(key,label,placeholder)=>'<label>'+esc(label)+'<input data-ra="'+key+'" type="number" step="any" min="'+raNumeric[key][0]+'" max="'+raNumeric[key][1]+'" value="'+esc(o[key]??'')+'" placeholder="'+esc(placeholder??'選填')+'"></label>';
 let html='<h3>研究輔助估值</h3>';
 if(z){
  html+='<p><b>'+esc(z.name)+'</b>　<span class="signal uncertain">'+esc(z.confidence)+'</span></p><div class="grid">'+['悲觀','中性','樂觀'].map((k,i)=>tile(k+'今日折現值',money(z.values[i]))).join('')+'</div><div class="grid">'+tile('情境價格吸引力',fmt(raScore(x,{...z,fair:z.values[1]}).score)+' / 100')+tile('20% 折扣參考',money(z.values[1]*.8))+tile('30% 溢價參考',money(z.values[1]*1.3))+tile('五年樂觀／現價倍數',fmt(z.exitPrices[2]/x.price)+'×')+'</div><div class="grid">'+['悲觀','中性','樂觀'].map((k,i)=>tile('五年'+k+'年化',fmt(((z.exitPrices[i]/x.price)**.2-1)*100)+'%')).join('')+'</div><p class="hint">情境不是正式估值，不觸發自動買賣訊號。五年報酬不含配息及稅費。</p><details><summary>計算假設、來源與參考模型</summary><p>'+esc(z.detail)+'</p>'+(z.source?'<p><a href="'+esc(z.source)+'" target="_blank" rel="noopener">本次實際採用的財報來源</a></p>':'')+(num(z.marginRef)?'<p>另以假設正常化淨利率 '+fmt(z.margin)+'% × 產業 P/E 作簡化折現對照：'+money(z.marginRef)+'（未與主模型平均；此對照不另計負債/利息變動）。</p>':'')+'</details>';
 }else html+='<p class="hint">'+esc(raMissingReason(x))+'。若已找到同一交易股份、同幣別的財報，可在下方填入，產生獨立的手動情境，不更改官方快照。</p>';
 html+='<details><summary>調整研究起始假設</summary><p class="hint">留空自動採用研究假設與可用歷史資料；倍數按該模型使用 P/E、EV/Sales 或 P/S。ADR 本地換算模型的參數請在本地股設定，或提供同幣別手填資料。</p><div class="inputs">'+f('growth','前五年成長率 %',p.growth)+f('multiple','期末倍數')+f('discount','折現率 %',p.discount)+f('dilution','年稀釋率 %（營收模型）',p.dilution)+f('margin','長期淨利率 %（對照模型）',p.margin)+'</div><details><summary>手動補充財報（選填）</summary><p>請使用該交易股票同幣別的年度／TTM EPS，或合併營收與對應普通股數；不要將不同股份或非公開公司資料代入。</p><div class="inputs">'+f('eps','每股 EPS（正值）')+f('revenueM','年度／TTM 營收（百萬）')+f('sharesM','普通股數（百萬）')+f('debtM','淨負債（百萬，若已核對）')+'<label>報告期<input id="ra-period" type="date" value="'+esc(o.period||'')+'"></label><label>交易幣別<input id="ra-currency" value="'+esc(o.currency||x.currency||'')+'" maxlength="3"></label><label>公開財報來源網址<input id="ra-source" type="url" value="'+esc(o.source||'')+'" placeholder="https://..."></label></div><label><input id="ra-confirm" type="checkbox" '+(o.confirmed?'checked':'')+'> 我已核對發行人、股份、幣別及年度／TTM 口徑，僅作手動情境。</label></details><div class="actions"><button id="ra-save">儲存研究設定</button><button id="ra-reset" class="secondary">恢復研究預設</button></div></details>';
 html+='<details><summary>產業資料來源（2026 年 1 月，非即時）</summary><p>'+esc(raCatalog.description)+'</p><p><a href="'+raCatalog.sources.pe+'" target="_blank" rel="noopener">NYU 產業 P/E</a> · <a href="'+raCatalog.sources.sales+'" target="_blank" rel="noopener">NYU 營收倍數</a> · <a href="'+raCatalog.sources.method+'" target="_blank" rel="noopener">估值方法</a></p>'+(raCatalog.issuer_links?.[s]?'<p><a href="'+esc(raCatalog.issuer_links[s])+'" target="_blank" rel="noopener">公司公開財報（供核對，不必然納入數值）</a></p>':'')+'</details>';
 box.innerHTML=html;
 $('ra-save').onclick=()=>{try{
  const v={};box.querySelectorAll('[data-ra]').forEach(e=>{if(e.value!=='')v[e.dataset.ra]=Number(e.value)});
  if(['eps','revenueM','sharesM','debtM'].some(k=>Object.hasOwn(v,k))){v.period=$('ra-period').value;v.currency=$('ra-currency').value.trim().toUpperCase();v.source=$('ra-source').value.trim();v.confirmed=$('ra-confirm').checked;if(!raManual(x,v))throw Error('請確認財報來源、報告期、股份及幣別')}
  const next=raValidateMap({...raOverrides,[s]:v});localStorage.setItem(RAKEY,JSON.stringify(next));raOverrides=next;refreshViews(s)
 }catch(e){alert('無法儲存：'+e.message)}};
 $('ra-reset').onclick=()=>{try{const next={...raOverrides};delete next[s];localStorage.setItem(RAKEY,JSON.stringify(next));raOverrides=next;refreshViews(s)}catch{alert('無法儲存')}};
}

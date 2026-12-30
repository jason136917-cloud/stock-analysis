'use strict';
const bankLabels={holding_cet1:'集團 CET1',holding_car:'集團總資本比率',bank_cet1:'SoFi Bank CET1',bank_car:'SoFi Bank 總資本比率',brazil_cet1:'巴西 CET1',brazil_car:'巴西 CAR',mexico_car:'墨西哥 CAR',mexico_car_min:'墨西哥申報最低 CAR',colombia_car:'哥倫比亞 CAR',colombia_car_min:'哥倫比亞申報最低 CAR',npl15:'NU 15–90 天逾放',npl90:'NU 90+ 天逾放',coverage:'NU 90+ NPL 覆蓋率',nco:'SOFI 單季淨核銷率（未年化）',past_due_principal:'SOFI 90+ 天逾期未償本金（部分貸款）',credit_cost:'NU 單季信用成本（管理口徑）',credit_cost_est:'NU 年化信用成本率（近似自算）',nim:'淨利差 NIM',risk_nim:'風險調整後 NIM',roe:'單季 ROE'};
const bondLabels={duration:'平均存續期間',ytm:'到期殖利率 YTM',maturity:'平均有效到期年限',sec_yield:'30 日 SEC Yield'};
function officialFresh(f,days){let d=Date.parse(f?.as_of);return num(d)&&Date.now()-d>=0&&Date.now()-d<=days*864e5&&num(f?.value)}
function officialLink(f){let u=f?.url||'';return /^https:\/\/(www\.sec\.gov\/Archives\/|advisors\.vanguard\.com\/investments\/)/.test(u)?'<a href="'+esc(u)+'" target="_blank" rel="noopener">來源</a>':''}
function officialValue(f){return num(f?.value)?fmt(f.value)+(f.unit==='%'?'%':f.unit==='years'?' 年':' '+(f.unit||'')):'—'}
function officialTable(x,labels,days){
 let o=x?.official||{},fields=o.fields||{};
 return '<div class="wrap"><table><thead><tr><th>指標</th><th>數值／期別</th><th>來源及口徑</th></tr></thead><tbody>'+Object.entries(labels).map(([k,label])=>{
 let f=fields[k];return '<tr><td>'+esc(label)+'</td><td>'+officialValue(f)+(f?'<small> '+esc(f.as_of)+' · '+(officialFresh(f,days)?f.status==='verified'?'本次核對':'備援資料':'較舊')+'</small>':'')+'</td><td>'+esc(f?.scope||'尚未取得 / 不適用')+(f?.method==='自行估算'?'（非官方比率）':'')+' '+officialLink(f)+'</td></tr>'}).join('')+'</tbody></table></div>';
}
function officialHistory(x,labels){
 let o=x?.official||{},hist=o.history||{};
 let rows=Object.entries(labels).flatMap(([k,label])=>(hist[k]||[]).slice(-8).reverse().map(f=>'<tr><td>'+esc(label)+'</td><td>'+esc(f.as_of)+'</td><td>'+officialValue(f)+'</td><td>'+officialLink(f)+'</td></tr>'));
 return rows.length?'<details><summary>已取得的歷史紀錄（最多近 8 筆／指標）</summary><div class="wrap"><table><thead><tr><th>指標</th><th>基準日</th><th>數值</th><th>來源</th></tr></thead><tbody>'+rows.join('')+'</tbody></table></div></details>':'';
}
function officialBankView(s){
 if(!['SOFI','NU'].includes(s))return '';
 let a=data.stocks?.SOFI,b=data.stocks?.NU,x=data.stocks?.[s],r=x?.bank_rating||{},score=r.score,o=x?.official||{};
 const subset=(sym)=>Object.fromEntries(Object.entries(bankLabels).filter(([k])=>sym==='SOFI'?['holding_cet1','holding_car','bank_cet1','bank_car','nco','past_due_principal','nim'].includes(k):!['holding_cet1','holding_car','bank_cet1','bank_car','nco','past_due_principal'].includes(k)));
 let f=Object.entries(r.factors||{}).map(([k,z])=>tile(k+' '+z.weight+'%（覆蓋 '+z.coverage+'%）',num(z.score)?fmt(z.score)+'/100':'—')).join('');
 return '<details open><summary>銀行官方信用風險與專屬評分</summary><div class="grid">'+tile('SOFI 銀行五因子',num(a?.bank_rating?.score)?fmt(a.bank_rating.score)+'/100':'—')+tile('NU 銀行五因子',num(b?.bank_rating?.score)?fmt(b.bank_rating.score)+'/100':'—')+tile(s+' 評分覆蓋率',num(r.coverage)?fmt(r.coverage)+'%':'—')+'</div><div class="grid">'+f+'</div><p class="hint">銀行自訂分數（非 Seeking Alpha）。信用成本、逾放採原始口徑；信用趨勢只比較同公司相鄰季度，覆蓋不足 70% 或缺因子時不給總分。資本評分為啟發式，非監管合規判定。</p><h3>SOFI 官方財報</h3>'+officialTable(a,subset('SOFI'),150)+'<h3>NU 官方財報</h3>'+officialTable(b,subset('NU'),150)+'<p class="hint">SOFI 公允價值貸款損失部分進入公允價值變動，單季淨核銷率不可直接與 NU 信用成本或 NPL 比較；NU 無統一集團資本適足率。SOFI 的逾期本金是金額，不是 NPL 比率。最近查核：'+esc(o.checked_at?date(o.checked_at):'待完整更新')+'。</p>'+officialHistory(x,subset(s))+'</details>';
}
function officialBondView(x){
 if(!['BND','BNDW','BNDX','VGLT'].includes(x?.ticker))return '';
 return '<h3>Vanguard 官方債券數據</h3>'+officialTable(x,bondLabels,90)+'<p class="hint">各欄保留自己的發行商基準日。SEC Yield、YTM 與配息率不同；抓取失敗沿用已知發布值，不把抓取日期當作資料日期。最近查核：'+esc(x.official?.checked_at?date(x.official.checked_at):'待完整更新')+'。</p>'+officialHistory(x,bondLabels);
}

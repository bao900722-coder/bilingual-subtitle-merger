const $ = id => document.getElementById(id);
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = String(text); if (cls) n.className = cls; return n; };
let days = 7, requestId = 0;
function rows(id, data, empty = '暂无记录') {
  const box = $(id); box.replaceChildren();
  if (!data.length) { box.append(el('p', empty, 'muted')); return; }
  for (const [label, value] of data) { const r = el('div', null, 'row'); r.append(el('span', label), el('b', value)); box.append(r); }
}
function count(list, name) { return Number(list.find(x => x.name === name)?.n || 0); }
function metric(label, value, detail, negative = false) {
  const n = el('div', null, 'metric'); n.append(el('span', label, 'muted'), el('strong', value), el('span', detail, negative ? 'delta negative' : 'delta')); return n;
}
function chart(d) {
  const box = $('chart'); box.replaceChildren();
  const dates = [], start = new Date(d.start);
  for (let i = 0; i < days; i++) dates.push(new Date(+start + i * 86400000).toISOString().slice(0,10));
  const values = dates.map(day => Number(d.daily.find(r => r.day === day && r.name === 'page_view')?.n || 0));
  const max = Math.max(1, ...values), w = 900, h = 190, pad = 24;
  const points = values.map((v,i) => (pad+i*(w-2*pad)/Math.max(1,days-1))+','+(h-pad-v*(h-2*pad)/max)).join(' ');
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 900 215'); svg.setAttribute('role','img'); svg.setAttribute('aria-label','每日页面浏览趋势');
  for (let i=0;i<4;i++){const line=document.createElementNS(ns,'line'); const y=pad+i*(h-2*pad)/3; for(const [k,v] of Object.entries({x1:pad,x2:w-pad,y1:y,y2:y,stroke:'#dce7e2'}))line.setAttribute(k,v);svg.append(line);}
  const path=document.createElementNS(ns,'polyline'); for(const [k,v] of Object.entries({points,fill:'none',stroke:'#116e62','stroke-width':3,'stroke-linejoin':'round'}))path.setAttribute(k,v);svg.append(path);
  for(const i of [...new Set([0,Math.floor((days-1)/2),days-1])]){const t=document.createElementNS(ns,'text');t.setAttribute('x',pad+i*(w-2*pad)/Math.max(1,days-1));t.setAttribute('y',211);t.setAttribute('font-size',13);t.setAttribute('text-anchor',i===0?'start':i===days-1?'end':'middle');t.textContent=dates[i].slice(5);svg.append(t);}
  box.append(svg);
}
function render(d) {
  const pv=count(d.events,'page_view'), prev=count(d.previous,'page_view'), change=prev?((pv-prev)/prev*100).toFixed(1)+'%':'无可比基期';
  const g=d.snapshots.gsc, gscDays=g?.daily?.filter(r => r.keys?.[0]>=d.start.slice(0,10) && r.keys?.[0]<d.end.slice(0,10));
  const clicks=gscDays?.reduce((a,r)=>a+Number(r.clicks||0),0), impressions=gscDays?.reduce((a,r)=>a+Number(r.impressions||0),0);
  const complete=count(d.events,'task_complete');
  const visits=d.entrances.filter(x=>x.day>=d.start.slice(0,10)).reduce((a,x)=>a+x.n,0);
  const oldVisits=d.entrances.filter(x=>x.day<d.start.slice(0,10)).reduce((a,x)=>a+x.n,0);
  const visitChange=oldVisits?((visits-oldVisits)/oldVisits*100).toFixed(1)+'%':'无可比基期';
  $('summary').replaceChildren(metric('访问入口',visits,visitChange,visits<oldVisits),metric('页面浏览',pv,change,pv<prev),metric('搜索点击',gscDays?clicks:'未接入',gscDays?'数据截至 '+g.endDate:'Search Console'),metric('收入','$'+Number(d.orders.revenue||0).toFixed(2),d.orders.n+' 笔已支付'));
  $('range').textContent=d.start.slice(0,10)+' – '+new Date(+new Date(d.end)-86400000).toISOString().slice(0,10)+' · UTC';
  chart(d); rows('sources',d.sources.map(x=>[x.source,x.n])); rows('pages',d.pages.map(x=>[x.path,x.n]));
  rows('search',gscDays?[['曝光',impressions],['点击',clicks],['数据截至',g.endDate]]:[], 'Search Console 尚未接入或暂无数据。');
  if(d.snapshots.gsc_error?.status && d.snapshots.gsc_error.status!=='ok') $('search').append(el('p','最近一次搜索数据同步失败，请检查授权。','muted'));
  if(g?.queries?.length) for(const q of g.queries.slice(0,5)) $('search').append(el('div',q.keys?.[0]+' · '+q.clicks+' 点击','row'));
  const ga=d.snapshots.ga4;
  const gaDays=ga?.daily?.filter(r=>r.dimension>=d.start.slice(0,10).replaceAll('-','') && r.dimension<d.end.slice(0,10).replaceAll('-',''));
  const sum=(list,i)=>(list||[]).reduce((a,r)=>a+Number(r.values?.[i]||0),0);
  rows('ga4',gaDays?[['会话',sum(gaDays,0)],['浏览',sum(gaDays,1)],['参与会话',sum(gaDays,3)],['同步时间',ga.updatedAt?.slice(0,16)]]:[], 'GA4 尚未连接。');
  if(d.snapshots.ga4_error?.status && d.snapshots.ga4_error.status!=='ok') $('ga4').append(el('p','GA4 同步失败，请检查权限。','muted'));
  const cl=d.snapshots.clarity;
  const clRows=(cl?.metrics||[]).map(m=>[m.metricName, (m.information||[]).map(i=>Object.entries(i).filter(([k,v])=>/count$/i.test(k)&&typeof v!=='object').map(([k,v])=>k+' '+v).join(' · ')).filter(Boolean).join(' / ') ]).filter(r=>r[1]);
  rows('clarity',clRows, 'Clarity 尚未连接。');
  if(cl) $('clarity').append(el('p','最近 24 小时滚动数据 · '+cl.updatedAt?.slice(0,16),'muted'));
  if(d.snapshots.clarity_error?.status && d.snapshots.clarity_error.status!=='ok') $('clarity').append(el('p','Clarity 同步失败，请检查令牌。','muted'));
  const live=d.links.filter(x=>x.status==='live').length, pending=d.links.filter(x=>x.status==='pending').length;
  rows('links',d.links.length?[['已验证上线',live],['待检查',pending],...d.links.slice(0,10).map(x=>[x.url,x.status])]:[], '暂无登记的外链，数量未知。');
  const channels=d.snapshots['backlink-automation'];
  const channelBox=$('backlink-channels'); channelBox.replaceChildren();
  if (!channels?.candidates) channelBox.append(el('p','尚未运行投稿检查。','muted'));
  else {
    const labels={awaiting_confirmation:'等待邮件确认',email_required:'需邮件投稿',listed:'已列出',manual:'人工投稿',waiting_email:'等待联系邮箱',api_listed:'平台 API 已列出',submission_unconfirmed:'提交结果未确认',submitted_review:'已提交，待审核',check_failed:'检查失败'};
    for(const c of channels.candidates) {
      const line=el('div',null,'row'), link=el('a',c.name);
      link.href=c.listingUrl||c.url;link.target='_blank';link.rel='noopener noreferrer';
      line.append(link,el('b',labels[c.status]||c.status));channelBox.append(line);
    }
    channelBox.append(el('p','检查时间 '+channels.checkedAt.slice(0,16)+' UTC','muted'));
  }
  rows('funnel',[['开始',count(d.events,'task_start')],['完成',complete],['下载',count(d.events,'export')],['工具错误',count(d.events,'task_error')],['行动按钮点击',count(d.events,'cta_click')]]);
  rows('orders',[['已支付订单',d.orders.n],['收入','$'+Number(d.orders.revenue||0).toFixed(2)]]);
}
async function load() {
  const id=++requestId; $('gate').hidden=true; $('dashboard').hidden=true;
  try {
    const r=await fetch('/api/ops/dashboard?days='+days,{cache:'no-store'}), d=await r.json();
    if(id!==requestId)return;
    if(!r.ok){const gate=$('gate');gate.hidden=false;gate.replaceChildren(el('h2','本机数据读取失败'),el('p','请检查本机服务日志和 Wrangler 登录状态。','muted'));return;}
    render(d);$('dashboard').hidden=false;
  }catch{if(id===requestId){$('gate').hidden=false;$('gate').textContent='数据读取失败，请稍后重试。';}}
}
document.querySelectorAll('[data-days]').forEach(b=>b.addEventListener('click',()=>{days=Number(b.dataset.days);document.querySelectorAll('[data-days]').forEach(x=>x.classList.toggle('active',x===b));load();}));
$('link-form').addEventListener('submit',async e=>{e.preventDefault();try{const r=await fetch('/api/ops/dashboard',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:$('link-url').value})});if(!r.ok)throw Error();$('link-url').value='';await load();$('link-message').textContent='已登记，等待定时核验。';}catch{$('link-message').textContent='保存失败，请检查地址和登录状态。';}});
load();

const $=id=>document.getElementById(id);
const message=t=>{$('message').textContent=t;};
const result=new URLSearchParams(location.search).get('result');
if(result==='google_failed') message('Google 授权未完成，请查看本机日志后重试。');
if(result==='google_connected') message('Google 授权已保存，请查看同步状态。');
if(result==='search_write_connected') message('Search Console 写入授权已保存。');
async function call(path,body){
  const r=await fetch('/api/connections'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await r.json(); if(!r.ok)throw new Error(data.error||'请求失败'); return data;
}
async function status(){
  try{
    const s=await call('');
    const synced=k=>s.updated[k]?' · 最近同步 '+s.updated[k].slice(0,16):'';
    $('google-status').textContent=(s.googleAuthorized?'已授权':s.clientReady?'客户端已保存，等待授权':'尚未导入桌面客户端')+synced('gsc')+synced('ga4')+
      (s.errors.gsc&&s.errors.gsc!=='ok'?' · GSC '+s.errors.gsc:'')+(s.errors.ga4&&s.errors.ga4!=='ok'?' · GA4 '+s.errors.ga4:'');
    $('google-auth').hidden=!s.clientReady;
    $('search-write-status').textContent=s.searchWriteAuthorized?'Search Console 管理权限已授权':'Search Console 管理权限尚未授权';
    $('ga-property').value=s.config.gaProperty||'';
    const select=$('gsc-site');select.replaceChildren();
    for(const site of s.config.gscSites||[]){const o=document.createElement('option');o.value=site;o.textContent=site;select.append(o);}
    if(!select.options.length){const o=document.createElement('option');o.value='';o.textContent='授权后自动发现';select.append(o);}
    if(s.config.gscSite)select.value=s.config.gscSite;
    $('clarity-status').textContent=(s.clarityConfigured?'已保存令牌':'尚未连接')+synced('clarity')+
      (s.errors.clarity&&s.errors.clarity!=='ok'?' · '+s.errors.clarity:'');
  }catch{message('无法读取连接状态，请检查本机服务。');}
}
$('save-client').onclick=async()=>{
  try{const file=$('client-file').files[0];if(!file)throw Error('请选择 JSON 文件');const data=JSON.parse(await file.text());
    await call('/google-client',data);$('client-file').value='';message('已保存，请点击 Google 授权。');await status();
  }catch(e){message('保存失败：'+e.message+'。请使用桌面应用客户端 JSON。');}
};
$('clarity-form').onsubmit=async e=>{e.preventDefault();try{
  await call('/clarity',{token:$('clarity-token').value});$('clarity-token').value='';message('令牌已保存，请查看同步状态。');await status();
}catch(e){message('令牌保存失败：'+e.message+'。请检查是否已粘贴完整令牌。');}};
$('properties').onsubmit=async e=>{e.preventDefault();try{
  await call('/config',{gaProperty:$('ga-property').value.trim(),gscSite:$('gsc-site').value});message('属性已保存，请立即同步。');await status();
}catch{message('属性保存失败，请检查数字 ID 和资源权限。');}};
$('sync').onclick=async()=>{try{message('同步中…');await call('/sync',{});message('同步任务结束，请检查各项状态。');await status();}catch{message('同步失败，请检查授权。');}};
status();

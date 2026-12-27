(async function(){
  let csrf='';
  async function api(url, opts){
    const o = Object.assign({credentials:'same-origin', headers:{'Content-Type':'application/json','Accept':'application/json'}}, opts||{});
    if(o.body && typeof o.body === 'object') o.body = JSON.stringify(o.body);
    if(o.method && o.method !== 'GET') o.headers['X-CSRF-Token'] = csrf;
    const r = await fetch(url, o);
    const j = await r.json().catch(()=>({}));
    if(j.csrf) csrf = j.csrf;
    if(!r.ok) throw new Error(j.error||('Ошибка '+r.status));
    return j;
  }
  const view = document.getElementById('rf-rules-view');
  try {
    const data = await api('/api/rules');
    if(data.rules && data.rules.trim()) view.textContent = data.rules;
    await api('/api/session'); await api('/api/session').catch(()=>({})); const me = await api('/api/me').catch(()=>({user:null}));
    if(me.user && me.user.perms?.includes('rules')){
      const box = document.getElementById('rf-rules-admin');
      box.hidden = false;
      document.getElementById('rf-rules-text').value = data.rules || '';
      document.getElementById('rf-rules-save').addEventListener('click', async () => {
        try {
          const rules = document.getElementById('rf-rules-text').value;
          await api('/api/rules', {method:'PUT', body:{rules}});
          view.textContent = rules.trim() || 'Правила форума ещё не опубликованы.';
          alert('Правила сохранены.');
        } catch(e){ alert(e.message); }
      });
    }
  } catch(e){ view.textContent = 'Не удалось загрузить правила: ' + e.message; }
})();

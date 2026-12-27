(async function(){
  const box = document.getElementById('rf-products');
  const adminBox = document.getElementById('rf-shop-admin');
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
  function esc(s){ return String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function render(products, isAdmin){
    if(!products.length){ box.innerHTML = '<div class="rf-empty">Товаров пока нет.</div>'; return; }
    box.innerHTML = products.map(p => '<div class="rf-card"><h3>'+esc(p.name)+'</h3><div class="rf-price">'+esc(p.price)+'</div><div class="rf-desc">'+esc(p.description||'')+'</div><a class="button" href="'+esc(p.pay_url)+'" target="_blank" rel="noopener">Купить</a>'+(isAdmin?'<button type="button" class="button rf-del" data-del="'+p.id+'">Удалить</button>':'')+'</div>').join('');
    box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      if(!confirm('Удалить товар?')) return;
      try { await api('/api/shop/'+b.dataset.del, {method:'DELETE'}); await load(); } catch(e){ alert(e.message); }
    }));
  }
  async function load(){
    try {
      await api('/api/session'); await api('/api/session').catch(()=>({})); const me = await api('/api/me').catch(()=>({user:null}));
      const isAdmin = !!(me.user && me.user.perms?.includes('shop'));
      if(isAdmin) adminBox.hidden = false;
      const data = await api('/api/shop');
      render(data.products||[], isAdmin);
    } catch(e){ box.innerHTML = '<div class="rf-empty">'+esc(e.message)+'</div>'; }
  }
  const form = document.getElementById('rf-shop-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form).entries());
    try { await api('/api/shop', {method:'POST', body}); form.reset(); await load(); } catch(err){ alert(err.message); }
  });
  load();
})();

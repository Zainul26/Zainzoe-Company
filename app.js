/* =======================
   ZAINZOE Frontend App JS
   ======================= */

/* ===== Core helpers ===== */
let socket;
function me(){ try { return JSON.parse(localStorage.getItem('me')||'null'); } catch { return null; } }
function saveMe(u){ localStorage.setItem('me', JSON.stringify(u)); }
function isLogged(){ return !!me(); }
function get(id){ return document.getElementById(id); }
function $$(q, root=document){ return Array.from(root.querySelectorAll(q)); }
function val(id){ const el=get(id); return el?el.value:''; }
async function api(url, data, method='POST'){
  const opts = method==='GET'
    ? {}
    : { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data||{}) };
  const q = (method==='GET' && data) ? ('?'+new URLSearchParams(data)) : '';
  const res = await fetch(url+q, opts);
  if(res.headers.get('content-type')?.includes('application/json')){
    return res.json();
  }
  return { ok: res.ok };
}

/* ===== Simple toast ===== */
let toastTimer;
function showToast(msg){
  const el = get('notif'); if(!el) return alert(msg);
  el.innerText = msg;
  el.style.display = 'block';
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>{ el.classList.remove('show'); el.style.display='none'; }, 3000);
}

/* ===== Notif store + badge (ADD-ON) ===== */
function _notifStoreGet(){ try{ return JSON.parse(localStorage.getItem('z_notifs')||'[]'); }catch{ return []; } }
function _notifStoreSet(arr){ localStorage.setItem('z_notifs', JSON.stringify(arr.slice(-100))); }
function bumpNotifBadge(n){
  $$('.notif-badge').forEach(el=>{
    el.textContent = n>99?'99+':String(n||0);
    el.style.display = n>0 ? 'inline-flex' : 'none';
  });
}
function renderNotifPanel(){
  const box = get('notifPanel'); if(!box) return;
  const list = _notifStoreGet();
  if(!list.length){ box.innerHTML = `<div class="small" style="opacity:.7">Belum ada notifikasi.</div>`; return; }
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <div style="font-weight:800">Notifikasi</div>
      <button class="btn ghost" onclick="clearNotifs()">Bersihkan</button>
    </div>
    <div style="display:flex;flex-direction:column;gap:8px">
      ${list.slice().reverse().map(n=>`
        <div class="card" style="padding:10px">
          <div style="font-weight:700">${n.msg}</div>
          <div class="small" style="opacity:.7">${new Date(n.ts||Date.now()).toLocaleString('id-ID')}</div>
        </div>
      `).join('')}
    </div>`;
}
function pushNotif(msg){
  const list = _notifStoreGet();
  list.push({msg, ts: Date.now()});
  _notifStoreSet(list);
  bumpNotifBadge(list.length);
  renderNotifPanel();
  showToast(msg);
}
function clearNotifs(){
  _notifStoreSet([]);
  bumpNotifBadge(0);
  renderNotifPanel();
}
function loadNotifsFromStore(){
  const list = _notifStoreGet();
  bumpNotifBadge(list.length);
  renderNotifPanel();
}

/* ===== Navbar user pill ===== */
async function fillUserPill(){
  const el = get('userName'); if(!el) return;
  try{
    const acc = await (await fetch('/api/account')).json();
    el.innerText = `${acc.name} • ${acc.role}`;
    const av = acc.avatar ? `/uploads/${acc.avatar}` : `https://i.pravatar.cc/100?u=${acc.email}`;
    const img = get('userAvatar'); if(img) img.src = av;
  }catch{}
}

/* ===== Show admin link (only for admin) ===== */
async function showAdminLinkIfAny(){
  const el = get('adminLink');
  if(!el) return;
  try{
    const res = await fetch('/api/account');
    if(!res.ok){ el.style.display='none'; return; }
    const acc = await res.json();
    el.style.display = (acc.role==='admin') ? 'inline-flex' : 'none';
  }catch{ el.style.display='none'; }
}

/* ===== Auth ===== */
async function register(){
  const body = {name:val('name'), role:val('role'), email:val('email'), password:val('password')};
  const res = await api('/api/register', body);
  if(res.ok){ saveMe(res.user); location.href='/dashboard.html'; } else alert(res.error||'Gagal');
}
async function login(){
  const res = await api('/api/login', {email:val('email'), password:val('password')});
  if(res.ok){ saveMe(res.user); location.href='/dashboard.html'; } else alert(res.error||'Gagal');
}
function logout(){ localStorage.removeItem('me'); location.href='/'; }

/* ===== Cards ===== */
function serviceCard(r){
  const av = r.avatar ? ('/uploads/'+r.avatar) : ('https://i.pravatar.cc/100?u='+encodeURIComponent(r.provider_name));
  const rating = r.avg_rating ? Number(r.avg_rating).toFixed(1) : '-';
  const reviews = r.reviews_count || 0;
  const badge = r.kyc_badge ? `<span class="chip success">Terverifikasi</span>` : '';
  return `
    <div class="card">
      <div style="display:flex;gap:10px;align-items:center">
        <img class="avatar" src="${av}">
        <div style="flex:1">
          <div style="font-weight:800">${r.title}</div>
          <div class="small">oleh ${r.provider_name} ${badge} • Rp${r.base_price} • ⭐ ${rating} (${reviews}) • ${r.status||'-'}</div>
        </div>
      </div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <a class="btn" href="/service.html?id=${r.id}">Detail</a>
        <button class="btn ghost" onclick="orderNowService(${r.id})">Pesan sekarang</button>
        <button class="btn ghost" onclick="dmProvider('${(r.provider_email||'').replace(/'/g,'&#39;')}')">Chat provider</button>
      </div>
    </div>
  `;
}
function jobCard(j){
  const av = j.seeker_avatar ? ('/uploads/'+j.seeker_avatar) : ('https://i.pravatar.cc/100?u='+encodeURIComponent(j.seeker_email));
  return `
    <div class="card">
      <div style="display:flex;gap:10px;align-items:center">
        <img class="avatar" src="${av}">
        <div style="flex:1">
          <div style="font-weight:800">${j.title}</div>
          <div class="small">oleh ${j.seeker_name} • Budget Rp${j.budget} • ${j.status}</div>
        </div>
      </div>
      <div style="margin-top:8px" class="small">${(j.description||'').slice(0,280)}</div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <button class="btn" onclick="offerJob(${j.id})">Tawar</button>
        <button class="btn ghost" onclick="dmSeeker('${(j.seeker_email||'').replace(/'/g,'&#39;')}')">DM Seeker</button>
      </div>
    </div>
  `;
}

/* ===== Home (role-based) ===== */
async function initHome(){
  if(!isLogged()){ location.href='/login.html'; return; }
  fillUserPill();

  const acc = await (await fetch('/api/account')).json();
  const seekerView = get('seekerView'); const providerView = get('providerView');

  if(seekerView && providerView){
    if(acc.role==='seeker'){
      seekerView.style.display='block';
      loadHomeServices();
    }else{
      providerView.style.display='block';
      loadJobs();
    }
  }

  // socket notif (DIUBAH → pushNotif)
  socket = io();
  socket.on('connect', ()=> socket.emit('auth', me().id));
  socket.on('notif', pushNotif); // sebelumnya showToast

  // widget pesanan aktif di dashboard
  loadActiveOrdersWidget();
  setInterval(loadActiveOrdersWidget, 8000);

  // muat notifikasi tersimpan (badge)
  loadNotifsFromStore();

  // inisialisasi bottom nav (kalau ada)
  initBottomNav();
}
async function loadHomeServices(){
  const q = get('homeSearch')?.value || '';
  const status = get('srvStatus')?.value || '';
  const data = await (await fetch('/api/services?q='+encodeURIComponent(q)+'&status='+encodeURIComponent(status))).json();
  const box = get('homeServices');
  if(box) box.innerHTML = (data.rows||[]).map(serviceCard).join('') || '<i>Tidak ada layanan.</i>';
}
async function orderNowService(service_id){
  if(!isLogged()){ alert('Silakan login dulu untuk memesan.'); location.href='/login.html'; return; }
  const res = await api('/api/order.create',{service_id});
  if(res.ok){
    localStorage.setItem('last_order_id', String(res.id)); // auto open di chat
    location.href='/chat.html';
  }else{
    alert(res.error||'Gagal');
  }
}
function dmProvider(email){ if(!email) return; localStorage.setItem('dm_target', email); location.href='/chat.html'; }
async function createJobPost(){
  const title = val('jobTitle'); const budget = Number(val('jobBudget')||0); const description = val('jobDesc');
  if(!title) return alert('Judul wajib diisi');
  const out = await api('/api/job.create',{title,description,budget});
  alert(out.message||out.error||'');
  ['jobTitle','jobBudget','jobDesc'].forEach(id=>{ const el=get(id); if(el) el.value=''; });
}
async function loadJobs(){
  const q = get('jobsSearch')?.value || '';
  const data = await (await fetch('/api/jobs?q='+encodeURIComponent(q))).json();
  const box = get('jobsList'); if(box) box.innerHTML = (data.rows||[]).map(jobCard).join('') || '<i>Belum ada posting kebutuhan.</i>';
}
async function offerJob(job_id){
  const price = Number(prompt('Tawarkan harga (Rp)')||0);
  const message = prompt('Pesan untuk seeker')||'';
  const out = await api('/api/job.offer',{job_id,price,message});
  alert(out.message||out.error||'');
}
function dmSeeker(email){ if(!email) return; localStorage.setItem('dm_target', email); location.href='/chat.html'; }

/* ===== Profile ===== */
async function prefillProfile(){
  if(!isLogged()){ location.href='/login.html'; return; }
  fillUserPill();
  const acc = await (await fetch('/api/account')).json();
  const map = {pfName:'name', pfBio:'bio', pfPhone:'phone', pfAddress:'address'};
  Object.entries(map).forEach(([id,key])=>{ const el=get(id); if(el) el.value = acc[key]||''; });
  const im=get('pfAvatar'); if(im) im.src = acc.avatar?('/uploads/'+acc.avatar):(`https://i.pravatar.cc/200?u=${acc.email}`);
  const balEl=get('balance'); if(balEl) balEl.innerText = acc.balance||0;
  const kycEl=get('kycStatus'); if(kycEl) kycEl.innerText = acc.kyc_status||'-';

  try{
    const tx = await (await fetch('/api/tx')).json();
    const txlog = get('txlog'); if(txlog) txlog.innerHTML = (tx.rows||[]).map(t=>`<div>${t.created_at} • ${t.type} • ${t.amount}</div>`).join('');
  }catch{}

  const box = get('providerBox'); if(box) box.style.display = (acc.role==='provider')?'block':'none';
  if(acc.role==='provider'){
    const svc = await (await fetch('/api/my-services')).json();
    const el = get('myServices'); if(el) el.innerHTML =
      (svc.rows||[]).map(s=>`<div><b>${s.title}</b> • Rp${s.base_price} • status: ${s.status||'-'} • <a href="/service.html?id=${s.id}">Detail</a></div>`).join('') || '<i>Belum ada layanan.</i>';
  }

  // inisialisasi bottom nav (kalau ada)
  initBottomNav();
}
async function uploadAvatar(){
  const f = get('avatarFile')?.files?.[0]; if(!f) return;
  const fd = new FormData(); fd.append('file', f);
  const out = await (await fetch('/api/profile.avatar',{method:'POST', body:fd})).json();
  if(out.ok){ location.reload(); } else alert(out.error||'Gagal upload');
}
async function saveProfile(){
  const payload = {name: val('pfName'), bio: val('pfBio'), phone: val('pfPhone'), address: val('pfAddress')};
  const out = await api('/api/profile.save', payload);
  alert(out.message||'Tersimpan');
}
async function submitKYC(){
  const ktp = get('kycKtp')?.files?.[0]; const selfie = get('kycSelfie')?.files?.[0];
  if(!ktp || !selfie){ return alert('Unggah KTP & Selfie'); }
  const fd = new FormData(); fd.append('ktp', ktp); fd.append('selfie', selfie);
  const res = await fetch('/api/kyc.submit',{method:'POST', body:fd}); const out = await res.json();
  alert(out.message||out.error||''); prefillProfile();
}
async function topup(){ const out = await api('/api/topup',{amount:Number(val('topupAmount')||0)}); alert(out.message||out.error||''); prefillProfile(); }
async function transfer(){ const out = await api('/api/transfer',{email:val('transferTo'), amount:Number(val('transferAmount')||0)}); alert(out.message||out.error||''); prefillProfile(); }
async function createService(){
  const out = await api('/api/service.create',{title:val('svcTitle'), base_price:Number(val('svcPrice')||0), status:val('svcStatus')||'tersedia'});
  alert(out.message||out.error||''); prefillProfile();
}

/* ===== Service detail ===== */
let currentServiceId = null;
async function loadService(){
  const params = new URLSearchParams(location.search); currentServiceId = Number(params.get('id')||0);
  const d = await (await fetch('/api/service.get?id='+currentServiceId)).json();
  const title = get('svcTitle'); if(title) title.innerText = d.title || 'Layanan';
  const badge = d.kyc_badge ? ' • Terverifikasi' : '';
  const meta = get('svcMeta'); if(meta) meta.innerText = `Penyedia: ${d.provider_name}${badge} • Rp${d.base_price} • ⭐ ${d.avg_rating?Number(d.avg_rating).toFixed(1):'-'} (${d.reviews_count||0})`;
  const contact = get('svcContact');
  if(contact) contact.innerHTML = `
    <div class="small">Email: ${d.provider_email||'-'}</div>
    <div class="small">Nomor: ${d.provider_phone||'-'}</div>
    <div class="small">Alamat: ${d.provider_address||'-'}</div>`;
  const desc = get('svcDesc'); if(desc) desc.innerText = d.description || '';
  const gal = get('gallery'); if(gal) gal.innerHTML = (d.media||[]).map(m=>`<img src="/uploads/${m.file}" />`).join('') || '<i>Belum ada portofolio.</i>';
  const u = me(); const upLabel = document.querySelector('label.btn.ghost input#mediaFile')?.parentElement;
  if(upLabel){ upLabel.style.display = (u && d && u.id===d.provider_id) ? 'inline-flex' : 'none'; }

  // inisialisasi bottom nav (kalau ada)
  initBottomNav();
}
async function uploadMedia(){
  const u = me(); if(!u){ return alert('Login dulu'); }
  const f = get('mediaFile')?.files?.[0]; if(!f) return;
  const fd = new FormData(); fd.append('file', f); fd.append('service_id', currentServiceId);
  const out = await (await fetch('/api/service.media.upload',{method:'POST', body:fd})).json();
  if(out.ok){ loadService(); } else alert(out.error||'Gagal');
}
async function orderNow(){
  if(!isLogged()){ alert('Silakan login dulu untuk memesan.'); location.href='/login.html'; return; }
  const res = await api('/api/order.create',{service_id: currentServiceId});
  if(res.ok){
    localStorage.setItem('last_order_id', String(res.id));
    location.href='/chat.html';
  } else alert(res.error||'Gagal');
}

/* ===== Chat (order & DM) ===== */
async function renderOrderChat(order_id){
  if(!order_id) return;
  const list = await (await fetch('/api/chat.list?order_id='+order_id)).json();
  const meUser = me();
  const box = get('chatBox'); if(!box) return;
  box.innerHTML = (list.rows||[]).map(x=>{
    const mine = x.user_id===meUser.id;
    return `<div class="chat-row ${mine?'chat-me':'chat-other'}"><div class="chat-bubble">${x.message}</div></div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
}
async function renderDM(toEmail){
  if(!toEmail) return;
  const list = await (await fetch('/api/chat.dm.list?toEmail='+encodeURIComponent(toEmail))).json();
  const meUser = me();
  const box = get('dmBox'); if(!box) return;
  box.innerHTML = (list.rows||[]).map(x=>{
    const mine = x.from_email===meUser.email;
    return `<div class="chat-row ${mine?'chat-me':'chat-other'}"><div class="chat-bubble">${x.message}</div></div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
}
async function sendChat(){
  const order_id = Number(val('chatOrderId')||0);
  const message = val('chatText');
  const out = await api('/api/chat.send',{order_id,message});
  if(out.ok){ get('chatText').value=''; renderOrderChat(order_id); } else alert(out.error||'Gagal');
}
async function sendDM(){
  const toEmail = val('dmTo') || localStorage.getItem('dm_target') || '';
  const message = val('dmText');
  if(!toEmail){ return alert('Pilih kontak atau isi email tujuan'); }
  const out = await api('/api/chat.dm.send',{toEmail,message});
  if(out.ok){ get('dmText').value=''; renderDM(toEmail); loadRecentDMs(); } else alert(out.error||'Gagal');
}
async function loadRecentDMs(){
  const list = await (await fetch('/api/chat.dm.recent')).json();
  const box = get('recentDMs'); if(!box) return;
  box.innerHTML = (list.rows||[]).map(r=>{
    const av = r.avatar ? ('/uploads/'+r.avatar) : ('https://i.pravatar.cc/100?u='+encodeURIComponent(r.email));
    return `<a class="userpill card-link" onclick="selectDM('${r.email.replace(/'/g,'&#39;')}')" style="margin:4px 6px 0 0;display:inline-flex">
      <img class="avatar" src="${av}"><span>${r.name}</span></a>`;
  }).join('') || '<i>Belum ada kontak.</i>';
}
function selectDM(email){
  localStorage.setItem('dm_target', email);
  const inp = get('dmTo'); if(inp){ inp.value=email; }
  renderDM(email);
  const box = get('dmText'); if(box) box.focus();
}

/* === Order list (untuk /chat.html panel kiri) === */
async function loadMyOrders(){
  const out = await (await fetch('/api/my-orders')).json();
  const box = get('myOrders'); if(!box) return;
  box.innerHTML = (out.rows||[]).slice(0,20).map(o=>{
    const label = `#${o.id} • ${o.service_title||'Layanan'} • ${o.status}`;
    return `<a class="chip card-link" onclick="openOrder(${o.id})">${label}</a>`;
  }).join('') || '<i>Belum ada order.</i>';
}
function openOrder(id){
  const inp = get('chatOrderId'); if(inp){ inp.value = id; }
  renderOrderChat(id);
  const msg = get('chatText'); if(msg) msg.focus();
}

/* ===== Dashboard widget: Pesanan Aktif ===== */
function setOrdersBadge(n){
  $$('.orders-badge').forEach(el=>{
    el.textContent = n>99?'99+':String(n||0);
    el.style.display = n>0 ? 'inline-flex' : 'none';
  });
}
async function loadActiveOrdersWidget(){
  const el = get('activeOrders'); if(!el) return;
  const out = await (await fetch('/api/my-orders')).json();
  const rows = out.rows||[];
  const active = rows.filter(o => o.status !== 'completed');
  setOrdersBadge(active.length);
  el.innerHTML = rows.map(o=>{
    const badge = o.status==='deal' ? 'chip success' : (o.status==='created'?'chip':'chip ghost');
    return `<div class="row" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <div class="small">#${o.id} • ${o.service_title||'Layanan'}</div>
      <div>
        <span class="${badge}" style="margin-right:6px">${o.status}</span>
        <a class="btn ghost" href="/chat.html" onclick="localStorage.setItem('last_order_id','${o.id}')">Chat</a>
      </div>
    </div>`;
  }).join('') || '<i>Tidak ada pesanan aktif.</i>';
}

/* ===== Admin ===== */
async function initAdmin(){
  const u = me(); if(!u){ location.href='/login.html'; return; }
  const acc = await (await fetch('/api/account')).json();
  if(acc.role!=='admin'){ alert('Admin only'); location.href='/'; return; }
  loadKyc(); loadInvoices();
}
async function loadKyc(){
  const res = await (await fetch('/api/admin.kyc.list')).json();
  const box = get('kycList'); if(!box) return;
  box.innerHTML = (res.rows||[]).map(r=>`<div class="card" style="margin-bottom:8px">
    <div><b>${r.name}</b> • ${r.email}</div>
    <div class="small">Status: <b>${r.kyc_status}</b></div>
    <div style="margin-top:6px">
      ${r.kyc_ktp?`<img src="/uploads/${r.kyc_ktp}" style="max-width:180px;border-radius:8px;border:1px solid #1c2742;margin-right:6px">`:''}
      ${r.kyc_selfie?`<img src="/uploads/${r.kyc_selfie}" style="max-width:180px;border-radius:8px;border:1px solid #1c2742">`:''}
    </div>
    <div style="margin-top:6px">
      <button class="btn" onclick="kycSet(${r.id},'approved')">Approve</button>
      <button class="btn ghost" onclick="kycSet(${r.id},'rejected')">Reject</button>
    </div>
  </div>`).join('') || 'Tidak ada data.';
}
async function kycSet(user_id,status){ const out = await api('/api/admin.kyc.setStatus',{user_id,status}); alert(out.message||'OK'); loadKyc(); }
async function setFee(){ const out = await api('/api/admin.setFee',{fee:Number(val('feeInput')||0)}); alert(out.message||''); }
async function runInvoice(){ const out = await api('/api/admin.invoice.now',{}); alert(out.message||''); loadInvoices(); }
async function exportInvoices(){ window.location.href = '/api/admin.invoice.pdf'; }
async function loadInvoices(){
  const res = await (await fetch('/api/admin.invoice.list')).json();
  const box = get('invoiceList'); if(!box) return;
  box.innerHTML = res.rows.map(r=>`<div>#${r.id} • prov:${r.provider_id} • Rp${r.amount} • ${r.month} • ${r.status}</div>`).join('');
}

/* ===== Bottom nav (ADD-ON, opsional jika ada #bottomNav) ===== */
function initBottomNav(){
  const nav = get('bottomNav'); if(!nav) return;
  nav.querySelectorAll('a').forEach(a=>{
    const path = a.getAttribute('data-path');
    if(path && location.pathname.endsWith(path)) a.classList.add('active');
  });
}

/* ===== Bootstraps ===== */
window.addEventListener('DOMContentLoaded', ()=>{
  const p = location.pathname;

  // Beranda publik (tampilkan admin link jika admin & sudah login)
  if(p==='/' || p==='/index.html'){ showAdminLinkIfAny(); }

  if(p==='/dashboard.html') initHome();
  if(p==='/profile.html') prefillProfile();

  if(p==='/service.html') loadService();

  if(p==='/chat.html'){
    if(!isLogged()){ location.href='/login.html'; return; }
    fillUserPill();
    socket = io();
    socket.on('connect', ()=> socket.emit('auth', me().id));
    socket.on('notif', pushNotif); // sebelumnya showToast

    // DM preset dari kartu layanan/beranda
    const preset = localStorage.getItem('dm_target');
    if(preset){ get('dmTo').value=preset; renderDM(preset); }
    loadRecentDMs();
    const to = get('dmTo'); if(to){ to.addEventListener('change', ()=> renderDM(to.value)); }

    // auto-buka order terakhir
    const last = localStorage.getItem('last_order_id');
    if(last){
      const oid = Number(last);
      const inp = get('chatOrderId'); if(inp) inp.value = oid;
      renderOrderChat(oid);
      // localStorage.removeItem('last_order_id'); // kalau mau hanya sekali
    }
    // tampilkan daftar order
    loadMyOrders();

    // badge & panel notif (kalau ada)
    loadNotifsFromStore();

    // bottom nav jika ada
    initBottomNav();
  }

  if(p==='/admin.html') initAdmin();
});

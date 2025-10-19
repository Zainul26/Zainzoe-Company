import express from 'express';
import cookieParser from 'cookie-parser';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import http from 'http';
import 'dotenv/config';

// [NEW]
import cors from 'cors';
import nodemailer from 'nodemailer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ====== CONFIG (bisa via ENV) ======
const FRONT_ORIGIN = process.env.FRONT_ORIGIN || ''; // kosong = same-origin
const FEATURE_COST = Number(process.env.FEATURE_COST || 1000);     // biaya highlight
const FEATURE_DAYS = Number(process.env.FEATURE_DAYS || 7);        // durasi highlight
const DB_FILE = './database/zainzoe.db';

// [NEW] Email transporter (opsional)
let mailer = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  mailer = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  console.log('[mailer] SMTP ON:', process.env.SMTP_HOST);
} else {
  console.log('[mailer] SMTP OFF (no env). Emails will be logged only.');
}
async function sendEmail(to, subject, text) {
  if (!to) return;
  if (!mailer) {
    console.log('[email->log]', { to, subject, text });
    return;
  }
  try {
    await mailer.sendMail({
      from: process.env.MAIL_FROM || 'no-reply@zainzoe',
      to, subject, text,
    });
  } catch (e) { console.log('[email error]', e.message); }
}

// ===== MIDDLEWARE =====
app.use(express.json());
app.use(cookieParser());
// [NEW] CORS hanya jika FRONT_ORIGIN di-set (mis. kamu pisah domain)
if (FRONT_ORIGIN) app.use(cors({ origin: FRONT_ORIGIN, credentials: true }));

// ===== Proteksi admin (HARUS sblm static) =====
let db; // declare above for middleware
app.use((req, res, next) => {
  if (req.path === '/admin.html') {
    const sess = (() => { try { return JSON.parse(req.cookies.me || 'null'); } catch { return null; } })();
    if (!sess) return res.redirect('/');
    const row = db?.prepare('SELECT role FROM users WHERE id=?').get(sess.id);
    if (!row || row.role !== 'admin') return res.redirect('/');
  }
  next();
});
app.use(express.static('public'));

// ===== UPLOADS =====
const upload = multer({ dest: path.join(__dirname, 'public', 'uploads') });

// ===== DB INIT =====
fs.mkdirSync('./database', { recursive: true });
fs.mkdirSync('./public/uploads', { recursive: true });
fs.mkdirSync('./backups', { recursive: true }); // [NEW] backup dir
db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, email TEXT UNIQUE, password_hash TEXT,
  role TEXT CHECK (role IN ('seeker','provider','admin')) DEFAULT 'seeker',
  balance INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
  kyc_status TEXT DEFAULT 'unverified', kyc_ktp TEXT, kyc_selfie TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  avatar TEXT, bio TEXT, phone TEXT, address TEXT
);
CREATE TABLE IF NOT EXISTS services(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER, title TEXT, description TEXT, base_price INTEGER DEFAULT 0,
  status TEXT DEFAULT 'tersedia',
  featured_until TEXT  -- [NEW] waktu highlight berakhir (ISO)
);
CREATE TABLE IF NOT EXISTS service_media(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER, file TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER, seeker_id INTEGER, provider_id INTEGER,
  status TEXT DEFAULT 'created', escrow_amount INTEGER DEFAULT 0,
  rating INTEGER, review TEXT,
  coupon_code TEXT, discount_amount INTEGER DEFAULT 0, -- [NEW]
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS offers(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER, user_id INTEGER, price INTEGER, message TEXT, accepted INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS chats(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER, user_id INTEGER, message TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS dm_chats(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER, to_id INTEGER, message TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS transactions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, type TEXT, amount INTEGER, meta TEXT, created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS invoices(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER, amount INTEGER, month TEXT, status TEXT DEFAULT 'unpaid', created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);

/* [NEW] Kategori/Tag & Kupon */
CREATE TABLE IF NOT EXISTS categories(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS service_tags(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER, tag TEXT
);
CREATE TABLE IF NOT EXISTS coupons(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE,
  type TEXT CHECK (type IN ('percent','amount')) DEFAULT 'amount',
  value INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1,
  expires_at TEXT
);
`);

// SEED admin & beberapa kategori awal
const count = db.prepare('SELECT COUNT(*) c FROM users').get().c;
if (count === 0) {
  db.prepare('INSERT INTO users(name,email,password_hash,role,balance) VALUES (?,?,?,?,?)')
    .run('Administrator','admin@local', hash('admin'), 'admin', 0);
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('operational_fee_per_account','1500')").run();
  console.log('Seeded admin: admin@local / admin');
}
const catCount = db.prepare('SELECT COUNT(*) c FROM categories').get().c;
if (catCount === 0) {
  ['Desain','Rumah Tangga','Elektronik','Kebersihan','Transport','Lainnya'].forEach(n=>
    db.prepare('INSERT INTO categories(name) VALUES (?)').run(n)
  );
}

// ========== helpers ==========
function hash(pw){ return crypto.createHash('sha256').update('zainzoe:'+pw).digest('hex'); }
function currentUser(req){ try{ return JSON.parse(req.cookies.me||'null'); }catch(e){ return null; } }
function requireAuth(req,res,next){
  const u = currentUser(req);
  if(!u) return res.status(401).json({ok:false,error:'Unauthenticated'});
  req.user = db.prepare('SELECT id,name,email,role,balance,kyc_status,avatar,bio,phone,address FROM users WHERE id=?').get(u.id);
  if(!req.user) return res.status(401).json({ok:false,error:'Invalid session'});
  next();
}
function isAdmin(u){ return u && u.role==='admin'; }
function notify(uid,msg){ io.to(String(uid)).emit('notif', msg); }

// ========== sockets ==========
io.on('connection', (socket)=>{
  socket.on('auth', (uid)=>{ try{ socket.join(String(uid)); }catch(e){} });
});

// ========== banners JSON opsional ==========
app.get('/banners',(req,res)=>{
  try{
    const file = JSON.parse(fs.readFileSync('./data/banners.json','utf-8'));
    file.forEach(b=> b.impressions=(b.impressions||0)+1);
    fs.writeFileSync('./data/banners.json', JSON.stringify(file,null,2));
    res.json(file);
  }catch(e){ res.json([]); }
});
app.post('/banner/click/:id',(req,res)=>{
  try{
    const file = JSON.parse(fs.readFileSync('./data/banners.json','utf-8'));
    const i = file.findIndex(x=> String(x.id)===String(req.params.id));
    if(i>=0){ file[i].clicks=(file[i].clicks||0)+1; fs.writeFileSync('./data/banners.json', JSON.stringify(file,null,2)); }
  }catch(e){}
  res.json({ok:true});
});

// ========== auth ==========
app.post('/api/register',(req,res)=>{
  const {name,email,password,role} = req.body;
  if(!name || !email || !password) return res.json({ok:false,error:'Data tidak lengkap'});
  const r = db.prepare('INSERT INTO users(name,email,password_hash,role) VALUES (?,?,?,?)')
    .run(name,email,hash(password),role||'seeker');
  const user = db.prepare('SELECT id,name,email,role,balance,kyc_status,avatar,bio,phone,address FROM users WHERE id=?').get(r.lastInsertRowid);
  res.cookie('me', JSON.stringify(user), {httpOnly:false, sameSite: FRONT_ORIGIN? 'none':'lax', secure: !!FRONT_ORIGIN});
  res.json({ok:true,user});
});
app.post('/api/login',(req,res)=>{
  const {email,password} = req.body;
  const user = db.prepare('SELECT id,name,email,role,balance,kyc_status,avatar,bio,phone,address FROM users WHERE email=? AND password_hash=?')
    .get(email, hash(password));
  if(!user) return res.json({ok:false,error:'Email / password salah'});
  res.cookie('me', JSON.stringify(user), {httpOnly:false, sameSite: FRONT_ORIGIN? 'none':'lax', secure: !!FRONT_ORIGIN});
  res.json({ok:true,user});
});

// ========== profile ==========
app.post('/api/profile.save', requireAuth, (req,res)=>{
  const {name,bio,phone,address} = req.body;
  db.prepare('UPDATE users SET name=?, bio=?, phone=?, address=? WHERE id=?')
    .run(name||req.user.name, bio||'', phone||'', address||'', req.user.id);
  res.json({ok:true,message:'Profil diperbarui'});
});
app.post('/api/profile.avatar', requireAuth, upload.single('file'), (req,res)=>{
  db.prepare('UPDATE users SET avatar=? WHERE id=?').run(req.file?.filename||null, req.user.id);
  res.json({ok:true});
});
app.get('/api/account', requireAuth, (req,res)=>{
  const u = db.prepare('SELECT id,name,email,role,balance,kyc_status,avatar,bio,phone,address FROM users WHERE id=?').get(req.user.id);
  res.json(u);
});

// ========== wallet ==========
app.get('/api/tx', requireAuth, (req,res)=>{
  const rows = db.prepare('SELECT * FROM transactions WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.user.id);
  res.json({rows});
});
app.post('/api/topup', requireAuth, (req,res)=>{
  const amount = Math.max(0, Number(req.body.amount||0));
  if(!amount) return res.json({ok:false,error:'Nominal tidak valid'});
  db.prepare('UPDATE users SET balance=balance+? WHERE id=?').run(amount, req.user.id);
  db.prepare('INSERT INTO transactions(user_id,type,amount,meta) VALUES (?,?,?,?)').run(req.user.id,'topup',amount,'{}');
  res.json({ok:true,message:'Top-up berhasil'});
});
app.post('/api/transfer', requireAuth, (req,res)=>{
  const amount = Math.max(0, Number(req.body.amount||0));
  const to = db.prepare('SELECT * FROM users WHERE email=?').get(req.body.email||'');
  if(!to) return res.json({ok:false,error:'Tujuan tidak ditemukan'});
  if(amount<=0) return res.json({ok:false,error:'Nominal tidak valid'});
  const me = db.prepare('SELECT balance FROM users WHERE id=?').get(req.user.id);
  if(me.balance < amount) return res.json({ok:false,error:'Saldo tidak cukup'});
  const tx = db.transaction(()=>{
    db.prepare('UPDATE users SET balance=balance-? WHERE id=?').run(amount, req.user.id);
    db.prepare('UPDATE users SET balance=balance+? WHERE id=?').run(amount, to.id);
    db.prepare('INSERT INTO transactions(user_id,type,amount,meta) VALUES (?,?,?,?)').run(req.user.id,'transfer_out',-amount,JSON.stringify({to:to.email}));
    db.prepare('INSERT INTO transactions(user_id,type,amount,meta) VALUES (?,?,?,?)').run(to.id,'transfer_in',amount,JSON.stringify({from:req.user.email}));
  });
  tx();
  res.json({ok:true,message:'Transfer berhasil'});
});

// ========== categories & tags [NEW] ==========
app.get('/api/categories', (req,res)=>{
  const rows = db.prepare('SELECT * FROM categories ORDER BY name').all();
  res.json({rows});
});
app.post('/api/service.tags.set', requireAuth, (req,res)=>{
  const {service_id, tags} = req.body;
  const svc = db.prepare('SELECT * FROM services WHERE id=?').get(service_id);
  if(!svc) return res.json({ok:false,error:'Service tidak ada'});
  if(svc.provider_id !== req.user.id) return res.json({ok:false,error:'Bukan milik Anda'});
  const t = db.transaction(()=>{
    db.prepare('DELETE FROM service_tags WHERE service_id=?').run(service_id);
    (tags||[]).forEach(tag=>{
      const v = String(tag||'').trim().slice(0,30);
      if(v) db.prepare('INSERT INTO service_tags(service_id,tag) VALUES (?,?)').run(service_id, v);
    });
  });
  t();
  res.json({ok:true});
});

// ================== Services ==================
app.get('/api/services',(req,res)=>{
  const q = `%${(req.query.q||'').toLowerCase()}%`;

  // FIX: normalisasi status biar tidak gagal karena spasi/kapital
  const status = String(req.query.status||'').toLowerCase().trim();

  const rows = db.prepare(`
    SELECT s.id,s.title,s.base_price,s.status,
           u.id as provider_id, u.name as provider_name, u.email as provider_email, u.avatar as avatar,
           CASE WHEN u.kyc_status='approved' THEN 1 ELSE 0 END as kyc_badge,
           (SELECT avg(rating) FROM orders WHERE provider_id=s.provider_id AND rating IS NOT NULL) as avg_rating,
           (SELECT count(*) FROM orders WHERE provider_id=s.provider_id AND review IS NOT NULL) as reviews_count
      FROM services s JOIN users u ON u.id=s.provider_id
     WHERE lower(s.title) LIKE ?
       AND (?='' OR lower(s.status)=?)
     ORDER BY s.id DESC
     LIMIT 100
  `).all(q, status, status);

  res.json({rows});
});

app.get('/api/service.get',(req,res)=>{
  const id = Number(req.query.id||0);
  const svc = db.prepare(`
    SELECT s.*,
           u.name as provider_name, u.email as provider_email, u.avatar as avatar,
           u.phone as provider_phone, u.address as provider_address,
           CASE WHEN u.kyc_status='approved' THEN 1 ELSE 0 END as kyc_badge,
           (SELECT avg(rating) FROM orders WHERE provider_id=s.provider_id AND rating IS NOT NULL) as avg_rating,
           (SELECT count(*) FROM orders WHERE provider_id=s.provider_id AND review IS NOT NULL) as reviews_count
      FROM services s JOIN users u ON u.id=s.provider_id
     WHERE s.id=?
  `).get(id);
  const media = db.prepare('SELECT * FROM service_media WHERE service_id=? ORDER BY id DESC').all(id);
  const tags = db.prepare('SELECT tag FROM service_tags WHERE service_id=?').all(id).map(x=>x.tag);
  res.json({...svc, media, tags});
});
app.get('/api/my-services', requireAuth, (req,res)=>{
  const rows = db.prepare('SELECT * FROM services WHERE provider_id=?').all(req.user.id);
  const attachTags = rows.map(r=>{
    const t = db.prepare('SELECT tag FROM service_tags WHERE service_id=?').all(r.id).map(x=>x.tag);
    return {...r, tags:t};
  });
  res.json({rows: attachTags});
});
app.post('/api/service.create', requireAuth, (req,res)=>{
  if(req.user.role!=='provider') return res.json({ok:false,error:'Hanya penyedia'});
  const {title,base_price,status} = req.body;
  const r = db.prepare('INSERT INTO services(provider_id,title,description,base_price,status) VALUES (?,?,?,?,?)')
    .run(req.user.id, title, '', base_price||0, status||'tersedia');
  res.json({ok:true,id:r.lastInsertRowid,message:'Layanan ditambahkan'});
});
app.post('/api/service.media.upload', requireAuth, upload.single('file'), (req,res)=>{
  const {service_id} = req.body;
  const svc = db.prepare('SELECT * FROM services WHERE id=?').get(service_id);
  if(!svc) return res.json({ok:false,error:'Service tidak ada'});
  if(svc.provider_id!==req.user.id) return res.json({ok:false,error:'Bukan milik Anda'});
  db.prepare('INSERT INTO service_media(service_id,file) VALUES (?,?)').run(service_id, req.file.filename);
  res.json({ok:true});
});
// [NEW] Feature/Highlight service
app.post('/api/service.feature', requireAuth, (req,res)=>{
  if(req.user.role!=='provider') return res.json({ok:false,error:'Hanya provider'});
  const {service_id} = req.body;
  const svc = db.prepare('SELECT * FROM services WHERE id=?').get(service_id);
  if(!svc || svc.provider_id !== req.user.id) return res.json({ok:false,error:'Service tidak ada/ bukan milik Anda'});
  const me = db.prepare('SELECT balance FROM users WHERE id=?').get(req.user.id);
  if(me.balance < FEATURE_COST) return res.json({ok:false,error:'Saldo tidak cukup (Rp'+FEATURE_COST+')'});
  const until = new Date(Date.now()+FEATURE_DAYS*24*60*60*1000).toISOString().slice(0,19).replace('T',' ');
  const tx = db.transaction(()=>{
    db.prepare('UPDATE users SET balance=balance-? WHERE id=?').run(FEATURE_COST, req.user.id);
    db.prepare('UPDATE services SET featured_until=? WHERE id=?').run(until, service_id);
    db.prepare('INSERT INTO transactions(user_id,type,amount,meta) VALUES (?,?,?,?)')
      .run(req.user.id,'feature_buy',-FEATURE_COST, JSON.stringify({service_id, days:FEATURE_DAYS}));
  });
  tx();
  res.json({ok:true,message:'Layanan di-highlight sampai '+until});
});

// ========== jobs ==========
app.post('/api/job.create', requireAuth, (req,res)=>{
  if(req.user.role!=='seeker') return res.json({ok:false,error:'Hanya seeker'});
  const {title,description,budget} = req.body;
  db.exec(`
    CREATE TABLE IF NOT EXISTS job_posts(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      seeker_id INTEGER, title TEXT, description TEXT, budget INTEGER DEFAULT 0,
      status TEXT DEFAULT 'open',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS job_offers(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER, provider_id INTEGER, price INTEGER, message TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
  const r = db.prepare('INSERT INTO job_posts(seeker_id,title,description,budget,status) VALUES (?,?,?,?,?)')
    .run(req.user.id, title||'', description||'', Number(budget||0), 'open');
  res.json({ok:true,id:r.lastInsertRowid,message:'Job post dibuat'});
});
app.get('/api/jobs', requireAuth, (req,res)=>{
  const q = `%${(req.query.q||'').toLowerCase()}%`;
  const rows = db.prepare(`
    SELECT j.*, u.name as seeker_name, u.email as seeker_email, u.avatar as seeker_avatar
      FROM job_posts j JOIN users u ON u.id=j.seeker_id
     WHERE (lower(j.title) LIKE ? OR lower(j.description) LIKE ?)
     ORDER BY j.id DESC
     LIMIT 100
  `).all(q,q);
  res.json({rows});
});
app.post('/api/job.offer', requireAuth, (req,res)=>{
  if(req.user.role!=='provider') return res.json({ok:false,error:'Hanya provider'});
  const {job_id, price, message} = req.body;
  const job = db.prepare('SELECT * FROM job_posts WHERE id=?').get(job_id);
  if(!job) return res.json({ok:false,error:'Job tidak ditemukan'});
  db.prepare('INSERT INTO job_offers(job_id,provider_id,price,message) VALUES (?,?,?,?)')
    .run(job_id, req.user.id, Number(price||0), message||'');
  notify(job.seeker_id, 'Penawaran baru pada job #' + job_id);
  const seeker = db.prepare('SELECT email FROM users WHERE id=?').get(job.seeker_id);
  sendEmail(seeker?.email, 'Penawaran Baru pada Job #' + job_id, 'Anda menerima penawaran baru: ' + (message||''));
  res.json({ok:true,message:'Penawaran terkirim'});
});

// ========== orders/offers ==========
app.get('/api/my-orders', requireAuth, (req,res)=>{
  const rows = db.prepare(`
    SELECT o.*, s.title as service_title
    FROM orders o
    LEFT JOIN services s ON s.id=o.service_id
    WHERE seeker_id=? OR provider_id=?
    ORDER BY id DESC
    LIMIT 200
  `).all(req.user.id, req.user.id);
  res.json({rows});
});

// [NEW] validate coupon
function validateCoupon(code){
  if(!code) return {ok:false, reason:'empty'};
  const c = db.prepare('SELECT * FROM coupons WHERE code=?').get(code);
  if(!c) return {ok:false, reason:'not-found'};
  if(!c.active) return {ok:false, reason:'inactive'};
  if(c.expires_at && new Date(c.expires_at) < new Date()) return {ok:false, reason:'expired'};
  return {ok:true, coupon:c};
}
app.get('/api/coupon.validate',(req,res)=>{
  const v = validateCoupon((req.query.code||'').trim().toUpperCase());
  if(!v.ok) return res.json({ok:false, error:v.reason});
  res.json({ok:true, coupon:v.coupon});
});

app.post('/api/order.create', requireAuth, (req,res)=>{
  const {service_id, coupon_code} = req.body;
  const svc = db.prepare('SELECT * FROM services WHERE id=?').get(service_id);
  if(!svc) return res.json({ok:false,error:'Service tidak ada'});

  // simpan coupon di order (diskonnya dihitung saat escrow di-offer)
  let code = null, discount = 0;
  if(coupon_code){
    const v = validateCoupon(String(coupon_code).trim().toUpperCase());
    if(v.ok){
      code = v.coupon.code;
      // Nilai diskon real dihitung saat tahu harga deal (offer)
    }
  }
  const r = db.prepare('INSERT INTO orders(service_id,seeker_id,provider_id,status,coupon_code,discount_amount) VALUES (?,?,?,?,?,?)')
    .run(service_id, req.user.id, svc.provider_id, 'created', code, discount);

  notify(svc.provider_id, `Order baru #${r.lastInsertRowid} dari ${req.user.name}`);
  notify(req.user.id, `Order dibuat #${r.lastInsertRowid}`);
  const provMail = db.prepare('SELECT email FROM users WHERE id=?').get(svc.provider_id);
  sendEmail(provMail?.email, 'Order Baru #' + r.lastInsertRowid, `Anda mendapat order baru untuk layanan: ${svc.title}`);

  res.json({ok:true,id:r.lastInsertRowid});
});
app.post('/api/offer.create', requireAuth, (req,res)=>{
  const {order_id, price, message} = req.body;
  const ord = db.prepare('SELECT * FROM orders WHERE id=?').get(order_id);
  if(!ord) return res.json({ok:false,error:'Order tidak ada'});
  if(req.user.id!==ord.seeker_id && req.user.id!==ord.provider_id) return res.json({ok:false,error:'Bukan pihak order'});

  db.prepare('INSERT INTO offers(order_id,user_id,price,message) VALUES (?,?,?,?)').run(order_id, req.user.id, price||0, message||'');

  // auto-accept jika pengirimnya provider (kaya sebelumnya), hitung coupon
  const best = db.prepare('SELECT * FROM offers WHERE order_id=? ORDER BY id DESC LIMIT 1').get(order_id);
  if(best && best.user_id===ord.provider_id){
    const seeker = db.prepare('SELECT * FROM users WHERE id=?').get(ord.seeker_id);
    let finalPrice = Number(best.price||0);

    // apply coupon (nilai discount disimpan di order)
    if(ord.coupon_code){
      const v = validateCoupon(ord.coupon_code);
      if(v.ok){
        if(v.coupon.type==='percent'){
          const cut = Math.floor(finalPrice * (Number(v.coupon.value)/100));
          finalPrice = Math.max(0, finalPrice - cut);
          ord.discount_amount = cut;
        }else{
          finalPrice = Math.max(0, finalPrice - Number(v.coupon.value||0));
          ord.discount_amount = Math.min(Number(v.coupon.value||0), Number(best.price||0));
        }
        db.prepare('UPDATE orders SET discount_amount=? WHERE id=?').run(ord.discount_amount, ord.id);
      }
    }

    if(seeker.balance >= finalPrice){
      db.prepare('UPDATE users SET balance=balance-? WHERE id=?').run(finalPrice, seeker.id);
      db.prepare('UPDATE orders SET status=?, escrow_amount=? WHERE id=?').run('deal', finalPrice, ord.id);
      db.prepare('INSERT INTO transactions(user_id,type,amount,meta) VALUES (?,?,?,?)')
        .run(seeker.id,'escrow_hold',-finalPrice,JSON.stringify({order_id:ord.id}));
      notify(seeker.id, `Tawaran diterima otomatis. Escrow Rp${finalPrice}`);
      notify(ord.provider_id, `Order #${ord.id} di-escrow Rp${finalPrice}`);
      const sm = db.prepare('SELECT email FROM users WHERE id=?').get(seeker.id);
      const pm = db.prepare('SELECT email FROM users WHERE id=?').get(ord.provider_id);
      sendEmail(sm?.email, 'Escrow Berhasil #' + ord.id, `Dana escrow: Rp${finalPrice}`);
      sendEmail(pm?.email, 'Order Deal #' + ord.id, `Order telah deal dan di-escrow Rp${finalPrice}`);
      return res.json({ok:true,message:'Tawaran diterima otomatis. Dana di-escrow.'});
    } else {
      notify(seeker.id,'Saldo kurang untuk escrow');
      return res.json({ok:true,message:'Saldo pencari kurang untuk escrow'});
    }
  }
  res.json({ok:true,message:'Tawaran dikirim'});
});
app.post('/api/order.complete', requireAuth, (req,res)=>{
  const {order_id} = req.body;
  const ord = db.prepare('SELECT * FROM orders WHERE id=?').get(order_id);
  if(!ord) return res.json({ok:false,error:'Order tidak ada'});
  if(ord.status!=='deal') return res.json({ok:false,error:'Belum deal/escrow'});
  const fee = Number((db.prepare("SELECT value FROM settings WHERE key='operational_fee_per_account'").get()||{value:'0'}).value);
  const payout = Math.max(ord.escrow_amount - fee, 0);
  db.prepare('UPDATE users SET balance=balance+? WHERE id=?').run(payout, ord.provider_id);
  db.prepare('INSERT INTO transactions(user_id,type,amount,meta) VALUES (?,?,?,?)').run(ord.provider_id,'payout',payout,JSON.stringify({order_id:ord.id}));
  db.prepare('UPDATE orders SET status=? WHERE id=?').run('completed', ord.id);
  notify(ord.provider_id, `Order #${ord.id} selesai. Payout Rp${payout}`);
  const pm = db.prepare('SELECT email FROM users WHERE id=?').get(ord.provider_id);
  sendEmail(pm?.email, 'Payout Order #' + ord.id, `Anda menerima Rp${payout} (fee Rp${fee}).`);
  res.json({ok:true,message:`Order selesai. Provider menerima Rp${payout} (potong fee Rp${fee}).`});
});
app.post('/api/order.review', requireAuth, (req,res)=>{
  const {order_id,rating,review} = req.body;
  const ord = db.prepare('SELECT * FROM orders WHERE id=?').get(order_id);
  if(!ord) return res.json({ok:false,error:'Order tidak ada'});
  if(req.user.id!==ord.seeker_id) return res.json({ok:false,error:'Hanya pencari yang dapat review'});
  db.prepare('UPDATE orders SET rating=?, review=? WHERE id=?').run(Math.max(1,Math.min(5,Number(rating))), review||'', order_id);
  res.json({ok:true,message:'Review tersimpan'});
});

// ========== chat ==========
app.post('/api/chat.send', requireAuth, (req,res)=>{
  const {order_id,message} = req.body;
  const ord = db.prepare('SELECT * FROM orders WHERE id=?').get(order_id);
  if(!ord) return res.json({ok:false,error:'Order tidak ada'});
  if(req.user.id!==ord.seeker_id && req.user.id!==ord.provider_id) return res.json({ok:false,error:'Bukan pihak order'});
  db.prepare('INSERT INTO chats(order_id,user_id,message) VALUES (?,?,?)').run(order_id, req.user.id, message||'');
  notify(ord.seeker_id,'Pesan baru pada order #'+order_id);
  notify(ord.provider_id,'Pesan baru pada order #'+order_id);
  // email notifikasi singkat
  const se = db.prepare('SELECT email FROM users WHERE id=?').get(ord.seeker_id);
  const pr = db.prepare('SELECT email FROM users WHERE id=?').get(ord.provider_id);
  sendEmail(se?.email, `Chat Order #${order_id}`, `${req.user.name}: ${message||''}`);
  sendEmail(pr?.email, `Chat Order #${order_id}`, `${req.user.name}: ${message||''}`);
  res.json({ok:true});
});
app.get('/api/chat.list', requireAuth, (req,res)=>{
  const order_id = Number(req.query.order_id||0);
  const rows = db.prepare('SELECT c.*, u.name as user_name FROM chats c JOIN users u ON u.id=c.user_id WHERE order_id=? ORDER BY id ASC').all(order_id);
  res.json({rows});
});
app.post('/api/chat.dm.send', requireAuth, (req,res)=>{
  const {toEmail,message} = req.body;
  const to = db.prepare('SELECT * FROM users WHERE email=?').get(toEmail);
  if(!to) return res.json({ok:false,error:'Tujuan tidak ditemukan'});
  db.prepare('INSERT INTO dm_chats(from_id,to_id,message) VALUES (?,?,?)').run(req.user.id,to.id,message||'');
  notify(to.id,'Pesan baru dari '+req.user.email);
  sendEmail(to.email, 'Pesan Baru - Zainzoe', `${req.user.name}: ${message||''}`);
  res.json({ok:true});
});
app.get('/api/chat.dm.list', requireAuth, (req,res)=>{
  const to = db.prepare('SELECT * FROM users WHERE email=?').get(req.query.toEmail||'');
  if(!to) return res.json({rows:[]});
  const rows = db.prepare(`
    SELECT d.*, u.email as from_email FROM dm_chats d JOIN users u ON u.id=d.from_id
    WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)
    ORDER BY id ASC
  `).all(req.user.id,to.id,to.id,req.user.id);
  res.json({rows});
});
app.get('/api/chat.dm.recent', requireAuth, (req,res)=>{
  const rows = db.prepare(`
    SELECT x.partner_id as id, u.name, u.email, u.avatar, MAX(x.created_at) as last_time
    FROM (
      SELECT to_id   as partner_id, created_at FROM dm_chats WHERE from_id=?
      UNION ALL
      SELECT from_id as partner_id, created_at FROM dm_chats WHERE to_id=?
    ) x
    JOIN users u ON u.id=x.partner_id
    GROUP BY x.partner_id
    ORDER BY last_time DESC
    LIMIT 10
  `).all(req.user.id, req.user.id);
  res.json({rows});
});

// ========== admin ==========
app.get('/api/admin.kyc.list', requireAuth, (req,res)=>{
  if(!isAdmin(req.user)) return res.json({ok:false,error:'Admin only'});
  const rows = db.prepare("SELECT id,name,email,kyc_status,kyc_ktp,kyc_selfie FROM users WHERE kyc_status IN ('pending','unverified','rejected','approved') ORDER BY id DESC").all();
  res.json({rows});
});
app.post('/api/admin.kyc.setStatus', requireAuth, (req,res)=>{
  if(!isAdmin(req.user)) return res.json({ok:false,error:'Admin only'});
  const {user_id,status} = req.body;
  db.prepare('UPDATE users SET kyc_status=? WHERE id=?').run(status,user_id);
  res.json({ok:true,message:'Status KYC diubah'});
});
app.post('/api/admin.setFee', requireAuth, (req,res)=>{
  if(!isAdmin(req.user)) return res.json({ok:false,error:'Admin only'});
  const fee = Number(req.body.fee||0);
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('operational_fee_per_account',?)").run(String(fee));
  res.json({ok:true,message:'Fee disimpan'});
});
app.post('/api/admin.invoice.now', requireAuth, (req,res)=>{
  if(!isAdmin(req.user)) return res.json({ok:false,error:'Admin only'});
  const fee = Number((db.prepare("SELECT value FROM settings WHERE key='operational_fee_per_account'").get()||{value:'0'}).value);
  const providers = db.prepare("SELECT id FROM users WHERE role='provider' AND is_active=1").all();
  const month = new Date().toISOString().slice(0,7);
  const tr = db.transaction(()=>{ providers.forEach(p=> db.prepare('INSERT INTO invoices(provider_id,amount,month,status) VALUES (?,?,?,?)').run(p.id, fee, month, 'unpaid')); });
  tr();
  res.json({ok:true,message:`Tagihan dibuat untuk ${providers.length} provider @Rp${fee}`});
});
app.get('/api/admin.invoice.list', requireAuth, (req,res)=>{
  if(!isAdmin(req.user)) return res.json({ok:false,error:'Admin only'});
  const rows = db.prepare('SELECT * FROM invoices ORDER BY id DESC LIMIT 200').all();
  res.json({rows});
});
app.get('/api/admin.invoice.pdf', requireAuth, (req,res)=>{
  if(!isAdmin(req.user)) return res.status(403).send('Forbidden');
  const rows = db.prepare('SELECT * FROM invoices ORDER BY id DESC LIMIT 500').all();
  res.setHeader('Content-Type','application/pdf');
  res.setHeader('Content-Disposition','attachment; filename="invoices.pdf"');
  const doc = new PDFDocument({margin:36});
  doc.pipe(res);
  doc.fontSize(18).text('Zainzoe - Daftar Tagihan', {align:'center'});
  doc.moveDown();
  rows.forEach(r=> doc.fontSize(12).text(`#${r.id} provider:${r.provider_id} • Rp${r.amount} • ${r.month} • ${r.status}`));
  doc.end();
});

// ========== coupons (admin) [NEW] ==========
app.post('/api/admin.coupon.create', requireAuth, (req,res)=>{
  if(!isAdmin(req.user)) return res.json({ok:false,error:'Admin only'});
  const {code, type, value, active, expires_at} = req.body;
  db.prepare('INSERT OR REPLACE INTO coupons(code,type,value,active,expires_at) VALUES (?,?,?,?,?)')
    .run(String(code).toUpperCase(), type||'amount', Number(value||0), active?1:0, expires_at||null);
  res.json({ok:true});
});
app.get('/api/admin.coupon.list', requireAuth, (req,res)=>{
  if(!isAdmin(req.user)) return res.json({ok:false,error:'Admin only'});
  const rows = db.prepare('SELECT * FROM coupons ORDER BY id DESC LIMIT 200').all();
  res.json({rows});
});

// ========== PWA static [NEW] ==========
app.get('/manifest.webmanifest',(req,res)=>{
  res.sendFile(path.join(__dirname,'public','manifest.webmanifest'));
});
app.get('/sw.js',(req,res)=>{
  res.set('Service-Worker-Allowed','/');
  res.sendFile(path.join(__dirname,'public','sw.js'));
});

// ========== whoami & start ==========
app.get('/whoami',(req,res)=> res.send(req.cookies.me||'null'));
const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=> console.log('Zainzoe http://localhost:'+PORT));

// ========== backup otomatis harian [NEW] ==========
function dailyBackup(){
  try{
    const ts = new Date().toISOString().replace(/[:T]/g,'-').slice(0,19);
    const dest = `./backups/zainzoe-${ts}.db`;
    fs.copyFileSync(DB_FILE, dest);
    // keep last 7
    const files = fs.readdirSync('./backups').filter(f=>f.endsWith('.db')).sort();
    while(files.length>7){ const f = files.shift(); fs.unlinkSync(path.join('./backups',f)); }
    console.log('[backup] created', dest);
  }catch(e){ console.log('[backup error]', e.message); }
}
setInterval(dailyBackup, 24*60*60*1000); // tiap 24 jam

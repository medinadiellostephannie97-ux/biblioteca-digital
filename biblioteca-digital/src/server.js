require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const connectPgSimple = require('connect-pg-simple');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const { rateLimit } = require('express-rate-limit');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: true } : undefined });
const port = Number(process.env.PORT || 3000);
const loanDays = Math.max(1, Math.min(90, Number(process.env.LOAN_DAYS || 14)));
const maxActiveLoans = Math.max(1, Number(process.env.MAX_ACTIVE_LOANS || 3));
const PgStore = connectPgSimple(session);

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error('Defina SESSION_SECRET com pelo menos 32 caracteres no arquivo .env.');
}

app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], scriptSrc: ["'self'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"] } } }));
app.use(express.json({ limit: '20kb' }));
app.use(session({
  store: new PgStore({ pool, tableName: 'user_sessions', createTableIfMissing: true }),
  name: 'biblioteca.sid', secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8 * 60 * 60 * 1000 }
}));

const api = express.Router();
const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' } });
const text = (v, max = 240) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const fail = (res, status, error) => res.status(status).json({ error });
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
function requireAuth(req, res, next) { if (!req.session.user) return fail(res, 401, 'Entre para continuar.'); next(); }
function requireAdmin(req, res, next) { if (req.session.user?.role !== 'admin') return fail(res, 403, 'Apenas a administração pode realizar esta ação.'); next(); }
function requireReader(req, res, next) { if (req.session.user?.role !== 'reader') return fail(res, 403, 'Esta ação está disponível para leitores.'); next(); }
const todaySql = "(now() AT TIME ZONE 'America/Sao_Paulo')::date";

api.get('/status', async (req, res, next) => {
  try { const { rows } = await pool.query("SELECT EXISTS(SELECT 1 FROM users WHERE role='admin') AS configured"); res.json({ configured: rows[0].configured, user: req.session.user || null }); } catch (e) { next(e); }
});

api.post('/setup', loginLimit, async (req, res, next) => {
  const name = text(req.body.name, 120), username = text(req.body.username, 60).toLowerCase(), password = req.body.password;
  if (name.length < 2 || !/^[a-z0-9._-]{3,60}$/.test(username) || typeof password !== 'string' || password.length < 10 || password.length > 72) return fail(res, 400, 'Informe nome, usuário (3 a 60 caracteres) e senha (10 a 72 caracteres).');
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); await client.query('LOCK TABLE users IN EXCLUSIVE MODE');
    const existing = await client.query("SELECT 1 FROM users WHERE role='admin' LIMIT 1");
    if (existing.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'A administração inicial já foi configurada.'); }
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await client.query("INSERT INTO users(name,username,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id,name,username,role", [name, username, hash]);
    await client.query('COMMIT'); req.session.user = rows[0]; req.session.regenerate(err => { if (err) return next(err); req.session.user = rows[0]; res.status(201).json({ user: rows[0] }); });
  } catch (e) { await client.query('ROLLBACK'); if (e.code === '23505') return fail(res, 409, 'Este usuário já está em uso.'); next(e); }
  finally { client.release(); }
});

api.post('/login', loginLimit, async (req, res, next) => {
  try {
    const username = text(req.body.username, 60).toLowerCase(), password = req.body.password;
    const { rows } = await pool.query(`SELECT id,name,username,password_hash,role,active,expires_on FROM users WHERE username=$1`, [username]);
    const user = rows[0];
    if (!user || typeof password !== 'string' || !(await bcrypt.compare(password, user.password_hash))) return fail(res, 401, 'Usuário ou senha incorretos.');
    if (!user.active || (user.role === 'reader' && user.expires_on < new Date().toISOString().slice(0, 10))) return fail(res, 403, 'Acesso expirado ou desativado. Procure a biblioteca.');
    delete user.password_hash; req.session.regenerate(err => { if (err) return next(err); req.session.user = user; res.json({ user }); });
  } catch (e) { next(e); }
});
api.post('/logout', (req, res) => req.session.destroy(err => { if (err) return fail(res, 500, 'Não foi possível encerrar a sessão.'); res.clearCookie('biblioteca.sid', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' }); res.status(204).end(); }));
api.get('/me', requireAuth, (req, res) => res.json({ user: req.session.user }));

api.get('/dashboard', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT (SELECT count(*)::int FROM users WHERE role='reader') readers,
      (SELECT count(*)::int FROM books) titles, (SELECT coalesce(sum(total_copies),0)::int FROM books) copies,
      (SELECT count(*)::int FROM loans WHERE returned_at IS NULL) active_loans,
      (SELECT count(*)::int FROM loans WHERE returned_at IS NULL AND due_on < ${todaySql}) overdue`);
    res.json(rows[0]);
  } catch (e) { next(e); }
});

api.get('/books', requireAuth, async (req, res, next) => {
  try {
    const q = text(req.query.q, 120), category = text(req.query.category, 80);
    const { rows } = await pool.query(`SELECT b.id,b.title,b.author,b.category,b.pdf_url,b.total_copies,
      b.total_copies-count(l.id)::int AS available_copies FROM books b LEFT JOIN loans l ON l.book_id=b.id AND l.returned_at IS NULL
      WHERE ($1='' OR b.title ILIKE '%'||$1||'%' OR b.author ILIKE '%'||$1||'%') AND ($2='' OR b.category=$2)
      GROUP BY b.id ORDER BY b.title`, [q, category]);
    res.json(rows);
  } catch (e) { next(e); }
});
api.post('/books', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { title, author, category = 'Outros', pdfUrl = '', copies = 1 } = req.body;
    const t = text(title), a = text(author, 160), c = text(category, 80) || 'Outros', url = text(pdfUrl, 1000), n = Number(copies);
    if (!t || !a || !Number.isInteger(n) || n < 1 || n > 10000 || (url && !/^https?:\/\//i.test(url))) return fail(res, 400, 'Confira título, autor, quantidade de exemplares e link do PDF.');
    const { rows } = await pool.query('INSERT INTO books(title,author,category,pdf_url,total_copies) VALUES($1,$2,$3,$4,$5) RETURNING *', [t,a,c,url||null,n]); res.status(201).json(rows[0]);
  } catch (e) { next(e); }
});
api.patch('/books/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { title, author, category, pdfUrl, copies } = req.body;
    const n = Number(copies), url = text(pdfUrl || '', 1000);
    if (!text(title) || !text(author,160) || !Number.isInteger(n) || n < 1 || n > 10000 || (url && !/^https?:\/\//i.test(url))) return fail(res,400,'Confira os dados informados.');
    const { rows } = await pool.query(`UPDATE books SET title=$1,author=$2,category=$3,pdf_url=$4,total_copies=$5 WHERE id=$6 AND $5 >= (SELECT count(*) FROM loans WHERE book_id=$6 AND returned_at IS NULL) RETURNING *`, [text(title),text(author,160),text(category,80)||'Outros',url||null,n,req.params.id]);
    if (!rows[0]) return fail(res,409,'Livro não encontrado ou a quantidade é menor que os empréstimos ativos.'); res.json(rows[0]);
  } catch (e) { next(e); }
});
api.delete('/books/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try { const r = await pool.query('DELETE FROM books WHERE id=$1', [req.params.id]); if (!r.rowCount) return fail(res,404,'Livro não encontrado.'); res.status(204).end(); }
  catch (e) { if (e.code === '23503') return fail(res,409,'Este livro possui histórico de empréstimos e não pode ser removido.'); next(e); }
});

api.get('/readers', requireAuth, requireAdmin, async (req, res, next) => {
  try { const { rows } = await pool.query(`SELECT u.id,u.name,u.username,u.active,u.expires_on,
    count(l.id) FILTER(WHERE l.returned_at IS NULL)::int AS active_loans FROM users u LEFT JOIN loans l ON l.reader_id=u.id
    WHERE u.role='reader' GROUP BY u.id ORDER BY u.name`); res.json(rows); } catch(e) { next(e); }
});
api.post('/readers', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const name=text(req.body.name,120), username=text(req.body.username,60).toLowerCase(), password=req.body.password, expiry=req.body.expiresOn;
    if(name.length<2 || !/^[a-z0-9._-]{3,60}$/.test(username) || typeof password!=='string' || password.length<10 || password.length>72 || !validDate(expiry) || expiry<new Date().toISOString().slice(0,10)) return fail(res,400,'Informe nome, usuário válido, senha de 10 a 72 caracteres e validade futura.');
    const hash=await bcrypt.hash(password,12), {rows}=await pool.query("INSERT INTO users(name,username,password_hash,role,expires_on) VALUES($1,$2,$3,'reader',$4) RETURNING id,name,username,active,expires_on",[name,username,hash,expiry]); res.status(201).json(rows[0]);
  } catch(e) { if(e.code==='23505') return fail(res,409,'Este nome de usuário já está em uso.'); next(e); }
});
api.patch('/readers/:id', requireAuth, requireAdmin, async (req,res,next)=>{
  try { const {active,expiresOn}=req.body; if(typeof active!=='boolean'||!validDate(expiresOn)) return fail(res,400,'Informe situação e data de validade válidas.');
    const {rows}=await pool.query("UPDATE users SET active=$1,expires_on=$2 WHERE id=$3 AND role='reader' RETURNING id,name,username,active,expires_on",[active,expiresOn,req.params.id]); if(!rows[0])return fail(res,404,'Leitor não encontrado.'); res.json(rows[0]);
  } catch(e){next(e);}
});

api.get('/loans', requireAuth, async (req,res,next)=>{
  try {
    const isAdmin=req.session.user.role==='admin';
    const {rows}=await pool.query(`SELECT l.id,l.book_id,l.reader_id,b.title,b.author,u.name AS reader_name,u.username AS reader_username,
      l.checked_out_at,l.due_on,l.returned_at,(l.returned_at IS NULL AND l.due_on < ${todaySql}) AS overdue
      FROM loans l JOIN books b ON b.id=l.book_id JOIN users u ON u.id=l.reader_id
      WHERE ($1::boolean OR l.reader_id=$2) ORDER BY l.returned_at NULLS FIRST,l.due_on`,[isAdmin,req.session.user.id]); res.json(rows);
  }catch(e){next(e);}
});
api.post('/loans', requireAuth, requireAdmin, async(req,res,next)=>{
  const client=await pool.connect();
  try{
    const bookId=Number(req.body.bookId),readerId=Number(req.body.readerId);
    if(!Number.isInteger(bookId)||!Number.isInteger(readerId))return fail(res,400,'Selecione um livro e um leitor.');
    await client.query('BEGIN');
    const book=await client.query('SELECT id,total_copies FROM books WHERE id=$1 FOR UPDATE',[bookId]);
    const reader=await client.query(`SELECT id,active,expires_on FROM users WHERE id=$1 AND role='reader' FOR UPDATE`,[readerId]);
    if(!book.rowCount||!reader.rowCount){await client.query('ROLLBACK');return fail(res,404,'Livro ou leitor não encontrado.');}
    const r=reader.rows[0];
    if(!r.active||r.expires_on<new Date().toISOString().slice(0,10)){await client.query('ROLLBACK');return fail(res,409,'Este leitor está vencido ou desativado.');}
    const [{rows:active}, {rows:count}]=await Promise.all([
      client.query('SELECT count(*)::int AS n FROM loans WHERE book_id=$1 AND returned_at IS NULL',[bookId]),
      client.query('SELECT count(*)::int AS n FROM loans WHERE reader_id=$1 AND returned_at IS NULL',[readerId])
    ]);
    if(active[0].n>=book.rows[0].total_copies){await client.query('ROLLBACK');return fail(res,409,'Não há exemplares disponíveis deste livro.');}
    if(count[0].n>=maxActiveLoans){await client.query('ROLLBACK');return fail(res,409,`Este leitor atingiu o limite de ${maxActiveLoans} empréstimos ativos.`);}
    const {rows}=await client.query(`INSERT INTO loans(book_id,reader_id,due_on) VALUES($1,$2,(${todaySql} + $3::int)) RETURNING *`,[bookId,readerId,loanDays]);
    await client.query('COMMIT');res.status(201).json(rows[0]);
  }catch(e){await client.query('ROLLBACK');next(e);}finally{client.release();}
});
api.post('/loans/:id/return', requireAuth, async(req,res,next)=>{
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const {rows}=await client.query('SELECT id,reader_id,returned_at FROM loans WHERE id=$1 FOR UPDATE',[req.params.id]);
    const loan=rows[0];
    if(!loan){await client.query('ROLLBACK');return fail(res,404,'Empréstimo não encontrado.');}
    if(req.session.user.role!=='admin'&&Number(loan.reader_id)!==Number(req.session.user.id)){await client.query('ROLLBACK');return fail(res,403,'Sem permissão para devolver este livro.');}
    if(loan.returned_at){await client.query('ROLLBACK');return fail(res,409,'Este livro já foi devolvido.');}
    const result=await client.query('UPDATE loans SET returned_at=now() WHERE id=$1 RETURNING *',[req.params.id]);await client.query('COMMIT');res.json(result.rows[0]);
  }catch(e){await client.query('ROLLBACK');next(e);}finally{client.release();}
});

app.use('/api',api);
app.use(express.static(path.join(__dirname,'..','public'),{extensions:['html'],maxAge:process.env.NODE_ENV==='production'?'1h':0}));
app.use('/api',(err,req,res,next)=>{console.error(err);res.status(500).json({error:'Não foi possível concluir a solicitação.'});});
app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'..','public','index.html')));

async function start(){
  await pool.query(fs.readFileSync(path.join(__dirname,'..','db','schema.sql'),'utf8'));
  app.listen(port,()=>console.log(`Biblioteca Virtual disponível em http://localhost:${port}`));
}
start().catch(err=>{console.error('Falha ao iniciar a aplicação:',err.message);process.exit(1);});
process.on('SIGTERM',async()=>{await pool.end();process.exit(0);});

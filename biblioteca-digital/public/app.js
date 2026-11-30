const $ = id => document.getElementById(id);
const state = { user: null, books: [], readers: [], loans: [], activeView: '' };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path, options = {}) {
  const response = await fetch(`/api${path}`, { credentials:'same-origin', ...options, headers:{...(options.body ? {'Content-Type':'application/json'} : {}), ...(options.headers || {})} });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Não foi possível concluir a solicitação.');
  return data;
}
const json = form => Object.fromEntries(new FormData(form).entries());
function message(id, text, success = false) { const el=$(id); el.textContent=text; el.classList.toggle('success',success); }
function show(view) { ['setupView','loginView','appView'].forEach(id=>$(id).classList.toggle('hidden',id!==view)); }
function showTab(id) {
  state.activeView=id;
  document.querySelectorAll('.view').forEach(el=>el.classList.toggle('hidden',el.id!==id));
  document.querySelectorAll('.tab').forEach(el=>el.classList.toggle('active',el.dataset.view===id));
  refreshView().catch(showError);
}
function enter(user) {
  state.user=user; show('appView');
  $('welcomeTitle').textContent=`Olá, ${user.name}!`;
  $('welcomeSubtitle').textContent=user.role==='admin'?'Área administrativa da biblioteca':`Acesso válido até ${new Date(`${user.expires_on}T12:00:00`).toLocaleDateString('pt-BR')}`;
  $('adminNav').classList.toggle('hidden',user.role!=='admin'); $('readerNav').classList.toggle('hidden',user.role!=='reader');
  showTab(user.role==='admin'?'dashboardView':'catalogView');
}
function showError(error) { toast(error.message); }
let toastTimer;
function toast(text) { const el=$('toast'); el.textContent=text; el.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.add('hidden'),3500); }
async function refreshView() {
  switch(state.activeView) {
    case 'dashboardView': return renderDashboard();
    case 'booksView': return renderBooks();
    case 'readersView': return renderReaders();
    case 'loansView': return renderLoans(true);
    case 'myLoansView': return renderLoans(false);
    case 'catalogView': return renderCatalog();
  }
}
async function renderDashboard() {
  const d=await api('/dashboard'), items=[['Leitores',d.readers],['Títulos',d.titles],['Exemplares',d.copies],['Empréstimos ativos',d.active_loans],['Em atraso',d.overdue]];
  $('stats').innerHTML=items.map(([label,value])=>`<div class="stat"><strong>${value}</strong><span>${label}</span></div>`).join('');
}
async function getBooks(q='',category='') { return api(`/books?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`); }
function bookMarkup(book, admin=false) {
  const available=Number(book.available_copies), total=Number(book.total_copies);
  return `<article class="book-card"><div class="book-icon" aria-hidden="true">📚</div><h3>${escapeHtml(book.title)}</h3><div class="book-meta">${escapeHtml(book.author)}</div><span class="pill">${escapeHtml(book.category)}</span><div class="book-meta">${available} de ${total} ${total===1?'exemplar disponível':'exemplares disponíveis'}</div>${book.pdf_url?`<a class="button secondary" href="${escapeHtml(book.pdf_url)}" target="_blank" rel="noopener noreferrer">Abrir PDF</a>`:''}${admin?`<div class="record-actions" style="margin-top:10px"><button class="button light-danger" data-delete-book="${book.id}">Remover</button></div>`:''}</article>`;
}
async function renderBooks() {
  const q=$('bookSearch').value.trim(); const list=await getBooks(q);
  $('adminBookList').innerHTML=list.length?list.map(b=>bookMarkup(b,true)).join(''):'<p class="empty">Nenhum livro encontrado.</p>';
  $('loanForm').elements.bookId.innerHTML='<option value="">Selecione um livro</option>'+list.filter(b=>b.available_copies>0).map(b=>`<option value="${b.id}">${escapeHtml(b.title)} (${b.available_copies} disponível(is))</option>`).join('');
}
async function renderCatalog() {
  const list=await getBooks($('catalogSearch').value.trim(),$('categoryFilter').value);
  $('catalogList').innerHTML=list.length?list.map(b=>bookMarkup(b)).join(''):'<p class="empty">Nenhum livro encontrado.</p>';
}
async function renderReaders() {
  state.readers=await api('/readers');
  $('readerList').innerHTML=state.readers.length?state.readers.map(r=>`<article class="record"><div><h3>${escapeHtml(r.name)}</h3><p>@${escapeHtml(r.username)} · ${r.active?'Ativo':'Desativado'} · ${r.active_loans} empréstimo(s) em aberto</p></div><div class="record-actions"><input aria-label="Validade do acesso de ${escapeHtml(r.name)}" type="date" min="${today()}" value="${escapeHtml(String(r.expires_on).slice(0,10))}" data-expiry="${r.id}"><button class="button secondary" data-save-reader="${r.id}" data-active="${!r.active}">${r.active?'Desativar':'Ativar'} · salvar</button></div></article>`).join(''):'<p class="empty">Nenhum leitor cadastrado.</p>';
  $('loanForm').elements.readerId.innerHTML='<option value="">Selecione um leitor</option>'+state.readers.filter(r=>r.active).map(r=>`<option value="${r.id}">${escapeHtml(r.name)} · @${escapeHtml(r.username)}</option>`).join('');
}
async function renderLoans(admin) {
  if(admin) {
    const [books, readers]=await Promise.all([getBooks(),api('/readers')]);
    state.readers=readers;
    $('loanForm').elements.bookId.innerHTML='<option value="">Selecione um livro</option>'+books.filter(b=>b.available_copies>0).map(b=>`<option value="${b.id}">${escapeHtml(b.title)} (${b.available_copies} disponível(is))</option>`).join('');
    $('loanForm').elements.readerId.innerHTML='<option value="">Selecione um leitor</option>'+readers.filter(r=>r.active).map(r=>`<option value="${r.id}">${escapeHtml(r.name)} · @${escapeHtml(r.username)}</option>`).join('');
  }
  state.loans=await api('/loans'); const target=$(admin?'loanList':'myLoanList');
  target.innerHTML=state.loans.length?state.loans.map(l=>`<article class="record"><div><h3>${escapeHtml(l.title)} <span class="book-meta">· ${escapeHtml(l.author)}</span></h3><p>${admin?`Leitor: ${escapeHtml(l.reader_name)} (@${escapeHtml(l.reader_username)}) · `:''}${l.returned_at?`Devolvido em ${new Date(l.returned_at).toLocaleDateString('pt-BR')}`:`Devolução prevista: ${new Date(`${String(l.due_on).slice(0,10)}T12:00:00`).toLocaleDateString('pt-BR')}`}</p>${l.overdue?'<span class="pill warn">Em atraso</span>':''}</div>${!l.returned_at?`<button class="button ${admin?'secondary':'primary'}" data-return="${l.id}">Registrar devolução</button>`:''}</article>`).join(''):'<p class="empty">Nenhum empréstimo registrado.</p>';
}
async function submitForm(form, path, successId, successText) {
  try { const result=await api(path,{method:'POST',body:JSON.stringify(json(form))}); form.reset(); message(successId,successText,true); await refreshView(); return result; }
  catch(e) { message(successId,e.message); }
}
$('setupForm').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;try{const {user}=await api('/setup',{method:'POST',body:JSON.stringify(json(form))});form.reset();enter(user);}catch(err){message('setupMessage',err.message);}});
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();try{const {user}=await api('/login',{method:'POST',body:JSON.stringify(json(e.currentTarget))});message('loginMessage','');e.currentTarget.reset();enter(user);}catch(err){message('loginMessage',err.message);}});
$('logoutButton').addEventListener('click',async()=>{try{await api('/logout',{method:'POST'});state.user=null;show('loginView');}catch(e){showError(e);}});
$('bookForm').addEventListener('submit',e=>{e.preventDefault();submitForm(e.currentTarget,'/books','bookMessage','Livro adicionado ao acervo.');});
$('readerForm').addEventListener('submit',e=>{e.preventDefault();submitForm(e.currentTarget,'/readers','readerMessage','Leitor cadastrado com sucesso.');});
$('loanForm').addEventListener('submit',async e=>{e.preventDefault();try{const d=json(e.currentTarget);d.bookId=Number(d.bookId);d.readerId=Number(d.readerId);await api('/loans',{method:'POST',body:JSON.stringify(d)});e.currentTarget.reset();message('loanMessage','Retirada registrada com sucesso.',true);await Promise.all([renderLoans(true),renderBooks(),renderReaders()]);}catch(err){message('loanMessage',err.message);}});
document.querySelectorAll('.tabs').forEach(nav=>nav.addEventListener('click',e=>{const button=e.target.closest('[data-view]');if(button)showTab(button.dataset.view);}));
document.querySelectorAll('[data-refresh]').forEach(button=>button.addEventListener('click',()=>refreshView().catch(showError)));
$('bookSearch').addEventListener('input',()=>renderBooks().catch(showError)); $('catalogSearch').addEventListener('input',()=>renderCatalog().catch(showError)); $('categoryFilter').addEventListener('change',()=>renderCatalog().catch(showError));
document.addEventListener('click',async e=>{
  const del=e.target.closest('[data-delete-book]'); const ret=e.target.closest('[data-return]'); const save=e.target.closest('[data-save-reader]');
  try {
    if(del){if(!confirm('Remover este livro do acervo? O histórico de empréstimos será mantido.'))return;await api(`/books/${del.dataset.deleteBook}`,{method:'DELETE'});toast('Livro removido.');await renderBooks();}
    if(ret){await api(`/loans/${ret.dataset.return}/return`,{method:'POST',body:JSON.stringify({})});toast('Devolução registrada.');await refreshView();}
    if(save){const expiry=document.querySelector(`[data-expiry="${save.dataset.saveReader}"]`).value;if(!expiry)return toast('Escolha uma data de validade.');await api(`/readers/${save.dataset.saveReader}`,{method:'PATCH',body:JSON.stringify({active:save.dataset.active==='true',expiresOn:expiry})});toast('Acesso do leitor atualizado.');await renderReaders();}
  }catch(err){showError(err);}
});
async function initialize(){
  try{const status=await api('/status');if(status.user)enter(status.user);else show(status.configured?'loginView':'setupView');}
  catch{show('loginView');message('loginMessage','Não foi possível conectar à biblioteca. Verifique o servidor e tente novamente.');}
  $('readerForm').elements.expiresOn.min=today();
}
initialize();

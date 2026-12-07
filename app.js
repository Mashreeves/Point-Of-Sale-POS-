/* Till POS – frontend. All data lives in the `db` layer below (browser storage for now).
   When the Python/MySQL backend is ready, replace db.get/db.set calls with fetch() to your API. */
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const money=n=>'KSh '+Math.round(n).toLocaleString('en-KE');
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const db={get(k,d){try{const v=localStorage.getItem('till_'+k);return v?JSON.parse(v):d}catch{return d}},
          set(k,v){try{localStorage.setItem('till_'+k,JSON.stringify(v))}catch{}}};

const seed=[['Bread 400g','6161001','Bakery',65,40],['Milk 500ml','6161002','Dairy',60,60],['Sugar 1kg','6161003','Groceries',190,30],
['Maize flour 2kg','6161004','Groceries',160,35],['Cooking oil 1L','6161005','Groceries',330,20],['Rice 1kg','6161006','Groceries',210,25],
['Eggs (tray)','6161007','Dairy',480,12],['Soap bar','6161008','Household',85,50],['Tea leaves 250g','6161009','Groceries',120,28],
['Soda 500ml','6161010','Drinks',70,80],['Water 1L','6161011','Drinks',50,90],['Airtime KSh 50','6161012','Services',50,200],
['Toothpaste','6161013','Household',150,3],['Matchbox','6161014','Household',10,100],['Salt 500g','6161015','Groceries',45,0],['Biscuits','6161016','Snacks',40,60]]
 .map((r,i)=>({id:i+1,name:r[0],barcode:r[1],cat:r[2],price:r[3],stock:r[4],min:5}));

let products=db.get('products',seed),sales=db.get('sales',[]),cart=[],cat='All',pay='cash',disc=0;
const prod=id=>products.find(p=>p.id===id);
const sub=()=>cart.reduce((s,l)=>s+l.qty*prod(l.id).price,0);
const total=()=>Math.max(0,sub()-disc);
const saleNo=()=>String((sales.at(-1)?.no||0)+1).padStart(4,'0');
const save=()=>{db.set('products',products);db.set('sales',sales)};
let tt;const toast=m=>{const t=$('#toast');t.textContent=m;t.classList.add('show');clearTimeout(tt);tt=setTimeout(()=>t.classList.remove('show'),2200)};

/* ---------- Sell ---------- */
function renderCats(){
  const cs=['All',...new Set(products.map(p=>p.cat))];
  $('#cats').innerHTML=cs.map(c=>`<button class="${c===cat?'on':''}" data-c="${esc(c)}">${esc(c)}</button>`).join('');
}
function filtered(){
  const q=$('#q').value.trim().toLowerCase();
  return products.filter(p=>(cat==='All'||p.cat===cat)&&(!q||p.name.toLowerCase().includes(q)||p.barcode.includes(q)));
}
function renderGrid(){
  const list=filtered();
  $('#grid').innerHTML=list.length?list.map(p=>{
    const inCart=cart.find(l=>l.id===p.id)?.qty||0,left=p.stock-inCart;
    return `<button class="item" data-id="${p.id}" ${left<=0?'disabled':''}><b>${esc(p.name)}</b>
      <small class="${left<=p.min?'low':''}">${left<=0?'Out of stock':left+' left'}</small><span class="p">${money(p.price)}</span></button>`}).join('')
    :'<p>No items match. Check the spelling or pick another category.</p>';
}
function renderCart(){
  $('#saleno').textContent='Sale #'+saleNo();
  $('#lines').innerHTML=cart.length?cart.map(l=>{const p=prod(l.id);
    return `<li><span>${esc(p.name)}</span><span>${money(l.qty*p.price)}</span>
      <span class="qty"><button data-d="-1" data-id="${l.id}" aria-label="Remove one ${esc(p.name)}">−</button>${l.qty}<button data-d="1" data-id="${l.id}" aria-label="Add one ${esc(p.name)}">+</button></span>
      <span style="color:#6b7a7d">@ ${money(p.price)}</span></li>`}).join('')
    :'<li class="empty">No items yet. Tap an item or scan a barcode.</li>';
  if(disc>sub())disc=sub();
  $('#sub').textContent=money(sub());$('#tot').textContent=money(total());
  $('#charge').textContent=cart.length?'Charge '+money(total()):'Charge';
  $('#charge').disabled=!cart.length;
  renderGrid();
}
function add(id){
  const p=prod(id),l=cart.find(x=>x.id===id);
  if((l?.qty||0)>=p.stock){toast(p.name+': no more in stock');return}
  l?l.qty++:cart.push({id,qty:1});renderCart();
}
function change(id,d){
  const l=cart.find(x=>x.id===id);if(!l)return;
  if(d>0&&l.qty>=prod(id).stock){toast('No more in stock');return}
  l.qty+=d;if(l.qty<=0)cart=cart.filter(x=>x!==l);renderCart();
}
$('#grid').onclick=e=>{const b=e.target.closest('.item');if(b)add(+b.dataset.id)};
$('#lines').onclick=e=>{const b=e.target.closest('button');if(b)change(+b.dataset.id,+b.dataset.d)};
$('#cats').onclick=e=>{const b=e.target.closest('button');if(b){cat=b.dataset.c;renderCats();renderGrid()}};
$('#q').oninput=renderGrid;
$('#q').onkeydown=e=>{
  if(e.key!=='Enter')return;
  const v=e.target.value.trim(),exact=products.find(p=>p.barcode===v),list=filtered();
  const hit=exact||(list.length===1?list[0]:null);
  if(hit){hit.stock>0?add(hit.id):toast(hit.name+' is out of stock');e.target.value='';renderGrid()}
  else if(v)toast('No single match. Narrow the search or scan again.');
};
$('#disc').oninput=e=>{disc=Math.max(0,+e.target.value||0);renderCart();if(disc>sub())e.target.value=disc};
$('#pay').onclick=e=>{const b=e.target.closest('button');if(!b)return;pay=b.dataset.p;$$('#pay button').forEach(x=>x.classList.toggle('on',x===b))};
$('#clear').onclick=()=>{cart=[];disc=0;$('#disc').value=0;renderCart()};

/* ---------- Checkout ---------- */
const dlg=$('#dlg'),body=$('#dbody');
function openCheckout(){
  if(!cart.length)return;
  const T=total(),f={cash:`<label for="tn">Cash received (KSh)</label><input id="tn" type="number" min="${T}" inputmode="numeric" value="${T}"><div class="change" id="ch">Change: ${money(0)}</div>`,
   mpesa:`<label for="ph">Customer phone</label><input id="ph" inputmode="tel" placeholder="0712345678"><p style="color:var(--mute)">An M-Pesa prompt will be sent to this number once the backend is connected. For now, this marks the sale as paid.</p>`,
   credit:`<label for="cn">Customer name</label><input id="cn" placeholder="Who is taking this on credit?"><label for="cp">Phone</label><input id="cp" inputmode="tel" placeholder="0712345678">`}[pay];
  body.innerHTML=`<h3>Collect ${money(T)}</h3><div>${{cash:'Cash',mpesa:'M-Pesa',credit:'Credit sale'}[pay]}</div>${f}
   <div class="err" id="err"></div><div class="row"><button class="alt" id="no">Back</button><button class="go" id="ok">Complete sale</button></div>`;
  dlg.showModal();
  const tn=$('#tn');if(tn){tn.oninput=()=>{$('#ch').textContent='Change: '+money(Math.max(0,tn.value-T))};tn.select()}else body.querySelector('input').focus();
  $('#no').onclick=()=>dlg.close();
  $('#ok').onclick=()=>complete(T);
}
function complete(T){
  const err=m=>($('#err').textContent=m,false),phone=/^(07|01)\d{8}$/;let extra={};
  if(pay==='cash'){const t=+$('#tn').value;if(!(t>=T))return err('Cash received is less than the total. Enter at least '+money(T)+'.');extra={tendered:t,change:t-T}}
  if(pay==='mpesa'){const p=$('#ph').value.trim();if(!phone.test(p))return err('Enter a phone number like 0712345678.');extra={phone:p}}
  if(pay==='credit'){const n=$('#cn').value.trim(),p=$('#cp').value.trim();if(!n)return err('Enter the customer name.');if(!phone.test(p))return err('Enter a phone number like 0712345678.');extra={customer:n,phone:p}}
  const s={no:+saleNo(),at:Date.now(),method:pay,sub:sub(),disc,total:T,extra,
    lines:cart.map(l=>({name:prod(l.id).name,qty:l.qty,price:prod(l.id).price}))};
  cart.forEach(l=>prod(l.id).stock-=l.qty);
  sales.push(s);save();cart=[];disc=0;$('#disc').value=0;
  showSlip(s,true);renderCats();renderCart();
}
function showSlip(s,fresh){
  const d=new Date(s.at),no=String(s.no).padStart(4,'0'),m={cash:'Cash',mpesa:'M-Pesa',credit:'Credit'}[s.method];
  body.innerHTML=`<div class="paper" id="slip"><h3>Till Shop</h3><p class="c">Receipt #${no}</p><p class="c">${d.toLocaleString('en-KE')}</p><hr>
   ${s.lines.map(l=>`<p><span>${l.qty} × ${esc(l.name)}</span><span>${money(l.qty*l.price)}</span></p>`).join('')}<hr>
   <p><span>Subtotal</span><span>${money(s.sub)}</span></p>${s.disc?`<p><span>Discount</span><span>−${money(s.disc)}</span></p>`:''}
   <p><b>Total</b><b>${money(s.total)}</b></p><p><span>Paid by</span><span>${m}</span></p>
   ${s.extra.tendered?`<p><span>Received</span><span>${money(s.extra.tendered)}</span></p><p><span>Change</span><span>${money(s.extra.change)}</span></p>`:''}
   ${s.extra.customer?`<p><span>On credit</span><span>${esc(s.extra.customer)}</span></p>`:''}<hr><p class="c">Thank you. Karibu again.</p></div>
   <div class="row"><button class="alt" id="pr">Print receipt</button><button class="go" id="nw">${fresh?'New sale':'Close'}</button></div>`;
  if(!dlg.open)dlg.showModal();
  $('#pr').onclick=()=>window.print();$('#nw').onclick=()=>{dlg.close();$('#q').focus()};
}
$('#charge').onclick=openCheckout;

/* ---------- Stock ---------- */
function renderStock(){
  $('#rows').innerHTML=products.map(p=>`<tr><td>${esc(p.name)}</td><td class="n">${esc(p.barcode)}</td><td>${esc(p.cat)}</td><td class="n">${money(p.price)}</td>
   <td class="n">${p.stock} ${p.stock<=p.min?'<span class="tag low">'+(p.stock?'Low':'Out')+'</span>':''}</td><td><button class="ghost" data-r="${p.id}">Restock</button></td></tr>`).join('');
}
$('#rows').onclick=e=>{
  const b=e.target.closest('[data-r]');if(!b)return;
  const p=prod(+b.dataset.r),n=parseInt(prompt('Add how many units of '+p.name+'?'),10);
  if(n>0){p.stock+=n;save();renderStock();renderGrid();toast(p.name+': +'+n+' in stock')}
};
$('#add').onsubmit=e=>{
  e.preventDefault();const f=new FormData(e.target),barcode=f.get('barcode').trim();
  if(products.some(p=>p.barcode===barcode))return toast('That barcode already belongs to another item.');
  products.push({id:Math.max(0,...products.map(p=>p.id))+1,name:f.get('name').trim(),barcode,cat:f.get('cat').trim(),price:+f.get('price'),stock:+f.get('stock'),min:5});
  save();e.target.reset();renderStock();renderCats();renderGrid();toast('Item added');
};

/* ---------- Sales ---------- */
function renderSales(){
  const day=new Date().toDateString(),today=sales.filter(s=>new Date(s.at).toDateString()===day),sum=m=>today.filter(s=>!m||s.method===m).reduce((a,s)=>a+s.total,0);
  $('#stats').innerHTML=[['Sales today',today.length],['Total today',money(sum())],['Cash',money(sum('cash'))],['M-Pesa',money(sum('mpesa'))],['Credit owed',money(sum('credit'))]]
    .map(([a,b])=>`<div><small>${a}</small><b>${b}</b></div>`).join('');
  $('#hist').innerHTML=sales.length?[...sales].reverse().slice(0,50).map(s=>`<tr><td>#${String(s.no).padStart(4,'0')}</td><td>${new Date(s.at).toLocaleString('en-KE')}</td>
   <td>${s.lines.reduce((a,l)=>a+l.qty,0)}</td><td>${s.method}</td><td class="n">${money(s.total)}</td><td><button class="ghost" data-s="${s.no}">View</button></td></tr>`).join('')
   :'<tr><td colspan="6">No sales yet. Complete a sale on the Sell tab and it will appear here.</td></tr>';
}
$('#hist').onclick=e=>{const b=e.target.closest('[data-s]');if(b)showSlip(sales.find(s=>s.no==b.dataset.s),false)};
$('#reset').onclick=()=>{if(confirm('Delete all sales and restore the sample items?')){products=JSON.parse(JSON.stringify(seed));sales=[];cart=[];save();renderAll();toast('Test data reset')}};

/* ---------- Tabs, shortcuts ---------- */
$('#tabs').onclick=e=>{const b=e.target.closest('button');if(!b)return;
  $$('#tabs button').forEach(x=>x.classList.toggle('on',x===b));$$('.view').forEach(v=>v.classList.toggle('on',v.id===b.dataset.v));
  if(b.dataset.v==='stock')renderStock();if(b.dataset.v==='sales')renderSales();if(b.dataset.v==='sell')$('#q').focus()};
document.onkeydown=e=>{if(e.key==='F2'){e.preventDefault();$('#q').focus()}if(e.key==='F9'&&!dlg.open){e.preventDefault();openCheckout()}};
function renderAll(){renderCats();renderCart();renderStock();renderSales()}
renderAll();
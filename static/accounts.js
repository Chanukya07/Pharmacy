// Party balances and expenses. This module adds its own navigation and page so
// the existing billing screens can load independently.
const accountsButton = document.createElement('button');
accountsButton.type = 'button';
accountsButton.dataset.page = 'accounts';
accountsButton.innerHTML = '<svg><use href="#icon-users"/></svg><span>Accounts & expenses</span>';
$('#sidebar button[data-page="masters"]').after(accountsButton);
accountsButton.onclick = () => showPage('accounts');

const accountsPage = document.createElement('section');
accountsPage.id = 'accounts';
accountsPage.className = 'page';
accountsPage.hidden = true;
accountsPage.innerHTML = `
  <div class="module-heading account-heading">
    <div><span class="eyebrow">MONEY IN & OUT</span><h2>Accounts & expenses</h2>
      <p>See what customers owe, what suppliers are due, and what your pharmacy spends.</p></div>
  </div>
  <div id="payment-recovery" class="panel account-recovery" hidden>
    <strong>Check an earlier payment save</strong><p id="payment-recovery-detail"></p>
    <button id="retry-pending-payment" type="button" class="primary">Retry / check payment</button>
  </div>
  <div id="account-totals" class="summary"></div>
  <div class="account-grid">
    <div class="panel account-card">
      <div class="section-heading"><div><span class="eyebrow">PARTIES</span><h3>Customer & supplier balances</h3></div></div>
      <div class="fields account-filters">
        <label>Type <select id="account-kind"><option value="">All</option><option value="customer">Customers</option><option value="supplier">Suppliers</option></select></label>
        <label>Find a party <input id="account-search" type="search" placeholder="Name" autocomplete="off"></label>
      </div>
      <div id="account-list" class="account-list"></div>
    </div>
    <div class="panel account-card account-detail" id="account-detail" hidden>
      <div class="section-heading"><div><span class="eyebrow">STATEMENT</span><h3 id="account-party-name"></h3><p id="account-party-status"></p></div></div>
      <h4>Bills & balances</h4>
      <div class="table-wrap"><table class="account-documents"><thead><tr><th>Bill</th><th>Date</th><th>Bill value</th><th>Returns</th><th>Paid</th><th>Balance</th><th></th></tr></thead><tbody id="account-documents"></tbody></table></div>
      <form id="account-payment-form" class="account-form" hidden>
        <input name="kind" type="hidden"><input name="bill_id" type="hidden"><input name="direction" type="hidden">
        <h4 id="account-payment-title">Record payment</h4><p class="hint" id="account-payment-hint"></p>
        <p class="hint" id="account-payment-pending" hidden>A previous payment save may have completed. Check the statement before changing its details; retrying the same entry is safe.</p>
        <div class="fields">
          <label>Date <input name="date" type="date" required></label>
          <label>Amount ₹ <input name="amount" type="number" min="0.01" step="0.01" required></label>
          <label>Method <select name="method"><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank transfer</option></select></label>
          <label>Reference / note <input name="reference" maxlength="120" placeholder="Optional receipt or UTR"></label>
        </div>
        <div class="actions"><button type="submit" class="primary">Save payment</button><button type="button" id="account-cancel-payment">Cancel</button></div>
      </form>
      <h4>Account activity</h4>
      <div class="table-wrap"><table class="account-transactions"><thead><tr><th>Date</th><th>Entry</th><th>Reference</th><th>Method</th><th>Amount</th></tr></thead><tbody id="account-transactions"></tbody></table></div>
    </div>
  </div>
  <div class="panel account-card account-expenses">
    <div class="section-heading"><div><span class="eyebrow">RUNNING COSTS</span><h3>Expenses</h3><p>Record rent, utilities and other pharmacy costs.</p></div><strong id="expense-total"></strong></div>
    <div id="expense-recovery" class="account-recovery" hidden>
      <strong>Check an earlier expense save</strong><p id="expense-recovery-detail"></p>
      <button id="retry-pending-expense" type="button" class="primary">Retry / check expense</button>
    </div>
    <form id="expense-form" class="account-form">
      <p class="hint" id="expense-pending" hidden>A previous expense save may have completed. Check the register before changing its details; retrying the same entry is safe.</p>
      <div class="fields">
        <label>Date <input name="date" type="date" required></label>
        <label>Category <input name="category" list="expense-categories" maxlength="80" required placeholder="Select or type"></label>
        <datalist id="expense-categories"><option value="Rent"><option value="Electricity"><option value="Salary"><option value="Transport"><option value="Supplies"><option value="Other"></datalist>
        <label>Description <input name="description" maxlength="200" required placeholder="What was this for?"></label>
        <label>Amount ₹ <input name="amount" type="number" min="0.01" step="0.01" required></label>
        <label>Method <select name="method"><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank transfer</option></select></label>
      </div>
      <button type="submit" class="primary">Save expense</button>
    </form>
    <div class="account-expense-range">
      <h4>Expense register</h4>
      <form id="expense-range" class="fields">
        <label>From <input name="from" type="date" required></label>
        <label>To <input name="to" type="date" required></label>
        <button type="submit">Show expenses</button>
      </form>
    </div>
    <div class="table-wrap expense-table-wrap"><table class="expense-table"><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Method</th><th>Amount</th></tr></thead><tbody id="expense-items"></tbody></table></div>
  </div>`;
$('#reports').before(accountsPage);

const expenseRange = $('#expense-range');
const expenseStart = new Date();
expenseStart.setDate(expenseStart.getDate() - 29);
expenseRange.elements.from.value = `${expenseStart.getFullYear()}-${String(expenseStart.getMonth()+1).padStart(2,'0')}-${String(expenseStart.getDate()).padStart(2,'0')}`;
expenseRange.elements.to.value = today();
$('#expense-form').elements.date.value = today();

let accountListRevision = 0;
let selectedAccountId = null;
let accountDetailRevision = 0;
let accountSearchTimer;
function restoreRequest(scope) {
  try {
    const value = JSON.parse(localStorage.getItem(`pharmacy.pending.${scope}`) || 'null');
    if (value && typeof value.key === 'string' && typeof value.fingerprint === 'string'
        && value.payload && typeof value.payload === 'object') return value;
  } catch (_) { /* A corrupt local hint must not block entry. */ }
  return {key: null, fingerprint: null};
}
function clearRequest(scope) {
  localStorage.removeItem(`pharmacy.pending.${scope}`);
  return {key: null, fingerprint: null};
}
let paymentRequest = restoreRequest('payment');
let expenseRequest = restoreRequest('expense');
function renderPendingRecovery() {
  $('#payment-recovery').hidden = !paymentRequest.key;
  $('#expense-recovery').hidden = !expenseRequest.key;
  $('#account-payment-pending').hidden = !paymentRequest.key;
  $('#expense-pending').hidden = !expenseRequest.key;
  if (paymentRequest.key) {
    const item = paymentRequest.payload;
    $('#payment-recovery-detail').textContent = `${item.kind === 'customer' ? 'Customer' : 'Supplier'} bill #${item.bill_id}: ${item.direction === 'refund' ? 'refund' : 'payment'} ${rupees(Math.round(Number(item.amount) * 100))} on ${item.date}. A previous save may have completed; retrying these exact details is safe.`;
  }
  if (expenseRequest.key) {
    const item = expenseRequest.payload;
    $('#expense-recovery-detail').textContent = `${item.category} · ${item.description || 'Expense'} · ${rupees(Math.round(Number(item.amount) * 100))} on ${item.date}. A previous save may have completed; retrying these exact details is safe.`;
  }
}
renderPendingRecovery();

function newRequestPayload(form, state, scope) {
  const payload = Object.fromEntries(new FormData(form));
  const fingerprint = JSON.stringify(payload);
  if (state.key && fingerprint !== state.fingerprint) {
    throw new Error(`Resolve the earlier ${scope} save using the retry button before entering a different one.`);
  }
  if (!state.key) {
    state.fingerprint = fingerprint;
    state.key = crypto.randomUUID();
    state.payload = payload;
    localStorage.setItem(`pharmacy.pending.${scope}`, JSON.stringify(state));
    renderPendingRecovery();
  }
  return {...payload, request_key: state.key};
}

function handleRequestFailure(scope, error) {
  if (!error.ambiguous && !(error instanceof TypeError)) {
    if (scope === 'payment') paymentRequest = clearRequest(scope);
    else expenseRequest = clearRequest(scope);
    renderPendingRecovery();
  }
  message(error.message, true);
}

function accountBalanceText(kind, balance) {
  if (balance > 0) return kind === 'customer' ? `${rupees(balance)} to collect` : `${rupees(balance)} to pay`;
  if (balance < 0) return kind === 'customer' ? `${rupees(-balance)} to refund` : `${rupees(-balance)} refund expected`;
  return 'Settled';
}
const accountActivityLabels = {
  historical_paid_assumption: 'Historical payment assumption',
  sale: 'Customer bill',
  purchase: 'Supplier bill',
  payment: 'Payment',
  refund: 'Refund',
  return: 'Return'
};

async function loadAccounts() {
  const revision = ++accountListRevision;
  const kind = $('#account-kind').value;
  const q = $('#account-search').value.trim();
  try {
    const data = await api(`/api/accounts?kind=${encodeURIComponent(kind)}&q=${encodeURIComponent(q)}`);
    if (revision !== accountListRevision) return;
    const totals = data.totals;
    $('#account-totals').innerHTML = [
      ['Customer payments due', totals.customer_due_paise],
      ['Supplier payments due', totals.supplier_due_paise],
      ['Customer refunds due', totals.customer_refund_paise],
      ['Supplier refunds expected', totals.supplier_refund_paise]
    ].map(([label,value]) => `<div><strong>${rupees(value)}</strong><span>${label}</span></div>`).join('');
    $('#account-list').innerHTML = data.parties.length ? data.parties.map(p => {
      const due = p.receivable_paise || 0;
      const refund = p.refundable_paise || 0;
      const balances = [due ? accountBalanceText(p.kind, due) : '', refund ? accountBalanceText(p.kind, -refund) : ''].filter(Boolean);
      return `<button type="button" class="account-party ${p.id === selectedAccountId ? 'selected' : ''}" data-id="${p.id}"><span><strong>${esc(p.name)}</strong><small>${p.kind === 'customer' ? 'Customer' : 'Supplier'}</small></span><span class="account-balance">${balances.length ? balances.map(item => `<small>${item}</small>`).join('') : 'Settled'}</span></button>`;
    }).join('') : '<div class="empty-state"><strong>No matching parties</strong><span>Add customers or suppliers in Products & parties.</span></div>';
    $$('#account-list button[data-id]').forEach(button => button.onclick = () => selectAccount(Number(button.dataset.id)));
  } catch (e) { message(e.message, true); }
}

async function selectAccount(partyId) {
  const revision = ++accountDetailRevision;
  selectedAccountId = partyId;
  $$('#account-list button[data-id]').forEach(button => button.classList.toggle('selected', Number(button.dataset.id) === partyId));
  $('#account-payment-form').hidden = true;
  $('#account-detail').hidden = true;
  try {
    const data = await api(`/api/account?party_id=${partyId}`);
    if (revision !== accountDetailRevision) return;
    const party = data.party;
    $('#account-detail').hidden = false;
    $('#account-party-name').textContent = party.name;
    const due = data.documents.reduce((sum, item) => sum + Math.max(0, item.balance_paise), 0);
    const refund = data.documents.reduce((sum, item) => sum + Math.max(0, -item.balance_paise), 0);
    const balances = [due ? accountBalanceText(party.kind, due) : '', refund ? accountBalanceText(party.kind, -refund) : ''].filter(Boolean);
    $('#account-party-status').textContent = `${party.kind === 'customer' ? 'Customer' : 'Supplier'} · ${balances.join(' · ') || 'Settled'}`;
    $('#account-documents').innerHTML = data.documents.length ? data.documents.map(d => {
      const actionLabel = d.balance_paise > 0 ? d.kind === 'customer' ? 'Collect' : 'Pay'
        : d.kind === 'customer' ? 'Refund' : 'Receive refund';
      const action = d.balance_paise ? `<button type="button" class="account-pay" data-id="${d.id}">${actionLabel}</button>` : '—';
      return `<tr><td>${esc(d.reference)}</td><td>${esc(d.date)}</td><td>${rupees(d.total_paise)}</td><td>${rupees(d.returned_paise)}</td><td>${rupees(d.paid_paise)}</td><td>${accountBalanceText(d.kind,d.balance_paise)}</td><td>${action}</td></tr>`;
    }).join('') : '<tr><td colspan="7">No bills for this party yet.</td></tr>';
    $$('#account-documents button[data-id]').forEach(button => {
      button.onclick = () => startAccountPayment(data.documents.find(d => d.id === Number(button.dataset.id)));
    });
    $('#account-transactions').innerHTML = data.transactions.length ? data.transactions.map(t =>
      `<tr><td>${esc(t.date)}</td><td>${esc(accountActivityLabels[t.type] || t.type)}</td><td>${esc(t.reference)}</td><td>${esc(t.method || '—')}</td><td>${rupees(t.amount_paise)}</td></tr>`
    ).join('') : '<tr><td colspan="5">No activity recorded.</td></tr>';
  } catch (e) { message(e.message, true); }
}

function startAccountPayment(document) {
  if (paymentRequest.key) {
    message('Check the earlier payment save before starting another one.', true);
    $('#payment-recovery').scrollIntoView({behavior:'smooth', block:'center'});
    return;
  }
  const form = $('#account-payment-form');
  form.reset();
  const balance = document.balance_paise;
  const kind = document.kind;
  const direction = balance > 0 ? 'payment' : 'refund';
  form.elements.kind.value = kind;
  form.elements.bill_id.value = document.id;
  form.elements.direction.value = direction;
  form.elements.date.value = today();
  form.elements.amount.value = (Math.abs(balance) / 100).toFixed(2);
  form.elements.amount.max = (Math.abs(balance) / 100).toFixed(2);
  $('#account-payment-title').textContent = direction === 'refund'
    ? kind === 'customer' ? 'Refund customer' : 'Record supplier refund'
    : kind === 'customer' ? 'Collect customer payment' : 'Pay supplier';
  $('#account-payment-hint').textContent = `${document.reference}: ${accountBalanceText(kind,balance)}. Enter up to ${rupees(Math.abs(balance))}.`;
  form.querySelector('[type="submit"]').textContent = direction === 'refund' ? 'Save refund' : 'Save payment';
  form.hidden = false;
  form.scrollIntoView({behavior:'smooth', block:'nearest'});
}

$('#account-cancel-payment').onclick = () => { $('#account-payment-form').hidden = true; };
$('#account-payment-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  let payload;
  try { payload = newRequestPayload(form, paymentRequest, 'payment'); }
  catch (e) { return message(e.message, true); }
  submit.disabled = true;
  try {
    await api('/api/payments', {method:'POST', body:JSON.stringify(payload)});
    form.hidden = true;
    paymentRequest = clearRequest('payment');
    renderPendingRecovery();
    message(payload.direction === 'refund' ? 'Refund recorded.' : 'Payment recorded.');
    await Promise.all([loadAccounts(), selectedAccountId ? selectAccount(selectedAccountId) : Promise.resolve(), refreshOverview()]);
  } catch (e) { handleRequestFailure('payment', e); }
  finally { submit.disabled = false; }
};

$('#retry-pending-payment').onclick = async event => {
  if (!paymentRequest.key) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const payload = {...paymentRequest.payload, request_key: paymentRequest.key};
    await api('/api/payments', {method:'POST', body:JSON.stringify(payload)});
    paymentRequest = clearRequest('payment');
    renderPendingRecovery();
    $('#account-payment-form').hidden = true;
    message('Previous payment or refund confirmed.');
    await Promise.all([loadAccounts(), selectedAccountId ? selectAccount(selectedAccountId) : Promise.resolve(), refreshOverview()]);
  } catch (e) { handleRequestFailure('payment', e); }
  finally { button.disabled = false; }
};

$('#account-kind').onchange = () => {
  selectedAccountId = null;
  ++accountDetailRevision;
  $('#account-detail').hidden = true;
  loadAccounts();
};
$('#account-search').oninput = () => {
  selectedAccountId = null;
  ++accountDetailRevision;
  $('#account-detail').hidden = true;
  $('#account-list').innerHTML = '<div class="empty-state">Searching parties…</div>';
  clearTimeout(accountSearchTimer);
  accountSearchTimer = setTimeout(loadAccounts, 180);
};

let expenseListRevision = 0;
async function loadExpenses() {
  const revision = ++expenseListRevision;
  const from = expenseRange.elements.from.value;
  const to = expenseRange.elements.to.value;
  if (from > to) return message('The expense start date must be on or before the end date.', true);
  try {
    const data = await api(`/api/expenses?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    if (revision !== expenseListRevision) return;
    $('#expense-total').textContent = `Total ${rupees(data.total_paise)}`;
    $('#expense-items').innerHTML = data.items.length ? data.items.map(item =>
      `<tr><td data-label="Date">${esc(item.date)}</td><td data-label="Category">${esc(item.category)}</td><td data-label="Description">${esc(item.description)}</td><td data-label="Method">${esc(item.method)}</td><td data-label="Amount">${rupees(item.amount_paise)}</td></tr>`
    ).join('') : '<tr><td colspan="5">No expenses in this period.</td></tr>';
  } catch (e) { message(e.message, true); }
}

$('#expense-range').onsubmit = event => { event.preventDefault(); loadExpenses(); };
$('#expense-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  let payload;
  try { payload = newRequestPayload(form, expenseRequest, 'expense'); }
  catch (e) { return message(e.message, true); }
  submit.disabled = true;
  try {
    await api('/api/expenses', {method:'POST', body:JSON.stringify(payload)});
    expenseRequest = clearRequest('expense');
    renderPendingRecovery();
    message('Expense recorded.');
    form.reset();
    form.elements.date.value = today();
    if (payload.date < expenseRange.elements.from.value) expenseRange.elements.from.value = payload.date;
    if (payload.date > expenseRange.elements.to.value) expenseRange.elements.to.value = payload.date;
    await loadExpenses();
  } catch (e) { handleRequestFailure('expense', e); }
  finally { submit.disabled = false; }
};

$('#retry-pending-expense').onclick = async event => {
  if (!expenseRequest.key) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const payload = {...expenseRequest.payload, request_key: expenseRequest.key};
    await api('/api/expenses', {method:'POST', body:JSON.stringify(payload)});
    expenseRequest = clearRequest('expense');
    renderPendingRecovery();
    $('#expense-form').reset();
    $('#expense-form').elements.date.value = today();
    if (payload.date < expenseRange.elements.from.value) expenseRange.elements.from.value = payload.date;
    if (payload.date > expenseRange.elements.to.value) expenseRange.elements.to.value = payload.date;
    message('Previous expense confirmed.');
    await loadExpenses();
  } catch (e) { handleRequestFailure('expense', e); }
  finally { button.disabled = false; }
};

function loadAccountsPage() {
  loadAccounts();
  loadExpenses();
  if (selectedAccountId) selectAccount(selectedAccountId);
}

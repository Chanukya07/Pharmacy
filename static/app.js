const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const rupees = paise => `₹${(paise / 100).toFixed(2)}`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const money = input => Math.round(Number(input || 0) * 100);
api('/health').then(health => {
  const version = $('#app-version');
  if (version) version.textContent = `Version ${health.version || 'unknown'}`;
}).catch(() => { /* Normal page loaders display connection failures. */ });
const message = (text, error = false) => {
  const el = $('#message');
  el.textContent = text;
  el.classList.toggle('error', error);
  el.hidden = false;
  el.scrollIntoView({block:'nearest', behavior:'smooth'});
};
const setBusy = (button, busy, label) => {
  if (busy) {
    button.dataset.idleHtml = button.innerHTML;
    button.textContent = label;
  } else {
    if (button.dataset.idleHtml) button.innerHTML = button.dataset.idleHtml;
  }
  button.disabled = busy;
  button.classList.toggle('is-loading', busy);
};

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {headers: {'Content-Type':'application/json'}, ...options});
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    const failure = new Error('The local app is not responding. Check that the pharmacy server is running, then try again.');
    failure.ambiguous = true;
    throw failure;
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = new Error(body?.error || `Request failed (${response.status}). Please try again.`);
    failure.ambiguous = response.status >= 500;
    failure.details = body;
    failure.status = response.status;
    throw failure;
  }
  if (body === null) {
    const failure = new Error('The local app sent an unreadable response. Please try again.');
    failure.ambiguous = true;
    throw failure;
  }
  return body;
}

function showPage(page) {
  if (!document.getElementById(page)?.classList.contains('page')) return;
  $$('.page').forEach(el => el.hidden = el.id !== page);
  $$('nav button').forEach(el => el.classList.toggle('active', el.dataset.page === page));
  const selected = $(`nav button[data-page="${page}"]`);
  if (selected) $('#page-title').textContent = selected.textContent.trim();
  $('#sidebar').classList.remove('open');
  const backdrop = $('#nav-backdrop');
  if (backdrop) backdrop.hidden = true;
  $('#menu-toggle')?.setAttribute('aria-expanded', 'false');
  $('#message').hidden = true;
  if (page === 'dashboard') {
    loadSummary();
    if (typeof loadOverviewAlerts === 'function') loadOverviewAlerts();
    if (typeof loadRecent === 'function') loadRecent();
  }
  if (page === 'stock') loadStock();
  if (page === 'history') { clearTimeout(historySearchTimer); loadHistory(); }
  if (page === 'reports') loadReports();
  if (page === 'masters') loadMasters();
  if (page === 'settings') loadSettings();
  if (page === 'accounts' && typeof loadAccountsPage === 'function') loadAccountsPage();
  if (location.hash !== `#${page}`) history.replaceState(null, '', `#${page}`);
  window.scrollTo({top:0,behavior:'smooth'});
}

function productRow(kind) {
  const row = document.createElement('tr');
  row.innerHTML = `<td class="product-cell"><input class="product-search" type="search" placeholder="Search product" autocomplete="off"><div class="matches"></div></td>` +
    (kind === 'purchase'
      ? `<td><input class="batch" required placeholder="Batch number"></td><td><input class="expiry" type="month" required></td><td><input class="qty" type="number" min="1" step="1" required value="1"></td><td><input class="cost" type="number" min="0" step="0.01" required value="0"></td><td><input class="price" type="number" min="0" step="0.01" required value="0"></td><td><input class="mrp" type="number" min="0" step="0.01" required value="0"></td>`
      : `<td><select class="batch-select" required><option value="">Choose product first</option></select></td><td><input class="qty" type="number" min="1" step="1" required value="1"></td><td><input class="price" type="number" min="0" step="0.01" required value="0"></td><td><input class="discount" type="number" min="0" step="0.01" required value="0"></td>`) +
    `<td><button type="button" class="remove" aria-label="Remove line">×</button></td>`;
  row.dataset.kind = kind;
  row.dataset.productId = '';
  const headers = $$('th', $(`#${kind}-lines`).closest('table')).map(th => th.textContent.trim());
  $$('td', row).forEach((cell, index) => {
    cell.dataset.label = headers[index] || 'Remove';
    $$('input,select', cell).forEach(input => input.setAttribute('aria-label', headers[index] || 'Line item'));
  });
  $('.remove', row).onclick = () => {
    row.remove();
    if (!$(`#${kind}-lines tr`)) productRow(kind);
    updateTotals();
  };
  $$('.qty,.cost,.price,.discount', row).forEach(input => input.addEventListener('input', updateTotals));
  setupProductSearch(row);
  if (kind === 'sale') $('.batch-select', row).onchange = () => {
    const selected = $('.batch-select', row).selectedOptions[0];
    $('.price-warning', row)?.remove();
    $('.price', row).classList.remove('field-error');
    if (selected?.dataset.price) {
      const savedPrice = Number(selected.dataset.price);
      const mrp = Number(selected.dataset.mrp);
      if (mrp && savedPrice > mrp) {
        $('.price', row).value = '';
        $('.price', row).classList.add('field-error');
        const warning = document.createElement('div');
        warning.className = 'hint price-warning';
        warning.setAttribute('role', 'alert');
        warning.textContent = `Stored rate ${rupees(savedPrice)} exceeds MRP ${rupees(mrp)}. Enter a valid rate.`;
        $('.price', row).after(warning);
      } else {
        $('.price', row).value = (savedPrice / 100).toFixed(2);
      }
      $('.qty', row).max = selected.dataset.available;
      row.dataset.mrp = selected.dataset.mrp;
    } else {
      $('.price', row).value = '';
      $('.qty', row).removeAttribute('max');
      row.dataset.mrp = '';
    }
    updateTotals();
  };
  if (kind === 'sale') $('.price', row).addEventListener('input', () => {
    if ($('.price', row).value && (!Number(row.dataset.mrp) || money($('.price', row).value) <= Number(row.dataset.mrp))) {
      $('.price-warning', row)?.remove();
      $('.price', row).classList.remove('field-error');
    }
  });
  $(`#${kind}-lines`).append(row);
  return row;
}

function setupProductSearch(row) {
  const input = $('.product-search', row);
  const matches = $('.matches', row);
  let sequence = 0;
  let timer;
  let controller;
  let products = [];
  let selectableIndexes = [];
  let activeIndex = -1;
  let blurTimer;
  const choose = async product => {
    if (row.dataset.kind === 'sale' && Number(product.available_stock) <= 0) return;
    input.value = product.name;
    row.dataset.productId = product.id;
    matches.innerHTML = '';
    products = [];
    selectableIndexes = [];
    if (row.dataset.kind === 'sale') {
      try { await loadBatches(row); }
      catch (error) { message(error.message, true); }
    } else {
      $('.batch', row).focus();
    }
    updateTotals();
  };
  input.addEventListener('input', () => {
    clearTimeout(blurTimer);
    row.dataset.productId = '';
    if (row.dataset.kind === 'sale') {
      row.dataset.batchRevision = String(Number(row.dataset.batchRevision || 0) + 1);
      $('.batch-select', row).innerHTML = '<option value="">Choose product first</option>';
      $('.price', row).value = '';
      $('.price-warning', row)?.remove();
      $('.price', row).classList.remove('field-error');
      $('.qty', row).removeAttribute('max');
      row.dataset.mrp = '';
    }
    updateTotals();
    const term = input.value.trim();
    const current = ++sequence;
    clearTimeout(timer);
    controller?.abort();
    products = [];
    selectableIndexes = [];
    activeIndex = -1;
    if (term.length < 2) { matches.innerHTML = ''; return; }
    matches.innerHTML = '<span>Searching products…</span>';
    timer = setTimeout(async () => {
      controller = new AbortController();
      const billDate = row.dataset.kind === 'sale' ? $('#sale-form').elements.date.value : '';
      try {
        const url = row.dataset.kind === 'sale'
          ? `/api/products?q=${encodeURIComponent(term)}&purpose=sale&date=${encodeURIComponent(billDate)}`
          : `/api/products?q=${encodeURIComponent(term)}`;
        const result = await api(url, {signal:controller.signal});
        if (current !== sequence || !row.isConnected ||
            row.dataset.kind === 'sale' && billDate !== $('#sale-form').elements.date.value) return;
        products = result;
        selectableIndexes = products.map((p,index) => row.dataset.kind === 'purchase' || Number(p.available_stock) > 0 ? index : -1)
          .filter(index => index >= 0);
        matches.innerHTML = products.length ? products.map((p,index) => row.dataset.kind === 'sale' && Number(p.available_stock) <= 0
          ? `<div class="match-unavailable"><span class="match-name">${esc(p.name)} · ${esc(p.unit)}</span><small class="match-reason">${esc(p.unavailable_reason || 'Unavailable on this bill date')}</small><button type="button" class="match-purchase-link" data-index="${index}">Purchase entry</button></div>`
          : `<button type="button" class="match-product" data-index="${index}">${esc(p.name)} · ${esc(p.unit)} · ${row.dataset.kind === 'sale' ? p.available_stock + ' available' : p.stock + ' in stock'}</button>`).join('')
          : '<span>No matches. Use Add a product to create one.</span>';
        $$('.match-product', matches).forEach(button => button.onclick = () => choose(products[Number(button.dataset.index)]));
        $$('.match-purchase-link', matches).forEach(button => button.onclick = () => {
          const product = products[Number(button.dataset.index)];
          showPage('purchase');
          const purchaseRow = $$('#purchase-lines tr').find(candidate => !candidate.dataset.productId) || productRow('purchase');
          const purchaseSearch = $('.product-search', purchaseRow);
          purchaseSearch.value = product.name;
          purchaseSearch.dispatchEvent(new Event('input', {bubbles:true}));
          purchaseSearch.focus();
        });
      } catch (error) {
        if (error.name !== 'AbortError' && current === sequence) matches.innerHTML = `<span>${esc(error.message)}</span>`;
      }
    }, 150);
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') { row.invalidateProductSearch(false); return; }
    if (!selectableIndexes.length || !['ArrowDown','ArrowUp','Enter'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'ArrowDown') activeIndex = (activeIndex + 1) % selectableIndexes.length;
    else if (event.key === 'ArrowUp') activeIndex = (activeIndex - 1 + selectableIndexes.length) % selectableIndexes.length;
    else { choose(products[selectableIndexes[activeIndex >= 0 ? activeIndex : 0]]); return; }
    $$('.match-product', matches).forEach(button => button.classList.toggle('active',
      Number(button.dataset.index) === selectableIndexes[activeIndex]));
  });
  row.invalidateProductSearch = refresh => {
    ++sequence;
    clearTimeout(timer);
    controller?.abort();
    products = [];
    selectableIndexes = [];
    activeIndex = -1;
    matches.innerHTML = '';
    if (refresh && input.value.trim().length >= 2 && !row.dataset.productId) {
      input.dispatchEvent(new Event('input', {bubbles:true}));
    }
  };
  input.addEventListener('focus', () => clearTimeout(blurTimer));
  input.addEventListener('blur', () => {
    blurTimer = setTimeout(() => {
      if (document.activeElement !== input && !matches.contains(document.activeElement)) row.invalidateProductSearch(false);
    }, 200);
  });
}

async function loadBatches(row) {
  const select = $('.batch-select', row);
  const productId = row.dataset.productId;
  const billDate = $('#sale-form').elements.date.value;
  const revision = Number(row.dataset.batchRevision || 0) + 1;
  row.dataset.batchRevision = String(revision);
  const previousBatch = select.value;
  select.innerHTML = '<option value="">Loading batches…</option>';
  let batches;
  try {
    batches = await api(`/api/batches?product_id=${productId}&date=${encodeURIComponent(billDate)}`);
  } catch (error) {
    if (Number(row.dataset.batchRevision) === revision && row.dataset.productId === productId) {
      select.innerHTML = '<option value="">Unable to load batches</option>';
      select.dispatchEvent(new Event('change'));
    }
    throw error;
  }
  if (!row.isConnected || row.dataset.productId !== productId ||
      Number(row.dataset.batchRevision) !== revision || $('#sale-form').elements.date.value !== billDate) return;
  const eligible = batches.filter(batch => Number(batch.available_qty) > 0);
  select.innerHTML = '<option value="">' + (eligible.length ? 'Choose batch' : 'No saleable batches on this date') + '</option>' + eligible.map(b => `<option value="${b.id}" data-price="${b.sale_paise}" data-mrp="${b.mrp_paise}" data-available="${b.available_qty}">${esc(b.batch_no)} · exp ${esc(b.expiry)} · ${b.available_qty} available</option>`).join('');
  if (eligible.some(batch => String(batch.id) === previousBatch)) select.value = previousBatch;
  else if (eligible.length === 1) select.value = String(eligible[0].id);
  select.dispatchEvent(new Event('change'));
}

function updateTotals() {
  for (const kind of ['purchase', 'sale']) {
    const sum = formTotal(kind);
    $(`#${kind}-total`).textContent = `Total: ${rupees(sum)}`;
    updatePayment(kind, sum);
    queueDraft(kind);
  }
}

function formTotal(kind) {
  return Math.max(0, $$(`#${kind}-lines tr`).reduce((total, row) => total +
    Number($('.qty', row).value || 0) * money($(`.${kind === 'purchase' ? 'cost' : 'price'}`, row).value) -
    (kind === 'sale' ? money($('.discount', row).value) : 0), 0));
}

function updatePayment(kind, total = formTotal(kind)) {
  const form = $(`#${kind}-form`);
  const terms = form.elements.payment_terms?.value || 'paid';
  const partial = $('.partial-payment', form);
  if (partial) partial.hidden = terms !== 'partial';
  const preview = $(`#${kind}-payment-preview`);
  if (!preview) return;
  const paid = terms === 'paid' ? total : terms === 'credit' ? 0 : money(form.elements.paid_amount?.value);
  const due = Math.max(0, total - paid);
  preview.textContent = terms === 'partial' && !form.elements.paid_amount?.value
    ? `Enter amount received · ${rupees(total)} total`
    : `${rupees(paid)} ${kind === 'sale' ? 'received' : 'paid'} · ${rupees(due)} outstanding`;
}

const draftKeys = {purchase:'pharmacy:draft:purchase:v1', sale:'pharmacy:draft:sale:v1'};
const pendingKeys = {purchase:'pharmacy:pending:purchase:v1', sale:'pharmacy:pending:sale:v1'};
const draftReady = {purchase:false, sale:false};
const draftMuted = {purchase:false, sale:false};
const draftTimers = {};
const pendingRequests = {purchase:null, sale:null};

function draftSnapshot(kind) {
  const form = $(`#${kind}-form`);
  return {
    fields:Object.fromEntries(new FormData(form)),
    lines:$$(`#${kind}-lines tr`).map(row => ({
      product_id:row.dataset.productId,
      product_name:$('.product-search',row).value,
      batch_id:kind === 'sale' ? $('.batch-select',row).value : '',
      ...Object.fromEntries((kind === 'sale' ? ['qty','price','discount'] : ['batch','expiry','qty','cost','price','mrp'])
        .map(name => [name, $(`.${name}`,row).value]))
    }))
  };
}

function meaningfulDraft(kind, snapshot) {
  const fields = snapshot.fields;
  const changedDate = fields.date && fields.date !== today();
  const changedPayment = fields.payment_terms && fields.payment_terms !== 'paid' || Boolean(fields.paid_amount);
  const changedParty = kind === 'purchase'
    ? Boolean(fields.supplier?.trim() || fields.invoice_no?.trim())
    : fields.customer !== 'Walk-in customer' || Boolean(fields.customer_gstin?.trim() || fields.customer_address?.trim()) || fields.supply_type === 'interstate';
  const changedLine = snapshot.lines.some(line => kind === 'purchase'
    ? Boolean(line.product_id || line.product_name || line.batch || line.expiry || line.qty !== '1' || Number(line.cost) || Number(line.price) || Number(line.mrp))
    : Boolean(line.product_id || line.product_name || line.batch_id || line.qty !== '1' || Number(line.price) || Number(line.discount)));
  return Boolean(changedDate || changedPayment || changedParty || changedLine);
}

function persistDraft(kind) {
  if (!draftReady[kind] || draftMuted[kind] || pendingRequests[kind]) return;
  try {
    const snapshot = draftSnapshot(kind);
    if (meaningfulDraft(kind, snapshot)) localStorage.setItem(draftKeys[kind], JSON.stringify(snapshot));
    else localStorage.removeItem(draftKeys[kind]);
  }
  catch { /* A private browser session can disallow local storage. */ }
}

function queueDraft(kind) {
  if (!draftReady[kind] || draftMuted[kind]) return;
  clearTimeout(draftTimers[kind]);
  draftTimers[kind] = setTimeout(() => persistDraft(kind), 180);
}

function clearDraft(kind) {
  clearTimeout(draftTimers[kind]);
  try { localStorage.removeItem(draftKeys[kind]); }
  catch { /* Form still works without browser storage. */ }
  $(`.draft-notice`, $(`#${kind}-form`))?.remove();
}

async function restoreDraft(kind) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(draftKeys[kind]) || 'null'); }
  catch { saved = null; }
  if (!saved?.fields || !Array.isArray(saved.lines) || !meaningfulDraft(kind, saved)) {
    draftReady[kind] = true;
    try { localStorage.removeItem(draftKeys[kind]); } catch { /* Ignore storage restrictions. */ }
    return;
  }
  draftMuted[kind] = true;
  const form = $(`#${kind}-form`);
  for (const [name, value] of Object.entries(saved.fields)) {
    if (form.elements[name] && typeof value === 'string') form.elements[name].value = value;
  }
  $(`#${kind}-lines`).innerHTML = '';
  const lineTasks = saved.lines.map(async savedLine => {
    const row = productRow(kind);
    row.dataset.productId = savedLine.product_id || '';
    $('.product-search', row).value = savedLine.product_name || '';
    if (kind === 'sale' && row.dataset.productId) {
      try {
        await loadBatches(row);
        if ([...$('.batch-select',row).options].some(option => option.value === String(savedLine.batch_id))) {
          $('.batch-select',row).value = savedLine.batch_id;
          $('.batch-select',row).dispatchEvent(new Event('change'));
        } else {
          $('.batch-select',row).value = '';
        }
      } catch (error) { $('.batch-select',row).innerHTML = `<option value="">${esc(error.message)}</option>`; }
    }
    for (const name of (kind === 'sale' ? ['qty','price','discount'] : ['batch','expiry','qty','cost','price','mrp'])) {
      if (savedLine[name] != null) $(`.${name}`,row).value = savedLine[name];
    }
  });
  await Promise.all(lineTasks);
  if (!$(`#${kind}-lines tr`)) productRow(kind);
  const notice = document.createElement('div');
  notice.className = 'draft-notice';
  notice.setAttribute('role', 'status');
  notice.innerHTML = '<strong>Unsaved draft restored.</strong> Review it before saving. <button type="button">Discard draft</button>';
  form.prepend(notice);
  $('button',notice).onclick = () => {
    draftMuted[kind] = true;
    form.reset();
    $('input[name="date"]',form).value = today();
    $(`#${kind}-lines`).innerHTML = '';
    productRow(kind);
    clearDraft(kind);
    draftMuted[kind] = false;
    updateTotals();
  };
  draftMuted[kind] = false;
  draftReady[kind] = true;
  updateTotals();
}

function paymentValue(kind, total) {
  const form = $(`#${kind}-form`);
  const terms = form.elements.payment_terms?.value || 'paid';
  if (terms === 'paid') return (total / 100).toFixed(2);
  if (terms === 'credit') return '0';
  const input = form.elements.paid_amount;
  const paid = money(input?.value);
  if (!input?.value || paid <= 0 || paid >= total) {
    input?.focus();
    message(`Enter an amount greater than zero and less than ${rupees(total)} for a partial payment.`, true);
    return null;
  }
  return (paid / 100).toFixed(2);
}

function pendingRequest(kind, serialized) {
  if (pendingRequests[kind]?.payload === serialized) return pendingRequests[kind].key;
  const key = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  pendingRequests[kind] = {payload:serialized, key};
  try { localStorage.setItem(pendingKeys[kind], JSON.stringify(pendingRequests[kind])); }
  catch { /* Retry remains safe within this open tab. */ }
  return key;
}

function clearPending(kind) {
  pendingRequests[kind] = null;
  try { localStorage.removeItem(pendingKeys[kind]); }
  catch { /* Ignore storage restrictions. */ }
}

function updatePendingNotice(kind) {
  const form = $(`#${kind}-form`);
  const pending = pendingRequests[kind];
  let notice = $('.pending-notice', form);
  if (pending && !notice) {
    notice = document.createElement('div');
    notice.className = 'pending-notice';
    notice.setAttribute('role','alert');
    notice.innerHTML = `<strong>Previous save needs checking.</strong> Keep this bill as it is. Checking retries the exact same request safely. <button type="button" id="${kind}-retry-pending">Check / retry previous save</button>`;
    form.prepend(notice);
    $('button',notice).onclick = () => reconcilePending(kind);
  }
  if (!pending) notice?.remove();
  $$('input,select,textarea,button',form).forEach(element => {
    if (!element.closest('.pending-notice')) element.disabled = Boolean(pending);
  });
}

function finishSave(kind, payload, result) {
  draftMuted[kind] = true;
  clearDraft(kind);
  const form = $(`#${kind}-form`);
  form.reset();
  $('input[name="date"]', form).value = payload.date;
  $(`#${kind}-lines`).innerHTML = '';
  productRow(kind);
  updateTotals();
  draftMuted[kind] = false;
  message(kind === 'purchase' ? `Purchase #${result.id} saved. Stock updated.` : `Bill INV-${String(result.id).padStart(6,'0')} saved. Stock updated. `);
  if (kind === 'sale') {
    const link = document.createElement('a');
    link.href = `/invoice/${result.id}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'Open printable bill';
    $('#message').append(link);
  }
}

async function reconcilePending(kind) {
  const pending = pendingRequests[kind];
  if (!pending) return;
  const notice = $('.pending-notice', $(`#${kind}-form`));
  const button = $('button', notice);
  let payload;
  try { payload = JSON.parse(pending.payload); }
  catch {
    message('The saved request is unreadable. Review this bill before saving it again.', true);
    clearPending(kind);
    updatePendingNotice(kind);
    return;
  }
  setBusy(button, true, 'Checking…');
  try {
    const result = await api(`/api/${kind === 'purchase' ? 'purchases' : 'sales'}`, {
      method:'POST', body:JSON.stringify({...payload, request_key:pending.key})
    });
    clearPending(kind);
    updatePendingNotice(kind);
    finishSave(kind, payload, result);
  } catch (error) {
    if (!error.ambiguous) {
      clearPending(kind);
      updatePendingNotice(kind);
    }
    message(error.ambiguous ? `${error.message} The save status is still uncertain. Use Check / retry again.` : error.message, true);
  } finally {
    if (button.isConnected) setBusy(button, false);
  }
}

function lineError(row, input, text) {
  $$('.field-error', row).forEach(el => el.classList.remove('field-error'));
  input.classList.add('field-error');
  message(text, true);
  input.focus();
}

function showInvoiceReuseDialog(existing, form) {
  let dialog = $('#invoice-reuse-dialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'invoice-reuse-dialog';
    dialog.innerHTML = '<h2>Invoice number already used</h2><p id="invoice-reuse-detail"></p><p>Continue only if this is a different physical supplier bill.</p><div class="actions"><button type="button" id="cancel-invoice-reuse">Cancel</button><button type="button" id="confirm-invoice-reuse" class="primary">Confirm different bill</button></div>';
    document.body.append(dialog);
  }
  $('#invoice-reuse-detail', dialog).textContent = `Purchase #${existing.id} from ${existing.supplier}, invoice ${existing.invoice_no}, was recorded on ${existing.date}.`;
  $('#cancel-invoice-reuse', dialog).onclick = () => dialog.close();
  $('#confirm-invoice-reuse', dialog).onclick = () => {
    dialog.close();
    saveForm('purchase', {preventDefault(){}, currentTarget:form}, existing.id);
  };
  dialog.showModal();
}

async function saveForm(kind, event, confirmedPurchaseId = null) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $('button[type="submit"]', form);
  if (submit.disabled) return;
  if (!form.reportValidity()) return;
  if (pendingRequests[kind]) {
    updatePendingNotice(kind);
    return message('Check the previous save before entering a new bill.', true);
  }
  const rows = $$(`#${kind}-lines tr`);
  if (!rows.length) return message('Add at least one product.', true);
  for (const row of rows) {
    if (!row.dataset.productId) return lineError(row, $('.product-search', row), 'Choose a product from the search results for each line.');
    if (kind === 'sale') {
      const selected = $('.batch-select', row);
      if (!selected.value) return lineError(row, selected, 'Choose an available batch for each product. Add stock with Purchase entry if needed.');
      const qty = Number($('.qty', row).value);
      if (qty > Number(selected.selectedOptions[0].dataset.available)) return lineError(row, $('.qty', row), 'Quantity exceeds the selected batch stock.');
      const price = money($('.price', row).value);
      const mrp = Number(row.dataset.mrp);
      if (mrp && price > mrp) return lineError(row, $('.price', row), 'Selling rate cannot exceed the batch MRP.');
      if (money($('.discount', row).value) > qty * price) return lineError(row, $('.discount', row), 'Line discount cannot exceed the line amount.');
    }
  }
  if (kind === 'sale') {
    const seen = new Set();
    for (const row of rows) {
      const id = $('.batch-select', row).value;
      if (seen.has(id)) return lineError(row, $('.batch-select', row), 'This batch is already on the bill. Increase its quantity on the existing line.');
      seen.add(id);
    }
  } else {
    const seen = new Set();
    for (const row of rows) {
      const id = `${row.dataset.productId}|${$('.batch',row).value.trim().toLowerCase()}|${$('.expiry',row).value}`;
      if (seen.has(id)) return lineError(row, $('.batch', row), 'The same product and batch appear twice on this purchase bill.');
      seen.add(id);
      const sellingPrice = money($('.price',row).value);
      const mrp = money($('.mrp',row).value);
      if (mrp && sellingPrice > mrp) return lineError(row, $('.price',row), 'Selling price cannot exceed the MRP on this purchase line.');
    }
  }
  const payload = Object.fromEntries(new FormData(form));
  if (kind === 'purchase' && confirmedPurchaseId !== null) payload.confirmed_invoice_reuse_id = confirmedPurchaseId;
  payload.items = rows.map(row => kind === 'purchase'
    ? {product_id:Number(row.dataset.productId), batch_no:$('.batch',row).value, expiry:$('.expiry',row).value, qty:$('.qty',row).value, cost:$('.cost',row).value, sale_price:$('.price',row).value, mrp:$('.mrp',row).value}
    : {batch_id:$('.batch-select',row).value, qty:$('.qty',row).value, sale_price:$('.price',row).value, discount:$('.discount',row).value});
  payload.paid_amount = paymentValue(kind, formTotal(kind));
  if (payload.paid_amount === null) return;
  persistDraft(kind);
  const serialized = JSON.stringify(payload);
  payload.request_key = pendingRequest(kind, serialized);
  draftMuted[kind] = true;
  const disabledState = [...form.elements].map(element => [element, element.disabled]);
  disabledState.forEach(([element]) => { element.disabled = true; });
  setBusy(submit, true, kind === 'sale' ? 'Saving bill…' : 'Saving purchase…');
  message(kind === 'sale' ? 'Saving customer bill…' : 'Saving purchase and updating stock…');
  try {
    const result = await api(`/api/${kind === 'purchase' ? 'purchases' : 'sales'}`, {method:'POST',body:JSON.stringify(payload)});
    clearPending(kind);
    finishSave(kind, payload, result);
  } catch (e) {
    if (!e.ambiguous) clearPending(kind);
    if (kind === 'purchase' && e.details?.code === 'duplicate_invoice' && e.details.existing_purchase) {
      showInvoiceReuseDialog(e.details.existing_purchase, form);
    } else {
      message(e.ambiguous ? `${e.message} The save status is uncertain. Retry the same form to check it safely.` : e.message, true);
    }
  } finally {
    disabledState.forEach(([element, wasDisabled]) => { element.disabled = wasDisabled; });
    setBusy(submit, false);
    draftMuted[kind] = false;
    updatePendingNotice(kind);
  }
}

async function loadSummary() {
  try {
    const data = await api(`/api/summary?date=${$('#overview-date').value}`);
    $('#summary').innerHTML = [
      ['Products in catalog', data.products], ['Units on hand', data.units],
      ['Purchase bills', data.purchases], ['Purchases', rupees(data.purchase_paise)],
      ['Customer bills', data.sales], ['Sales', rupees(data.sale_paise)]
    ].map(([label,value]) => `<div><strong>${value}</strong><span>${label}</span></div>`).join('');
  } catch (e) { message(e.message, true); }
}

const STOCK_PAGE_SIZE = 50;
let stockOffset = 0;
let stockRevision = 0;
function stockPagination() {
  let controls = $('#stock-pagination');
  if (controls) return controls;
  controls = document.createElement('div');
  controls.id = 'stock-pagination';
  controls.className = 'stock-pagination';
  controls.innerHTML = '<span role="status">Loading inventory…</span><div><button type="button" data-direction="prev">Previous</button><button type="button" data-direction="next">Next</button></div>';
  $('#stock-body').closest('.table-wrap').after(controls);
  $('[data-direction="prev"]',controls).onclick = () => { stockOffset = Math.max(0, stockOffset - STOCK_PAGE_SIZE); loadStock(); };
  $('[data-direction="next"]',controls).onclick = () => { stockOffset += STOCK_PAGE_SIZE; loadStock(); };
  return controls;
}
async function loadStock() {
  const revision = ++stockRevision;
  const controls = stockPagination();
  $('span',controls).textContent = 'Loading inventory…';
  $$('button',controls).forEach(button => { button.disabled = true; });
  $('#stock-body').innerHTML = '<tr><td colspan="5">Loading inventory…</td></tr>';
  try {
    const query = encodeURIComponent($('#stock-search').value);
    const [items, count] = await Promise.all([
      api(`/api/stock?q=${query}&limit=${STOCK_PAGE_SIZE}&offset=${stockOffset}`),
      api(`/api/stock-count?q=${query}`)
    ]);
    if (revision !== stockRevision) return;
    if (stockOffset >= count.total && count.total > 0) {
      stockOffset = Math.floor((count.total - 1) / STOCK_PAGE_SIZE) * STOCK_PAGE_SIZE;
      return loadStock();
    }
    const first = items.length ? stockOffset + 1 : 0;
    const last = stockOffset + items.length;
    $('span',controls).textContent = `${first}–${last} of ${count.total} products`;
    $('[data-direction="prev"]',controls).disabled = stockOffset === 0;
    $('[data-direction="next"]',controls).disabled = last >= count.total;
    $('#stock-body').innerHTML = items.length ? items.map(p => `<tr data-id="${p.id}" tabindex="0" title="Show batch details"><td data-label="Product">${esc(p.name)}</td><td data-label="Unit">${esc(p.unit)}</td><td data-label="On shelf">${p.stock}</td><td data-label="Quarantine">${p.quarantine}</td><td data-label="Est. shelf value">${rupees(p.estimated_cost_paise)}</td></tr>`).join('') : `<tr><td colspan="5">${$('#stock-search').value ? 'No matching products.' : 'No stock yet. Record a purchase to add stock.'}</td></tr>`;
    $$('#stock-body tr[data-id]').forEach(row => row.onclick = async () => {
      if (row.nextElementSibling?.classList.contains('batch-row')) { row.nextElementSibling.remove(); return; }
      const detail = document.createElement('tr'); detail.className = 'batch-row';
      detail.innerHTML = '<td colspan="5">Loading batch details…</td>';
      row.after(detail);
      try {
        const batches = await api(`/api/batches?product_id=${row.dataset.id}&all=1`);
        if (!detail.isConnected) return;
        detail.innerHTML = `<td colspan="5" class="stock-detail">${batches.length ? batches.map(b => `<div>Batch ${esc(b.batch_no)} · expiry ${esc(b.expiry)} ${b.expiry < today().slice(0,7) ? ' · EXPIRED' : ''} · on shelf ${b.qty} · quarantine ${b.quarantine_qty} · MRP ${rupees(b.mrp_paise)} <button type="button" data-batch="${b.id}" data-label="${esc(b.batch_no)}">Adjust</button><button type="button" data-ledger="${b.id}">Ledger</button></div>`).join('') : 'No batches recorded'}</td>`;
        $$('button[data-batch]',detail).forEach(button => button.onclick = event => { event.stopPropagation(); selectAdjustment(button.dataset.batch, `${row.cells[0].textContent} / ${button.dataset.label}`); });
        $$('button[data-ledger]',detail).forEach(button => button.onclick = event => { event.stopPropagation(); showLedger(button.dataset.ledger); });
      } catch (error) { detail.innerHTML = `<td colspan="5">${esc(error.message)}</td>`; }
    });
    $$('#stock-body tr[data-id]').forEach(row => row.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); row.click(); } });
  } catch (e) {
    if (revision === stockRevision) {
      $('#stock-body').innerHTML = `<tr><td colspan="5">${esc(e.message)}</td></tr>`;
      $('span',controls).textContent = 'Inventory unavailable';
    }
  }
}

const REGISTER_PAGE_SIZE = 25;
const registerOffsets = {sale:0, purchase:0, search:0};
let historyRevision = 0;
let historySearchTimer;

function registerActions(item) {
  const sale = item.kind === 'sale';
  return `<span class="register-actions"><a target="_blank" rel="noopener" href="/${sale ? 'invoice' : 'purchase'}/${item.id}">${sale ? 'Print' : 'View'}</a><button type="button" class="register-return" data-return-kind="${item.kind}" data-return-id="${item.id}">Return</button></span>`;
}

function registerPager(prefix, data, offset) {
  const first = data.items.length ? offset + 1 : 0;
  const last = offset + data.items.length;
  $(`#${prefix}-status`).textContent = `${first}–${last} of ${data.total} bills`;
  $(`#${prefix}-prev`).disabled = offset === 0;
  $(`#${prefix}-next`).disabled = last >= data.total;
}

function invalidateHistory() {
  ++historyRevision;
  const searching = Boolean($('#history-search').value.trim());
  $('#history-date-view').hidden = searching;
  $('#history-search-results').hidden = !searching;
  if (searching) {
    $('#history-search-body').innerHTML = '<tr><td colspan="6">Searching bills…</td></tr>';
    $('#history-search-status').textContent = 'Searching bills…';
    $('#history-search-prev').disabled = true;
    $('#history-search-next').disabled = true;
  } else {
    $('#sales-history').innerHTML = '<tr><td colspan="4">Loading bills…</td></tr>';
    $('#purchases-history').innerHTML = '<tr><td colspan="4">Loading purchases…</td></tr>';
    for (const kind of ['sales','purchases']) {
      $(`#${kind}-history-prev`).disabled = true;
      $(`#${kind}-history-next`).disabled = true;
    }
  }
}

async function loadHistory() {
  const revision = ++historyRevision;
  const term = $('#history-search').value.trim();
  const searching = Boolean(term);
  $('#history-date-view').hidden = searching;
  $('#history-search-results').hidden = !searching;
  if (searching) {
    const offset = registerOffsets.search;
    $('#history-search-body').innerHTML = '<tr><td colspan="6">Searching bills…</td></tr>';
    $('#history-search-status').textContent = 'Searching bills…';
    $('#history-search-prev').disabled = true;
    $('#history-search-next').disabled = true;
    try {
      const params = new URLSearchParams({q:term, kind:$('#history-search-kind').value,
        limit:String(REGISTER_PAGE_SIZE), offset:String(offset)});
      const data = await api(`/api/register?${params}`);
      if (revision !== historyRevision) return;
      if (offset >= data.total && offset > 0) {
        registerOffsets.search = data.total ? Math.floor((data.total - 1) / REGISTER_PAGE_SIZE) * REGISTER_PAGE_SIZE : 0;
        return loadHistory();
      }
      $('#history-search-body').innerHTML = data.items.length ? data.items.map(item => `<tr><td>${esc(item.bill_date)}</td><td>${item.kind === 'sale' ? 'Customer bill' : 'Purchase bill'}</td><td>${esc(item.reference)}</td><td>${esc(item.party)}</td><td>${rupees(item.total_paise)}</td><td>${registerActions(item)}</td></tr>`).join('') : '<tr><td colspan="6">No matching bills. Try a bill number or party name.</td></tr>';
      registerPager('history-search', data, offset);
    } catch (error) {
      if (revision !== historyRevision) return;
      $('#history-search-body').innerHTML = `<tr><td colspan="6">${esc(error.message)}</td></tr>`;
      $('#history-search-status').textContent = 'Search unavailable';
    }
    return;
  }
  const day = $('#history-date').value;
  $('#sales-history').innerHTML = '<tr><td colspan="4">Loading bills…</td></tr>';
  $('#purchases-history').innerHTML = '<tr><td colspan="4">Loading purchases…</td></tr>';
  $('#returns-history').textContent = 'Loading returns…';
  for (const prefix of ['sales-history','purchases-history']) {
    $(`#${prefix}-prev`).disabled = true;
    $(`#${prefix}-next`).disabled = true;
  }
  try {
    const saleParams = new URLSearchParams({date:day, kind:'sale', limit:String(REGISTER_PAGE_SIZE), offset:String(registerOffsets.sale)});
    const purchaseParams = new URLSearchParams({date:day, kind:'purchase', limit:String(REGISTER_PAGE_SIZE), offset:String(registerOffsets.purchase)});
    const [sales, purchases, returns] = await Promise.all([
      api(`/api/register?${saleParams}`), api(`/api/register?${purchaseParams}`),
      api(`/api/returns?date=${encodeURIComponent(day)}`)
    ]);
    if (revision !== historyRevision) return;
    if (registerOffsets.sale >= sales.total && registerOffsets.sale > 0) {
      registerOffsets.sale = sales.total ? Math.floor((sales.total - 1) / REGISTER_PAGE_SIZE) * REGISTER_PAGE_SIZE : 0;
      return loadHistory();
    }
    if (registerOffsets.purchase >= purchases.total && registerOffsets.purchase > 0) {
      registerOffsets.purchase = purchases.total ? Math.floor((purchases.total - 1) / REGISTER_PAGE_SIZE) * REGISTER_PAGE_SIZE : 0;
      return loadHistory();
    }
    $('#sales-history').innerHTML = sales.items.length ? sales.items.map(item => `<tr><td>${esc(item.reference)}</td><td>${esc(item.party)}</td><td>${rupees(item.total_paise)}</td><td>${registerActions(item)}</td></tr>`).join('') : '<tr><td colspan="4">No bills on this date.</td></tr>';
    $('#purchases-history').innerHTML = purchases.items.length ? purchases.items.map(item => `<tr><td>${esc(item.reference)}</td><td>${esc(item.party)}</td><td>${rupees(item.total_paise)}</td><td>${registerActions(item)}</td></tr>`).join('') : '<tr><td colspan="4">No purchases on this date.</td></tr>';
    registerPager('sales-history', sales, registerOffsets.sale);
    registerPager('purchases-history', purchases, registerOffsets.purchase);
    $('#returns-history').innerHTML = [...returns.sales.map(r => `<div class="alert-item">Customer return #${r.id} for INV-${String(r.sale_id).padStart(6,'0')} · ${esc(r.customer)} · ${rupees(r.total_paise)}</div>`), ...returns.purchases.map(r => `<div class="alert-item">Supplier return #${r.id} for purchase #${r.purchase_id} · ${esc(r.supplier)} · ${rupees(r.total_paise)}</div>`)].join('') || '<p>No returns on this date.</p>';
  } catch (error) {
    if (revision !== historyRevision) return;
    $('#sales-history').innerHTML = `<tr><td colspan="4">${esc(error.message)}</td></tr>`;
    $('#purchases-history').innerHTML = `<tr><td colspan="4">${esc(error.message)}</td></tr>`;
    $('#returns-history').textContent = error.message;
  }
}

$$('nav button').forEach(button => button.onclick = () => showPage(button.dataset.page));
$('#overview-date').value = today(); $('#history-date').value = today();
$$('form input[type="date"]').forEach(input => input.value = today());
$('#overview-date').onchange = loadSummary;
$('#history-date').oninput = () => {
  clearTimeout(historySearchTimer);
  $('#history-search').value = '';
  registerOffsets.search = 0;
  registerOffsets.sale = 0;
  registerOffsets.purchase = 0;
  invalidateHistory();
};
$('#history-date').onchange = loadHistory;
$('#history-search').oninput = () => {
  registerOffsets.search = 0;
  invalidateHistory();
  clearTimeout(historySearchTimer);
  historySearchTimer = setTimeout(loadHistory, $('#history-search').value.trim() ? 180 : 0);
};
$('#history-search-kind').onchange = () => {
  registerOffsets.search = 0;
  invalidateHistory();
  loadHistory();
};
for (const [prefix, key] of [['sales-history','sale'],['purchases-history','purchase'],['history-search','search']]) {
  $(`#${prefix}-prev`).onclick = () => { registerOffsets[key] = Math.max(0, registerOffsets[key] - REGISTER_PAGE_SIZE); loadHistory(); };
  $(`#${prefix}-next`).onclick = () => { registerOffsets[key] += REGISTER_PAGE_SIZE; loadHistory(); };
}
$('#history').addEventListener('click', event => {
  const button = event.target.closest('.register-return');
  if (button && typeof window.startReturnFromBill === 'function') {
    window.startReturnFromBill(button.dataset.returnKind, button.dataset.returnId);
  }
});
const saleDateInput = $('#sale-form').elements.date;
saleDateInput.addEventListener('input', () => {
  $$('#sale-lines tr').forEach(row => {
    row.invalidateProductSearch(false);
    row.dataset.batchRevision = String(Number(row.dataset.batchRevision || 0) + 1);
    $('.batch-select',row).innerHTML = '<option value="">Checking bill date…</option>';
    $('.price',row).value = '';
    $('.qty',row).removeAttribute('max');
    $('.price-warning',row)?.remove();
    row.dataset.mrp = '';
  });
  updateTotals();
});
saleDateInput.addEventListener('change', () => {
  if (!saleDateInput.value) return;
  $$('#sale-lines tr').forEach(row => {
    if (row.dataset.productId) loadBatches(row).catch(error => message(error.message, true));
    else row.invalidateProductSearch(true);
  });
});
let stockTimer; $('#stock-search').oninput = () => {
  stockOffset = 0;
  ++stockRevision;
  clearTimeout(stockTimer);
  $('#stock-body').innerHTML = '<tr><td colspan="5">Searching inventory…</td></tr>';
  const controls = stockPagination();
  $('span',controls).textContent = 'Searching inventory…';
  $$('button',controls).forEach(button => { button.disabled = true; });
  stockTimer = setTimeout(loadStock, 200);
};
$('#add-purchase').onclick = () => { const row = productRow('purchase'); $('.product-search',row).focus(); queueDraft('purchase'); };
$('#add-sale').onclick = () => { const row = productRow('sale'); $('.product-search',row).focus(); queueDraft('sale'); };
$('#purchase-form').onsubmit = event => saveForm('purchase', event);
$('#sale-form').onsubmit = event => saveForm('sale', event);
for (const kind of ['purchase','sale']) {
  const form = $(`#${kind}-form`);
  for (const type of ['input','change']) form.addEventListener(type, () => {
    updatePayment(kind);
    queueDraft(kind);
  });
  try {
    const saved = JSON.parse(localStorage.getItem(pendingKeys[kind]) || 'null');
    if (saved?.key && saved?.payload) pendingRequests[kind] = saved;
  } catch { /* A restricted browser can disallow local storage. */ }
}
$('#open-product').onclick = () => {
  $('.dialog-error', $('#product-dialog'))?.remove();
  $('#product-dialog').showModal();
};
$('#cancel-product').onclick = () => $('#product-dialog').close();
$('#product-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $('button[type="submit"]', form);
  setBusy(submit, true, 'Adding product…');
  try {
    const result = await api('/api/products', {method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(form)))});
    $('#product-dialog').close(); form.reset();
    message(`Product #${result.id} added. Search for it in the purchase form.`);
  } catch (e) {
    let error = $('.dialog-error', $('#product-dialog'));
    if (!error) {
      error = document.createElement('p');
      error.className = 'dialog-error error';
      error.setAttribute('role','alert');
      form.insertBefore(error, $('.actions', form));
    }
    error.textContent = e.message;
  }
  finally { setBusy(submit, false); }
};
productRow('purchase'); productRow('sale'); loadSummary();
for (const kind of ['purchase','sale']) {
  updatePayment(kind);
  restoreDraft(kind).catch(error => message(error.message, true)).finally(() => updatePendingNotice(kind));
}
window.addEventListener('pagehide', () => {
  persistDraft('purchase');
  persistDraft('sale');
});
document.addEventListener('keydown', event => {
  if (event.key === 'Enter' && event.target.matches('.product-search')) event.preventDefault();
  if (event.key === 'Escape') $$('#purchase-lines tr,#sale-lines tr').forEach(row => row.invalidateProductSearch(false));
  if (document.querySelector('dialog[open]')) return;
  if (event.key === 'F2' || event.key === 'F4') {
    event.preventDefault();
    const kind = event.key === 'F2' ? 'sale' : 'purchase';
    showPage(kind);
    $(`#${kind}-lines .product-search`)?.focus();
  }
  if (event.key === 'F8') {
    const page = $('.page:not([hidden])')?.id;
    if (page === 'sale' || page === 'purchase') {
      event.preventDefault();
      $(`#${page}-form`).requestSubmit();
    }
  }
});
window.addEventListener('hashchange', () => showPage(location.hash.slice(1) || 'dashboard'));
window.addEventListener('load', () => {
  // All deferred modules must be initialized before opening a saved page link.
  showPage(location.hash.slice(1) || 'dashboard');
});

const adjustPendingKey = 'pharmacy.pending.adjustment';
let pendingAdjustment = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(adjustPendingKey) || 'null');
    if (saved && typeof saved.key === 'string' && saved.payload
        && typeof saved.payload === 'object' && typeof saved.label === 'string') return saved;
  } catch (_) { /* A damaged retry hint must not stop stock work. */ }
  return null;
})();
const adjustPendingNotice = document.createElement('div');
adjustPendingNotice.id = 'adjust-pending-notice';
adjustPendingNotice.className = 'pending-notice';
adjustPendingNotice.setAttribute('role', 'alert');
adjustPendingNotice.innerHTML = '<strong>Previous stock adjustment needs checking.</strong><p id="adjust-pending-detail"></p><button id="adjust-retry-pending" type="button">Check / retry previous adjustment</button>';
$('#adjust-form').before(adjustPendingNotice);
const cancelAdjustment = document.createElement('button');
cancelAdjustment.id = 'adjust-cancel-draft';
cancelAdjustment.type = 'button';
cancelAdjustment.textContent = 'Cancel adjustment';
$('#adjust-form').append(cancelAdjustment);
cancelAdjustment.onclick = () => {
  if (pendingAdjustment) {
    message('Check the previous stock adjustment before starting another one.', true);
    return;
  }
  const form = $('#adjust-form');
  form.reset();
  form.hidden = true;
  $('#adjust-batch-label').textContent = '';
};

function renderAdjustmentPending() {
  adjustPendingNotice.hidden = !pendingAdjustment;
  if (pendingAdjustment) {
    const {payload, label} = pendingAdjustment;
    $('#adjust-pending-detail').textContent =
      `${label} · ${payload.date} · ${payload.bucket === 'quarantine' ? 'Quarantine' : 'Shelf stock'} ${Number(payload.delta) > 0 ? '+' : ''}${payload.delta}. Reason: ${payload.reason}. Checking retries these exact details safely.`;
  }
  $$('#adjust-form input, #adjust-form select, #adjust-form button').forEach(control => {
    control.disabled = Boolean(pendingAdjustment);
  });
}

function clearAdjustmentPending() {
  pendingAdjustment = null;
  try { localStorage.removeItem(adjustPendingKey); }
  catch (_) { /* This tab can still continue after storage restrictions. */ }
  renderAdjustmentPending();
}

function selectAdjustment(batchId, label) {
  if (pendingAdjustment) {
    message('Check the previous stock adjustment before starting another one.', true);
    adjustPendingNotice.scrollIntoView({behavior:'smooth', block:'center'});
    return;
  }
  const form = $('#adjust-form');
  const currentBatch = form.elements.batch_id.value;
  if (!form.hidden && currentBatch && currentBatch !== String(batchId)
      && (form.elements.delta.value.trim() || form.elements.reason.value.trim())) {
    message('Finish or clear the current adjustment before choosing another batch.', true);
    return;
  }
  form.hidden = false;
  if (currentBatch !== String(batchId)) {
    form.elements.batch_id.value = batchId;
    $('#adjust-batch-label').textContent = label;
  }
  if (!form.elements.date.value) form.elements.date.value = today();
  form.scrollIntoView({behavior:'smooth', block:'center'});
}

let shownLedgerBatchId = null;
async function showLedger(batchId) {
  try {
    const data = await api(`/api/ledger?batch_id=${batchId}`);
    $('#ledger-heading').textContent = `${data.batch.name} · batch ${data.batch.batch_no}`;
    $('#ledger-body').innerHTML = data.movements.map(m => `<tr><td>${esc(m.day)}</td><td>${esc(m.kind)}</td><td>${esc(m.reference)}</td><td>${m.delta > 0 ? '+' : ''}${m.delta}</td><td>${m.quarantine_delta > 0 ? '+' : ''}${m.quarantine_delta}</td></tr>`).join('') || '<tr><td colspan="5">No movements recorded.</td></tr>';
    shownLedgerBatchId = Number(batchId);
    if (!$('#ledger-dialog').open) $('#ledger-dialog').showModal();
  } catch (e) { message(e.message, true); }
}

$('#close-ledger').onclick = () => { shownLedgerBatchId = null; $('#ledger-dialog').close(); };
$('#ledger-dialog').addEventListener('close', () => { shownLedgerBatchId = null; });

async function finishAdjustment(payload) {
  clearAdjustmentPending();
  const form = $('#adjust-form');
  form.reset();
  form.hidden = true;
  await Promise.all([loadStock(), refreshOverview()]);
  if ($('#ledger-dialog').open && shownLedgerBatchId === Number(payload.batch_id)) {
    await showLedger(payload.batch_id);
  }
  message('Batch count adjusted. The change is recorded in the stock ledger.');
}

$('#adjust-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (pendingAdjustment) {
    message('Check the previous stock adjustment before starting another one.', true);
    return;
  }
  const payload = Object.fromEntries(new FormData(form));
  const label = $('#adjust-batch-label').textContent;
  pendingAdjustment = {
    key: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    payload, label
  };
  try { localStorage.setItem(adjustPendingKey, JSON.stringify(pendingAdjustment)); }
  catch (_) { /* The open tab still keeps the exact retry. */ }
  renderAdjustmentPending();
  const submit = form.querySelector('[type="submit"]');
  try {
    await api('/api/adjustments', {method:'POST',body:JSON.stringify({...payload, request_key:pendingAdjustment.key})});
    await finishAdjustment(payload);
  } catch (e) {
    if (!e.ambiguous) clearAdjustmentPending();
    message(e.ambiguous ? `${e.message} The adjustment status is uncertain. Use Check / retry previous adjustment.` : e.message, true);
  } finally { if (!pendingAdjustment) submit.disabled = false; }
};

$('#adjust-retry-pending').onclick = async event => {
  const saved = pendingAdjustment;
  if (!saved) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api('/api/adjustments', {method:'POST',
      body:JSON.stringify({...saved.payload, request_key:saved.key})});
    await finishAdjustment(saved.payload);
  } catch (e) {
    if (!e.ambiguous) {
      clearAdjustmentPending();
      const form = $('#adjust-form');
      if (form.hidden) {
        form.hidden = false;
        for (const [key, value] of Object.entries(saved.payload)) {
          if (form.elements[key]) form.elements[key].value = value;
        }
        $('#adjust-batch-label').textContent = saved.label;
      }
    }
    message(e.ambiguous ? `${e.message} The adjustment status is still uncertain. Use Check / retry again.` : e.message, true);
  } finally { button.disabled = false; }
};
renderAdjustmentPending();

async function loadOverviewAlerts() {
  try {
    const alerts = await api('/api/alerts');
    $('#overview-alerts').innerHTML = `<div><strong>${alerts.low_stock_count ?? alerts.low_stock.length}</strong><span>Products with low unexpired shelf stock</span></div><div><strong>${alerts.expiring_count ?? alerts.expiring.length}</strong><span>Expired or expiring shelf batches</span></div>`;
  } catch (e) { message(e.message, true); }
}

// A saved transaction can change all three dashboard panels. Keep the overview
// in sync when the user returns to it, including after a return or adjustment.
async function refreshOverview() {
  await Promise.all([loadSummary(), loadOverviewAlerts(), loadRecent()]);
}

async function loadRecent() {
  try {
    const day = $('#overview-date').value;
    const [sales, purchases] = await Promise.all([api(`/api/sales?date=${day}`), api(`/api/purchases?date=${day}`)]);
    const entries = [...sales.map(s => ({kind:'sale',id:s.id,name:s.customer,amount:s.total_paise,created:s.created_at})),
      ...purchases.map(p => ({kind:'purchase',id:p.id,name:p.supplier,amount:p.total_paise,created:p.created_at}))]
      .sort((a,b) => (b.created || '').localeCompare(a.created || '') || b.id-a.id).slice(0,5);
    $('#overview-recent').innerHTML = entries.length ? entries.map(entry => `<div class="recent-item"><span class="action-icon ${entry.kind === 'sale' ? 'green' : 'blue'}"><svg><use href="#icon-${entry.kind === 'sale' ? 'receipt' : 'cart'}"/></svg></span><span><strong>${entry.kind === 'sale' ? `Customer bill INV-${String(entry.id).padStart(6,'0')}` : `Purchase #${entry.id}`}</strong><small>${esc(entry.name)}</small></span><span class="amount">${rupees(entry.amount)}</span></div>`).join('') : '<div class="empty-state"><strong>No transactions yet</strong>New purchases and bills for this date will appear here.</div>';
  } catch (e) { message(e.message, true); }
}

const reportAlertLimit = 50;
const reportAlertOffsets = {low: 0, expiry: 0};
const reportAlertCounts = {low: 0, expiry: 0};
let reportRevision = 0;
let reportAlertsRevision = 0;

function renderAlertPager(kind, items) {
  const prefix = kind === 'low' ? 'low-stock' : 'expiry';
  const offset = reportAlertOffsets[kind];
  const count = reportAlertCounts[kind];
  const end = Math.min(count, offset + items.length);
  $('#' + prefix + '-range').textContent =
    count ? (offset + 1) + '–' + end + ' of ' + count : '0 of 0';
  $('#' + prefix + '-prev').disabled = offset === 0;
  $('#' + prefix + '-next').disabled = offset + reportAlertLimit >= count;
}

async function loadReportAlerts() {
  const revision = ++reportAlertsRevision;
  const query = new URLSearchParams({
    limit: String(reportAlertLimit),
    low_offset: String(reportAlertOffsets.low),
    expiry_offset: String(reportAlertOffsets.expiry)
  });
  try {
    const alerts = await api('/api/alerts?' + query);
    if (revision !== reportAlertsRevision) return;
    const lowCount = alerts.low_stock_count ?? alerts.low_stock.length;
    const expiryCount = alerts.expiring_count ?? alerts.expiring.length;
    const lastLowOffset = lowCount ? Math.floor((lowCount - 1) / reportAlertLimit) * reportAlertLimit : 0;
    const lastExpiryOffset = expiryCount ? Math.floor((expiryCount - 1) / reportAlertLimit) * reportAlertLimit : 0;
    if (reportAlertOffsets.low > lastLowOffset || reportAlertOffsets.expiry > lastExpiryOffset) {
      reportAlertOffsets.low = Math.min(reportAlertOffsets.low, lastLowOffset);
      reportAlertOffsets.expiry = Math.min(reportAlertOffsets.expiry, lastExpiryOffset);
      return loadReportAlerts();
    }
    reportAlertCounts.low = lowCount;
    reportAlertCounts.expiry = expiryCount;
    $('#low-stock-alerts').innerHTML = alerts.low_stock.length
      ? alerts.low_stock.map(p => '<div class="alert-item">' + esc(p.name) +
          '<small>' + p.stock + ' ' + esc(p.unit) +
          ' unexpired on shelf; reorder at ' + p.reorder_level + '</small></div>').join('')
      : '<p>No low unexpired stock alerts. Set reorder levels in Products & parties.</p>';
    $('#expiry-alerts').innerHTML = alerts.expiring.length
      ? alerts.expiring.map(b => '<div class="alert-item">' + esc(b.name) +
          ' · batch ' + esc(b.batch_no) + '<small>exp ' + esc(b.expiry) +
          ' · ' + b.qty + ' ' + esc(b.unit) + ' on shelf</small></div>').join('')
      : '<p>No expired or expiring shelf batches.</p>';
    renderAlertPager('low', alerts.low_stock);
    renderAlertPager('expiry', alerts.expiring);
  } catch (e) {
    if (revision === reportAlertsRevision) message(e.message, true);
  }
}

function moveReportAlertPage(kind, direction) {
  const next = reportAlertOffsets[kind] + direction * reportAlertLimit;
  if (next < 0 || (direction > 0 && next >= reportAlertCounts[kind])) return;
  reportAlertOffsets[kind] = next;
  loadReportAlerts();
}

$('#low-stock-prev').onclick = () => moveReportAlertPage('low', -1);
$('#low-stock-next').onclick = () => moveReportAlertPage('low', 1);
$('#expiry-prev').onclick = () => moveReportAlertPage('expiry', -1);
$('#expiry-next').onclick = () => moveReportAlertPage('expiry', 1);

async function loadReports() {
  const revision = ++reportRevision;
  try {
    const form = $('#report-form');
    if (form.elements.from.value > form.elements.to.value) {
      message('The report start date must be on or before the end date.', true);
      return;
    }
    const range = new URLSearchParams(new FormData(form));
    loadReportAlerts();
    const report = await api('/api/reports?' + range);
    if (revision !== reportRevision) return;
    const summary = [
      ['Net sales', rupees(report.net_sales_paise)],
      ['Customer bills', report.sales.count],
      ['Customer returns', rupees(report.sale_returns.amount)],
      ['Net purchases', rupees(report.net_purchases_paise)],
      ['Supplier bills', report.purchases.count],
      ['Supplier returns', rupees(report.purchase_returns.amount)]
    ];
    if (report.expenses_paise !== undefined) summary.push(['Expenses', rupees(report.expenses_paise)]);
    if (report.received_paise !== undefined) summary.push(['Money received', rupees(report.received_paise)]);
    if (report.paid_out_paise !== undefined) summary.push(['Money paid out (incl. expenses)', rupees(report.paid_out_paise)]);
    if (report.net_money_flow_paise !== undefined) summary.push(['Net money flow', rupees(report.net_money_flow_paise)]);
    $('#report-summary').innerHTML = summary.map(([label,value]) => `<div><strong>${value}</strong><span>${label}</span></div>`).join('');
    $('#report-days').innerHTML = report.daily.length ? report.daily.map(day => {
      const values = [
        esc(day.day), rupees(day.sales_paise), rupees(day.sale_return_paise),
        rupees(day.purchase_paise), rupees(day.purchase_return_paise),
        rupees(day.expenses_paise ?? 0), rupees(day.received_paise ?? 0),
        rupees(day.paid_out_paise ?? 0), rupees(day.net_money_flow_paise ?? 0)
      ];
      return '<tr>' + values.map(value => '<td>' + value + '</td>').join('') + '</tr>';
    }).join('') : '<tr><td colspan="9">No sales, purchases, returns, payments or expenses in this period.</td></tr>';
  } catch (e) { if (revision === reportRevision) message(e.message, true); }
}

$('#report-form').onsubmit = event => { event.preventDefault(); loadReports(); };
function updateReportExport() {
  const link = $('#report-export');
  if (link) {
    const range = new URLSearchParams(new FormData($('#report-form')));
    link.href = `/export/transactions.csv?${range}`;
  }
}
$('#report-form').addEventListener('input', updateReportExport);
const reportStart = new Date(); reportStart.setDate(reportStart.getDate() - 29);
$('#report-form').elements.from.value = `${reportStart.getFullYear()}-${String(reportStart.getMonth()+1).padStart(2,'0')}-${String(reportStart.getDate()).padStart(2,'0')}`;
$('#report-form').elements.to.value = today();
updateReportExport();

let settingsRevision = 0;
async function loadSettings() {
  try {
    const revision = ++settingsRevision;
    const data = await api('/api/settings');
    if (revision !== settingsRevision) return;
    const form = $('#settings-form');
    for (const [key,value] of Object.entries(data)) if (form.elements[key]) form.elements[key].value = value;
    $('#business-title').textContent = data.business_name || '';
  } catch (e) { message(e.message, true); }
}

$('#settings-form').onsubmit = async event => {
  event.preventDefault();
  const revision = ++settingsRevision;
  const submit = event.currentTarget.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const data = await api('/api/settings', {method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)))});
    if (revision === settingsRevision) $('#business-title').textContent = data.business_name || '';
    message('Business settings saved. New bills will use these details.');
  } catch (e) { message(e.message, true); }
  finally { submit.disabled = false; }
};

$('#load-legacy-business').onclick = async () => {
  try {
    const revision = ++settingsRevision;
    const data = await api('/api/legacy-business');
    if (revision !== settingsRevision) return;
    const form = $('#settings-form');
    for (const [key,value] of Object.entries(data)) if (form.elements[key]) form.elements[key].value = value;
    message('Old business details loaded into the form. Check them, then select Save settings to use them on new bills.');
  } catch (e) { message(e.message, true); }
};

let productSearchTimer;
let productSearchRevision = 0;
async function searchMasterProducts() {
  const term = $('#master-product-search').value.trim();
  const revision = ++productSearchRevision;
  if (term.length < 2) {
    $('#master-product-results').innerHTML = '<p class="hint">Type at least two letters to find a product.</p>';
    return;
  }
  try {
    const items = await api(`/api/products?q=${encodeURIComponent(term)}`);
    if (revision !== productSearchRevision) return;
    $('#master-product-results').innerHTML = items.map(p => `<button type="button" data-id="${p.id}">${esc(p.name)} · ${esc(p.manufacturer || 'Unknown maker')} · ${esc(p.unit)}</button>`).join('') || 'No matches. Add a product below.';
    $$('#master-product-results button').forEach(button => button.onclick = () => editProduct(button.dataset.id));
  } catch (e) { message(e.message, true); }
}

async function editProduct(id) {
  try {
    const product = await api(`/api/product/${id}`);
    const form = $('#master-product-form');
    form.hidden = false;
    for (const key of ['id','name','manufacturer','unit','hsn','reorder_level']) form.elements[key].value = product[key] ?? '';
    form.elements.gst_rate.value = (product.gst_bps / 100).toFixed(2);
    form.scrollIntoView({behavior:'smooth',block:'center'});
  } catch (e) { message(e.message, true); }
}

$('#master-product-search').oninput = () => { clearTimeout(productSearchTimer); productSearchTimer = setTimeout(searchMasterProducts, 180); };
$('#master-product-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    await api(`/api/products/${form.elements.id.value}`, {method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(form)))});
    message('Product details saved. New bills will use the selected GST rate.');
    await Promise.all([searchMasterProducts(), loadOverviewAlerts()]);
  } catch (e) { message(e.message, true); }
  finally { submit.disabled = false; }
};

let partySearchTimer;
let partySearchRevision = 0;
async function searchParties() {
  const kind = $('#party-kind').value;
  const term = $('#party-search').value.trim();
  const revision = ++partySearchRevision;
  try {
    const parties = await api(`/api/parties?kind=${kind}&q=${encodeURIComponent(term)}`);
    if (revision !== partySearchRevision) return;
    $('#party-results').innerHTML = parties.map(p => `<button type="button" data-id="${p.id}">${esc(p.name)}${p.phone ? ` · ${esc(p.phone)}` : ''}${p.source === 'legacy' ? ' · imported' : ''}</button>`).join('') || 'No parties found.';
    $$('#party-results button').forEach(button => button.onclick = () => {
      const party = parties.find(p => p.id === Number(button.dataset.id));
      const form = $('#party-form');
      for (const key of ['id','kind','name','phone','address','gstin']) form.elements[key].value = party[key] ?? '';
      form.elements.name.focus();
    });
  } catch (e) { message(e.message, true); }
}

function newParty() {
  $('#party-form').reset();
  $('#party-form').elements.id.value = '';
  $('#party-form').elements.kind.value = $('#party-kind').value;
}

$('#master-new-product').onclick = () => $('#product-dialog').showModal();
$('#party-kind').onchange = () => { newParty(); searchParties(); };
$('#party-search').oninput = () => { clearTimeout(partySearchTimer); partySearchTimer = setTimeout(searchParties, 180); };
$('#new-party').onclick = newParty;
$('#party-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const saved = await api('/api/parties', {method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(form)))});
    form.elements.id.value = saved.id;
    message('Party saved.');
    await Promise.all([searchParties(), refreshPartyLists()]);
  } catch (e) { message(e.message, true); }
  finally { submit.disabled = false; }
};

function loadMasters() { searchMasterProducts(); searchParties(); }

const partyListRevision = {supplier: 0, customer: 0};
async function refreshPartyLists(kind, term = '') {
  const kinds = kind ? [kind] : ['supplier','customer'];
  for (const current of kinds) {
    const revision = ++partyListRevision[current];
    try {
      const parties = await api(`/api/parties?kind=${current}&q=${encodeURIComponent(term)}`);
      if (revision !== partyListRevision[current]) continue;
      const list = $(`#${current}-list`);
      list.innerHTML = parties.map(p => `<option value="${esc(p.name)}"></option>`).join('');
      if (current === 'customer') window.customerMatches = parties;
    } catch (e) { message(e.message, true); }
  }
}

const supplierInput = $('#purchase-form').elements.supplier;
const customerInput = $('#sale-form').elements.customer;
supplierInput.setAttribute('list','supplier-list');
customerInput.setAttribute('list','customer-list');
let supplierHintTimer;
let customerHintTimer;
supplierInput.oninput = () => { clearTimeout(supplierHintTimer); supplierHintTimer = setTimeout(() => refreshPartyLists('supplier',supplierInput.value),180); };
customerInput.oninput = () => { clearTimeout(customerHintTimer); customerHintTimer = setTimeout(async () => {
  await refreshPartyLists('customer', customerInput.value);
  const match = (window.customerMatches || []).find(p => p.name.toLowerCase() === customerInput.value.toLowerCase());
  if (match) {
    $('#sale-form').elements.customer_address.value = match.address;
    $('#sale-form').elements.customer_gstin.value = match.gstin;
  } else {
    $('#sale-form').elements.customer_address.value = '';
    $('#sale-form').elements.customer_gstin.value = '';
  }
},180); };

let returnLookupRevision = 0;
let returnRequest = (() => {
  try {
    const stored = JSON.parse(localStorage.getItem('pharmacy.pending.return') || 'null');
    if (stored && typeof stored.key === 'string' && typeof stored.fingerprint === 'string'
        && stored.payload && typeof stored.payload === 'object') return stored;
  } catch (_) { /* Ignore damaged local retry data. */ }
  return {key: null, fingerprint: null, payload: null};
})();
const returnRecovery = document.createElement('div');
returnRecovery.id = 'return-recovery';
returnRecovery.className = 'panel account-recovery';
returnRecovery.innerHTML = '<strong>Check an earlier return save</strong><p id="return-recovery-detail"></p><button id="retry-pending-return" type="button" class="primary">Retry / check return</button>';
$('#return-lookup').before(returnRecovery);
const returnPendingHint = document.createElement('p');
returnPendingHint.className = 'hint';
returnPendingHint.textContent = 'Resolve the earlier return above before entering another.';
$('#return-form').prepend(returnPendingHint);
function renderReturnRecovery() {
  returnRecovery.hidden = !returnRequest.key;
  returnPendingHint.hidden = !returnRequest.key;
  if (returnRequest.key) {
    const data = returnRequest.payload;
    $('#return-recovery-detail').textContent = `${data.sale_id ? 'Customer bill' : 'Purchase'} #${data.sale_id || data.purchase_id}: ${data.items.length} item(s) on ${data.date}. A previous save may have completed; retrying these exact details is safe.`;
  }
}
function clearReturnRequest() {
  returnRequest = {key: null, fingerprint: null, payload: null};
  localStorage.removeItem('pharmacy.pending.return');
  renderReturnRecovery();
}
renderReturnRecovery();
window.startReturnFromBill = (kind, id) => {
  const billId = Number(id);
  if (!['sale', 'purchase'].includes(kind) || !Number.isSafeInteger(billId) || billId < 1) {
    message('Choose a valid bill from the register.', true);
    return false;
  }
  if (returnRequest.key) {
    showPage('returns');
    renderReturnRecovery();
    message('Check the earlier return save before opening another bill.', true);
    return false;
  }
  showPage('returns');
  const lookup = $('#return-lookup');
  lookup.elements.kind.value = kind;
  lookup.elements.bill_id.value = String(billId);
  lookup.requestSubmit();
  return true;
};
$('#return-lookup').addEventListener('input', () => {
  ++returnLookupRevision;
  $('#return-form').hidden = true;
});
$('#return-lookup').onsubmit = async event => {
  event.preventDefault();
  const {kind,bill_id} = Object.fromEntries(new FormData(event.currentTarget));
  const revision = ++returnLookupRevision;
  const form = $('#return-form');
  form.hidden = true;
  $('#return-lines').innerHTML = '';
  try {
    const data = await api(`/api/${kind}/${bill_id}`);
    if (revision !== returnLookupRevision) return;
    form.reset();
    renderReturnRecovery();
    form.hidden = false;
    form.elements.kind.value = kind;
    form.elements.bill_id.value = bill_id;
    form.elements.date.value = today();
    $('#return-heading').textContent = `${kind === 'sale' ? 'Customer bill' : 'Purchase'} #${bill_id} — ${kind === 'sale' ? data.sale.customer : data.purchase.supplier}`;
    $('#return-lines').innerHTML = data.lines.map(line => {
      const available = Math.max(0, Math.min(line.qty - line.returned_qty, kind === 'purchase' ? line.available : line.qty));
      return `<tr data-id="${line.id}"><td>${esc(line.name)}<br><small>Batch ${esc(line.batch_no)} · expiry ${esc(line.expiry)}</small></td><td>${line.qty}</td><td>${line.returned_qty}</td><td>${available ? `<input class="return-qty" type="number" min="0" max="${available}" step="1" value="0" aria-label="Return quantity for ${esc(line.name)}">` : '<span>None available</span>'}</td><td>${kind === 'sale' && available ? '<select class="disposition"><option value="restock">Saleable</option><option value="quarantine">Quarantine</option></select>' : kind === 'purchase' ? 'To supplier' : '—'}</td></tr>`;
    }).join('');
    form.querySelector('[type="submit"]').disabled = !$('#return-lines .return-qty');
    form.scrollIntoView({behavior:'smooth',block:'start'});
  } catch (e) { message(e.message, true); }
};

$('#return-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const kind = form.elements.kind.value;
  const items = $$('#return-lines tr').filter(row => Number($('.return-qty',row)?.value) > 0).map(row => kind === 'sale'
    ? {sale_line_id:row.dataset.id,qty:$('.return-qty',row).value,disposition:$('.disposition',row).value}
    : {purchase_line_id:row.dataset.id,qty:$('.return-qty',row).value});
  if (!items.length) return message('Enter a return quantity for at least one line.', true);
  if ($$('#return-lines .return-qty').some(input => !input.checkValidity())) {
    return message('Check the return quantities against the available amounts.', true);
  }
  const data = {date:form.elements.date.value,reason:form.elements.reason.value,items};
  data[kind === 'sale' ? 'sale_id' : 'purchase_id'] = form.elements.bill_id.value;
  const fingerprint = JSON.stringify(data);
  if (returnRequest.key && fingerprint !== returnRequest.fingerprint) {
    return message('Resolve the earlier return save using the retry button before entering another.', true);
  }
  if (!returnRequest.key) {
    returnRequest = {fingerprint, key: crypto.randomUUID(), payload: data};
    localStorage.setItem('pharmacy.pending.return', JSON.stringify(returnRequest));
    renderReturnRecovery();
  }
  data.request_key = returnRequest.key;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const result = await api(`/api/${kind}-returns`, {method:'POST',body:JSON.stringify(data)});
    form.hidden = true;
    clearReturnRequest();
    message(`${kind === 'sale' ? 'Customer' : 'Supplier'} return #${result.id} saved for ${rupees(result.total_paise)}.`);
    await refreshOverview();
    if (!$('#history').hidden) await loadHistory();
  } catch (e) {
    if (!e.ambiguous && !(e instanceof TypeError)) clearReturnRequest();
    message(e.message, true);
  }
  finally { submit.disabled = false; }
};

$('#retry-pending-return').onclick = async event => {
  if (!returnRequest.key) return;
  const button = event.currentTarget;
  button.disabled = true;
  const data = {...returnRequest.payload, request_key: returnRequest.key};
  const kind = data.sale_id ? 'sale' : 'purchase';
  try {
    const result = await api(`/api/${kind}-returns`, {method:'POST',body:JSON.stringify(data)});
    clearReturnRequest();
    $('#return-form').hidden = true;
    message(`Previous ${kind === 'sale' ? 'customer' : 'supplier'} return #${result.id} confirmed.`);
    await refreshOverview();
    if (!$('#history').hidden) await loadHistory();
  } catch (e) {
    if (!e.ambiguous && !(e instanceof TypeError)) clearReturnRequest();
    message(e.message, true);
  } finally { button.disabled = false; }
};

newParty();
loadSettings();
loadOverviewAlerts();
loadRecent();
refreshPartyLists();
$('#overview-date').addEventListener('change', loadRecent);
$('#topbar-new-bill').onclick = () => showPage('sale');
function setNavigationOpen(open) {
  $('#sidebar').classList.toggle('open', open);
  $('#nav-backdrop').hidden = !open;
  $('#menu-toggle').setAttribute('aria-expanded', String(open));
}
$('#menu-toggle').setAttribute('aria-expanded', 'false');
$('#menu-toggle').onclick = () => setNavigationOpen(!$('#sidebar').classList.contains('open'));
$('#nav-backdrop').onclick = () => setNavigationOpen(false);
$$('[data-jump]').forEach(button => button.onclick = () => showPage(button.dataset.jump));
$$('#sidebar button[data-page]').forEach(button => button.addEventListener('click', () => setNavigationOpen(false)));
document.addEventListener('keydown', event => { if (event.key === 'Escape') setNavigationOpen(false); });

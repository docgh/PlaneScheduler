// Maintenance page: aircraft selector auto-submit, text search and "attention only" filter
(function () {
  const select = document.getElementById('maintAircraft');
  if (select) {
    select.addEventListener('change', () => select.form.submit());
  }

  const toggle = document.getElementById('maintAttentionOnly');
  const search = document.getElementById('maintSearch');
  const table = document.getElementById('maintTable');
  if (table) {
    const STORAGE_KEY = 'maintAttentionOnly';
    const noMatch = document.getElementById('maintNoMatch');
    const rows = Array.from(table.querySelectorAll('tbody tr[data-state]'));
    // Searchable text of each row, whitespace collapsed
    rows.forEach((tr) => {
      tr.dataset.search = tr.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
    });

    const apply = () => {
      const attentionOnly = toggle && toggle.checked;
      // Every word typed must appear somewhere in the row
      const terms = (search ? search.value : '').toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      rows.forEach((tr) => {
        const s = tr.dataset.state;
        const hide =
          (attentionOnly && s !== 'overdue' && s !== 'due-soon') ||
          !terms.every((t) => tr.dataset.search.includes(t));
        tr.classList.toggle('d-none', hide);
        if (!hide) shown += 1;
      });
      if (noMatch) noMatch.classList.toggle('d-none', shown > 0);
      table.dispatchEvent(new CustomEvent('maint:filtered'));
    };

    if (toggle) {
      toggle.checked = localStorage.getItem(STORAGE_KEY) === '1';
      toggle.addEventListener('change', () => {
        localStorage.setItem(STORAGE_KEY, toggle.checked ? '1' : '0');
        apply();
      });
    }
    if (search) {
      search.addEventListener('input', apply);
      search.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { search.value = ''; apply(); }
      });
    }
    apply();
  }

  const printBtn = document.getElementById('maintPrintBtn');
  if (printBtn) printBtn.addEventListener('click', () => window.print());

  // ---- Admin: add / edit maintenance items ----
  const modalEl = document.getElementById('maintItemModal');
  if (!modalEl) return;

  const modal = new bootstrap.Modal(modalEl);
  const form = document.getElementById('maintItemForm');
  const fields = form.querySelectorAll('[data-col]');
  const idInput = document.getElementById('mfId');
  const errorBox = document.getElementById('mfError');
  const saveBtn = document.getElementById('mfSave');
  const spinner = document.getElementById('mfSpinner');
  const deleteBtn = document.getElementById('mfDelete');
  const pageAircraftId = document.querySelector('[data-aircraft-id]').dataset.aircraftId;

  // Stored dates are M/D/YYYY; <input type="date"> uses YYYY-MM-DD
  const toInputDate = (v) => {
    const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(v || '');
    return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
  };
  const fromInputDate = (v) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
    return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : '';
  };

  // When adding an item, fill in Due Next from Last Completed + Interval.
  // Due dates run to the end of the month, matching the imported JSSI data.
  // A due field the user types into themselves is left alone from then on.
  const byId = (id) => document.getElementById(id);
  const autoDue = [
    { due: byId('mfDueDate'), last: byId('mfLastDate'), interval: byId('mfIntMonths'), compute: addMonthsEndOfMonth },
    { due: byId('mfDueHours'), last: byId('mfLastHours'), interval: byId('mfIntHours'), compute: addNumbers },
    { due: byId('mfDueLandings'), last: byId('mfLastLandings'), interval: byId('mfIntLandings'), compute: addNumbers },
  ];
  let isAdding = false;

  function addNumbers(last, interval) {
    if (!/^-?\d+$/.test(last) || !/^-?\d+$/.test(interval) || Number(interval) <= 0) return '';
    return String(Number(last) + Number(interval));
  }

  // last: YYYY-MM-DD, interval: months -> YYYY-MM-DD of the last day of the due month
  function addMonthsEndOfMonth(last, interval) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(last);
    if (!m || !/^\d+$/.test(interval) || Number(interval) <= 0) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1 + Number(interval) + 1, 0);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  autoDue.forEach((f) => {
    const update = () => {
      if (!isAdding || f.due.dataset.manual) return;
      f.due.value = f.compute(f.last.value.trim(), f.interval.value.trim());
    };
    f.last.addEventListener('input', update);
    f.last.addEventListener('change', update);
    f.interval.addEventListener('input', update);
    f.due.addEventListener('input', () => {
      // Clearing the field hands it back to auto-fill
      if (f.due.value === '') delete f.due.dataset.manual;
      else f.due.dataset.manual = '1';
    });
  });

  function openDialog(item) {
    form.reset();
    isAdding = !item;
    autoDue.forEach((f) => delete f.due.dataset.manual);
    deleteBtn.classList.toggle('d-none', isAdding);
    deleteBtn.disabled = false;
    saveBtn.disabled = false;
    spinner.classList.add('d-none');
    errorBox.classList.add('d-none');
    idInput.value = item ? item.id : '';
    document.getElementById('maintModalTitle').textContent = item ? 'Edit Maintenance Item' : 'Add Maintenance Item';
    document.getElementById('mfSaveLabel').textContent = item ? 'Save Changes' : 'Add Item';
    fields.forEach((el) => {
      const col = el.dataset.col;
      if (!item) {
        el.value = col === 'Aircraft' ? pageAircraftId : '';
        return;
      }
      const v = item[col];
      if (el.dataset.kind === 'date') el.value = toInputDate(v);
      else el.value = v === null || v === undefined ? '' : String(v).trim();
    });
    modal.show();
  }

  document.getElementById('maintAddBtn').addEventListener('click', () => openDialog(null));
  document.querySelectorAll('.maint-edit-btn').forEach((btn) => {
    btn.addEventListener('click', () => openDialog(JSON.parse(btn.dataset.item)));
  });

  deleteBtn.addEventListener('click', async () => {
    const id = idInput.value;
    if (!id) return;
    const desc = byId('mfDescription').value.trim();
    const pos = byId('mfPosition').value.trim();
    const label = [desc, pos && `(${pos})`].filter(Boolean).join(' ');
    if (!confirm(`Delete maintenance item "${label}"? This cannot be undone.`)) return;

    errorBox.classList.add('d-none');
    deleteBtn.disabled = true;
    saveBtn.disabled = true;
    try {
      const resp = await fetch(`/api/maintenance/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `Delete failed (${resp.status})`);
      window.location.reload();
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.classList.remove('d-none');
      deleteBtn.disabled = false;
      saveBtn.disabled = false;
    }
  });

  saveBtn.addEventListener('click', async () => {
    errorBox.classList.add('d-none');
    const payload = {};
    fields.forEach((el) => {
      payload[el.dataset.col] = el.dataset.kind === 'date' ? fromInputDate(el.value) : el.value.trim();
    });

    const id = idInput.value;
    saveBtn.disabled = true;
    spinner.classList.remove('d-none');
    try {
      const resp = await fetch(id ? `/api/maintenance/${encodeURIComponent(id)}` : '/api/maintenance', {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `Save failed (${resp.status})`);
      window.location.reload();
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.classList.remove('d-none');
      saveBtn.disabled = false;
      spinner.classList.add('d-none');
    }
  });

  // ---- Admin: mark checked items as done ----
  const doneBtn = byId('maintDoneBtn');
  const doneCount = byId('maintDoneCount');
  const selectAll = byId('maintSelectAll');
  const rowBoxes = () => Array.from(document.querySelectorAll('.maint-select'));
  const isShown = (box) => !box.closest('tr').classList.contains('d-none');
  const checkedBoxes = () => rowBoxes().filter((b) => b.checked);

  function updateSelection() {
    const n = checkedBoxes().length;
    doneBtn.disabled = n === 0;
    doneCount.textContent = n;
    doneCount.classList.toggle('d-none', n === 0);
    if (selectAll) {
      const shown = rowBoxes().filter(isShown);
      const shownChecked = shown.filter((b) => b.checked).length;
      selectAll.checked = shown.length > 0 && shownChecked === shown.length;
      selectAll.indeterminate = shownChecked > 0 && shownChecked < shown.length;
    }
  }

  rowBoxes().forEach((b) => b.addEventListener('change', updateSelection));
  if (selectAll) {
    selectAll.addEventListener('change', () => {
      rowBoxes().filter(isShown).forEach((b) => { b.checked = selectAll.checked; });
      updateSelection();
    });
  }
  // Rows hidden by the search box or the "only overdue / due soon" switch are
  // unchecked so nothing invisible gets marked done
  if (table) {
    table.addEventListener('maint:filtered', () => {
      rowBoxes().filter((b) => !isShown(b)).forEach((b) => { b.checked = false; });
      updateSelection();
    });
  }
  updateSelection();

  const doneModalEl = byId('maintDoneModal');
  const doneModal = new bootstrap.Modal(doneModalEl);
  const doneForm = byId('maintDoneForm');
  const doneError = byId('mdError');
  const acceptBtn = byId('mdAccept');
  const doneSpinner = byId('mdSpinner');
  const hobbsInput = byId('mdHobbs');
  const airframeOutput = byId('mdAirframe');

  // Airframe hours = Hobbs + the aircraft's airframe Hobbs offset (null if Hobbs is not valid)
  function airframeHours() {
    const s = hobbsInput.value.trim();
    if (s === '' || !Number.isFinite(Number(s)) || Number(s) < 0) return null;
    return Math.round((Number(s) + Number(doneForm.dataset.hobbsOffset)) * 10) / 10;
  }
  function showAirframe() {
    const h = airframeHours();
    airframeOutput.value = h === null ? '' : h.toFixed(1);
  }
  hobbsInput.addEventListener('input', showAirframe);

  doneBtn.addEventListener('click', () => {
    const boxes = checkedBoxes();
    if (boxes.length === 0) return;
    const list = byId('mdList');
    list.innerHTML = '';
    boxes.forEach((b) => {
      const item = JSON.parse(b.closest('tr').querySelector('.maint-edit-btn').dataset.item);
      const li = document.createElement('li');
      li.textContent = [item.Description, item.Position && `(${item.Position.trim()})`].filter(Boolean).join(' ');
      list.appendChild(li);
    });
    byId('mdCount').textContent = boxes.length;

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    byId('mdDate').value = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    hobbsInput.value = doneForm.dataset.currentHobbs;
    showAirframe();
    byId('mdLandings').value = doneForm.dataset.currentLandings;

    doneError.classList.add('d-none');
    acceptBtn.disabled = false;
    doneSpinner.classList.add('d-none');
    doneModal.show();
  });

  acceptBtn.addEventListener('click', async () => {
    doneError.classList.add('d-none');
    const airframe = airframeHours();
    if (airframe === null) {
      doneError.textContent = 'Enter a valid Hobbs reading';
      doneError.classList.remove('d-none');
      return;
    }
    const payload = {
      ids: checkedBoxes().map((b) => Number(b.value)),
      date: fromInputDate(byId('mdDate').value),
      // Last Completed Hours is stored in whole airframe hours
      hours: String(Math.round(airframe)),
      landings: byId('mdLandings').value.trim(),
    };
    acceptBtn.disabled = true;
    doneSpinner.classList.remove('d-none');
    try {
      const resp = await fetch('/api/maintenance/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `Update failed (${resp.status})`);
      window.location.reload();
    } catch (err) {
      doneError.textContent = err.message;
      doneError.classList.remove('d-none');
      acceptBtn.disabled = false;
      doneSpinner.classList.add('d-none');
    }
  });
})();

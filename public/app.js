// DOM要素
const dateInput = document.getElementById('date-input');
const searchBtn = document.getElementById('search-btn');
const resultCount = document.getElementById('result-count');
const loading = document.getElementById('loading');
const errorMessage = document.getElementById('error-message');
const table = document.getElementById('disclosure-table');
const tbody = document.getElementById('disclosure-tbody');
const modalOverlay = document.getElementById('modal-overlay');
const modalClose = document.getElementById('modal-close');
const modalTitle = document.getElementById('modal-title');
const modalBody = document.getElementById('modal-body');

// 現在のデータ
let currentData = [];

// 初期化: 今日の日付をセット
function init() {
  const today = new Date();
  dateInput.value = formatDateForInput(today);
  searchBtn.addEventListener('click', onSearch);
  dateInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onSearch();
  });
  modalClose.addEventListener('click', closeModal);
  modalOverlay.addEventListener('click', (e) => {
    if (e.target === modalOverlay) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
}

// 日付をinput[type=date]用にフォーマット
function formatDateForInput(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// 日付をyyyymmdd形式に変換
function toYYYYMMDD(dateStr) {
  return dateStr.replace(/-/g, '');
}

// 検索実行
async function onSearch() {
  const dateStr = dateInput.value;
  if (!dateStr) {
    showError('日付を選択してください');
    return;
  }

  const date = toYYYYMMDD(dateStr);

  searchBtn.disabled = true;
  loading.classList.remove('hidden');
  errorMessage.classList.add('hidden');
  table.classList.add('hidden');
  resultCount.textContent = '';
  tbody.innerHTML = '';

  try {
    const res = await fetch(`/api/disclosures?date=${date}&_t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'APIエラー');
    }

    const data = await res.json();
    currentData = data.disclosures || [];
    renderTable(currentData);
    resultCount.textContent = `${currentData.length}件`;
  } catch (err) {
    showError(err.message);
  } finally {
    loading.classList.add('hidden');
    searchBtn.disabled = false;
  }
}

// エラー表示
function showError(msg) {
  errorMessage.textContent = msg;
  errorMessage.classList.remove('hidden');
}

// 数値をカンマ区切りにフォーマット（百万円単位）
function formatNumber(val) {
  if (val == null || val.value == null) return '-';
  const num = val.value;
  // 百万円単位で表示
  const inMillions = Math.round(num / 1000000);
  if (inMillions === 0 && num !== 0) {
    // 百万未満の場合はそのまま表示
    return num.toLocaleString('ja-JP');
  }
  return inMillions.toLocaleString('ja-JP');
}

// 修正報の値: 修正後の値 + 変化率(%)を表示
function formatRevisionNumber(prev, rev) {
  if (rev == null || rev.value == null) return '-';
  const numStr = formatNumber(rev);
  if (prev == null || prev.value == null || prev.value === 0) return numStr;
  const pct = ((rev.value - prev.value) / Math.abs(prev.value)) * 100;
  const sign = pct > 0 ? '+' : '';
  const pctClass = pct > 0 ? 'pct-up' : pct < 0 ? 'pct-down' : '';
  return `${numStr}<span class="pct-change ${pctClass}">(${sign}${pct.toFixed(1)}%)</span>`;
}

// 数値の正負クラス
function numClass(val) {
  if (val == null || val.value == null) return '';
  return val.value >= 0 ? 'num-positive' : 'num-negative';
}

// 種別バッジ生成
function typeBadge(item) {
  if (item.type === 'earnings') {
    return '<span class="badge badge-earnings">決算短信</span>';
  }
  if (item.type === 'revision') {
    const fd = item.financialData;
    if (fd && fd.forecastOnly) {
      return '<span class="badge badge-revision-forecast">修正(予)</span>';
    }
    const dir = fd?.direction || item.direction || 'unchanged';
    if (dir === 'up') return '<span class="badge badge-revision-up">修正↑</span>';
    if (dir === 'down') return '<span class="badge badge-revision-down">修正↓</span>';
    return '<span class="badge badge-revision-unchanged">修正→</span>';
  }
  return '<span class="badge">その他</span>';
}

// テーブル描画
function renderTable(items) {
  tbody.innerHTML = '';

  if (items.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:40px;color:#999;">該当する開示情報がありません</td></tr>';
    table.classList.remove('hidden');
    return;
  }

  for (const item of items) {
    const tr = document.createElement('tr');
    const fd = item.financialData;

    let salesHtml, opIncHtml, ordIncHtml, niHtml;
    let salesVal, opIncVal, ordIncVal, niVal;

    if (fd && fd.type === 'earnings') {
      salesVal = fd.netSales;
      opIncVal = fd.operatingIncome;
      ordIncVal = fd.ordinaryIncome;
      niVal = fd.netIncome;
      salesHtml = formatNumber(salesVal);
      opIncHtml = formatNumber(opIncVal);
      ordIncHtml = formatNumber(ordIncVal);
      niHtml = formatNumber(niVal);
    } else if (fd && fd.type === 'revision') {
      // 修正後の値 + 変化率(%)を表示
      salesVal = fd.revised?.netSales;
      opIncVal = fd.revised?.operatingIncome;
      ordIncVal = fd.revised?.ordinaryIncome;
      niVal = fd.revised?.netIncome;
      salesHtml = formatRevisionNumber(fd.previous?.netSales, fd.revised?.netSales);
      opIncHtml = formatRevisionNumber(fd.previous?.operatingIncome, fd.revised?.operatingIncome);
      ordIncHtml = formatRevisionNumber(fd.previous?.ordinaryIncome, fd.revised?.ordinaryIncome);
      niHtml = formatRevisionNumber(fd.previous?.netIncome, fd.revised?.netIncome);
    } else {
      salesVal = opIncVal = ordIncVal = niVal = null;
      salesHtml = opIncHtml = ordIncHtml = niHtml = '-';
    }

    tr.innerHTML = `
      <td>${escapeHtml(item.time)}</td>
      <td>${escapeHtml(item.code)}</td>
      <td>${escapeHtml(item.companyName)}</td>
      <td>${typeBadge(item)}</td>
      <td class="num-cell ${numClass(salesVal)}">${salesHtml}</td>
      <td class="num-cell ${numClass(opIncVal)}">${opIncHtml}</td>
      <td class="num-cell ${numClass(ordIncVal)}">${ordIncHtml}</td>
      <td class="num-cell ${numClass(niVal)}">${niHtml}</td>
      <td>${item.pdfUrl ? `<a href="${escapeHtml(item.pdfUrl)}" target="_blank" class="pdf-link" onclick="event.stopPropagation()">PDF</a>` : '-'}</td>
    `;

    tr.addEventListener('click', () => openModal(item));
    tbody.appendChild(tr);
  }

  table.classList.remove('hidden');
}

// モーダル表示
function openModal(item) {
  const fd = item.financialData;
  modalTitle.textContent = `${item.code} ${item.companyName} - ${item.title}`;

  let html = '';

  // メタ情報
  html += `<div class="detail-meta">`;
  html += `<span>日時: ${item.date} ${item.time}</span>`;
  if (fd) html += `<span>区分: ${fd.scope || '-'}</span>`;
  html += `</div>`;

  if (fd && fd.type === 'earnings') {
    html += `<p class="detail-section-title">当期実績（百万円）</p>`;
    html += buildFinancialTable({
      '売上高': fd.netSales,
      '営業利益': fd.operatingIncome,
      '経常利益': fd.ordinaryIncome,
      '当期純利益': fd.netIncome,
    });
  } else if (fd && fd.type === 'revision') {
    const dirLabel = fd.direction === 'up' ? '上方修正' : fd.direction === 'down' ? '下方修正' : '据え置き';
    html += `<p class="detail-section-title">業績予想の修正 - ${dirLabel}（百万円）</p>`;
    html += buildComparisonTable(fd.previous, fd.revised);
  } else {
    html += '<p style="color:#999;padding:20px 0;">財務データを取得できませんでした</p>';
  }

  // PDFリンク
  if (item.pdfUrl) {
    html += `<p style="margin-top:16px;"><a href="${escapeHtml(item.pdfUrl)}" target="_blank" class="pdf-link">PDFで開く</a></p>`;
  }

  modalBody.innerHTML = html;
  modalOverlay.classList.remove('hidden');
}

// 決算短信の財務テーブル
function buildFinancialTable(data) {
  let html = '<table class="detail-table"><thead><tr><th>項目</th><th>金額</th></tr></thead><tbody>';
  for (const [label, val] of Object.entries(data)) {
    html += `<tr><th>${label}</th><td class="${numClass(val)}">${formatNumber(val)}</td></tr>`;
  }
  html += '</tbody></table>';
  return html;
}

// 業績修正の比較テーブル
function buildComparisonTable(previous, revised) {
  const items = [
    { label: '売上高', prevKey: 'netSales', revKey: 'netSales' },
    { label: '営業利益', prevKey: 'operatingIncome', revKey: 'operatingIncome' },
    { label: '経常利益', prevKey: 'ordinaryIncome', revKey: 'ordinaryIncome' },
    { label: '当期純利益', prevKey: 'netIncome', revKey: 'netIncome' },
  ];

  let html = '<table class="detail-table"><thead><tr><th>項目</th><th>修正前</th><th>修正後</th><th>増減率</th></tr></thead><tbody>';

  for (const item of items) {
    const prev = previous?.[item.prevKey];
    const rev = revised?.[item.revKey];
    const prevStr = formatNumber(prev);
    const revStr = formatNumber(rev);
    let changeStr = '-';

    if (prev?.value && rev?.value && prev.value !== 0) {
      const pct = ((rev.value - prev.value) / Math.abs(prev.value)) * 100;
      const sign = pct > 0 ? '+' : '';
      changeStr = `${sign}${pct.toFixed(1)}%`;
    }

    html += `<tr><th>${item.label}</th><td class="${numClass(prev)}">${prevStr}</td><td class="${numClass(rev)}">${revStr}</td><td>${changeStr}</td></tr>`;
  }

  html += '</tbody></table>';
  return html;
}

// モーダルを閉じる
function closeModal() {
  modalOverlay.classList.add('hidden');
}

// HTMLエスケープ
function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// 起動
init();

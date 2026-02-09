const axios = require('axios');
const cheerio = require('cheerio');

const BASE_URL = 'https://www.release.tdnet.info/inbs';

// 決算短信・業績予想修正に該当するキーワード
const FILTER_KEYWORDS = ['決算短信', '業績予想の修正'];

/**
 * 指定日付のTDNET一覧ページを取得・解析
 * @param {string} date - yyyymmdd形式の日付
 * @returns {Promise<Array>} フィルタ済み開示情報一覧
 */
async function fetchDisclosures(date) {
  const allItems = [];
  let page = 1;

  while (true) {
    const pageStr = String(page).padStart(3, '0');
    const url = `${BASE_URL}/I_list_${pageStr}_${date}.html`;

    let html;
    try {
      const res = await axios.get(url, {
        responseType: 'text',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      });
      html = res.data;
    } catch (err) {
      // 404などでページが存在しない場合は終了
      if (err.response && err.response.status === 404) break;
      // 最初のページでエラーの場合はそのまま投げる
      if (page === 1) throw err;
      break;
    }

    const items = parsePage(html, date);
    if (items.length === 0) break;

    allItems.push(...items);

    // 100件未満なら最後のページ
    if (items.length < 100) break;
    page++;
  }

  // フィルタリング: 決算短信 or 業績予想の修正
  return allItems.filter((item) =>
    FILTER_KEYWORDS.some((kw) => item.title.includes(kw))
  );
}

/**
 * 1ページ分のHTMLを解析
 */
function parsePage(html, date) {
  const $ = cheerio.load(html);
  const items = [];

  $('#main-list-table tr').each((_, row) => {
    const $row = $(row);
    const time = $row.find('td.kjTime').text().trim();
    const code = $row.find('td.kjCode').text().trim();
    const name = $row.find('td.kjName').text().trim();

    const $titleTd = $row.find('td.kjTitle');
    const title = $titleTd.text().trim();
    const pdfLink = $titleTd.find('a').attr('href') || '';

    const $xbrlTd = $row.find('td.kjXbrl');
    const xbrlLink = $xbrlTd.find('a').attr('href') || '';

    // 空行はスキップ
    if (!code || !title) return;

    // 証券コードから末尾の0を除去してIDを生成
    const id = `${date}_${code}_${encodeURIComponent(title.substring(0, 20))}`;

    items.push({
      id,
      date,
      time,
      code: code.replace(/0$/, ''), // 末尾の0を除去（5桁→4桁）
      companyName: name,
      title,
      pdfUrl: pdfLink ? new URL(pdfLink, `${BASE_URL}/`).href : '',
      xbrlUrl: xbrlLink ? new URL(xbrlLink, `${BASE_URL}/`).href : '',
      type: classifyType(title),
    });
  });

  return items;
}

/**
 * タイトルから開示種別を判定
 */
function classifyType(title) {
  if (title.includes('決算短信')) return 'earnings';
  if (title.includes('業績予想の修正')) return 'revision';
  return 'other';
}

module.exports = { fetchDisclosures };

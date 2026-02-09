const axios = require('axios');
const AdmZip = require('adm-zip');


// XBRL名 → 正規化キーのマッピング
// ※ 部分一致(name.includes)で判定するため、長い名前を先にチェックして誤マッチを防ぐ
// ※ 3会計基準（J-GAAP / IFRS / US-GAAP）対応
const FINANCIAL_NAME_MAP = [
  // ====== IFRS ======
  // 当期純利益（親会社帰属）
  { pattern: 'ProfitAttributableToOwnersOfParentIFRS', key: 'NetIncome', label: '当期純利益' },
  { pattern: 'NetIncomeIFRS', key: 'NetIncome', label: '当期純利益' },
  // 営業利益（OperatingProfitIFRS が ProfitIFRS を含むため先に判定）
  { pattern: 'OperatingIncomeIFRS', key: 'OperatingIncome', label: '営業利益' },
  { pattern: 'OperatingProfitIFRS', key: 'OperatingIncome', label: '営業利益' },
  { pattern: 'BusinessProfitIFRS', key: 'OperatingIncome', label: '事業利益' },
  // 税引前利益（IFRSには経常利益の概念がないため税引前利益で代替）
  { pattern: 'IncomeBeforeIncomeTaxesIFRS', key: 'OrdinaryIncome', label: '税引前利益' },
  { pattern: 'ProfitBeforeTaxIFRS', key: 'OrdinaryIncome', label: '税引前利益' },
  // 売上高・売上収益
  { pattern: 'NetSalesIFRS', key: 'NetSales', label: '売上高' },
  { pattern: 'RevenueIFRS', key: 'NetSales', label: '売上収益' },
  { pattern: 'SalesIFRS', key: 'NetSales', label: '売上高' },
  // 当期利益（親会社帰属でない全体利益、上記に該当しない場合のフォールバック）
  { pattern: 'ProfitIFRS', key: 'NetIncome', label: '当期利益' },

  // ====== US-GAAP ======
  // 当期純利益
  { pattern: 'ProfitAttributableToOwnersOfParentUSGAAP', key: 'NetIncome', label: '当期純利益' },
  { pattern: 'NetIncomeUSGAAP', key: 'NetIncome', label: '当期純利益' },
  // 営業利益
  { pattern: 'OperatingIncomeUSGAAP', key: 'OperatingIncome', label: '営業利益' },
  // 税引前利益
  { pattern: 'IncomeBeforeIncomeTaxesUSGAAP', key: 'OrdinaryIncome', label: '税引前当期純利益' },
  { pattern: 'ProfitBeforeTaxUSGAAP', key: 'OrdinaryIncome', label: '税引前利益' },
  // 売上高・営業収益
  { pattern: 'OperatingRevenuesUSGAAP', key: 'OperatingRevenues', label: '営業収益' },
  { pattern: 'NetSalesUSGAAP', key: 'NetSales', label: '売上高' },
  { pattern: 'RevenueUSGAAP', key: 'NetSales', label: '売上高' },
  { pattern: 'SalesUSGAAP', key: 'NetSales', label: '売上高' },

  // ====== J-GAAP ======
  // 当期純利益（連結は ProfitAttributable…、単体は NetIncome が使われる）
  { pattern: 'ProfitAttributableToOwnersOfParent', key: 'NetIncome', label: '当期純利益' },
  // 売上高・営業収益・経常収益（長い名前を先にチェック）
  { pattern: 'NetSalesAndOperatingRevenue', key: 'NetSales', label: '売上高' },
  { pattern: 'OperatingRevenues', key: 'OperatingRevenues', label: '営業収益' },
  { pattern: 'OrdinaryRevenues', key: 'OperatingRevenues', label: '経常収益' },
  { pattern: 'NetSales', key: 'NetSales', label: '売上高' },
  // 営業利益
  { pattern: 'OperatingIncome', key: 'OperatingIncome', label: '営業利益' },
  // 経常利益
  { pattern: 'OrdinaryIncome', key: 'OrdinaryIncome', label: '経常利益' },
  // 当期純利益（単体用、最も短いため最後）
  { pattern: 'NetIncome', key: 'NetIncome', label: '当期純利益' },
];

// contextRefで連結/単体・実績/予想を判別するパターン
// (?!Quarter) で四半期単独を除外し、YTD累計・通期・AccumulatedQ*にマッチさせる
// (?<!Non) で NonConsolidatedMember が ConsolidatedMember パターンに誤マッチするのを防止
const CONTEXT_PATTERNS = {
  consolidatedResult: /Current(?!Quarter).*Duration.*(?<!Non)ConsolidatedMember.*ResultMember/,
  nonConsolidatedResult: /Current(?!Quarter).*Duration.*NonConsolidatedMember.*ResultMember/,
  consolidatedForecast: /Current(?!Quarter).*Duration.*(?<!Non)ConsolidatedMember.*ForecastMember/,
  nonConsolidatedForecast: /Current(?!Quarter).*Duration.*NonConsolidatedMember.*ForecastMember/,
  // 修正報: 修正前/修正後
  previousForecast: /Current(?!Quarter).*Duration.*(?<!Non)ConsolidatedMember.*PreviousMember/,
  revisedForecast: /Current(?!Quarter).*Duration.*(?<!Non)ConsolidatedMember.*CurrentMember/,
  previousForecastNonCon: /Current(?!Quarter).*Duration.*NonConsolidatedMember.*PreviousMember/,
  revisedForecastNonCon: /Current(?!Quarter).*Duration.*NonConsolidatedMember.*CurrentMember/,
};

/**
 * XBRLのZIPをダウンロードして解析
 * @param {string} url - XBRLのZIP URL
 * @param {string} type - 'earnings' or 'revision'
 * @returns {Promise<object>} 解析結果
 */
async function parseXbrl(url, type) {
  if (!url) return null;

  try {
    // ZIPダウンロード
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });

    const zip = new AdmZip(Buffer.from(res.data));
    const entries = zip.getEntries();

    // Summaryディレクトリ内の.htmファイルを検索
    const summaryEntry = entries.find(
      (e) =>
        /summary/i.test(e.entryName) &&
        /\.htm[l]?$/i.test(e.entryName) &&
        !e.isDirectory
    );

    // Summaryが見つからない場合、ルートの.htmファイルを検索
    const targetEntry =
      summaryEntry ||
      entries.find(
        (e) => /\.htm[l]?$/i.test(e.entryName) && !e.isDirectory
      );

    if (!targetEntry) return null;

    const htmlContent = targetEntry.getData().toString('utf8');
    return extractFinancialData(htmlContent, type);
  } catch (err) {
    console.error(`XBRL解析エラー: ${url}`, err.message);
    return null;
  }
}

/**
 * インラインXBRLからix:nonfractionタグの数値データを取得
 */
function extractFinancialData(html, type) {
  // 自己閉じタグを先に除去（xsi:nil="true" />等、値を持たないタグが
  // 次の閉じタグまでの全HTMLを飲み込んでゴミデータを生成するのを防ぐ）
  const cleanedHtml = html.replace(/<ix:nonfraction\b[^>]+\/>/gi, '');

  const nonfractionRegex =
    /<ix:nonfraction\s+([^>]*)>([\s\S]*?)<\/ix:nonfraction>/gi;
  const results = [];
  let match;

  while ((match = nonfractionRegex.exec(cleanedHtml)) !== null) {
    const attrs = parseAttributes(match[1]);
    // ix:exclude等の内部HTMLタグを除去してから数値を取得
    const rawValue = match[2].replace(/<[^>]*>/g, '').replace(/,/g, '').replace(/\s/g, '').trim();

    const name = attrs.name || '';
    const contextRef = attrs.contextref || attrs.contextRef || '';
    const sign = attrs.sign || '';
    const scale = parseInt(attrs.scale || '0', 10);
    const decimals = attrs.decimals || '';

    // 変化率・比率・1株当たりを除外
    const localName = name.includes(':') ? name.split(':').pop() : name;
    if (/^(ChangeIn|ChangesIn|AmountChange)|Ratio|PerShare|BasicEarnings|DilutedEarnings|Comprehensive/i.test(localName)) continue;

    // 財務指標に該当するかチェック（長い名前から順にマッチ）
    const matched = FINANCIAL_NAME_MAP.find((item) => name.includes(item.pattern));
    if (!matched) continue;

    let value = parseFloat(rawValue);
    if (isNaN(value)) continue;

    // sign="-" の場合は負の値
    if (sign === '-') value = -value;

    // scaleに応じてスケーリング（通常は単位: 百万円）
    if (scale !== 0) {
      value = value * Math.pow(10, scale);
    }

    results.push({
      name: matched.key,
      label: matched.label,
      value,
      contextRef,
      scale,
      decimals,
    });
  }

  if (type === 'earnings') {
    return formatEarningsData(results);
  } else if (type === 'revision') {
    return formatRevisionData(results);
  }

  return { raw: results };
}

/**
 * 決算短信の実績データを整形
 */
function formatEarningsData(results) {
  const data = {
    consolidated: {},
    nonConsolidated: {},
    isConsolidated: false,
  };

  for (const item of results) {
    const ctx = item.contextRef;

    // 連結実績
    if (CONTEXT_PATTERNS.consolidatedResult.test(ctx)) {
      data.consolidated[item.name] = {
        label: item.label,
        value: item.value,
      };
      data.isConsolidated = true;
    }

    // 単体実績
    if (CONTEXT_PATTERNS.nonConsolidatedResult.test(ctx)) {
      data.nonConsolidated[item.name] = {
        label: item.label,
        value: item.value,
      };
    }
  }

  // 主要データ（連結優先、なければ単体）
  const primary = data.isConsolidated
    ? data.consolidated
    : data.nonConsolidated;

  return {
    type: 'earnings',
    scope: data.isConsolidated ? '連結' : '単体',
    netSales: primary.NetSales || primary.OperatingRevenues || null,
    operatingIncome: primary.OperatingIncome || null,
    ordinaryIncome: primary.OrdinaryIncome || null,
    netIncome: primary.NetIncome || null,
    consolidated: data.consolidated,
    nonConsolidated: data.nonConsolidated,
  };
}

/**
 * 業績予想修正データを整形し、上方/下方を判定
 */
function formatRevisionData(results) {
  const data = {
    previous: {},
    revised: {},
    isConsolidated: false,
  };

  for (const item of results) {
    const ctx = item.contextRef;

    // 修正前（連結）
    if (CONTEXT_PATTERNS.previousForecast.test(ctx)) {
      data.previous[item.name] = {
        label: item.label,
        value: item.value,
      };
      data.isConsolidated = true;
    }

    // 修正後（連結）
    if (CONTEXT_PATTERNS.revisedForecast.test(ctx)) {
      data.revised[item.name] = {
        label: item.label,
        value: item.value,
      };
      data.isConsolidated = true;
    }

    // 修正前（単体）
    if (CONTEXT_PATTERNS.previousForecastNonCon.test(ctx)) {
      if (!data.isConsolidated) {
        data.previous[item.name] = {
          label: item.label,
          value: item.value,
        };
      }
    }

    // 修正後（単体）
    if (CONTEXT_PATTERNS.revisedForecastNonCon.test(ctx)) {
      if (!data.isConsolidated) {
        data.revised[item.name] = {
          label: item.label,
          value: item.value,
        };
      }
    }
  }

  // 上方/下方判定（営業利益 or 経常利益 or 最終利益で判定）
  const direction = judgeDirection(data.previous, data.revised);

  return {
    type: 'revision',
    scope: data.isConsolidated ? '連結' : '単体',
    direction,
    previous: {
      netSales: data.previous.NetSales || data.previous.OperatingRevenues || null,
      operatingIncome: data.previous.OperatingIncome || null,
      ordinaryIncome: data.previous.OrdinaryIncome || null,
      netIncome: data.previous.NetIncome || null,
    },
    revised: {
      netSales: data.revised.NetSales || data.revised.OperatingRevenues || null,
      operatingIncome: data.revised.OperatingIncome || null,
      ordinaryIncome: data.revised.OrdinaryIncome || null,
      netIncome: data.revised.NetIncome || null,
    },
  };
}

/**
 * 修正前/修正後を比較し上方/下方を判定
 */
function judgeDirection(previous, revised) {
  // 判定の優先順位: 経常利益 > 営業利益 > 最終利益
  const keys = ['OrdinaryIncome', 'OperatingIncome', 'NetIncome'];

  for (const key of keys) {
    if (previous[key] && revised[key]) {
      const prev = previous[key].value;
      const rev = revised[key].value;
      if (rev > prev) return 'up';
      if (rev < prev) return 'down';
    }
  }

  // 売上高で判定
  const salesKeys = ['NetSales', 'OperatingRevenues'];
  for (const key of salesKeys) {
    if (previous[key] && revised[key]) {
      const prev = previous[key].value;
      const rev = revised[key].value;
      if (rev > prev) return 'up';
      if (rev < prev) return 'down';
    }
  }

  return 'unchanged';
}

/**
 * HTML属性文字列をパース
 */
function parseAttributes(attrString) {
  const attrs = {};
  const regex = /(\w[\w:-]*)=["']([^"']*?)["']/g;
  let m;
  while ((m = regex.exec(attrString)) !== null) {
    attrs[m[1].toLowerCase()] = m[2];
  }
  return attrs;
}

/**
 * 決算短信XBRLから通期予想（ForecastMember）を抽出し、修正報フォーマットで返す
 * 修正報にXBRLがない場合のフォールバック用
 */
async function parseForecastFromEarnings(url) {
  if (!url) return null;

  try {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });

    const zip = new AdmZip(Buffer.from(res.data));
    const entries = zip.getEntries();

    const summaryEntry = entries.find(
      (e) =>
        /summary/i.test(e.entryName) &&
        /\.htm[l]?$/i.test(e.entryName) &&
        !e.isDirectory
    );
    const targetEntry =
      summaryEntry ||
      entries.find(
        (e) => /\.htm[l]?$/i.test(e.entryName) && !e.isDirectory
      );

    if (!targetEntry) return null;

    const htmlContent = targetEntry.getData().toString('utf8');
    const cleanedHtml = htmlContent.replace(/<ix:nonfraction\b[^>]+\/>/gi, '');
    const nonfractionRegex =
      /<ix:nonfraction\s+([^>]*)>([\s\S]*?)<\/ix:nonfraction>/gi;
    const forecast = { consolidated: {}, nonConsolidated: {}, isConsolidated: false };
    let match;

    while ((match = nonfractionRegex.exec(cleanedHtml)) !== null) {
      const attrs = parseAttributes(match[1]);
      const rawValue = match[2].replace(/<[^>]*>/g, '').replace(/,/g, '').replace(/\s/g, '').trim();
      const name = attrs.name || '';
      const contextRef = attrs.contextref || attrs.contextRef || '';
      const sign = attrs.sign || '';
      const scale = parseInt(attrs.scale || '0', 10);

      const localName = name.includes(':') ? name.split(':').pop() : name;
      if (/^(ChangeIn|ChangesIn|AmountChange)|Ratio|PerShare|BasicEarnings|DilutedEarnings|Comprehensive/i.test(localName)) continue;

      const matched = FINANCIAL_NAME_MAP.find((item) => name.includes(item.pattern));
      if (!matched) continue;

      let value = parseFloat(rawValue);
      if (isNaN(value)) continue;
      if (sign === '-') value = -value;
      if (scale !== 0) value = value * Math.pow(10, scale);

      // 連結予想
      if (CONTEXT_PATTERNS.consolidatedForecast.test(contextRef)) {
        forecast.consolidated[matched.key] = { label: matched.label, value };
        forecast.isConsolidated = true;
      }
      // 単体予想
      if (CONTEXT_PATTERNS.nonConsolidatedForecast.test(contextRef)) {
        forecast.nonConsolidated[matched.key] = { label: matched.label, value };
      }
    }

    const primary = forecast.isConsolidated
      ? forecast.consolidated
      : forecast.nonConsolidated;

    if (Object.keys(primary).length === 0) return null;

    return {
      type: 'revision',
      scope: forecast.isConsolidated ? '連結' : '単体',
      direction: 'unchanged',
      forecastOnly: true,
      previous: {
        netSales: null,
        operatingIncome: null,
        ordinaryIncome: null,
        netIncome: null,
      },
      revised: {
        netSales: primary.NetSales || primary.OperatingRevenues || null,
        operatingIncome: primary.OperatingIncome || null,
        ordinaryIncome: primary.OrdinaryIncome || null,
        netIncome: primary.NetIncome || null,
      },
    };
  } catch (err) {
    console.error(`予想値抽出エラー: ${url}`, err.message);
    return null;
  }
}

module.exports = { parseXbrl, parseForecastFromEarnings };

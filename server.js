const express = require('express');
const path = require('path');
const { fetchDisclosures } = require('./lib/scraper');
const { parseXbrl, parseForecastFromEarnings } = require('./lib/xbrl-parser');

const expressApp = express();
const PORT = process.env.PORT || 3000;

// 静的ファイル配信
expressApp.use(express.static(path.join(__dirname, 'public')));

// APIレスポンスのキャッシュ無効化（Electronブラウザキャッシュ対策）
expressApp.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');
  next();
});

// 解析結果キャッシュ（メモリ内、日付ごと）
const cache = new Map();
const CACHE_TTL = 10 * 60 * 1000; // 10分

/**
 * GET /api/disclosures?date=yyyymmdd
 * 指定日の決算短信・業績予想修正一覧を取得
 */
expressApp.get('/api/disclosures', async (req, res) => {
  const { date } = req.query;

  if (!date || !/^\d{8}$/.test(date)) {
    return res.status(400).json({ error: '日付はyyyymmdd形式で指定してください' });
  }

  try {
    // キャッシュチェック
    const cacheKey = `disclosures_${date}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      return res.json(cached.data);
    }

    // スクレイピング
    const disclosures = await fetchDisclosures(date);

    // XBRL並列ダウンロード・解析（同時接続数制限あり）
    const CONCURRENCY = 5;
    const results = [];

    for (let i = 0; i < disclosures.length; i += CONCURRENCY) {
      const batch = disclosures.slice(i, i + CONCURRENCY);
      const batchResults = await Promise.all(
        batch.map(async (item) => {
          if (!item.xbrlUrl) return { ...item, financialData: null };

          const financialData = await parseXbrl(item.xbrlUrl, item.type);

          // 業績修正の場合、方向を更新
          if (financialData && financialData.type === 'revision') {
            item.direction = financialData.direction;
          }

          return { ...item, financialData };
        })
      );
      results.push(...batchResults);
    }

    // 修正報でXBRLがない場合、同日の同社決算短信XBRLから予想値を取得
    const revisionsNoData = results.filter(
      (r) => r.type === 'revision' && !r.financialData
    );
    if (revisionsNoData.length > 0) {
      // 企業コード → 決算短信XBRLのマップを構築
      const earningsXbrlMap = new Map();
      for (const item of results) {
        if (item.type === 'earnings' && item.xbrlUrl) {
          earningsXbrlMap.set(item.code, item.xbrlUrl);
        }
      }

      // フォールバック: 決算短信XBRLから予想値を取得
      for (let i = 0; i < revisionsNoData.length; i += CONCURRENCY) {
        const batch = revisionsNoData.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async (revItem) => {
            const earningsUrl = earningsXbrlMap.get(revItem.code);
            if (!earningsUrl) return;

            const forecastData = await parseForecastFromEarnings(earningsUrl);
            if (forecastData) {
              revItem.financialData = forecastData;
            }
          })
        );
      }
    }

    const responseData = {
      date,
      count: results.length,
      disclosures: results,
    };

    // キャッシュ保存
    cache.set(cacheKey, { data: responseData, timestamp: Date.now() });

    res.json(responseData);
  } catch (err) {
    console.error('開示情報取得エラー:', err);
    res.status(500).json({ error: '開示情報の取得に失敗しました', detail: err.message });
  }
});

/**
 * GET /api/disclosure/:id/detail
 * 個別開示の詳細データを取得（キャッシュから取得）
 */
expressApp.get('/api/disclosure/:id/detail', async (req, res) => {
  const { id } = req.params;

  // キャッシュ内の全データから該当IDを検索
  for (const [, cached] of cache) {
    if (!cached.data || !cached.data.disclosures) continue;
    const item = cached.data.disclosures.find((d) => d.id === id);
    if (item) {
      return res.json(item);
    }
  }

  res.status(404).json({ error: '該当する開示情報が見つかりません' });
});

// Electronから呼ばれる場合はstartServer()で起動、直接実行時は自動起動
function startServer() {
  return new Promise((resolve) => {
    const server = expressApp.listen(PORT, () => {
      console.log(`TDNETビューア起動: http://localhost:${PORT}`);
      resolve(server);
    });
  });
}

// 直接実行時（node server.js）
if (require.main === module) {
  startServer();
}

module.exports = { startServer, PORT };

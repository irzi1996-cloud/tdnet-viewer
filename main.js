const { app, BrowserWindow, session } = require('electron');
const { startServer, PORT } = require('./server');

let mainWindow;

async function createWindow() {
  // 起動時にブラウザキャッシュをクリア（古いAPIレスポンスを排除）
  await session.defaultSession.clearCache();

  await startServer();

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'TDNET 決算・業績修正ビューア',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.loadURL(`http://localhost:${PORT}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  app.quit();
});

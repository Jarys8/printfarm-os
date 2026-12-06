'use strict';

const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');
const { createBridge } = require('./orca-bridge.cjs');
const { scanLan, probePrinter } = require('./lan-scan.cjs');

const isDev = !app.isPackaged;

let mainWindow = null;
let bridge = null;
const pendingJobs = [];

/** The renderer owns all farm data, so jobs wait for it to finish loading. */
function deliverJob(job) {
  const win = mainWindow;
  if (!win || win.isDestroyed() || win.webContents.isLoading()) {
    pendingJobs.push(job);
    return;
  }
  win.webContents.send('printfarm:bridge:job', job);
}

function flushPendingJobs() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) return;
  const jobs = pendingJobs.splice(0, pendingJobs.length);
  for (const job of jobs) mainWindow.webContents.send('printfarm:bridge:job', job);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 360,
    minHeight: 640,
    backgroundColor: '#09090B',
    title: 'PrintFarm OS',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.webContents.on('did-finish-load', flushPendingJobs);
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev) win.webContents.openDevTools({ mode: 'detach' });
}

app.whenReady().then(() => {
  bridge = createBridge({ onJob: deliverJob });
  bridge.start();

  ipcMain.handle('printfarm:bridge:status', () => bridge.status());
  ipcMain.handle('printfarm:bridge:reveal', () => bridge.reveal());

  ipcMain.handle('printfarm:net:scan', async () => {
    try {
      return await scanLan({});
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Network scan failed',
        scannedAt: new Date().toISOString(),
        durationMs: 0,
        networks: [],
        printers: [],
      };
    }
  });

  ipcMain.handle('printfarm:net:probe', async (_event, input) => {
    try {
      return await probePrinter(typeof input === 'string' ? input : '');
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Probe failed' };
    }
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  if (bridge) bridge.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

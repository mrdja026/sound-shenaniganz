const { app, BrowserWindow, dialog, session } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { startServer, stopProcessors } = require('./server.cjs')

let server
let origin

async function openWindow() {
  const window = new BrowserWindow({ width: 1440, height: 900, minWidth: 800, minHeight: 600,
    show: process.env.SHENANIGANZ_DESKTOP_TEST !== '1',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault()
  })
  await window.loadURL(origin)
}

app.whenReady().then(async () => {
  const processorDir = app.isPackaged ? path.join(process.resourcesPath, 'processor') : path.resolve('media/desktop-build/processor')
  const ffmpegDir = app.isPackaged ? path.join(process.resourcesPath, 'ffmpeg') : path.resolve('media/desktop-ffmpeg')
  const data = app.getPath('userData')
  fs.mkdirSync(path.join(data, 'numba-cache'), { recursive: true })
  const modelDir = path.join(data, 'media')
  const modelName = '5c90dfd2-34c22ccb.th'
  const modelSource = app.isPackaged ? path.join(process.resourcesPath, modelName) : path.resolve('media', modelName)
  fs.mkdirSync(modelDir, { recursive: true })
  if (!fs.existsSync(path.join(modelDir, modelName)) && fs.existsSync(modelSource))
    fs.copyFileSync(modelSource, path.join(modelDir, modelName))
  process.chdir(data)
  process.env.SHENANIGANZ_PROCESSOR = path.join(processorDir, process.platform === 'win32' ? 'processor.exe' : 'processor')
  process.env.NUMBA_CACHE_DIR = path.join(data, 'numba-cache')
  process.env.PATH = ffmpegDir + path.delimiter + process.env.PATH
  const libraryRoot = process.env.SHENANIGANZ_DESKTOP_TEST === '1' && process.env.SHENANIGANZ_LIBRARY_TEST_ROOT
    ? process.env.SHENANIGANZ_LIBRARY_TEST_ROOT : app.isPackaged
      ? path.join(app.getPath('documents'), 'Sound Shenaniganz', 'library') : path.join(app.getAppPath(), 'library')
  const local = await startServer(path.join(app.getAppPath(), 'app', 'dist'), libraryRoot)
  server = local.server
  origin = local.url
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestOrigin) => permission === 'fileSystem' && requestOrigin === origin)
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(permission === 'fileSystem' && contents.getURL().startsWith(origin + '/')))
  await openWindow()
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) void openWindow() })
}).catch(error => { dialog.showErrorBox('Could not start Sound Shenaniganz', String(error)); app.quit() })

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', () => { stopProcessors(); server?.close() })

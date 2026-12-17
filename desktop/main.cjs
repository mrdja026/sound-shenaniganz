const { app, BrowserWindow, dialog, session, shell, Menu } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { startServer, stopProcessors } = require('./server.cjs')

let server
let origin
let quitting = false

async function openWindow() {
  const window = new BrowserWindow({ width: 1440, height: 900, minWidth: 1100, minHeight: 640,
    show: process.env.SHENANIGANZ_DESKTOP_TEST !== '1', backgroundColor: '#0b0b0c',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } })
  let closing = false
  let closingPending = false
  let unloadApproved = false
  window.on('close', event => {
    if (closing) return
    event.preventDefault()
    if (closingPending) return
    closingPending = true
    void (async () => {
      let saved = false
      try { saved = await window.webContents.executeJavaScript('window.saveWorkspaceBeforeClose ? window.saveWorkspaceBeforeClose() : false') } catch {}
      if (saved !== true) {
        const choice = dialog.showMessageBoxSync(window, { type: 'warning', buttons: ['Stay', 'Leave'], defaultId: 0, cancelId: 0,
          title: saved === 'busy' ? 'Not finished yet' : 'Unsaved workspace',
          message: saved === 'busy' ? 'A song is still being added or saved. Leave anyway?' : 'The workspace could not be saved. Leave anyway?' })
        if (choice !== 1) { closingPending = false; quitting = false; return }
      }
      unloadApproved = true
      closing = true
      // Preventing the close event above also cancelled the quit, so request it again.
      if (quitting) app.quit()
      else window.close()
    })()
  })
  window.webContents.on('will-prevent-unload', event => {
    if (unloadApproved) { event.preventDefault(); return }
    const choice = dialog.showMessageBoxSync(window, { type: 'warning', buttons: ['Stay', 'Leave'],
      defaultId: 0, cancelId: 0, title: 'Unsaved workspace', message: 'Your workspace has unsaved changes. Leave anyway?' })
    if (choice === 1) event.preventDefault()
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault()
  })
  // The studio is the main screen. The original one stays available for its own tests.
  await window.loadURL(origin + (process.env.SHENANIGANZ_CLASSIC === '1' ? '/' : '/studio.html'))
}

// The Edit menu works on the mix. In a text field it does what it always does.
function setMenu() {
  const edit = (label, name, accelerator) => ({ label, accelerator, id: 'edit-' + name, click: async (_item, window) => {
    const page = window?.webContents
    if (!page) return
    const done = await page.executeJavaScript(`window.studioEdit ? window.studioEdit('${name}') : false`).catch(() => false)
    if (!done) page[name]()
  } })
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []), { role: 'fileMenu' },
    { label: 'Edit', submenu: [edit('Undo', 'undo', 'CmdOrCtrl+Z'), edit('Redo', 'redo', 'Shift+CmdOrCtrl+Z'), { type: 'separator' },
      edit('Cut', 'cut', 'CmdOrCtrl+X'), edit('Copy', 'copy', 'CmdOrCtrl+C'), edit('Paste', 'paste', 'CmdOrCtrl+V'), { type: 'separator' }, { role: 'selectAll' }] },
    { role: 'viewMenu' }, { role: 'windowMenu' },
  ]))
}
app.whenReady().then(async () => {
  setMenu()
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
  process.env.SHENANIGANZ_STRETCH = path.join(app.isPackaged ? path.join(process.resourcesPath, 'stretch') : path.resolve('media/desktop-build/stretch'), process.platform === 'win32' ? 'shenaniganz-stretch.exe' : 'shenaniganz-stretch')
  process.chdir(data)
  process.env.SHENANIGANZ_PROCESSOR = path.join(processorDir, process.platform === 'win32' ? 'processor.exe' : 'processor')
  process.env.NUMBA_CACHE_DIR = path.join(data, 'numba-cache')
  process.env.PATH = ffmpegDir + path.delimiter + process.env.PATH
  const libraryRoot = process.env.SHENANIGANZ_DESKTOP_TEST === '1' && process.env.SHENANIGANZ_LIBRARY_TEST_ROOT
    ? process.env.SHENANIGANZ_LIBRARY_TEST_ROOT : app.isPackaged
      ? path.join(app.getPath('documents'), 'Sound Shenaniganz', 'library') : path.join(app.getAppPath(), 'library')
  const local = await startServer(path.join(app.getAppPath(), 'app', 'dist'), libraryRoot, item => shell.trashItem(item))
  server = local.server
  origin = local.url
  // Electron gives the origin with a slash at the end, so it cannot be compared as plain text.
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestOrigin) => permission === 'fileSystem' && URL.canParse(requestOrigin) && new URL(requestOrigin).origin === origin)
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(permission === 'fileSystem' && contents.getURL().startsWith(origin + '/')))
  await openWindow()
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) void openWindow() })
}).catch(error => { dialog.showErrorBox('Could not start Sound Shenaniganz', String(error)); app.quit() })

app.on('before-quit', () => { quitting = true })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('will-quit', () => { stopProcessors(); server?.close() })

const squirrelEvents = require('./squirrelEvents');
 
if (squirrelEvents()) {
return;
}
 
const { app, BrowserWindow, session, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const express = require('express');
const path = require('path');
const http = require('http');
 
let mainWindow;
let server;
const PORT = 3000;
 
/*
|--------------------------------------------------------------------------
| AUTO UPDATER
|--------------------------------------------------------------------------
*/
 
function initializeAutoUpdater() {
 
autoUpdater.checkForUpdatesAndNotify();
 
autoUpdater.on('checking-for-update', () => {
console.log('🔍 Recherche de mises à jour...');
});
 
autoUpdater.on('update-available', (info) => {
console.log(`✅ Mise à jour disponible : ${info.version}`);
});
 
autoUpdater.on('update-not-available', () => {
console.log('✅ Application à jour');
});
 
autoUpdater.on('download-progress', (progressObj) => {
console.log(
`📦 Téléchargement : ${Math.round(progressObj.percent)}%`
);
});
 
autoUpdater.on('update-downloaded', async () => {
 
const result = await dialog.showMessageBox({
type: 'info',
buttons: ['Redémarrer maintenant'],
defaultId: 0,
title: 'Mise à jour disponible',
message:
'La nouvelle version a été téléchargée. L’application va redémarrer pour terminer l’installation.'
});
 
if (result.response === 0) {
autoUpdater.quitAndInstall();
}
});
 
autoUpdater.on('error', (err) => {
console.error('❌ Erreur de mise à jour :', err);
});
}
 
/*
|--------------------------------------------------------------------------
| SERVEUR LOCAL
|--------------------------------------------------------------------------
*/
 
function startLocalServer() {
 
const expressApp = express();
 
expressApp.use(express.static(__dirname));
 
server = http.createServer(expressApp);
 
server.listen(PORT, () => {
console.log(`Serveur local démarré sur http://localhost:${PORT}`);
createWindow();
});
}
 
/*
|--------------------------------------------------------------------------
| FENÊTRE PRINCIPALE
|--------------------------------------------------------------------------
*/
 
function createWindow() {
 
mainWindow = new BrowserWindow({
width: 1400,
height: 900,
title: 'Backroom by FMR',
icon: path.join(__dirname, 'Logo-FMR.png'),
 
webPreferences: {
nodeIntegration: false,
contextIsolation: true,
webSecurity: false
},
 
autoHideMenuBar: true
});
 
/*
|--------------------------------------------------------------------------
| USER AGENT GOOGLE LOGIN
|--------------------------------------------------------------------------
*/
 
const userAgent = mainWindow.webContents.getUserAgent();
 
mainWindow.webContents.setUserAgent(
userAgent.replace(/Electron\/[0-9.]+\s/, '')
);
 
/*
|--------------------------------------------------------------------------
| GOOGLE DRIVE / IMAGES
|--------------------------------------------------------------------------
*/
 
const googleFilter = {
urls: [
'*://drive.google.com/*',
'*://docs.google.com/*',
'*://*.googleusercontent.com/*'
]
};
 
session.defaultSession.webRequest.onBeforeSendHeaders(
googleFilter,
(details, callback) => {
 
const { requestHeaders } = details;
 
delete requestHeaders['Referer'];
delete requestHeaders['Origin'];
 
callback({ requestHeaders });
}
);
 
session.defaultSession.webRequest.onHeadersReceived(
googleFilter,
(details, callback) => {
 
const responseHeaders = details.responseHeaders;
 
responseHeaders['Access-Control-Allow-Origin'] = ['*'];
 
delete responseHeaders['x-frame-options'];
delete responseHeaders['X-Frame-Options'];
delete responseHeaders['content-security-policy'];
delete responseHeaders['Content-Security-Policy'];
 
callback({
responseHeaders,
statusLine: details.statusLine
});
}
);
 
/*
|--------------------------------------------------------------------------
| HEADERS GLOBAUX
|--------------------------------------------------------------------------
*/
 
session.defaultSession.webRequest.onHeadersReceived(
(details, callback) => {
 
const url = details.url;
 
if (
url.includes('drive.google.com') ||
url.includes('googleusercontent.com')
) {
callback({
responseHeaders: details.responseHeaders
});
return;
}
 
callback({
responseHeaders: {
...details.responseHeaders,
 
'Cross-Origin-Opener-Policy': ['unsafe-none'],
'Cross-Origin-Embedder-Policy': ['unsafe-none'],
'Cross-Origin-Resource-Policy': ['cross-origin']
}
});
}
);
 
/*
|--------------------------------------------------------------------------
| CHARGEMENT APPLICATION
|--------------------------------------------------------------------------
*/
 
mainWindow.loadURL(`http://localhost:${PORT}/index.html`);
 
mainWindow.on('closed', () => {
mainWindow = null;
});
}
 
/*
|--------------------------------------------------------------------------
| APP READY
|--------------------------------------------------------------------------
*/
 
app.whenReady().then(() => {
 
initializeAutoUpdater();
startLocalServer();
 
app.on('activate', () => {
 
if (BrowserWindow.getAllWindows().length === 0) {
createWindow();
}
 
});
 
});
 
/*
|--------------------------------------------------------------------------
| FERMETURE
|--------------------------------------------------------------------------
*/
 
app.on('window-all-closed', () => {
 
if (process.platform !== 'darwin') {
app.quit();
}
 
});
 
app.on('before-quit', () => {
 
if (server) {
server.close();
}
 
});
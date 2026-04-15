const { app, BrowserWindow, ipcMain, Tray, Menu } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const RcloneConfigPath = path.join(app.getPath('userData'), 'rclone.conf');
const AppStatePath = path.join(app.getPath('userData'), 'app-state.json');
const RcloneLogPath = path.join(app.getPath('userData'), 'rclone.log');

// RCLONE_EXE_PATH wird bedingt gesetzt:
// Wenn die Anwendung gepackt ist (also in der .exe), liegt rclone.exe im Ressourcenverzeichnis im 'bin'-Unterordner.
// Im Entwicklungsmodus (wenn Sie 'npm start' ausführen), wird der direkte Pfad im Projektverzeichnis verwendet.
let RCLONE_EXE_PATH;
if (app.isPackaged) {
  // Pfad innerhalb des gepackten Electron-Builds, unter dem der extraResource liegt
  RCLONE_EXE_PATH = path.join(process.resourcesPath, 'bin', 'rclone.exe');
} else {
  // Direkter Pfad im Entwicklungsmodus (relativ zum aktuellen __dirname)
  RCLONE_EXE_PATH = path.join(__dirname, 'bin', 'rclone.exe'); // WICHTIG: Stellen Sie sicher, dass 'rclone.exe' in './bin/' liegt
}

let mainWindow;
let tray;
let currentMountConfigurations = []; // Speichert die geladenen Mount-Konfigurationen
let currentRcloneRemoteName = 's3'; // Der Remote-Name ist statisch 's3'

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 800,
    height: 700,
    show: false, // Fenster initial ausblenden
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  // Blendet die Menüleiste des Fensters komplett aus
  mainWindow.setMenuBarVisibility(false);

  mainWindow.loadFile('index.html');

  // Wenn das Fenster geschlossen wird, verstecken wir es nur, anstatt die App zu beenden
  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault(); // Standardverhalten verhindern
      mainWindow.hide();      // Fenster verstecken
    }
    return false; // Verhindert das Schließen des Fensters
  });

  // IPC-Handler zum Laden der Rclone-Konfiguration (S3-Zugangsdaten)
  ipcMain.handle('load-rclone-config', async () => {
    if (!fs.existsSync(RcloneConfigPath)) {
      console.log('Rclone Konfigurationsdatei nicht gefunden. Starte mit leeren Feldern.');
      return null;
    }

    try {
      const configContent = fs.readFileSync(RcloneConfigPath, 'utf8');
      const config = {};
      
      // Versuche, den Remote-Namen aus der Konfigurationsdatei zu extrahieren
      const remoteNameMatch = configContent.match(/\[(.*?)\]\n\s*type\s*=\s*s3/);
      if (remoteNameMatch && remoteNameMatch[1]) {
        config.remoteName = remoteNameMatch[1].trim();
      } else {
        console.warn('Kein S3 Remote Name in rclone.conf gefunden.');
      }

      // Parsen der einzelnen Konfigurationszeilen
      const lines = configContent.split('\n');
      for (const line of lines) {
        const trimmedLine = line.trim();
        if (trimmedLine.includes('=')) {
          const [key, value] = trimmedLine.split('=', 2).map(s => s.trim());
          if (key === 'provider') config.provider = value;
          if (key === 'access_key_id') config.accessKeyId = value;
          if (key === 'secret_access_key') config.secretAccessKey = value;
          if (key === 'endpoint') config.endpoint = value;
        }
      }
      console.log('Rclone Konfiguration erfolgreich geladen.');
      return config;
    } catch (error) {
      console.error('Fehler beim Laden oder Parsen der Rclone Konfiguration:', error);
      throw new Error(`Fehler beim Laden der Konfiguration: ${error.message}`);
    }
  });

  // IPC-Handler zum Speichern des Anwendungsstatus (Mount-Konfigurationen)
  ipcMain.handle('save-app-state', async (event, appState) => {
    try {
      fs.writeFileSync(AppStatePath, JSON.stringify(appState, null, 2));
      console.log('Anwendungsstatus erfolgreich gespeichert unter:', AppStatePath);
      // Aktualisiere die lokalen Mount-Konfigurationen in main.js
      currentMountConfigurations = appState.mountConfigurations || [];
      updateTrayMenu(); // Tray-Menü aktualisieren, um Änderungen zu reflektieren
      return { success: true };
    } catch (error) {
      console.error('Fehler beim Speichern des Anwendungsstatus:', error);
      throw new Error(`Fehler beim Speichern des Anwendungsstatus: ${error.message}`);
    }
  });

  // IPC-Handler zum Laden des Anwendungsstatus
  ipcMain.handle('load-app-state', async () => {
    if (!fs.existsSync(AppStatePath)) {
      console.log('Anwendungsstatusdatei nicht gefunden. Starte mit Standardwerten.');
      return { rcloneRemoteName: currentRcloneRemoteName, mountConfigurations: [] };
    }
    try {
      const appStateContent = fs.readFileSync(AppStatePath, 'utf8');
      const appState = JSON.parse(appStateContent);
      console.log('Anwendungsstatus erfolgreich geladen.');
      currentMountConfigurations = appState.mountConfigurations || [];
      updateTrayMenu(); // Tray-Menü aktualisieren
      return { rcloneRemoteName: currentRcloneRemoteName, mountConfigurations: currentMountConfigurations };
    } catch (error) {
      console.error('Fehler beim Laden oder Parsen des Anwendungsstatus:', error);
      throw new Error(`Fehler beim Laden des Anwendungsstatus: ${error.message}`);
    }
  });

  // IPC-Handler zum Speichern der Rclone-Konfigurationsdatei
  ipcMain.handle('save-rclone-config', async (event, { remoteName, accessKeyId, secretAccessKey, endpoint, provider }) => {
    try {
      let configContent = `
[${remoteName}]
type = s3
`;
      // 'provider' nur hinzufügen, wenn es nicht AWS ist oder explizit AWS ist
      if (provider && provider !== 'AWS') {
          configContent += `provider = ${provider}\n`;
      } else if (provider === 'AWS') {
          configContent += `provider = AWS\n`;
      }

      configContent += `access_key_id = ${accessKeyId}\n`;
      configContent += `secret_access_key = ${secretAccessKey}\n`;
      
      // 'endpoint' nur hinzufügen, wenn es gesetzt ist
      if (endpoint) {
        configContent += `endpoint = ${endpoint}\n`;
      }

      fs.writeFileSync(RcloneConfigPath, configContent.trim());
      console.log('Rclone Konfiguration erfolgreich gespeichert unter:', RcloneConfigPath);
      return { success: true, message: 'Rclone Konfiguration erfolgreich gespeichert!' };
    } catch (error) {
      console.error('Fehler beim Speichern der Rclone Konfiguration:', error);
      throw new Error(`Fehler beim Speichern der Konfiguration: ${error.message}`);
    }
  });

  // IPC-Handler zum Mounten eines S3-Buckets
  ipcMain.handle('mount-s3', async (event, { bucketName, mountPath, remoteName }) => {
    return new Promise((resolve, reject) => {
      // Argumente für den Rclone-Mount-Befehl
      const rcloneArgs = [
        'mount',
        `${remoteName}:${bucketName}`,
        mountPath,
        '--config', RcloneConfigPath,
        '--vfs-cache-mode', 'full',
        '--allow-other',
        '--links',
        '--log-file', RcloneLogPath,
        '--log-level', 'DEBUG',
        '--volname', `${remoteName} ${bucketName}`, // Setzt den Anzeigenamen des gemounteten Laufwerks
      ];

      // '--daemon' nur für Nicht-Windows-Plattformen hinzufügen
      if (process.platform !== 'win32') {
        rcloneArgs.push('--daemon');
      }

      // Starten des Rclone-Prozesses
      const rcloneProcess = spawn(RCLONE_EXE_PATH, rcloneArgs);

      let output = '';
      let errorOutput = '';
      let resolved = false; // Flag, um sicherzustellen, dass das Promise nur einmal aufgelöst/abgelehnt wird

      // Timeout, um auf anfängliche Fehlerausgabe zu warten oder den Start als erfolgreich zu kennzeichnen
      const checkInitialOutput = setTimeout(() => {
          if (!resolved) {
              // Überprüfen, ob die Windows-spezifische "Service started"-Meldung ein Fehler ist
              const isWindowsServiceStartedMessage = process.platform === 'win32' && errorOutput.includes('The service rclone has been started.');

              if (errorOutput && !isWindowsServiceStartedMessage) {
                  resolved = true;
                  reject(new Error(`Fehler beim Starten des Mount-Prozesses: ${errorOutput}. Details finden Sie in der Protokolldatei: ${RcloneLogPath}`));
              } else {
                  console.log(`Mount-Prozess für ${bucketName} auf ${mountPath} erfolgreich gestartet.`);
                  resolved = true;
                  resolve({ success: true, message: 'S3-Bucket-Mount-Prozess erfolgreich gestartet!', output: output + errorOutput });
              }
          }
      }, 3000); // 3 Sekunden warten auf anfängliche Fehler oder die Windows-Startmeldung

      // Standardausgabe des Rclone-Prozesses
      rcloneProcess.stdout.on('data', (data) => {
        output += data.toString();
        console.log(`stdout: ${data}`);
      });

      // Fehlerausgabe des Rclone-Prozesses
      rcloneProcess.stderr.on('data', (data) => {
        errorOutput += data.toString();
        console.error(`stderr: ${data}`);
        
        // Wenn ein Fehler auftritt, der nicht die Windows-Startmeldung ist, sofort ablehnen
        const isWindowsServiceStartedMessage = process.platform === 'win32' && errorOutput.includes('The service rclone has been started.');
        if (!resolved && !isWindowsServiceStartedMessage) {
            clearTimeout(checkInitialOutput); // Timeout abbrechen
            resolved = true;
            reject(new Error(`Fehler beim Starten des Mount-Prozesses: ${errorOutput}. Details finden Sie in der Protokolldatei: ${RcloneLogPath}`));
        }
      });

      // Wenn der Rclone-Prozess beendet wird (relevant für Nicht-Daemon-Modus oder Fehler)
      rcloneProcess.on('close', (code) => {
        clearTimeout(checkInitialOutput); // Timeout abbrechen
        if (!resolved) {
          if (code !== 0) {
            resolved = true;
            reject(new Error(`Fehler beim Mounten (Exit Code: ${code}): ${errorOutput || 'Unbekannter Fehler'}. Details finden Sie in der Protokolldatei: ${RcloneLogPath}`));
          } else if (process.platform !== 'win32') {
              // Im Daemon-Modus auf Nicht-Windows-Systemen beendet sich der Prozess sofort nach erfolgreichem Start
              console.log(`Rclone-Prozess für ${bucketName} auf ${mountPath} erfolgreich beendet (Code 0, Daemon-Modus).`);
              resolved = true;
              resolve({ success: true, message: 'S3-Bucket erfolgreich gemountet!', output: output + errorOutput });
          }
        }
      });

      // Bei einem Fehler beim Starten des Prozesses selbst
      rcloneProcess.on('error', (err) => {
        clearTimeout(checkInitialOutput); // Timeout abbrechen
        if (!resolved) {
          resolved = true;
          reject(new Error(`Prozessfehler beim Mounten: ${err.message}. Stellen Sie sicher, dass Rclone unter dem Pfad "${RCLONE_EXE_PATH}" existiert und ausführbar ist. Details finden Sie in der Protokolldatei: ${RcloneLogPath}`));
        }
      });
    });
  });

  // IPC-Handler zum Unmounten eines S3-Buckets
  ipcMain.handle('unmount-s3', async (event, mountPath) => {
    return new Promise((resolve, reject) => {
      // Unmount-Befehl ist 'taskkill' für Windows, 'fusermount' für andere
      const unmountCommand = process.platform === 'win32' ? 'taskkill' : 'fusermount';
      // Argumente für den Unmount-Befehl
      const unmountArgs = process.platform === 'win32' ? ['/F', '/IM', 'rclone.exe'] : ['-uz', mountPath];

      // Für Windows taskkill explizit auf 'rclone.exe' abzielen
      if (process.platform === 'win32' && unmountCommand === 'taskkill') {
          unmountArgs[2] = 'rclone.exe';
      }

      // Starten des Unmount-Prozesses
      const unmountProcess = spawn(unmountCommand, unmountArgs);

      let output = '';
      let errorOutput = '';

      // Standardausgabe des Unmount-Prozesses
      unmountProcess.stdout.on('data', (data) => {
        output += data.toString();
        console.log(`Unmount stdout: ${data}`);
      });

      // Fehlerausgabe des Unmount-Prozesses
      unmountProcess.stderr.on('data', (data) => {
        errorOutput += data.toString();
        console.error(`Unmount stderr: ${data}`);
      });

      // Wenn der Unmount-Prozess beendet wird
      unmountProcess.on('close', (code) => {
        if (code === 0) {
          resolve({ success: true, message: 'S3-Bucket erfolgreich ungemountet!', output });
        } else {
          reject(new Error(`Fehler beim Unmounten (Exit Code: ${code}): ${errorOutput || 'Unbekannter Fehler'}.`));
        }
      });

      // Bei einem Fehler beim Starten des Unmount-Prozesses selbst
      unmountProcess.on('error', (err) => {
        reject(new Error(`Unmount-Prozessfehler: ${err.message}`));
      });
    });
  });
}

// Funktion zum Aktualisieren des Tray-Menüs
function updateTrayMenu() {
    const menuTemplate = [
        { label: 'Öffnen', click: () => {
            mainWindow.show(); // Zeigt das Hauptfenster an
          }
        },
        { type: 'separator' } // Trennlinie im Menü
    ];

    // Fügt Mount- und Unmount-Optionen für jede gespeicherte Konfiguration hinzu
    if (currentMountConfigurations.length > 0) {
        currentMountConfigurations.forEach(config => {
            menuTemplate.push({
                label: `${config.bucketName} (${config.mountPath})`,
                submenu: [
                    {
                        label: 'Mounten',
                        click: async () => {
                            try {
                                // Ruft den mount-s3 IPC-Handler auf
                                const result = await ipcMain.handle('mount-s3', null, { remoteName: currentRcloneRemoteName, bucketName: config.bucketName, mountPath: config.mountPath });
                                console.log(`Tray Mount Erfolg: ${result.message}`);
                                if (mainWindow && !mainWindow.isDestroyed()) {
                                    // Sendet eine Nachricht an das Renderer-Fenster
                                    mainWindow.webContents.send('tray-message', `Mount ${config.bucketName} erfolgreich über Tray gestartet.`);
                                }
                            } catch (error) {
                                console.error(`Tray Mount Fehler: ${error.message}`);
                                if (mainWindow && !mainWindow.isDestroyed()) {
                                    mainWindow.webContents.send('tray-message', `Fehler beim Mounten ${config.bucketName} über Tray: ${error.message}`);
                                }
                            }
                        }
                    },
                    {
                        label: 'Unmounten',
                        click: async () => {
                            try {
                                // Ruft den unmount-s3 IPC-Handler auf
                                const result = await ipcMain.handle('unmount-s3', null, config.mountPath);
                                console.log(`Tray Unmount Erfolg: ${result.message}`);
                                if (mainWindow && !mainWindow.isDestroyed()) {
                                    // Sendet eine Nachricht an das Renderer-Fenster
                                    mainWindow.webContents.send('tray-message', `Unmount ${config.bucketName} erfolgreich über Tray gestartet.`);
                                }
                            } catch (error) {
                                console.error(`Tray Unmount Fehler: ${error.message}`);
                                if (mainWindow && !mainWindow.isDestroyed()) {
                                    mainWindow.webContents.send('tray-message', `Fehler beim Unmounten ${config.bucketName} über Tray: ${error.message}`);
                                }
                            }
                        }
                    }
                ]
            });
        });
        menuTemplate.push({ type: 'separator' }); // Trennlinie nach den Mount-Optionen
    } else {
        menuTemplate.push({ label: 'Keine Mount-Konfigurationen', enabled: false });
        menuTemplate.push({ type: 'separator' });
    }

    menuTemplate.push({
        label: 'Beenden', click: () => {
            app.isQuitting = true; // Setzt das Flag, um das Fenster dauerhaft zu schließen
            app.quit();            // Beendet die Anwendung
        }
    });

    const contextMenu = Menu.buildFromTemplate(menuTemplate);
    if (tray) {
        tray.setContextMenu(contextMenu); // Aktualisiert das Kontextmenü des Tray-Icons
    }
}

// Wenn die Electron-App bereit ist
app.whenReady().then(async () => {
  createWindow(); // Erstellt das Hauptfenster

  // Erstellt das System-Tray-Icon
  tray = new Tray(path.join(__dirname, 'assets', 'icon.png')); // Pfad zum Icon anpassen
  tray.setToolTip('Rclone S3 Mount GUI'); // Tooltip für das Icon

  // Lade den Anwendungsstatus, um die Mount-Konfigurationen zu erhalten
  try {
      const appState = await ipcMain.handle('load-app-state');
      currentMountConfigurations = appState.mountConfigurations || [];
  } catch (error) {
      console.error('Fehler beim Laden des Anwendungsstatus beim Start:', error);
  }

  updateTrayMenu(); // Initiales Tray-Menü erstellen

  // Zeigt das Fenster an, wenn auf das Tray-Icon geklickt wird
  tray.on('click', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  // Einrichten des Autostarts der Anwendung mit Windows (optional, siehe frühere Diskussion)
  app.setLoginItemSettings({
    openAtLogin: true,
    path: app.getPath('exe'),
    args: [
      '--processStart', `"${path.basename(app.getPath('exe'))}"`,
      '--process-start-args', `"--hidden"` // Startet die App versteckt
    ]
  });
});

// Setzt ein Flag, wenn die Anwendung wirklich beendet wird (nicht nur minimiert)
app.on('before-quit', () => {
  app.isQuitting = true;
});

// Wenn alle Fenster geschlossen sind
app.on('window-all-closed', () => {
  // Auf macOS wird die Anwendung nicht beendet, wenn alle Fenster geschlossen sind (verbleibt im Dock)
  // oder wenn das Tray-Icon vorhanden ist.
  if (process.platform !== 'darwin' || (process.platform === 'darwin' && !tray)) {
    app.quit();
  }
});

// Wenn die Anwendung von Dock/Taskleiste (macOS) erneut aktiviert wird
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
    mainWindow.show();
  } else {
    mainWindow.show();
  }
});
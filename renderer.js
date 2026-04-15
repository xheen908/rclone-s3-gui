document.addEventListener('DOMContentLoaded', async () => {
    const saveConfigButton = document.getElementById('saveConfigButton');
    const addMountButton = document.getElementById('addMountButton');
    const mountConfigurationsList = document.getElementById('mountConfigurationsList');
    const messagesDiv = document.getElementById('messages');

    const providerSelect = document.getElementById('provider');
    const accessKeyIdInput = document.getElementById('accessKeyId');
    const secretAccessKeyInput = document.getElementById('secretAccessKey');
    const endpointInput = document.getElementById('endpoint');

    const newBucketNameInput = document.getElementById('newBucketName');
    const newMountPathSelect = document.getElementById('newMountPath');
    const newAutomountCheckbox = document.getElementById('newAutomountCheckbox'); // Checkbox for new mounts

    let currentMountConfigurations = [];
    let currentRcloneRemoteName = null; // Wird später auf 's3' gesetzt
    let currentS3Config = {}; // To store S3 access data displayed in the UI

    function renderMountConfigurations() {
        mountConfigurationsList.innerHTML = '';

        if (currentMountConfigurations.length === 0) {
            mountConfigurationsList.innerHTML = '<p>Keine Mount-Konfigurationen gespeichert.</p>';
            return;
        }

        currentMountConfigurations.forEach((config, index) => {
            const mountItem = document.createElement('div');
            mountItem.classList.add('mount-item');
            mountItem.innerHTML = `
                <div class="mount-item-details">
                    <strong>Bucket:</strong> ${config.bucketName}<br>
                    <strong>Pfad:</strong> ${config.mountPath}
                </div>
                <div class="mount-item-actions">
                    <input type="checkbox" id="automount-checkbox-${index}" ${config.automount ? 'checked' : ''} data-index="${index}">
                    <label for="automount-checkbox-${index}">Automount</label>
                    <button class="mount-button button-success" data-index="${index}">Mounten</button>
                    <button class="unmount-button button-danger" data-index="${index}">Unmounten</button>
                    <button class="remove-button button-action" data-index="${index}">Entfernen</button>
                </div>
            `;
            mountConfigurationsList.appendChild(mountItem);
        });

        mountConfigurationsList.querySelectorAll('.mount-button').forEach(button => {
            button.addEventListener('click', (event) => handleMount(currentMountConfigurations[event.target.dataset.index]));
        });
        mountConfigurationsList.querySelectorAll('.unmount-button').forEach(button => {
            button.addEventListener('click', (event) => handleUnmount(currentMountConfigurations[event.target.dataset.index]));
        });
        mountConfigurationsList.querySelectorAll('.remove-button').forEach(button => {
            button.addEventListener('click', handleRemoveMount);
        });
        mountConfigurationsList.querySelectorAll('input[type="checkbox"]').forEach(checkbox => {
            checkbox.addEventListener('change', handleAutomountToggle); // Listener for checkboxes in the list
        });
    }

    async function handleAutomountToggle(event) {
        const index = event.target.dataset.index;
        const config = currentMountConfigurations[index];
        if (!config) return;

        config.automount = event.target.checked; // Update status
        await window.api.saveAppState({ rcloneRemoteName: currentRcloneRemoteName, mountConfigurations: currentMountConfigurations }); // Save changed array
        messagesDiv.textContent = `Automount für ${config.bucketName} auf ${config.automount ? 'Ja' : 'Nein'} gesetzt.`;
    }

    async function handleMount(config, displayMessage = true) {
        if (!config) return;

        if (!currentRcloneRemoteName || !currentS3Config.provider || !currentS3Config.accessKeyId || !currentS3Config.secretAccessKey) {
            if (displayMessage) messagesDiv.textContent = 'Bitte zuerst die S3-Zugangsdaten ausfüllen und speichern!';
            return;
        }

        if (displayMessage) messagesDiv.textContent = `Versuche Bucket '${config.bucketName}' auf '${config.mountPath}' zu mounten...`;
        try {
            const result = await window.api.mountS3({ remoteName: currentRcloneRemoteName, bucketName: config.bucketName, mountPath: config.mountPath });
            if (displayMessage) messagesDiv.textContent = `Erfolg: ${result.message}\n${result.output}`;
        } catch (error) {
            if (displayMessage) messagesDiv.textContent = `Fehler beim Mounten von ${config.bucketName}: ${error.message}`;
            console.error('Mount-Fehler:', error);
        }
    }

    async function handleUnmount(config, displayMessage = true) {
        if (!config) return;

        if (displayMessage) messagesDiv.textContent = `Versuche Bucket '${config.bucketName}' von '${config.mountPath}' zu unmounten...`;
        try {
            const result = await window.api.unmountS3(config.mountPath);
            if (displayMessage) messagesDiv.textContent = `Erfolg: ${result.message}\n${result.output}`;
        } catch (error) {
            if (displayMessage) messagesDiv.textContent = `Fehler beim Unmounten von ${config.bucketName}: ${error.message}`;
            console.error('Unmount-Fehler:', error);
        }
    }

    async function handleRemoveMount(event) {
        const index = event.target.dataset.index;
        const configToRemove = currentMountConfigurations[index];
        if (!configToRemove) return;

        if (confirm(`Sind Sie sicher, dass Sie die Konfiguration für Bucket '${configToRemove.bucketName}' entfernen möchten?`)) {
            currentMountConfigurations.splice(index, 1);
            await window.api.saveAppState({ rcloneRemoteName: currentRcloneRemoteName, mountConfigurations: currentMountConfigurations });
            renderMountConfigurations();
            messagesDiv.textContent = 'Mount-Konfiguration erfolgreich entfernt.';
        }
    }

    async function loadRcloneConfigIntoUI() {
        try {
            const config = await window.api.loadRcloneConfig();
            if (config) {
                // Laden der S3-Zugangsdaten, aber den remoteName ignorieren, da er 's3' sein soll
                currentS3Config = { 
                    provider: config.provider || 'AWS',
                    accessKeyId: config.accessKeyId || '',
                    secretAccessKey: config.secretAccessKey || '',
                    endpoint: config.endpoint || ''
                };
                messagesDiv.textContent = 'Vorhandene Rclone-Konfiguration geladen.';
            } else {
                messagesDiv.textContent = 'Keine vorherige Rclone-Konfiguration gefunden.';
            }
        } catch (error) {
            messagesDiv.textContent = `Fehler beim Laden der Rclone-Konfiguration: ${error.message}`;
            console.error('Load Rclone Config Fehler:', error);
        }
    }

    async function loadAppStateIntoUI() {
        try {
            const appState = await window.api.loadAppState();
            if (appState) {
                currentMountConfigurations = appState.mountConfigurations || [];
            }

            const oldRemoteName = currentRcloneRemoteName; // Speichern des alten Namens zur Überprüfung
            currentRcloneRemoteName = 's3'; // Remote-Name immer auf "s3" setzen

            // Nur speichern, wenn der Remote-Name geändert wurde oder noch nicht gesetzt war
            if (oldRemoteName !== currentRcloneRemoteName || (appState && appState.rcloneRemoteName !== currentRcloneRemoteName)) {
                messagesDiv.textContent += '\nRemote Name auf "s3" gesetzt und Anwendungsstatus aktualisiert.';
                await window.api.saveAppState({ rcloneRemoteName: currentRcloneRemoteName, mountConfigurations: currentMountConfigurations });

                // Wenn S3-Zugangsdaten geladen sind, die rclone.conf mit dem Remote-Namen "s3" aktualisieren
                if (currentS3Config.provider && currentS3Config.accessKeyId && currentS3Config.secretAccessKey) {
                    messagesDiv.textContent += '\nAktualisiere Rclone-Konfiguration mit Remote-Namen "s3"...';
                    try {
                        await window.api.saveRcloneConfig({ 
                            remoteName: currentRcloneRemoteName, // Dies ist jetzt 's3'
                            accessKeyId: currentS3Config.accessKeyId, 
                            secretAccessKey: currentS3Config.secretAccessKey, 
                            endpoint: currentS3Config.endpoint, 
                            provider: currentS3Config.provider 
                        });
                        messagesDiv.textContent += '\nRclone-Konfiguration automatisch aktualisiert.';
                    } catch (error) {
                        messagesDiv.textContent += `\nFehler bei der automatischen Aktualisierung der Rclone-Konfiguration: ${error.message}`;
                        console.error('Auto-Save Rclone Config Fehler:', error);
                    }
                }
            }


            renderMountConfigurations();
            if (currentMountConfigurations.length > 0) {
                 messagesDiv.textContent += '\nVorherige Mount-Konfigurationen geladen.';
            }

            const automountConfigs = currentMountConfigurations.filter(config => config.automount);
            if (automountConfigs.length > 0) {
                messagesDiv.textContent += '\nStarte sequentielle Automount-Vorgänge...';
            }

            for (const config of currentMountConfigurations) {
                if (config.automount) {
                    messagesDiv.textContent += `\nStarte Automount für ${config.bucketName} auf ${config.mountPath}...`;
                    await handleMount(config, true);
                }
            }

        } catch (error) {
            messagesDiv.textContent += `\nFehler beim Laden des Anwendungsstatus: ${error.message}`;
            console.error('Load App State Fehler:', error);
        }
    }

    await loadRcloneConfigIntoUI();
    await loadAppStateIntoUI();


    saveConfigButton.addEventListener('click', async () => {
        const provider = providerSelect.value;
        const accessKeyId = accessKeyIdInput.value.trim();
        const secretAccessKey = secretAccessKeyInput.value.trim();
        const endpoint = endpointInput.value.trim();

        if (!provider || !accessKeyId || !secretAccessKey) {
            messagesDiv.textContent = 'Bitte alle erforderlichen S3-Zugangsdaten-Felder ausfüllen (Endpunkt ist optional)!';
            return;
        }

        currentS3Config = { provider, accessKeyId, secretAccessKey, endpoint };

        messagesDiv.textContent = 'Versuche Rclone-Konfiguration zu speichern...';
        try {
            // Immer "s3" als remoteName verwenden
            const result = await window.api.saveRcloneConfig({ remoteName: 's3', accessKeyId, secretAccessKey, endpoint, provider });
            messagesDiv.textContent = `Konfiguration: ${result.message}`;
        } catch (error) {
            messagesDiv.textContent = `Fehler: ${error.message}`;
            console.error('Save Config Fehler:', error);
        }
    });

    addMountButton.addEventListener('click', async () => {
        const bucketName = newBucketNameInput.value.trim();
        const mountPath = newMountPathSelect.value.trim();
        const automount = newAutomountCheckbox.checked;

        if (!bucketName || !mountPath) {
            messagesDiv.textContent = 'Bitte Bucket-Name und Mount-Pfad für die neue Konfiguration eingeben!';
            return;
        }

        const existing = currentMountConfigurations.find(c => c.bucketName === bucketName && c.mountPath === mountPath);
        if (existing) {
            messagesDiv.textContent = 'Diese Mount-Konfiguration existiert bereits!';
            return;
        }

        // currentRcloneRemoteName sollte bereits "s3" sein, wir müssen es nicht erneut setzen.
        currentMountConfigurations.push({ bucketName, mountPath, automount });
        await window.api.saveAppState({ rcloneRemoteName: currentRcloneRemoteName, mountConfigurations: currentMountConfigurations });
        renderMountConfigurations();
        newBucketNameInput.value = '';
        newMountPathSelect.value = '';
        newAutomountCheckbox.checked = false;
        messagesDiv.textContent = 'Mount-Konfiguration erfolgreich hinzugefügt.';

        // Wenn S3-Zugangsdaten vorhanden sind, die Rclone-Konfiguration aktualisieren (mit dem Remote-Namen "s3")
        // Dies ist ein Fallback, falls die rclone.conf aus irgendeinem Grund noch nicht korrekt ist.
        if (currentS3Config.provider && currentS3Config.accessKeyId && currentS3Config.secretAccessKey) {
            messagesDiv.textContent += '\nVersuche, Rclone-Konfiguration mit "s3" Remote-Namen zu aktualisieren...';
            try {
                await window.api.saveRcloneConfig({
                    remoteName: currentRcloneRemoteName, // Dies ist jetzt 's3'
                    accessKeyId: currentS3Config.accessKeyId,
                    secretAccessKey: currentS3Config.secretAccessKey,
                    endpoint: currentS3Config.endpoint,
                    provider: currentS3Config.provider
                });
                messagesDiv.textContent += '\nRclone-Konfiguration automatisch aktualisiert.';
            } catch (error) {
                messagesDiv.textContent += `\nFehler bei der automatischen Aktualisierung der Rclone-Konfiguration: ${error.message}`;
                console.error('Auto-Save Rclone Config Fehler beim Hinzufügen des Mounts:', error);
            }
        }
    });

});
/* ========================================================================
   BACKROOM by FMR - v17.3 (Gestion Avancée Annulations, Assignations, Dépôts, Prestas, Carrousel & Stats)
   ======================================================================== */

window.gapiClientLoaded = function() { googleApiManager.gapiClientLoaded(); };
window.gisClientLoaded = function() { googleApiManager.gisClientLoaded(); };

let gapiReady = false;
let gisReady = false;
let onLoginCallback = null;
let tokenClient = null;
let mainChartInstance = null;
let calendarInstance = null;

const COMPTA_SHEET_NAME = "Comptabilite";
const EXPENSES_SHEET_NAME = "Depenses";
const PROJECTS_SHEET_NAME = "Projets";
const CLIENTS_SHEET_NAME = "Clients";
const PRESTATIONS_SHEET_NAME = "Prestations";
const AGENDA_SHEET_NAME = "Agenda";

const COMPTA_HEADERS = ["Date", "Origine/Dossier", "Reference", "Nom/Description", "Prix TTC", "HT (80%)", "TVA", "Mode Reglement", "Type Transaction", "Details Specifiques", "Donnees Produit Origine", "Statut Operation"];
const EXPENSES_HEADERS = ["ID", "Date", "Categorie", "Description", "Montant TTC", "Montant HT", "TVA", "Mode Paiement", "ProjetID"];
const PROJECTS_HEADERS = ["ID", "Nom", "Date Debut", "Date Fin", "Statut", "Description", "Canaux", "Budget Ads", "Budget Prod", "Drive Link", "Plan", "Checklist", "Priorite", "Trello Link"];
const CLIENTS_HEADERS = ["ID", "Nom", "Contact", "Mensurations", "Notes", "DetailsJSON"];
const PRESTATIONS_HEADERS = ["ID", "ClientID", "Date", "Demande", "Statut", "Prix", "Avancement", "Paiement", "TypePrest", "PhotoPiece", "Modifications", "Mesures"];
const AGENDA_HEADERS = ["ID", "Titre", "DateDebut", "DateFin", "Type", "Description"];

const PROJECT_TEMPLATES = {
    capsule: { name: "Lancement Collection Capsule", desc: "Campagne de communication globale pour la nouvelle capsule vintage et custom.", channels: ["Instagram", "TikTok", "Newsletter", "Shooting", "Boutique"], priority: "Haute", tasks: ["Sélection des pièces maîtresses", "Shooting lookbook photo & vidéo", "Montage 3x Reels / TikToks", "Rédaction newsletter teasing", "Installation corner vitrine boutique"], budgetAds: "50", budgetProd: "100" },
    depot: { name: "Mise en avant Dépôt-Vente & Créateurs", desc: "Showcase des nouvelles pièces déposées en boutique pour stimuler les ventes dépositaires.", channels: ["Instagram", "TikTok", "Boutique"], priority: "Moyenne", tasks: ["Photos portées des pièces du dépositaire", "Story interview / présentation marque", "Création étiquettes et mise en rayon dédiée"], budgetAds: "20", budgetProd: "0" },
    concours: { name: "Jeu Concours Réseaux Sociaux", desc: "Fidélisation et gain d'abonnés avec une pièce emblématique à gagner.", channels: ["Instagram", "TikTok"], priority: "Moyenne", tasks: ["Définition des règles et lot", "Visuel d'annonce interactif", "Lancement et animation stories", "Tirage au sort et remise en main propre"], budgetAds: "30", budgetProd: "0" },
    shoot: { name: "Shooting Photo & Lookbook", desc: "Production de contenus visuels haute définition pour le site et les réseaux.", channels: ["Shooting", "Instagram"], priority: "Basse", tasks: ["Moodboard & sélection des looks", "Réservation mannequin / lieu", "Shooting & tri des rushes", "Export et retouches HD sur Google Drive"], budgetAds: "0", budgetProd: "80" }
};

// ======================= INDEXEDDB CACHE & SYNC ======================= //
const idbManager = {
    db: null,
    init: () => {
        return new Promise((resolve) => {
            const req = indexedDB.open("BackroomFMR_IDB", 2);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains("pendingSales")) db.createObjectStore("pendingSales", { keyPath: "id", autoIncrement: true });
                if (!db.objectStoreNames.contains("sheetCache")) db.createObjectStore("sheetCache", { keyPath: "sheetName" });
            };
            req.onsuccess = (e) => { idbManager.db = e.target.result; resolve(); };
            req.onerror = () => resolve();
        });
    },
    savePendingSale: async (saleData) => { if (!idbManager.db) return; const tx = idbManager.db.transaction("pendingSales", "readwrite"); tx.objectStore("pendingSales").add(saleData); updateOfflineBadge(); },
    getPendingSales: () => { return new Promise((resolve) => { if (!idbManager.db) return resolve([]); const tx = idbManager.db.transaction("pendingSales", "readonly"); const req = tx.objectStore("pendingSales").getAll(); req.onsuccess = () => resolve(req.result || []); req.onerror = () => resolve([]); }); },
    clearPendingSales: () => { if (!idbManager.db) return; const tx = idbManager.db.transaction("pendingSales", "readwrite"); tx.objectStore("pendingSales").clear(); updateOfflineBadge(); },
    cacheSheetData: async (sheetName, rows) => { if (!idbManager.db) return; const tx = idbManager.db.transaction("sheetCache", "readwrite"); tx.objectStore("sheetCache").put({ sheetName, rows, timestamp: Date.now() }); },
    getCachedSheetData: (sheetName) => { return new Promise((resolve) => { if (!idbManager.db) return resolve(null); const tx = idbManager.db.transaction("sheetCache", "readonly"); const req = tx.objectStore("sheetCache").get(sheetName); req.onsuccess = () => resolve(req.result ? req.result.rows : null); req.onerror = () => resolve(null); }); }
};

function updateOfflineBadge() {
    idbManager.getPendingSales().then(items => {
        const badge = document.getElementById('offline-badge');
        if (badge) {
            if (!navigator.onLine || items.length > 0) { badge.classList.remove('hidden'); badge.innerHTML = `<i class="fas fa-wifi-slash"></i> ${items.length} opération(s) en attente`; } 
            else { badge.classList.add('hidden'); }
        }
    });
}

window.addEventListener('online', async () => { updateOfflineBadge(); showNotification("Connexion rétablie. Synchronisation...", "info"); await syncPendingSales(); });
window.addEventListener('offline', updateOfflineBadge);

async function syncPendingSales() {
    if (!navigator.onLine || !state.currentSpreadsheetId) return;
    const pendings = await idbManager.getPendingSales();
    if (pendings.length === 0) return;
    for (const item of pendings) {
        if (item.action === "soldProduct") { await googleApiManager.appendRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!A:L`, item.comptaRow); if (item.originSheetId && item.rowIdx) { await googleApiManager.deleteRow(state.currentSpreadsheetId, item.originSheetId, item.rowIdx); } } 
        else if (item.action === "directSale") { await googleApiManager.appendRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!A:L`, item.comptaRow); }
    }
    idbManager.clearPendingSales(); showNotification("Synchronisation terminée !", "success"); loadComptaData();
}

// ======================= GOOGLE API MANAGER ======================= //
const googleApiManager = {
    CLIENT_ID: '539526644294-d6jju7s5artqk518ptt3t27laih4i7qg.apps.googleusercontent.com', gapi: null, gis: null,
    initClient: (onLoginStatusChange) => { onLoginCallback = onLoginStatusChange; },
    loadGoogleScripts: () => {
        const scriptGis = document.createElement('script'); scriptGis.src = "https://accounts.google.com/gsi/client"; scriptGis.async = true; scriptGis.defer = true; scriptGis.onload = window.gisClientLoaded; scriptGis.onerror = () => showNotification("Erreur Identity", "error"); document.body.appendChild(scriptGis);
        const scriptGapi = document.createElement('script'); scriptGapi.src = "https://apis.google.com/js/api.js"; scriptGapi.async = true; scriptGapi.defer = true; scriptGapi.onload = window.gapiClientLoaded; scriptGapi.onerror = () => showNotification("Erreur API", "error"); document.body.appendChild(scriptGapi);
    },
    gapiClientLoaded: () => { gapi.load('client:picker', async () => { try { await gapi.client.init({ discoveryDocs: ['https://sheets.googleapis.com/$discovery/rest?version=v4'] }); googleApiManager.gapi = gapi; gapiReady = true; if (gisReady) googleApiManager.tryAutoLogin(); } catch (err) { console.error("Erreur GAPI", err); } }); },
    gisClientLoaded: () => { try { googleApiManager.gis = window.google.accounts; tokenClient = googleApiManager.gis.oauth2.initTokenClient({ client_id: googleApiManager.CLIENT_ID, scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.readonly', callback: (tokenResponse) => { if (tokenResponse && tokenResponse.access_token) { showNotification("Connexion réussie", "success"); if (onLoginCallback) onLoginCallback(true); } }, }); gisReady = true; const loginBtn = document.getElementById('g-login-btn-main'); if(loginBtn) { loginBtn.disabled = false; loginBtn.style.opacity = '1'; loginBtn.style.cursor = 'pointer'; loginBtn.textContent = "Connexion avec Google"; } if (gapiReady) googleApiManager.tryAutoLogin(); } catch (e) { console.error("Erreur GIS", e); } },
    tryAutoLogin: () => { if (!googleApiManager.gapi || !googleApiManager.gapi.client) return; const token = googleApiManager.gapi.client.getToken(); if (token && onLoginCallback) onLoginCallback(true); },
    handleLogin: () => { if (tokenClient) tokenClient.requestAccessToken({prompt: ''}); else showNotification("Connexion non prête.", "error"); },
    handleLogout: (onLoginStatusChange) => { if (!googleApiManager.gapi) return; const token = googleApiManager.gapi.client.getToken(); if (token) { googleApiManager.gis.oauth2.revoke(token.access_token, () => { googleApiManager.gapi.client.setToken(null); onLoginStatusChange(false); showNotification("Déconnecté", "info"); }); } },
    getSpreadsheetDetails: async (id) => { try { const res = await googleApiManager.gapi.client.sheets.spreadsheets.get({ spreadsheetId: id }); return res.result; } catch (e) { handleApiError(e, "lecture onglets"); return null; } },
    getSheetData: async (id, range) => { const sheetName = range.split('!')[0]; try { if (!navigator.onLine) throw new Error("Offline"); const res = await googleApiManager.gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: id, range }); const rows = res.result.values || []; await idbManager.cacheSheetData(sheetName, rows); return rows; } catch (e) { const cached = await idbManager.getCachedSheetData(sheetName); if (cached) { showNotification("Mode hors-ligne : Données chargées depuis le cache", "info"); return cached; } return []; } },
    getBatchSheetData: async (id, ranges) => { try { if (!navigator.onLine) throw new Error("Offline"); const res = await googleApiManager.gapi.client.sheets.spreadsheets.values.batchGet({ spreadsheetId: id, ranges }); return res.result.valueRanges || []; } catch (e) { return []; } },
    appendRow: async (id, range, values) => { try { if (!navigator.onLine) throw new Error("Offline"); await googleApiManager.gapi.client.sheets.spreadsheets.values.append({ spreadsheetId: id, range, valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS', resource: { values: [values] } }); return true; } catch (e) { handleApiError(e, "ajout"); return false; } },
    updateRow: async (id, range, values) => { try { if (!navigator.onLine) throw new Error("Offline"); await googleApiManager.gapi.client.sheets.spreadsheets.values.update({ spreadsheetId: id, range, valueInputOption: 'USER_ENTERED', resource: { values: [values] } }); return true; } catch (e) { handleApiError(e, "maj"); return false; } },
    deleteRow: async (id, sheetId, rowIdx) => { try { if (!navigator.onLine) throw new Error("Offline"); const sheetIdInt = parseInt(sheetId, 10); await googleApiManager.gapi.client.sheets.spreadsheets.batchUpdate({ spreadsheetId: id, resource: { requests: [{ deleteDimension: { range: { sheetId: sheetIdInt, dimension: 'ROWS', startIndex: rowIdx - 1, endIndex: rowIdx } } }] } }); return true; } catch (e) { handleApiError(e, "suppression"); return false; } },
    addSheet: async (id, title) => { try { if (!navigator.onLine) throw new Error("Offline"); await googleApiManager.gapi.client.sheets.spreadsheets.batchUpdate({ spreadsheetId: id, resource: { requests: [{ addSheet: { properties: { title } } }] } }); return true; } catch (e) { handleApiError(e, "création"); return false; } },
    renameSheet: async (id, sheetId, newTitle) => { try { if (!navigator.onLine) throw new Error("Offline"); const sheetIdInt = parseInt(sheetId, 10); await googleApiManager.gapi.client.sheets.spreadsheets.batchUpdate({ spreadsheetId: id, resource: { requests: [{ updateSheetProperties: { properties: { sheetId: sheetIdInt, title: newTitle }, fields: 'title' } }] } }); return true; } catch (e) { handleApiError(e, "renommage"); return false; } }
};

// ======================= APPLICATION LOGIC ======================= //
let state = {
    currentSpreadsheetId: localStorage.getItem('spreadsheetId') || null, spreadsheetDetails: null, currentSheet: null,
    headers: [], data: [], view: 'sheets', currentPage: 1, itemsPerPage: 12, formHeaders: [],
    comptaRawRows: [], expensesRawRows: [], projects: [], currentProjectChecklist: [],
    clients: [], prestations: [], agenda: [], allStock: [],
    selectedClientIds: [],
    isCarouselMode: localStorage.getItem('fmr_inventory_carousel') === 'true'
};

const els = {};

async function initializeApp() {
    await idbManager.init();
    updateOfflineBadge();

    els.app = document.getElementById('app-container');
    els.grid = document.getElementById('inventory-grid');
    els.search = document.getElementById('search-input');
    els.breadcrumbs = document.getElementById('breadcrumbs');
    els.title = document.getElementById('stock-title');
    els.backBtn = document.getElementById('back-btn');
    els.fab = document.querySelector('.fab-container');
    els.loginOverlay = document.getElementById('login-overlay');
    els.sheetPrompt = document.getElementById('sheet-prompt');
    els.sheetInput = document.getElementById('spreadsheet-id-input');

    const bindClick = (id, fn) => { const el = document.getElementById(id); if(el) el.addEventListener('click', fn); };
    const bindSubmit = (id, fn) => { const el = document.getElementById(id); if(el) el.addEventListener('submit', fn); };
    const bindChange = (id, fn) => { const el = document.getElementById(id); if(el) el.addEventListener('change', fn); };

    bindClick('g-login-btn-main', googleApiManager.handleLogin);
    bindClick('g-logout-btn-header', () => googleApiManager.handleLogout(updateAuthState));
    bindClick('g-logout-btn-main', () => googleApiManager.handleLogout(updateAuthState));

    bindSubmit('sheet-id-form', (e) => { e.preventDefault(); loadSpreadsheet(els.sheetInput.value.trim()); });
    bindClick('change-sheet-btn', handleChangeSheet);
    bindClick('open-picker-btn', createPicker);

    document.querySelectorAll('nav a').forEach(l => l.addEventListener('click', handleNav));
    if(els.backBtn) els.backBtn.addEventListener('click', goBack);

    document.querySelectorAll('.modal .close, .modal .close-modal-btn').forEach(btn => btn.addEventListener('click', e => { const m = e.target.closest('.modal'); if (m) m.style.display = 'none'; }));
    window.addEventListener('click', e => { if (e.target.classList.contains('modal')) closeModal(e.target); });
    window.addEventListener('click', (e) => { if (!e.target.closest('.more-menu')) { document.querySelectorAll('.more-content.show').forEach(m => m.classList.remove('show')); } });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { document.querySelectorAll('.modal').forEach(m => { m.style.display = 'none'; }); if (els.fab) els.fab.classList.remove('active'); } });

    bindSubmit('rename-form', handleRenameSubmit);
    bindChange('form-sheet-select', handleFormSheetChange);
    bindSubmit('main-add-form', handleMainFormSubmit);
    bindSubmit('create-sheet-form', handleAddSheet);

    bindClick('fab-add-btn', () => els.fab.classList.toggle('active'));
    bindClick('add-product-fab-btn', openAddModal);

    bindClick('add-folder-fab-btn', () => { 
        const m = document.getElementById('create-sheet-modal'); 
        if(m) {
            const sel = document.getElementById('sheet-template');
            if (sel) {
                sel.innerHTML = '<option value="custom">-- Créer un formulaire sur mesure --</option>';
                if (state.spreadsheetDetails && state.spreadsheetDetails.sheets) {
                    state.spreadsheetDetails.sheets.forEach(sheet => {
                        const title = sheet.properties.title;
                        if (![COMPTA_SHEET_NAME, PROJECTS_SHEET_NAME, EXPENSES_SHEET_NAME, CLIENTS_SHEET_NAME, PRESTATIONS_SHEET_NAME, AGENDA_SHEET_NAME].includes(title)) {
                            const opt = document.createElement('option'); opt.value = title; opt.textContent = `Cloner les champs de : ${title}`; sel.appendChild(opt);
                        }
                    });
                }
                sel.onchange = () => {
                    const grp = document.getElementById('custom-headers-group'); const inp = document.getElementById('custom-headers');
                    if (sel.value === 'custom') { grp.style.display = 'block'; inp.required = true; } else { grp.style.display = 'none'; inp.required = false; }
                };
                sel.onchange(); 
            }
            m.style.display = 'block'; setTimeout(() => document.getElementById('sheet-name')?.focus(), 50);
        }
    });

    bindClick('header-btn-import', () => { const i = document.getElementById('header-csv-input'); if(i) i.click(); });
    bindClick('header-btn-export', handleExportClick);
    bindChange('header-csv-input', (e) => { if(e.target.files.length > 0) importCSV(e.target.files[0]); });
    if(els.search) els.search.addEventListener('input', () => { state.currentPage = 1; renderProductList(); });
    bindChange('filter-stock-price', () => { state.currentPage = 1; renderProductList(); });
    bindChange('filter-stock-sort', () => { state.currentPage = 1; renderProductList(); });

    bindChange('filter-compta-period', renderFilteredCompta); bindChange('filter-compta-type', renderFilteredCompta);
    bindChange('filter-compta-payment', renderFilteredCompta); bindChange('filter-compta-status', renderFilteredCompta);
    bindClick('export-fec-btn', exportFEC);
    bindChange('filter-expense-period', renderFilteredExpenses); bindChange('filter-expense-cat', renderFilteredExpenses);

    bindClick('view-kanban-btn', () => {
        document.getElementById('view-kanban-btn')?.classList.add('active'); document.getElementById('view-timeline-btn')?.classList.remove('active'); document.getElementById('view-history-btn')?.classList.remove('active');
        document.getElementById('projects-kanban')?.classList.remove('hidden'); document.getElementById('projects-timeline')?.classList.add('hidden'); document.getElementById('projects-history')?.classList.add('hidden');
    });
    bindClick('view-timeline-btn', () => {
        document.getElementById('view-timeline-btn')?.classList.add('active'); document.getElementById('view-kanban-btn')?.classList.remove('active'); document.getElementById('view-history-btn')?.classList.remove('active');
        document.getElementById('projects-kanban')?.classList.add('hidden'); document.getElementById('projects-timeline')?.classList.remove('hidden'); document.getElementById('projects-history')?.classList.add('hidden');
        renderTimeline();
    });
    bindClick('view-history-btn', () => {
        document.getElementById('view-history-btn')?.classList.add('active'); document.getElementById('view-kanban-btn')?.classList.remove('active'); document.getElementById('view-timeline-btn')?.classList.remove('active');
        document.getElementById('projects-kanban')?.classList.add('hidden'); document.getElementById('projects-timeline')?.classList.add('hidden'); document.getElementById('projects-history')?.classList.remove('hidden');
        renderHistory();
    });

    // Basculement vues Dépôt
    bindClick('view-depot-boutique-btn', () => {
        document.getElementById('view-depot-boutique-btn')?.classList.add('active'); document.getElementById('view-depot-vendu-btn')?.classList.remove('active');
        document.getElementById('depot-boutique-view')?.classList.remove('hidden'); document.getElementById('depot-vendu-view')?.classList.add('hidden');
    });
    bindClick('view-depot-vendu-btn', () => {
        document.getElementById('view-depot-vendu-btn')?.classList.add('active'); document.getElementById('view-depot-boutique-btn')?.classList.remove('active');
        document.getElementById('depot-boutique-view')?.classList.add('hidden'); document.getElementById('depot-vendu-view')?.classList.remove('hidden');
    });

    // Basculement vues Commandes / Sourcing / Prestas Finies
    bindClick('view-commandes-kanban-btn', () => {
        document.getElementById('view-commandes-kanban-btn')?.classList.add('active');
        document.getElementById('view-sourcing-kanban-btn')?.classList.remove('active');
        document.getElementById('view-prestations-archive-btn')?.classList.remove('active');
        document.getElementById('commandes-kanban-view')?.classList.remove('hidden');
        document.getElementById('sourcing-kanban-view')?.classList.add('hidden');
        document.getElementById('prestations-archive-view')?.classList.add('hidden');
    });
    bindClick('view-sourcing-kanban-btn', () => {
        document.getElementById('view-commandes-kanban-btn')?.classList.remove('active');
        document.getElementById('view-sourcing-kanban-btn')?.classList.add('active');
        document.getElementById('view-prestations-archive-btn')?.classList.remove('active');
        document.getElementById('commandes-kanban-view')?.classList.add('hidden');
        document.getElementById('sourcing-kanban-view')?.classList.remove('hidden');
        document.getElementById('prestations-archive-view')?.classList.add('hidden');
    });
    bindClick('view-prestations-archive-btn', () => {
        document.getElementById('view-commandes-kanban-btn')?.classList.remove('active');
        document.getElementById('view-sourcing-kanban-btn')?.classList.remove('active');
        document.getElementById('view-prestations-archive-btn')?.classList.add('active');
        document.getElementById('commandes-kanban-view')?.classList.add('hidden');
        document.getElementById('sourcing-kanban-view')?.classList.add('hidden');
        document.getElementById('prestations-archive-view')?.classList.remove('hidden');
        renderPrestationsKanban();
    });

    if(els.grid) els.grid.addEventListener('click', handleGridClick);

    // Initialisation dynamique formulaire Ajout Dépôt-Vente
    const isDepotSelect = document.getElementById('is-depot-vente');
    const depGroup = document.getElementById('depositaire-group');
    if (isDepotSelect && depGroup) {
        isDepotSelect.addEventListener('change', (e) => {
            depGroup.style.display = e.target.value === 'Oui' ? 'block' : 'none';
        });
    }

    setupInventoryCarousel();
    setupSaleForms(); setupExpenseForms(); setupProjectEvents(); setupTheme(); setupClientEvents(); setupPrestationEvents(); setupBrevoEvents(); setupAgendaEvents();

    googleApiManager.initClient(updateAuthState);
    googleApiManager.loadGoogleScripts();
}

// --- CARROUSEL INVENTAIRE ---
function setupInventoryCarousel() {
    const toggleBtn = document.getElementById('toggle-inventory-carousel-btn');
    const prevBtn = document.getElementById('carousel-prev-btn');
    const nextBtn = document.getElementById('carousel-next-btn');

    const applyCarouselMode = () => {
        const enabled = Boolean(state.isCarouselMode);
        localStorage.setItem('fmr_inventory_carousel', String(enabled));
        if (els.grid) els.grid.classList.toggle('carousel-mode', enabled);
        if (prevBtn) prevBtn.classList.toggle('hidden', !enabled);
        if (nextBtn) nextBtn.classList.toggle('hidden', !enabled);
        if (toggleBtn) {
            toggleBtn.classList.toggle('active', enabled);
            const span = toggleBtn.querySelector('span');
            if (span) span.textContent = enabled ? 'Grille' : 'Carrousel';
        }
        updateCarouselControls();
    };

    if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
            state.isCarouselMode = !state.isCarouselMode;
            applyCarouselMode();
        });
    }

    if (prevBtn && els.grid) {
        prevBtn.addEventListener('click', () => {
            const step = Math.max(300, els.grid.clientWidth * 0.8);
            els.grid.scrollBy({ left: -step, behavior: 'smooth' });
        });
    }

    if (nextBtn && els.grid) {
        nextBtn.addEventListener('click', () => {
            const step = Math.max(300, els.grid.clientWidth * 0.8);
            els.grid.scrollBy({ left: step, behavior: 'smooth' });
        });
    }

    if (els.grid) {
        els.grid.addEventListener('scroll', updateCarouselControls);
    }

    applyCarouselMode();
}

function updateCarouselControls() {
    const dotsContainer = document.getElementById('carousel-dots');
    const prevBtn = document.getElementById('carousel-prev-btn');
    const nextBtn = document.getElementById('carousel-next-btn');

    if (!state.isCarouselMode || !els.grid) {
        if (dotsContainer) dotsContainer.innerHTML = '';
        return;
    }

    const cards = Array.from(els.grid.children);
    if (cards.length === 0) {
        if (dotsContainer) dotsContainer.innerHTML = '';
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
        return;
    }

    if (prevBtn) prevBtn.disabled = els.grid.scrollLeft <= 2;
    if (nextBtn) nextBtn.disabled = els.grid.scrollLeft + els.grid.clientWidth >= els.grid.scrollWidth - 2;

    if (dotsContainer) {
        const maxScroll = Math.max(1, els.grid.scrollWidth - els.grid.clientWidth);
        const dotCount = Math.min(cards.length, Math.max(1, Math.ceil(els.grid.scrollWidth / Math.max(280, els.grid.clientWidth))));
        const activeIdx = maxScroll <= 2 ? 0 : Math.min(dotCount - 1, Math.round((els.grid.scrollLeft / maxScroll) * (dotCount - 1)));

        dotsContainer.innerHTML = Array.from({ length: dotCount }, (_, i) => {
            const targetScroll = (i / Math.max(1, dotCount - 1)) * maxScroll;
            return `<button type="button" class="carousel-dot ${i === activeIdx ? 'active' : ''}" onclick="document.getElementById('inventory-grid').scrollTo({ left: ${targetScroll}, behavior: 'smooth' })" aria-label="Slide ${i + 1}"></button>`;
        }).join('');
    }
}

// --- OUTILS GLOBAUX POUR LES DATES ---
function parseFMRDate(d) {
    if (!d) return null;
    let strD = String(d).trim().split(' ')[0]; 
    if (strD.includes('/')) {
        const parts = strD.split('/');
        if (parts.length === 3) {
            return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
        }
    }
    const dt = new Date(strD);
    return isNaN(dt.getTime()) ? null : dt;
}

function formatDateForFC(dt) {
    if (!dt) return null;
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function formatISOShort(dt) {
    if (!dt || isNaN(dt.getTime())) return '';
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function extractFinishedDateStr(avancement) {
    const match = String(avancement || '').match(/\[Fin:(\d{4}-\d{2}-\d{2})\]/);
    return match ? match[1] : '';
}

function stripFinishedTag(avancement) {
    return String(avancement || '').replace(/\s*\[Fin:\d{4}-\d{2}-\d{2}\]\s*/g, ' ').trim();
}

function attachFinishedTag(avancement, isoDateStr) {
    const clean = stripFinishedTag(avancement);
    const tag = `[Fin:${isoDateStr || formatISOShort(new Date())}]`;
    return clean ? `${clean} ${tag}` : tag;
}

function isPrestationArchivedAfterOneWeek(p) {
    if (!p || p.status !== 'Terminé') return false;
    if ((p.paiement || 'Non payé') !== 'Payé') return false;

    const finIso = extractFinishedDateStr(p.avancement);
    let finDate = finIso ? parseFMRDate(finIso) : null;
    if (!finDate && p.date) {
        finDate = parseFMRDate(p.date);
    }
    if (!finDate || isNaN(finDate.getTime())) return false;
    finDate.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffDays = Math.floor((today - finDate) / (1000 * 60 * 60 * 24));
    return diffDays >= 7;
}

function getPrestationClientDisplayName(p) {
    if (!p) return 'Client inconnu';
    const client = state.clients.find(c => c.id === p.clientId);
    if (client) return client.name;
    if (p.clientId && String(p.clientId).startsWith('HORS_BASE:')) {
        return String(p.clientId).replace('HORS_BASE:', '').trim() || 'Client hors base';
    }
    return 'Client inconnu';
}

window.togglePrestationPaymentStatus = async function(id) {
    const p = state.prestations.find(x => String(x.id) === String(id));
    if (!p) return;

    if ((p.paiement || 'Non payé') === 'Payé') {
        showNotification("Cette prestation est déjà marquée comme Payée.", "info");
        return;
    }

    const existingModal = document.getElementById('fmr-payment-method-modal');
    if (existingModal) existingModal.remove();

    const clientName = getPrestationClientDisplayName(p);
    const modalHtml = `
    <div class="modal" id="fmr-payment-method-modal" style="display: block; z-index: 30000 !important;">
        <div class="modal-content" style="max-width: 420px;">
            <div class="modal-header">
                <h3><i class="fas fa-check-circle" style="color:var(--success);"></i> Marquer comme Payé</h3>
                <button class="close" type="button" id="fmr-pay-close">&times;</button>
            </div>
            <div class="modal-body">
                <p style="margin-bottom:12px; font-size:0.95rem;">
                    <strong>Client :</strong> ${clientName}<br>
                    <strong>Prestation :</strong> ${p.demande || '-'}<br>
                    <strong>Montant :</strong> ${p.prix ? p.prix + ' €' : '0.00 €'}
                </p>
                <div class="form-group">
                    <label for="fmr-quick-pay-method">Mode de règlement *</label>
                    <select id="fmr-quick-pay-method">
                        <option value="Carte">Carte Bancaire / Stripe</option>
                        <option value="Espèces">Espèces</option>
                        <option value="Virement">Virement</option>
                    </select>
                </div>
            </div>
            <div class="modal-footer" style="justify-content: flex-end; gap: 10px;">
                <button type="button" class="btn btn-secondary" id="fmr-pay-cancel">Annuler</button>
                <button type="button" class="btn btn-finish" id="fmr-pay-confirm" style="background-color: var(--success); margin-top:0;">
                    <i class="fas fa-check"></i> Valider le paiement
                </button>
            </div>
        </div>
    </div>`;

    document.body.insertAdjacentHTML('beforeend', modalHtml);
    const modalEl = document.getElementById('fmr-payment-method-modal');
    const cleanup = () => { if (modalEl) modalEl.remove(); };

    document.getElementById('fmr-pay-close').onclick = cleanup;
    document.getElementById('fmr-pay-cancel').onclick = cleanup;
    modalEl.onclick = (e) => { if (e.target === modalEl) cleanup(); };

    document.getElementById('fmr-pay-confirm').onclick = async () => {
        const method = document.getElementById('fmr-quick-pay-method')?.value || 'Carte';
        cleanup();

        await ensurePrestationsSheetExists();
        const updatedRow = [
            p.id,
            p.clientId,
            p.date || new Date().toLocaleDateString('fr-FR'),
            p.demande || '',
            p.status || 'À traiter',
            p.prix || '0',
            p.avancement || '',
            'Payé',
            p.typePrest || 'Standard',
            p.photoPiece || '',
            p.modifications || '',
            p.mesures || ''
        ];

        const ok = await googleApiManager.updateRow(
            state.currentSpreadsheetId,
            `${PRESTATIONS_SHEET_NAME}!A${p.rowIndex}:L${p.rowIndex}`,
            updatedRow
        );

        if (ok) {
            await ensureComptaSheetExists();
            const alreadyInCompta = (state.comptaRawRows || []).some(r =>
                r[11] === 'VALID' &&
                r[1] === 'Prestation / Sur-mesure' &&
                String(r[3] || '').trim() === String(p.demande || 'Prestation').trim() &&
                String(r[9] || '').includes(`Client: ${clientName}`)
            );

            if (!alreadyInCompta) {
                const ttc = parsePrice(p.prix);
                const ht = (ttc / 1.20).toFixed(2);
                const tva = (ttc - (ttc / 1.20)).toFixed(2);
                const comptaRow = [
                    new Date().toLocaleString('fr-FR'),
                    "Prestation / Sur-mesure",
                    "-",
                    p.demande || 'Prestation',
                    ttc.toFixed(2),
                    ht,
                    tva,
                    method,
                    "Prestation de Service",
                    `Client: ${clientName}`,
                    "{}",
                    "VALID"
                ];
                await googleApiManager.appendRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!A:L`, comptaRow);
            }

            showNotification(`Prestation marquée comme Payée (${method}) !`, "success");
            await preloadAllDataInBackground();
            renderPrestationsKanban();
        }
    };
};

// ======================= BREVO API MANAGER (EMAIL UNIQUEMENT) ======================= //
const BREVO_CAMPAIGN_TEMPLATES = {
    evenement: {
        subject: "Invitation Événement Privé - FMR",
        message: "Bonjour {nom},\n\nNous avons le plaisir de vous inviter à notre prochain événement en boutique chez FMR.\n\nVenez découvrir nos nouvelles pièces et créations en avant-première !\n\nÀ très vite,\nFMR"
    },
    capsule: {
        subject: "Nouvelle Collection Capsule disponible - FMR",
        message: "Bonjour {nom},\n\nNotre nouvelle sélection de pièces uniques et créations vient d'arriver chez FMR.\n\nPassez nous voir en boutique pour la découvrir en exclusivité !\n\nÀ bientôt,\nFMR"
    },
    vente_privee: {
        subject: "Vente Privée & Sélection Privilège - FMR",
        message: "Bonjour {nom},\n\nEn tant que client privilégié FMR, nous vous réservons un accès prioritaire à nos nouvelles pièces et offres du moment.\n\nÀ très vite en boutique,\nFMR"
    }
};

const brevoManager = {
    getConfig: () => {
        let savedName = localStorage.getItem('brevo_sender_name') || 'FMR';
        if (savedName === 'Backroom by FMR') savedName = 'FMR';
        return {
            apiKey: (localStorage.getItem('brevo_api_key') || '').trim(),
            senderEmail: (localStorage.getItem('brevo_sender_email') || '').trim(),
            senderName: savedName.trim() || 'FMR',
            listId: (localStorage.getItem('brevo_list_id') || '').trim()
        };
    },

    saveConfig: (apiKey, senderEmail, senderName, listId = '') => {
        localStorage.setItem('brevo_api_key', (apiKey || '').trim());
        localStorage.setItem('brevo_sender_email', (senderEmail || '').trim());
        localStorage.setItem('brevo_sender_name', (senderName || 'FMR').trim());
        localStorage.setItem('brevo_list_id', (listId || '').trim());
    },

    isConfigured: () => {
        const cfg = brevoManager.getConfig();
        return Boolean(cfg.apiKey && cfg.senderEmail);
    },

    parseContact: (contactStr) => {
        if (!contactStr) return { email: null, phone: null };
        const str = String(contactStr).trim();

        const emailMatch = str.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
        const email = emailMatch ? emailMatch[0].trim() : null;

        const withoutEmail = email ? str.replace(email, '') : str;
        const phoneMatch = withoutEmail.match(/(?:\+33|0)[1-9](?:[\s.-]*\d{2}){4}/);
        const phone = phoneMatch ? phoneMatch[0].trim() : null;

        return { email, phone };
    },

    checkContactExists: async (email) => {
        const cfg = brevoManager.getConfig();
        if (!cfg.apiKey || !email) return false;
        try {
            const response = await fetch(`https://api.brevo.com/v3/contacts/${encodeURIComponent(email.trim())}`, {
                method: 'GET',
                headers: {
                    'accept': 'application/json',
                    'api-key': cfg.apiKey
                }
            });
            return response.ok;
        } catch (err) {
            console.warn("Erreur vérification contact Brevo:", err);
            return false;
        }
    },

    syncBrevoContact: async (client) => {
        const cfg = brevoManager.getConfig();
        if (!cfg.apiKey || !client) return false;

        const email = (client.email || brevoManager.parseContact(client.contact).email || '').trim();
        if (!email) return false;

        const fullName = String(client.name || '').trim();
        const nameParts = fullName.split(/\s+/);
        const firstname = nameParts[0] || '';
        const lastname = nameParts.length > 1 ? nameParts.slice(1).join(' ') : firstname;

        const listIds = [];
        if (cfg.listId && !isNaN(parseInt(cfg.listId, 10))) {
            listIds.push(parseInt(cfg.listId, 10));
        }

        const fullPayload = {
            email: email,
            extId: String(client.id || ''),
            updateEnabled: true,
            attributes: {
                PRENOM: firstname,
                NOM: lastname,
                FIRSTNAME: firstname,
                LASTNAME: lastname
            }
        };
        if (listIds.length > 0) fullPayload.listIds = listIds;

        try {
            let response = await fetch('https://api.brevo.com/v3/contacts', {
                method: 'POST',
                headers: {
                    'accept': 'application/json',
                    'api-key': cfg.apiKey,
                    'content-type': 'application/json'
                },
                body: JSON.stringify(fullPayload)
            });

            if (response.ok || response.status === 204 || response.status === 201) {
                return true;
            }

            const minimalPayload = {
                email: email,
                updateEnabled: true
            };
            if (listIds.length > 0) minimalPayload.listIds = listIds;

            response = await fetch('https://api.brevo.com/v3/contacts', {
                method: 'POST',
                headers: {
                    'accept': 'application/json',
                    'api-key': cfg.apiKey,
                    'content-type': 'application/json'
                },
                body: JSON.stringify(minimalPayload)
            });

            return (response.ok || response.status === 204 || response.status === 201);
        } catch (err) {
            console.warn(`Erreur réseau synchro Brevo pour ${email}:`, err);
            return false;
        }
    },

    sendEmail: async (toEmail, toName, subject, textContent) => {
        const cfg = brevoManager.getConfig();
        if (!cfg.apiKey || !cfg.senderEmail) {
            throw new Error("Clé API ou Email expéditeur Brevo non configuré.");
        }
        const cleanToEmail = String(toEmail || '').trim();
        if (!cleanToEmail) {
            throw new Error("Adresse email du destinataire manquante.");
        }

        const safeHtmlBody = String(textContent || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

        const htmlContent = `<div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color: #582D1D; line-height: 1.6; padding: 24px; background-color: #FFF7ED; border-radius: 12px; border: 1px solid #FFC182; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #F76B15; margin-top: 0; letter-spacing: 1px;">FMR</h2>
            <p style="white-space: pre-line; font-size: 15px; color: #582D1D;">${safeHtmlBody}</p>
            <hr style="border: none; border-top: 1px solid #FFC182; margin: 20px 0;">
            <small style="color: #CC4E00; font-weight: 600;">FMR</small>
        </div>`;

        const response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                'accept': 'application/json',
                'api-key': cfg.apiKey,
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                sender: { name: cfg.senderName || 'FMR', email: cfg.senderEmail },
                to: [{ email: cleanToEmail, name: (toName || 'Client').trim() }],
                subject: (subject || 'Message FMR').trim(),
                htmlContent: htmlContent,
                textContent: textContent
            })
        });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.message || errData.code || `Erreur Brevo HTTP ${response.status}`);
        }
        if (response.status === 204) return {};
        return await response.json().catch(() => ({}));
    }
};

// ======================= CRM CLIENTS & PRESTATIONS ======================= //

function mapClientRow(r, idx) {
    const id = r[0] || Date.now().toString();
    const name = r[1] || 'Sans nom';
    const contact = r[2] || '';
    const mensurationsCol = r[3] || '';
    const notesCol = r[4] || '';
    let details = {};
    if (r[5]) {
        try { details = JSON.parse(r[5]); } catch (e) { details = {}; }
    }
    const parsedContact = brevoManager.parseContact(contact);
    const email = (details.email !== undefined ? details.email : (parsedContact.email || '')).trim();
    const phone = (details.phone !== undefined ? details.phone : (parsedContact.phone || '')).trim();

    return {
        id: String(id),
        name: name,
        contact: contact,
        mensurations: details.mensurations !== undefined ? details.mensurations : mensurationsCol,
        notes: details.notes !== undefined ? details.notes : notesCol,
        category: details.category || 'Standard',
        email: email,
        phone: phone,
        instagram: details.instagram || '',
        birthday: details.birthday || '',
        address: details.address || '',
        sizeTop: details.sizeTop || '',
        sizeBottom: details.sizeBottom || '',
        sizeShoes: details.sizeShoes || '',
        fit: details.fit || '',
        chest: details.chest || '',
        waist: details.waist || '',
        hips: details.hips || '',
        shoulders: details.shoulders || '',
        sleeve: details.sleeve || '',
        inseam: details.inseam || '',
        preferences: details.preferences || '',
        rowIndex: idx + 2
    };
}

async function ensureClientsSheetExists() {
    if (!state.currentSpreadsheetId) return;
    const details = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId);
    if (!details || !details.sheets) return;
    if (!details.sheets.some(s => s.properties.title === CLIENTS_SHEET_NAME)) {
        await googleApiManager.addSheet(state.currentSpreadsheetId, CLIENTS_SHEET_NAME);
        await googleApiManager.appendRow(state.currentSpreadsheetId, `${CLIENTS_SHEET_NAME}!A1:F1`, CLIENTS_HEADERS);
    }
}

async function loadClientsData() {
    if (!state.currentSpreadsheetId) return;
    await ensureClientsSheetExists();
    const clientsRaw = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${CLIENTS_SHEET_NAME}!A:F`);
    state.clients = (clientsRaw && clientsRaw.length >= 2)
        ? clientsRaw.slice(1).filter(r => r && r.some(c => c && String(c).trim() !== '')).map((r, i) => mapClientRow(r, i))
        : [];
    renderClientsList();
}

async function ensurePrestationsSheetExists() {
    if (!state.currentSpreadsheetId) return;
    const details = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId);
    if (!details || !details.sheets) return;
    if (!details.sheets.some(s => s.properties.title === PRESTATIONS_SHEET_NAME)) {
        await googleApiManager.addSheet(state.currentSpreadsheetId, PRESTATIONS_SHEET_NAME);
        await googleApiManager.appendRow(state.currentSpreadsheetId, `${PRESTATIONS_SHEET_NAME}!A1:L1`, PRESTATIONS_HEADERS);
    }
}

function setupClientEvents() {
    const addClientBtn = document.getElementById('add-client-btn');
    if (addClientBtn) {
        addClientBtn.addEventListener('click', () => {
            document.getElementById('client-edit-id').value = '';
            document.getElementById('client-form')?.reset();
            const catEl = document.getElementById('client-category');
            if (catEl) catEl.value = 'Standard';
            const modal = document.getElementById('client-modal');
            if (modal) modal.style.display = 'block';
            setTimeout(() => document.getElementById('client-name')?.focus(), 50);
        });
    }

    const clientForm = document.getElementById('client-form');
    if (clientForm) {
        clientForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = document.getElementById('client-submit-btn') || clientForm.querySelector('button[type="submit"]');
            const origBtnHtml = submitBtn ? submitBtn.innerHTML : '';
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Enregistrement...';
            }

            try {
                const editId = document.getElementById('client-edit-id')?.value.trim();
                const idVal = editId || Date.now().toString();
                const nameVal = document.getElementById('client-name')?.value.trim() || 'Client sans nom';
                const categoryVal = document.getElementById('client-category')?.value || 'Standard';
                const emailVal = document.getElementById('client-email')?.value.trim() || '';
                const phoneVal = document.getElementById('client-phone')?.value.trim() || '';
                const instaVal = document.getElementById('client-instagram')?.value.trim() || '';
                const birthdayVal = document.getElementById('client-birthday')?.value || '';
                const addressVal = document.getElementById('client-address')?.value.trim() || '';

                const sizeTop = document.getElementById('client-size-top')?.value || '';
                const sizeBottom = document.getElementById('client-size-bottom')?.value.trim() || '';
                const sizeShoes = document.getElementById('client-size-shoes')?.value.trim() || '';
                const fit = document.getElementById('client-fit')?.value || '';

                const chest = document.getElementById('client-m-chest')?.value.trim() || '';
                const waist = document.getElementById('client-m-waist')?.value.trim() || '';
                const hips = document.getElementById('client-m-hips')?.value.trim() || '';
                const shoulders = document.getElementById('client-m-shoulders')?.value.trim() || '';
                const sleeve = document.getElementById('client-m-sleeve')?.value.trim() || '';
                const inseam = document.getElementById('client-m-inseam')?.value.trim() || '';
                const mensurationsNotes = document.getElementById('client-mensurations')?.value.trim() || '';

                const preferencesVal = document.getElementById('client-preferences')?.value.trim() || '';
                const notesVal = document.getElementById('client-notes')?.value.trim() || '';

                const contactSummary = [emailVal, phoneVal, instaVal].filter(Boolean).join(' | ');
                const sizeBadges = [
                    sizeTop ? `Haut: ${sizeTop}` : '',
                    sizeBottom ? `Bas: ${sizeBottom}` : '',
                    sizeShoes ? `Pointure: ${sizeShoes}` : '',
                    fit ? `Coupe: ${fit}` : ''
                ].filter(Boolean).join(' | ');
                const cmSummary = [
                    chest ? `Poitrine:${chest}cm` : '',
                    waist ? `Taille:${waist}cm` : '',
                    hips ? `Hanches:${hips}cm` : '',
                    shoulders ? `Épaules:${shoulders}cm` : '',
                    sleeve ? `Bras:${sleeve}cm` : '',
                    inseam ? `Jambe:${inseam}cm` : ''
                ].filter(Boolean).join(', ');
                const fullMensurationsStr = [
                    sizeBadges ? `[${sizeBadges}]` : '',
                    cmSummary,
                    mensurationsNotes
                ].filter(Boolean).join(' ');

                const fullNotesStr = [
                    categoryVal && categoryVal !== 'Standard' ? `[${categoryVal}]` : '',
                    preferencesVal ? `Style: ${preferencesVal}` : '',
                    notesVal
                ].filter(Boolean).join(' | ');

                const detailsObj = {
                    category: categoryVal,
                    email: emailVal,
                    phone: phoneVal,
                    instagram: instaVal,
                    birthday: birthdayVal,
                    address: addressVal,
                    sizeTop,
                    sizeBottom,
                    sizeShoes,
                    fit,
                    chest,
                    waist,
                    hips,
                    shoulders,
                    sleeve,
                    inseam,
                    mensurations: mensurationsNotes,
                    preferences: preferencesVal,
                    notes: notesVal
                };

                const clientRowValues = [
                    idVal,
                    nameVal,
                    contactSummary,
                    fullMensurationsStr,
                    fullNotesStr,
                    JSON.stringify(detailsObj)
                ];

                await ensureClientsSheetExists();
                let saveOk = false;
                if (editId) {
                    const existing = state.clients.find(c => c.id === editId);
                    if (existing && existing.rowIndex) {
                        saveOk = await googleApiManager.updateRow(
                            state.currentSpreadsheetId,
                            `${CLIENTS_SHEET_NAME}!A${existing.rowIndex}:F${existing.rowIndex}`,
                            clientRowValues
                        );
                    } else {
                        saveOk = await googleApiManager.appendRow(state.currentSpreadsheetId, `${CLIENTS_SHEET_NAME}!A:F`, clientRowValues);
                    }
                } else {
                    saveOk = await googleApiManager.appendRow(state.currentSpreadsheetId, `${CLIENTS_SHEET_NAME}!A:F`, clientRowValues);
                }

                document.getElementById('client-modal').style.display = 'none';
                clientForm.reset();

                if (saveOk) {
                    showNotification("Fiche client enregistrée !", "success");
                } else {
                    showNotification("Fiche client enregistrée localement.", "info");
                }

                await loadClientsData();
                renderPrestationsKanban();

                if (brevoManager.isConfigured() && emailVal) {
                    brevoManager.syncBrevoContact({
                        id: idVal,
                        name: nameVal,
                        email: emailVal,
                        contact: contactSummary
                    }).then(synced => {
                        if (synced) console.log(`Contact ${emailVal} synchronisé sur Brevo.`);
                    }).catch(err => console.warn("Erreur synchro Brevo:", err));
                }
            } catch (err) {
                console.error("Erreur lors de l'enregistrement du client :", err);
                showNotification("Erreur lors de l'enregistrement de la fiche client.", "error");
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = origBtnHtml || '<i class="fas fa-save"></i> Enregistrer la fiche client';
                }
            }
        });
    }
}

function renderClientsList() {
    const tbody = document.getElementById('clients-table-body');
    if (!tbody) return;
    if (!state.clients || state.clients.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Aucun client enregistré.</td></tr>';
        return;
    }

    tbody.innerHTML = state.clients.map(c => {
        const isChecked = state.selectedClientIds.includes(c.id) ? 'checked' : '';
        const email = c.email || brevoManager.parseContact(c.contact).email || '';
        const phone = c.phone || brevoManager.parseContact(c.contact).phone || '';

        let catBadge = '';
        if (c.category === 'VIP') {
            catBadge = `<span class="priority-tag priority-Haute" style="margin-left:6px;">⭐ VIP</span>`;
        } else if (c.category && c.category !== 'Standard') {
            catBadge = `<span class="priority-tag priority-Moyenne" style="margin-left:6px;">${c.category}</span>`;
        }

        const contactHtml = [
            email ? `<span class="contact-badge email" title="${email}"><i class="fas fa-envelope"></i> ${email}</span>` : `<span style="color:var(--gray); font-size:0.8rem;"><i>Pas d'email</i></span>`,
            phone ? `<span class="contact-badge" style="background:var(--light); color:var(--dark); border:1px solid var(--border-color);"><i class="fas fa-phone"></i> ${phone}</span>` : '',
            c.instagram ? `<span class="channel-badge instagram" style="padding:3px 7px; font-size:0.75rem;"><i class="fab fa-instagram"></i> ${c.instagram}</span>` : ''
        ].filter(Boolean).join(' ');

        const sizesTags = [
            c.sizeTop ? `<strong>Haut:</strong> ${c.sizeTop}` : '',
            c.sizeBottom ? `<strong>Bas:</strong> ${c.sizeBottom}` : '',
            c.sizeShoes ? `<strong>Pointure:</strong> ${c.sizeShoes}` : '',
            c.fit ? `<em>(${c.fit})</em>` : ''
        ].filter(Boolean).join(' &bull; ');

        const cmTags = [
            c.chest ? `P:${c.chest}` : '',
            c.waist ? `T:${c.waist}` : '',
            c.hips ? `H:${c.hips}` : ''
        ].filter(Boolean).join(' / ');

        let mensurationsDisplay = sizesTags;
        if (cmTags) mensurationsDisplay += (mensurationsDisplay ? `<br><small style="color:var(--gray);">${cmTags} cm</small>` : `<small>${cmTags} cm</small>`);
        if (!mensurationsDisplay && c.mensurations) {
            mensurationsDisplay = c.mensurations.substring(0, 55) + (c.mensurations.length > 55 ? '...' : '');
        }

        const prefAndNotes = [
            c.preferences ? `<strong>Style:</strong> ${c.preferences}` : '',
            c.notes ? c.notes : ''
        ].filter(Boolean).join(' — ');

        return `
        <tr onclick="if(!event.target.closest('button') && !event.target.closest('input')) viewClientDetails('${c.id}')" style="cursor:pointer;">
            <td class="text-center">
                <input type="checkbox" class="client-select-cb" value="${c.id}" ${isChecked} onchange="toggleClientSelection('${c.id}', this.checked)">
            </td>
            <td>
                <strong>${c.name}</strong> ${catBadge}
                ${c.address ? `<div style="font-size:0.78rem; color:var(--gray);"><i class="fas fa-map-marker-alt"></i> ${c.address}</div>` : ''}
            </td>
            <td>${contactHtml}</td>
            <td style="font-size:0.85rem;">${mensurationsDisplay || '-'}</td>
            <td style="font-size:0.85rem;">${prefAndNotes ? (prefAndNotes.substring(0, 55) + (prefAndNotes.length > 55 ? '...' : '')) : '-'}</td>
            <td class="text-center" style="white-space:nowrap;">
                <button class="btn-table-action" style="background-color:var(--primary); color:white;" onclick="viewClientDetails('${c.id}')" title="Voir la fiche complète"><i class="fas fa-eye"></i></button>
                ${email ? `<button class="btn-table-action" style="background-color:#1565C0; color:white;" onclick="openSingleClientEmail('${c.id}')" title="Envoyer un email"><i class="fas fa-envelope"></i></button>` : ''}
                <button class="btn-table-action" style="background-color:var(--info); color:white;" onclick="editClient('${c.id}')" title="Modifier"><i class="fas fa-pen"></i></button>
                <button class="btn-table-action btn-table-cancel" onclick="deleteClient('${c.id}')" title="Supprimer"><i class="fas fa-trash"></i></button>
            </td>
        </tr>`;
    }).join('');
    updateSelectedClientsCount();
}

window.toggleClientSelection = function(clientId, isChecked) {
    if (isChecked) {
        if (!state.selectedClientIds.includes(clientId)) state.selectedClientIds.push(clientId);
    } else {
        state.selectedClientIds = state.selectedClientIds.filter(id => id !== clientId);
    }
    updateSelectedClientsCount();
};

function updateSelectedClientsCount() {
    const countEl = document.getElementById('selected-clients-count');
    if (countEl) countEl.textContent = state.selectedClientIds.length;
    const selectAllCb = document.getElementById('select-all-clients');
    if (selectAllCb && state.clients.length > 0) {
        selectAllCb.checked = state.selectedClientIds.length === state.clients.length;
    }
}

window.openSingleClientEmail = function(clientId) {
    state.selectedClientIds = [clientId];
    renderClientsList();
    document.getElementById('open-brevo-campaign-btn')?.click();
};

window.viewClientDetails = function(id) {
    const c = state.clients.find(x => x.id === id);
    if (!c) return;
    const email = c.email || brevoManager.parseContact(c.contact).email || '';
    const phone = c.phone || brevoManager.parseContact(c.contact).phone || '';

    const clientPrestations = (state.prestations || []).filter(p => p.clientId === c.id);
    let totalSpentPrestations = 0;
    clientPrestations.forEach(p => { totalSpentPrestations += parsePrice(p.prix); });

    const prestationsHtml = clientPrestations.length === 0
        ? '<p style="color:var(--gray); font-size:0.9rem;">Aucune prestation ou personnalisation enregistrée pour ce client.</p>'
        : `<div style="display:flex; flex-direction:column; gap:8px; margin-top:8px;">` +
          clientPrestations.map(p => `
            <div style="display:flex; justify-content:space-between; align-items:center; background:var(--light); padding:8px 12px; border-radius:8px; border:1px solid var(--border-color); font-size:0.88rem;">
                <div>
                    <strong>${p.typePrest || 'Prestation'}</strong> — ${p.demande || '-'}
                    <div style="font-size:0.78rem; color:var(--gray);"><i class="fas fa-calendar"></i> ${p.date || '-'} ${p.modifications ? `| Modifs: ${p.modifications}` : ''}</div>
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                    <span class="product-category">${p.status}</span>
                    <strong>${p.prix ? p.prix + ' €' : '-'}</strong>
                </div>
            </div>
          `).join('') + `</div>`;

    document.getElementById('view-client-title').innerHTML = `<i class="fas fa-id-card"></i> ${c.name} <span class="priority-tag priority-Moyenne" style="margin-left:8px;">${c.category || 'Standard'}</span>`;
    document.getElementById('view-client-body').innerHTML = `
        <div class="project-detail-section">
            <div class="project-detail-row">
                <div class="project-detail-box">
                    <h5><i class="fas fa-address-card"></i> Coordonnées & Profil</h5>
                    <p><strong>Email :</strong> ${email ? `<a href="mailto:${email}" style="color:var(--primary);">${email}</a>` : 'Non renseigné'}</p>
                    <p><strong>Téléphone :</strong> ${phone || 'Non renseigné'}</p>
                    <p><strong>Instagram :</strong> ${c.instagram || 'Non renseigné'}</p>
                    <p><strong>Anniversaire :</strong> ${c.birthday || 'Non renseigné'}</p>
                    <p><strong>Adresse :</strong> ${c.address || 'Non renseignée'}</p>
                </div>
                <div class="project-detail-box">
                    <h5><i class="fas fa-ruler-combined"></i> Tailles & Mensurations</h5>
                    <div style="display:grid; grid-template-columns: repeat(2, 1fr); gap:6px; margin-bottom:10px; background:var(--light); padding:10px; border-radius:8px;">
                        <div><strong>Haut :</strong> ${c.sizeTop || '-'}</div>
                        <div><strong>Bas :</strong> ${c.sizeBottom || '-'}</div>
                        <div><strong>Pointure :</strong> ${c.sizeShoes || '-'}</div>
                        <div><strong>Coupe :</strong> ${c.fit || '-'}</div>
                    </div>
                    <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap:6px; font-size:0.85rem;">
                        <div><strong>Poitrine:</strong> ${c.chest ? c.chest + ' cm' : '-'}</div>
                        <div><strong>Taille:</strong> ${c.waist ? c.waist + ' cm' : '-'}</div>
                        <div><strong>Hanches:</strong> ${c.hips ? c.hips + ' cm' : '-'}</div>
                        <div><strong>Épaules:</strong> ${c.shoulders ? c.shoulders + ' cm' : '-'}</div>
                        <div><strong>Bras:</strong> ${c.sleeve ? c.sleeve + ' cm' : '-'}</div>
                        <div><strong>Jambe:</strong> ${c.inseam ? c.inseam + ' cm' : '-'}</div>
                    </div>
                    ${c.mensurations ? `<p style="margin-top:8px; font-size:0.88rem;"><strong>Notes mesures :</strong> ${c.mensurations}</p>` : ''}
                </div>
            </div>

            <div class="project-detail-row">
                <div class="project-detail-box">
                    <h5><i class="fas fa-heart"></i> Style & Pièces recherchées (Wishlist)</h5>
                    <p style="white-space:pre-line;">${c.preferences || 'Aucune préférence renseignée.'}</p>
                </div>
                <div class="project-detail-box">
                    <h5><i class="fas fa-sticky-note"></i> Notes Internes</h5>
                    <p style="white-space:pre-line;">${c.notes || 'Aucune note interne.'}</p>
                </div>
            </div>

            <div class="project-detail-box">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <h5 style="margin:0;"><i class="fas fa-cut"></i> Historique des Prestations & Sur-Mesure (${clientPrestations.length})</h5>
                    <span class="roi-metric-badge">Total : ${totalSpentPrestations.toFixed(2)} €</span>
                </div>
                ${prestationsHtml}
            </div>
        </div>
    `;

    document.getElementById('view-client-footer').innerHTML = `
        <button type="button" class="btn btn-secondary" onclick="document.getElementById('view-client-modal').style.display='none'">Fermer</button>
        ${email ? `<button type="button" class="btn" style="background-color:var(--info);" onclick="document.getElementById('view-client-modal').style.display='none'; openSingleClientEmail('${c.id}');"><i class="fas fa-paper-plane"></i> Envoyer un Email</button>` : ''}
        <button type="button" class="btn btn-finish" onclick="document.getElementById('view-client-modal').style.display='none'; editClient('${c.id}');"><i class="fas fa-pen"></i> Modifier la fiche</button>
    `;

    document.getElementById('view-client-modal').style.display = 'block';
};

window.editClient = function(id) {
    const c = state.clients.find(x => x.id === id);
    if (!c) return;
    document.getElementById('client-edit-id').value = c.id;
    document.getElementById('client-name').value = c.name || '';
    document.getElementById('client-category').value = c.category || 'Standard';
    document.getElementById('client-email').value = c.email || brevoManager.parseContact(c.contact).email || '';
    document.getElementById('client-phone').value = c.phone || brevoManager.parseContact(c.contact).phone || '';
    document.getElementById('client-instagram').value = c.instagram || '';
    document.getElementById('client-birthday').value = c.birthday || '';
    document.getElementById('client-address').value = c.address || '';

    document.getElementById('client-size-top').value = c.sizeTop || '';
    document.getElementById('client-size-bottom').value = c.sizeBottom || '';
    document.getElementById('client-size-shoes').value = c.sizeShoes || '';
    document.getElementById('client-fit').value = c.fit || '';

    document.getElementById('client-m-chest').value = c.chest || '';
    document.getElementById('client-m-waist').value = c.waist || '';
    document.getElementById('client-m-hips').value = c.hips || '';
    document.getElementById('client-m-shoulders').value = c.shoulders || '';
    document.getElementById('client-m-sleeve').value = c.sleeve || '';
    document.getElementById('client-m-inseam').value = c.inseam || '';
    document.getElementById('client-mensurations').value = c.mensurations || '';

    document.getElementById('client-preferences').value = c.preferences || '';
    document.getElementById('client-notes').value = c.notes || '';

    document.getElementById('client-modal').style.display = 'block';
};

window.deleteClient = async function(id) {
    const c = state.clients.find(x => x.id === id);
    if (!c) return;
    if (await showFMRConfirm(`Supprimer définitivement la fiche de ${c.name} ?`)) {
        const sheetDetails = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId);
        const sheetObj = sheetDetails?.sheets?.find(s => s.properties.title === CLIENTS_SHEET_NAME);
        if (sheetObj) {
            await googleApiManager.deleteRow(state.currentSpreadsheetId, sheetObj.properties.sheetId, c.rowIndex);
            state.selectedClientIds = state.selectedClientIds.filter(cid => cid !== id);
            showNotification("Fiche client supprimée !", "info");
            await loadClientsData();
            renderPrestationsKanban();
        }
    }
};

function setupBrevoEvents() {
    const selectAllCb = document.getElementById('select-all-clients');
    if (selectAllCb) {
        selectAllCb.addEventListener('change', (e) => {
            if (e.target.checked) {
                state.selectedClientIds = state.clients.map(c => c.id);
            } else {
                state.selectedClientIds = [];
            }
            renderClientsList();
        });
    }

    const settingsBtn = document.getElementById('open-brevo-settings-btn');
    if (settingsBtn) {
        settingsBtn.addEventListener('click', () => {
            const cfg = brevoManager.getConfig();
            document.getElementById('brevo-api-key').value = cfg.apiKey;
            document.getElementById('brevo-sender-email').value = cfg.senderEmail;
            document.getElementById('brevo-sender-name').value = cfg.senderName || 'FMR';
            const listIdInput = document.getElementById('brevo-list-id');
            if (listIdInput) listIdInput.value = cfg.listId || '';
            document.getElementById('brevo-settings-modal').style.display = 'block';
        });
    }

    const settingsForm = document.getElementById('brevo-settings-form');
    if (settingsForm) {
        settingsForm.addEventListener('submit', (e) => {
            e.preventDefault();
            brevoManager.saveConfig(
                document.getElementById('brevo-api-key').value,
                document.getElementById('brevo-sender-email').value,
                document.getElementById('brevo-sender-name').value || 'FMR',
                document.getElementById('brevo-list-id')?.value || ''
            );
            document.getElementById('brevo-settings-modal').style.display = 'none';
            showNotification("Configuration Brevo enregistrée !", "success");
        });
    }

    const testEmailBtn = document.getElementById('brevo-test-email-btn');
    if (testEmailBtn) {
        testEmailBtn.addEventListener('click', async () => {
            const apiKey = document.getElementById('brevo-api-key')?.value.trim();
            const senderEmail = document.getElementById('brevo-sender-email')?.value.trim();
            const senderName = document.getElementById('brevo-sender-name')?.value.trim() || 'FMR';
            const listId = document.getElementById('brevo-list-id')?.value.trim() || '';

            if (!apiKey || !senderEmail) {
                showNotification("Renseignez d'abord la Clé API et l'Email Expéditeur.", "error");
                return;
            }
            brevoManager.saveConfig(apiKey, senderEmail, senderName, listId);
            testEmailBtn.disabled = true;
            testEmailBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Test en cours...';
            try {
                await brevoManager.sendEmail(
                    senderEmail,
                    senderName,
                    "Test de connexion Brevo - FMR",
                    "Bonjour,\n\nVotre configuration Brevo pour FMR est parfaitement opérationnelle !\n\nFMR"
                );
                showNotification(`Email de test envoyé avec succès à ${senderEmail} !`, "success");
            } catch (err) {
                showNotification(`Échec du test Brevo : ${err.message}`, "error");
            } finally {
                testEmailBtn.disabled = false;
                testEmailBtn.innerHTML = `<i class="fas fa-vial"></i> Tester l'envoi`;
            }
        });
    }

    const tplSelect = document.getElementById('brevo-campaign-template');
    if (tplSelect) {
        tplSelect.addEventListener('change', (e) => {
            const tpl = BREVO_CAMPAIGN_TEMPLATES[e.target.value];
            if (tpl) {
                document.getElementById('brevo-campaign-subject').value = tpl.subject;
                document.getElementById('brevo-campaign-message').value = tpl.message;
            }
        });
    }

    const campaignBtn = document.getElementById('open-brevo-campaign-btn');
    if (campaignBtn) {
        campaignBtn.addEventListener('click', () => {
            if (!brevoManager.isConfigured()) {
                showNotification("Veuillez d'abord configurer votre clé API et email expéditeur Brevo.", "info");
                document.getElementById('open-brevo-settings-btn')?.click();
                return;
            }
            if (state.selectedClientIds.length === 0) {
                showNotification("Cochez au moins un client dans le répertoire.", "error");
                return;
            }
            const selectedClients = state.clients.filter(c => state.selectedClientIds.includes(c.id));
            const withEmailCount = selectedClients.filter(c => (c.email || brevoManager.parseContact(c.contact).email)).length;
            document.getElementById('brevo-campaign-recipients-info').innerHTML = 
                `<i class="fas fa-users" style="color:var(--primary);"></i> <strong>${selectedClients.length} client(s) sélectionné(s) (${withEmailCount} avec email) :</strong> ` +
                selectedClients.map(c => c.name).join(', ');
            document.getElementById('brevo-campaign-modal').style.display = 'block';
        });
    }

    const campaignForm = document.getElementById('brevo-campaign-form');
    if (campaignForm) {
        campaignForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = document.getElementById('brevo-campaign-submit-btn') || campaignForm.querySelector('button[type="submit"]');
            const origBtnHtml = submitBtn ? submitBtn.innerHTML : '';
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Envoi en cours...';
            }

            const subject = document.getElementById('brevo-campaign-subject').value.trim() || 'Actualité FMR';
            const rawMessage = document.getElementById('brevo-campaign-message').value;
            const selectedClients = state.clients.filter(c => state.selectedClientIds.includes(c.id));

            let sentCount = 0;
            let errorCount = 0;
            let lastErrorMsg = '';
            showNotification(`Envoi de l'email en cours à ${selectedClients.length} client(s)...`, "info");

            for (const client of selectedClients) {
                const email = (client.email || brevoManager.parseContact(client.contact).email || '').trim();
                if (!email) {
                    errorCount++;
                    lastErrorMsg = `Pas d'adresse email pour ${client.name}`;
                    continue;
                }

                const personalizedMsg = rawMessage.replace(/\{nom\}/gi, client.name);

                try {
                    const exists = await brevoManager.checkContactExists(email);
                    if (!exists) {
                        await brevoManager.syncBrevoContact({ ...client, email });
                    }
                    await brevoManager.sendEmail(email, client.name, subject, personalizedMsg);
                    sentCount++;
                } catch (err) {
                    console.error(`Erreur d'envoi pour ${client.name} (${email}):`, err);
                    errorCount++;
                    lastErrorMsg = err.message || 'Erreur API Brevo';
                }
            }

            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = origBtnHtml || `<i class="fas fa-paper-plane"></i> Envoyer l'email`;
            }

            if (sentCount > 0) {
                document.getElementById('brevo-campaign-modal').style.display = 'none';
                campaignForm.reset();
                showNotification(
                    `${sentCount} email(s) envoyé(s) avec succès${errorCount > 0 ? ` (${errorCount} échec(s) : ${lastErrorMsg})` : ''} !`,
                    errorCount > 0 ? "info" : "success"
                );
            } else {
                showNotification(`Aucun email n'a pu être envoyé. Motif : ${lastErrorMsg || 'Vérifiez vos paramètres Brevo'}`, "error");
            }
        });
    }

    const notifForm = document.getElementById('brevo-prestation-done-form');
    if (notifForm) {
        notifForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = document.getElementById('notif-prest-submit-btn') || notifForm.querySelector('button[type="submit"]');
            const origBtnHtml = submitBtn ? submitBtn.innerHTML : '';
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Envoi...';
            }

            const clientId = document.getElementById('notif-prest-client-id').value;
            const client = state.clients.find(c => c.id === clientId);
            if (!client) {
                if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = origBtnHtml; }
                return;
            }

            const email = (client.email || brevoManager.parseContact(client.contact).email || '').trim();
            const subject = document.getElementById('notif-prest-subject').value.trim() || 'Votre pièce personnalisée est prête ! - FMR';
            const message = document.getElementById('notif-prest-message').value;

            try {
                if (!email) {
                    throw new Error(`Aucune adresse email renseignée sur la fiche de ${client.name}.`);
                }
                await brevoManager.sendEmail(email, client.name, subject, message);
                showNotification(`Email de notification envoyé avec succès à ${client.name} (${email}) !`, "success");
                document.getElementById('brevo-prestation-done-modal').style.display = 'none';
            } catch (err) {
                showNotification(`Erreur d'envoi Brevo : ${err.message}`, "error");
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = origBtnHtml || `<i class="fas fa-paper-plane"></i> Envoyer l'email`;
                }
            }
        });
    }
}

window.triggerPrestationFinishedNotification = function(prestOrId) {
    const prest = (typeof prestOrId === 'string') ? state.prestations.find(p => p.id === prestOrId) : prestOrId;
    if (!prest) return;
    const displayName = getPrestationClientDisplayName(prest);
    const client = state.clients.find(c => c.id === prest.clientId);
    if (!client) {
        showNotification(`Prestation terminée pour ${displayName} (client hors base ou sans fiche).`, "info");
        return;
    }

    if (!brevoManager.isConfigured()) {
        showNotification("Prestation terminée ! (Configurez Brevo pour notifier le client par email)", "info");
        return;
    }

    const email = (client.email || brevoManager.parseContact(client.contact).email || '').trim();
    if (!email) {
        showNotification(`Prestation terminée, mais ${client.name} n'a pas d'adresse email renseignée sur sa fiche.`, "info");
        return;
    }

    document.getElementById('notif-prest-client-id').value = client.id;
    document.getElementById('notif-prest-client-summary').innerHTML = `
        <strong>Client :</strong> ${client.name}<br>
        <strong>Email destinataire :</strong> 📧 ${email}<br>
        <strong>Prestation :</strong> ${prest.typePrest || 'Prestation'} - ${prest.demande || ''}
    `;

    document.getElementById('notif-prest-subject').value = 'Votre pièce personnalisée est prête ! - FMR';
    document.getElementById('notif-prest-message').value = 
        `Bonjour ${client.name},\n\nBonne nouvelle ! Votre ${(prest.typePrest || 'prestation').toLowerCase()} (${prest.demande || ''}) est terminée et vous attend chez FMR.\n\nÀ très vite en boutique !\n\nFMR`;

    document.getElementById('brevo-prestation-done-modal').style.display = 'block';
};

function populatePrestationClientSelect(selectedClientId = '') {
    const sel = document.getElementById('prest-client');
    const newBox = document.getElementById('prest-new-client-box');
    const newNameInput = document.getElementById('prest-new-client-name');
    const newContactInput = document.getElementById('prest-new-client-contact');
    if (!sel) return;

    sel.innerHTML = '<option value="">-- Sélectionner un client --</option><option value="__NEW_CLIENT__">➕ Nouveau client (hors base)</option>';
    state.clients.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = c.name;
        if (c.id === selectedClientId) opt.selected = true;
        sel.appendChild(opt);
    });

    if (selectedClientId && String(selectedClientId).startsWith('HORS_BASE:')) {
        sel.value = '__NEW_CLIENT__';
        if (newBox) newBox.classList.remove('hidden');
        if (newNameInput) {
            newNameInput.value = String(selectedClientId).replace('HORS_BASE:', '').trim();
            newNameInput.required = true;
        }
        if (newContactInput) newContactInput.value = '';
    } else {
        if (newBox) newBox.classList.add('hidden');
        if (newNameInput) {
            newNameInput.value = '';
            newNameInput.required = false;
        }
        if (newContactInput) newContactInput.value = '';
    }
}

function setupPrestationEvents() {
    const addPrestBtn = document.getElementById('add-prestation-btn');
    if (addPrestBtn) {
        addPrestBtn.addEventListener('click', () => {
            document.getElementById('prest-edit-id').value = '';
            document.getElementById('prestation-form').reset();
            document.getElementById('prest-payment-method-group').style.display = 'none';
            document.getElementById('prest-custom-fields').classList.add('hidden');
            const addDbCb = document.getElementById('prest-add-client-to-db');
            if (addDbCb) addDbCb.checked = true;
            populatePrestationClientSelect('');
            const modal = document.getElementById('prestation-modal');
            if (modal) modal.style.display = 'block';
        });
    }

    const prestClientSelect = document.getElementById('prest-client');
    if (prestClientSelect) {
        prestClientSelect.addEventListener('change', (e) => {
            const newBox = document.getElementById('prest-new-client-box');
            const newNameInput = document.getElementById('prest-new-client-name');
            const isNew = e.target.value === '__NEW_CLIENT__';
            if (newBox) newBox.classList.toggle('hidden', !isNew);
            if (newNameInput) {
                newNameInput.required = isNew;
                if (isNew) setTimeout(() => newNameInput.focus(), 50);
            }
        });
    }

    const prestTypeSelect = document.getElementById('prest-type');
    if (prestTypeSelect) { prestTypeSelect.addEventListener('change', (e) => { const customGroup = document.getElementById('prest-custom-fields'); if (e.target.value === 'Personnalisation' || e.target.value === 'Retouche') { customGroup.classList.remove('hidden'); } else { customGroup.classList.add('hidden'); } }); }
    const prestPaiementSelect = document.getElementById('prest-paiement');
    if (prestPaiementSelect) { prestPaiementSelect.addEventListener('change', (e) => { const group = document.getElementById('prest-payment-method-group'); if (e.target.value === 'Payé') group.style.display = 'block'; else group.style.display = 'none'; }); }

    const prestForm = document.getElementById('prestation-form');
    if (prestForm) {
        prestForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const editId = document.getElementById('prest-edit-id')?.value;
            const existing = editId ? state.prestations.find(p => p.id === editId) : null;
            const paiementStatus = document.getElementById('prest-paiement')?.value || 'Non payé';
            const prixVal = document.getElementById('prest-prix')?.value || '0';
            const typePrest = document.getElementById('prest-type')?.value || 'Standard';
            const newStatus = document.getElementById('prest-status')?.value || 'À traiter';
            let clientIdVal = document.getElementById('prest-client')?.value || '';
            let clientNameForCompta = '';

            if (clientIdVal === '__NEW_CLIENT__') {
                const newClientName = document.getElementById('prest-new-client-name')?.value.trim() || '';
                const newClientContact = document.getElementById('prest-new-client-contact')?.value.trim() || '';
                const addToDb = Boolean(document.getElementById('prest-add-client-to-db')?.checked);

                if (!newClientName) {
                    showNotification("Veuillez saisir le nom du nouveau client.", "error");
                    return;
                }

                if (addToDb) {
                    await ensureClientsSheetExists();
                    const createdId = Date.now().toString();
                    const parsed = brevoManager.parseContact(newClientContact);
                    const detailsObj = {
                        category: 'Standard',
                        email: parsed.email || '',
                        phone: parsed.phone || '',
                        notes: 'Ajouté depuis une prestation'
                    };
                    const clientRow = [
                        createdId,
                        newClientName,
                        newClientContact,
                        '',
                        'Ajouté depuis une prestation',
                        JSON.stringify(detailsObj)
                    ];
                    await googleApiManager.appendRow(state.currentSpreadsheetId, `${CLIENTS_SHEET_NAME}!A:F`, clientRow);
                    await loadClientsData();
                    clientIdVal = createdId;
                    clientNameForCompta = newClientName;
                    showNotification(`Client "${newClientName}" ajouté à la base Clients !`, "success");
                } else {
                    clientIdVal = `HORS_BASE:${newClientName}`;
                    clientNameForCompta = newClientName;
                }
            } else {
                const cObj = state.clients.find(c => c.id === clientIdVal);
                clientNameForCompta = cObj ? cObj.name : 'Client inconnu';
            }

            const demandeVal = document.getElementById('prest-demande')?.value || '';
            let avancementVal = document.getElementById('prest-avancement')?.value || '';

            if (newStatus === 'Terminé') {
                const existingFin = existing ? extractFinishedDateStr(existing.avancement) : '';
                avancementVal = attachFinishedTag(avancementVal, existingFin || formatISOShort(new Date()));
            } else {
                avancementVal = stripFinishedTag(avancementVal);
            }

            const prestObj = [
                editId || Date.now().toString(),
                clientIdVal,
                existing?.date || new Date().toLocaleDateString('fr-FR'),
                demandeVal,
                newStatus,
                prixVal,
                avancementVal,
                paiementStatus,
                typePrest,
                document.getElementById('prest-photo')?.value || '',
                document.getElementById('prest-modifications')?.value || '',
                document.getElementById('prest-mesures')?.value || ''
            ];

            await ensurePrestationsSheetExists();
            let addToCompta = false;
            let statusJustFinished = false;

            if (editId && existing) {
                if (existing.status !== newStatus && (newStatus === 'Terminé' || newStatus === 'Prêt')) {
                    statusJustFinished = true;
                }
                if (existing.paiement !== 'Payé' && paiementStatus === 'Payé') { addToCompta = true; }
                await googleApiManager.updateRow(state.currentSpreadsheetId, `${PRESTATIONS_SHEET_NAME}!A${existing.rowIndex}:L${existing.rowIndex}`, prestObj);
            } else {
                if (newStatus === 'Terminé' || newStatus === 'Prêt') { statusJustFinished = true; }
                if (paiementStatus === 'Payé') { addToCompta = true; }
                await googleApiManager.appendRow(state.currentSpreadsheetId, `${PRESTATIONS_SHEET_NAME}!A:L`, prestObj);
            }

            if (addToCompta) {
                const ttc = parsePrice(prixVal); const ht = (ttc / 1.20).toFixed(2); const tva = (ttc - (ttc / 1.20)).toFixed(2); const paymentMethod = document.getElementById('prest-payment-method')?.value || 'Carte';
                const comptaRow = [ new Date().toLocaleString('fr-FR'), "Prestation / Sur-mesure", "-", demandeVal || 'Prestation', ttc.toFixed(2), ht, tva, paymentMethod, "Prestation de Service", `Client: ${clientNameForCompta}`, "{}", "VALID" ];
                await ensureComptaSheetExists(); await googleApiManager.appendRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!A:L`, comptaRow);
            }

            document.getElementById('prestation-modal').style.display = 'none';
            showNotification("Prestation enregistrée !", "success");
            await preloadAllDataInBackground();
            renderPrestationsKanban();

            if (statusJustFinished) {
                window.triggerPrestationFinishedNotification({
                    clientId: clientIdVal,
                    typePrest: typePrest,
                    demande: demandeVal
                });
            }
        });
    }
}

window.handlePrestDragStart = function(e, id) { e.dataTransfer.setData('application/json', JSON.stringify({id: id, type: 'prestation'})); e.currentTarget.classList.add('is-dragging'); };
window.handlePrestDrop = async function(e, targetStatus) {
    e.preventDefault(); e.currentTarget.classList.remove('drag-over');
    const data = e.dataTransfer.getData('application/json'); if (!data) return;
    const parsed = JSON.parse(data); if (parsed.type !== 'prestation') return;
    const prest = state.prestations.find(p => p.id == parsed.id);
    if (prest && prest.status !== targetStatus) {
        const prevStatus = prest.status;
        prest.status = targetStatus;
        if (targetStatus === 'Terminé') {
            prest.avancement = attachFinishedTag(prest.avancement, formatISOShort(new Date()));
        } else {
            prest.avancement = stripFinishedTag(prest.avancement);
        }
        await googleApiManager.updateRow(
            state.currentSpreadsheetId,
            `${PRESTATIONS_SHEET_NAME}!E${prest.rowIndex}:G${prest.rowIndex}`,
            [prest.status, prest.prix, prest.avancement]
        );
        renderPrestationsKanban();
        if ((targetStatus === 'Terminé' || targetStatus === 'Prêt') && prevStatus !== targetStatus) {
            window.triggerPrestationFinishedNotification(prest);
        }
    }
};

function renderPrestationsKanban() {
    const colsCmd = { "À traiter": document.getElementById('kanban-col-cmd-atraiter'), "En cours": document.getElementById('kanban-col-cmd-encours'), "Prêt": document.getElementById('kanban-col-cmd-pret'), "Terminé": document.getElementById('kanban-col-cmd-termine') };
    const colsSrc = { "À traiter": document.getElementById('kanban-col-src-atraiter'), "En cours": document.getElementById('kanban-col-src-encours'), "Prêt": document.getElementById('kanban-col-src-pret'), "Terminé": document.getElementById('kanban-col-src-termine') };
    
    Object.values(colsCmd).forEach(c => { if(c) c.innerHTML = ''; });
    Object.values(colsSrc).forEach(c => { if(c) c.innerHTML = ''; });
    
    const countsCmd = { "À traiter": 0, "En cours": 0, "Prêt": 0, "Terminé": 0 };
    const countsSrc = { "À traiter": 0, "En cours": 0, "Prêt": 0, "Terminé": 0 };
    const archivedPrestations = [];

    state.prestations.forEach(p => {
        const isCommande = (p.typePrest === 'Personnalisation' || p.typePrest === 'Retouche');

        if (isPrestationArchivedAfterOneWeek(p)) {
            archivedPrestations.push(p);
            return;
        }

        const col = isCommande ? colsCmd[p.status] : colsSrc[p.status];
        
        if (isCommande) { countsCmd[p.status] = (countsCmd[p.status] || 0) + 1; }
        else { countsSrc[p.status] = (countsSrc[p.status] || 0) + 1; }

        if (col) {
            const clientName = getPrestationClientDisplayName(p);
            const cleanAvancement = stripFinishedTag(p.avancement);
            const finDateStr = p.status === 'Terminé' ? (extractFinishedDateStr(p.avancement) || formatISOShort(new Date())) : '';

            const card = document.createElement('div'); card.className = 'kanban-card'; card.draggable = true; card.ondragstart = (e) => handlePrestDragStart(e, p.id); card.ondragend = handleDragEnd;
            const paiementBadge = p.paiement === 'Payé'
                ? `<span style="background:var(--success); color:white; padding:3px 6px; border-radius:6px; font-size:0.7rem; font-weight:700;"><i class="fas fa-check"></i> Payé</span>`
                : `<button type="button" onclick="event.stopPropagation(); togglePrestationPaymentStatus('${p.id}')" style="background:var(--danger); color:white; border:none; padding:3px 7px; border-radius:6px; font-size:0.7rem; font-weight:700; cursor:pointer;" title="Cliquer pour passer en Payé"><i class="fas fa-times"></i> Non payé</button>`;
            
            let customHtml = '';
            if (isCommande) {
                let imgHtml = p.photoPiece ? `<img src="${convertDriveImage(p.photoPiece)}" style="width:100%; height:120px; object-fit:cover; border-radius:6px; margin-bottom:8px;" alt="Pièce originale">` : '';
                customHtml = `<div style="background:var(--light); padding:8px; border-radius:6px; margin-top:8px; border: 1px dashed var(--border-color); font-size:0.8rem;">${imgHtml}<strong style="color:var(--secondary);"><i class="fas fa-cut"></i> ${p.typePrest}</strong>${p.modifications ? `<div style="margin-top:4px;"><strong>Modifs:</strong> ${p.modifications}</div>` : ''}${p.mesures ? `<div style="margin-top:4px;"><strong>Mesures:</strong> ${p.mesures}</div>` : ''}</div>`;
            } else {
                customHtml = `<div style="background:var(--light); padding:8px; border-radius:6px; margin-top:8px; border: 1px dashed var(--border-color); font-size:0.8rem;"><strong style="color:var(--secondary);"><i class="fas fa-search"></i> Sourcing</strong></div>`;
            }

            const finParsed = finDateStr ? parseFMRDate(finDateStr) : null;
            let archiveInfoHtml = '';
            if (finParsed) {
                if ((p.paiement || 'Non payé') !== 'Payé') {
                    archiveInfoHtml = `<div style="font-size:0.75rem; color:var(--danger); font-weight:600; margin-top:6px;"><i class="fas fa-lock"></i> Archivage bloqué tant que Non payé</div>`;
                } else {
                    archiveInfoHtml = `<div style="font-size:0.75rem; color:var(--gray); margin-top:6px;"><i class="fas fa-archive"></i> Archivée dans <em>Prestas Finies</em> le ${formatISOShort(new Date(finParsed.getTime() + 7 * 86400000))}</div>`;
                }
            }

            card.innerHTML = `<div style="display:flex; justify-content:space-between; align-items:center;"><div class="kanban-card-title"><i class="fas fa-user-circle"></i> ${clientName}</div><span class="priority-tag priority-Moyenne">${p.prix ? p.prix+'€' : '-'}</span></div><div style="display:flex; justify-content:space-between; align-items:center; margin-top:4px;"><div style="font-size:0.8rem; color:var(--gray);"><i class="fas fa-calendar"></i> ${p.date}</div>${paiementBadge}</div><div style="font-size:0.85rem; color:var(--dark); font-weight:600; margin-top:8px;">${p.demande}</div>${customHtml}${cleanAvancement ? `<div style="font-size:0.8rem; background:var(--light); padding:6px; border-radius:6px; margin-top:6px;"><i>Avancement :</i> ${cleanAvancement}</div>` : ''}${archiveInfoHtml}<div style="display:flex; justify-content:flex-end; gap:6px; margin-top:5px; border-top:1px solid var(--border-color); padding-top:8px;"><button class="btn" onclick="triggerPrestationFinishedNotification('${p.id}')" style="padding:4px 8px; font-size:11px; background-color:var(--info);" title="Notifier le client par Email"><i class="fas fa-envelope"></i></button><button class="btn btn-secondary" onclick="editPrestation('${p.id}')" style="padding:4px 8px; font-size:11px;" title="Modifier"><i class="fas fa-pen"></i></button><button class="btn btn-secondary" onclick="deletePrestation('${p.id}')" style="padding:4px 8px; font-size:11px;" title="Supprimer"><i class="fas fa-trash"></i></button></div>`;
            col.appendChild(card);
        }
    });

    document.querySelectorAll('#commandes-kanban-view .kanban-column').forEach(col => { const st = col.dataset.status; const cntEl = col.querySelector('.col-count'); if (cntEl) cntEl.textContent = countsCmd[st] || 0; });
    document.querySelectorAll('#sourcing-kanban-view .kanban-column').forEach(col => { const st = col.dataset.status; const cntEl = col.querySelector('.col-count'); if (cntEl) cntEl.textContent = countsSrc[st] || 0; });

    const archCountEl = document.getElementById('prest-archive-count');
    if (archCountEl) archCountEl.textContent = archivedPrestations.length;

    const archTbody = document.getElementById('prestations-archive-tbody');
    if (archTbody) {
        if (archivedPrestations.length === 0) {
            archTbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">Aucune prestation archivée (les prestations terminées et payées y entrent automatiquement après 7 jours).</td></tr>';
        } else {
            archTbody.innerHTML = archivedPrestations.slice().reverse().map(p => {
                const finDate = extractFinishedDateStr(p.avancement) || p.date || '-';
                const details = [
                    p.demande,
                    p.modifications ? `Modifs: ${p.modifications}` : '',
                    p.mesures ? `Mesures: ${p.mesures}` : '',
                    stripFinishedTag(p.avancement) ? `Notes: ${stripFinishedTag(p.avancement)}` : ''
                ].filter(Boolean).join(' • ');

                return `<tr>
                    <td>${p.date || '-'}</td>
                    <td><strong>${finDate}</strong></td>
                    <td><i class="fas fa-user-circle" style="color:var(--primary);"></i> ${getPrestationClientDisplayName(p)}</td>
                    <td><span class="product-category">${p.typePrest || 'Standard'}</span></td>
                    <td style="font-size:0.85rem;">${details}</td>
                    <td class="text-right font-bold">${p.prix ? p.prix + ' €' : '-'}</td>
                    <td>${p.paiement || 'Non payé'}</td>
                    <td class="text-center" style="white-space:nowrap;">
                        <button class="btn-table-action" style="background-color:var(--info); color:white;" onclick="editPrestation('${p.id}')" title="Consulter / Modifier"><i class="fas fa-eye"></i></button>
                        <button class="btn-table-action btn-table-cancel" onclick="deletePrestation('${p.id}')" title="Supprimer"><i class="fas fa-trash"></i></button>
                    </td>
                </tr>`;
            }).join('');
        }
    }
}

window.editPrestation = function(id) {
    const p = state.prestations.find(x => x.id === id); if(!p) return;
    document.getElementById('prest-edit-id').value = p.id; document.getElementById('prest-demande').value = p.demande; document.getElementById('prest-status').value = p.status; document.getElementById('prest-prix').value = p.prix; document.getElementById('prest-avancement').value = stripFinishedTag(p.avancement); document.getElementById('prest-paiement').value = p.paiement || 'Non payé'; document.getElementById('prest-payment-method-group').style.display = (p.paiement === 'Payé') ? 'block' : 'none'; document.getElementById('prest-type').value = p.typePrest || 'Standard'; document.getElementById('prest-photo').value = p.photoPiece || ''; document.getElementById('prest-modifications').value = p.modifications || ''; document.getElementById('prest-mesures').value = p.mesures || ''; document.getElementById('prest-type').dispatchEvent(new Event('change'));
    populatePrestationClientSelect(p.clientId);
    document.getElementById('prestation-modal').style.display = 'block';
};

window.deletePrestation = async function(id) {
    const p = state.prestations.find(x => x.id === id); if(!p) return;
    if (await showFMRConfirm(`Supprimer cette demande ?`)) {
        const sheetDetails = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId); const sheetObj = sheetDetails.sheets.find(s => s.properties.title === PRESTATIONS_SHEET_NAME);
        if (sheetObj) {
            await googleApiManager.deleteRow(state.currentSpreadsheetId, sheetObj.properties.sheetId, p.rowIndex);
            showNotification("Demande supprimée !", "info");
            await preloadAllDataInBackground();
            renderPrestationsKanban();
        }
    }
};

// ======================= AGENDA COMPLET ======================= //

async function ensureAgendaSheetExists() {
    const details = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId); if (!details) return;
    if (!details.sheets.some(s => s.properties.title === AGENDA_SHEET_NAME)) { await googleApiManager.addSheet(state.currentSpreadsheetId, AGENDA_SHEET_NAME); await googleApiManager.appendRow(state.currentSpreadsheetId, `${AGENDA_SHEET_NAME}!A1:F1`, AGENDA_HEADERS); }
}

function setupAgendaEvents() {
    const addAgendaBtn = document.getElementById('add-agenda-btn');
    if (addAgendaBtn) { 
        addAgendaBtn.addEventListener('click', () => { 
            document.getElementById('agenda-edit-id').value = ''; 
            document.getElementById('agenda-form').reset(); 
            document.getElementById('agenda-delete-btn-container').style.display = 'none'; 
            const modal = document.getElementById('agenda-modal'); 
            if(modal) modal.style.display = 'block'; 
        }); 
    }
    
    const agendaForm = document.getElementById('agenda-form');
    if (agendaForm) {
        agendaForm.addEventListener('submit', async (e) => {
            e.preventDefault(); 
            const editId = document.getElementById('agenda-edit-id')?.value; 
            
            const rawStart = document.getElementById('agenda-start')?.value || '';
            const timeStart = document.getElementById('agenda-time-start')?.value || '';
            const finalStart = timeStart ? `${rawStart}T${timeStart}` : rawStart;

            let rawEnd = document.getElementById('agenda-end')?.value || '';
            const timeEnd = document.getElementById('agenda-time-end')?.value || '';
            
            if (timeEnd && !rawEnd) {
                rawEnd = rawStart; 
            }
            const finalEnd = rawEnd ? (timeEnd ? `${rawEnd}T${timeEnd}` : rawEnd) : '';

            const agObj = [ 
                editId || Date.now().toString(), 
                document.getElementById('agenda-title')?.value || '', 
                finalStart, 
                finalEnd, 
                document.getElementById('agenda-type')?.value || 'Autre', 
                document.getElementById('agenda-desc')?.value || '' 
            ];
            
            await ensureAgendaSheetExists();
            if (editId) { 
                const existing = state.agenda.find(a => a.id === editId); 
                if (existing) await googleApiManager.updateRow(state.currentSpreadsheetId, `${AGENDA_SHEET_NAME}!A${existing.rowIndex}:F${existing.rowIndex}`, agObj); 
            } else { 
                await googleApiManager.appendRow(state.currentSpreadsheetId, `${AGENDA_SHEET_NAME}!A:F`, agObj); 
            }
            document.getElementById('agenda-modal').style.display = 'none'; 
            showNotification("Événement enregistré !", "success"); 
            await preloadAllDataInBackground(); 
            initCalendar();
        });
    }
}

window.deleteAgendaEvent = async function() {
    const id = document.getElementById('agenda-edit-id').value; const ag = state.agenda.find(x => x.id === id); if(!ag) return;
    if (await showFMRConfirm(`Supprimer l'événement "${ag.title}" ?`)) {
        const sheetDetails = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId); const sheetObj = sheetDetails.sheets.find(s => s.properties.title === AGENDA_SHEET_NAME);
        if (sheetObj) { await googleApiManager.deleteRow(state.currentSpreadsheetId, sheetObj.properties.sheetId, ag.rowIndex); showNotification("Événement supprimé !", "info"); document.getElementById('agenda-modal').style.display = 'none'; await preloadAllDataInBackground(); initCalendar(); }
    }
};

function initCalendar() {
    const calendarEl = document.getElementById('calendar'); 
    if (!calendarEl || !window.FullCalendar) return; 
    
    try {
        if (calendarInstance) calendarInstance.destroy(); 
    } catch(e) {}
    
    const events = [];

    const getExclusiveEndStr = (dateObj) => {
        if (!dateObj) return null;
        const dt = new Date(dateObj);
        dt.setDate(dt.getDate() + 1);
        return formatDateForFC(dt);
    };

    state.projects.forEach(p => { 
        if (p.status !== 'Publié' && p.end) { 
            const startDt = parseFMRDate(p.start);
            const endDt = parseFMRDate(p.end);
            const startIso = formatDateForFC(startDt) || formatDateForFC(endDt);
            let endIso = formatDateForFC(endDt);
            if (startIso && endIso && startIso !== endIso) {
                endIso = getExclusiveEndStr(endDt);
            }
            if (startIso) {
                events.push({ id: 'proj_' + p.id, title: '📌 [Projet] ' + p.name, start: startIso, end: (endIso && endIso !== startIso) ? endIso : undefined, allDay: true, backgroundColor: 'var(--primary)', borderColor: 'var(--primary)' }); 
            }
        } 
    });

    state.prestations.forEach(p => { 
        if (p.status !== 'Terminé' && p.date) { 
            const dt = parseFMRDate(p.date);
            const isoDate = formatDateForFC(dt); 
            if (isoDate) {
                const cName = getPrestationClientDisplayName(p);
                events.push({ id: 'prest_' + p.id, title: '✂️ [Presta] ' + cName, start: isoDate, allDay: true, backgroundColor: 'var(--info)', borderColor: 'var(--info)' }); 
            } 
        } 
    });

    state.agenda.forEach(a => { 
        let color = 'var(--success)'; if (a.type === 'Rappel') color = 'var(--danger)'; if (a.type === 'Tâche') color = 'var(--gray)'; 
        
        let startIso = a.start;
        let isAllDay = true;

        if (startIso && (startIso.includes('T') || startIso.includes(' '))) {
            startIso = startIso.replace(' ', 'T');
            if (startIso.match(/T\d{2}:\d{2}/)) {
                isAllDay = false;
            }
        } else {
            startIso = formatDateForFC(parseFMRDate(a.start));
        }

        let endIso = a.end;
        if (endIso && (endIso.includes('T') || endIso.includes(' '))) {
            endIso = endIso.replace(' ', 'T');
        } else {
            endIso = formatDateForFC(parseFMRDate(a.end));
            if (startIso && endIso && startIso !== endIso && isAllDay) {
                endIso = getExclusiveEndStr(a.end);
            }
        }

        if (startIso) {
            events.push({ 
                id: 'agenda_' + a.id, 
                title: a.title, 
                start: startIso, 
                end: (endIso && endIso !== startIso) ? endIso : undefined, 
                allDay: isAllDay, 
                backgroundColor: color, 
                borderColor: color 
            }); 
        }
    });
    
    calendarInstance = new FullCalendar.Calendar(calendarEl, { 
        locale: 'fr', 
        initialView: 'dayGridMonth', 
        headerToolbar: { left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,timeGridDay' }, 
        buttonText: { today: "Aujourd'hui", month: 'Mois', week: 'Semaine', day: 'Jour' }, 
        events: events, 
        height: 'auto', 
        dateClick: function(info) { 
            document.getElementById('agenda-edit-id').value = ''; 
            document.getElementById('agenda-form').reset(); 
            document.getElementById('agenda-delete-btn-container').style.display = 'none'; 
            
            let dStr = info.dateStr;
            let tStr = '';
            if (dStr.includes('T')) {
                const pts = dStr.split('T');
                dStr = pts[0];
                tStr = pts[1].substring(0, 5);
            }
            document.getElementById('agenda-start').value = dStr; 
            document.getElementById('agenda-time-start').value = tStr;
            document.getElementById('agenda-end').value = '';
            document.getElementById('agenda-time-end').value = '';
            
            const modal = document.getElementById('agenda-modal'); if(modal) modal.style.display = 'block'; 
        }, 
        eventClick: function(info) { 
            const evId = info.event.id; 
            if (evId.startsWith('proj_')) { 
                openProjectDetailsModal(evId.replace('proj_', '')); 
            } else if (evId.startsWith('prest_')) { 
                editPrestation(evId.replace('prest_', '')); 
            } else if (evId.startsWith('agenda_')) { 
                const agId = evId.replace('agenda_', ''); 
                const ag = state.agenda.find(x => x.id === agId); 
                if (ag) { 
                    document.getElementById('agenda-edit-id').value = ag.id; 
                    document.getElementById('agenda-title').value = ag.title; 
                    
                    let startVal = ag.start || '';
                    let timeStartVal = '';
                    if (startVal.includes('T')) {
                        const parts = startVal.split('T');
                        startVal = parts[0];
                        timeStartVal = parts[1].substring(0, 5);
                    } else if (startVal.includes(' ')) {
                        const parts = startVal.split(' ');
                        startVal = parts[0];
                        timeStartVal = parts[1].substring(0, 5);
                    }
                    
                    if (startVal.includes('/')) {
                        const p = startVal.split('/');
                        if(p.length === 3) startVal = `${p[2]}-${p[1].padStart(2,'0')}-${p[0].padStart(2,'0')}`;
                    }

                    document.getElementById('agenda-start').value = startVal; 
                    document.getElementById('agenda-time-start').value = timeStartVal;

                    let endVal = ag.end || '';
                    let timeEndVal = '';
                    if (endVal.includes('T')) {
                        const parts = endVal.split('T');
                        endVal = parts[0];
                        timeEndVal = parts[1].substring(0, 5);
                    } else if (endVal.includes(' ')) {
                        const parts = endVal.split(' ');
                        endVal = parts[0];
                        timeEndVal = parts[1].substring(0, 5);
                    }
                    if (endVal.includes('/')) {
                        const p = endVal.split('/');
                        if(p.length === 3) endVal = `${p[2]}-${p[1].padStart(2,'0')}-${p[0].padStart(2,'0')}`;
                    }
                    
                    document.getElementById('agenda-end').value = endVal; 
                    document.getElementById('agenda-time-end').value = timeEndVal;

                    document.getElementById('agenda-type').value = ag.type || 'Autre'; 
                    document.getElementById('agenda-desc').value = ag.desc || ''; 
                    document.getElementById('agenda-delete-btn-container').style.display = 'block'; 
                    document.getElementById('agenda-modal').style.display = 'block'; 
                } 
            } 
        } 
    }); 
    calendarInstance.render();
}

// --- FORMULAIRES DE VENTE ---
function setupSaleForms() {
    const saleModal = document.getElementById('sale-product-modal');
    const salePriceInput = document.getElementById('sale-price');
    const transTypeSelect = document.getElementById('sale-trans-type');
    const paymentMethodSelect = document.getElementById('sale-payment-method');

    const updateCalculations = () => {
        if (!salePriceInput) return;
        const ttc = parsePrice(salePriceInput.value);
        const transType = transTypeSelect ? transTypeSelect.value : '';

        const elTTC = document.getElementById('sale-calc-ttc');
        const elHT = document.getElementById('sale-calc-ht');
        const elTVA = document.getElementById('sale-calc-tva');

        if (elTTC) elTTC.textContent = ttc.toFixed(2) + ' €';

        // Tant qu'aucun type de transaction n'est sélectionné manuellement, pas de calcul de TVA
        if (!transType) {
            if (elHT) elHT.textContent = '—';
            if (elTVA) elTVA.textContent = '—';
            return;
        }

        let ht = 0, tva = 0;
        if (transType === 'DEPOT') {
            const ownerDue = parsePrice(document.getElementById('depot-owner-due')?.value);
            const storeCommissionTTC = Math.max(0, ttc - ownerDue);
            const commissionHT = storeCommissionTTC / 1.20;
            tva = storeCommissionTTC - commissionHT;
            ht = commissionHT;
            const elGain = document.getElementById('depot-store-gain');
            if (elGain) elGain.value = storeCommissionTTC.toFixed(2);
        } else if (transType === 'B2B') {
            ht = ttc;
            tva = 0;
        } else {
            ht = ttc / 1.20;
            tva = ttc - ht;
        }

        if (elHT) elHT.textContent = ht.toFixed(2) + ' €';
        if (elTVA) elTVA.textContent = tva.toFixed(2) + ' €';

        if (paymentMethodSelect && paymentMethodSelect.value === 'Différé') {
            const paid = parsePrice(document.getElementById('diff-paid')?.value);
            const elRest = document.getElementById('diff-rest');
            if (elRest) elRest.value = Math.max(0, ttc - paid).toFixed(2);
        }
    };

    if (saleModal) { saleModal.addEventListener('input', (e) => { if (e.target && (e.target.id === 'sale-price' || e.target.id === 'diff-paid' || e.target.id === 'depot-owner-due')) { updateCalculations(); } }); }
    if (paymentMethodSelect) { paymentMethodSelect.addEventListener('change', () => { const diffBox = document.getElementById('diff-fields'); const diffClient = document.getElementById('diff-client-name'); if (diffBox && diffClient) { if (paymentMethodSelect.value === 'Différé') { diffBox.classList.remove('hidden'); diffClient.disabled = false; diffClient.required = true; } else { diffBox.classList.add('hidden'); diffClient.disabled = true; diffClient.required = false; diffClient.value = ''; } } updateCalculations(); }); }
    if (transTypeSelect) { transTypeSelect.addEventListener('change', () => { const b2bBox = document.getElementById('b2b-fields'); const depotBox = document.getElementById('depot-fields'); const b2bCompany = document.getElementById('b2b-company-name'); const depotOwner = document.getElementById('depot-owner-name'); const depotDueEl = document.getElementById('depot-owner-due'); if (b2bBox) b2bBox.classList.add('hidden'); if (depotBox) depotBox.classList.add('hidden'); if (b2bCompany) { b2bCompany.disabled = true; b2bCompany.required = false; } if (depotOwner) { depotOwner.disabled = true; depotOwner.required = false; } if (depotDueEl) { depotDueEl.disabled = true; depotDueEl.required = false; } if (transTypeSelect.value === 'B2B') { if (b2bBox) b2bBox.classList.remove('hidden'); if (b2bCompany) { b2bCompany.disabled = false; b2bCompany.required = true; } } else if (transTypeSelect.value === 'DEPOT') { if (depotBox) depotBox.classList.remove('hidden'); if (depotOwner) { depotOwner.disabled = false; depotOwner.required = true; } if (depotDueEl) { depotDueEl.disabled = false; depotDueEl.required = true; } } updateCalculations(); }); }

    const saleForm = document.getElementById('sale-product-form');
    if (saleForm) {
        saleForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = saleForm.querySelector('button[type="submit"]');
            const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
            const transType = transTypeSelect ? transTypeSelect.value : '';
            if (!transType) {
                showNotification("Veuillez sélectionner un type de transaction.", "error");
                if (submitBtn) {
                    submitBtn.classList.remove('btn-success-check');
                    submitBtn.innerHTML = originalBtnHtml;
                }
                return;
            }
            if (submitBtn) { submitBtn.classList.add('btn-success-check'); submitBtn.innerHTML = '<i class="fas fa-check"></i> Vente validée !'; }
            const rowIdx = parseInt(document.getElementById('sale-product-row-idx').value, 10); const productData = JSON.parse(document.getElementById('sale-product-details').value || '{}'); const ttc = parsePrice(salePriceInput.value); const payment = paymentMethodSelect.value; const linkedProjectId = document.getElementById('sale-project-link')?.value || ''; let ht = 0, tva = 0, detailsSpecifiques = "", clientOrCompany = "Client Particulier";
            if (transType === 'DEPOT') { const owner = document.getElementById('depot-owner-name')?.value.trim() || 'Inconnu'; const due = parsePrice(document.getElementById('depot-owner-due')?.value); const commissionTTC = Math.max(0, ttc - due); ht = (commissionTTC / 1.20).toFixed(2); tva = (commissionTTC - (commissionTTC / 1.20)).toFixed(2); detailsSpecifiques += `[Dépôt: Dépositaire ${owner} | Dû: ${due.toFixed(2)}€ | Com Boutique TTC: ${commissionTTC.toFixed(2)}€] [STATUT_DEPOT: EN_ATTENTE] `; clientOrCompany = `Dépositaire: ${owner}`; } else if (transType === 'B2B') { ht = ttc.toFixed(2); tva = (0).toFixed(2); const company = document.getElementById('b2b-company-name')?.value.trim() || ''; detailsSpecifiques += `[B2B - Hors TVA: Sté ${company}] `; clientOrCompany = company; } else { ht = (ttc / 1.20).toFixed(2); tva = (ttc - (ttc / 1.20)).toFixed(2); }
            if (payment === 'Différé') { const client = document.getElementById('diff-client-name')?.value.trim() || ''; const paid = parsePrice(document.getElementById('diff-paid')?.value).toFixed(2); const rest = parsePrice(document.getElementById('diff-rest')?.value).toFixed(2); detailsSpecifiques += `[Différé: Client ${client} | Payé: ${paid}€ | Reste dû: ${rest}€] `; clientOrCompany = client; }
            if (linkedProjectId) { detailsSpecifiques += `[ProjetID:${linkedProjectId}] `; }
            const refKey = state.headers.find(x => x.toLowerCase().includes('ref') || x.toLowerCase().includes('code')) || ''; const nameKey = state.headers.find(x => x.toLowerCase().includes('nom')) || state.headers[0]; const ref = productData[refKey] || '-'; const name = productData[nameKey] || 'Produit sans nom';
            const saleDate = new Date().toLocaleString('fr-FR');
            const invoiceNumber = getNextInvoiceNumber(saleDate);
            detailsSpecifiques = `[Facture:${invoiceNumber}] ${detailsSpecifiques}`.trim();
            const comptaRow = [ saleDate, state.currentSheet ? state.currentSheet.title : 'Stock', ref, name, ttc.toFixed(2), ht, tva, payment, transType, detailsSpecifiques, JSON.stringify(productData), "VALID" ];

            if (!navigator.onLine) { await idbManager.savePendingSale({ action: "soldProduct", originSheetId: state.currentSheet ? state.currentSheet.id : null, rowIdx: rowIdx, comptaRow: comptaRow }); setTimeout(() => { document.getElementById('sale-product-modal').style.display = 'none'; if (submitBtn) { submitBtn.classList.remove('btn-success-check'); submitBtn.innerHTML = originalBtnHtml; } }, 600); showNotification("Vente enregistrée en mode HORS-LIGNE !", "info"); generateInvoicePDF({ invoiceNumber, date: comptaRow[0], ref, name, ttc, ht, tva, payment, transType, client: clientOrCompany }); return; }
            await ensureComptaSheetExists(); const appendOk = await googleApiManager.appendRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!A:L`, comptaRow);
            if (appendOk) { state.comptaRawRows.push({ ...comptaRow, rowIndex: (state.comptaRawRows.length + 2) }); if (state.currentSheet) { await googleApiManager.deleteRow(state.currentSpreadsheetId, state.currentSheet.id, rowIdx); } setTimeout(() => { document.getElementById('sale-product-modal').style.display = 'none'; if (submitBtn) { submitBtn.classList.remove('btn-success-check'); submitBtn.innerHTML = originalBtnHtml; } showNotification("Article vendu et déplacé en Comptabilité !", "success"); renderProductList(); }, 600); generateInvoicePDF({ invoiceNumber, date: comptaRow[0], ref, name, ttc, ht, tva, payment, transType, client: clientOrCompany }); } else { if (submitBtn) { submitBtn.classList.remove('btn-success-check'); submitBtn.innerHTML = originalBtnHtml; } showNotification("Erreur lors de l'enregistrement.", "error"); }
        });
    }

    const directSaleBtn = document.getElementById('open-direct-sale-modal-btn');
    if (directSaleBtn) { directSaleBtn.addEventListener('click', () => { updateProjectSelectOptions('ds-project-link'); const m = document.getElementById('direct-sale-modal'); if(m) { m.style.display = 'block'; const firstInput = m.querySelector('input:not([type="hidden"])'); if (firstInput) firstInput.focus(); } }); }
    const directSaleForm = document.getElementById('direct-sale-form');
    if (directSaleForm) {
        directSaleForm.addEventListener('submit', async (e) => {
            e.preventDefault(); const type = document.getElementById('ds-type')?.value || 'Vente Web'; const desc = document.getElementById('ds-desc')?.value || ''; const ttc = parsePrice(document.getElementById('ds-price')?.value); const payment = document.getElementById('ds-payment')?.value || 'Carte'; const client = document.getElementById('ds-client')?.value || 'Client Standard'; const linkedProjectId = document.getElementById('ds-project-link')?.value || '';
            const ht = (ttc / 1.20).toFixed(2); const tva = (ttc - (ttc / 1.20)).toFixed(2);
            const saleDate = new Date().toLocaleString('fr-FR');
            const invoiceNumber = getNextInvoiceNumber(saleDate);
            let spec = `[Facture:${invoiceNumber}] Client: ${client}`; if (linkedProjectId) spec += ` [ProjetID:${linkedProjectId}]`;
            const comptaRow = [ saleDate, "Vente Libre", "-", desc, ttc.toFixed(2), ht, tva, payment, type, spec, "{}", "VALID" ];
            if (!navigator.onLine) { await idbManager.savePendingSale({ action: "directSale", comptaRow: comptaRow }); document.getElementById('direct-sale-modal').style.display = 'none'; directSaleForm.reset(); showNotification("Vente libre enregistrée en mode HORS-LIGNE !", "info"); generateInvoicePDF({ invoiceNumber, date: comptaRow[0], ref: '-', name: desc, ttc, ht, tva, payment, transType: type, client }); return; }
            await ensureComptaSheetExists(); if (await googleApiManager.appendRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!A:L`, comptaRow)) { showNotification("Vente enregistrée en comptabilité !", "success"); document.getElementById('direct-sale-modal').style.display = 'none'; directSaleForm.reset(); generateInvoicePDF({ invoiceNumber, date: comptaRow[0], ref: '-', name: desc, ttc, ht, tva, payment, transType: type, client }); loadComptaData(); }
        });
    }

    const cancelTypeSelect = document.getElementById('cancel-type');
    const exchFields = document.getElementById('exchange-fields');
    if(cancelTypeSelect && exchFields) {
        cancelTypeSelect.addEventListener('change', (e) => {
            if (e.target.value === 'echange') exchFields.classList.remove('hidden');
            else exchFields.classList.add('hidden');
        });
    }

    const cancelSaleForm = document.getElementById('cancel-sale-form');
    if (cancelSaleForm) {
        cancelSaleForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const type = document.getElementById('cancel-type').value;
            const rowIndex = parseInt(document.getElementById('cancel-row-idx').value, 10);
            const row = state.comptaRawRows.find(r => r.rowIndex === rowIndex);
            if (!row) return;

            const originSheet = row[1];
            const rawJson = row[10];
            
            if (type === 'suppression') {
                const sheetDetails = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId); 
                const comptaSheet = sheetDetails.sheets.find(s=>s.properties.title===COMPTA_SHEET_NAME);
                if(comptaSheet) { await googleApiManager.deleteRow(state.currentSpreadsheetId, comptaSheet.properties.sheetId, rowIndex); showNotification("Ligne supprimée de la compta !", "success"); }
            } else {
                if (originSheet && rawJson && rawJson !== "{}") {
                    const productData = JSON.parse(rawJson);
                    delete productData.gSheetRowIndex; delete productData.sheetTitle; 
                    const valuesToRestore = Object.values(productData);
                    await googleApiManager.appendRow(state.currentSpreadsheetId, `${originSheet}!A:A`, valuesToRestore);
                }
                
                let newStatus = "ANNULE";
                if(type === 'avoir') newStatus = "AVOIR";
                if(type === 'echange') newStatus = "ECHANGE";
                
                await googleApiManager.updateRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!L${rowIndex}`, [newStatus]);

                if(type === 'echange') {
                    const exchSheet = document.getElementById('exch-sheet').value;
                    const exchName = document.getElementById('exch-name').value;
                    const exchRef = document.getElementById('exch-ref').value;
                    const exchPrice = document.getElementById('exch-price').value;
                    
                    const rawData = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${exchSheet}!A1:Z1`);
                    if(rawData && rawData[0]) {
                        const headers = rawData[0];
                        let newRow = new Array(headers.length).fill("");
                        const nameIdx = headers.findIndex(h => h.toLowerCase().includes('nom'));
                        const refIdx = headers.findIndex(h => h.toLowerCase().includes('ref'));
                        const priceIdx = headers.findIndex(h => h.toLowerCase().includes('prix'));
                        if(nameIdx>=0) newRow[nameIdx] = exchName;
                        if(refIdx>=0) newRow[refIdx] = exchRef;
                        if(priceIdx>=0) newRow[priceIdx] = exchPrice;
                        await googleApiManager.appendRow(state.currentSpreadsheetId, `${exchSheet}!A:A`, newRow);
                    }
                }
                showNotification(`Opération (${type}) effectuée !`, "success");
            }
            document.getElementById('cancel-sale-modal').style.display = 'none';
            loadComptaData();
        });
    }
}

// ========================================================
// SECTION DÉPENSES & CALCUL DE LA MARGE NETTE RÉELLE
// ========================================================

async function ensureExpensesSheetExists() {
    const details = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId); if (!details) return;
    if (!details.sheets.some(s => s.properties.title === EXPENSES_SHEET_NAME)) { await googleApiManager.addSheet(state.currentSpreadsheetId, EXPENSES_SHEET_NAME); await googleApiManager.appendRow(state.currentSpreadsheetId, `${EXPENSES_SHEET_NAME}!A1:I1`, EXPENSES_HEADERS); }
}

async function loadExpensesData() {
    if (!state.currentSpreadsheetId) return; await ensureExpensesSheetExists(); const rawData = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${EXPENSES_SHEET_NAME}!A:I`);
    if (!rawData || rawData.length < 2) { state.expensesRawRows = []; } else { state.expensesRawRows = rawData.slice(1).map((r, idx) => ({ id: r[0] || Date.now().toString(), date: r[1] || '', cat: r[2] || 'Autre', desc: r[3] || 'Charge', ttc: parseFloat(r[4]) || 0, ht: parseFloat(r[5]) || 0, tva: parseFloat(r[6]) || 0, payment: r[7] || 'Carte', projectId: r[8] || '', rowIndex: idx + 2 })); }
    renderFilteredExpenses();
}

function setupExpenseForms() {
    const openBtn = document.getElementById('open-expense-modal-btn');
    if (openBtn) { openBtn.addEventListener('click', () => { updateProjectSelectOptions('exp-project-link'); const expDateInput = document.getElementById('exp-date'); if (expDateInput && !expDateInput.value) { expDateInput.value = new Date().toISOString().split('T')[0]; } const modal = document.getElementById('expense-modal'); if (modal) modal.style.display = 'block'; }); }
    const form = document.getElementById('expense-form');
    if (form) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault(); const submitBtn = form.querySelector('button[type="submit"]'); const origHtml = submitBtn ? submitBtn.innerHTML : ''; if (submitBtn) { submitBtn.classList.add('btn-success-check'); submitBtn.innerHTML = '<i class="fas fa-check"></i> Charge enregistrée !'; }
            const date = document.getElementById('exp-date').value || new Date().toISOString().split('T')[0]; const cat = document.getElementById('exp-cat').value; const desc = document.getElementById('exp-desc').value; const ttc = parsePrice(document.getElementById('exp-ttc').value); const tvaRate = parseFloat(document.getElementById('exp-tva-rate').value) || 0; const payment = document.getElementById('exp-payment').value; const projectId = document.getElementById('exp-project-link').value || '';
            const ht = (tvaRate > 0) ? (ttc / (1 + (tvaRate / 100))) : ttc; const tva = ttc - ht;
            const expenseRow = [ Date.now().toString(), date, cat, desc, ttc.toFixed(2), ht.toFixed(2), tva.toFixed(2), payment, projectId ];
            await ensureExpensesSheetExists(); const success = await googleApiManager.appendRow(state.currentSpreadsheetId, `${EXPENSES_SHEET_NAME}!A:I`, expenseRow);
            setTimeout(() => { document.getElementById('expense-modal').style.display = 'none'; form.reset(); if (submitBtn) { submitBtn.classList.remove('btn-success-check'); submitBtn.innerHTML = origHtml; } if (success) { showNotification("Dépense ajoutée avec succès !", "success"); loadExpensesData(); } }, 600);
        });
    }
}

function renderFilteredExpenses() {
    const period = document.getElementById('filter-expense-period')?.value || 'all'; const catFilter = document.getElementById('filter-expense-cat')?.value || ''; const tbody = document.getElementById('expenses-table-body'); if (!tbody) return;
    const now = new Date();
    const filteredExpenses = state.expensesRawRows.filter(r => { if (catFilter && r.cat !== catFilter) return false; if (period !== 'all' && r.date) { const expDate = new Date(r.date); if (period === 'month' && (expDate.getMonth() !== now.getMonth() || expDate.getFullYear() !== now.getFullYear())) return false; if (period === 'quarter') { const qNow = Math.floor(now.getMonth() / 3); const qRow = Math.floor(expDate.getMonth() / 3); if (qNow !== qRow || expDate.getFullYear() !== now.getFullYear()) return false; } if (period === 'year' && expDate.getFullYear() !== now.getFullYear()) return false; } return true; });
    const filteredSales = state.comptaRawRows.filter(r => { if (r[11] === "ANNULE" || r[11] === "AVOIR" || r[11] === "ECHANGE") return false; if (period !== 'all') { const parts = (r[0] || '').split(/[/ :]/); if (parts.length >= 3) { const rowDate = new Date(parts[2], parts[1] - 1, parts[0]); if (period === 'month' && (rowDate.getMonth() !== now.getMonth() || rowDate.getFullYear() !== now.getFullYear())) return false; if (period === 'quarter') { const qNow = Math.floor(now.getMonth() / 3); const qRow = Math.floor(rowDate.getMonth() / 3); if (qNow !== qRow || rowDate.getFullYear() !== now.getFullYear()) return false; } if (period === 'year' && rowDate.getFullYear() !== now.getFullYear()) return false; } } return true; });

    let totalCA_HT = 0; filteredSales.forEach(r => { totalCA_HT += parseFloat(r[5]) || 0; });
    let totalExpensesHT = 0; let totalExpensesTTC = 0; let html = '';
    filteredExpenses.slice().reverse().forEach(r => { totalExpensesHT += r.ht; totalExpensesTTC += r.ttc; html += `<tr><td>${r.date}</td><td><span class="product-category">${r.cat}</span></td><td><strong>${r.desc}</strong></td><td>${r.payment}</td><td class="text-right font-bold" style="color:var(--danger);">${r.ttc.toFixed(2)} €</td><td class="text-right">${r.ht.toFixed(2)} €</td><td class="text-right" style="color:var(--gray);">${r.tva.toFixed(2)} €</td><td>${r.projectId ? `<span class="priority-tag priority-Moyenne"><i class="fas fa-bullhorn"></i> Projet</span>` : '-'}</td><td class="text-center"><button class="btn-table-action btn-table-cancel" onclick="deleteExpenseRow(${r.rowIndex})" title="Supprimer"><i class="fas fa-trash"></i></button></td></tr>`; });
    if (filteredExpenses.length === 0) { tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">Aucune dépense sur cette période.</td></tr>'; } else { tbody.innerHTML = html; }
    const netProfitHT = totalCA_HT - totalExpensesHT; const marginRate = (totalCA_HT > 0) ? ((netProfitHT / totalCA_HT) * 100) : 0;
    renderMarginKPIs(totalCA_HT, totalExpensesHT, netProfitHT, marginRate);
}

function renderMarginKPIs(caHT, expensesHT, netProfit, marginRate) {
    const el = document.getElementById('margin-kpis'); if (!el) return; const isProfitPositive = netProfit >= 0;
    el.innerHTML = `<div class="kpi-card"><div class="kpi-icon kpi-blue"><i class="fas fa-file-invoice-dollar"></i></div><div class="kpi-info"><span class="kpi-label">Total CA Net HT</span><span class="kpi-value">${caHT.toLocaleString('fr-FR', {minimumFractionDigits: 2})} €</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-orange"><i class="fas fa-receipt"></i></div><div class="kpi-info"><span class="kpi-label">Charges & Dépenses HT</span><span class="kpi-value">${expensesHT.toLocaleString('fr-FR', {minimumFractionDigits: 2})} €</span></div></div><div class="kpi-card"><div class="kpi-icon ${isProfitPositive ? 'kpi-green' : 'kpi-purple'}"><i class="fas fa-hand-holding-usd"></i></div><div class="kpi-info"><span class="kpi-label">Bénéfice Net Réel</span><span class="kpi-value" style="color:${isProfitPositive ? 'var(--success)' : 'var(--danger)'};">${isProfitPositive ? '+' : ''}${netProfit.toLocaleString('fr-FR', {minimumFractionDigits: 2})} €</span></div></div><div class="kpi-card"><div class="kpi-icon ${isProfitPositive ? 'kpi-green' : 'kpi-purple'}"><i class="fas fa-percent"></i></div><div class="kpi-info"><span class="kpi-label">Taux de Marge Nette</span><span class="kpi-value">${marginRate.toFixed(1)} %</span></div></div>`;
}

window.deleteExpenseRow = async function(rowIndex) {
    if (confirm("Supprimer définitivement cette charge ?")) { const sheetDetails = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId); const sheetObj = sheetDetails.sheets.find(s => s.properties.title === EXPENSES_SHEET_NAME); if (sheetObj) { await googleApiManager.deleteRow(state.currentSpreadsheetId, sheetObj.properties.sheetId, rowIndex); showNotification("Charge supprimée !", "info"); loadExpensesData(); } }
};

function updateProjectSelectOptions(selectId) {
    const sel = document.getElementById(selectId); if (!sel) return; sel.innerHTML = '<option value="">-- Aucun projet associé --</option>';
    state.projects.forEach(p => { const opt = document.createElement('option'); opt.value = p.id; opt.textContent = `${p.name} (${p.status})`; sel.appendChild(opt); });
}

function openSoldModal(rowIdx, item) {
    const priceKey = detectBestPriceColumn(state.headers, [item]);
    const defaultPrice = priceKey && item[priceKey] ? parsePrice(item[priceKey]) : 0;
    document.getElementById('sale-product-row-idx').value = rowIdx;
    document.getElementById('sale-product-details').value = JSON.stringify(item);

    const salePriceEl = document.getElementById('sale-price');
    if (salePriceEl) {
        salePriceEl.value = defaultPrice > 0 ? defaultPrice.toFixed(2) : '';
        salePriceEl.removeAttribute('readonly');
        salePriceEl.removeAttribute('disabled');
    }

    const nameKey = state.headers.find(x => x.toLowerCase().includes('nom')) || state.headers[0];
    const summaryEl = document.getElementById('sale-product-summary');
    if (summaryEl) {
        summaryEl.innerHTML = `<strong>Article :</strong> ${item[nameKey] || 'Sans nom'} (Dossier : ${state.currentSheet ? state.currentSheet.title : ''})`;
    }

    updateProjectSelectOptions('sale-project-link');
    const paymentEl = document.getElementById('sale-payment-method');
    const transEl = document.getElementById('sale-trans-type');
    if (paymentEl) paymentEl.value = 'Carte';
    if (transEl) transEl.value = ''; // Aucun type sélectionné par défaut

    const diffBox = document.getElementById('diff-fields');
    const b2bBox = document.getElementById('b2b-fields');
    const depotBox = document.getElementById('depot-fields');
    if (diffBox) diffBox.classList.add('hidden');
    if (b2bBox) b2bBox.classList.add('hidden');
    if (depotBox) depotBox.classList.add('hidden');

    const elHT = document.getElementById('sale-calc-ht');
    const elTVA = document.getElementById('sale-calc-tva');
    const elTTC = document.getElementById('sale-calc-ttc');
    if (elHT) elHT.textContent = '—';
    if (elTVA) elTVA.textContent = '—';
    if (elTTC) elTTC.textContent = (defaultPrice > 0 ? defaultPrice.toFixed(2) : '0.00') + ' €';

    const modal = document.getElementById('sale-product-modal');
    if (modal) {
        modal.style.display = 'block';
        setTimeout(() => { if (salePriceEl) { salePriceEl.focus(); salePriceEl.select(); } }, 150);
    }
}

function getNextInvoiceNumber(dateInput) {
    const parsedDate = parseFMRDate(dateInput) || new Date();
    const y = parsedDate.getFullYear();
    const m = String(parsedDate.getMonth() + 1).padStart(2, '0');
    const d = String(parsedDate.getDate()).padStart(2, '0');
    const prefix = `${y}${m}${d}`;

    let maxSeq = 0;
    const regex = new RegExp(`\\b${prefix}-(\\d{3,})\\b`);

    if (Array.isArray(state.comptaRawRows)) {
        state.comptaRawRows.forEach(row => {
            const searchableText = [row[2], row[9]].filter(Boolean).join(' ');
            const match = searchableText.match(regex);
            if (match) {
                const seq = parseInt(match[1], 10);
                if (!isNaN(seq) && seq > maxSeq) {
                    maxSeq = seq;
                }
            }
        });
    }

    const storageKey = `fmr_invoice_seq_${prefix}`;
    const localSeq = parseInt(localStorage.getItem(storageKey) || '0', 10);
    if (!isNaN(localSeq) && localSeq > maxSeq) {
        maxSeq = localSeq;
    }

    const nextSeq = maxSeq + 1;
    localStorage.setItem(storageKey, String(nextSeq));

    return `${prefix}-${String(nextSeq).padStart(3, '0')}`;
}

function generateInvoicePDF(data) {
    if (!window.jspdf) return;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a5' });

    const existingMatch = String(data.invoiceNumber || data.details || '').match(/\b\d{8}-\d{3,}\b/);
    const invoiceNumber = existingMatch ? existingMatch[0] : getNextInvoiceNumber(data.date);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.text("SAS FMR ORLEANS", 15, 16);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text("69 Rue des Carmes, 45000 Orléans", 15, 21);
    doc.text("Tél : 07.82.34.26.25 | Mail : fmrorleans@gmail.com", 15, 25);
    doc.text("Web : https://wearefmr.fr", 15, 29);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(`Facture N° : ${invoiceNumber}`, 15, 35);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text(`Date : ${data.date}`, 15, 40);
    doc.text(`Client / Réf : ${data.client || 'Particulier'}`, 15, 45);

    doc.setDrawColor(200, 200, 200);
    doc.line(15, 49, 135, 49);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text("Description", 15, 55);
    doc.text("Total TTC", 112, 55);

    doc.setFont("helvetica", "normal");
    doc.text(`${data.name} (Réf: ${data.ref})`, 15, 62);
    doc.text(`${parseFloat(data.ttc).toFixed(2)} €`, 112, 62);

    doc.line(15, 70, 135, 70);

    doc.text(`Montant Net HT : ${parseFloat(data.ht).toFixed(2)} €`, 72, 77);
    doc.text(`TVA : ${parseFloat(data.tva).toFixed(2)} €`, 72, 82);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.text(`TOTAL TTC : ${parseFloat(data.ttc).toFixed(2)} €`, 72, 89);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(`Règlement : ${data.payment} (${data.transType})`, 15, 99);
    doc.text("Banque : Crédit Agricole — Compte N° : 72057689774", 15, 105);

    doc.setFont("helvetica", "italic");
    doc.text("Merci pour votre confiance ! — SAS FMR ORLEANS", 15, 115);

    doc.save(`Facture_${invoiceNumber}.pdf`);
}

async function ensureComptaSheetExists() {
    const details = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId); if (!details) return;
    if (!details.sheets.some(s => s.properties.title === COMPTA_SHEET_NAME)) { await googleApiManager.addSheet(state.currentSpreadsheetId, COMPTA_SHEET_NAME); await googleApiManager.appendRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!A1:L1`, COMPTA_HEADERS); }
}

async function loadComptaData() {
    await ensureComptaSheetExists(); const rawData = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!A:L`);
    if (!rawData || rawData.length < 2) { state.comptaRawRows = []; } else { state.comptaRawRows = rawData.slice(1).map((r, idx) => ({ ...r, rowIndex: idx + 2 })); }
    renderFilteredCompta(); renderDepotsBilan(); loadExpensesData(); loadProjectsFromSheet();
}

function renderFilteredCompta() {
    const period = document.getElementById('filter-compta-period')?.value || 'all'; const typeFilter = document.getElementById('filter-compta-type')?.value || ''; const paymentFilter = document.getElementById('filter-compta-payment')?.value || ''; const statusFilter = document.getElementById('filter-compta-status')?.value || '';
    const tbody = document.getElementById('compta-table-body'); if (!tbody) return;
    if (state.comptaRawRows.length === 0) { tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;">Aucune vente dans le registre.</td></tr>'; renderComptaKPIs([], 0, 0, 0, 0); return; }

    const now = new Date();
    const filtered = state.comptaRawRows.filter(r => {
        const status = r[11] || "VALID"; 
        if (statusFilter && statusFilter === "VALID" && status !== "VALID") return false;
        if (statusFilter && statusFilter === "ANNULE" && status === "VALID") return false;
        if (typeFilter && String(r[8]) !== typeFilter) return false; 
        if (paymentFilter && !String(r[7]).includes(paymentFilter)) return false;
        if (period !== 'all') { const dateStr = r[0]; const parts = dateStr.split(/[/ :]/); if (parts.length >= 3) { const rowDate = new Date(parts[2], parts[1] - 1, parts[0]); if (period === 'month' && (rowDate.getMonth() !== now.getMonth() || rowDate.getFullYear() !== now.getFullYear())) return false; if (period === 'quarter') { const qNow = Math.floor(now.getMonth() / 3); const qRow = Math.floor(rowDate.getMonth() / 3); if (qNow !== qRow || rowDate.getFullYear() !== now.getFullYear()) return false; } if (period === 'year' && rowDate.getFullYear() !== now.getFullYear()) return false; } } return true;
    });

    let html = ''; let totalTTC = 0, totalHT = 0, totalTVA = 0, totalDueDiff = 0;
    filtered.slice().reverse().forEach(r => {
        const isAnnule = (r[11] === "ANNULE" || r[11] === "AVOIR" || r[11] === "ECHANGE"); 
        const ttc = parseFloat(r[4]) || 0; const ht = parseFloat(r[5]) || 0; const tva = parseFloat(r[6]) || 0;
        const isDiff = String(r[7]).includes('Différé') && !isAnnule; const isSettled = String(r[9]).includes('SOLDE REGLÉ');
        if (!isAnnule) { totalTTC += ttc; totalHT += ht; totalTVA += tva; if (isDiff && !isSettled) { const m = String(r[9]).match(/Reste dû:\s*([\d\.]+)€/); if(m) totalDueDiff += parseFloat(m[1]) || 0; } }
        
        html += `
            <tr class="${isAnnule ? 'row-annule' : ''}">
                <td>${r[0] || '-'}</td><td><span class="product-ref-badge" style="position:static;">${r[1] || ''} | ${r[2] || '-'}</span></td><td><strong>${r[3] || '-'}</strong></td><td><span class="product-category">${r[8] || '-'}</span></td><td>${r[7] || '-'}</td><td class="text-right font-bold">${ttc.toFixed(2)} €</td><td class="text-right">${ht.toFixed(2)} €</td><td class="text-right" style="color:var(--gray);">${tva.toFixed(2)} €</td><td style="font-size:0.85rem;">${r[9] || '-'} ${isAnnule ? `<strong style="color:var(--danger);">[${r[11]}]</strong>` : ''}</td>
                <td class="text-center">
                    <button class="btn-table-action btn-table-pdf" onclick="reprintPDF(${r.rowIndex})" title="Imprimer Reçu"><i class="fas fa-file-pdf"></i></button>
                    ${isDiff ? (!isSettled ? `<button class="btn-table-action btn-table-settle" onclick="settleDeferred(${r.rowIndex})"><i class="fas fa-check"></i> Solde réglé</button>` : `<button class="btn-table-action" style="background-color: var(--gray); color:white;" onclick="unsettleDeferred(${r.rowIndex})"><i class="fas fa-undo"></i> Rétablir dû</button>`) : ''}
                    ${!isAnnule ? `<button class="btn-table-action btn-table-cancel" onclick="cancelSale(${r.rowIndex})" title="Gérer ou Annuler la vente"><i class="fas fa-undo"></i></button>` : ''}
                </td>
            </tr>`;
    });
    tbody.innerHTML = html; renderComptaKPIs(filtered, totalTTC, totalHT, totalTVA, totalDueDiff);
}

function renderComptaKPIs(rows, ttc = 0, ht = 0, tva = 0, dueDiff = 0) {
    const el = document.getElementById('compta-kpis'); if (!el) return;
    el.innerHTML = `<div class="kpi-card"><div class="kpi-icon kpi-green"><i class="fas fa-coins"></i></div><div class="kpi-info"><span class="kpi-label">CA Filtré TTC</span><span class="kpi-value">${ttc.toLocaleString('fr-FR', {minimumFractionDigits: 2})} €</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-blue"><i class="fas fa-file-invoice-dollar"></i></div><div class="kpi-info"><span class="kpi-label">Total HT (Assiette)</span><span class="kpi-value">${ht.toLocaleString('fr-FR', {minimumFractionDigits: 2})} €</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-purple"><i class="fas fa-percent"></i></div><div class="kpi-info"><span class="kpi-label">TVA Collectée</span><span class="kpi-value">${tva.toLocaleString('fr-FR', {minimumFractionDigits: 2})} €</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-orange"><i class="fas fa-clock"></i></div><div class="kpi-info"><span class="kpi-label">Créances Restantes</span><span class="kpi-value">${dueDiff.toLocaleString('fr-FR', {minimumFractionDigits: 2})} €</span></div></div>`;
}

window.settleDeferred = async function(rowIndex) {
    const row = state.comptaRawRows.find(r => r.rowIndex === rowIndex); if (!row) return;
    if (confirm("Confirmer la réception de la totalité du paiement ? Le reste dû passera à 0€.")) { const matchRest = String(row[9]).match(/Reste dû:\s*([\d\.]+)€/); const restAmount = matchRest ? matchRest[1] : '0'; const updatedDetails = String(row[9]).replace(/Payé:\s*[\d\.]+€/, `Payé: ${row[4]}€`).replace(/Reste dû:\s*([\d\.]+)\s*€/, `Reste dû: 0.00€ (SOLDE REGLÉ [prevRest:${restAmount}])`); await googleApiManager.updateRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!J${rowIndex}`, [updatedDetails]); showNotification("Paiement soldé !", "success"); loadComptaData(); }
};

window.unsettleDeferred = async function(rowIndex) {
    const row = state.comptaRawRows.find(r => r.rowIndex === rowIndex); if (!row) return;
    if (await showFMRConfirm("Confirmer la réception de la totalité du paiement ? Le reste dû passera à 0€.")) { const prevMatch = String(row[9]).match(/\[prevRest:([\d\.]+)\]/); const originalRest = prevMatch ? parseFloat(prevMatch[1]) : 0; const totalTTC = parseFloat(row[4]) || 0; const originalPaid = Math.max(0, totalTTC - originalRest).toFixed(2); const restoredDetails = String(row[9]).replace(/Payé:\s*[\d\.]+€/, `Payé: ${originalPaid}€`).replace(/Reste dû:\s*0\.00€\s*\(SOLDE REGLÉ\s*\[prevRest:[\d\.]+\]\)/, `Reste dû: ${originalRest.toFixed(2)}€`); await googleApiManager.updateRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!J${rowIndex}`, [restoredDetails]); showNotification("Montant restant dû rétabli !", "info"); loadComptaData(); }
};

window.cancelSale = function(rowIndex) {
    document.getElementById('cancel-row-idx').value = rowIndex;
    document.getElementById('cancel-type').value = 'retour';
    document.getElementById('exchange-fields').classList.add('hidden');
    const sel = document.getElementById('exch-sheet');
    if (sel) {
        sel.innerHTML = '';
        state.spreadsheetDetails.sheets.forEach(s => {
            if(![COMPTA_SHEET_NAME, PROJECTS_SHEET_NAME, EXPENSES_SHEET_NAME, CLIENTS_SHEET_NAME, PRESTATIONS_SHEET_NAME, AGENDA_SHEET_NAME].includes(s.properties.title)) {
                sel.innerHTML += `<option value="${s.properties.title}">${s.properties.title}</option>`;
            }
        });
    }
    document.getElementById('cancel-sale-modal').style.display = 'block';
};

window.reprintPDF = function(rowIndex) {
    const r = state.comptaRawRows.find(item => item.rowIndex === rowIndex); if (!r) return;
    generateInvoicePDF({ date: r[0], ref: r[2], name: r[3], ttc: r[4], ht: r[5], tva: r[6], payment: r[7], transType: r[8], client: r[9], details: r[9] });
};

function exportFEC() {
    if (state.comptaRawRows.length === 0) { showNotification("Aucune donnée comptable à exporter", "error"); return; }
    const fecHeaders = ["DatePiece", "NumeroPiece", "CompteNum", "CompteLibelle", "Debit", "Credit", "Libelle"]; const fecRows = [];
    state.comptaRawRows.filter(r => r[11] === "VALID").forEach((r, idx) => {
        const dateClean = (r[0] || "").split(' ')[0].replace(/\//g, ''); const pieceNum = `VT-${idx + 1}`; const ttc = parseFloat(r[4]) || 0; const ht = parseFloat(r[5]) || 0; const tva = parseFloat(r[6]) || 0; const desc = (r[3] || "Vente").replace(/"/g, '""');
        fecRows.push([dateClean, pieceNum, "512000", "Banque", ttc.toFixed(2), "0.00", desc]); fecRows.push([dateClean, pieceNum, "707000", "Ventes de marchandises", "0.00", ht.toFixed(2), desc]);
        if (tva > 0) { fecRows.push([dateClean, pieceNum, "445710", "TVA collectee 20%", "0.00", tva.toFixed(2), desc]); }
    });
    const csvContent = [fecHeaders.join(','), ...fecRows.map(row => row.join(','))].join('\n'); downloadFile(csvContent, `EXPORT_FEC_COMPTA_${new Date().toISOString().slice(0,10)}.csv`, 'text/csv'); showNotification("Export FEC / Comptable téléchargé !", "success");
}

function renderDepotsBilan() {
    const depotRows = state.comptaRawRows.filter(r => String(r[8]).includes('DEPOT') && r[11] === "VALID"); 
    const tbodyVendu = document.getElementById('depots-table-body'); 
    const kpiContainer = document.getElementById('depot-kpis'); 
    if (tbodyVendu && kpiContainer) {
        if (depotRows.length === 0) { tbodyVendu.innerHTML = '<tr><td colspan="7" style="text-align:center;">Aucune vente en dépôt-vente.</td></tr>'; kpiContainer.innerHTML = ''; }
        else {
            let grandTotalTTC = 0, grandTotalDuePending = 0, grandTotalDuePaid = 0, grandTotalStore = 0; let html = '';
            depotRows.slice().reverse().forEach(r => {
                const date = r[0] || '-'; const article = `${r[3] || '-'} (${r[2] || '-'})`; const ttc = parseFloat(r[4]) || 0; const details = r[9] || '';
                const ownerMatch = details.match(/Dépositaire\s*([^|\]]+)/); const dueMatch = details.match(/Dû:\s*([\d\.]+)€/); const gainMatch = details.match(/Com Boutique TTC:\s*([\d\.]+)€/); const statusMatch = details.match(/\[STATUT_DEPOT:\s*([^\]]+)\]/);
                const owner = ownerMatch ? ownerMatch[1].trim() : "Inconnu"; const due = dueMatch ? parseFloat(dueMatch[1]) || 0 : 0; const gain = gainMatch ? parseFloat(gainMatch[1]) || 0 : Math.max(0, ttc - due); const status = statusMatch ? statusMatch[1].trim() : "EN_ATTENTE";
                grandTotalTTC += ttc; grandTotalStore += gain; if (status === 'PAYE' || status === 'PAYÉ') { grandTotalDuePaid += due; } else { grandTotalDuePending += due; }
                const isPending = (status === 'EN_ATTENTE');
                html += `<tr><td>${date}</td><td><strong>${article}</strong></td><td><i class="fas fa-user-circle" style="color:var(--primary); margin-right:5px;"></i> ${owner}</td><td class="text-right font-bold">${ttc.toFixed(2)} €</td><td class="text-right" style="color:var(--danger); font-weight:700;">${due.toFixed(2)} €</td><td class="text-center">${isPending ? `<span class="product-status" style="background:#fff3e0; color:#ef6c00; padding:5px 10px;"><i class="fas fa-clock"></i> En attente</span>` : `<span class="product-status" style="background:#e8f5e9; color:#2e7d32; padding:5px 10px;"><i class="fas fa-check"></i> Part versée</span>`}</td><td class="text-center">${isPending ? `<button class="btn-table-action btn-table-settle" onclick="settleDepot(${r.rowIndex})"><i class="fas fa-hand-holding-usd"></i> Valider Versement</button>` : `<button class="btn-table-action" style="background-color: var(--gray); color:white;" onclick="unsettleDepot(${r.rowIndex})"><i class="fas fa-undo"></i> Rétablir dû</button>`}</td></tr>`;
            });
            kpiContainer.innerHTML = `<div class="kpi-card"><div class="kpi-icon kpi-purple"><i class="fas fa-handshake"></i></div><div class="kpi-info"><span class="kpi-label">CA Dépôts TTC</span><span class="kpi-value">${grandTotalTTC.toFixed(2)} €</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-orange"><i class="fas fa-hourglass-half"></i></div><div class="kpi-info"><span class="kpi-label">Reste à Verser</span><span class="kpi-value" style="color:var(--danger);">${grandTotalDuePending.toFixed(2)} €</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-green"><i class="fas fa-check-circle"></i></div><div class="kpi-info"><span class="kpi-label">Déjà Versé</span><span class="kpi-value">${grandTotalDuePaid.toFixed(2)} €</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-blue"><i class="fas fa-store"></i></div><div class="kpi-info"><span class="kpi-label">Commissions Boutique</span><span class="kpi-value">${grandTotalStore.toFixed(2)} €</span></div></div>`;
            tbodyVendu.innerHTML = html;
        }
    }

    const boutiqueBody = document.getElementById('depot-boutique-body');
    if(boutiqueBody) {
        const boutiqueItems = state.allStock.filter(item => {
            const isDepot = Object.values(item).some(v => String(v).includes('[Dépôt') || String(v).toLowerCase() === 'oui');
            const hasDepCol = Object.keys(item).some(k => k.toLowerCase().includes('déposit') && item[k] && item[k].trim() !== '');
            return isDepot || hasDepCol;
        });

        if(boutiqueItems.length === 0) {
            boutiqueBody.innerHTML = '<tr><td colspan="5" class="text-center">Aucun article en dépôt actuellement en boutique.</td></tr>';
        } else {
            boutiqueBody.innerHTML = boutiqueItems.map(item => {
                const nameKey = Object.keys(item).find(x => x.toLowerCase().includes('nom')) || Object.keys(item)[0];
                const priceKey = detectBestPriceColumn(Object.keys(item), [item]);
                const depKey = Object.keys(item).find(x => x.toLowerCase().includes('déposit'));
                let depositaire = depKey ? item[depKey] : "Inconnu";
                if(depositaire === "Inconnu" && String(item[nameKey]).includes('[Dépôt')) {
                    const m = String(item[nameKey]).match(/\[Dépôt - (.*?)\]/);
                    if(m) depositaire = m[1];
                }
                return `<tr><td><span class="product-category">${item.sheetTitle}</span></td><td><strong>${item[nameKey]}</strong></td><td><i class="fas fa-user-circle" style="color:var(--primary);"></i> ${depositaire}</td><td>${priceKey && item[priceKey] ? item[priceKey]+' €' : '-'}</td><td class="text-center"><span class="product-status" style="background:var(--info); color:white;">En Stock</span></td></tr>`;
            }).join('');
        }
    }
}

window.settleDepot = async function(rowIndex) {
    const row = state.comptaRawRows.find(r => r.rowIndex === rowIndex); if (!row) return;
    if (await showFMRConfirm("Confirmer que le dépositaire a bien reçu sa part pour cet article ?")) { let details = String(row[9]); if (details.includes('[STATUT_DEPOT: EN_ATTENTE]')) { details = details.replace('[STATUT_DEPOT: EN_ATTENTE]', '[STATUT_DEPOT: PAYE]'); } else if (!details.includes('[STATUT_DEPOT:')) { details += ' [STATUT_DEPOT: PAYE]'; } await googleApiManager.updateRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!J${rowIndex}`, [details]); showNotification("Versement confirmé !", "success"); loadComptaData(); }
};

window.unsettleDepot = async function(rowIndex) {
    const row = state.comptaRawRows.find(r => r.rowIndex === rowIndex); if (!row) return;
    if (await showFMRConfirm("Annuler ce versement et remettre l'article en attente de paiement ?")) { let details = String(row[9]); if (details.includes('[STATUT_DEPOT: PAYE]')) { details = details.replace('[STATUT_DEPOT: PAYE]', '[STATUT_DEPOT: EN_ATTENTE]'); } await googleApiManager.updateRow(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!J${rowIndex}`, [details]); showNotification("Statut remis en attente !", "info"); loadComptaData(); }
};

function checkProjectDeadlines() {
    if (!state.projects || state.projects.length === 0) return;
    const today = new Date(); today.setHours(0, 0, 0, 0); let alerts = [];
    state.projects.forEach(p => { 
        if (p.status === 'Publié' || !p.end) return; 
        const dl = parseFMRDate(p.end); 
        if (!dl) return;
        dl.setHours(0, 0, 0, 0); 
        const diffDays = Math.ceil((dl - today) / (1000 * 60 * 60 * 24)); 
        if (diffDays < 0) { alerts.push(`🚨 <strong>${p.name}</strong> : En retard (${p.end})`); } 
        else if (diffDays === 0) { alerts.push(`⚠️ <strong>${p.name}</strong> : À terminer AUJOURD'HUI`); } 
        else if (diffDays > 0 && diffDays <= 3) { alerts.push(`⏳ <strong>${p.name}</strong> : J-${diffDays} (${p.end})`); } 
    });
    if (alerts.length > 0) { const displayAlerts = alerts.slice(0, 4); let msg = displayAlerts.join('<br><br>'); if (alerts.length > 4) { msg += `<br><br><em>+ ${alerts.length - 4} autre(s) projet(s) urgent(s)</em>`; } setTimeout(() => { showNotification(`<div style="font-size: 0.95rem; line-height: 1.4;"><strong>Rappel des Deadlines :</strong><br><br>${msg}</div>`, "info"); }, 2500); }
}

// ========================================================
// SECTION PROJETS : KANBAN, CHECKLISTS, ROI & DEADLINES
// ========================================================

async function ensureProjectsSheetExists() {
    const details = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId); if (!details) return;
    if (!details.sheets.some(s => s.properties.title === PROJECTS_SHEET_NAME)) { await googleApiManager.addSheet(state.currentSpreadsheetId, PROJECTS_SHEET_NAME); await googleApiManager.appendRow(state.currentSpreadsheetId, `${PROJECTS_SHEET_NAME}!A1:N1`, PROJECTS_HEADERS); }
}

async function loadProjectsFromSheet() {
    if (!state.currentSpreadsheetId) return; await ensureProjectsSheetExists();
    const rawData = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${PROJECTS_SHEET_NAME}!A:N`);
    if (!rawData || rawData.length < 2) { state.projects = []; } else { state.projects = rawData.slice(1).map((r, idx) => ({ id: r[0] || Date.now().toString(), name: r[1] || 'Sans nom', start: r[2] || '', end: r[3] || '', status: r[4] || "Idée", desc: r[5] || '', channels: r[6] ? r[6].split(',').map(s => s.trim()).filter(Boolean) : [], budgetAds: r[7] || "0", budgetProd: r[8] || "0", driveLink: r[9] || "", plan: r[10] || "", checklist: r[11] ? JSON.parse(r[11]) : [], priority: r[12] || "Moyenne", trelloLink: r[13] || "", rowIndex: idx + 2 })); }
    
    renderKanban(); 
    if (!document.getElementById('projects-timeline')?.classList.contains('hidden')) { renderTimeline(); } 
    if (!document.getElementById('projects-history')?.classList.contains('hidden')) { renderHistory(); }
    
    initCalendar();
}

function setupProjectEvents() {
    const addProjBtn = document.getElementById('add-new-project-btn');
    if (addProjBtn) { addProjBtn.addEventListener('click', () => { document.getElementById('proj-edit-id').value = ''; document.getElementById('project-form').reset(); state.currentProjectChecklist = []; renderChecklistBuilder(); const modal = document.getElementById('project-modal'); if(modal) { modal.style.display = 'block'; setTimeout(() => document.getElementById('proj-name')?.focus(), 50); } }); }

    const templateSelect = document.getElementById('proj-template-select');
    if (templateSelect) { templateSelect.addEventListener('change', (e) => { const key = e.target.value; if (!key || !PROJECT_TEMPLATES[key]) return; const tpl = PROJECT_TEMPLATES[key]; document.getElementById('proj-name').value = tpl.name; document.getElementById('proj-desc').value = tpl.desc; document.getElementById('proj-priority').value = tpl.priority; document.getElementById('proj-budget-ads').value = tpl.budgetAds; document.getElementById('proj-budget-prod').value = tpl.budgetProd; document.querySelectorAll('input[name="proj-channels"]').forEach(cb => { cb.checked = tpl.channels.includes(cb.value); }); state.currentProjectChecklist = tpl.tasks.map(t => ({ text: t, done: false })); renderChecklistBuilder(); }); }

    const addTaskBtn = document.getElementById('add-task-item-btn'); const taskInput = document.getElementById('new-task-input');
    const handleAddTask = () => { 
        const text = taskInput?.value.trim(); 
        const assignee = document.getElementById('new-task-assignee')?.value.trim();
        if (!text) return; 
        const fullText = assignee ? `${text} (Assigné à: ${assignee})` : text;
        state.currentProjectChecklist.push({ text: fullText, done: false }); 
        taskInput.value = ''; 
        if(document.getElementById('new-task-assignee')) document.getElementById('new-task-assignee').value = '';
        renderChecklistBuilder(); 
    };
    if (addTaskBtn) addTaskBtn.addEventListener('click', handleAddTask); if (taskInput) { taskInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddTask(); } }); }

    const projForm = document.getElementById('project-form');
    if (projForm) {
        projForm.addEventListener('submit', async (e) => {
            e.preventDefault(); const submitBtn = projForm.querySelector('button[type="submit"]'); const originalBtnHtml = submitBtn ? submitBtn.innerHTML : ''; if (submitBtn) { submitBtn.classList.add('btn-success-check'); submitBtn.innerHTML = '<i class="fas fa-check"></i> Projet enregistré !'; }
            const editId = document.getElementById('proj-edit-id')?.value; const channels = Array.from(document.querySelectorAll('input[name="proj-channels"]:checked')).map(cb => cb.value);
            const projObj = [ editId || Date.now().toString(), document.getElementById('proj-name')?.value || '', document.getElementById('proj-start')?.value || '', document.getElementById('proj-end')?.value || '', document.getElementById('proj-status')?.value || 'Idée', document.getElementById('proj-desc')?.value || '', channels.join(','), parsePrice(document.getElementById('proj-budget-ads')?.value).toFixed(2), parsePrice(document.getElementById('proj-budget-prod')?.value).toFixed(2), document.getElementById('proj-drive-link')?.value || '', document.getElementById('proj-com-plan')?.value || '', JSON.stringify(state.currentProjectChecklist || []), document.getElementById('proj-priority')?.value || 'Moyenne', document.getElementById('proj-trello-link')?.value || '' ];
            await ensureProjectsSheetExists();
            if (editId) { const existing = state.projects.find(p => p.id === editId); if (existing) { await googleApiManager.updateRow(state.currentSpreadsheetId, `${PROJECTS_SHEET_NAME}!A${existing.rowIndex}:N${existing.rowIndex}`, projObj); } } else { await googleApiManager.appendRow(state.currentSpreadsheetId, `${PROJECTS_SHEET_NAME}!A:N`, projObj); }
            setTimeout(() => { document.getElementById('project-modal').style.display = 'none'; if (submitBtn) { submitBtn.classList.remove('btn-success-check'); submitBtn.innerHTML = originalBtnHtml; } showNotification("Projet synchronisé avec Google Sheets !", "success"); loadProjectsFromSheet(); }, 600);
        });
    }
}

function renderChecklistBuilder() {
    const container = document.getElementById('checklist-builder-container'); if (!container) return;
    if (state.currentProjectChecklist.length === 0) { container.innerHTML = '<span style="color:var(--gray); font-size:0.85rem; padding:4px;">Aucune tâche ajoutée.</span>'; return; }
    container.innerHTML = state.currentProjectChecklist.map((item, idx) => `
        <div class="checklist-builder-row"><span><i class="fas fa-check-square" style="color:var(--primary); margin-right:6px;"></i> ${item.text}</span><button type="button" onclick="removeChecklistBuilderTask(${idx})" style="background:none; border:none; color:var(--danger); cursor:pointer;"><i class="fas fa-trash"></i></button></div>
    `).join('');
}
window.removeChecklistBuilderTask = function(idx) { state.currentProjectChecklist.splice(idx, 1); renderChecklistBuilder(); };

window.handleDragStart = function(e, id) { e.dataTransfer.setData('application/json', JSON.stringify({id: id, type: 'project'})); e.currentTarget.classList.add('is-dragging'); };
window.handleDragEnd = function(e) { e.currentTarget.classList.remove('is-dragging'); };
window.handleDragOver = function(e) { e.preventDefault(); e.currentTarget.classList.add('drag-over'); };
window.handleDragLeave = function(e) { e.currentTarget.classList.remove('drag-over'); };

window.handleDrop = async function(e, targetStatus) {
    e.preventDefault(); e.currentTarget.classList.remove('drag-over');
    const data = e.dataTransfer.getData('application/json'); if(!data) return;
    try {
        const parsed = JSON.parse(data);
        if (parsed.type === 'project') { await updateProjectKanbanStatus(parsed.id, targetStatus); }
    } catch(err) {}
};

function renderKanban() {
    const cols = { "Idée": document.getElementById('kanban-col-idee'), "En rédaction": document.getElementById('kanban-col-redaction'), "Tourné/Créé": document.getElementById('kanban-col-tourne'), "Publié": document.getElementById('kanban-col-publie') };
    Object.values(cols).forEach(c => { if(c) c.innerHTML = ''; }); const counts = { "Idée": 0, "En rédaction": 0, "Tourné/Créé": 0, "Publié": 0 };

    state.projects.forEach(p => {
        let isArchived = false;
        if (p.status === 'Publié' && p.end) { 
            const dl = parseFMRDate(p.end);
            if (dl) {
                dl.setHours(0,0,0,0); const today = new Date(); today.setHours(0,0,0,0); 
                if (Math.floor((today - dl) / (1000 * 60 * 60 * 24)) >= 7) { isArchived = true; } 
            }
        }
        if (isArchived) return; 

        const col = cols[p.status] || cols["Idée"]; counts[p.status] = (counts[p.status] || 0) + 1;
        if (col) {
            const card = document.createElement('div'); card.className = 'kanban-card'; card.draggable = true; card.ondragstart = (e) => handleDragStart(e, p.id); card.ondragend = handleDragEnd;
            card.onclick = (e) => { if (e.target.closest('button') || e.target.closest('input') || e.target.closest('select') || e.target.closest('a')) return; openProjectDetailsModal(p.id); };

            let deadlineHtml = '';
            if (p.end) {
                const dl = parseFMRDate(p.end);
                if (dl) {
                    const today = new Date(); today.setHours(0,0,0,0); 
                    const diffDays = Math.ceil((dl - today) / (1000 * 60 * 60 * 24));
                    if (diffDays < 0) { deadlineHtml = `<span class="deadline-tag is-overdue"><i class="fas fa-exclamation-circle"></i> En retard (${p.end})</span>`; } 
                    else if (diffDays <= 3) { deadlineHtml = `<span class="deadline-tag is-approaching"><i class="fas fa-clock"></i> J-${diffDays} (${p.end})</span>`; } 
                    else { deadlineHtml = `<span class="deadline-tag"><i class="fas fa-calendar-alt"></i> ${p.end}</span>`; }
                } else {
                    deadlineHtml = `<span class="deadline-tag"><i class="fas fa-calendar-alt"></i> ${p.end}</span>`;
                }
            }

            const channelBadges = (p.channels || []).map(ch => {
                const clean = ch.trim(); let icon = 'fas fa-bullhorn'; let cls = 'evenement';
                if (clean === 'Instagram') { icon = 'fab fa-instagram'; cls = 'instagram'; } else if (clean === 'TikTok') { icon = 'fab fa-tiktok'; cls = 'tiktok'; } else if (clean === 'Newsletter') { icon = 'fas fa-envelope-open-text'; cls = 'newsletter'; } else if (clean === 'Shooting') { icon = 'fas fa-camera'; cls = 'shooting'; } else if (clean === 'Événement' || clean === 'Evenement') { icon = 'fas fa-glass-cheers'; cls = 'evenement'; } else if (clean === 'Boutique') { icon = 'fas fa-store'; cls = 'boutique'; }
                return `<span class="channel-badge ${cls}"><i class="${icon}"></i> ${clean}</span>`;
            }).join('');

            let projectSalesTotal = 0; state.comptaRawRows.forEach(r => { if (r[11] !== "ANNULE" && r[11] !== "AVOIR" && r[11] !== "ECHANGE" && String(r[9]).includes(`[ProjetID:${p.id}]`)) { projectSalesTotal += parseFloat(r[4]) || 0; } });
            const totalBudget = (parseFloat(p.budgetAds) || 0) + (parseFloat(p.budgetProd) || 0); const netROI = projectSalesTotal - totalBudget; let roiHtml = '';
            if (totalBudget > 0 || projectSalesTotal > 0) { roiHtml = `<div style="font-size:0.8rem; display:flex; justify-content:space-between; align-items:center; background:var(--light); padding:4px 8px; border-radius:6px;"><span>Budget: <strong>${totalBudget.toFixed(0)}€</strong> | Ventes: <strong>${projectSalesTotal.toFixed(0)}€</strong></span><span class="roi-metric-badge ${netROI < 0 ? 'negative' : ''}">${netROI >= 0 ? '+' : ''}${netROI.toFixed(0)}€ ROI</span></div>`; }

            let checklistHtml = '';
            if (p.checklist && p.checklist.length > 0) {
                const completedCount = p.checklist.filter(t => t.done).length;
                checklistHtml = `<div class="kanban-checklist"><div style="font-weight:700; font-size:0.8rem; display:flex; justify-content:space-between;"><span><i class="fas fa-check-double"></i> Checklist</span><span>${completedCount}/${p.checklist.length}</span></div>${p.checklist.map((t, tIdx) => {
                    let taskText = t.text; let assignHtml = '';
                    const match = taskText.match(/\(Assigné à:\s*(.*?)\)/);
                    if(match) {
                        taskText = taskText.replace(match[0], '').trim();
                        assignHtml = `<span class="assignee-tag"><i class="fas fa-user"></i> ${match[1]}</span>`;
                    }
                    return `<label class="checklist-item ${t.done ? 'done' : ''}"><input type="checkbox" ${t.done ? 'checked' : ''} onchange="toggleKanbanTask('${p.id}', ${tIdx})"><span>${taskText} ${assignHtml}</span></label>`;
                }).join('')}</div>`;
            }

            card.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;"><div class="kanban-card-title">${p.name}</div><span class="priority-tag priority-${p.priority || 'Moyenne'}">${p.priority || 'Moyenne'}</span></div>
                ${deadlineHtml}<div class="channel-tags-container">${channelBadges}</div><div style="font-size:0.85rem; color:var(--dark);">${p.desc || ''}</div>
                ${checklistHtml}${roiHtml}
                ${p.driveLink ? `<a href="${p.driveLink}" target="_blank" style="font-size:0.8rem; color:var(--info); text-decoration:none; font-weight:600; display:block; margin-top:4px;"><i class="fab fa-google-drive"></i> Rushes & Visuels HD</a>` : ''}
                ${p.trelloLink ? `<div style="margin-top: 4px;"><a href="${p.trelloLink}" target="_blank" class="trello-link"><i class="fab fa-trello"></i> Voir sur Trello</a></div>` : ''}
                <div style="display:flex; justify-content:flex-end; gap:6px; margin-top:5px; border-top:1px solid var(--border-color); padding-top:8px;">
                    <button class="btn btn-secondary" onclick="openEditProjectModal('${p.id}')" style="padding:4px 8px; font-size:11px;" title="Modifier"><i class="fas fa-pen"></i></button><button class="btn btn-secondary" onclick="deleteProjectSheet('${p.id}')" style="padding:4px 8px; font-size:11px;" title="Supprimer"><i class="fas fa-trash"></i></button>
                </div>`;
            col.appendChild(card);
        }
    });

    document.querySelectorAll('#projects-kanban .kanban-column').forEach(col => { const st = col.dataset.status; const cntEl = col.querySelector('.col-count'); if (cntEl) cntEl.textContent = counts[st] || 0; });
}

window.openProjectDetailsModal = function(id) {
    const p = state.projects.find(proj => proj.id == id); if (!p) return;
    document.getElementById('view-proj-title').innerHTML = `<i class="fas fa-bullhorn"></i> ${p.name}`; const body = document.getElementById('view-project-body');
    let projectSalesTotal = 0; state.comptaRawRows.forEach(r => { if (r[11] !== "ANNULE" && r[11] !== "AVOIR" && r[11] !== "ECHANGE" && String(r[9]).includes(`[ProjetID:${p.id}]`)) { projectSalesTotal += parseFloat(r[4]) || 0; } });
    const totalBudget = (parseFloat(p.budgetAds) || 0) + (parseFloat(p.budgetProd) || 0); const netROI = projectSalesTotal - totalBudget;
    let checklistView = '<span style="color:var(--gray);">Aucune tâche définie.</span>';
    if (p.checklist && p.checklist.length > 0) { 
        checklistView = p.checklist.map((t, idx) => {
            let taskText = t.text; let assignHtml = '';
            const match = taskText.match(/\(Assigné à:\s*(.*?)\)/);
            if(match) { taskText = taskText.replace(match[0], '').trim(); assignHtml = `<span class="assignee-tag"><i class="fas fa-user"></i> ${match[1]}</span>`; }
            return `<label class="checklist-item ${t.done ? 'done' : ''}" style="margin-bottom:6px;"><input type="checkbox" ${t.done ? 'checked' : ''} onchange="toggleKanbanTask('${p.id}', ${idx}); openProjectDetailsModal('${p.id}');"><span>${taskText} ${assignHtml}</span></label>`;
        }).join(''); 
    }

    body.innerHTML = `
        <div class="project-detail-section">
            <div class="project-detail-row">
                <div class="project-detail-box"><h5><i class="fas fa-info-circle"></i> Informations</h5><p><strong>Statut :</strong> ${p.status}</p><p><strong>Priorité :</strong> ${p.priority}</p><p><strong>Début :</strong> ${p.start || 'Non défini'}</p><p><strong>Deadline :</strong> ${p.end || 'Non définie'}</p></div>
                <div class="project-detail-box"><h5><i class="fas fa-wallet"></i> Bilan Financier & ROI</h5><p><strong>Budget Publicité (Ads) :</strong> ${parseFloat(p.budgetAds || 0).toFixed(2)} €</p><p><strong>Budget Production :</strong> ${parseFloat(p.budgetProd || 0).toFixed(2)} €</p><p><strong>CA Ventes Générées :</strong> ${projectSalesTotal.toFixed(2)} €</p><p><strong>Bilan Net (ROI) :</strong> <span class="${netROI >= 0 ? 'text-success' : 'text-danger'}" style="font-weight:bold;">${netROI >= 0 ? '+' : ''}${netROI.toFixed(2)} €</span></p></div>
            </div>
            <div class="project-detail-box"><h5><i class="fas fa-align-left"></i> Description & Objectifs</h5><p>${p.desc || 'Aucune description fournie.'}</p></div>
            <div class="project-detail-row">
                <div class="project-detail-box"><h5><i class="fas fa-check-double"></i> Checklist de Production</h5><div style="margin-top:8px; display:flex; flex-direction:column; gap:4px;">${checklistView}</div></div>
                <div class="project-detail-box"><h5><i class="fas fa-link"></i> Canaux & Liens Externes</h5><div class="channel-tags-container" style="margin-bottom:10px;">${(p.channels || []).map(ch => `<span class="channel-badge"><i class="fas fa-hashtag"></i> ${ch}</span>`).join('')}</div>${p.driveLink ? `<p><a href="${p.driveLink}" target="_blank" style="color:var(--info); font-weight:600;"><i class="fab fa-google-drive"></i> Accéder au dossier Google Drive</a></p>` : ''}${p.trelloLink ? `<p><a href="${p.trelloLink}" target="_blank" class="trello-link"><i class="fab fa-trello"></i> Tableau Trello du projet</a></p>` : ''}${!p.driveLink && !p.trelloLink ? '<p style="color:var(--gray);">Aucun lien externe.</p>' : ''}</div>
            </div>
            ${p.plan ? `<div class="project-detail-box"><h5><i class="fas fa-calendar-check"></i> Plan de Contenu / Ligne Éditoriale</h5><p style="white-space: pre-line;">${p.plan}</p></div>` : ''}
        </div>`;
    document.getElementById('view-project-modal').style.display = 'block';
};

function renderTimeline() {
    const container = document.getElementById('timeline-list'); if (!container) return;
    if (state.projects.length === 0) { container.innerHTML = '<p style="text-align:center; color:var(--gray);">Aucun projet planifié.</p>'; return; }

    const activeProjects = state.projects.filter(p => {
        if (p.status === 'Publié') return false; 
        if (!p.end) return true;
        const dl = parseFMRDate(p.end); 
        if (!dl) return true;
        dl.setHours(0,0,0,0); const today = new Date(); today.setHours(0,0,0,0);
        return Math.floor((today - dl) / (1000 * 60 * 60 * 24)) < 7;
    });

    const sorted = [...activeProjects].sort((a, b) => {
        const dA = parseFMRDate(a.end) || new Date('9999-12-31');
        const dB = parseFMRDate(b.end) || new Date('9999-12-31');
        return dA - dB;
    });

    container.innerHTML = sorted.map(p => `
        <div class="timeline-card" onclick="openProjectDetailsModal('${p.id}')" style="cursor:pointer;">
            <div><strong style="font-size:1.1rem; color:var(--secondary);">${p.name}</strong><div style="font-size:0.85rem; color:var(--gray); margin-top:3px;"><i class="fas fa-clock"></i> Deadline : <strong>${p.end || 'Non définie'}</strong> (Début : ${p.start || 'N/A'})</div></div>
            <div style="display:flex; align-items:center; gap:10px;"><span class="priority-tag priority-${p.priority || 'Moyenne'}">${p.priority}</span><span class="product-category">${p.status}</span><button class="btn btn-secondary" onclick="event.stopPropagation(); openEditProjectModal('${p.id}')" style="padding:6px 12px; font-size:12px;"><i class="fas fa-pen"></i></button></div>
        </div>`).join('');
}

function renderHistory() {
    const tbody = document.getElementById('history-table-body'); const kpiContainer = document.getElementById('history-kpis'); if (!tbody || !kpiContainer) return;
    const archivedProjects = state.projects.filter(p => {
        if (p.status !== 'Publié' || !p.end) return false;
        const dl = parseFMRDate(p.end); 
        if (!dl) return false;
        dl.setHours(0,0,0,0); const today = new Date(); today.setHours(0,0,0,0);
        return Math.floor((today - dl) / (1000 * 60 * 60 * 24)) >= 7;
    });

    if (archivedProjects.length === 0) { tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;">Aucun projet archivé (Délai de 7 jours après parution).</td></tr>'; kpiContainer.innerHTML = ''; return; }

    let totalBudget = 0, totalCA = 0, html = '';
    archivedProjects.sort((a, b) => {
        const dA = parseFMRDate(a.end) || new Date(0);
        const dB = parseFMRDate(b.end) || new Date(0);
        return dB - dA;
    }).forEach(p => {
        const budget = (parseFloat(p.budgetAds) || 0) + (parseFloat(p.budgetProd) || 0); let ca = 0;
        state.comptaRawRows.forEach(r => { if (r[11] !== "ANNULE" && r[11] !== "AVOIR" && r[11] !== "ECHANGE" && String(r[9]).includes(`[ProjetID:${p.id}]`)) { ca += parseFloat(r[4]) || 0; } });
        const roi = ca - budget; totalBudget += budget; totalCA += ca;
        html += `<tr><td><strong>${p.name}</strong></td><td>${p.end}</td><td><span class="product-category">${(p.channels || []).join(', ')}</span></td><td class="text-right">${budget.toFixed(2)} €</td><td class="text-right font-bold">${ca.toFixed(2)} €</td><td class="text-right" style="color:${roi >= 0 ? 'var(--success)' : 'var(--danger)'}; font-weight:bold;">${roi >= 0 ? '+' : ''}${roi.toFixed(2)} €</td><td class="text-center"><button class="btn-table-action" style="background-color: var(--info); color:white;" onclick="openProjectDetailsModal('${p.id}')" title="Voir bilan complet"><i class="fas fa-eye"></i></button><button class="btn-table-action btn-table-cancel" onclick="deleteProjectSheet('${p.id}')" title="Supprimer définitivement"><i class="fas fa-trash"></i></button></td></tr>`;
    });

    const totalROI = totalCA - totalBudget;
    kpiContainer.innerHTML = `<div class="kpi-card"><div class="kpi-icon kpi-blue"><i class="fas fa-archive"></i></div><div class="kpi-info"><span class="kpi-label">Projets Terminés</span><span class="kpi-value">${archivedProjects.length}</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-orange"><i class="fas fa-wallet"></i></div><div class="kpi-info"><span class="kpi-label">Total Investi</span><span class="kpi-value">${totalBudget.toFixed(2)} €</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-green"><i class="fas fa-coins"></i></div><div class="kpi-info"><span class="kpi-label">CA Total Généré</span><span class="kpi-value">${totalCA.toFixed(2)} €</span></div></div><div class="kpi-card"><div class="kpi-icon ${totalROI >= 0 ? 'kpi-green' : 'kpi-purple'}"><i class="fas fa-chart-line"></i></div><div class="kpi-info"><span class="kpi-label">ROI Net Bilan</span><span class="kpi-value" style="color:${totalROI >= 0 ? 'var(--success)' : 'var(--danger)'};">${totalROI >= 0 ? '+' : ''}${totalROI.toFixed(2)} €</span></div></div>`;
    tbody.innerHTML = html;
}

window.toggleKanbanTask = async function(projectId, taskIndex) { const proj = state.projects.find(p => p.id == projectId); if (!proj || !proj.checklist) return; proj.checklist[taskIndex].done = !proj.checklist[taskIndex].done; await googleApiManager.updateRow(state.currentSpreadsheetId, `${PROJECTS_SHEET_NAME}!L${proj.rowIndex}`, [JSON.stringify(proj.checklist)]); renderKanban(); };
window.updateProjectKanbanStatus = async function(id, newStatus) { const proj = state.projects.find(p => p.id == id); if (!proj) return; showNotification("Mise à jour de l'étape...", "info"); proj.status = newStatus; await googleApiManager.updateRow(state.currentSpreadsheetId, `${PROJECTS_SHEET_NAME}!E${proj.rowIndex}`, [newStatus]); renderKanban(); };

window.openEditProjectModal = function(id) {
    const proj = state.projects.find(p => p.id == id); if (!proj) return;
    document.getElementById('proj-edit-id').value = proj.id; document.getElementById('proj-name').value = proj.name; document.getElementById('proj-start').value = proj.start; document.getElementById('proj-end').value = proj.end; document.getElementById('proj-priority').value = proj.priority; document.getElementById('proj-status').value = proj.status; document.getElementById('proj-desc').value = proj.desc; document.getElementById('proj-budget-ads').value = proj.budgetAds; document.getElementById('proj-budget-prod').value = proj.budgetProd; document.getElementById('proj-drive-link').value = proj.driveLink; document.getElementById('proj-trello-link').value = proj.trelloLink || ''; document.getElementById('proj-com-plan').value = proj.plan;
    document.querySelectorAll('input[name="proj-channels"]').forEach(cb => { cb.checked = (proj.channels || []).includes(cb.value); });
    state.currentProjectChecklist = proj.checklist || []; renderChecklistBuilder();
    const modal = document.getElementById('project-modal'); if (modal) modal.style.display = 'block';
};

window.deleteProjectSheet = async function(id) {
    const proj = state.projects.find(p => p.id == id); if (!proj) return;
    if (await showFMRConfirm("Supprimer ce projet de Google Sheets ?")) { const sheetDetails = await googleApiManager.getSpreadsheetDetails(state.currentSpreadsheetId); const sheetObj = sheetDetails.sheets.find(s => s.properties.title === PROJECTS_SHEET_NAME); if (sheetObj) { await googleApiManager.deleteRow(state.currentSpreadsheetId, sheetObj.properties.sheetId, proj.rowIndex); showNotification("Projet supprimé !", "info"); loadProjectsFromSheet(); } }
};

// --- CARTES ET RENDU INVENTAIRE ---
function createCardHTML(item) {
    const h = state.headers; const nameKey = h.find(x => x.toLowerCase().includes('nom')) || h[0]; const priceKey = detectBestPriceColumn(h, [item]); const statusKey = h.find(x => x.toLowerCase().includes('état') || x.toLowerCase().includes('condition')); const typeKey = h.find(x => x.toLowerCase().includes('type') || x.toLowerCase().includes('catégorie')); const imgKey = h.find(x => x.toLowerCase().includes('image') || x.toLowerCase().includes('photo')); const refKey = h.find(x => x.toLowerCase().includes('ref') || x.toLowerCase().includes('code') || x.toLowerCase().includes('sku'));
    const name = item[nameKey] || 'Sans nom'; const priceVal = (priceKey && item[priceKey]) ? parsePrice(item[priceKey]) : 0; const price = priceVal > 0 ? `${priceVal.toFixed(2)}€` : ''; const status = item[statusKey] || ''; const type = item[typeKey] || ''; const ref = (refKey && item[refKey]) ? item[refKey] : '';
    let rawImg = item[imgKey] ? item[imgKey].split(',')[0].trim() : ''; let imgUrl = convertDriveImage(rawImg); const badgeText = ref || '';   

    return `<div class="product-image"><img src="${imgUrl}" alt="${name}" loading="lazy" referrerpolicy="no-referrer">${badgeText ? `<span class="product-ref-badge">${badgeText}</span>` : ''}</div><div class="product-info">${type ? `<div class="product-category">${type}</div>` : ''}<h3 class="product-title">${name}</h3><div class="product-footer" style="border:none; padding-top:5px;"><span class="product-price">${price}</span>${status ? `<span class="product-status">${status}</span>` : ''}</div><div class="card-actions"><button class="action-btn sold-btn" data-action="sold" title="Marquer comme Vendu"><i class="fas fa-shopping-bag"></i></button><button class="action-btn edit-btn" data-action="edit" title="Modifier"><i class="fas fa-pen"></i></button><button class="action-btn delete-btn" data-action="delete" title="Supprimer"><i class="fas fa-trash"></i></button></div></div><div class="product-confirm-delete"><div class="confirm-text"><i class="fas fa-exclamation-triangle"></i> Supprimer ce produit ?</div><div class="confirm-actions"><button class="btn btn-confirm-yes" data-action="confirm-del">Oui, supprimer</button><button class="btn btn-confirm-no" data-action="cancel-del">Annuler</button></div></div>`;
}

async function handleGridClick(e) {
    const moreBtn = e.target.closest('.more-btn'); const moreContent = e.target.closest('.more-content');
    if (moreBtn || moreContent) { e.preventDefault(); e.stopPropagation(); if (moreBtn) { const menu = moreBtn.nextElementSibling; document.querySelectorAll('.more-content.show').forEach(m => { if(m !== menu) m.classList.remove('show'); }); if (menu) menu.classList.toggle('show'); } return; }
    const actionBtn = e.target.closest('[data-action]') || e.target.closest('.sold-btn') || e.target.closest('.edit-btn') || e.target.closest('.delete-btn');
    if (actionBtn) {
        e.stopPropagation(); const action = actionBtn.dataset.action || (actionBtn.classList.contains('sold-btn') ? 'sold' : actionBtn.classList.contains('edit-btn') ? 'edit' : actionBtn.classList.contains('delete-btn') ? 'delete' : null); const productCard = actionBtn.closest('.product-card');
        if (action === 'open-sheet') { const card = actionBtn.closest('.folder-card'); if (card) { state.currentSheet = { id: parseInt(card.dataset.sheetId), title: card.dataset.sheetTitle }; state.view = 'products'; state.currentPage = 1; if(els.backBtn) els.backBtn.classList.remove('hidden'); const filterBar = document.getElementById('stock-filters-bar'); if (filterBar) filterBar.style.display = 'flex'; renderProductList(); updateBreadcrumbs(); } return; }
        if (productCard) {
            const rowIndex = parseInt(productCard.dataset.row, 10); const item = state.data.find(i => i.gSheetRowIndex == rowIndex);
            if (action === 'sold') { if (item) openSoldModal(rowIndex, item); return; } else if (action === 'edit') { if (item) openEditModal(rowIndex); return; } else if (action === 'delete') { productCard.classList.add('is-deleting'); return; } else if (action === 'cancel-del') { productCard.classList.remove('is-deleting'); return; } else if (action === 'confirm-del') {
                productCard.style.opacity = '0.5'; productCard.style.pointerEvents = 'none'; const success = await googleApiManager.deleteRow(state.currentSpreadsheetId, state.currentSheet.id, rowIndex);
                if(success) { const savedScroll = window.scrollY; await renderProductList(); window.scrollTo(0, savedScroll); } else { productCard.style.opacity = '1'; productCard.style.pointerEvents = 'auto'; productCard.classList.remove('is-deleting'); } return;
            }
        }
    }
    const folderCard = e.target.closest('.folder-card');
    if (folderCard && state.view === 'sheets') { state.currentSheet = { id: parseInt(folderCard.dataset.sheetId), title: folderCard.dataset.sheetTitle }; state.view = 'products'; state.currentPage = 1; if(els.backBtn) els.backBtn.classList.remove('hidden'); const filterBar = document.getElementById('stock-filters-bar'); if (filterBar) filterBar.style.display = 'flex'; renderProductList(); updateBreadcrumbs(); return; }
    const productCard = e.target.closest('.product-card');
    if (productCard && !productCard.classList.contains('is-deleting')) { const rowIndex = parseInt(productCard.dataset.row, 10); openViewModal(rowIndex); }
}

// --- NAVIGATION ET CORE ---
function handleNav(e) {
    e.preventDefault(); document.querySelectorAll('nav a').forEach(a => a.classList.remove('active')); document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    const targetA = e.target.closest('a'); targetA.classList.add('active'); const tab = targetA.dataset.tab; const tabEl = document.getElementById(tab); if(tabEl) tabEl.classList.add('active');
    if(els.fab) els.fab.style.display = (tab === 'stock') ? 'block' : 'none';
    
    if(tab === 'stock') { if(state.view === 'sheets') renderSheetList(); else renderProductList(); }
    if(tab === 'stats') initStatsDashboard();
    if(tab === 'form') initFormTab();
    if(tab === 'compta') loadComptaData();
    if(tab === 'expenses') loadExpensesData();
    if(tab === 'depots') renderDepotsBilan();
    if(tab === 'projects') loadProjectsFromSheet();
    if(tab === 'clients') { renderClientsList(); }
    if(tab === 'commandes') { renderPrestationsKanban(); }
    if(tab === 'agenda') { setTimeout(() => { initCalendar(); }, 100); }
}

function convertDriveImage(url) { if (!url) return 'https://placehold.co/400x300/e6e6e6/1d1d1d?text=No+Image'; const idRegex = /[-\w]{25,}/; const match = url.match(idRegex); if (match && (url.includes('drive.google.com') || url.includes('docs.google.com'))) { return `https://drive.google.com/thumbnail?id=${match[0]}&sz=w1000`; } return url; }
function parsePrice(str) { if (!str) return 0; let clean = String(str).replace(/\s/g, '').replace(/€/g, '').replace(/eur/i, '').replace(',', '.'); const match = clean.match(/(\d+[.,]?\d*)/); if(match) clean = match[0]; let val = parseFloat(clean); return isNaN(val) ? 0 : val; }
function detectBestPriceColumn(headers, sampleRows) { const isInvalid = (h) => h.match(/lieu|place|date|statut|status/i); let key = headers.find(h => !isInvalid(h) && (h.match(/final|estim|public|pv|selling|sold/i) || h.match(/vente/i))); if(key) return key; key = headers.find(h => !isInvalid(h) && h.match(/prix|price|valeur|montant|tarif|ttc|ht|cout|coût/i) && !h.match(/sourc|achat|cost|buy/i)); if(key) return key; key = headers.find(h => !isInvalid(h) && h.match(/prix|price|valeur|montant|tarif|ttc|ht|cout|coût/i)); if(key) return key; return null; }

function findHeadersAndData(rawData) {
    if (!rawData || rawData.length === 0) return { headers: [], rows: [] }; const keywords = ['ref', 'prix', 'price', 'type', 'marque', 'stock', 'couleur', 'taille', 'status', 'statut']; let bestRowIndex = 0; let maxMatches = 0;
    for (let i = 0; i < Math.min(rawData.length, 5); i++) { const row = rawData[i]; let matches = 0; row.forEach(cell => { if (cell && typeof cell === 'string') { if (keywords.some(k => cell.toLowerCase().includes(k))) matches++; } }); if (matches > maxMatches) { maxMatches = matches; bestRowIndex = i; } }
    const headers = rawData[bestRowIndex]; const rows = rawData.slice(bestRowIndex + 1); const objectRows = rows.map((row, idx) => { let obj = { gSheetRowIndex: bestRowIndex + 1 + idx + 1 }; headers.forEach((h, i) => { if(h) obj[h] = row[i]; }); return obj; }); return { headers, rows: objectRows };
}

function updateAuthState(loggedIn) {
    if (loggedIn) {
        if (els.loginOverlay) els.loginOverlay.classList.add('hidden');
        if (state.currentSpreadsheetId) { if (els.sheetPrompt) els.sheetPrompt.classList.add('hidden'); if (els.app) els.app.style.display = 'block'; loadSpreadsheet(state.currentSpreadsheetId); } else { if (els.sheetPrompt) els.sheetPrompt.classList.remove('hidden'); if (els.app) els.app.style.display = 'none'; }
    } else {
        if (els.loginOverlay) els.loginOverlay.classList.remove('hidden'); if (els.sheetPrompt) els.sheetPrompt.classList.add('hidden'); if (els.app) els.app.style.display = 'none'; state.currentSpreadsheetId = null;
    }
}

async function loadSpreadsheet(id) {
    if (!id) return;
    resetStatsView();
    showNotification("Chargement et synchronisation globale...", "info");
    const details = await googleApiManager.getSpreadsheetDetails(id);
    if (details) {
        state.currentSpreadsheetId = id; localStorage.setItem('spreadsheetId', id); state.spreadsheetDetails = details;
        if (els.sheetPrompt) els.sheetPrompt.classList.add('hidden'); if (els.app) els.app.style.display = 'block';
        state.view = 'sheets'; renderSheetList(); updateBreadcrumbs(); preloadAllDataInBackground();
    } else { if (els.sheetPrompt) els.sheetPrompt.classList.remove('hidden'); }
}

async function preloadAllDataInBackground() {
    try {
        await ensureComptaSheetExists(); const comptaRaw = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${COMPTA_SHEET_NAME}!A:L`); state.comptaRawRows = (comptaRaw && comptaRaw.length >= 2) ? comptaRaw.slice(1).map((r, idx) => ({ ...r, rowIndex: idx + 2 })) : [];
        await ensureExpensesSheetExists(); const expensesRaw = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${EXPENSES_SHEET_NAME}!A:I`); state.expensesRawRows = (expensesRaw && expensesRaw.length >= 2) ? expensesRaw.slice(1).map((r, idx) => ({ id: r[0] || Date.now().toString(), date: r[1] || '', cat: r[2] || 'Autre', desc: r[3] || 'Charge', ttc: parseFloat(r[4]) || 0, ht: parseFloat(r[5]) || 0, tva: parseFloat(r[6]) || 0, payment: r[7] || 'Carte', projectId: r[8] || '', rowIndex: idx + 2 })) : [];
        await ensureProjectsSheetExists(); const projectsRaw = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${PROJECTS_SHEET_NAME}!A:N`); state.projects = (projectsRaw && projectsRaw.length >= 2) ? projectsRaw.slice(1).map((r, idx) => ({ id: r[0] || Date.now().toString(), name: r[1] || 'Sans nom', start: r[2] || '', end: r[3] || '', status: r[4] || "Idée", desc: r[5] || '', channels: r[6] ? r[6].split(',').map(s => s.trim()).filter(Boolean) : [], budgetAds: r[7] || "0", budgetProd: r[8] || "0", driveLink: r[9] || "", plan: r[10] || "", checklist: r[11] ? JSON.parse(r[11]) : [], priority: r[12] || "Moyenne", trelloLink: r[13] || "", rowIndex: idx + 2 })) : [];
        await ensureClientsSheetExists(); const clientsRaw = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${CLIENTS_SHEET_NAME}!A:F`); state.clients = (clientsRaw && clientsRaw.length >= 2) ? clientsRaw.slice(1).filter(r => r && r.some(c => c && String(c).trim() !== '')).map((r, i) => mapClientRow(r, i)) : [];
        await ensurePrestationsSheetExists(); const prestRaw = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${PRESTATIONS_SHEET_NAME}!A:L`); state.prestations = (prestRaw && prestRaw.length >= 2) ? prestRaw.slice(1).map((r, i) => ({ id: r[0], clientId: r[1], date: r[2], demande: r[3], status: r[4]||'À traiter', prix: r[5], avancement: r[6], paiement: r[7]||'Non payé', typePrest: r[8]||'Standard', photoPiece: r[9]||'', modifications: r[10]||'', mesures: r[11]||'', rowIndex: i+2 })) : [];
        await ensureAgendaSheetExists(); const agendaRaw = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${AGENDA_SHEET_NAME}!A:F`); state.agenda = (agendaRaw && agendaRaw.length >= 2) ? agendaRaw.slice(1).map((r, i) => ({ id: r[0], title: r[1], start: r[2], end: r[3], type: r[4], desc: r[5], rowIndex: i+2 })) : [];
        
        const allSheets = state.spreadsheetDetails.sheets.filter(s => ![COMPTA_SHEET_NAME, PROJECTS_SHEET_NAME, EXPENSES_SHEET_NAME, CLIENTS_SHEET_NAME, PRESTATIONS_SHEET_NAME, AGENDA_SHEET_NAME].includes(s.properties.title));
        const ranges = allSheets.map(s => `'${s.properties.title.replace(/'/g, "''")}'!A:Z`);
        const stockData = await googleApiManager.getBatchSheetData(state.currentSpreadsheetId, ranges);
        state.allStock = [];
        if(stockData) {
            stockData.forEach((res, index) => {
                if(res.values && res.values.length > 1) {
                    const headers = res.values[0];
                    const rows = res.values.slice(1);
                    rows.forEach((r, idx) => {
                        let obj = { sheetTitle: allSheets[index].properties.title, gSheetRowIndex: idx + 2 };
                        headers.forEach((h, i) => { obj[h] = r[i]; });
                        state.allStock.push(obj);
                    });
                }
            });
        }
        
        console.log("Synchronisation globale en arrière-plan réussie."); checkProjectDeadlines();
    } catch (err) { console.error("Erreur lors de la synchronisation globale en arrière-plan :", err); }
}

function handleChangeSheet() { if(confirm("Changer de fichier Google Sheet ?")) { state.currentSpreadsheetId = null; localStorage.removeItem('spreadsheetId'); updateAuthState(true); } }
function goBack() { state.view = 'sheets'; state.currentSheet = null; renderSheetList(); updateBreadcrumbs(); if (els.backBtn) els.backBtn.classList.add('hidden'); const filterBar = document.getElementById('stock-filters-bar'); if (filterBar) filterBar.style.display = 'none'; if (els.search) els.search.value = ''; state.currentPage = 1; const pag = document.getElementById('pagination-controls'); if (pag) pag.innerHTML = ''; }
function updateBreadcrumbs() { if(!state.currentSpreadsheetId) return; const root = state.spreadsheetDetails?.properties?.title || 'Spreadsheet'; if(state.view === 'sheets') { if(els.breadcrumbs) els.breadcrumbs.innerHTML = `<span class="current-folder">${root}</span>`; if(els.title) els.title.innerHTML = `<i class="fas fa-book"></i> ${root}`; } else { if(els.breadcrumbs) els.breadcrumbs.innerHTML = `<a href="#" onclick="goBack()">${root}</a> / <span class="current-folder">${state.currentSheet.title}</span>`; if(els.title) els.title.innerHTML = `<i class="fas fa-folder-open"></i> ${state.currentSheet.title}`; } updateHeaderActions();  }
function updateHeaderActions() { const btnImp = document.getElementById('header-btn-import'); const btnExp = document.getElementById('header-btn-export'); if (!btnExp) return; const btnExpText = btnExp.querySelector('span'); if (state.view === 'sheets') { if (btnImp) btnImp.style.display = 'none'; if (btnExpText) btnExpText.textContent = "Tout Exporter"; } else { if (btnImp) btnImp.style.display = 'inline-flex'; if (btnExpText) btnExpText.textContent = "Exporter Dossier"; } }
function handleExportClick() { if (state.view === 'sheets') exportGlobalCSV(); else exportLocalCSV(); }

function renderSheetList() {
    if(!els.grid) return; els.grid.innerHTML = '<div class="loading-overlay-grid"><i class="fas fa-circle-notch spinner-icon"></i><span>Chargement des dossiers...</span></div>'; const pag = document.getElementById('pagination-controls'); if (pag) pag.innerHTML = ''; updateHeaderActions(); if (!state.spreadsheetDetails) return; els.grid.innerHTML = '';
    state.spreadsheetDetails.sheets.forEach(sheet => {
        const title = sheet.properties.title; if([COMPTA_SHEET_NAME, PROJECTS_SHEET_NAME, EXPENSES_SHEET_NAME, CLIENTS_SHEET_NAME, PRESTATIONS_SHEET_NAME, AGENDA_SHEET_NAME].includes(title)) return; const sheetId = sheet.properties.sheetId; const card = document.createElement('div'); card.className = 'folder-card'; card.setAttribute('data-sheet-id', sheetId); card.setAttribute('data-sheet-title', title);
        card.innerHTML = `<div class="folder-icon-display"><i class="fas fa-folder"></i></div><div class="folder-details"><h3>${title}</h3><p id="sheet-count-${sheetId}" style="color:var(--gray); font-size:0.9em;"><i class="fas fa-circle-notch fa-spin"></i></p></div><div class="more-menu folder-actions"><button class="more-btn" type="button"><i class="fas fa-cog"></i></button><div class="more-content"><button class="more-item" type="button" onclick="window.openRenameModal(event, '${sheetId}', '${title}')"><i class="fas fa-edit"></i> Renommer</button><button class="more-item" type="button" onclick="window.deleteFolderSheet(event, '${sheetId}', '${title}')" style="color:var(--danger);"><i class="fas fa-trash"></i> Supprimer</button></div></div>`; els.grid.appendChild(card);
    }); updateSheetRealCounts(); updateCarouselControls();
}

window.deleteFolderSheet = async function(e, sheetId, title) {
    e.preventDefault(); e.stopPropagation(); document.querySelectorAll('.more-content.show').forEach(m => m.classList.remove('show'));
    if (await showFMRConfirm(`Voulez-vous vraiment supprimer définitivement le dossier "${title}" et tout son contenu ?`)) {
        showNotification(`Suppression du dossier ${title}...`, "info");
        try { const sheetIdInt = parseInt(sheetId, 10); await googleApiManager.gapi.client.sheets.spreadsheets.batchUpdate({ spreadsheetId: state.currentSpreadsheetId, resource: { requests: [{ deleteSheet: { sheetId: sheetIdInt } }] } }); showNotification(`Dossier "${title}" supprimé avec succès !`, "success"); loadSpreadsheet(state.currentSpreadsheetId); } catch (err) { showNotification("Erreur lors de la suppression du dossier.", "error"); }
    }
};

async function updateSheetRealCounts() {
    if (!state.spreadsheetDetails || !state.spreadsheetDetails.sheets) return; const sheets = state.spreadsheetDetails.sheets.filter(s => ![COMPTA_SHEET_NAME, PROJECTS_SHEET_NAME, EXPENSES_SHEET_NAME, CLIENTS_SHEET_NAME, PRESTATIONS_SHEET_NAME, AGENDA_SHEET_NAME].includes(s.properties.title)); const ranges = sheets.map(s => `'${s.properties.title.replace(/'/g, "''")}'!A:E`); const data = await googleApiManager.getBatchSheetData(state.currentSpreadsheetId, ranges);
    if (data) { data.forEach((rangeData, index) => { const sheetId = sheets[index].properties.sheetId; let count = 0; if(rangeData.values) { const nonEmptyRows = rangeData.values.filter(row => row.some(cell => cell && cell.toString().trim() !== '')).length; count = Math.max(0, nonEmptyRows - 1); } const countEl = document.getElementById(`sheet-count-${sheetId}`); if (countEl) countEl.textContent = `${count} produit${count > 1 ? 's' : ''}`; }); }
}

async function renderProductList() {
    if (!state.currentSheet || !els.grid) return; updateHeaderActions(); els.grid.innerHTML = '<div class="loading-overlay-grid"><i class="fas fa-circle-notch spinner-icon"></i><span>Synchronisation des produits...</span></div>';
    const rawData = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${state.currentSheet.title}!A:Z`);
    if(!rawData || rawData.length === 0) { els.grid.innerHTML = '<div class="no-products"><p>Dossier vide.</p></div>'; const pag = document.getElementById('pagination-controls'); if (pag) pag.innerHTML = ''; state.headers = []; state.data = []; updateCarouselControls(); return; }
    const processed = findHeadersAndData(rawData); state.headers = processed.headers; state.data = processed.rows;
    const term = (els.search?.value || '').toLowerCase(); const priceFilter = document.getElementById('filter-stock-price')?.value || ''; const sortFilter = document.getElementById('filter-stock-sort')?.value || 'default'; const priceKey = detectBestPriceColumn(state.headers, state.data);
    let filtered = state.data.filter(item => { const matchesTerm = Object.values(item).some(v => String(v).toLowerCase().includes(term)); if (!matchesTerm) return false; if (priceFilter && priceKey) { const p = parsePrice(item[priceKey]); if (priceFilter === "0-30" && (p < 0 || p > 30)) return false; if (priceFilter === "30-70" && (p <= 30 || p > 70)) return false; if (priceFilter === "70-150" && (p <= 70 || p > 150)) return false; if (priceFilter === "150+" && p <= 150) return false; } return true; });
    if (sortFilter === "price-asc" && priceKey) { filtered.sort((a, b) => parsePrice(a[priceKey]) - parsePrice(b[priceKey])); } else if (sortFilter === "price-desc" && priceKey) { filtered.sort((a, b) => parsePrice(b[priceKey]) - parsePrice(a[priceKey])); } else if (sortFilter === "name-asc") { const nameKey = state.headers.find(x => x.toLowerCase().includes('nom')) || state.headers[0]; filtered.sort((a, b) => String(a[nameKey] || '').localeCompare(String(b[nameKey] || ''))); }
    const totalItems = filtered.length; const totalPages = Math.ceil(totalItems / state.itemsPerPage); if (state.currentPage > totalPages) state.currentPage = totalPages || 1; if (state.currentPage < 1) state.currentPage = 1;
    const start = (state.currentPage - 1) * state.itemsPerPage; const end = start + state.itemsPerPage; const paginatedItems = filtered.slice(start, end); els.grid.innerHTML = ''; 
    if(totalItems === 0) { els.grid.innerHTML = '<div class="no-products"><p>Aucun résultat.</p></div>'; const pag = document.getElementById('pagination-controls'); if (pag) pag.innerHTML = ''; updateCarouselControls(); return; }
    paginatedItems.forEach(item => { const card = document.createElement('div'); card.className = 'product-card'; card.dataset.row = item.gSheetRowIndex; card.innerHTML = createCardHTML(item); els.grid.appendChild(card); }); renderPaginationControls(totalPages); updateCarouselControls();
}

function renderPaginationControls(totalPages) {
    const container = document.getElementById('pagination-controls'); if (!container) return; container.innerHTML = ''; if (totalPages <= 1) return;
    const createBtn = (iconOrText, targetPage, isDisabled = false, isActive = false) => { const btn = document.createElement('button'); btn.className = `page-btn ${isActive ? 'active' : ''}`; btn.innerHTML = iconOrText; if (isDisabled) btn.disabled = true; if (!isDisabled && !isActive) { btn.onclick = () => { state.currentPage = targetPage; renderProductList(); window.scrollTo({ top: 0, behavior: 'smooth' }); }; } container.appendChild(btn); };
    createBtn('<i class="fas fa-angle-left"></i>', state.currentPage - 1, state.currentPage === 1); for (let i = 1; i <= totalPages; i++) { createBtn(i, i, false, state.currentPage === i); } createBtn('<i class="fas fa-angle-right"></i>', state.currentPage + 1, state.currentPage === totalPages);
}

function openViewModal(rowIdx) {
    const item = state.data.find(i => i.gSheetRowIndex == rowIdx); if (!item) return; const body = document.getElementById('view-product-body'); const imgKey = state.headers.find(x => x.toLowerCase().includes('image')); let raw = item[imgKey] ? item[imgKey].split(',')[0].trim() : ''; let url = convertDriveImage(raw); let html = '';
    state.headers.forEach(h => { if(h !== 'gSheetRowIndex' && h !== imgKey) { html += `<div class="detail-row"><div class="detail-label">${h}</div><div class="detail-value">${item[h]||'-'}</div></div>`; } }); if (body) body.innerHTML = `<div class="detail-view-container"><div class="detail-image"><img src="${url}" referrerpolicy="no-referrer"></div><div class="detail-info">${html}</div></div>`; const modal = document.getElementById('view-product-modal'); if (modal) modal.style.display='block';
}

function openAddModal() {
    if(!state.currentSheet) { showNotification("Ouvrez d'abord un dossier !", "error"); return; } const container = document.querySelector('#add-product-modal .modal-body');
    if (container) { container.innerHTML = `<form id="add-form"><div class="dynamic-fields-grid">${buildFields(state.headers)}</div><div class="modal-footer"><button type="submit" class="btn btn-finish">Ajouter</button></div></form>`; document.getElementById('add-form').onsubmit = async (e) => { e.preventDefault(); const vals = state.headers.map((h, i) => document.getElementById(`field-${i}`).value); if(await googleApiManager.appendRow(state.currentSpreadsheetId, `${state.currentSheet.title}!A:A`, vals)) { showNotification("Produit ajouté !", "success"); document.getElementById('add-product-modal').style.display='none'; renderProductList(); } }; }
    const modal = document.getElementById('add-product-modal'); if (modal) modal.style.display='block';
}

function openEditModal(rowIdx) {
    const item = state.data.find(i => i.gSheetRowIndex == rowIdx); const container = document.querySelector('#edit-modal .modal-body');
    if (container) { container.innerHTML = `<form id="edit-form"><div class="dynamic-fields-grid">${buildFields(state.headers, item)}</div><div class="modal-footer"><button type="submit" class="btn btn-finish">Sauvegarder</button></div></form>`; document.getElementById('edit-form').onsubmit = async (e) => { e.preventDefault(); const vals = state.headers.map((h, i) => document.getElementById(`field-${i}`).value); const endCol = String.fromCharCode(64 + state.headers.length); if(await googleApiManager.updateRow(state.currentSpreadsheetId, `${state.currentSheet.title}!A${rowIdx}:${endCol}${rowIdx}`, vals)) { document.getElementById('edit-modal').style.display='none'; const savedScroll = window.scrollY; await renderProductList(); window.scrollTo(0, savedScroll); } }; }
    const modal = document.getElementById('edit-modal'); if (modal) modal.style.display='block';
}

function buildFields(headers, data) { return headers.map((h, i) => { const val = data ? (data[h]||'') : ''; const safeVal = String(val).replace(/"/g, '&quot;'); const lower = h.toLowerCase(); let input = `<input type="text" id="field-${i}" value="${safeVal}">`; if(lower.includes('desc')) input = `<textarea id="field-${i}" rows="3">${val}</textarea>`; return `<div class="form-group"><label>${h}</label>${input}</div>`; }).join(''); }

function initFormTab() {
    const selector = document.getElementById('form-sheet-select'); if (!selector) return; selector.innerHTML = '<option value="">-- Choisir un dossier --</option>'; if (!state.spreadsheetDetails) return;
    state.spreadsheetDetails.sheets.forEach(sheet => { if([COMPTA_SHEET_NAME, PROJECTS_SHEET_NAME, EXPENSES_SHEET_NAME, CLIENTS_SHEET_NAME, PRESTATIONS_SHEET_NAME, AGENDA_SHEET_NAME].includes(sheet.properties.title)) return; const opt = document.createElement('option'); opt.value = sheet.properties.title; opt.textContent = sheet.properties.title; if (state.currentSheet && state.currentSheet.title === sheet.properties.title) opt.selected = true; selector.appendChild(opt); });
    if (selector.value) handleFormSheetChange({ target: selector });
}

async function handleFormSheetChange(e) {
    const sheetTitle = e.target.value; const container = document.getElementById('form-dynamic-container'); const submitBtn = document.getElementById('form-submit-btn');
    if (!sheetTitle) { if(container) container.innerHTML = '<p style="color:var(--gray); grid-column: 1/-1; text-align:center;">Veuillez sélectionner un dossier.</p>'; if(submitBtn) submitBtn.disabled = true; return; }
    if(container) container.innerHTML = '<p style="grid-column:1/-1; text-align:center;"><i class="fas fa-circle-notch fa-spin"></i> Chargement des champs...</p>';
    const rawData = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${sheetTitle}!A1:Z2`); if (!rawData || rawData.length === 0) { if(container) container.innerHTML = '<p style="color:var(--danger); grid-column:1/-1;">Erreur dossier vide.</p>'; return; }
    const headers = rawData[0]; state.formHeaders = headers; if(container) { container.innerHTML = headers.map((h, i) => { const lower = h.toLowerCase(); let input = `<input type="text" id="main-field-${i}">`; if(lower.includes('desc')) input = `<textarea id="main-field-${i}" rows="3"></textarea>`; return `<div class="form-group"><label>${h}</label>${input}</div>`; }).join(''); }
    if(submitBtn) submitBtn.disabled = false;
}

async function handleMainFormSubmit(e) {
    e.preventDefault(); const sheetTitle = document.getElementById('form-sheet-select')?.value; const submitBtn = document.getElementById('form-submit-btn'); if (!sheetTitle || state.formHeaders.length === 0) return;
    const values = state.formHeaders.map((h, i) => document.getElementById(`main-field-${i}`).value);
    
    const isDepot = document.getElementById('is-depot-vente')?.value === 'Oui';
    const depositaire = document.getElementById('nom-depositaire')?.value || '';
    const depotIdx = state.formHeaders.findIndex(h => h.toLowerCase().includes('dépôt') || h.toLowerCase().includes('depot'));
    const depositaireIdx = state.formHeaders.findIndex(h => h.toLowerCase().includes('dépositaire') || h.toLowerCase().includes('depositaire'));
    if (isDepot) {
        if (depotIdx >= 0) values[depotIdx] = 'Oui';
        if (depositaireIdx >= 0) values[depositaireIdx] = depositaire;
        else if (depotIdx < 0 && depositaireIdx < 0) {
            const nameIdx = state.formHeaders.findIndex(h => h.toLowerCase().includes('nom'));
            if (nameIdx >= 0) values[nameIdx] += ` [Dépôt - ${depositaire}]`;
        }
    }

    if(submitBtn) submitBtn.disabled = true; const success = await googleApiManager.appendRow(state.currentSpreadsheetId, `${sheetTitle}!A:A`, values);
    if (success) { showNotification("Article enregistré !", "success"); state.formHeaders.forEach((h, i) => { const el = document.getElementById(`main-field-${i}`); if(el) el.value = ''; }); if(document.getElementById('nom-depositaire')) document.getElementById('nom-depositaire').value = ''; } if(submitBtn) submitBtn.disabled = false;
}

async function handleAddSheet(e) {
    e.preventDefault(); const name = document.getElementById('sheet-name')?.value.trim(); const template = document.getElementById('sheet-template')?.value; const customHeaders = document.getElementById('custom-headers')?.value; if(!name) return;
    const submitBtn = document.querySelector('#create-sheet-form button[type="submit"]'); if (submitBtn) submitBtn.disabled = true;
    if (await googleApiManager.addSheet(state.currentSpreadsheetId, name)) {
        let headersToWrite = []; if (template === 'custom') { headersToWrite = customHeaders.split(',').map(s => s.trim()).filter(Boolean); } else if (template) { const rawData = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${template}!A1:Z1`); if (rawData && rawData.length > 0) { headersToWrite = rawData[0]; } }
        if (headersToWrite.length > 0) { await googleApiManager.appendRow(state.currentSpreadsheetId, `${name}!A:A`, headersToWrite); }
        showNotification(`Dossier "${name}" et son formulaire créés !`, "success"); loadSpreadsheet(state.currentSpreadsheetId); const m = document.getElementById('create-sheet-modal'); if (m) m.style.display = 'none'; document.getElementById('create-sheet-form').reset();
    } else { showNotification("Erreur lors de la création du dossier.", "error"); } if (submitBtn) submitBtn.disabled = false;
}

window.openRenameModal = function(e, id, currentName) { e.preventDefault(); e.stopPropagation(); document.getElementById('rename-sheet-id').value = id; document.getElementById('rename-sheet-name').value = currentName; const m = document.getElementById('rename-modal'); if(m) m.style.display = 'block'; };
async function handleRenameSubmit(e) { e.preventDefault(); const id = document.getElementById('rename-sheet-id')?.value; const newName = document.getElementById('rename-sheet-name')?.value; const m = document.getElementById('rename-modal'); if(m) m.style.display = 'none'; if (newName && id) { if(await googleApiManager.renameSheet(state.currentSpreadsheetId, id, newName)) loadSpreadsheet(state.currentSpreadsheetId); } }
function exportLocalCSV() { if(!state.currentSheet || state.data.length === 0) { showNotification("Dossier vide ou non chargé", "error"); return; } const csvContent = generateCSVFromData(state.headers, state.data); downloadFile(csvContent, `${state.currentSheet.title}_export.csv`, 'text/csv'); }

async function exportGlobalCSV() {
    showNotification("Préparation de l'export global...", "info"); const sheets = state.spreadsheetDetails.sheets.filter(s => ![COMPTA_SHEET_NAME, PROJECTS_SHEET_NAME, EXPENSES_SHEET_NAME, CLIENTS_SHEET_NAME, PRESTATIONS_SHEET_NAME, AGENDA_SHEET_NAME].includes(s.properties.title)); const ranges = sheets.map(s => `'${s.properties.title.replace(/'/g, "''")}'!A:Z`); const batchData = await googleApiManager.getBatchSheetData(state.currentSpreadsheetId, ranges); if (!batchData) { showNotification("Erreur de récupération des données", "error"); return; }
    let mergedData = []; let masterHeaders = []; batchData.forEach(res => { if(res.values && res.values.length > 0) { if(res.values[0].length > masterHeaders.length) masterHeaders = res.values[0]; } }); masterHeaders = ['Source_Dossier', ...masterHeaders]; mergedData.push(masterHeaders);
    batchData.forEach((res, index) => { const title = sheets[index].properties.title; const rows = res.values || []; if(rows.length < 2) return; const headers = rows[0]; const data = rows.slice(1); data.forEach(row => { let newRow = new Array(masterHeaders.length).fill(""); newRow[0] = title; row.forEach((cell, idx) => { newRow[idx + 1] = cell; }); mergedData.push(newRow); }); });
    const csvContent = mergedData.map(row => { return row.map(cell => { let val = String(cell || ""); if (val.includes(',') || val.includes('"') || val.includes('\n')) { val = `"${val.replace(/"/g, '""')}"`; } return val; }).join(','); }).join('\n');
    downloadFile(csvContent, `GLOBAL_EXPORT_${new Date().toISOString().slice(0,10)}.csv`, 'text/csv'); showNotification("Export Global terminé !", "success");
}

async function importCSV(file) { if(!state.currentSheet) { showNotification("Ouvrez d'abord un dossier !", "error"); return; } const reader = new FileReader(); reader.onload = async (e) => { const text = e.target.result; const rows = parseCSVString(text); if(rows.length < 2) { showNotification("Fichier CSV vide ou invalide", "error"); return; } showNotification(`Import de ${rows.length-1} lignes en cours...`, "info"); const dataToAppend = rows.slice(1); let count = 0; for (const rowVal of dataToAppend) { if(rowVal.length === 0 || (rowVal.length === 1 && rowVal[0] === '')) continue; await googleApiManager.appendRow(state.currentSpreadsheetId, `${state.currentSheet.title}!A:A`, rowVal); count++; } showNotification(`Import terminé (${count} produits)`, "success"); document.getElementById('header-csv-input').value = ""; renderProductList(); }; reader.readAsText(file); }
function generateCSVFromData(headers, data) { const headerRow = headers; const dataRows = data.map(item => { return headers.map(h => { let val = item[h] || ""; if (typeof val === 'string' && (val.includes(',') || val.includes('"') || val.includes('\n'))) { val = `"${val.replace(/"/g, '""')}"`; } return val; }); }); return [headerRow.join(','), ...dataRows.map(r => r.join(','))].join('\n'); }
function parseCSVString(str) { const arr = []; let quote = false; let col, c; for (let row = col = c = 0; c < str.length; c++) { let cc = str[c], nc = str[c+1]; arr[row] = arr[row] || []; arr[row][col] = arr[row][col] || ''; if (cc == '"' && quote && nc == '"') { arr[row][col] += cc; ++c; continue; } if (cc == '"') { quote = !quote; continue; } if (cc == ',' && !quote) { ++col; continue; } if (cc == '\r' && nc == '\n' && !quote) { ++row; col = 0; ++c; continue; } if (cc == '\n' && !quote) { ++row; col = 0; continue; } if (cc == '\r' && !quote) { ++row; col = 0; continue; } arr[row][col] += cc; } return arr; }
function downloadFile(content, fileName, mimeType) { const blob = new Blob([content], { type: mimeType + ';charset=utf-8;' }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.setAttribute("href", url); link.setAttribute("download", fileName); document.body.appendChild(link); link.click(); document.body.removeChild(link); }

// Stats & Chart.js Dashboard optimisé
function resetStatsView() {
    if (mainChartInstance) {
        mainChartInstance.destroy();
        mainChartInstance = null;
    }
    const kpi = document.getElementById('kpi-container');
    if (kpi) kpi.innerHTML = '<p style="text-align:center; width:100%; color:var(--gray);">Sélectionnez un dossier ci-dessus.</p>';
    const chartBody = document.getElementById('main-chart');
    if (chartBody) chartBody.innerHTML = '';
    const selector = document.getElementById('stats-sheet-select');
    if (selector) selector.value = '';
}

async function initStatsDashboard() {
    resetStatsView();
    const selector = document.getElementById('stats-sheet-select'); if (!selector) return; selector.innerHTML = '<option value="">-- Choisir un dossier --</option>'; if (!state.spreadsheetDetails) return;
    state.spreadsheetDetails.sheets.forEach(sheet => { if([COMPTA_SHEET_NAME, PROJECTS_SHEET_NAME, EXPENSES_SHEET_NAME, CLIENTS_SHEET_NAME, PRESTATIONS_SHEET_NAME, AGENDA_SHEET_NAME].includes(sheet.properties.title)) return; const opt = document.createElement('option'); opt.value = sheet.properties.title; opt.textContent = sheet.properties.title; selector.appendChild(opt); }); selector.onchange = (e) => loadStatsForSheet(e.target.value);
}

async function loadStatsForSheet(sheetTitle) {
    if (!sheetTitle) return; const rawData = await googleApiManager.getSheetData(state.currentSpreadsheetId, `${sheetTitle}!A:Z`); if (!rawData || rawData.length === 0) return; const processed = findHeadersAndData(rawData); const priceKey = detectBestPriceColumn(processed.headers, processed.rows); let totalVal = 0; let count = processed.rows.length; const brandKey = processed.headers.find(h => h.toLowerCase().includes('marque') || h.toLowerCase().includes('brand')) || processed.headers[0]; const typeKey = processed.headers.find(h => h.toLowerCase().includes('type') || h.toLowerCase().includes('catégorie')) || brandKey;
    const groupCounts = {}; processed.rows.forEach(item => { if(priceKey && item[priceKey]) totalVal += parsePrice(item[priceKey]); const groupVal = (item[brandKey] || item[typeKey] || 'Autre').trim(); groupCounts[groupVal] = (groupCounts[groupVal] || 0) + 1; });
    const kpi = document.getElementById('kpi-container'); if (kpi) { kpi.innerHTML = `<div class="kpi-card"><div class="kpi-icon kpi-blue"><i class="fas fa-tshirt"></i></div><div class="kpi-info"><span class="kpi-label">Stock Total</span><span class="kpi-value">${count}</span></div></div><div class="kpi-card"><div class="kpi-icon kpi-green"><i class="fas fa-coins"></i></div><div class="kpi-info"><span class="kpi-label">Valorisation</span><span class="kpi-value">${totalVal.toFixed(2)} €</span></div></div>`; }
    renderCleanChart(groupCounts);
}

function renderCleanChart(dataObj) {
    const chartBody = document.getElementById('main-chart'); if (!chartBody) return; chartBody.innerHTML = '<canvas id="statsCanvas" style="width:100%; max-height:280px;"></canvas>'; const ctx = document.getElementById('statsCanvas').getContext('2d'); if (mainChartInstance) mainChartInstance.destroy();
    const sortedEntries = Object.entries(dataObj).sort((a, b) => b[1] - a[1]); let finalLabels = []; let finalData = [];
    if (sortedEntries.length > 6) { const top6 = sortedEntries.slice(0, 6); const others = sortedEntries.slice(6); const othersSum = others.reduce((acc, curr) => acc + curr[1], 0); top6.forEach(entry => { finalLabels.push(entry[0]); finalData.push(entry[1]); }); finalLabels.push("Autres"); finalData.push(othersSum); } else { sortedEntries.forEach(entry => { finalLabels.push(entry[0]); finalData.push(entry[1]); }); }
    mainChartInstance = new Chart(ctx, { type: 'doughnut', data: { labels: finalLabels, datasets: [{ data: finalData, backgroundColor: ['#F76B15', '#00A6ED', '#4CAF50', '#9c27b0', '#FF9800', '#795548', '#B0BEC5'], borderWidth: 2, borderColor: '#FFFFFF' }] }, options: { responsive: true, plugins: { legend: { position: 'right', labels: { boxWidth: 14, font: { size: 12 } } } } } });
}

function createPicker() { if (!window.google || !window.google.picker) return; const token = googleApiManager.gapi.client.getToken(); if (!token) return; const sheetPrompt = document.getElementById('sheet-prompt'); if (sheetPrompt) sheetPrompt.classList.add('hidden'); const view = new google.picker.View(google.picker.ViewId.SPREADSHEETS); const picker = new google.picker.PickerBuilder().setAppId(googleApiManager.CLIENT_ID.split('-')[0]).setOAuthToken(token.access_token).addView(view).setCallback((data) => { if (data[google.picker.Response.ACTION] === google.picker.Action.PICKED) { const id = data.docs[0].id; document.getElementById('spreadsheet-id-input').value = id; loadSpreadsheet(id); } else if (data[google.picker.Response.ACTION] === google.picker.Action.CANCEL) { if (sheetPrompt && !state.currentSpreadsheetId) { sheetPrompt.classList.remove('hidden'); } } }).build(); picker.setVisible(true); }
function setupTheme() { const themeToggle = document.getElementById('theme-checkbox'); if(themeToggle) { themeToggle.addEventListener('change', () => { const t = themeToggle.checked ? 'dark' : 'light'; document.body.setAttribute('data-theme', t); localStorage.setItem('theme', t); }); const saved = localStorage.getItem('theme') || 'light'; document.body.setAttribute('data-theme', saved); themeToggle.checked = (saved === 'dark'); } }
function showFMRConfirm(message) { return new Promise((resolve) => { let existingModal = document.getElementById('fmr-confirm-modal'); if (existingModal) existingModal.remove(); const modalHtml = `<div class="modal" id="fmr-confirm-modal" style="display: block; z-index: 30000 !important;"><div class="modal-content" style="max-width: 420px; text-align: center; padding: 10px;"><div class="modal-header" style="border-bottom: none; justify-content: center;"><h3 style="color: var(--danger); font-size: 1.2rem;"><i class="fas fa-exclamation-triangle"></i> Confirmation</h3></div><div class="modal-body" style="padding: 10px 20px 20px 20px; font-size: 1rem; color: var(--dark); font-weight: 600;">${message}</div><div class="modal-footer" style="border-top: none; justify-content: center; gap: 15px; padding-bottom: 20px;"><button type="button" class="btn btn-secondary" id="fmr-confirm-no">Annuler</button><button type="button" class="btn" id="fmr-confirm-yes" style="background-color: var(--danger); color: white;">Oui, confirmer</button></div></div></div>`; document.body.insertAdjacentHTML('beforeend', modalHtml); const modalEl = document.getElementById('fmr-confirm-modal'); const btnYes = document.getElementById('fmr-confirm-yes'); const btnNo = document.getElementById('fmr-confirm-no'); const cleanup = () => { if (modalEl) modalEl.remove(); }; btnYes.onclick = () => { cleanup(); resolve(true); }; btnNo.onclick = () => { cleanup(); resolve(false); }; modalEl.onclick = (e) => { if (e.target === modalEl) { cleanup(); resolve(false); } }; }); }
function showNotification(msg, type='info') { const container = document.getElementById('notification-container'); if(!container) return; const n = document.createElement('div'); n.className = `notification ${type}`; n.innerHTML = `<i class="fas ${type==='success'?'fa-check-circle':type==='error'?'fa-exclamation-circle':'fa-info-circle'}"></i><span>${msg}</span>`; container.appendChild(n); const duration = msg.length > 50 ? 6000 : 3500; setTimeout(() => { n.style.opacity='0'; setTimeout(()=>n.remove(), 500); }, duration); }
function handleApiError(e, ctx) { console.error(e); showNotification(`Erreur (${ctx})`, 'error'); }
function closeModal(m) { if(m) m.style.display = 'none'; }
document.addEventListener('DOMContentLoaded', initializeApp);
/**
 * TamilBible-OVR-2012 — Bible DB Comparer & Git Local Editor
 * Combines VerseViewServer's Bible Comparer engine with Git Local editing,
 * single & bulk verse apply, manual editing, conflict checks, and GitHub push.
 */
(function () {
  'use strict';

  const DEFAULT_REPO_URL = 'https://github.com/yesuraj130/TamilBible-OVR-2012.git';
  const GIT_LOCAL_OPTION = '__git_local__';
  const SYNC_VVSERVER_OPTION = '__sync_vvserver__';

  const ENGLISH_BOOKS = [
    'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth',
    '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra',
    'Nehemiah', 'Esther', 'Job', 'Psalms', 'Proverbs', 'Ecclesiastes', 'Song of Solomon',
    'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos',
    'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah',
    'Malachi', 'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians',
    '2 Corinthians', 'Galatians', 'Ephesians', 'Philippians', 'Colossians', '1 Thessalonians',
    '2 Thessalonians', '1 Timothy', '2 Timothy', 'Titus', 'Philemon', 'Hebrews', 'James',
    '1 Peter', '2 Peter', '1 John', '2 John', '3 John', 'Jude', 'Revelation'
  ];

  const ENGLISH_ABBR = [
    'Gen', 'Exo', 'Lev', 'Num', 'Deu', 'Jos', 'Jdg', 'Rut', '1Sa', '2Sa',
    '1Ki', '2Ki', '1Ch', '2Ch', 'Ezr', 'Neh', 'Est', 'Job', 'Psa', 'Pro',
    'Ecc', 'Son', 'Isa', 'Jer', 'Lam', 'Eze', 'Dan', 'Hos', 'Joe', 'Amo',
    'Oba', 'Jon', 'Mic', 'Nah', 'Hab', 'Zep', 'Hag', 'Zec', 'Mal', 'Mat',
    'Mar', 'Luk', 'Joh', 'Act', 'Rom', '1Co', '2Co', 'Gal', 'Eph', 'Phi',
    'Col', '1Th', '2Th', '1Ti', '2Ti', 'Tit', 'Phm', 'Heb', 'Jam', '1Pe',
    '2Pe', '1Jo', '2Jo', '3Jo', 'Jud', 'Rev'
  ];

  const CATEGORY_META = {
    all:       { label: 'All Groups',              icon: '🔎', badgeClass: '' },
    truncated: { label: 'Truncated / Missing',     icon: '✂️', badgeClass: 'badge-truncated' },
    entities:  { label: 'Entities / Artifacts',    icon: '🏷️', badgeClass: 'badge-entities' },
    wording:   { label: 'Wording / Phrasing',      icon: '📝', badgeClass: 'badge-wording' },
    typo:      { label: 'Spelling / Typo (1–2)',   icon: '🔤', badgeClass: 'badge-typo' },
    sandhi:    { label: 'Sandhi / இராஜா / ௌ',      icon: '✨', badgeClass: 'badge-sandhi' },
    spacing:   { label: 'Spacing / Punct Only',    icon: '␣',  badgeClass: 'badge-spacing' }
  };

  // State
  let SQL = null;
  let isSqlJsLoading = false;
  let serverVersions = [];
  let vvServerCloned = false;

  let gitLocalStatus = {
    cloned: false,
    repoUrl: localStorage.getItem('vv_git_repo_url') || DEFAULT_REPO_URL,
    baseSha: null,
    shortSha: '',
    dirtyCount: 0,
    dirtyFiles: []
  };
  let gitSessionExpected = sessionStorage.getItem('vv_git_session_expected') === '1';
  let hasSavedToken = false;

  const IGNORED_PAIRS_STORAGE_KEY = 'vv_bible_comparer_ignored_pairs_v1';
  const GIT_DRAFTS_STORAGE_KEY = 'vv_bible_comparer_git_drafts_v1';
  const UI_PREFS_STORAGE_KEY = 'vv_bible_comparer_prefs_v1';
  const CUSTOM_RULES_STORAGE_KEY = 'vv_bible_comparer_custom_rules_v1';
  const GIT_SYNC_POLL_MS = 60000;
  const savedUiPrefs = loadUiPrefs();

  let dbA = createEmptyDb('Bible A (Reference)');
  let dbB = createEmptyDb('Bible B (Target)');
  let comparison = null;
  let activeTab = 'all';
  let activeGroup = 'all';
  let activeBookFilter = typeof savedUiPrefs.activeBookFilter === 'string' ? savedUiPrefs.activeBookFilter : 'all';
  let cardViewMode = savedUiPrefs.cardViewMode === 'stacked' ? 'stacked' : 'inline';
  let searchQuery = '';
  let ignoreSpaces = Boolean(savedUiPrefs.ignoreSpaces);
  let ignorePunct = Boolean(savedUiPrefs.ignorePunct);
  let ignoreSandhi = Boolean(savedUiPrefs.ignoreSandhi);
  let ignorePom = Boolean(savedUiPrefs.ignorePom);
  let ignoreCustom = Boolean(savedUiPrefs.ignoreCustom);
  let displayIgnoredVerses = Boolean(savedUiPrefs.displayIgnoredVerses);
  let ignoredPairsStore = loadIgnoredPairsStore();
  let gitDraftsStore = loadGitDraftsStore();
  let customIgnoreRules = loadCustomIgnoreRules();
  let currentPage = 1;
  let pageSize = Number(localStorage.getItem('vv_bible_comparer_page_size')) || 40;
  if (![20, 40, 100, 250, 500].includes(pageSize)) pageSize = 40;
  let currentFilteredList = [];
  const selectedKeys = new Set();
  const editedSessionKeys = new Set();
  const loadingTasks = new Map();

  // Sync & Drafts review state
  let syncCheckInFlight = false;
  let lastSyncCheckAt = 0;
  let lastNotifiedSyncSig = '';
  let syncBannerDismissedSig = '';
  let latestSyncReport = null;
  const syncChoices = new Map();

  // Modal state
  let currentModalKey = null;
  let modalLayout = 'side-by-side';
  let modalGranularity = 'word';
  let pendingGitSlot = null;
  let pendingApplyItems = [];

  const graphemeSegmenter = (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function')
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

  const el = {};

  function loadIgnoredPairsStore() {
    try {
      const raw = localStorage.getItem(IGNORED_PAIRS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveIgnoredPairsStore() {
    try {
      localStorage.setItem(IGNORED_PAIRS_STORAGE_KEY, JSON.stringify(ignoredPairsStore));
    } catch {}
  }

  function getDbIdentity(db) {
    if (!db || !db.loaded) return '';
    if (db.isGitLocal) {
      const repo = (gitLocalStatus.repoUrl || DEFAULT_REPO_URL)
        .trim()
        .replace(/\.git$/i, '')
        .toLowerCase();
      return `git:${repo}`;
    }
    const raw = (db.fileName || db.versionId || db.title || db.name || '').trim().toLowerCase();
    return `db:${raw}`;
  }

  function getCurrentPairKey() {
    const idA = getDbIdentity(dbA);
    const idB = getDbIdentity(dbB);
    if (!idA || !idB) return '';
    return [idA, idB].sort().join('||');
  }

  function getCurrentPairIgnoredSet() {
    const pairKey = getCurrentPairKey();
    if (!pairKey) return new Set();
    const arr = ignoredPairsStore[pairKey];
    return Array.isArray(arr) ? new Set(arr) : new Set();
  }

  function isVerseManuallyIgnored(key) {
    if (!key) return false;
    return getCurrentPairIgnoredSet().has(key);
  }

  function setVerseIgnoredForCurrentPair(key, shouldIgnore) {
    const pairKey = getCurrentPairKey();
    if (!pairKey || !key) return false;
    const set = getCurrentPairIgnoredSet();
    if (shouldIgnore) {
      set.add(key);
      selectedKeys.delete(key);
    } else {
      set.delete(key);
    }
    if (set.size === 0) {
      delete ignoredPairsStore[pairKey];
    } else {
      ignoredPairsStore[pairKey] = Array.from(set);
    }
    saveIgnoredPairsStore();
    return true;
  }

  function loadGitDraftsStore() {
    try {
      const raw = localStorage.getItem(GIT_DRAFTS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveGitDraftsStore() {
    try {
      localStorage.setItem(GIT_DRAFTS_STORAGE_KEY, JSON.stringify(gitDraftsStore));
    } catch {}
  }

  function normalizeRepoKey(url) {
    return String(url || gitLocalStatus.repoUrl || DEFAULT_REPO_URL)
      .trim()
      .replace(/\.git$/i, '')
      .toLowerCase();
  }

  function getCurrentRepoDraftEntry() {
    const repoKey = normalizeRepoKey(gitLocalStatus.repoUrl);
    const entry = gitDraftsStore[repoKey];
    if (!entry || typeof entry !== 'object' || !entry.verses || typeof entry.verses !== 'object') {
      return {
        repoUrl: gitLocalStatus.repoUrl || DEFAULT_REPO_URL,
        baseSha: gitLocalStatus.baseSha || null,
        updatedAt: 0,
        verses: {}
      };
    }
    return entry;
  }

  function recordEditedVersesInDrafts(refs, beforeMap) {
    if (!Array.isArray(refs) || refs.length === 0) return;
    const repoKey = normalizeRepoKey(gitLocalStatus.repoUrl);
    const entry = getCurrentRepoDraftEntry();
    const verses = { ...entry.verses };
    const now = Date.now();
    for (const ref of refs) {
      if (!ref || !ref.key) continue;
      const existing = verses[ref.key];
      const origBefore = existing ? existing.before : (beforeMap.has(ref.key) ? beforeMap.get(ref.key) : '');
      if (ref.text === origBefore) {
        delete verses[ref.key];
      } else {
        verses[ref.key] = {
          bookNum: ref.bookNum,
          chNum: ref.chNum,
          verseNum: ref.verseNum,
          before: origBefore,
          after: ref.text,
          updatedAt: now
        };
      }
    }
    if (Object.keys(verses).length === 0) {
      delete gitDraftsStore[repoKey];
    } else {
      gitDraftsStore[repoKey] = {
        repoUrl: gitLocalStatus.repoUrl || DEFAULT_REPO_URL,
        baseSha: entry.baseSha || gitLocalStatus.baseSha || null,
        updatedAt: now,
        verses
      };
    }
    saveGitDraftsStore();
  }

  function upsertDraftVersesFromGitLocal(items, baseSha) {
    if (!Array.isArray(items) || items.length === 0) return;
    const repoKey = normalizeRepoKey(gitLocalStatus.repoUrl);
    const entry = getCurrentRepoDraftEntry();
    const verses = { ...entry.verses };
    const now = Date.now();
    for (const it of items) {
      if (!it || !it.key) continue;
      verses[it.key] = {
        bookNum: it.bookNum,
        chNum: it.chNum,
        verseNum: it.verseNum,
        before: it.serverBefore,
        after: it.serverAfter,
        updatedAt: now
      };
    }
    gitDraftsStore[repoKey] = {
      repoUrl: gitLocalStatus.repoUrl || DEFAULT_REPO_URL,
      baseSha: baseSha || entry.baseSha || gitLocalStatus.baseSha || null,
      updatedAt: now,
      verses
    };
    saveGitDraftsStore();
  }

  function removeDraftKeys(keys) {
    if (!Array.isArray(keys) || keys.length === 0) return;
    const repoKey = normalizeRepoKey(gitLocalStatus.repoUrl);
    const entry = gitDraftsStore[repoKey];
    if (!entry || !entry.verses) return;
    const verses = { ...entry.verses };
    let changed = false;
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(verses, k)) {
        delete verses[k];
        changed = true;
      }
    }
    if (!changed) return;
    if (Object.keys(verses).length === 0) {
      delete gitDraftsStore[repoKey];
    } else {
      gitDraftsStore[repoKey] = { ...entry, updatedAt: Date.now(), verses };
    }
    saveGitDraftsStore();
  }

  function clearCurrentRepoDrafts() {
    const repoKey = normalizeRepoKey(gitLocalStatus.repoUrl);
    if (Object.prototype.hasOwnProperty.call(gitDraftsStore, repoKey)) {
      delete gitDraftsStore[repoKey];
      saveGitDraftsStore();
    }
  }

  function loadUiPrefs() {
    try {
      const raw = localStorage.getItem(UI_PREFS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveUiPrefs() {
    try {
      localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify({
        ignoreSpaces,
        ignorePunct,
        ignoreSandhi,
        ignorePom,
        ignoreCustom,
        displayIgnoredVerses,
        cardViewMode,
        activeBookFilter
      }));
    } catch {}
  }

  function loadCustomIgnoreRules() {
    try {
      const raw = localStorage.getItem(CUSTOM_RULES_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((r) => r && typeof r.from === 'string' && typeof r.to === 'string' && r.from.trim() && r.to.trim())
        .map((r) => ({ from: r.from.trim(), to: r.to.trim() }));
    } catch {
      return [];
    }
  }

  function saveCustomIgnoreRules() {
    try {
      localStorage.setItem(CUSTOM_RULES_STORAGE_KEY, JSON.stringify(customIgnoreRules));
    } catch {}
  }

  function updateCustomIgnoreLabel() {
    if (!el.labelIgnoreCustom) return;
    el.labelIgnoreCustom.textContent = customIgnoreRules.length > 0
      ? `Ignore Custom (${customIgnoreRules.length})`
      : 'Ignore Custom';
  }

  function createEmptyDb(label) {
    return {
      loaded: false,
      isGitLocal: false,
      name: label,
      fileName: '',
      versionId: '',
      size: 0,
      title: '',
      copyright: '',
      bookNames: [],
      verses: new Map()
    };
  }

  function initElements() {
    el.recoveryBanner = document.getElementById('recovery-banner');
    el.recoveryBannerText = document.getElementById('recovery-banner-text');

    el.dropA = document.getElementById('dropzone-a');
    el.dropB = document.getElementById('dropzone-b');
    el.fileInputA = document.getElementById('file-input-a');
    el.fileInputB = document.getElementById('file-input-b');
    el.selectServerA = document.getElementById('select-server-a');
    el.selectServerB = document.getElementById('select-server-b');
    el.btnSwapDbs = document.getElementById('btn-swap-dbs');
    el.titleA = document.getElementById('title-db-a');
    el.titleB = document.getElementById('title-db-b');
    el.subA = document.getElementById('sub-db-a');
    el.subB = document.getElementById('sub-db-b');

    el.tabAll = document.getElementById('tab-summary-all');
    el.tabModified = document.getElementById('tab-summary-modified');
    el.tabAdded = document.getElementById('tab-summary-added');
    el.tabRemoved = document.getElementById('tab-summary-removed');
    el.tabUnchanged = document.getElementById('tab-summary-unchanged');
    el.countAll = document.getElementById('count-summary-all');
    el.countModified = document.getElementById('count-summary-modified');
    el.countAdded = document.getElementById('count-summary-added');
    el.countRemoved = document.getElementById('count-summary-removed');
    el.countUnchanged = document.getElementById('count-summary-unchanged');

    el.workspaceTitle = document.getElementById('comparer-workspace-title');
    el.workspaceSubtitle = document.getElementById('comparer-workspace-subtitle');
    el.similarityBadge = document.getElementById('bible-similarity-badge');
    el.searchInput = document.getElementById('comparer-search-input');
    el.bookFilter = document.getElementById('bible-book-filter');
    el.cardViewMode = document.getElementById('bible-card-view-mode');
    el.controlsStrip = document.getElementById('bible-controls-strip');
    el.groupChips = document.getElementById('bible-group-chips');
    el.toggleIgnoreSpaces = document.getElementById('toggle-ignore-spaces');
    el.toggleIgnorePunct = document.getElementById('toggle-ignore-punct');
    el.toggleIgnoreSandhi = document.getElementById('toggle-ignore-sandhi');
    el.toggleIgnorePom = document.getElementById('toggle-ignore-pom');
    el.toggleIgnoreCustom = document.getElementById('toggle-ignore-custom');
    el.labelIgnoreCustom = document.getElementById('label-ignore-custom');
    el.btnOpenCustomRules = document.getElementById('btn-open-custom-rules');
    el.toggleDisplayIgnored = document.getElementById('toggle-display-ignored');
    el.labelDisplayIgnored = document.getElementById('label-display-ignored');
    el.btnOpenIgnoredBackup = document.getElementById('btn-open-ignored-backup');

    el.gitBulkBar = document.getElementById('git-bulk-bar');
    el.toggleSelectPage = document.getElementById('toggle-select-page');
    el.gitSlotPill = document.getElementById('git-slot-pill');
    el.gitSelectedCount = document.getElementById('git-selected-count');
    el.btnClearSelection = document.getElementById('btn-clear-selection');
    el.btnBulkApply = document.getElementById('btn-bulk-apply');

    el.booksHeatmap = document.getElementById('bible-books-heatmap');
    el.listContainer = document.getElementById('comparer-list-container');
    el.loadingBanner = document.getElementById('bible-loading-banner');
    el.footerInfo = document.getElementById('comparer-footer-info');
    el.pageSizeSelect = document.getElementById('bible-page-size');
    el.footerPagination = document.getElementById('comparer-footer-pagination');

    el.btnOpenCommitModal = document.getElementById('btn-open-commit-modal');
    el.gitDirtyBadge = document.getElementById('git-dirty-badge');
    el.btnOpenResetModal = document.getElementById('btn-open-reset-modal');
    el.btnFullscreen = document.getElementById('btn-fullscreen-bible-comparer');
    el.fullscreenText = document.getElementById('fullscreen-text-bible-comparer');
    el.btnExportHtml = document.getElementById('btn-export-html');
    el.btnExportCsv = document.getElementById('btn-export-csv');
    el.btnExportJson = document.getElementById('btn-export-json');

    // Diff Inspector Modal
    el.modalOverlay = document.getElementById('diff-modal-overlay');
    el.modalTitle = document.getElementById('diff-modal-title');
    el.modalBadges = document.getElementById('diff-modal-badges');
    el.modalMetaStrip = document.getElementById('diff-modal-metastrip');
    el.modalBody = document.getElementById('diff-modal-body');
    el.btnModalGranularity = document.getElementById('btn-modal-granularity');
    el.btnModalLayout = document.getElementById('btn-modal-layout');
    el.btnModalIgnore = document.getElementById('btn-modal-ignore');
    el.btnModalPrev = document.getElementById('btn-diff-modal-prev');
    el.btnModalNext = document.getElementById('btn-diff-modal-next');
    el.btnModalClose = document.getElementById('btn-close-diff-modal');
    el.btnModalReturn = document.getElementById('btn-return-diff-modal');
    el.btnModalBottomReturn = document.getElementById('btn-bottom-return-diff');

    // Repo Setup Modal
    el.repoSetupOverlay = document.getElementById('repo-setup-overlay');
    el.formRepoSetup = document.getElementById('form-repo-setup');
    el.inputRepoUrl = document.getElementById('input-repo-url');
    el.btnCloseRepoSetup = document.getElementById('btn-close-repo-setup');
    el.btnCancelRepoSetup = document.getElementById('btn-cancel-repo-setup');

    // Confirm Apply Modal
    el.confirmApplyOverlay = document.getElementById('confirm-apply-overlay');
    el.confirmApplyTitle = document.getElementById('confirm-apply-title');
    el.confirmApplyDesc = document.getElementById('confirm-apply-desc');
    el.confirmApplyList = document.getElementById('confirm-apply-list');
    el.btnCloseConfirmApply = document.getElementById('btn-close-confirm-apply');
    el.btnCancelConfirmApply = document.getElementById('btn-cancel-confirm-apply');
    el.btnSubmitConfirmApply = document.getElementById('btn-submit-confirm-apply');

    // Commit Modal
    el.commitModalOverlay = document.getElementById('commit-modal-overlay');
    el.commitSummaryPill = document.getElementById('commit-summary-pill');
    el.commitChecksStrip = document.getElementById('commit-checks-strip');
    el.commitDiffPreview = document.getElementById('commit-diff-preview');
    el.formCommitPush = document.getElementById('form-commit-push');
    el.commitRepoUrl = document.getElementById('commit-repo-url');
    el.commitAuthToken = document.getElementById('commit-auth-token');
    el.btnClearToken = document.getElementById('btn-clear-token');
    el.tokenStatusHint = document.getElementById('token-status-hint');
    el.commitMessage = document.getElementById('commit-message');
    el.toggleRememberToken = document.getElementById('toggle-remember-token');
    el.btnCloseCommitModal = document.getElementById('btn-close-commit-modal');
    el.btnCancelCommit = document.getElementById('btn-cancel-commit');
    el.btnConfirmPush = document.getElementById('btn-confirm-push');

    // Reset Clones Modal
    el.resetModalOverlay = document.getElementById('reset-modal-overlay');
    el.btnCloseResetModal = document.getElementById('btn-close-reset-modal');
    el.resetGitLocalStatus = document.getElementById('reset-git-local-status');
    el.resetGitLocalDetail = document.getElementById('reset-git-local-detail');
    el.resetVvserverStatus = document.getElementById('reset-vvserver-status');
    el.btnDiscardLocalEdits = document.getElementById('btn-discard-local-edits');
    el.btnResetGitLocal = document.getElementById('btn-reset-git-local');
    el.btnResetVvserver = document.getElementById('btn-reset-vvserver');

    // Sync Alert Banner & Review Sync Drafts Modal
    el.btnHeaderSyncDrafts = document.getElementById('btn-header-sync-drafts');
    el.headerSyncBadge = document.getElementById('header-sync-badge');
    el.syncAlertBanner = document.getElementById('sync-alert-banner');
    el.syncAlertText = document.getElementById('sync-alert-text');
    el.btnOpenSyncModal = document.getElementById('btn-open-sync-modal');
    el.btnDismissSyncBanner = document.getElementById('btn-dismiss-sync-banner');
    el.syncDraftsOverlay = document.getElementById('sync-drafts-overlay');
    el.syncDraftsTitle = document.getElementById('sync-drafts-title');
    el.syncDraftsPill = document.getElementById('sync-drafts-pill');
    el.syncDraftsSummary = document.getElementById('sync-drafts-summary');
    el.syncDraftsBulkRow = document.getElementById('sync-drafts-bulk-row');
    el.syncDraftsList = document.getElementById('sync-drafts-list');
    el.btnCloseSyncDrafts = document.getElementById('btn-close-sync-drafts');
    el.btnSyncIgnoreNow = document.getElementById('btn-sync-ignore-now');
    el.btnSyncApplyChoices = document.getElementById('btn-sync-apply-choices');

    // Custom Ignore Rules Modal
    el.customRulesOverlay = document.getElementById('custom-rules-overlay');
    el.btnCloseCustomRules = document.getElementById('btn-close-custom-rules');
    el.formAddCustomRule = document.getElementById('form-add-custom-rule');
    el.inputCustomFrom = document.getElementById('input-custom-from');
    el.inputCustomTo = document.getElementById('input-custom-to');
    el.customRulesList = document.getElementById('custom-rules-list');

    // Ignored Verses Backup & Restore Modal
    el.ignoredBackupOverlay = document.getElementById('ignored-backup-overlay');
    el.btnCloseIgnoredBackup = document.getElementById('btn-close-ignored-backup');
    el.ignoredBackupCountPill = document.getElementById('ignored-backup-count-pill');
    el.ignoredBackupDetail = document.getElementById('ignored-backup-detail');
    el.btnExportIgnoredJson = document.getElementById('btn-export-ignored-json');
    el.toggleImportIgnoredMerge = document.getElementById('toggle-import-ignored-merge');
    el.inputImportIgnoredFile = document.getElementById('input-import-ignored-file');
    el.btnImportIgnoredJson = document.getElementById('btn-import-ignored-json');
  }

  function escapeHtml(str) {
    if (!str && str !== 0) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  function showToast(message, type = 'info') {
    const existing = document.getElementById('comparer-toast');
    if (existing) existing.remove();
    const toast = document.createElement('div');
    toast.id = 'comparer-toast';
    toast.style.position = 'fixed';
    toast.style.bottom = '20px';
    toast.style.right = '20px';
    toast.style.background = type === 'error' ? '#ef4444' : type === 'success' ? '#10b981' : type === 'warn' ? '#f59e0b' : '#0284c7';
    toast.style.color = '#ffffff';
    toast.style.padding = '10px 18px';
    toast.style.borderRadius = '8px';
    toast.style.fontSize = '13px';
    toast.style.fontWeight = '600';
    toast.style.boxShadow = '0 10px 20px rgba(0,0,0,0.5)';
    toast.style.zIndex = '9999';
    toast.style.display = 'flex';
    toast.style.alignItems = 'center';
    toast.style.gap = '8px';
    toast.innerHTML = (type === 'error' ? '⚠️ ' : type === 'success' ? '✅ ' : 'ℹ️ ') + escapeHtml(message);
    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 3600);
  }

  function syncBodyModalLock() {
    const anyOpen = [
      el.modalOverlay,
      el.repoSetupOverlay,
      el.confirmApplyOverlay,
      el.commitModalOverlay,
      el.resetModalOverlay
    ].some((ov) => ov && ov.style.display === 'flex');
    document.body.classList.toggle('modal-open', anyOpen);
  }

  function registerDialogBack(id, closeFromBack) {
    if (window.DialogBackManager) {
      window.DialogBackManager.push(id, () => {
        closeFromBack();
      });
    }
    syncBodyModalLock();
  }

  function unregisterDialogBack(id, fromBack) {
    if (!fromBack && window.DialogBackManager) {
      window.DialogBackManager.pop(id);
    }
    syncBodyModalLock();
  }

  function getGitLocalSlot() {
    if (dbA.loaded && dbA.isGitLocal) return 'A';
    if (dbB.loaded && dbB.isGitLocal) return 'B';
    return null;
  }

  function updateGitDirtyBadge() {
    const count = gitLocalStatus.dirtyCount || 0;
    if (count > 0) {
      el.gitDirtyBadge.style.display = 'inline-block';
      el.gitDirtyBadge.textContent = String(count);
    } else {
      el.gitDirtyBadge.style.display = 'none';
    }
  }

  // ---------------------------------------------------------------------------
  // API Helper with Render Restart Recovery Detection
  // ---------------------------------------------------------------------------
  async function apiFetch(url, options = {}) {
    const headers = {
      'X-Requested-With': 'TamilBibleComparer',
      ...(options.headers || {})
    };
    if (gitSessionExpected) {
      headers['X-Git-Session-Expected'] = '1';
    }
    if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      options = { ...options, body: JSON.stringify(options.body) };
    }
    const res = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.code = data.code || '';
      err.data = data;
      throw err;
    }
    return data;
  }

  async function handleRepoWipedRecovery(repoUrl) {
    const targetUrl = repoUrl || gitLocalStatus.repoUrl || DEFAULT_REPO_URL;
    el.recoveryBannerText.textContent = 'Session reset due to server restart — re-cloning repository...';
    el.recoveryBanner.style.display = 'flex';
    showToast('Session reset due to server restart — re-cloning repository...', 'warn');
    try {
      const status = await apiFetch('/api/git-local/clone', {
        method: 'POST',
        body: { repoUrl: targetUrl, reset: true }
      });
      gitLocalStatus = { ...gitLocalStatus, ...status };
      editedSessionKeys.clear();
      updateGitDirtyBadge();
      const slot = getGitLocalSlot();
      if (slot) {
        await loadGitLocalIntoSlot(slot, true);
      } else {
        await checkGitLocalSync({ autoOpenOnLocalDrafts: true, notifyNewToast: false });
      }
      showToast('Repository re-cloned cleanly after server restart', 'success');
    } catch (err) {
      showToast(`Re-clone failed: ${err.message}`, 'error');
    } finally {
      el.recoveryBanner.style.display = 'none';
    }
  }

  // ---------------------------------------------------------------------------
  // SQLite WASM Loader
  // ---------------------------------------------------------------------------
  async function initSql() {
    if (SQL) return SQL;
    if (isSqlJsLoading) {
      while (isSqlJsLoading) await new Promise((r) => setTimeout(r, 50));
      return SQL;
    }
    isSqlJsLoading = true;
    try {
      if (typeof window.initSqlJs !== 'function') {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.12.0/sql-wasm.js';
          script.onload = resolve;
          script.onerror = reject;
          document.head.appendChild(script);
        });
      }
      SQL = await window.initSqlJs({
        locateFile: (file) => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.12.0/${file}`
      });
      return SQL;
    } finally {
      isSqlJsLoading = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Dropdown Population & Server Discovery
  // ---------------------------------------------------------------------------
  function populateSourceSelects() {
    [el.selectServerA, el.selectServerB].forEach((sel, idx) => {
      if (!sel) return;
      const currentVal = sel.value;
      sel.innerHTML = '';

      const defOpt = document.createElement('option');
      defOpt.value = '';
      defOpt.textContent = '⚡ Select Source...';
      sel.appendChild(defOpt);

      // Git Local option
      const gitGroup = document.createElement('optgroup');
      gitGroup.label = 'Editable Repository';
      const gitOpt = document.createElement('option');
      gitOpt.value = GIT_LOCAL_OPTION;
      gitOpt.textContent = gitLocalStatus.cloned
        ? `📂 Git Local (${gitLocalStatus.shortSha || 'main'})`
        : '📂 Git Local (Clone TamilBible-OVR-2012)';
      gitGroup.appendChild(gitOpt);
      sel.appendChild(gitGroup);

      // VerseViewServer DBs
      const vvGroup = document.createElement('optgroup');
      vvGroup.label = 'VerseViewServer GitHub (.tmp-vvserver)';
      if (!vvServerCloned || serverVersions.length === 0) {
        const syncOpt = document.createElement('option');
        syncOpt.value = SYNC_VVSERVER_OPTION;
        syncOpt.textContent = '🔄 Clone VerseViewServer DBs...';
        vvGroup.appendChild(syncOpt);
      } else {
        serverVersions.forEach((v) => {
          const opt = document.createElement('option');
          opt.value = v.file;
          opt.textContent = `📖 ${v.name || v.id}`;
          vvGroup.appendChild(opt);
        });
      }
      sel.appendChild(vvGroup);

      // Preserve current active selection cleanly
      const activeDb = idx === 0 ? dbA : dbB;
      if (activeDb.loaded && activeDb.isGitLocal) {
        sel.value = GIT_LOCAL_OPTION;
      } else if (activeDb.loaded && serverVersions.some((v) => v.file === activeDb.fileName)) {
        sel.value = activeDb.fileName;
      } else if (currentVal && Array.from(sel.options).some((o) => o.value === currentVal)) {
        sel.value = currentVal;
      }
    });
  }

  async function refreshInitialStatuses() {
    try {
      const [vvData, gitData, authData] = await Promise.all([
        apiFetch('/api/vvserver/versions'),
        apiFetch('/api/git-local/status'),
        apiFetch('/api/auth/status')
      ]);

      vvServerCloned = Boolean(vvData.cloned);
      serverVersions = (vvData.versions || []).filter((v) => v && v.available && v.file);

      hasSavedToken = Boolean(authData.hasToken);

      if (gitData.wiped) {
        await handleRepoWipedRecovery(gitData.repoUrl);
      } else {
        gitLocalStatus = { ...gitLocalStatus, ...gitData };
        if (gitData.cloned) {
          gitSessionExpected = true;
          sessionStorage.setItem('vv_git_session_expected', '1');
        }
        updateGitDirtyBadge();
      }
    } catch (err) {
      console.warn('Initial status fetch failed:', err);
    }
    populateSourceSelects();
    renderEmptyOrLoadingState();
    if (gitLocalStatus.cloned) {
      checkGitLocalSync({ autoOpenOnLocalDrafts: true, notifyNewToast: false });
    }
  }

  async function syncVerseViewServer(reset = false) {
    setLoadingTask('VV', {
      phase: 'parsing',
      statusText: reset
        ? 'Re-cloning VerseViewServer reference databases...'
        : 'Cloning VerseViewServer reference databases (--depth 1)...',
      loaded: 0,
      total: 0
    });
    try {
      const data = await apiFetch('/api/vvserver/sync', {
        method: 'POST',
        body: { reset }
      });
      vvServerCloned = Boolean(data.cloned);
      serverVersions = (data.versions || []).filter((v) => v && v.available && v.file);
      populateSourceSelects();
      showToast(`VerseViewServer ready (${serverVersions.length} Bible databases)`, 'success');
      if (!comparison) renderEmptyOrLoadingState();
      return true;
    } catch (err) {
      showToast(`VerseViewServer clone failed: ${err.message}`, 'error');
      return false;
    } finally {
      setLoadingTask('VV', null);
    }
  }

  // ---------------------------------------------------------------------------
  // Loading Banner
  // ---------------------------------------------------------------------------
  function renderLoadingBanner() {
    if (!el.loadingBanner) return;
    if (loadingTasks.size === 0) {
      el.loadingBanner.style.display = 'none';
      el.loadingBanner.innerHTML = '';
      return;
    }
    el.loadingBanner.style.display = 'flex';
    const rows = [];
    for (const [slot, task] of loadingTasks.entries()) {
      const hasPct = task.phase === 'downloading' && task.total > 0;
      const pct = hasPct ? Math.min(100, Math.round((task.loaded / task.total) * 100)) : 0;
      const rightText = hasPct
        ? `${pct}% (${formatBytes(task.loaded)} / ${formatBytes(task.total)})`
        : (task.phase === 'downloading' && task.loaded > 0 ? `${formatBytes(task.loaded)} downloaded` : 'Working...');
      rows.push(`
        <div class="bible-load-row">
          <div class="bible-load-row-top">
            <span class="bible-load-label">
              <span class="bible-spinner"></span>
              <span>[${escapeHtml(slot)}] ${escapeHtml(task.statusText)}</span>
            </span>
            <span class="bible-load-pct">${escapeHtml(rightText)}</span>
          </div>
          <div class="bible-progress-track">
            <div class="bible-progress-fill ${hasPct ? '' : 'indeterminate'}" style="width: ${hasPct ? pct : 38}%;"></div>
          </div>
        </div>
      `);
    }
    el.loadingBanner.innerHTML = rows.join('');
  }

  function setLoadingTask(slot, info) {
    if (!info) loadingTasks.delete(slot);
    else loadingTasks.set(slot, info);
    renderLoadingBanner();
  }

  // ---------------------------------------------------------------------------
  // Load Git Local into Slot A or B
  // ---------------------------------------------------------------------------
  function promptGitLocalSetup(slot) {
    pendingGitSlot = slot;
    el.inputRepoUrl.value = gitLocalStatus.repoUrl || DEFAULT_REPO_URL;
    el.repoSetupOverlay.style.display = 'flex';
    registerDialogBack('repo-setup', () => closeRepoSetup(true));
    setTimeout(() => el.inputRepoUrl.focus(), 30);
  }

  function closeRepoSetup(fromBack = false) {
    if (el.repoSetupOverlay.style.display === 'none') return;
    el.repoSetupOverlay.style.display = 'none';
    pendingGitSlot = null;
    populateSourceSelects();
    unregisterDialogBack('repo-setup', fromBack);
  }

  async function cloneAndLoadGitLocal(repoUrl, slot, reset = false) {
    setLoadingTask(slot, {
      phase: 'parsing',
      statusText: `Cloning ${repoUrl} into .tmp-repo...`,
      loaded: 0,
      total: 0
    });
    try {
      const status = await apiFetch('/api/git-local/clone', {
        method: 'POST',
        body: { repoUrl, reset }
      });
      gitLocalStatus = { ...gitLocalStatus, ...status };
      localStorage.setItem('vv_git_repo_url', gitLocalStatus.repoUrl || repoUrl);
      gitSessionExpected = true;
      sessionStorage.setItem('vv_git_session_expected', '1');
      if (reset) editedSessionKeys.clear();
      updateGitDirtyBadge();
      populateSourceSelects();
      await loadGitLocalIntoSlot(slot, true);
    } catch (err) {
      showToast(`Git clone failed: ${err.message}`, 'error');
      updateDbCardUI(slot);
      populateSourceSelects();
    } finally {
      setLoadingTask(slot, null);
    }
  }

  async function loadGitLocalIntoSlot(slot, silent = false, skipSyncCheck = false) {
    // Prevent having Git Local in BOTH slots simultaneously (would compare against itself)
    const otherSlot = slot === 'A' ? 'B' : 'A';
    const otherDb = otherSlot === 'A' ? dbA : dbB;
    if (otherDb.loaded && otherDb.isGitLocal) {
      showToast(`Git Local is already loaded in Slot ${otherSlot}`, 'warn');
      populateSourceSelects();
      return;
    }

    setLoadingTask(slot, {
      phase: 'parsing',
      statusText: 'Loading Git Local verses from src/...',
      loaded: 0,
      total: 0
    });
    try {
      const data = await apiFetch('/api/git-local/bible');
      const verses = new Map();
      for (let i = 0; i < data.verses.length; i++) {
        const [b, c, v, text] = data.verses[i];
        verses.set(`${b}:${c}:${v}`, { bookNum: b, chNum: c, verseNum: v, text });
      }
      const parsed = {
        loaded: true,
        isGitLocal: true,
        name: data.name || 'Tamil (OVR 2012) [Git Local]',
        fileName: GIT_LOCAL_OPTION,
        versionId: 'git_local',
        size: data.size || 0,
        title: data.title || 'Tamil (OVR 2012)',
        copyright: data.copyright || '',
        bookNames: data.bookNames || [],
        verses
      };
      if (slot === 'A') dbA = parsed;
      else dbB = parsed;

      gitLocalStatus.cloned = true;
      gitLocalStatus.repoUrl = data.repoUrl || gitLocalStatus.repoUrl;
      gitLocalStatus.baseSha = data.baseSha;
      gitLocalStatus.shortSha = data.shortSha;
      gitLocalStatus.dirtyCount = data.dirtyCount || 0;
      gitLocalStatus.dirtyFiles = data.dirtyFiles || [];
      gitSessionExpected = true;
      sessionStorage.setItem('vv_git_session_expected', '1');

      updateGitDirtyBadge();
      updateDbCardUI(slot);
      populateSourceSelects();
      if (!silent) {
        showToast(`Loaded Git Local (${parsed.verses.size.toLocaleString()} verses @ ${data.shortSha || 'main'})`, 'success');
      }
      if (dbA.loaded && dbB.loaded) {
        runComparison();
      } else {
        renderEmptyOrLoadingState();
      }
      if (!skipSyncCheck) {
        await checkGitLocalSync({ autoOpenOnLocalDrafts: true, notifyNewToast: false });
      }
    } catch (err) {
      if (err.code === 'REPO_WIPED') {
        await handleRepoWipedRecovery(err.data?.repoUrl);
      } else if (err.code === 'NOT_CLONED') {
        promptGitLocalSetup(slot);
      } else {
        showToast(`Failed to load Git Local: ${err.message}`, 'error');
      }
    } finally {
      setLoadingTask(slot, null);
    }
  }

  // ---------------------------------------------------------------------------
  // Parse SQLite Bible Database (Client-Side WASM)
  // ---------------------------------------------------------------------------
  function parseConfigBookNames(raw) {
    if (!raw || typeof raw !== 'string') return [];
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const arr = JSON.parse(trimmed);
        if (Array.isArray(arr)) return arr.map((s) => String(s).trim());
      } catch {}
    }
    return trimmed
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, '').trim())
      .filter(Boolean);
  }

  async function loadBibleFromBuffer(buffer, meta, slot) {
    const label = meta.name || meta.fileName || `Bible ${slot}`;
    const targetSub = slot === 'A' ? el.subA : el.subB;
    if (targetSub) targetSub.innerHTML = '<span style="color:#38bdf8;">Parsing SQLite...</span>';
    setLoadingTask(slot, {
      phase: 'parsing',
      statusText: `Parsing ${label} SQLite database...`,
      loaded: buffer.byteLength,
      total: 0
    });

    await new Promise((r) => setTimeout(r, 20));
    const SqlEngine = await initSql();
    const uint8 = new Uint8Array(buffer);
    const db = new SqlEngine.Database(uint8);

    try {
      const tablesRes = db.exec("SELECT name FROM sqlite_master WHERE type='table'");
      const tableNames = (tablesRes[0]?.values || []).map((r) => String(r[0]));
      if (!tableNames.includes('words')) {
        throw new Error('Missing "words" table. Please select a VerseView Bible SQLite (.db) file.');
      }
      let title = meta.name || meta.fileName;
      let copyright = '';
      let bookNames = Array.isArray(meta.booknames) ? meta.booknames.slice() : [];

      if (tableNames.includes('configuration')) {
        try {
          const cfgRes = db.exec('SELECT title, description, copyrights, booknames FROM configuration LIMIT 1');
          if (cfgRes[0]?.values?.[0]) {
            const row = cfgRes[0].values[0];
            if (!meta.name && row[0]) title = String(row[0]);
            if (row[2]) copyright = String(row[2]);
            if (bookNames.length === 0 && row[3]) {
              bookNames = parseConfigBookNames(String(row[3]));
            }
          }
        } catch {}
      }

      const verses = new Map();
      const stmt = db.prepare('SELECT bookNum, chNum, verseNum, word FROM words ORDER BY bookNum, chNum, verseNum');
      while (stmt.step()) {
        const row = stmt.get();
        const b = Number(row[0]);
        const c = Number(row[1]);
        const v = Number(row[2]);
        const text = row[3] !== null && row[3] !== undefined ? String(row[3]) : '';
        if (b > 0 && c > 0 && v > 0) {
          verses.set(`${b}:${c}:${v}`, { bookNum: b, chNum: c, verseNum: v, text });
        }
      }
      stmt.free();

      const parsed = {
        loaded: true,
        isGitLocal: false,
        name: title || meta.fileName,
        fileName: meta.fileName || '',
        versionId: meta.versionId || '',
        size: uint8.byteLength,
        title,
        copyright,
        bookNames,
        verses
      };
      if (slot === 'A') dbA = parsed;
      else dbB = parsed;

      setLoadingTask(slot, null);
      updateDbCardUI(slot);
      populateSourceSelects();
      showToast(`Loaded ${parsed.name} (${parsed.verses.size.toLocaleString()} verses)`, 'success');
      if (dbA.loaded && dbB.loaded) {
        runComparison();
      } else {
        renderEmptyOrLoadingState();
      }
    } finally {
      db.close();
      setLoadingTask(slot, null);
    }
  }

  async function fetchArrayBufferWithProgress(url, onProgress) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const err = new Error(errData.error || `HTTP ${res.status} loading ${url}`);
      err.code = errData.code || '';
      throw err;
    }
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || typeof res.body.getReader !== 'function') {
      const buf = await res.arrayBuffer();
      onProgress(buf.byteLength, total || buf.byteLength);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    let lastReport = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      const now = performance.now();
      if (now - lastReport > 60) {
        onProgress(received, total);
        lastReport = now;
      }
    }
    onProgress(received, total || received);
    const merged = new Uint8Array(received);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      merged.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return merged.buffer;
  }

  async function loadServerBible(fileName, slot) {
    if (!fileName) return;
    if (fileName === GIT_LOCAL_OPTION) {
      if (!gitLocalStatus.cloned) {
        promptGitLocalSetup(slot);
      } else {
        await loadGitLocalIntoSlot(slot);
      }
      return;
    }
    if (fileName === SYNC_VVSERVER_OPTION) {
      await syncVerseViewServer(false);
      return;
    }

    const ver = serverVersions.find((v) => v.file === fileName);
    const label = ver ? ver.name : fileName;
    const targetSub = slot === 'A' ? el.subA : el.subB;
    if (targetSub) targetSub.innerHTML = `<span style="color:#38bdf8;">Downloading ${escapeHtml(fileName)}...</span>`;

    setLoadingTask(slot, {
      phase: 'downloading',
      statusText: `Loading ${label} (${fileName})...`,
      loaded: 0,
      total: 0
    });
    try {
      const buf = await fetchArrayBufferWithProgress(`/api/vvserver/db/${encodeURIComponent(fileName)}`, (loaded, total) => {
        const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
        if (targetSub) {
          targetSub.innerHTML = total > 0
            ? `<span style="color:#38bdf8;">Loading ${pct}%...</span>`
            : `<span style="color:#38bdf8;">Loading ${formatBytes(loaded)}...</span>`;
        }
        setLoadingTask(slot, {
          phase: 'downloading',
          statusText: `Loading ${label} (${fileName})...`,
          loaded,
          total
        });
      });
      await loadBibleFromBuffer(buf, {
        name: label,
        fileName,
        versionId: ver ? ver.id : fileName.replace(/\.db$/i, ''),
        booknames: ver ? (ver.booknames || []) : []
      }, slot);
    } catch (err) {
      setLoadingTask(slot, null);
      if (err.code === 'VVSERVER_WIPED' || err.code === 'VVSERVER_NOT_CLONED') {
        showToast('VerseViewServer cache reset — re-syncing automatically...', 'warn');
        const ok = await syncVerseViewServer(true);
        if (ok) return loadServerBible(fileName, slot);
      } else {
        showToast(`Failed to load ${label}: ${err.message}`, 'error');
      }
      updateDbCardUI(slot);
    }
  }

  async function loadLocalFile(file, slot) {
    if (!file) return;
    setLoadingTask(slot, {
      phase: 'downloading',
      statusText: `Reading local file ${file.name}...`,
      loaded: 0,
      total: file.size || 0
    });
    try {
      const buf = await file.arrayBuffer();
      await loadBibleFromBuffer(buf, {
        name: file.name,
        fileName: file.name,
        versionId: file.name.replace(/\.db$/i, '')
      }, slot);
      if (slot === 'A' && el.selectServerA) el.selectServerA.value = '';
      if (slot === 'B' && el.selectServerB) el.selectServerB.value = '';
    } catch (err) {
      setLoadingTask(slot, null);
      showToast(err.message || 'Failed to read SQLite file', 'error');
      updateDbCardUI(slot);
    }
  }

  function updateDbCardUI(slot) {
    const db = slot === 'A' ? dbA : dbB;
    const drop = slot === 'A' ? el.dropA : el.dropB;
    const titleEl = slot === 'A' ? el.titleA : el.titleB;
    const subEl = slot === 'A' ? el.subA : el.subB;
    drop.classList.remove('loaded', 'loaded-b', 'loaded-git');
    if (!db.loaded) {
      titleEl.textContent = slot === 'A' ? 'Bible A (Reference)' : 'Bible B (Target)';
      subEl.innerHTML = '<span>Pick Git Local, VerseView DB, or drop .db</span>';
      return;
    }
    if (db.isGitLocal) {
      drop.classList.add('loaded-git');
      titleEl.textContent = db.name;
      subEl.innerHTML = `<span style="color:#6ee7b7;">Editable • ${db.verses.size.toLocaleString()} verses • @${escapeHtml(gitLocalStatus.shortSha || 'main')}</span>`;
    } else {
      drop.classList.add(slot === 'A' ? 'loaded' : 'loaded-b');
      titleEl.textContent = db.name;
      subEl.innerHTML = `<span>${db.verses.size.toLocaleString()} verses • ${formatBytes(db.size)}</span>`;
    }
  }

  // ---------------------------------------------------------------------------
  // Normalization, Classification & Fast Edit Distance (Matches VerseViewServer)
  // ---------------------------------------------------------------------------
  function stripSpaces(str) {
    return String(str || '').replace(/\s+/g, '');
  }

  function stripPunct(str) {
    return String(str || '').replace(/[.,;:?!()\[\]"'\-\u2018\u2019\u201C\u201D\u200C\u200D]/g, '');
  }

  function normalizeLettersOnly(str) {
    return String(str || '')
      .replace(/&quot;|&#0*39;|&apos;|&amp;|&lt;|&gt;/gi, '')
      .replace(/[\s.,;:?!()\[\]"'\-\u2018\u2019\u201C\u201D\u200C\u200D]/g, '');
  }

  function normalizeSandhiAndOrtho(str) {
    return str
      .replace(/ெள/g, 'ௌ')
      .replace(/இராஜ/g, 'ராஜ')
      .replace(/இராத்திரி/g, 'ராத்திரி')
      .replace(/இரத்த/g, 'ரத்த')
      .replace(/இரட்ச/g, 'ரட்ச')
      .replace(/([கசதப])்(\s*)\1/g, '$2$1');
  }

  function normalizePom(str) {
    return String(str || '')
      .replace(/போகும்/g, 'போம்')
      .replace(/பொழு/g, 'போ');
  }

  function normalizeCustomRules(str) {
    let s = String(str || '');
    for (let i = 0; i < customIgnoreRules.length; i++) {
      const rule = customIgnoreRules[i];
      if (rule && rule.from) {
        s = s.split(rule.from).join(rule.to);
      }
    }
    return s;
  }

  function hasEntityOrArtifact(str) {
    if (!str) return false;
    return /&[a-zA-Z0-9#]+;/.test(str) || /\(\d+\)/.test(str) || /\[[^\]]*\]/.test(str);
  }

  function boundedLevenshtein(a, b, maxDist) {
    const m = a.length;
    const n = b.length;
    if (Math.abs(m - n) > maxDist) return maxDist + 1;
    if (a === b) return 0;
    let prev = new Int32Array(n + 1);
    let curr = new Int32Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      let rowMin = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= n; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        curr[j] = val;
        if (val < rowMin) rowMin = val;
      }
      if (rowMin > maxDist) return maxDist + 1;
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }
    return prev[n];
  }

  function classifyModifiedVerse(textA, textB) {
    const noSpaceA = stripSpaces(textA);
    const noSpaceB = stripSpaces(textB);
    const isSpaceOnly = noSpaceA === noSpaceB;
    const noPunctA = stripPunct(textA).replace(/\s+/g, ' ').trim();
    const noPunctB = stripPunct(textB).replace(/\s+/g, ' ').trim();
    const isPunctOnly = !isSpaceOnly && (noPunctA === noPunctB);
    const lettersA = normalizeLettersOnly(textA);
    const lettersB = normalizeLettersOnly(textB);
    const isSpaceOrPunctOnly = lettersA === lettersB;
    const sandhiA = normalizeSandhiAndOrtho(lettersA);
    const sandhiB = normalizeSandhiAndOrtho(lettersB);
    const isSandhiOnly = !isSpaceOrPunctOnly && (sandhiA === sandhiB);
    const isPomOnly = normalizePom(textA) === normalizePom(textB);
    const hasArtifacts = hasEntityOrArtifact(textA) || hasEntityOrArtifact(textB);
    const letterLenDiff = lettersB.length - lettersA.length;
    const absLenDiff = Math.abs(letterLenDiff);
    const tags = [];
    let primaryCategory = 'wording';

    if (absLenDiff > 20) {
      primaryCategory = 'truncated';
      tags.push('truncated');
    } else if (hasArtifacts && (isSpaceOrPunctOnly || isSandhiOnly || boundedLevenshtein(sandhiA, sandhiB, 4) <= 4)) {
      primaryCategory = 'entities';
      tags.push('entities');
    } else if (isSpaceOrPunctOnly) {
      primaryCategory = 'spacing';
      tags.push('spacing');
    } else if (isSandhiOnly) {
      primaryCategory = 'sandhi';
      tags.push('sandhi');
    } else {
      const editDist = boundedLevenshtein(sandhiA, sandhiB, 3);
      if (editDist <= 2) {
        primaryCategory = 'typo';
        tags.push('typo');
      } else {
        primaryCategory = 'wording';
        tags.push('wording');
      }
    }
    if (hasArtifacts && !tags.includes('entities')) {
      tags.push('entities');
    }
    return {
      primaryCategory,
      tags,
      isSpaceOnly,
      isPunctOnly,
      isSpaceOrPunctOnly,
      isSandhiOnly,
      isPomOnly,
      letterLenDiff,
      absLenDiff
    };
  }

  function getBookDisplayName(bookNum) {
    const idx = bookNum - 1;
    const nativeName = (dbB.bookNames && dbB.bookNames[idx]) || (dbA.bookNames && dbA.bookNames[idx]) || '';
    const engName = ENGLISH_BOOKS[idx] || `Book ${bookNum}`;
    const engAbbr = ENGLISH_ABBR[idx] || `B${bookNum}`;
    return { nativeName, engName, engAbbr };
  }

  function populateBookFilter() {
    const prev = activeBookFilter || el.bookFilter.value || 'all';
    el.bookFilter.innerHTML = `
      <option value="all">All Books (66)</option>
      <option value="ot">Old Testament (1–39)</option>
      <option value="nt">New Testament (40–66)</option>
    `;
    for (let b = 1; b <= 66; b++) {
      const { nativeName, engName } = getBookDisplayName(b);
      const opt = document.createElement('option');
      opt.value = String(b);
      opt.textContent = nativeName && nativeName !== engName ? `${b}. ${nativeName} (${engName})` : `${b}. ${engName}`;
      el.bookFilter.appendChild(opt);
    }
    el.bookFilter.value = Array.from(el.bookFilter.options).some((o) => o.value === prev) ? prev : 'all';
    activeBookFilter = el.bookFilter.value;
  }

  // ---------------------------------------------------------------------------
  // Main Comparison Runner
  // ---------------------------------------------------------------------------
  function runComparison(preservePage = false) {
    if (!dbA.loaded || !dbB.loaded) return;
    const startTime = performance.now();
    const allKeysSet = new Set();
    for (const k of dbA.verses.keys()) allKeysSet.add(k);
    for (const k of dbB.verses.keys()) allKeysSet.add(k);

    const allKeys = Array.from(allKeysSet).sort((k1, k2) => {
      const [b1, c1, v1] = k1.split(':').map(Number);
      const [b2, c2, v2] = k2.split(':').map(Number);
      return (b1 - b2) || (c1 - c2) || (v1 - v2);
    });

    const items = [];
    const byKey = new Map();
    let unchangedCount = 0;
    let letterSameCount = 0;
    let modifiedCount = 0;
    let addedCount = 0;
    let removedCount = 0;

    for (let i = 0; i < allKeys.length; i++) {
      const key = allKeys[i];
      const vA = dbA.verses.get(key);
      const vB = dbB.verses.get(key);
      const refSrc = vB || vA;
      const bookNum = refSrc.bookNum;
      const chNum = refSrc.chNum;
      const verseNum = refSrc.verseNum;
      const { nativeName, engName, engAbbr } = getBookDisplayName(bookNum);
      const displayRef = nativeName && nativeName !== engName
        ? `${nativeName} ${chNum}:${verseNum}`
        : `${engName} ${chNum}:${verseNum}`;
      const engRef = `${engAbbr} ${chNum}:${verseNum}`;

      let item;
      if (vA && vB) {
        if (vA.text === vB.text) {
          unchangedCount++;
          letterSameCount++;
          item = {
            key, bookNum, chNum, verseNum,
            nativeName, engName, engAbbr, displayRef, engRef,
            status: 'unchanged',
            textA: vA.text,
            textB: vB.text,
            primaryCategory: 'unchanged',
            tags: [],
            isSpaceOnly: false,
            isPunctOnly: false,
            isSpaceOrPunctOnly: false,
            isSandhiOnly: false,
            isPomOnly: false,
            letterLenDiff: 0
          };
        } else {
          modifiedCount++;
          const cls = classifyModifiedVerse(vA.text, vB.text);
          if (cls.isSpaceOrPunctOnly) letterSameCount++;
          item = {
            key, bookNum, chNum, verseNum,
            nativeName, engName, engAbbr, displayRef, engRef,
            status: 'modified',
            textA: vA.text,
            textB: vB.text,
            ...cls
          };
        }
      } else if (!vA && vB) {
        addedCount++;
        item = {
          key, bookNum, chNum, verseNum,
          nativeName, engName, engAbbr, displayRef, engRef,
          status: 'added',
          textA: '',
          textB: vB.text,
          primaryCategory: 'added',
          tags: [],
          isSpaceOnly: false,
          isPunctOnly: false,
          isSpaceOrPunctOnly: false,
          isSandhiOnly: false,
          isPomOnly: false,
          letterLenDiff: vB.text.length
        };
      } else {
        removedCount++;
        item = {
          key, bookNum, chNum, verseNum,
          nativeName, engName, engAbbr, displayRef, engRef,
          status: 'removed',
          textA: vA.text,
          textB: '',
          primaryCategory: 'removed',
          tags: [],
          isSpaceOnly: false,
          isPunctOnly: false,
          isSpaceOrPunctOnly: false,
          isSandhiOnly: false,
          isPomOnly: false,
          letterLenDiff: -vA.text.length
        };
      }
      items.push(item);
      byKey.set(key, item);
    }

    const total = items.length || 1;
    comparison = {
      items,
      byKey,
      total: items.length,
      unchangedCount,
      modifiedCount,
      addedCount,
      removedCount,
      exactPct: ((unchangedCount / total) * 100).toFixed(1),
      letterPct: ((letterSameCount / total) * 100).toFixed(1),
      elapsedMs: Math.round(performance.now() - startTime)
    };

    // Prune any selected keys that are no longer modified
    for (const k of Array.from(selectedKeys)) {
      const it = byKey.get(k);
      if (!it || it.status !== 'modified') selectedKeys.delete(k);
    }

    populateBookFilter();
    if (!preservePage) currentPage = 1;
    renderAll();
  }

  function normalizeForActiveIgnoreToggles(str) {
    let s = String(str || '');
    if (ignoreCustom && customIgnoreRules.length > 0) {
      s = normalizeCustomRules(s);
    }
    if (ignoreSpaces && ignorePunct) {
      s = normalizeLettersOnly(s);
    } else if (ignoreSpaces) {
      s = stripSpaces(s);
    } else if (ignorePunct) {
      s = stripPunct(s).replace(/\s+/g, ' ').trim();
    }
    if (ignorePom) {
      s = normalizePom(s);
    }
    if (ignoreSandhi) {
      s = normalizeSandhiAndOrtho(s);
    }
    return s;
  }

  function isHiddenByIgnoreToggles(item) {
    if (item.status !== 'modified') return false;
    const hasCustom = ignoreCustom && customIgnoreRules.length > 0;
    if (!ignoreSpaces && !ignorePunct && !ignoreSandhi && !ignorePom && !hasCustom) return false;
    if (!ignoreSpaces && item.isSpaceOnly) return false;
    return normalizeForActiveIgnoreToggles(item.textA) === normalizeForActiveIgnoreToggles(item.textB);
  }

  function matchesBookFilter(item) {
    if (activeBookFilter === 'all') return true;
    if (activeBookFilter === 'ot') return item.bookNum >= 1 && item.bookNum <= 39;
    if (activeBookFilter === 'nt') return item.bookNum >= 40 && item.bookNum <= 66;
    return String(item.bookNum) === activeBookFilter;
  }

  function matchesSearch(item, qLower) {
    if (!qLower) return true;
    if (item.key.includes(qLower)) return true;
    if (item.displayRef.toLowerCase().includes(qLower)) return true;
    if (item.engRef.toLowerCase().includes(qLower)) return true;
    if (item.engName.toLowerCase().includes(qLower)) return true;
    if (item.textA && item.textA.toLowerCase().includes(qLower)) return true;
    if (item.textB && item.textB.toLowerCase().includes(qLower)) return true;
    return false;
  }

  function activePageResetAndRender() {
    currentPage = 1;
    renderAll();
  }

  function updateBulkBarUI(pageItems = []) {
    const gitSlot = getGitLocalSlot();
    if (!comparison || !gitSlot) {
      el.gitBulkBar.style.display = 'none';
      return;
    }
    el.gitBulkBar.style.display = 'flex';
    const otherSlot = gitSlot === 'A' ? 'B' : 'A';
    const otherName = otherSlot === 'A' ? dbA.name : dbB.name;
    el.gitSlotPill.textContent = `Editing Git Local (Slot ${gitSlot}) ← Copy from ${otherName}`;
    el.gitSelectedCount.textContent = `${selectedKeys.size} selected`;
    el.btnClearSelection.disabled = selectedKeys.size === 0;
    el.btnBulkApply.disabled = selectedKeys.size === 0;
    el.btnBulkApply.textContent = selectedKeys.size > 0
      ? `✓ Apply Selected (${selectedKeys.size}) → Git Local`
      : '✓ Apply Selected → Git Local';

    const selectableOnPage = pageItems.filter((it) => it.status === 'modified');
    const allPageSelected = selectableOnPage.length > 0 && selectableOnPage.every((it) => selectedKeys.has(it.key));
    el.toggleSelectPage.checked = allPageSelected;
    el.toggleSelectPage.disabled = selectableOnPage.length === 0;
  }

  function renderAll() {
    if (!comparison) {
      renderEmptyOrLoadingState();
      return;
    }
    el.controlsStrip.style.display = 'flex';
    el.similarityBadge.style.display = 'inline-block';
    el.similarityBadge.textContent = `Exact ${comparison.exactPct}% • Letter Match ${comparison.letterPct}%`;

    const pairIgnoredSet = getCurrentPairIgnoredSet();
    if (el.labelDisplayIgnored) {
      el.labelDisplayIgnored.textContent = pairIgnoredSet.size > 0
        ? `Display ignored verses (${pairIgnoredSet.size.toLocaleString()})`
        : 'Display ignored verses';
    }
    updateCustomIgnoreLabel();

    let visModified = 0;
    let visAdded = 0;
    let visRemoved = 0;
    let visUnchanged = 0;
    const groupCounts = {
      all: 0, truncated: 0, entities: 0, wording: 0, typo: 0, sandhi: 0, spacing: 0
    };
    const qLower = searchQuery.trim().toLowerCase();

    for (let i = 0; i < comparison.items.length; i++) {
      const item = comparison.items[i];
      if (!displayIgnoredVerses && pairIgnoredSet.has(item.key)) continue;
      if (item.status === 'unchanged' || isHiddenByIgnoreToggles(item)) {
        visUnchanged++;
      } else if (item.status === 'modified') {
        visModified++;
      } else if (item.status === 'added') {
        visAdded++;
      } else if (item.status === 'removed') {
        visRemoved++;
      }
    }

    el.countAll.textContent = (visModified + visAdded + visRemoved).toLocaleString();
    el.countModified.textContent = visModified.toLocaleString();
    el.countAdded.textContent = visAdded.toLocaleString();
    el.countRemoved.textContent = visRemoved.toLocaleString();
    el.countUnchanged.textContent = visUnchanged.toLocaleString();

    const bookCounts = new Map();
    const tabFiltered = [];
    for (let i = 0; i < comparison.items.length; i++) {
      const item = comparison.items[i];
      if (!displayIgnoredVerses && pairIgnoredSet.has(item.key)) continue;
      const ignored = isHiddenByIgnoreToggles(item);
      const effectiveStatus = ignored ? 'unchanged' : item.status;

      if (activeTab === 'all' && effectiveStatus === 'unchanged') continue;
      if (activeTab === 'modified' && effectiveStatus !== 'modified') continue;
      if (activeTab === 'added' && effectiveStatus !== 'added') continue;
      if (activeTab === 'removed' && effectiveStatus !== 'removed') continue;
      if (activeTab === 'unchanged' && effectiveStatus !== 'unchanged') continue;
      if (!matchesSearch(item, qLower)) continue;

      const matchesActiveGroup = (
        activeGroup === 'all' ||
        item.primaryCategory === activeGroup ||
        (item.tags && item.tags.includes(activeGroup))
      );

      if (matchesActiveGroup && effectiveStatus !== 'unchanged') {
        bookCounts.set(item.bookNum, (bookCounts.get(item.bookNum) || 0) + 1);
      }
      if (!matchesBookFilter(item)) continue;

      if (effectiveStatus === 'modified') {
        groupCounts.all++;
        if (groupCounts[item.primaryCategory] !== undefined) groupCounts[item.primaryCategory]++;
        if (item.tags && item.tags.includes('entities') && item.primaryCategory !== 'entities') {
          groupCounts.entities++;
        }
      } else if (activeTab === 'all') {
        groupCounts.all++;
      }

      if (matchesActiveGroup) tabFiltered.push(item);
    }

    currentFilteredList = tabFiltered;
    el.workspaceTitle.textContent = `${dbA.name}  vs  ${dbB.name}`;
    el.workspaceSubtitle.textContent = `Showing ${currentFilteredList.length.toLocaleString()} verses • Compared ${comparison.total.toLocaleString()} verses in ${comparison.elapsedMs}ms`;

    renderGroupChips(groupCounts);
    renderBooksHeatmap(bookCounts);
    renderVerseListPage();
  }

  function renderGroupChips(groupCounts) {
    const showGroups = activeTab === 'all' || activeTab === 'modified';
    el.groupChips.style.display = showGroups ? 'flex' : 'none';
    if (!showGroups) return;

    const order = ['all', 'truncated', 'entities', 'wording', 'typo', 'sandhi', 'spacing'];
    el.groupChips.innerHTML = order.map((key) => {
      const meta = CATEGORY_META[key];
      const count = groupCounts[key] || 0;
      const isActive = activeGroup === key;
      return `
        <button type="button" class="bible-group-chip cat-${key} ${isActive ? 'active' : ''}" data-group="${key}">
          <span>${meta.icon} ${meta.label}</span>
          <span class="chip-count">${count.toLocaleString()}</span>
        </button>
      `;
    }).join('');

    el.groupChips.querySelectorAll('.bible-group-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeGroup = btn.getAttribute('data-group') || 'all';
        activePageResetAndRender();
      });
    });
  }

  function renderBooksHeatmap(bookCounts) {
    if (bookCounts.size === 0 || activeTab === 'unchanged') {
      el.booksHeatmap.style.display = 'none';
      return;
    }
    const sorted = Array.from(bookCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 14);
    el.booksHeatmap.style.display = 'flex';
    let html = '<span class="heatmap-label">Top Changed Books:</span>';
    if (activeBookFilter !== 'all') {
      html += '<button type="button" class="heatmap-book-btn" data-book="all">✕ Clear Book</button>';
    }
    sorted.forEach(([bNum, cnt]) => {
      const { nativeName, engAbbr } = getBookDisplayName(bNum);
      const label = nativeName || engAbbr;
      const isActive = activeBookFilter === String(bNum);
      html += `
        <button type="button" class="heatmap-book-btn ${isActive ? 'active' : ''}" data-book="${bNum}" title="${escapeHtml(ENGLISH_BOOKS[bNum - 1] || '')}">
          <span>${escapeHtml(label)}</span>
          <span class="heatmap-book-count">${cnt}</span>
        </button>
      `;
    });
    el.booksHeatmap.innerHTML = html;
    el.booksHeatmap.querySelectorAll('.heatmap-book-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = btn.getAttribute('data-book');
        activeBookFilter = (activeBookFilter === b) ? 'all' : b;
        el.bookFilter.value = activeBookFilter;
        saveUiPrefs();
        activePageResetAndRender();
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Grapheme-Safe Word + Character Diff Engine (Matches VerseViewServer)
  // ---------------------------------------------------------------------------
  function splitGraphemes(str) {
    if (!str) return [];
    if (graphemeSegmenter) {
      return Array.from(graphemeSegmenter.segment(str), (s) => s.segment);
    }
    return Array.from(str);
  }

  function tokenizePreserveSpaces(str) {
    if (!str) return [];
    return str.match(/\S+|\s+/g) || [];
  }

  function lcsDiff(aArr, bArr) {
    const m = aArr.length;
    const n = bArr.length;
    let start = 0;
    while (start < m && start < n && aArr[start] === bArr[start]) start++;
    let endA = m - 1;
    let endB = n - 1;
    while (endA >= start && endB >= start && aArr[endA] === bArr[endB]) {
      endA--;
      endB--;
    }
    const ops = [];
    for (let i = 0; i < start; i++) ops.push({ type: 'eq', val: aArr[i] });
    const subA = aArr.slice(start, endA + 1);
    const subB = bArr.slice(start, endB + 1);
    const sm = subA.length;
    const sn = subB.length;

    if (sm === 0) {
      for (let j = 0; j < sn; j++) ops.push({ type: 'add', val: subB[j] });
    } else if (sn === 0) {
      for (let i = 0; i < sm; i++) ops.push({ type: 'del', val: subA[i] });
    } else if (sm * sn > 40000) {
      for (let i = 0; i < sm; i++) ops.push({ type: 'del', val: subA[i] });
      for (let j = 0; j < sn; j++) ops.push({ type: 'add', val: subB[j] });
    } else {
      const dp = new Int32Array((sm + 1) * (sn + 1));
      const stride = sn + 1;
      for (let i = sm - 1; i >= 0; i--) {
        for (let j = sn - 1; j >= 0; j--) {
          if (subA[i] === subB[j]) {
            dp[i * stride + j] = dp[(i + 1) * stride + j + 1] + 1;
          } else {
            const down = dp[(i + 1) * stride + j];
            const right = dp[i * stride + j + 1];
            dp[i * stride + j] = down >= right ? down : right;
          }
        }
      }
      let i = 0;
      let j = 0;
      while (i < sm && j < sn) {
        if (subA[i] === subB[j]) {
          ops.push({ type: 'eq', val: subA[i] });
          i++;
          j++;
        } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
          ops.push({ type: 'del', val: subA[i] });
          i++;
        } else {
          ops.push({ type: 'add', val: subB[j] });
          j++;
        }
      }
      while (i < sm) ops.push({ type: 'del', val: subA[i++] });
      while (j < sn) ops.push({ type: 'add', val: subB[j++] });
    }
    for (let i = endA + 1; i < m; i++) ops.push({ type: 'eq', val: aArr[i] });
    return ops;
  }

  function formatDiffRun(text, type, isCharInline = false) {
    if (!text) return '';
    if (/^\s+$/.test(text)) {
      const spaces = text.replace(/ /g, '&nbsp;');
      return type === 'del'
        ? `<span class="diff-space-del" title="Removed space">${spaces}</span>`
        : `<span class="diff-space-add" title="Added space">${spaces}</span>`;
    }
    const safe = escapeHtml(text);
    if (type === 'del') {
      return `<span class="${isCharInline ? 'diff-char-del' : 'diff-del'}">${safe}</span>`;
    }
    return `<span class="${isCharInline ? 'diff-char-add' : 'diff-add'}">${safe}</span>`;
  }

  function renderCharDiffParts(strA, strB) {
    const gA = splitGraphemes(strA);
    const gB = splitGraphemes(strB);
    const ops = lcsDiff(gA, gB);
    const runs = [];
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (runs.length > 0 && runs[runs.length - 1].type === op.type) {
        runs[runs.length - 1].val += op.val;
      } else {
        runs.push({ type: op.type, val: op.val });
      }
    }
    let htmlA = '';
    let htmlB = '';
    let unified = '';
    let eqCount = 0;
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      if (r.type === 'eq') {
        eqCount += splitGraphemes(r.val).length;
        const safe = escapeHtml(r.val);
        htmlA += safe;
        htmlB += safe;
        unified += safe;
      } else if (r.type === 'del') {
        htmlA += formatDiffRun(r.val, 'del', false);
        unified += formatDiffRun(r.val, 'del', false);
      } else {
        htmlB += formatDiffRun(r.val, 'add', false);
        unified += formatDiffRun(r.val, 'add', false);
      }
    }
    const maxLen = Math.max(gA.length, gB.length, 1);
    return { htmlA, htmlB, unified, ratio: eqCount / maxLen };
  }

  function countWords(str) {
    const trimmed = String(str || '').trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }

  function isSimpleSingleWordEdit(delStr, addStr) {
    if (!delStr || !addStr) return false;
    if (stripSpaces(delStr) === stripSpaces(addStr)) return true;
    if (countWords(delStr) === 1 && countWords(addStr) === 1) {
      const gA = splitGraphemes(delStr);
      const gB = splitGraphemes(addStr);
      const ops = lcsDiff(gA, gB);
      let eq = 0;
      for (let i = 0; i < ops.length; i++) if (ops[i].type === 'eq') eq++;
      return (eq / Math.max(gA.length, gB.length, 1)) >= 0.45;
    }
    return false;
  }

  function buildWordAndCharDiff(textA, textB) {
    const tokA = tokenizePreserveSpaces(textA);
    const tokB = tokenizePreserveSpaces(textB);
    const ops = lcsDiff(tokA, tokB);
    const blocks = [];
    let i = 0;
    while (i < ops.length) {
      if (ops[i].type === 'eq') {
        let eqText = '';
        while (i < ops.length && ops[i].type === 'eq') eqText += ops[i++].val;
        blocks.push({ kind: 'eq', text: eqText });
      } else {
        let delText = '';
        let addText = '';
        while (i < ops.length && ops[i].type !== 'eq') {
          if (ops[i].type === 'del') delText += ops[i].val;
          else addText += ops[i].val;
          i++;
        }
        blocks.push({ kind: 'chg', del: delText, add: addText });
      }
    }

    const merged = [];
    for (let b = 0; b < blocks.length; b++) {
      const cur = blocks[b];
      if (
        cur.kind === 'eq' &&
        /^\s+$/.test(cur.text) &&
        merged.length > 0 &&
        merged[merged.length - 1].kind === 'chg' &&
        b + 1 < blocks.length &&
        blocks[b + 1].kind === 'chg'
      ) {
        const prevChg = merged[merged.length - 1];
        const nextChg = blocks[b + 1];
        if (!isSimpleSingleWordEdit(prevChg.del, prevChg.add) || !isSimpleSingleWordEdit(nextChg.del, nextChg.add)) {
          prevChg.del += cur.text + nextChg.del;
          prevChg.add += cur.text + nextChg.add;
          b++;
          continue;
        }
      }
      merged.push(cur);
    }

    let htmlA = '';
    let htmlB = '';
    let unified = '';
    for (let b = 0; b < merged.length; b++) {
      const blk = merged[b];
      if (blk.kind === 'eq') {
        const safe = escapeHtml(blk.text);
        htmlA += safe;
        htmlB += safe;
        unified += safe;
        continue;
      }
      const delChunk = blk.del;
      const addChunk = blk.add;
      if (delChunk && addChunk) {
        const sameWithoutSpaces = stripSpaces(delChunk) === stripSpaces(addChunk);
        const wA = countWords(delChunk);
        const wB = countWords(addChunk);
        let useGraphemeInline = false;
        let charSub = null;
        if (sameWithoutSpaces) {
          charSub = renderCharDiffParts(delChunk, addChunk);
          useGraphemeInline = true;
        } else if (wA <= 1 && wB <= 1 && delChunk.length <= 60 && addChunk.length <= 60) {
          charSub = renderCharDiffParts(delChunk, addChunk);
          if (charSub.ratio >= 0.4) useGraphemeInline = true;
        } else if (delChunk.length <= 50 && addChunk.length <= 50) {
          charSub = renderCharDiffParts(delChunk, addChunk);
          if (charSub.ratio >= 0.75) useGraphemeInline = true;
        }
        if (useGraphemeInline && charSub) {
          htmlA += charSub.htmlA;
          htmlB += charSub.htmlB;
          unified += charSub.unified;
        } else {
          htmlA += formatDiffRun(delChunk, 'del', false);
          htmlB += formatDiffRun(addChunk, 'add', false);
          unified += formatDiffRun(delChunk, 'del', false) + ' ' + formatDiffRun(addChunk, 'add', false);
        }
      } else if (delChunk) {
        const run = formatDiffRun(delChunk, 'del', false);
        htmlA += run;
        unified += run;
      } else if (addChunk) {
        const run = formatDiffRun(addChunk, 'add', false);
        htmlB += run;
        unified += run;
      }
    }
    return { htmlA, htmlB, unified };
  }

  // ---------------------------------------------------------------------------
  // Empty State & Verse List Rendering
  // ---------------------------------------------------------------------------
  function renderEmptyOrLoadingState() {
    el.controlsStrip.style.display = 'none';
    el.gitBulkBar.style.display = 'none';
    el.booksHeatmap.style.display = 'none';
    el.similarityBadge.style.display = 'none';
    el.footerPagination.innerHTML = '';

    const quickButtons = [];
    quickButtons.push(`
      <button type="button" id="btn-quick-compare-bsi" class="btn-quick-pair">
        ⚡ Quick Compare: Tamil BSI vs Git Local
      </button>
    `);
    quickButtons.push(`
      <button type="button" id="btn-quick-git-local" class="btn-cleaner-nav" style="padding: 9px 14px; font-size: 13px;">
        📂 Load Git Local (TamilBible-OVR-2012) into A
      </button>
    `);
    if (!vvServerCloned) {
      quickButtons.push(`
        <button type="button" id="btn-quick-sync-vv" class="btn-cleaner-nav" style="padding: 9px 14px; font-size: 13px;">
          🔄 Clone VerseViewServer Reference DBs
        </button>
      `);
    }

    el.listContainer.innerHTML = `
      <div class="bible-empty-state">
        <div style="font-size: 38px;">📖</div>
        <h3>Compare &amp; Edit Tamil Bible Versions</h3>
        <p>
          Select <strong>Git Local</strong> (to compare and edit <code>TamilBible-OVR-2012</code>), pick any reference database from <strong>VerseViewServer</strong>, or drop local SQLite <code>.db</code> files into Slot A and Slot B above.
        </p>
        <div class="quick-actions-row">${quickButtons.join('')}</div>
      </div>
    `;

    const btnGit = document.getElementById('btn-quick-git-local');
    if (btnGit) {
      btnGit.addEventListener('click', () => loadServerBible(GIT_LOCAL_OPTION, 'A'));
    }
    const btnSyncVv = document.getElementById('btn-quick-sync-vv');
    if (btnSyncVv) {
      btnSyncVv.addEventListener('click', () => syncVerseViewServer(false));
    }
    const btnQuickBsi = document.getElementById('btn-quick-compare-bsi');
    if (btnQuickBsi) {
      btnQuickBsi.addEventListener('click', async () => {
        btnQuickBsi.disabled = true;
        try {
          if (dbA.loaded && dbA.isGitLocal) {
            dbA = createEmptyDb('Bible A (Reference)');
            updateDbCardUI('A');
          }

          const loadSlotA = (async () => {
            if (!vvServerCloned || !serverVersions.some((v) => v.file === 'tamil.db')) {
              const ok = await syncVerseViewServer(false);
              if (!ok) return;
            }
            await loadServerBible('tamil.db', 'A');
          })();

          const loadSlotB = (async () => {
            if (!gitLocalStatus.cloned) {
              await cloneAndLoadGitLocal(gitLocalStatus.repoUrl || DEFAULT_REPO_URL, 'B', false);
            } else {
              await loadGitLocalIntoSlot('B');
            }
          })();

          await Promise.all([loadSlotA, loadSlotB]);
        } finally {
          if (btnQuickBsi.isConnected) btnQuickBsi.disabled = false;
        }
      });
    }
  }

  function renderVerseListPage() {
    const total = currentFilteredList.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * pageSize;
    const pageItems = currentFilteredList.slice(startIdx, startIdx + pageSize);
    const gitSlot = getGitLocalSlot();

    updateBulkBarUI(pageItems);

    if (pageItems.length === 0) {
      el.listContainer.innerHTML = `
        <div class="bible-empty-state">
          <div style="font-size: 30px;">✨</div>
          <h3>No matching verses</h3>
          <p>Try clearing search text, switching category chips, or turning off ignore toggles.</p>
        </div>
      `;
    } else {
      const otherSlot = gitSlot === 'A' ? 'B' : 'A';
      const pairIgnoredSet = getCurrentPairIgnoredSet();
      el.listContainer.innerHTML = pageItems.map((item) => {
        const catMeta = CATEGORY_META[item.primaryCategory];
        const statusClass = item.status === 'modified' ? `cat-${item.primaryCategory}` : `status-${item.status}`;
        const isSelected = selectedKeys.has(item.key);
        const isEdited = editedSessionKeys.has(item.key);
        const isManuallyIgnored = pairIgnoredSet.has(item.key);

        let badgesHtml = '';
        if (isManuallyIgnored) {
          badgesHtml += '<span class="bible-cat-badge badge-ignored">🚫 Ignored</span>';
        }
        if (isEdited) {
          badgesHtml += '<span class="bible-cat-badge badge-edited">✎ Edited</span>';
        }
        if (item.status === 'modified' && catMeta) {
          badgesHtml += `<span class="bible-cat-badge ${catMeta.badgeClass}">${catMeta.icon} ${catMeta.label}</span>`;
          if (item.tags.includes('entities') && item.primaryCategory !== 'entities') {
            badgesHtml += '<span class="bible-cat-badge badge-entities">🏷️ Entities</span>';
          }
          if (item.letterLenDiff !== 0) {
            const sign = item.letterLenDiff > 0 ? '+' : '';
            badgesHtml += `<span class="bible-cat-badge badge-delta">${sign}${item.letterLenDiff} ch</span>`;
          }
        } else if (item.status === 'added') {
          badgesHtml += '<span class="bible-cat-badge badge-added">➕ Only in B</span>';
        } else if (item.status === 'removed') {
          badgesHtml += '<span class="bible-cat-badge badge-removed">➖ Only in A</span>';
        } else {
          badgesHtml += '<span class="bible-cat-badge badge-unchanged">🔒 Unchanged</span>';
        }

        let actionsHtml = '';
        const draftVerses = gitSlot ? getCurrentRepoDraftEntry().verses : null;
        const canRevert = Boolean(gitSlot && (isEdited || (draftVerses && draftVerses[item.key])));
        if (gitSlot) {
          if (item.status === 'modified') {
            actionsHtml += `<button type="button" class="btn-card-action btn-card-copy" data-copy-key="${escapeHtml(item.key)}" title="Copy Slot ${otherSlot} text into Git Local">Use ${otherSlot} → Git</button>`;
          }
          actionsHtml += `<button type="button" class="btn-card-action" data-edit-key="${escapeHtml(item.key)}" title="Edit Git Local verse manually">✎ Edit</button>`;
          if (canRevert) {
            actionsHtml += `<button type="button" class="btn-card-action btn-card-revert" data-revert-book="${item.bookNum}" data-revert-ch="${item.chNum}" data-revert-verse="${item.verseNum}" title="Revert this verse back to HEAD in Git Local">↩ Revert</button>`;
          }
        }
        actionsHtml += `<button type="button" class="btn-card-action btn-card-ignore ${isManuallyIgnored ? 'is-ignored' : ''}" data-ignore-key="${escapeHtml(item.key)}" title="${isManuallyIgnored ? 'Restore this verse for this pair of versions' : 'Ignore this verse for this pair of versions'}">${isManuallyIgnored ? '↩ Unignore' : '🚫 Ignore'}</button>`;

        let checkboxHtml = '';
        if (gitSlot && item.status === 'modified') {
          checkboxHtml = `<input type="checkbox" class="verse-select-checkbox" data-select-key="${escapeHtml(item.key)}" ${isSelected ? 'checked' : ''} title="Select for bulk apply to Git Local">`;
        }

        let bodyHtml = '';
        if (item.status === 'modified') {
          const diff = buildWordAndCharDiff(item.textA, item.textB);
          if (cardViewMode === 'stacked') {
            bodyHtml = `
              <div class="bible-diff-stacked">
                <div class="bible-stacked-row row-a"><span class="bible-row-tag">${dbA.isGitLocal ? 'GIT' : 'A'}</span><div>${diff.htmlA}</div></div>
                <div class="bible-stacked-row row-b"><span class="bible-row-tag">${dbB.isGitLocal ? 'GIT' : 'B'}</span><div>${diff.htmlB}</div></div>
              </div>
            `;
          } else {
            bodyHtml = `<div class="bible-diff-inline">${diff.unified}</div>`;
          }
        } else {
          bodyHtml = `<div class="bible-diff-inline">${escapeHtml(item.textB || item.textA)}</div>`;
        }

        return `
          <article class="bible-verse-card ${statusClass} ${isSelected ? 'selected-for-bulk' : ''} ${isManuallyIgnored ? 'is-manually-ignored' : ''}" data-key="${escapeHtml(item.key)}">
            <div class="bible-verse-card-header">
              <div class="bible-verse-ref-wrap">
                ${checkboxHtml}
                <span class="bible-verse-ref">${escapeHtml(item.displayRef)}</span>
                <span class="bible-verse-ref-sub">${escapeHtml(item.engRef)} • ${escapeHtml(item.key)}</span>
              </div>
              <div class="bible-verse-badges">
                ${badgesHtml}
                ${actionsHtml}
              </div>
            </div>
            ${bodyHtml}
          </article>
        `;
      }).join('');

      el.listContainer.querySelectorAll('.verse-select-checkbox').forEach((chk) => {
        chk.addEventListener('click', (e) => e.stopPropagation());
        chk.addEventListener('change', (e) => {
          const key = chk.getAttribute('data-select-key');
          if (e.target.checked) selectedKeys.add(key);
          else selectedKeys.delete(key);
          const card = chk.closest('.bible-verse-card');
          if (card) card.classList.toggle('selected-for-bulk', e.target.checked);
          updateBulkBarUI(pageItems);
        });
      });

      el.listContainer.querySelectorAll('[data-copy-key]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const key = btn.getAttribute('data-copy-key');
          openApplyConfirmation([key]);
        });
      });

      el.listContainer.querySelectorAll('[data-edit-key]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const key = btn.getAttribute('data-edit-key');
          openDiffModal(key, true);
        });
      });

      el.listContainer.querySelectorAll('[data-revert-book]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          btn.disabled = true;
          try {
            await revertSingleVerseInGitLocal(
              Number(btn.getAttribute('data-revert-book')),
              Number(btn.getAttribute('data-revert-ch')),
              Number(btn.getAttribute('data-revert-verse'))
            );
          } finally {
            if (btn.isConnected) btn.disabled = false;
          }
        });
      });

      el.listContainer.querySelectorAll('[data-ignore-key]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const key = btn.getAttribute('data-ignore-key');
          const wasIgnored = isVerseManuallyIgnored(key);
          setVerseIgnoredForCurrentPair(key, !wasIgnored);
          renderAll();
          showToast(wasIgnored ? 'Verse restored to list' : 'Verse ignored for this pair', 'info');
        });
      });

      el.listContainer.querySelectorAll('.bible-verse-card').forEach((card) => {
        card.addEventListener('click', () => {
          openDiffModal(card.getAttribute('data-key'), false);
        });
      });
    }

    const fromNum = total === 0 ? 0 : startIdx + 1;
    const toNum = Math.min(startIdx + pageSize, total);
    el.footerInfo.textContent = `Showing ${fromNum.toLocaleString()}–${toNum.toLocaleString()} of ${total.toLocaleString()} verses`;

    el.footerPagination.innerHTML = `
      <div class="bible-page-bar">
        <button type="button" class="bible-page-btn" id="btn-page-first" ${currentPage <= 1 ? 'disabled' : ''}>« First</button>
        <button type="button" class="bible-page-btn" id="btn-page-prev" ${currentPage <= 1 ? 'disabled' : ''}>‹ Prev</button>
        <span style="font-size:12px; color:#cbd5e1; padding:0 6px;">Page ${currentPage} / ${totalPages}</span>
        <button type="button" class="bible-page-btn" id="btn-page-next" ${currentPage >= totalPages ? 'disabled' : ''}>Next ›</button>
        <button type="button" class="bible-page-btn" id="btn-page-last" ${currentPage >= totalPages ? 'disabled' : ''}>Last »</button>
      </div>
    `;
    document.getElementById('btn-page-first')?.addEventListener('click', () => { currentPage = 1; renderVerseListPage(); window.scrollTo(0, 0); });
    document.getElementById('btn-page-prev')?.addEventListener('click', () => { if (currentPage > 1) { currentPage--; renderVerseListPage(); window.scrollTo(0, 0); } });
    document.getElementById('btn-page-next')?.addEventListener('click', () => { if (currentPage < totalPages) { currentPage++; renderVerseListPage(); window.scrollTo(0, 0); } });
    document.getElementById('btn-page-last')?.addEventListener('click', () => { currentPage = totalPages; renderVerseListPage(); window.scrollTo(0, 0); });
  }

  // ---------------------------------------------------------------------------
  // Single & Bulk Apply to Git Local (With Confirmation Dialog)
  // ---------------------------------------------------------------------------
  function buildApplyItemFromKey(key) {
    const gitSlot = getGitLocalSlot();
    if (!gitSlot || !comparison) return null;
    const item = comparison.byKey.get(key);
    if (!item || item.status !== 'modified') return null;
    const currentGitText = gitSlot === 'A' ? item.textA : item.textB;
    const sourceOtherText = gitSlot === 'A' ? item.textB : item.textA;
    return {
      key: item.key,
      bookNum: item.bookNum,
      chNum: item.chNum,
      verseNum: item.verseNum,
      displayRef: item.displayRef,
      engRef: item.engRef,
      before: currentGitText,
      after: sourceOtherText
    };
  }

  function openApplyConfirmation(keys) {
    const gitSlot = getGitLocalSlot();
    if (!gitSlot) {
      showToast('Load Git Local into Slot A or B first', 'warn');
      return;
    }
    const items = keys.map(buildApplyItemFromKey).filter(Boolean);
    if (items.length === 0) {
      showToast('No modified verses selected to copy', 'warn');
      return;
    }
    pendingApplyItems = items;
    const otherName = gitSlot === 'A' ? dbB.name : dbA.name;
    el.confirmApplyTitle.textContent = items.length === 1
      ? `Confirm Copy to Git Local — ${items[0].displayRef}`
      : `Confirm Bulk Copy (${items.length} Verses) → Git Local`;
    el.confirmApplyDesc.textContent = `This will update ${items.length} verse(s) in temporary Git Local (.tmp-repo/src/) using text from "${otherName}" (UTF-8, LF line endings). Nothing is pushed to GitHub until you click Commit & Push.`;

    const previewLimit = 80;
    const slice = items.slice(0, previewLimit);
    el.confirmApplyList.innerHTML = slice.map((it) => {
      const diff = buildWordAndCharDiff(it.before, it.after);
      return `
        <div class="confirm-diff-item">
          <div class="confirm-diff-item-hdr">${escapeHtml(it.displayRef)} <span style="color:#64748b;font-weight:400;">(${escapeHtml(it.engRef)})</span></div>
          <div class="bible-diff-inline">${diff.unified}</div>
        </div>
      `;
    }).join('') + (items.length > previewLimit
      ? `<div class="modal-helper-text" style="text-align:center;">…and ${items.length - previewLimit} more verse(s)</div>`
      : '');

    el.confirmApplyOverlay.style.display = 'flex';
    registerDialogBack('confirm-apply', () => closeConfirmApply(true));
  }

  function closeConfirmApply(fromBack = false) {
    if (el.confirmApplyOverlay.style.display === 'none') return;
    el.confirmApplyOverlay.style.display = 'none';
    pendingApplyItems = [];
    unregisterDialogBack('confirm-apply', fromBack);
  }

  async function saveVerseUpdatesToGitLocal(updates) {
    const gitSlot = getGitLocalSlot();
    if (!gitSlot) return false;
    const gitDb = gitSlot === 'A' ? dbA : dbB;
    const beforeMap = new Map();
    for (const u of updates || []) {
      const k = `${u.bookNum}:${u.chNum}:${u.verseNum}`;
      beforeMap.set(k, gitDb.verses.get(k)?.text ?? '');
    }
    try {
      const res = await apiFetch('/api/git-local/verses', {
        method: 'POST',
        body: { updates }
      });

      for (const ref of res.updatedRefs || []) {
        gitDb.verses.set(ref.key, {
          bookNum: ref.bookNum,
          chNum: ref.chNum,
          verseNum: ref.verseNum,
          text: ref.text
        });
        editedSessionKeys.add(ref.key);
        selectedKeys.delete(ref.key);
      }
      recordEditedVersesInDrafts(res.updatedRefs || [], beforeMap);

      if (res.status) {
        gitLocalStatus = { ...gitLocalStatus, ...res.status };
        updateGitDirtyBadge();
        updateDbCardUI(gitSlot);
      }

      runComparison(true);
      showToast(`Saved ${res.updatedCount} verse(s) to Git Local`, 'success');
      return true;
    } catch (err) {
      if (err.code === 'REPO_WIPED') {
        await handleRepoWipedRecovery(err.data?.repoUrl);
      } else {
        showToast(`Save failed: ${err.message}`, 'error');
      }
      return false;
    }
  }

  async function revertSingleVerseInGitLocal(bookNum, chNum, verseNum) {
    try {
      const res = await apiFetch('/api/git-local/revert', {
        method: 'POST',
        body: { refs: [{ bookNum, chNum, verseNum }] }
      });

      const gitSlot = getGitLocalSlot();
      const gitDb = gitSlot === 'A' ? dbA : (gitSlot === 'B' ? dbB : null);
      const revertedKeys = [];
      for (const ref of res.revertedRefs || []) {
        if (gitDb) {
          gitDb.verses.set(ref.key, {
            bookNum: ref.bookNum,
            chNum: ref.chNum,
            verseNum: ref.verseNum,
            text: ref.text
          });
        }
        editedSessionKeys.delete(ref.key);
        selectedKeys.delete(ref.key);
        revertedKeys.push(ref.key);
      }
      if (revertedKeys.length > 0) {
        removeDraftKeys(revertedKeys);
      }

      if (res.status) {
        gitLocalStatus = { ...gitLocalStatus, ...res.status };
        updateGitDirtyBadge();
        if (gitSlot) updateDbCardUI(gitSlot);
      }

      if (dbA.loaded && dbB.loaded) {
        runComparison(true);
      }
      const { displayRef } = getRefLabelFromCoords(bookNum, chNum, verseNum);
      showToast(`Reverted ${displayRef} back to HEAD`, 'info');
      checkGitLocalSync({ autoOpenOnLocalDrafts: false, notifyNewToast: false });
      return true;
    } catch (err) {
      if (err.code === 'REPO_WIPED') {
        await handleRepoWipedRecovery(err.data?.repoUrl);
      } else {
        showToast(`Revert failed: ${err.message}`, 'error');
      }
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Verse Diff Inspector & Manual Editor Modal
  // ---------------------------------------------------------------------------
  function openDiffModal(key, focusEditor = false) {
    if (!comparison) return;
    const item = comparison.byKey.get(key);
    if (!item) return;
    currentModalKey = key;

    el.modalTitle.textContent = `${item.displayRef} (${item.engRef})`;
    const catMeta = CATEGORY_META[item.primaryCategory];
    const isManuallyIgnored = isVerseManuallyIgnored(key);
    let badges = '';
    if (isManuallyIgnored) badges += '<span class="bible-cat-badge badge-ignored">🚫 Ignored</span>';
    if (editedSessionKeys.has(key)) badges += '<span class="bible-cat-badge badge-edited">✎ Edited</span>';
    if (item.status === 'modified' && catMeta) {
      badges += `<span class="bible-cat-badge ${catMeta.badgeClass}">${catMeta.icon} ${catMeta.label}</span>`;
    }
    el.modalBadges.innerHTML = badges;
    el.modalMetaStrip.innerHTML = `
      <span>Coord: <strong>${escapeHtml(item.key)}</strong></span>
      <span>A: <strong>${escapeHtml(dbA.name)}</strong> (${item.textA.length} chars)</span>
      <span>B: <strong>${escapeHtml(dbB.name)}</strong> (${item.textB.length} chars)</span>
    `;

    const diff = modalGranularity === 'char'
      ? renderCharDiffParts(item.textA, item.textB)
      : buildWordAndCharDiff(item.textA, item.textB);

    let mainDiffHtml = '';
    if (modalLayout === 'side-by-side') {
      mainDiffHtml = `
        <div class="bible-modal-grid">
          <div class="bible-modal-pane">
            <div class="bible-modal-pane-header">
              <span>${dbA.isGitLocal ? '📂 GIT LOCAL (A)' : 'A'}: ${escapeHtml(dbA.name)}</span>
            </div>
            <div class="bible-modal-pane-text">${diff.htmlA || '<em style="color:#64748b;">(empty)</em>'}</div>
          </div>
          <div class="bible-modal-pane">
            <div class="bible-modal-pane-header">
              <span>${dbB.isGitLocal ? '📂 GIT LOCAL (B)' : 'B'}: ${escapeHtml(dbB.name)}</span>
            </div>
            <div class="bible-modal-pane-text">${diff.htmlB || '<em style="color:#64748b;">(empty)</em>'}</div>
          </div>
        </div>
      `;
    } else {
      mainDiffHtml = `
        <div class="bible-modal-pane">
          <div class="bible-modal-pane-header"><span>Unified Inline Diff (A → B)</span></div>
          <div class="bible-modal-pane-text">${diff.unified}</div>
        </div>
      `;
    }

    // Git Local Manual Edit & Quick Copy Panel
    const gitSlot = getGitLocalSlot();
    let editorHtml = '';
    if (gitSlot) {
      const otherSlot = gitSlot === 'A' ? 'B' : 'A';
      const currentGitText = gitSlot === 'A' ? item.textA : item.textB;
      const otherText = gitSlot === 'A' ? item.textB : item.textA;
      const otherName = gitSlot === 'A' ? dbB.name : dbA.name;
      editorHtml = `
        <div class="git-editor-panel">
          <div class="git-editor-header">
            <strong style="font-size:13px; color:#6ee7b7;">✎ Edit Verse in Git Local (Slot ${gitSlot} • UTF-8 / single line)</strong>
            ${item.status === 'modified' ? `<button type="button" id="btn-modal-copy-other" class="btn-card-action btn-card-copy">Use Slot ${otherSlot} (${escapeHtml(otherName)}) → Git Local</button>` : ''}
          </div>
          <textarea id="modal-git-editor-input" class="git-editor-textarea" rows="1">${escapeHtml(currentGitText)}</textarea>
          <div id="modal-editor-live-diff" class="bible-diff-inline" style="font-size:13px; color:#94a3b8;"></div>
          <div class="git-editor-actions">
            <span class="field-hint">Line breaks are disallowed (1 line = 1 verse). Saved locally to <code>.tmp-repo</code>.</span>
            <div style="display:flex; gap:8px;">
              <button type="button" id="btn-modal-reset-input" class="btn-cleaner-nav">Reset Input</button>
              <button type="button" id="btn-modal-save-manual" class="btn-apply-primary">✓ Save Manual Edit to Git Local</button>
            </div>
          </div>
        </div>
      `;
      void otherText;
    }

    // Surrounding chapter context (±2 verses) inside a default-collapsed expander
    const ctxRows = [];
    for (let v = Math.max(1, item.verseNum - 2); v <= item.verseNum + 2; v++) {
      const ck = `${item.bookNum}:${item.chNum}:${v}`;
      const cA = dbA.verses.get(ck)?.text || '';
      const cB = dbB.verses.get(ck)?.text || '';
      if (!cA && !cB) continue;
      if (cA === cB) {
        ctxRows.push(`
          <div class="bible-context-row ${v === item.verseNum ? 'ctx-current' : ''}">
            <span class="bible-context-vnum">${item.chNum}:${v}</span>
            <div class="ctx-same">${escapeHtml(cA)}</div>
          </div>
        `);
      } else {
        ctxRows.push(`
          <div class="bible-context-row ${v === item.verseNum ? 'ctx-current' : ''}">
            <span class="bible-context-vnum">${item.chNum}:${v}</span>
            <div>${escapeHtml(cA)}</div>
            <div class="ctx-b">${escapeHtml(cB)}</div>
          </div>
        `);
      }
    }

    el.modalBody.innerHTML = `
      ${mainDiffHtml}
      ${editorHtml}
      <details class="bible-context-section">
        <summary class="bible-context-title">Surrounding Chapter Context (${ctxRows.length})</summary>
        <div class="bible-context-list">${ctxRows.join('')}</div>
      </details>
    `;

    el.btnModalGranularity.textContent = modalGranularity === 'char' ? '🔤 Pure Char' : '🔤 Word+Char';
    el.btnModalLayout.textContent = modalLayout === 'side-by-side' ? '◫ Side-by-Side' : '☰ Unified';
    if (el.btnModalIgnore) {
      el.btnModalIgnore.textContent = isManuallyIgnored ? '↩ Unignore' : '🚫 Ignore';
      el.btnModalIgnore.classList.toggle('is-ignored', isManuallyIgnored);
      el.btnModalIgnore.title = isManuallyIgnored
        ? 'Restore this verse for this pair of versions'
        : 'Ignore this verse for this pair of versions';
    }

    const idx = currentFilteredList.findIndex((x) => x.key === key);
    el.btnModalPrev.disabled = idx <= 0;
    el.btnModalNext.disabled = idx < 0 || idx >= currentFilteredList.length - 1;

    if (gitSlot) {
      const inputEl = document.getElementById('modal-git-editor-input');
      const liveDiffEl = document.getElementById('modal-editor-live-diff');
      const originalGitText = gitSlot === 'A' ? item.textA : item.textB;
      const otherText = gitSlot === 'A' ? item.textB : item.textA;

      const updateLivePreview = () => {
        const val = inputEl.value.replace(/[\r\n]+/g, ' ').trim();
        if (val === originalGitText) {
          liveDiffEl.innerHTML = '<span>No manual changes typed yet.</span>';
        } else {
          const d = buildWordAndCharDiff(originalGitText, val);
          liveDiffEl.innerHTML = `<strong style="color:#cbd5e1;">Change preview:</strong> ${d.unified}`;
        }
      };
      updateLivePreview();

      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
        }
      });
      inputEl.addEventListener('input', updateLivePreview);

      document.getElementById('btn-modal-reset-input')?.addEventListener('click', () => {
        inputEl.value = originalGitText;
        updateLivePreview();
      });

      document.getElementById('btn-modal-copy-other')?.addEventListener('click', () => {
        if (otherText) openApplyConfirmation([item.key]);
      });

      document.getElementById('btn-modal-save-manual')?.addEventListener('click', async () => {
        const nextText = inputEl.value.replace(/[\r\n]+/g, ' ').trim();
        if (!nextText) {
          showToast('Verse text cannot be empty', 'error');
          return;
        }
        if (nextText === originalGitText) {
          showToast('No changes to save', 'info');
          return;
        }
        const ok = await saveVerseUpdatesToGitLocal([{
          bookNum: item.bookNum,
          chNum: item.chNum,
          verseNum: item.verseNum,
          text: nextText
        }]);
        if (ok) openDiffModal(item.key, false);
      });

      if (focusEditor) {
        setTimeout(() => {
          inputEl.focus();
          inputEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 60);
      }
    }

    el.modalOverlay.style.display = 'flex';
    registerDialogBack('diff-modal', () => closeDiffModal(true));

    // Size the edit verse textarea on open to content height + 1 extra line (while keeping manual resize handle)
    if (gitSlot) {
      const inputEl = document.getElementById('modal-git-editor-input');
      if (inputEl) {
        inputEl.style.height = 'auto';
        const cs = window.getComputedStyle(inputEl);
        const lineH = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) * 1.6) || 24;
        const borderV = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
        inputEl.style.height = `${Math.ceil(inputEl.scrollHeight + lineH + borderV)}px`;
      }
    }
  }

  function closeDiffModal(fromBack = false) {
    if (el.modalOverlay.style.display === 'none') return;
    el.modalOverlay.style.display = 'none';
    currentModalKey = null;
    unregisterDialogBack('diff-modal', fromBack);
  }

  function navigateDiffModal(delta) {
    if (!currentModalKey) return;
    const idx = currentFilteredList.findIndex((x) => x.key === currentModalKey);
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < currentFilteredList.length) {
      openDiffModal(currentFilteredList[nextIdx].key, false);
    }
  }

  // ---------------------------------------------------------------------------
  // Pre-Commit Diff Review & GitHub Push Modal
  // ---------------------------------------------------------------------------
  function formatVerseRangeList(nums) {
    if (!nums || nums.length === 0) return '';
    const sorted = Array.from(new Set(nums)).sort((a, b) => a - b);
    const ranges = [];
    let start = sorted[0];
    let prev = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] === prev + 1) {
        prev = sorted[i];
      } else {
        ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
        start = sorted[i];
        prev = sorted[i];
      }
    }
    ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
    return ranges.join(', ');
  }

  function buildSuggestedCommitMessage(preview) {
    if (!preview || !Array.isArray(preview.fileDiffs) || preview.fileDiffs.length === 0) return '';

    const files = preview.fileDiffs;
    const totalVerses = preview.totalChangedVerses || 0;

    // Single file changed -> 1 line (or 2 lines if verse list is long)
    if (files.length === 1) {
      const f = files[0];
      const engName = (f.bookNum && ENGLISH_BOOKS[f.bookNum - 1]) ? ENGLISH_BOOKS[f.bookNum - 1] : '';
      const bookLabel = engName && f.bookName !== engName ? `${f.bookName} (${engName})` : f.bookName;
      const vNums = (f.verseChanges || []).map((vc) => vc.verseNum);
      const rangeStr = formatVerseRangeList(vNums);
      const singleLine = f.chNum
        ? `Update ${bookLabel} ${f.chNum}:${rangeStr}`
        : `Update ${bookLabel} (${totalVerses} verse${totalVerses === 1 ? '' : 's'})`;

      if (singleLine.length <= 85) {
        return singleLine;
      }
      const line1 = `Update ${bookLabel} ${f.chNum || ''} (${totalVerses} verse${totalVerses === 1 ? '' : 's'})`.replace(/\s+/g, ' ').trim();
      const shortRange = rangeStr.length > 90 ? `${rangeStr.slice(0, 87)}...` : rangeStr;
      return `${line1}\nVerses: ${shortRange}`;
    }

    // Multiple files changed -> 2 concise lines
    const distinctBooks = new Set(files.map((f) => f.bookNum || f.bookName));
    let line1;
    if (distinctBooks.size === 1) {
      const f0 = files[0];
      const engName = (f0.bookNum && ENGLISH_BOOKS[f0.bookNum - 1]) ? ENGLISH_BOOKS[f0.bookNum - 1] : '';
      const bookLabel = engName && f0.bookName !== engName ? `${f0.bookName} (${engName})` : f0.bookName;
      line1 = `Update ${totalVerses} verse${totalVerses === 1 ? '' : 's'} in ${bookLabel} (${files.length} chapters)`;
    } else {
      line1 = `Update ${totalVerses} verse${totalVerses === 1 ? '' : 's'} across ${files.length} chapters (${distinctBooks.size} books)`;
    }

    const parts = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const abbr = (f.bookNum && ENGLISH_ABBR[f.bookNum - 1]) ? ENGLISH_ABBR[f.bookNum - 1] : f.bookName;
      const vNums = (f.verseChanges || []).map((vc) => vc.verseNum);
      const rangeStr = formatVerseRangeList(vNums);
      parts.push(f.chNum ? `${abbr} ${f.chNum}:${rangeStr}` : abbr);
    }

    let line2 = '';
    for (let i = 0; i < parts.length; i++) {
      const candidate = line2 ? `${line2}; ${parts[i]}` : parts[i];
      if (candidate.length > 110 && line2) {
        const remaining = parts.length - i;
        line2 += `; +${remaining} more`;
        break;
      }
      line2 = candidate;
    }

    return line2 ? `${line1}\n${line2}` : line1;
  }

  function closeCommitModal(fromBack = false) {
    if (el.commitModalOverlay.style.display === 'none') return;
    el.commitModalOverlay.style.display = 'none';
    unregisterDialogBack('commit-modal', fromBack);
  }

  async function openCommitModal() {
    if (!gitLocalStatus.cloned) {
      showToast('Clone Git Local first to review and commit changes', 'warn');
      return;
    }
    el.commitModalOverlay.style.display = 'flex';
    registerDialogBack('commit-modal', () => closeCommitModal(true));
    el.commitSummaryPill.textContent = 'Inspecting diff & checking origin/main...';
    el.commitChecksStrip.innerHTML = '<div class="status-banner warn"><span><span class="bible-spinner"></span> Checking remote commits, UTF-8 encoding, and line endings...</span></div>';
    el.commitDiffPreview.innerHTML = '';
    el.commitRepoUrl.value = gitLocalStatus.repoUrl || DEFAULT_REPO_URL;
    el.commitAuthToken.value = '';
    el.btnConfirmPush.disabled = true;

    try {
      const [preview, authData] = await Promise.all([
        apiFetch('/api/git-local/diff'),
        apiFetch('/api/auth/status')
      ]);

      hasSavedToken = Boolean(authData.hasToken);
      updateTokenUI();

      el.commitSummaryPill.textContent = `${preview.totalFiles} file(s) • ${preview.totalChangedVerses} verse(s)`;
      el.commitRepoUrl.value = preview.repoUrl || DEFAULT_REPO_URL;

      // Build check banners
      const banners = [];
      if (preview.remoteCheck.checked && preview.remoteCheck.upToDate) {
        banners.push(`
          <div class="status-banner ok">
            <span>✅ Remote <code>origin/main</code> is up to date (base <code>${escapeHtml(preview.shortBaseSha)}</code>) — safe to push.</span>
          </div>
        `);
      } else if (preview.remoteCheck.checked && !preview.remoteCheck.upToDate) {
        banners.push(`
          <div class="status-banner danger">
            <span>⚠️ <strong>Remote Conflict Detected:</strong> <code>origin/main</code> moved to <code>${escapeHtml(preview.remoteCheck.shortRemoteSha)}</code> after your clone (<code>${escapeHtml(preview.shortBaseSha)}</code>). Push is blocked so newer commits are not overwritten.</span>
            <button type="button" id="btn-conflict-reclone" class="btn-danger-outline">Reset &amp; Re-clone</button>
          </div>
        `);
      } else {
        banners.push(`
          <div class="status-banner warn">
            <span>⚠️ Could not verify remote HEAD before push (${escapeHtml(preview.remoteCheck.error || 'network')}). Remote check will still run before pushing.</span>
          </div>
        `);
      }

      const enc = preview.encodingSummary;
      if (preview.totalFiles > 0) {
        const encOk = enc.allUtf8Valid && enc.allLfOnly && !enc.anyBom;
        banners.push(`
          <div class="status-banner ${encOk ? 'ok' : 'danger'}">
            <span>${encOk ? '✅' : '⚠️'} Encoding &amp; Line Endings: <strong>${enc.allUtf8Valid ? 'UTF-8 Valid' : 'Invalid UTF-8'}</strong> • <strong>${enc.allLfOnly ? 'LF (\\n) Only' : 'Non-LF Detected'}</strong> • <strong>${enc.anyBom ? 'BOM Present' : 'No BOM'}</strong></span>
          </div>
        `);
      }
      el.commitChecksStrip.innerHTML = banners.join('');

      document.getElementById('btn-conflict-reclone')?.addEventListener('click', async () => {
        closeCommitModal();
        const slot = getGitLocalSlot() || 'A';
        await cloneAndLoadGitLocal(gitLocalStatus.repoUrl, slot, true);
      });

      if (preview.totalFiles === 0) {
        el.commitDiffPreview.innerHTML = `
          <div class="bible-empty-state" style="padding: 20px;">
            <h3>No uncommitted changes in Git Local</h3>
            <p>Copy or edit one or more verses in Git Local first, then return here to review and push.</p>
          </div>
        `;
        if (el.commitMessage.dataset.autoPrefilled === '1') {
          el.commitMessage.value = '';
        }
        el.btnConfirmPush.disabled = true;
      } else {
        if (!el.commitMessage.value.trim() || el.commitMessage.dataset.autoPrefilled === '1') {
          el.commitMessage.value = buildSuggestedCommitMessage(preview);
          el.commitMessage.dataset.autoPrefilled = '1';
        }
        el.commitDiffPreview.innerHTML = preview.fileDiffs.map((f) => {
          const lineOk = f.lineCountBefore === f.lineCountAfter || f.lineCountBefore === 0;
          const rowsHtml = f.verseChanges.map((vc) => {
            const d = buildWordAndCharDiff(vc.before, vc.after);
            const revertBtnHtml = (f.bookNum && f.chNum && vc.verseNum)
              ? `<button type="button" class="btn-card-action btn-card-revert" data-commit-revert-book="${f.bookNum}" data-commit-revert-ch="${f.chNum}" data-commit-revert-verse="${vc.verseNum}" title="Revert this single verse back to HEAD">↩ Revert</button>`
              : '';
            return `
              <div class="commit-verse-row">
                <div class="commit-verse-hdr-row">
                  <span style="font-size:11px; color:#38bdf8; font-weight:700;">
                    ${escapeHtml(f.bookName)} ${f.chNum || ''}:${vc.verseNum}
                  </span>
                  ${revertBtnHtml}
                </div>
                <div class="bible-diff-inline">${d.unified}</div>
              </div>
            `;
          }).join('');
          return `
            <div class="commit-file-block">
              <div class="commit-file-header">
                <span>📄 ${escapeHtml(f.relPath)}</span>
                <span style="font-size:11px; color:#94a3b8;">
                  ${f.verseChanges.length} verse(s) • ${f.encoding.lineEnding} • ${f.encoding.utf8Valid ? 'UTF-8' : 'ERR'} • Lines: ${f.lineCountBefore} → ${f.lineCountAfter} ${lineOk ? '✓' : '⚠️'}
                </span>
              </div>
              ${rowsHtml}
            </div>
          `;
        }).join('');

        el.commitDiffPreview.querySelectorAll('[data-commit-revert-book]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            btn.textContent = 'Reverting...';
            const ok = await revertSingleVerseInGitLocal(
              Number(btn.getAttribute('data-commit-revert-book')),
              Number(btn.getAttribute('data-commit-revert-ch')),
              Number(btn.getAttribute('data-commit-revert-verse'))
            );
            if (ok) {
              await openCommitModal();
            } else if (btn.isConnected) {
              btn.disabled = false;
              btn.textContent = '↩ Revert';
            }
          });
        });

        const remoteBlocked = preview.remoteCheck.checked && !preview.remoteCheck.upToDate;
        const encBlocked = !enc.allUtf8Valid || !enc.allLfOnly || enc.anyBom;
        el.btnConfirmPush.disabled = remoteBlocked || encBlocked;
      }
    } catch (err) {
      if (err.code === 'REPO_WIPED') {
        closeCommitModal();
        await handleRepoWipedRecovery(err.data?.repoUrl);
      } else {
        el.commitChecksStrip.innerHTML = `<div class="status-banner danger"><span>⚠️ ${escapeHtml(err.message)}</span></div>`;
      }
    }
  }

  function updateTokenUI() {
    if (hasSavedToken) {
      el.commitAuthToken.placeholder = '🔒 Saved in secure HttpOnly cookie (leave blank to reuse)';
      el.btnClearToken.style.display = 'inline-flex';
      el.tokenStatusHint.textContent = 'A GitHub PAT is stored in your HttpOnly cookie. Enter a new token only if you want to replace it.';
    } else {
      el.commitAuthToken.placeholder = 'ghp_... or github_pat_...';
      el.btnClearToken.style.display = 'none';
      el.tokenStatusHint.textContent = 'Stored securely in an HttpOnly; Secure; SameSite=Strict cookie (never written to disk).';
    }
  }

  // ---------------------------------------------------------------------------
  // Reset Clones Modal
  // ---------------------------------------------------------------------------
  function closeResetModal(fromBack = false) {
    if (el.resetModalOverlay.style.display === 'none') return;
    el.resetModalOverlay.style.display = 'none';
    unregisterDialogBack('reset-modal', fromBack);
  }

  async function openResetModal() {
    el.resetModalOverlay.style.display = 'flex';
    registerDialogBack('reset-modal', () => closeResetModal(true));
    try {
      const [gitData, vvData] = await Promise.all([
        apiFetch('/api/git-local/status'),
        apiFetch('/api/vvserver/status')
      ]);
      gitLocalStatus = { ...gitLocalStatus, ...gitData };
      updateGitDirtyBadge();

      el.resetGitLocalStatus.textContent = gitData.cloned ? `Cloned (${gitData.shortSha || 'main'})` : 'Not cloned';
      el.resetGitLocalStatus.classList.toggle('ready', Boolean(gitData.cloned));
      el.resetGitLocalDetail.textContent = gitData.cloned
        ? `${gitData.repoUrl} • ${gitData.dirtyCount || 0} modified file(s)`
        : 'Not cloned yet.';
      el.btnDiscardLocalEdits.disabled = !gitData.cloned || !(gitData.dirtyCount > 0);

      el.resetVvserverStatus.textContent = vvData.cloned ? 'Cloned & Ready' : 'Not cloned';
      el.resetVvserverStatus.classList.toggle('ready', Boolean(vvData.cloned));
    } catch (err) {
      showToast(`Could not load clone status: ${err.message}`, 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Edited Verses Sync (localStorage ↔ Git Local) & 1-Minute Activity Check
  // ---------------------------------------------------------------------------
  function getRefLabelFromCoords(bookNum, chNum, verseNum, fallbackBookName = '') {
    const { nativeName, engAbbr } = getBookDisplayName(bookNum);
    const displayBook = nativeName || fallbackBookName || engAbbr;
    return {
      displayRef: `${displayBook} ${chNum}:${verseNum}`,
      engRef: `${engAbbr} ${chNum}:${verseNum}`
    };
  }

  function buildSyncReportFromPreview(preview) {
    const gitSlot = getGitLocalSlot();
    const gitDb = gitSlot === 'A' ? dbA : (gitSlot === 'B' ? dbB : null);
    const draftEntry = getCurrentRepoDraftEntry();
    const localDrafts = draftEntry.verses || {};
    const serverDiffMap = new Map();

    for (const f of preview.fileDiffs || []) {
      for (const vc of f.verseChanges || []) {
        if (!vc.key) continue;
        serverDiffMap.set(vc.key, {
          key: vc.key,
          bookNum: f.bookNum,
          chNum: f.chNum,
          verseNum: vc.verseNum,
          bookName: f.bookName || '',
          before: vc.before,
          after: vc.after
        });
      }
    }

    const staleLocalKeys = [];
    const items = [];
    const allKeys = Array.from(new Set([...Object.keys(localDrafts), ...serverDiffMap.keys()])).sort((ka, kb) => {
      const [ba, ca, va] = ka.split(':').map(Number);
      const [bb, cb, vb] = kb.split(':').map(Number);
      return (ba - bb) || (ca - cb) || (va - vb);
    });

    for (const key of allKeys) {
      const local = localDrafts[key] || null;
      const server = serverDiffMap.get(key) || null;
      const currentGitText = server ? server.after : (gitDb?.verses.get(key)?.text ?? '');

      // Already matching in server uncommitted diff -> in sync
      if (local && server && local.after === server.after) {
        continue;
      }
      // Local draft already matches committed Git Local HEAD text -> prune stale draft
      if (local && !server && gitDb && currentGitText === local.after) {
        staleLocalKeys.push(key);
        continue;
      }

      const bookNum = server?.bookNum || local?.bookNum || Number(key.split(':')[0]);
      const chNum = server?.chNum || local?.chNum || Number(key.split(':')[1]);
      const verseNum = server?.verseNum || local?.verseNum || Number(key.split(':')[2]);
      const { displayRef, engRef } = getRefLabelFromCoords(bookNum, chNum, verseNum, server?.bookName || '');

      if (local && !server) {
        const currentTextForDiff = gitDb ? currentGitText : (local.before || '');
        const changedSinceDraft = Boolean(gitDb && local.before && currentGitText !== local.before);
        items.push({
          key,
          type: 'local-only',
          bookNum,
          chNum,
          verseNum,
          displayRef,
          engRef,
          localBefore: local.before || '',
          localAfter: local.after,
          serverBefore: currentTextForDiff,
          serverAfter: currentTextForDiff,
          changedSinceDraft
        });
      } else if (!local && server) {
        items.push({
          key,
          type: 'server-only',
          bookNum,
          chNum,
          verseNum,
          displayRef,
          engRef,
          localBefore: server.before,
          localAfter: server.before,
          serverBefore: server.before,
          serverAfter: server.after,
          changedSinceDraft: false
        });
      } else if (local && server) {
        items.push({
          key,
          type: 'conflict',
          bookNum,
          chNum,
          verseNum,
          displayRef,
          engRef,
          localBefore: local.before || '',
          localAfter: local.after,
          serverBefore: server.before,
          serverAfter: server.after,
          changedSinceDraft: true
        });
      }
    }

    if (staleLocalKeys.length > 0) {
      removeDraftKeys(staleLocalKeys);
    }

    const headChanged = Boolean(gitLocalStatus.baseSha && preview.baseSha && preview.baseSha !== gitLocalStatus.baseSha);
    const localOnlyCount = items.filter((x) => x.type === 'local-only').length;
    const serverOnlyCount = items.filter((x) => x.type === 'server-only').length;
    const conflictCount = items.filter((x) => x.type === 'conflict').length;
    const sig = `${preview.baseSha || ''}|${items.map((x) => `${x.key}:${x.type}:${x.localAfter.length}:${x.serverAfter.length}`).join(',')}`;

    return {
      preview,
      items,
      localOnlyCount,
      serverOnlyCount,
      conflictCount,
      headChanged,
      draftBaseSha: draftEntry.baseSha || null,
      sig
    };
  }

  function updateSyncAlertUI(report) {
    latestSyncReport = report;
    const total = (report?.items?.length || 0) + (report?.headChanged ? 1 : 0);

    if (!report || total === 0) {
      if (el.syncAlertBanner) el.syncAlertBanner.style.display = 'none';
      if (el.btnHeaderSyncDrafts) el.btnHeaderSyncDrafts.style.display = 'none';
      lastNotifiedSyncSig = '';
      syncBannerDismissedSig = '';
      return;
    }

    const badgeCount = report.items.length || 1;
    if (el.btnHeaderSyncDrafts && el.headerSyncBadge) {
      el.btnHeaderSyncDrafts.style.display = 'inline-flex';
      el.headerSyncBadge.textContent = String(badgeCount);
    }

    const parts = [];
    if (report.headChanged) {
      parts.push(`Git Local HEAD changed to ${report.preview.shortBaseSha || 'new commit'}`);
    }
    if (report.serverOnlyCount > 0) {
      parts.push(`${report.serverOnlyCount} verse(s) edited in Git Local (other user/browser)`);
    }
    if (report.localOnlyCount > 0) {
      parts.push(`${report.localOnlyCount} saved draft(s) in your localStorage not in Git Local`);
    }
    if (report.conflictCount > 0) {
      parts.push(`${report.conflictCount} conflict(s) edited differently in both`);
    }

    const hasWarning = report.serverOnlyCount > 0 || report.conflictCount > 0 || report.headChanged;
    if (el.syncAlertBanner && el.syncAlertText) {
      el.syncAlertBanner.classList.toggle('has-conflict', hasWarning);
      el.syncAlertText.textContent = `${hasWarning ? '⚠️' : '💾'} ${parts.join(' • ')}`;
      el.syncAlertBanner.style.display = (syncBannerDismissedSig === report.sig) ? 'none' : 'flex';
    }
  }

  function closeSyncDraftsModal(fromBack = false) {
    if (!el.syncDraftsOverlay || el.syncDraftsOverlay.style.display === 'none') return;
    el.syncDraftsOverlay.style.display = 'none';
    unregisterDialogBack('sync-drafts', fromBack);
  }

  function renderSyncDraftsModalBody() {
    const report = latestSyncReport;
    if (!report) return;

    const totalItems = report.items.length;
    el.syncDraftsPill.textContent = `${totalItems} verse(s) to review`;

    const banners = [];
    if (report.headChanged) {
      banners.push(`
        <div class="status-banner warn">
          <span>⚠️ <strong>Git Local HEAD updated</strong> on the server (now <code>${escapeHtml(report.preview.shortBaseSha || '')}</code>). Reload Git Local to see the latest committed verses.</span>
          <button type="button" id="btn-sync-reload-git" class="btn-cleaner-nav">↻ Reload Git Local</button>
        </div>
      `);
    }
    if (report.serverOnlyCount > 0 || report.conflictCount > 0) {
      banners.push(`
        <div class="status-banner warn">
          <span>⚠️ <strong>Other-user / external activity detected in Git Local.</strong> Review each diff below and choose whether to push your localStorage edit or accept Git Local's version.</span>
        </div>
      `);
    }
    if (report.localOnlyCount > 0 && report.serverOnlyCount === 0 && report.conflictCount === 0) {
      banners.push(`
        <div class="status-banner ok">
          <span>💾 <strong>Saved localStorage drafts found</strong> (e.g., after a Render redeploy or re-clone). Nothing has been auto-applied — choose what to push to Git Local or discard.</span>
        </div>
      `);
    }
    el.syncDraftsSummary.innerHTML = banners.join('');

    document.getElementById('btn-sync-reload-git')?.addEventListener('click', async () => {
      const slot = getGitLocalSlot() || 'A';
      await loadGitLocalIntoSlot(slot, true, true);
      await openSyncDraftsModal(true);
    });

    if (totalItems === 0) {
      el.syncDraftsBulkRow.style.display = 'none';
      el.syncDraftsList.innerHTML = `
        <div class="bible-empty-state" style="padding: 20px;">
          <h3>All edited verses are in sync</h3>
          <p>Your browser's localStorage edits match Git Local on the server.</p>
        </div>
      `;
      el.btnSyncApplyChoices.disabled = true;
      return;
    }

    const bulkBtns = [];
    if (report.localOnlyCount > 0 || report.conflictCount > 0) {
      bulkBtns.push('<button type="button" class="btn-cleaner-nav" data-sync-bulk="push">⬆ Push All Mine → Git Local</button>');
    }
    if (report.serverOnlyCount > 0 || report.conflictCount > 0) {
      bulkBtns.push('<button type="button" class="btn-cleaner-nav" data-sync-bulk="accept">⬇ Accept All Git Local</button>');
    }
    if (report.localOnlyCount > 0) {
      bulkBtns.push('<button type="button" class="btn-danger-outline" data-sync-bulk="discard">🗑 Discard All Local Drafts</button>');
    }
    bulkBtns.push('<button type="button" class="btn-cleaner-nav" data-sync-bulk="ignore">⏸ Ignore All</button>');

    el.syncDraftsBulkRow.style.display = 'flex';
    el.syncDraftsBulkRow.innerHTML = `
      <span style="font-size:12px; color:#94a3b8;">Quick set all verses:</span>
      <div class="sync-drafts-bulk-btns">${bulkBtns.join('')}</div>
    `;

    el.syncDraftsBulkRow.querySelectorAll('[data-sync-bulk]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bulkAction = btn.getAttribute('data-sync-bulk');
        for (const it of report.items) {
          if (bulkAction === 'ignore') {
            syncChoices.set(it.key, 'ignore');
          } else if (bulkAction === 'push' && (it.type === 'local-only' || it.type === 'conflict')) {
            syncChoices.set(it.key, 'push');
          } else if (bulkAction === 'accept' && (it.type === 'server-only' || it.type === 'conflict')) {
            syncChoices.set(it.key, 'accept');
          } else if (bulkAction === 'discard' && it.type === 'local-only') {
            syncChoices.set(it.key, 'discard');
          }
        }
        renderSyncDraftsModalBody();
      });
    });

    el.syncDraftsList.innerHTML = report.items.map((it) => {
      const choice = syncChoices.get(it.key) || 'ignore';
      let badgeHtml = '';
      let diffHtml = '';
      let choicesHtml = '';

      if (it.type === 'local-only') {
        badgeHtml = '<span class="bible-cat-badge badge-delta">💾 Only in your localStorage</span>';
        if (it.changedSinceDraft) {
          badgeHtml += '<span class="bible-cat-badge badge-wording">⚠️ Git Local changed since draft</span>';
        }
        const d = buildWordAndCharDiff(it.serverAfter, it.localAfter);
        diffHtml = `
          <div class="sync-draft-diff-block">
            <div class="sync-draft-diff-label">Current Git Local → Your localStorage Draft</div>
            <div class="bible-diff-inline">${d.unified}</div>
          </div>
        `;
        choicesHtml = `
          <button type="button" class="sync-choice-btn choice-push ${choice === 'push' ? 'active' : ''}" data-sync-key="${escapeHtml(it.key)}" data-sync-choice="push">⬆ Push to Git Local</button>
          <button type="button" class="sync-choice-btn choice-discard ${choice === 'discard' ? 'active' : ''}" data-sync-key="${escapeHtml(it.key)}" data-sync-choice="discard">🗑 Discard Draft</button>
          <button type="button" class="sync-choice-btn choice-ignore ${choice === 'ignore' ? 'active' : ''}" data-sync-key="${escapeHtml(it.key)}" data-sync-choice="ignore">⏸ Ignore</button>
        `;
      } else if (it.type === 'server-only') {
        badgeHtml = '<span class="bible-cat-badge badge-entities">🌐 Edited in Git Local (other user)</span>';
        const d = buildWordAndCharDiff(it.serverBefore, it.serverAfter);
        diffHtml = `
          <div class="sync-draft-diff-block">
            <div class="sync-draft-diff-label">HEAD → Current Git Local (other user's edit)</div>
            <div class="bible-diff-inline">${d.unified}</div>
          </div>
        `;
        choicesHtml = `
          <button type="button" class="sync-choice-btn choice-accept ${choice === 'accept' ? 'active' : ''}" data-sync-key="${escapeHtml(it.key)}" data-sync-choice="accept">⬇ Accept into View &amp; localStorage</button>
          <button type="button" class="sync-choice-btn choice-ignore ${choice === 'ignore' ? 'active' : ''}" data-sync-key="${escapeHtml(it.key)}" data-sync-choice="ignore">⏸ Ignore</button>
        `;
      } else {
        badgeHtml = '<span class="bible-cat-badge badge-removed">⚠️ Conflict (edited differently in both)</span>';
        const dServer = buildWordAndCharDiff(it.serverBefore, it.serverAfter);
        const dMine = buildWordAndCharDiff(it.serverAfter, it.localAfter);
        diffHtml = `
          <div class="sync-draft-diff-block">
            <div class="sync-draft-diff-label">HEAD → Current Git Local (other user)</div>
            <div class="bible-diff-inline">${dServer.unified}</div>
          </div>
          <div class="sync-draft-diff-block">
            <div class="sync-draft-diff-label">Current Git Local → Your localStorage Draft</div>
            <div class="bible-diff-inline">${dMine.unified}</div>
          </div>
        `;
        choicesHtml = `
          <button type="button" class="sync-choice-btn choice-push ${choice === 'push' ? 'active' : ''}" data-sync-key="${escapeHtml(it.key)}" data-sync-choice="push">⬆ Keep Mine → Git Local</button>
          <button type="button" class="sync-choice-btn choice-accept ${choice === 'accept' ? 'active' : ''}" data-sync-key="${escapeHtml(it.key)}" data-sync-choice="accept">⬇ Keep Git Local</button>
          <button type="button" class="sync-choice-btn choice-ignore ${choice === 'ignore' ? 'active' : ''}" data-sync-key="${escapeHtml(it.key)}" data-sync-choice="ignore">⏸ Ignore</button>
        `;
      }

      return `
        <div class="sync-draft-item type-${it.type}">
          <div class="sync-draft-item-hdr">
            <div>
              <span class="sync-draft-ref">${escapeHtml(it.displayRef)}</span>
              <span class="sync-draft-sub">(${escapeHtml(it.engRef)} • ${escapeHtml(it.key)})</span>
            </div>
            <div class="bible-verse-badges">${badgeHtml}</div>
          </div>
          ${diffHtml}
          <div class="sync-choice-group">${choicesHtml}</div>
        </div>
      `;
    }).join('');

    el.syncDraftsList.querySelectorAll('[data-sync-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.getAttribute('data-sync-key');
        const c = btn.getAttribute('data-sync-choice');
        syncChoices.set(k, c);
        renderSyncDraftsModalBody();
      });
    });

    const actionableCount = report.items.filter((it) => {
      const c = syncChoices.get(it.key) || 'ignore';
      return c !== 'ignore';
    }).length;
    el.btnSyncApplyChoices.disabled = actionableCount === 0;
    el.btnSyncApplyChoices.textContent = actionableCount > 0
      ? `✓ Apply ${actionableCount} Choice(s)`
      : '✓ Apply Selected Choices';
  }

  async function openSyncDraftsModal(forceRefresh = true) {
    if (!el.syncDraftsOverlay) return;
    el.syncDraftsOverlay.style.display = 'flex';
    registerDialogBack('sync-drafts', () => closeSyncDraftsModal(true));
    el.syncDraftsPill.textContent = 'Checking...';
    el.syncDraftsSummary.innerHTML = '<div class="status-banner warn"><span><span class="bible-spinner"></span> Comparing your localStorage edits with Git Local...</span></div>';
    el.syncDraftsBulkRow.style.display = 'none';
    el.syncDraftsList.innerHTML = '';
    el.btnSyncApplyChoices.disabled = true;

    if (forceRefresh || !latestSyncReport) {
      await checkGitLocalSync({ autoOpenOnLocalDrafts: false, notifyNewToast: false });
    }
    if (!latestSyncReport) {
      closeSyncDraftsModal();
      return;
    }

    syncChoices.clear();
    for (const it of latestSyncReport.items) {
      if (it.type === 'local-only') {
        syncChoices.set(it.key, it.changedSinceDraft ? 'ignore' : 'push');
      } else if (it.type === 'server-only') {
        syncChoices.set(it.key, 'accept');
      } else {
        syncChoices.set(it.key, 'ignore');
      }
    }
    renderSyncDraftsModalBody();
  }

  async function applySyncDraftChoices() {
    const report = latestSyncReport;
    if (!report || report.items.length === 0) {
      closeSyncDraftsModal();
      return;
    }

    const toPush = [];
    const toAccept = [];
    const toDiscardKeys = [];

    for (const it of report.items) {
      const c = syncChoices.get(it.key) || 'ignore';
      if (c === 'push') toPush.push(it);
      else if (c === 'accept') toAccept.push(it);
      else if (c === 'discard') toDiscardKeys.push(it.key);
    }

    el.btnSyncApplyChoices.disabled = true;
    el.btnSyncApplyChoices.textContent = 'Applying...';

    try {
      if (toDiscardKeys.length > 0) {
        removeDraftKeys(toDiscardKeys);
      }

      if (toAccept.length > 0) {
        const gitSlot = getGitLocalSlot();
        const gitDb = gitSlot === 'A' ? dbA : (gitSlot === 'B' ? dbB : null);
        for (const it of toAccept) {
          if (gitDb) {
            gitDb.verses.set(it.key, {
              bookNum: it.bookNum,
              chNum: it.chNum,
              verseNum: it.verseNum,
              text: it.serverAfter
            });
          }
          editedSessionKeys.add(it.key);
          selectedKeys.delete(it.key);
        }
        upsertDraftVersesFromGitLocal(toAccept, report.preview.baseSha);
      }

      if (toPush.length > 0) {
        const updates = toPush.map((it) => ({
          bookNum: it.bookNum,
          chNum: it.chNum,
          verseNum: it.verseNum,
          text: it.localAfter
        }));
        const gitSlot = getGitLocalSlot();
        if (gitSlot) {
          await saveVerseUpdatesToGitLocal(updates);
        } else {
          const res = await apiFetch('/api/git-local/verses', {
            method: 'POST',
            body: { updates }
          });
          if (res.status) {
            gitLocalStatus = { ...gitLocalStatus, ...res.status };
            updateGitDirtyBadge();
          }
        }
      } else if (toAccept.length > 0 && dbA.loaded && dbB.loaded) {
        runComparison(true);
      }

      const summaryParts = [];
      if (toPush.length > 0) summaryParts.push(`pushed ${toPush.length} to Git Local`);
      if (toAccept.length > 0) summaryParts.push(`accepted ${toAccept.length} from Git Local`);
      if (toDiscardKeys.length > 0) summaryParts.push(`discarded ${toDiscardKeys.length} draft(s)`);
      if (summaryParts.length > 0) {
        showToast(`Sync complete: ${summaryParts.join(', ')}`, 'success');
      }

      closeSyncDraftsModal();
      await checkGitLocalSync({ autoOpenOnLocalDrafts: false, notifyNewToast: false });
    } catch (err) {
      if (err.code === 'REPO_WIPED') {
        closeSyncDraftsModal();
        await handleRepoWipedRecovery(err.data?.repoUrl);
      } else {
        showToast(`Sync failed: ${err.message}`, 'error');
      }
    } finally {
      el.btnSyncApplyChoices.disabled = false;
      el.btnSyncApplyChoices.textContent = '✓ Apply Selected Choices';
    }
  }

  async function checkGitLocalSync({ autoOpenOnLocalDrafts = false, notifyNewToast = true } = {}) {
    if (syncCheckInFlight) return null;
    if (!gitLocalStatus.cloned && !getGitLocalSlot()) return null;

    syncCheckInFlight = true;
    lastSyncCheckAt = Date.now();
    try {
      const preview = await apiFetch('/api/git-local/diff?skipRemote=1');

      gitLocalStatus.cloned = true;
      gitLocalStatus.repoUrl = preview.repoUrl || gitLocalStatus.repoUrl;
      gitLocalStatus.dirtyCount = preview.totalFiles || 0;
      updateGitDirtyBadge();

      const report = buildSyncReportFromPreview(preview);
      updateSyncAlertUI(report);

      const hasDiffs = report.items.length > 0 || report.headChanged;
      if (hasDiffs) {
        if (autoOpenOnLocalDrafts && (report.localOnlyCount > 0 || report.conflictCount > 0)) {
          if (el.syncDraftsOverlay && el.syncDraftsOverlay.style.display === 'none') {
            syncChoices.clear();
            for (const it of report.items) {
              if (it.type === 'local-only') {
                syncChoices.set(it.key, it.changedSinceDraft ? 'ignore' : 'push');
              } else if (it.type === 'server-only') {
                syncChoices.set(it.key, 'accept');
              } else {
                syncChoices.set(it.key, 'ignore');
              }
            }
            el.syncDraftsOverlay.style.display = 'flex';
            registerDialogBack('sync-drafts', () => closeSyncDraftsModal(true));
            renderSyncDraftsModalBody();
          }
        } else if (notifyNewToast && report.sig !== lastNotifiedSyncSig) {
          lastNotifiedSyncSig = report.sig;
          if (report.serverOnlyCount > 0 || report.conflictCount > 0 || report.headChanged) {
            showToast('Git Local changed (other user activity detected) — click Review & Sync', 'warn');
          } else if (report.localOnlyCount > 0) {
            showToast(`${report.localOnlyCount} saved localStorage edit(s) not in Git Local — click Review & Sync`, 'info');
          }
        }
      }
      return report;
    } catch (err) {
      if (err.code === 'REPO_WIPED') {
        await handleRepoWipedRecovery(err.data?.repoUrl);
      }
      return null;
    } finally {
      syncCheckInFlight = false;
    }
  }

  function startGitLocalSyncPoller() {
    setInterval(() => {
      if (document.hidden) return;
      if (!gitLocalStatus.cloned && !getGitLocalSlot()) return;
      checkGitLocalSync({ autoOpenOnLocalDrafts: false, notifyNewToast: true });
    }, GIT_SYNC_POLL_MS);

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (!gitLocalStatus.cloned && !getGitLocalSlot()) return;
      if (Date.now() - lastSyncCheckAt >= GIT_SYNC_POLL_MS) {
        checkGitLocalSync({ autoOpenOnLocalDrafts: false, notifyNewToast: true });
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Custom Tamil Ignore Word Pairs Modal
  // ---------------------------------------------------------------------------
  function closeCustomRulesModal(fromBack = false) {
    if (!el.customRulesOverlay || el.customRulesOverlay.style.display === 'none') return;
    el.customRulesOverlay.style.display = 'none';
    unregisterDialogBack('custom-rules', fromBack);
  }

  function renderCustomRulesList() {
    if (!el.customRulesList) return;
    if (customIgnoreRules.length === 0) {
      el.customRulesList.innerHTML = '<div class="modal-helper-text" style="text-align:center; padding:12px;">No custom pairs added yet.</div>';
      return;
    }
    el.customRulesList.innerHTML = customIgnoreRules.map((rule, idx) => `
      <div class="custom-rule-row">
        <div class="custom-rule-pair">
          <span>${escapeHtml(rule.from)}</span>
          <span class="custom-rule-arrow">↔</span>
          <span>${escapeHtml(rule.to)}</span>
        </div>
        <button type="button" class="btn-card-action btn-card-revert" data-remove-custom-idx="${idx}" title="Remove pair">&times; Remove</button>
      </div>
    `).join('');

    el.customRulesList.querySelectorAll('[data-remove-custom-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-remove-custom-idx'));
        if (idx >= 0 && idx < customIgnoreRules.length) {
          customIgnoreRules.splice(idx, 1);
          saveCustomIgnoreRules();
          updateCustomIgnoreLabel();
          renderCustomRulesList();
          if (comparison) activePageResetAndRender();
          showToast('Custom ignore pair removed', 'info');
        }
      });
    });
  }

  function openCustomRulesModal() {
    if (!el.customRulesOverlay) return;
    renderCustomRulesList();
    el.customRulesOverlay.style.display = 'flex';
    registerDialogBack('custom-rules', () => closeCustomRulesModal(true));
    setTimeout(() => el.inputCustomFrom?.focus(), 30);
  }

  // ---------------------------------------------------------------------------
  // Backup & Restore Ignored Verses Modal (JSON)
  // ---------------------------------------------------------------------------
  function closeIgnoredBackupModal(fromBack = false) {
    if (!el.ignoredBackupOverlay || el.ignoredBackupOverlay.style.display === 'none') return;
    el.ignoredBackupOverlay.style.display = 'none';
    unregisterDialogBack('ignored-backup', fromBack);
  }

  function renderIgnoredBackupStats() {
    const pairKeys = Object.keys(ignoredPairsStore).filter((k) => Array.isArray(ignoredPairsStore[k]) && ignoredPairsStore[k].length > 0);
    let totalVerses = 0;
    for (const k of pairKeys) totalVerses += ignoredPairsStore[k].length;
    if (el.ignoredBackupCountPill) {
      el.ignoredBackupCountPill.textContent = `${totalVerses.toLocaleString()} verse(s) • ${pairKeys.length} pair(s)`;
      el.ignoredBackupCountPill.classList.toggle('ready', totalVerses > 0);
    }
    if (el.ignoredBackupDetail) {
      el.ignoredBackupDetail.textContent = totalVerses > 0
        ? `Currently storing ${totalVerses.toLocaleString()} ignored verse(s) across ${pairKeys.length} Bible version pair(s) in this browser.`
        : 'No manually ignored verses stored in this browser yet.';
    }
  }

  function openIgnoredBackupModal() {
    if (!el.ignoredBackupOverlay) return;
    renderIgnoredBackupStats();
    el.ignoredBackupOverlay.style.display = 'flex';
    registerDialogBack('ignored-backup', () => closeIgnoredBackupModal(true));
  }

  function exportIgnoredPairsJson() {
    const payload = {
      type: 'TamilBibleComparer_IgnoredVerses',
      version: 1,
      exportedAt: new Date().toISOString(),
      ignoredPairs: ignoredPairsStore
    };
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8',
      `TamilBible_IgnoredVerses_${dateStamp}.json`
    );
    showToast('Exported ignored verses backup JSON', 'success');
  }

  async function importIgnoredPairsJsonFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawMap = (parsed && typeof parsed === 'object' && parsed.ignoredPairs && typeof parsed.ignoredPairs === 'object' && !Array.isArray(parsed.ignoredPairs))
        ? parsed.ignoredPairs
        : (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && !parsed.type ? parsed : null);

      if (!rawMap) {
        throw new Error('Invalid backup JSON format.');
      }

      const cleaned = {};
      let importedVerseCount = 0;
      let importedPairCount = 0;
      for (const [pairKey, list] of Object.entries(rawMap)) {
        if (typeof pairKey !== 'string' || !pairKey.includes('||') || !Array.isArray(list)) continue;
        const validKeys = Array.from(new Set(
          list.filter((k) => typeof k === 'string' && /^\d+:\d+:\d+$/.test(k))
        ));
        if (validKeys.length > 0) {
          cleaned[pairKey] = validKeys;
          importedPairCount++;
          importedVerseCount += validKeys.length;
        }
      }

      if (importedPairCount === 0) {
        throw new Error('No valid ignored verse entries found in this JSON file.');
      }

      const mergeMode = el.toggleImportIgnoredMerge ? Boolean(el.toggleImportIgnoredMerge.checked) : true;
      if (mergeMode) {
        for (const [pairKey, keys] of Object.entries(cleaned)) {
          const existing = Array.isArray(ignoredPairsStore[pairKey]) ? ignoredPairsStore[pairKey] : [];
          ignoredPairsStore[pairKey] = Array.from(new Set([...existing, ...keys]));
        }
      } else {
        ignoredPairsStore = cleaned;
      }

      saveIgnoredPairsStore();
      renderIgnoredBackupStats();
      if (comparison) renderAll();
      showToast(`Imported ${importedVerseCount} ignored verse(s) across ${importedPairCount} pair(s)`, 'success');
    } catch (err) {
      showToast(`Import failed: ${err.message}`, 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Exports (HTML, CSV, JSON)
  // ---------------------------------------------------------------------------
  function triggerDownload(content, mime, filename) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportFilteredJson() {
    if (!comparison) return showToast('Load both databases first', 'warn');
    const payload = {
      generatedAt: new Date().toISOString(),
      dbA: { name: dbA.name, file: dbA.fileName, verses: dbA.verses.size },
      dbB: { name: dbB.name, file: dbB.fileName, verses: dbB.verses.size },
      filters: { activeTab, activeGroup, activeBookFilter, ignoreSpaces, ignorePunct, ignoreSandhi, ignorePom, displayIgnoredVerses, searchQuery },
      totalFiltered: currentFilteredList.length,
      items: currentFilteredList.map((x) => ({
        ref: x.displayRef, engRef: x.engRef, key: x.key, status: x.status,
        category: x.primaryCategory, tags: x.tags, textA: x.textA, textB: x.textB
      }))
    };
    triggerDownload(JSON.stringify(payload, null, 2), 'application/json;charset=utf-8', `TamilBible_Diff_${Date.now()}.json`);
    showToast(`Exported ${currentFilteredList.length} verses to JSON`, 'success');
  }

  function exportFilteredCsv() {
    if (!comparison) return showToast('Load both databases first', 'warn');
    const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Reference', 'EnglishRef', 'Coord', 'Status', 'Category', 'TextA', 'TextB'].map(csvCell).join(',')];
    for (let i = 0; i < currentFilteredList.length; i++) {
      const x = currentFilteredList[i];
      lines.push([x.displayRef, x.engRef, x.key, x.status, x.primaryCategory, x.textA, x.textB].map(csvCell).join(','));
    }
    triggerDownload('\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8', `TamilBible_Diff_${Date.now()}.csv`);
    showToast(`Exported ${currentFilteredList.length} verses to CSV`, 'success');
  }

  function exportFilteredHtml() {
    if (!comparison) return showToast('Load both databases first', 'warn');
    const maxExport = Math.min(currentFilteredList.length, 3000);
    const rowsHtml = currentFilteredList.slice(0, maxExport).map((x) => {
      const diff = x.status === 'modified' ? buildWordAndCharDiff(x.textA, x.textB) : null;
      return `
        <div class="card">
          <div class="hdr"><strong>${escapeHtml(x.displayRef)}</strong> <span>(${escapeHtml(x.engRef)} • ${escapeHtml(x.primaryCategory)})</span></div>
          <div class="diff">${diff ? diff.unified : escapeHtml(x.textB || x.textA)}</div>
        </div>
      `;
    }).join('');
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Bible Diff Report</title><style>
      body{font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;padding:24px;max-width:1100px;margin:0 auto;}
      h1{font-size:20px;margin:0 0 6px;}.meta{color:#94a3b8;font-size:13px;margin-bottom:18px;}
      .card{background:#1e293b;border:1px solid #334155;border-radius:8px;padding:12px 14px;margin-bottom:10px;}
      .hdr{font-size:13px;color:#38bdf8;margin-bottom:6px;}.hdr span{color:#94a3b8;font-weight:normal;}
      .diff{font-size:15px;line-height:1.65;}
      .diff-del{background:rgba(239,68,68,.28);color:#fecaca;text-decoration:line-through;padding:0 2px;border-radius:3px;}
      .diff-add{background:rgba(16,185,129,.28);color:#a7f3d0;padding:0 2px;border-radius:3px;}
    </style></head><body>
      <h1>Bible Diff Report: ${escapeHtml(dbA.name)} vs ${escapeHtml(dbB.name)}</h1>
      <div class="meta">Tab: ${escapeHtml(activeTab)} • Group: ${escapeHtml(activeGroup)} • Exported ${maxExport} of ${currentFilteredList.length} • ${new Date().toLocaleString()}</div>
      ${rowsHtml}
    </body></html>`;
    triggerDownload(html, 'text/html;charset=utf-8', `TamilBible_Diff_${Date.now()}.html`);
    showToast(`Exported ${maxExport} verses to HTML report`, 'success');
  }

  // ---------------------------------------------------------------------------
  // Event Wiring
  // ---------------------------------------------------------------------------
  function setupDropzone(dropEl, fileInput, selectEl, slot) {
    dropEl.addEventListener('click', (e) => {
      if (e.target.closest('select, button, option')) return;
      fileInput.click();
    });
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) loadLocalFile(file, slot);
      fileInput.value = '';
    });
    dropEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropEl.classList.add('drag-over');
    });
    dropEl.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
    dropEl.addEventListener('drop', (e) => {
      e.preventDefault();
      dropEl.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file) loadLocalFile(file, slot);
    });
    selectEl.addEventListener('click', (e) => e.stopPropagation());
    selectEl.addEventListener('change', (e) => {
      const val = e.target.value;
      if (val) loadServerBible(val, slot);
    });
  }

  function bindEvents() {
    setupDropzone(el.dropA, el.fileInputA, el.selectServerA, 'A');
    setupDropzone(el.dropB, el.fileInputB, el.selectServerB, 'B');

    el.btnSwapDbs.addEventListener('click', () => {
      const tmp = dbA;
      dbA = dbB;
      dbB = tmp;
      updateDbCardUI('A');
      updateDbCardUI('B');
      populateSourceSelects();
      if (dbA.loaded && dbB.loaded) runComparison();
    });

    const tabs = [
      [el.tabAll, 'all'],
      [el.tabModified, 'modified'],
      [el.tabAdded, 'added'],
      [el.tabRemoved, 'removed'],
      [el.tabUnchanged, 'unchanged']
    ];
    tabs.forEach(([tabEl, name]) => {
      tabEl.addEventListener('click', () => {
        activeTab = name;
        tabs.forEach(([t]) => t.classList.remove('active'));
        tabEl.classList.add('active');
        if (name !== 'all' && name !== 'modified') activeGroup = 'all';
        activePageResetAndRender();
      });
    });

    let searchTimer = null;
    el.searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value || '';
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => activePageResetAndRender(), 180);
    });

    el.bookFilter.addEventListener('change', (e) => {
      activeBookFilter = e.target.value || 'all';
      saveUiPrefs();
      activePageResetAndRender();
    });

    el.cardViewMode.value = cardViewMode;
    el.cardViewMode.addEventListener('change', (e) => {
      cardViewMode = e.target.value || 'inline';
      saveUiPrefs();
      renderVerseListPage();
    });

    el.toggleIgnoreSpaces.checked = ignoreSpaces;
    el.toggleIgnorePunct.checked = ignorePunct;
    el.toggleIgnoreSandhi.checked = ignoreSandhi;
    el.toggleIgnorePom.checked = ignorePom;
    if (el.toggleIgnoreCustom) el.toggleIgnoreCustom.checked = ignoreCustom;
    el.toggleDisplayIgnored.checked = displayIgnoredVerses;
    updateCustomIgnoreLabel();

    el.toggleIgnoreSpaces.addEventListener('change', (e) => { ignoreSpaces = Boolean(e.target.checked); saveUiPrefs(); activePageResetAndRender(); });
    el.toggleIgnorePunct.addEventListener('change', (e) => { ignorePunct = Boolean(e.target.checked); saveUiPrefs(); activePageResetAndRender(); });
    el.toggleIgnoreSandhi.addEventListener('change', (e) => { ignoreSandhi = Boolean(e.target.checked); saveUiPrefs(); activePageResetAndRender(); });
    el.toggleIgnorePom.addEventListener('change', (e) => { ignorePom = Boolean(e.target.checked); saveUiPrefs(); activePageResetAndRender(); });
    el.toggleIgnoreCustom?.addEventListener('change', (e) => { ignoreCustom = Boolean(e.target.checked); saveUiPrefs(); activePageResetAndRender(); });
    el.toggleDisplayIgnored.addEventListener('change', (e) => {
      displayIgnoredVerses = Boolean(e.target.checked);
      saveUiPrefs();
      if (!displayIgnoredVerses) {
        const pairIgnoredSet = getCurrentPairIgnoredSet();
        for (const k of pairIgnoredSet) selectedKeys.delete(k);
      }
      activePageResetAndRender();
    });

    el.pageSizeSelect.value = String(pageSize);
    el.pageSizeSelect.addEventListener('change', (e) => {
      const next = Number(e.target.value) || 40;
      pageSize = next;
      localStorage.setItem('vv_bible_comparer_page_size', String(next));
      currentPage = 1;
      renderVerseListPage();
    });

    // Bulk selection bar
    el.toggleSelectPage.addEventListener('change', (e) => {
      const startIdx = (currentPage - 1) * pageSize;
      const pageItems = currentFilteredList.slice(startIdx, startIdx + pageSize);
      for (const it of pageItems) {
        if (it.status !== 'modified') continue;
        if (e.target.checked) selectedKeys.add(it.key);
        else selectedKeys.delete(it.key);
      }
      renderVerseListPage();
    });

    el.btnClearSelection.addEventListener('click', () => {
      selectedKeys.clear();
      renderVerseListPage();
    });

    el.btnBulkApply.addEventListener('click', () => {
      openApplyConfirmation(Array.from(selectedKeys));
    });

    // Confirm Apply Modal
    el.btnCloseConfirmApply.addEventListener('click', () => closeConfirmApply());
    el.btnCancelConfirmApply.addEventListener('click', () => closeConfirmApply());
    el.confirmApplyOverlay.addEventListener('click', (e) => { if (e.target === el.confirmApplyOverlay) closeConfirmApply(); });
    el.btnSubmitConfirmApply.addEventListener('click', async () => {
      const updates = pendingApplyItems.map((it) => ({
        bookNum: it.bookNum,
        chNum: it.chNum,
        verseNum: it.verseNum,
        text: it.after
      }));
      el.btnSubmitConfirmApply.disabled = true;
      try {
        const ok = await saveVerseUpdatesToGitLocal(updates);
        if (ok) {
          closeConfirmApply();
          if (currentModalKey) openDiffModal(currentModalKey, false);
        }
      } finally {
        el.btnSubmitConfirmApply.disabled = false;
      }
    });

    // Repo Setup Modal
    el.btnCloseRepoSetup.addEventListener('click', () => closeRepoSetup());
    el.btnCancelRepoSetup.addEventListener('click', () => closeRepoSetup());
    el.repoSetupOverlay.addEventListener('click', (e) => { if (e.target === el.repoSetupOverlay) closeRepoSetup(); });
    el.formRepoSetup.addEventListener('submit', async (e) => {
      e.preventDefault();
      const repoUrl = el.inputRepoUrl.value.trim();
      const slot = pendingGitSlot || 'A';
      closeRepoSetup();
      await cloneAndLoadGitLocal(repoUrl, slot, false);
    });

    // Diff Inspector Modal
    el.btnModalClose.addEventListener('click', () => closeDiffModal());
    el.btnModalReturn.addEventListener('click', () => closeDiffModal());
    el.btnModalBottomReturn.addEventListener('click', () => closeDiffModal());
    el.modalOverlay.addEventListener('click', (e) => { if (e.target === el.modalOverlay) closeDiffModal(); });
    el.btnModalPrev.addEventListener('click', () => navigateDiffModal(-1));
    el.btnModalNext.addEventListener('click', () => navigateDiffModal(1));
    el.btnModalGranularity.addEventListener('click', () => {
      modalGranularity = modalGranularity === 'word' ? 'char' : 'word';
      if (currentModalKey) openDiffModal(currentModalKey, false);
    });
    el.btnModalLayout.addEventListener('click', () => {
      modalLayout = modalLayout === 'side-by-side' ? 'unified' : 'side-by-side';
      if (currentModalKey) openDiffModal(currentModalKey, false);
    });
    el.btnModalIgnore.addEventListener('click', () => {
      if (!currentModalKey) return;
      const key = currentModalKey;
      const prevIdx = currentFilteredList.findIndex((x) => x.key === key);
      const wasIgnored = isVerseManuallyIgnored(key);
      setVerseIgnoredForCurrentPair(key, !wasIgnored);
      renderAll();
      showToast(wasIgnored ? 'Verse restored to list' : 'Verse ignored for this pair', 'info');
      if (!wasIgnored && !displayIgnoredVerses) {
        if (currentFilteredList.length === 0) {
          closeDiffModal();
        } else {
          const nextIdx = Math.min(Math.max(prevIdx, 0), currentFilteredList.length - 1);
          openDiffModal(currentFilteredList[nextIdx].key, false);
        }
      } else {
        openDiffModal(key, false);
      }
    });

    // Commit & Push Modal
    el.btnOpenCommitModal.addEventListener('click', openCommitModal);
    el.btnCloseCommitModal.addEventListener('click', () => closeCommitModal());
    el.btnCancelCommit.addEventListener('click', () => closeCommitModal());
    el.commitModalOverlay.addEventListener('click', (e) => { if (e.target === el.commitModalOverlay) closeCommitModal(); });
    el.commitMessage.addEventListener('input', () => {
      el.commitMessage.dataset.autoPrefilled = '0';
    });

    el.btnClearToken.addEventListener('click', async () => {
      try {
        await apiFetch('/api/auth/token', { method: 'DELETE' });
        hasSavedToken = false;
        updateTokenUI();
        showToast('Saved GitHub token cleared', 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    el.formCommitPush.addEventListener('submit', async (e) => {
      e.preventDefault();
      const repoUrl = el.commitRepoUrl.value.trim();
      const commitMessage = el.commitMessage.value.trim();
      const token = el.commitAuthToken.value.trim();
      const rememberToken = el.toggleRememberToken.checked;

      if (!commitMessage) {
        showToast('Please enter a commit message', 'warn');
        return;
      }
      if (!token && !hasSavedToken) {
        showToast('Please enter your GitHub Personal Access Token', 'warn');
        el.commitAuthToken.focus();
        return;
      }

      el.btnConfirmPush.disabled = true;
      el.btnConfirmPush.textContent = 'Pushing to GitHub...';
      try {
        const res = await apiFetch('/api/git-local/push', {
          method: 'POST',
          body: { repoUrl, commitMessage, token, rememberToken }
        });
        if (token && rememberToken) hasSavedToken = true;
        gitLocalStatus.baseSha = res.commitSha;
        gitLocalStatus.shortSha = res.shortSha;
        gitLocalStatus.dirtyCount = 0;
        gitLocalStatus.dirtyFiles = [];
        editedSessionKeys.clear();
        clearCurrentRepoDrafts();
        updateSyncAlertUI(null);
        updateGitDirtyBadge();
        const slot = getGitLocalSlot();
        if (slot) updateDbCardUI(slot);
        populateSourceSelects();
        el.commitMessage.value = '';
        el.commitAuthToken.value = '';
        closeCommitModal();
        renderVerseListPage();
        showToast(`Pushed ${res.pushedVerses} verse(s) to main (${res.shortSha})`, 'success');
      } catch (err) {
        if (err.code === 'REPO_WIPED') {
          closeCommitModal();
          await handleRepoWipedRecovery(err.data?.repoUrl);
        } else {
          showToast(`Push failed: ${err.message}`, 'error');
          if (err.code === 'REMOTE_CONFLICT') openCommitModal();
        }
      } finally {
        el.btnConfirmPush.disabled = false;
        el.btnConfirmPush.textContent = '🚀 Commit & Push to main';
      }
    });

    // Reset Clones Modal
    el.btnOpenResetModal.addEventListener('click', openResetModal);
    el.btnCloseResetModal.addEventListener('click', () => closeResetModal());
    el.resetModalOverlay.addEventListener('click', (e) => { if (e.target === el.resetModalOverlay) closeResetModal(); });
    el.btnDiscardLocalEdits.addEventListener('click', async () => {
      try {
        const status = await apiFetch('/api/git-local/discard', { method: 'POST' });
        gitLocalStatus = { ...gitLocalStatus, ...status };
        editedSessionKeys.clear();
        selectedKeys.clear();
        clearCurrentRepoDrafts();
        updateSyncAlertUI(null);
        updateGitDirtyBadge();
        const slot = getGitLocalSlot();
        if (slot) await loadGitLocalIntoSlot(slot, true, true);
        closeResetModal();
        showToast('Discarded all uncommitted local edits', 'info');
      } catch (err) {
        if (err.code === 'REPO_WIPED') {
          closeResetModal();
          await handleRepoWipedRecovery(err.data?.repoUrl);
        } else {
          showToast(err.message, 'error');
        }
      }
    });

    el.btnResetGitLocal.addEventListener('click', async () => {
      closeResetModal();
      const slot = getGitLocalSlot() || 'A';
      await cloneAndLoadGitLocal(gitLocalStatus.repoUrl || DEFAULT_REPO_URL, slot, true);
    });

    el.btnResetVvserver.addEventListener('click', async () => {
      closeResetModal();
      await syncVerseViewServer(true);
    });

    // Fullscreen & Exports
    el.btnFullscreen.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
    document.addEventListener('fullscreenchange', () => {
      el.fullscreenText.textContent = document.fullscreenElement ? 'Exit Full' : 'Fullscreen';
    });

    el.btnExportHtml.addEventListener('click', exportFilteredHtml);
    el.btnExportCsv.addEventListener('click', exportFilteredCsv);
    el.btnExportJson.addEventListener('click', exportFilteredJson);

    // Sync Alert Banner & Review Sync Drafts Modal
    el.btnHeaderSyncDrafts?.addEventListener('click', () => openSyncDraftsModal(true));
    el.btnOpenSyncModal?.addEventListener('click', () => openSyncDraftsModal(true));
    el.btnDismissSyncBanner?.addEventListener('click', () => {
      if (latestSyncReport) syncBannerDismissedSig = latestSyncReport.sig;
      el.syncAlertBanner.style.display = 'none';
    });
    el.btnCloseSyncDrafts?.addEventListener('click', () => closeSyncDraftsModal());
    el.btnSyncIgnoreNow?.addEventListener('click', () => closeSyncDraftsModal());
    el.syncDraftsOverlay?.addEventListener('click', (e) => {
      if (e.target === el.syncDraftsOverlay) closeSyncDraftsModal();
    });
    el.btnSyncApplyChoices?.addEventListener('click', applySyncDraftChoices);

    // Custom Ignore Rules Modal
    el.btnOpenCustomRules?.addEventListener('click', openCustomRulesModal);
    el.btnCloseCustomRules?.addEventListener('click', () => closeCustomRulesModal());
    el.customRulesOverlay?.addEventListener('click', (e) => {
      if (e.target === el.customRulesOverlay) closeCustomRulesModal();
    });
    el.formAddCustomRule?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fromVal = (el.inputCustomFrom?.value || '').trim();
      const toVal = (el.inputCustomTo?.value || '').trim();
      if (!fromVal || !toVal) {
        showToast('Enter both words/phrases to add a pair', 'warn');
        return;
      }
      if (fromVal === toVal) {
        showToast('Both words are identical', 'warn');
        return;
      }
      const exists = customIgnoreRules.some(
        (r) => (r.from === fromVal && r.to === toVal) || (r.from === toVal && r.to === fromVal)
      );
      if (exists) {
        showToast('This pair is already in your custom rules', 'info');
        return;
      }
      customIgnoreRules.push({ from: fromVal, to: toVal });
      saveCustomIgnoreRules();
      if (!ignoreCustom) {
        ignoreCustom = true;
        if (el.toggleIgnoreCustom) el.toggleIgnoreCustom.checked = true;
        saveUiPrefs();
      }
      updateCustomIgnoreLabel();
      renderCustomRulesList();
      el.inputCustomFrom.value = '';
      el.inputCustomTo.value = '';
      el.inputCustomFrom.focus();
      if (comparison) activePageResetAndRender();
      showToast(`Added custom pair: ${fromVal} ↔ ${toVal}`, 'success');
    });

    // Ignored Verses Backup & Restore Modal
    el.btnOpenIgnoredBackup?.addEventListener('click', openIgnoredBackupModal);
    el.btnCloseIgnoredBackup?.addEventListener('click', () => closeIgnoredBackupModal());
    el.ignoredBackupOverlay?.addEventListener('click', (e) => {
      if (e.target === el.ignoredBackupOverlay) closeIgnoredBackupModal();
    });
    el.btnExportIgnoredJson?.addEventListener('click', exportIgnoredPairsJson);
    el.btnImportIgnoredJson?.addEventListener('click', () => el.inputImportIgnoredFile?.click());
    el.inputImportIgnoredFile?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (file) await importIgnoredPairsJsonFile(file);
      e.target.value = '';
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      const inInput = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
      if (e.key === 'Escape') {
        if (el.confirmApplyOverlay.style.display === 'flex') closeConfirmApply();
        else if (el.customRulesOverlay?.style.display === 'flex') closeCustomRulesModal();
        else if (el.ignoredBackupOverlay?.style.display === 'flex') closeIgnoredBackupModal();
        else if (el.syncDraftsOverlay?.style.display === 'flex') closeSyncDraftsModal();
        else if (el.commitModalOverlay.style.display === 'flex') closeCommitModal();
        else if (el.resetModalOverlay.style.display === 'flex') closeResetModal();
        else if (el.repoSetupOverlay.style.display === 'flex') closeRepoSetup();
        else if (el.modalOverlay.style.display === 'flex') closeDiffModal();
      } else if (el.modalOverlay.style.display === 'flex' && !inInput) {
        if (e.key === 'ArrowLeft') { e.preventDefault(); navigateDiffModal(-1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); navigateDiffModal(1); }
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initElements();
    bindEvents();
    refreshInitialStatuses();
    startGitLocalSyncPoller();
  });
})();
